import type { GeoPoint, Place, PlaceSource, SearchPayload } from "./types";
import { explainItem, searchProducts, shopFilters, verticalFor } from "./catalog";

const UA = "MeridianDiscovery/1.0 (contact: hello@meridian.local)";

const buckets = new Map<string, { tokens: number; at: number }>();
const cache = new Map<string, { at: number; payload: SearchPayload }>();
const CACHE_MS = 15 * 60 * 1000;

function takeToken(key: string, perMinute: number): boolean {
  const now = Date.now() / 1000;
  const cap = perMinute;
  const rate = perMinute / 60;
  let b = buckets.get(key);
  if (!b) {
    b = { tokens: cap, at: now };
    buckets.set(key, b);
  }
  b.tokens = Math.min(cap, b.tokens + (now - b.at) * rate);
  b.at = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers || {}) },
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`HTTP ${res.status} ${detail.slice(0, 160)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

type GeoHit = {
  center: GeoPoint;
  city?: string;
  country?: string;
};

export async function geocodePlace(query: string): Promise<GeoHit | null> {
  if (!takeToken("nominatim", 50)) throw new Error("Geocoder is cooling down. Try again in a moment.");
  const params = new URLSearchParams({
    q: query,
    format: "json",
    addressdetails: "1",
    limit: "1",
  });
  const data = (await fetchJson(
    `https://nominatim.openstreetmap.org/search?${params}`,
    {},
    12000,
  )) as Array<Record<string, unknown>>;
  const hit = data[0];
  if (!hit) return null;
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  const addr = (hit.address as Record<string, string>) || {};
  return {
    center: { lat, lng },
    city: addr.city || addr.town || addr.village || addr.state,
    country: (addr.country_code || "").toUpperCase(),
  };
}

const AMENITY: Record<string, string> = {
  restaurant: "restaurant",
  restaurants: "restaurant",
  cafe: "cafe",
  coffee: "cafe",
  bar: "bar",
  hotel: "hotel",
  bakery: "bakery",
  pharmacy: "pharmacy",
  company: "office",
  companies: "office",
  office: "office",
};

const WIKI_CLASS: Record<string, string> = {
  restaurant: "Q11707",
  cafe: "Q30022",
  bar: "Q187456",
  hotel: "Q27686",
  bakery: "Q274393",
  pharmacy: "Q131207",
  office: "Q4830453",
};

function amenityFor(keywords: string[]): string {
  for (const k of keywords) {
    if (AMENITY[k]) return AMENITY[k];
  }
  return "restaurant";
}

function keywordsFrom(text: string): string[] {
  const stop = new Set(["in", "near", "around", "the", "a", "an", "find", "search", "for"]);
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06ff]+/i)
    .map((w) => w.trim())
    .filter((w) => w.length > 2 && !stop.has(w));
}

function explicitLocation(text: string): string | null {
  const m = text.match(/\b(?:in|near|around|at)\s+(.+)$/i);
  if (m) return m[1].trim();
  const parts = text.split(",");
  if (parts.length > 1) return parts[parts.length - 1].trim();
  return null;
}

function productQuery(text: string): string {
  return text.replace(/\b(?:in|near|around|at)\s+.+$/i, "").replace(/,.+$/, "").trim() || text.trim();
}

function haversine(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

type OsmEl = {
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const QUALITY: Record<PlaceSource, number> = {
  overpass: 0.74,
  wikidata: 0.86,
  opencorporates: 0.8,
  catalog: 0.92,
  directory: 0.96,
};

function scorePlace(dist: number | undefined, radiusKm: number, source: PlaceSource): number {
  const distWeight = dist == null ? 0.45 : Math.max(0.25, 1 - dist / (radiusKm * 1.4));
  return Math.round(distWeight * QUALITY[source] * 1000) / 1000;
}

async function searchOverpass(
  geo: GeoHit,
  filters: string[],
  radiusKm: number,
  label: string,
): Promise<Place[]> {
  if (!takeToken("overpass", 20)) return [];
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.cos((geo.center.lat * Math.PI) / 180) || 1);
  const box = `${geo.center.lat - dLat},${geo.center.lng - dLng},${geo.center.lat + dLat},${geo.center.lng + dLng}`;
  const keyLine = filters
    .map((f) => `node${f}(${box});way${f}(${box});`)
    .join("");
  const ql = `[out:json][timeout:22];(${keyLine});out center tags 40;`;
  const body = new URLSearchParams({ data: ql });
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.openstreetmap.fr/api/interpreter",
  ];
  let json: { elements?: OsmEl[] } | null = null;
  let lastError: unknown;
  for (const endpoint of endpoints) {
    try {
      json = (await fetchJson(
        endpoint,
        { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body },
        22000,
      )) as { elements?: OsmEl[] };
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!json) throw lastError instanceof Error ? lastError : new Error("Map search failed");

  const places: Place[] = [];
  for (const el of json.elements ?? []) {
    const tags = el.tags || {};
    const name = tags.name || tags["name:en"];
    if (!name) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (lat == null || lng == null) continue;
    const dist = haversine(geo.center, { lat, lng });
    const industries = [tags.amenity, tags.cuisine, tags.shop, tags.office, tags.tourism].filter(Boolean) as string[];
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    const area = [tags["addr:suburb"], tags["addr:city"] || geo.city, tags["addr:postcode"]].filter(Boolean).join(", ");
    const phone = tags.phone || tags["contact:phone"] || tags["contact:mobile"];
    const email = tags.email || tags["contact:email"];
    const brand = tags.brand || tags.operator;
    const sells = [tags.clothes, tags.cuisine, tags.produce, tags.electronics, tags["shop"]].filter(Boolean).join(", ");
    const facts = [
      street ? `Address: ${street}` : "",
      area ? `Area: ${area}` : "",
      phone ? `Phone: ${phone}` : "",
      email ? `Email: ${email}` : "",
      tags.opening_hours ? `Hours: ${tags.opening_hours}` : "",
      brand ? `Operator: ${brand}` : "",
      sells ? `Sells: ${sells.replaceAll("_", " ")}` : "",
      tags.payment_cash || tags["payment:credit_cards"]
        ? `Payment: ${[tags["payment:cash"] === "yes" ? "cash" : "", tags["payment:credit_cards"] === "yes" ? "cards" : ""].filter(Boolean).join(", ")}`
        : "",
      tags.wheelchair ? `Access: wheelchair ${tags.wheelchair}` : "",
      tags.description || tags["description:en"] || "",
    ].filter(Boolean);
    places.push({
      sourceId: `osm:${el.id}`,
      source: "overpass",
      name,
      brand,
      industries: industries.length ? industries : [label],
      lat,
      lng,
      city: tags["addr:city"] || geo.city,
      country: (tags["addr:country"] || geo.country || "").slice(0, 2).toUpperCase() || geo.country,
      description: street ? `${street}${area ? `, ${area}` : ""}` : tags.description || `Sells ${label}`,
      facts,
      website: tags.website || tags["contact:website"],
      distanceKm: Math.round(dist * 10) / 10,
      score: scorePlace(dist, radiusKm, "overpass"),
      why: `${dist.toFixed(1)} km away · merchant on OpenStreetMap · ${label}`,
    });
  }
  return places;
}

async function searchWikidata(geo: GeoHit, amenity: string, radiusKm: number): Promise<Place[]> {
  if (!takeToken("wikidata", 20)) return [];
  const cls = WIKI_CLASS[amenity] ?? "Q11707";
  const point = `Point(${geo.center.lng} ${geo.center.lat})`;
  const sparql = `
SELECT ?item ?itemLabel ?coord ?website WHERE {
  SERVICE wikibase:around {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:center "${point}"^^geo:wktLiteral .
    bd:serviceParam wikibase:radius "${Math.min(radiusKm, 25)}" .
  }
  ?item wdt:P31/wdt:P279* wd:${cls} .
  OPTIONAL { ?item wdt:P856 ?website }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 18`;
  const params = new URLSearchParams({ query: sparql, format: "json" });
  const json = (await fetchJson(
    `https://query.wikidata.org/sparql?${params}`,
    { headers: { Accept: "application/sparql-results+json" } },
    18000,
  )) as {
    results?: { bindings?: Array<Record<string, { value: string }>> };
  };
  const places: Place[] = [];
  for (const row of json.results?.bindings ?? []) {
    const coord = row.coord?.value || "";
    const m = coord.match(/Point\(([-\d.]+)\s+([-\d.]+)\)/);
    if (!m) continue;
    const lng = Number(m[1]);
    const lat = Number(m[2]);
    const dist = haversine(geo.center, { lat, lng });
    const id = (row.item?.value || "").split("/").pop() || coord;
    places.push({
      sourceId: `wd:${id}`,
      source: "wikidata",
      name: row.itemLabel?.value || id,
      industries: [amenity],
      lat,
      lng,
      city: geo.city,
      country: geo.country,
      website: row.website?.value,
      distanceKm: Math.round(dist * 10) / 10,
      score: scorePlace(dist, radiusKm, "wikidata"),
      why: `${dist.toFixed(1)} km from center · Wikidata · ${amenity}`,
      description: "Matched a Wikidata class near this location.",
    });
  }
  return places;
}

async function searchRegistry(text: string, geo: GeoHit): Promise<Place[]> {
  if (!takeToken("opencorporates", 8)) return [];
  const q = keywordsFrom(text).slice(0, 3).join(" ") || text;
  const params = new URLSearchParams({ q, per_page: "6" });
  if (geo.country) params.set("jurisdiction_code", geo.country.toLowerCase());
  try {
    const json = (await fetchJson(
      `https://api.opencorporates.com/v0.4/companies/search?${params}`,
      {},
      12000,
    )) as {
      results?: {
        companies?: Array<{ company?: { name?: string; company_number?: string; jurisdiction_code?: string; opencorporates_url?: string; current_status?: string } }>;
      };
    };
    return (json.results?.companies ?? []).flatMap((row) => {
      const c = row.company;
      if (!c?.name || !c.company_number) return [];
      return [{
        sourceId: `oc:${c.jurisdiction_code}:${c.company_number}`,
        source: "opencorporates" as const,
        name: c.name,
        industries: ["company"],
        city: geo.city,
        country: geo.country,
        website: c.opencorporates_url,
        description: c.current_status ? `Registry status: ${c.current_status}` : "Company register match",
        score: scorePlace(undefined, 10, "opencorporates"),
        why: `OpenCorporates · ${c.jurisdiction_code || geo.country || "registry"} · no street pin`,
      }];
    });
  } catch {
    return [];
  }
}

const PUBLIC_DIRECTORIES: Record<string, Array<{ name: string; url: string; note: string }>> = {
  AE: [
    { name: "Dubai Chamber of Commerce", url: "https://www.dubaichamber.com", note: "Member directory and trade services for Dubai" },
    { name: "Abu Dhabi Chamber", url: "https://www.abudhabichamber.ae", note: "Business directory for Abu Dhabi" },
    { name: "Sharjah Chamber of Commerce", url: "https://www.sharjah.gov.ae", note: "Sharjah business and commercial services" },
    { name: "UAE Ministry of Economy", url: "https://www.moec.gov.ae", note: "National commercial registration" },
  ],
  GB: [
    { name: "Companies House", url: "https://find-and-update.company-information.service.gov.uk", note: "Official UK company register" },
    { name: "British Chambers of Commerce", url: "https://www.britishchambers.org.uk", note: "Find a local chamber" },
  ],
  US: [
    { name: "U.S. Chamber of Commerce", url: "https://www.uschamber.com/co/chambers", note: "Find a local chamber of commerce" },
    { name: "SBA Local Assistance", url: "https://www.sba.gov/local-assistance", note: "Official small-business finder by location" },
  ],
  IN: [
    { name: "Ministry of Corporate Affairs", url: "https://www.mca.gov.in", note: "Indian company register" },
    { name: "Federation of Indian Chambers", url: "https://ficci.in", note: "National chamber and member directory" },
  ],
  FR: [
    { name: "Annuaire des Entreprises", url: "https://annuaire-entreprises.data.gouv.fr", note: "Official French business directory" },
    { name: "CCI France", url: "https://www.cci.fr", note: "Chambers of commerce and industry" },
  ],
  DE: [
    { name: "Unternehmensregister", url: "https://www.unternehmensregister.de", note: "Official German company register" },
    { name: "DIHK", url: "https://www.ihk.de", note: "German chambers of commerce" },
  ],
  SG: [{ name: "Singapore Business Federation", url: "https://www.sbf.org.sg", note: "National business chamber" }],
  AU: [{ name: "Australian Business Register", url: "https://abr.business.gov.au", note: "ABN lookup for Australian businesses" }],
  CA: [{ name: "Corporations Canada", url: "https://ised-isde.canada.ca/site/corporations-canada/en", note: "Federal company directory" }],
  SA: [{ name: "Saudi Chambers", url: "https://fsc.org.sa", note: "Federation of Saudi Chambers" }],
  QA: [{ name: "Qatar Chamber", url: "https://www.qatarchamber.com", note: "Qatar business directory and membership" }],
  JP: [{ name: "Japan Chamber of Commerce", url: "https://www.jcci.or.jp", note: "National chamber network" }],
  BR: [{ name: "Receita Federal", url: "https://www.gov.br/receitafederal", note: "Brazilian company registration" }],
  NL: [{ name: "KVK", url: "https://www.kvk.nl", note: "Dutch chamber of commerce register" }],
  IT: [{ name: "Registro Imprese", url: "https://www.registroimprese.it", note: "Italian business register" }],
  ES: [{ name: "Cámaras de Comercio", url: "https://www.camaras.org", note: "Spanish chambers of commerce" }],
  ZA: [{ name: "CIPC", url: "https://www.cipc.co.za", note: "South African company register" }],
};

function curatedDirectories(geo: GeoHit): Place[] {
  const country = (geo.country || "").toUpperCase();
  return (PUBLIC_DIRECTORIES[country] ?? []).slice(0, 3).map((row) =>
    directoryPlace(`dir:${country}:${row.url}`, row.name, row.note, geo, {
      website: row.url,
      score: 0.97,
      why: `Public business directory · ${country}`,
    }),
  );
}

function directoryPlace(
  id: string,
  name: string,
  note: string,
  geo: GeoHit,
  extra: Partial<Place> = {},
): Place {
  return {
    sourceId: id,
    source: "directory",
    name,
    industries: ["directory"],
    city: extra.city || geo.city,
    country: geo.country,
    description: note,
    facts: [note, geo.city ? `Covers ${geo.city}` : ""].filter(Boolean),
    score: 0.9,
    why: `Business directory · ${geo.city || geo.country || "local"}`,
    ...extra,
  };
}

async function searchDirectoryPins(geo: GeoHit, cityLabel: string, radiusKm: number): Promise<Place[]> {
  const places: Place[] = [];
  if (takeToken("nominatim", 50)) {
    const params = new URLSearchParams({
      q: `chamber of commerce ${cityLabel}`,
      format: "json",
      addressdetails: "1",
      limit: "5",
    });
    try {
      const rows = (await fetchJson(`https://nominatim.openstreetmap.org/search?${params}`, {}, 12000)) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const lat = Number(row.lat);
        const lng = Number(row.lon);
        const name = String(row.display_name || "").split(",")[0]?.trim();
        if (!name || Number.isNaN(lat)) continue;
        const dist = haversine(geo.center, { lat, lng });
        if (dist > Math.max(radiusKm, 40)) continue;
        places.push(
          directoryPlace(`dir:nom:${row.place_id}`, name, "Listed in OpenStreetMap as a local chamber or directory", geo, {
            lat,
            lng,
            description: String(row.display_name || ""),
            facts: [String(row.display_name || ""), `${dist.toFixed(1)} km from the city center`].filter(Boolean),
            distanceKm: Math.round(dist * 10) / 10,
            score: scorePlace(dist, radiusKm, "directory"),
            why: `${dist.toFixed(1)} km away · local chamber or directory`,
          }),
        );
      }
    } catch {
      // curated directories still return
    }
  }

  const dLat = Math.max(radiusKm, 15) / 111;
  const dLng = Math.max(radiusKm, 15) / (111 * Math.cos((geo.center.lat * Math.PI) / 180) || 1);
  const box = `${geo.center.lat - dLat},${geo.center.lng - dLng},${geo.center.lat + dLat},${geo.center.lng + dLng}`;
  const ql = `[out:json][timeout:18];(node["name"~"Chamber of Commerce|Business Directory|Yellow Pages|Chambre de Commerce",i](${box});way["name"~"Chamber of Commerce|Business Directory|Yellow Pages|Chambre de Commerce",i](${box}););out center tags 15;`;
  try {
    const json = (await fetchJson(
      "https://overpass-api.de/api/interpreter",
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ data: ql }) },
      18000,
    )) as { elements?: OsmEl[] };
    for (const el of json.elements ?? []) {
      const tags = el.tags || {};
      const name = tags.name || tags["name:en"];
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!name || lat == null || lng == null) continue;
      const dist = haversine(geo.center, { lat, lng });
      const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
      const phone = tags.phone || tags["contact:phone"];
      places.push(
        directoryPlace(`dir:osm:${el.id}`, name, tags.description || "Local business directory or chamber", geo, {
          lat,
          lng,
          website: tags.website || tags["contact:website"],
          city: tags["addr:city"] || geo.city,
          facts: [
            street ? `Address: ${street}` : "",
            phone ? `Phone: ${phone}` : "",
            tags.opening_hours ? `Hours: ${tags.opening_hours}` : "",
            tags.email || tags["contact:email"] ? `Email: ${tags.email || tags["contact:email"]}` : "",
            `${dist.toFixed(1)} km from the city center`,
          ].filter(Boolean),
          distanceKm: Math.round(dist * 10) / 10,
          score: scorePlace(dist, radiusKm, "directory"),
          why: `${dist.toFixed(1)} km away · mapped chamber or directory`,
        }),
      );
    }
  } catch {
    // nominatim and curated rows still stand
  }
  return places;
}

async function searchDirectories(geo: GeoHit, cityLabel: string, radiusKm: number): Promise<Place[]> {
  const found: Place[] = [];
  const country = (geo.country || "").toUpperCase();
  const city = geo.city || cityLabel;
  for (const row of PUBLIC_DIRECTORIES[country] ?? []) {
    found.push(
      directoryPlace(`dir:${country}:${row.url}`, row.name, row.note, geo, {
        website: row.url,
        city,
        country,
        score: 0.97,
        why: `Public business directory · ${country}`,
      }),
    );
  }
  const q = encodeURIComponent(city || country || "business");
  found.push(
    directoryPlace(`dir:oc:${q}`, "OpenCorporates", `Company search for ${city || country || "this place"}`, geo, {
      website: `https://opencorporates.com/companies?q=${q}`,
      score: 0.8,
      why: "Open company directory",
    }),
    directoryPlace(`dir:osm-search:${q}`, "OpenStreetMap business search", `Mapped businesses in ${city || "this area"}`, geo, {
      website: `https://www.openstreetmap.org/search?query=${encodeURIComponent(`shop in ${city}`)}`,
      score: 0.78,
      why: "Open map directory",
    }),
  );

  const pins = await searchDirectoryPins(geo, city || cityLabel, radiusKm);
  found.push(...pins);

  if (country && takeToken("wikidata", 20)) {
    const point = `Point(${geo.center.lng} ${geo.center.lat})`;
    const sparql = `
SELECT ?item ?itemLabel ?coord ?website WHERE {
  {
    SERVICE wikibase:around {
      ?item wdt:P625 ?coord .
      bd:serviceParam wikibase:center "${point}"^^geo:wktLiteral .
      bd:serviceParam wikibase:radius "50" .
    }
    ?item wdt:P31/wdt:P279* wd:Q102755 .
  } UNION {
    ?item wdt:P31/wdt:P279* wd:Q102755 .
    ?item wdt:P17 ?c .
    ?c wdt:P297 "${country}" .
  }
  OPTIONAL { ?item wdt:P856 ?website }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 12`;
    try {
      const params = new URLSearchParams({ query: sparql, format: "json" });
      const json = (await fetchJson(
        `https://query.wikidata.org/sparql?${params}`,
        { headers: { Accept: "application/sparql-results+json" } },
        14000,
      )) as { results?: { bindings?: Array<Record<string, { value: string }>> } };
      for (const row of json.results?.bindings ?? []) {
        const id = (row.item?.value || "").split("/").pop();
        const name = row.itemLabel?.value;
        if (!id || !name) continue;
        const coord = row.coord?.value || "";
        const m = coord.match(/Point\(([-\d.]+)\s+([-\d.]+)\)/);
        const lng = m ? Number(m[1]) : undefined;
        const lat = m ? Number(m[2]) : undefined;
        const dist = lat != null && lng != null ? haversine(geo.center, { lat, lng }) : undefined;
        found.push(
          directoryPlace(`dir:wd:${id}`, name, "Chamber of commerce", geo, {
            lat,
            lng,
            website: row.website?.value || `https://www.wikidata.org/wiki/${id}`,
            distanceKm: dist != null ? Math.round(dist * 10) / 10 : undefined,
            facts: ["Chamber of commerce", dist != null ? `${dist.toFixed(1)} km from the city center` : `Country ${country}`],
            score: lat != null ? 0.93 : 0.86,
            why: lat != null ? "Wikidata · local chamber of commerce" : `Wikidata · chamber of commerce · ${country}`,
          }),
        );
      }
    } catch {
      // curated rows still stand
    }
  }

  const seen = new Set<string>();
  return found.filter((row) => {
    const key = row.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupe(places: Place[]): Place[] {
  const kept: Place[] = [];
  for (const p of places) {
    const twin = kept.find((k) => {
      if (trigram(k.name, p.name) < 0.62) return false;
      if (k.lat == null || p.lat == null || k.lng == null || p.lng == null) return k.source !== p.source;
      return haversine({ lat: k.lat, lng: k.lng }, { lat: p.lat, lng: p.lng }) < 0.35;
    });
    if (!twin) kept.push(p);
    else if (p.score > twin.score) kept[kept.indexOf(twin)] = p;
  }
  return kept;
}

function trigram(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    const padded = `  ${s.toLowerCase()} `;
    for (let i = 0; i < padded.length - 2; i++) set.add(padded.slice(i, i + 3));
    return set;
  };
  const t1 = grams(a);
  const t2 = grams(b);
  if (!t1.size || !t2.size) return 0;
  let inter = 0;
  for (const t of t1) if (t2.has(t)) inter++;
  return (2 * inter) / (t1.size + t2.size);
}

export async function runDiscovery(text: string, radiusKm: number): Promise<SearchPayload> {
  const cacheKey = `${text.trim().toLowerCase()}|${radiusKm}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return { ...hit.payload, tookMs: 0 };
  }

  const started = Date.now();
  const where = explicitLocation(text);
  const directoryIntent = /\b(director(?:y|ies)|chambers?|yellow pages|annuaire)\b/i.test(text);
  const geo = where ? await geocodePlace(where) : null;

  if (directoryIntent) {
    const directories = geo ? await searchDirectories(geo, where || geo.city || "", radiusKm) : [];
    const payload: SearchPayload = {
      results: directories,
      coverageNote: geo
        ? directories.length
          ? undefined
          : `No public directory found for “${where}”. Try “business directories in Dubai”.`
        : "Add a city, such as “business directories in London”.",
      sourcesUsed: geo ? ["nominatim", "directories"] : [],
      center: geo?.center,
      city: geo?.city,
      country: geo?.country,
      directories,
      tookMs: Date.now() - started,
    };
    cache.set(cacheKey, { at: Date.now(), payload });
    return payload;
  }

  const goods = productQuery(text);
  const keywords = keywordsFrom(goods);
  const vertical = verticalFor(keywords);

  const amenity = amenityFor(keywords);
  const shops = shopFilters(vertical);
  const placeFilters =
    shops ??
    (vertical === "place"
      ? [amenity === "hotel" ? `["tourism"="hotel"]` : amenity === "office" ? `["office"]` : `["amenity"="${amenity}"]`]
      : null);
  const label = shops ? vertical : amenity;

  const settled = await Promise.allSettled([
    geo && placeFilters ? searchOverpass(geo, placeFilters, radiusKm, label) : Promise.resolve([]),
    geo && !shops ? searchWikidata(geo, amenity, radiusKm) : Promise.resolve([]),
    geo ? searchRegistry(text, geo) : Promise.resolve([]),
    searchProducts(goods, vertical),
    vertical === "place" ? Promise.resolve(null) : explainItem(goods),
    geo ? Promise.resolve(curatedDirectories(geo)) : Promise.resolve([]),
  ]);
  const batches = settled.slice(0, 4).map((s) => (s.status === "fulfilled" ? (s.value as Place[]) : []));
  const summary = settled[4].status === "fulfilled" ? settled[4].value : null;
  const directories = settled[5].status === "fulfilled" ? (settled[5].value as Place[]) : [];
  const sourcesUsed: string[] = [];
  if (geo) sourcesUsed.push("nominatim");
  if (batches[0].length) sourcesUsed.push("overpass");
  if (batches[1].length) sourcesUsed.push("wikidata");
  if (batches[2].length) sourcesUsed.push("opencorporates");
  if (batches[3].length) sourcesUsed.push("catalog");

  const results = dedupe(batches.flat())
    .sort((a, b) => {
      if (geo) {
        const rank = (p: Place) => (p.lat != null ? 0 : 1);
        return rank(a) - rank(b) || (a.distanceKm ?? 99) - (b.distanceKm ?? 99) || b.score - a.score;
      }
      const rank = (p: Place) => (p.source === "catalog" ? 0 : 1);
      return rank(a) - rank(b) || b.score - a.score;
    })
    .slice(0, 48);

  const coverageNote =
    results.length === 0
      ? `No product or shop matches for “${goods}”. Try a simpler name, such as olive oil, sneakers, or headphones.`
      : undefined;

  const payload: SearchPayload = {
    results,
    coverageNote,
    sourcesUsed,
    center: geo?.center,
    city: geo?.city,
    country: geo?.country,
    summary: summary ?? undefined,
    directories,
    tookMs: Date.now() - started,
  };
  cache.set(cacheKey, { at: Date.now(), payload });
  return payload;
}
