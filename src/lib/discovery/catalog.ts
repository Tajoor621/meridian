import type { Place } from "./types";

const UA = "MeridianDiscovery/1.0 (contact: hello@meridian.local)";

export type Vertical = "food" | "clothing" | "electronics" | "place" | "general";

const FOOD = new Set([
  "food", "foods", "foodstuff", "foodstuffs", "grocery", "groceries", "rice", "oil", "olive",
  "chocolate", "snack", "snacks", "milk", "bread", "coffee", "tea", "spice", "spices", "pasta",
  "cereal", "cheese", "juice", "supermarket", "basmati", "flour", "sugar", "meat", "fruit",
  "vegetable", "vegetables", "sauce", "honey", "butter", "yogurt", "biscuit", "biscuits",
]);
const CLOTH = new Set([
  "clothing", "clothes", "cloth", "shirt", "shirts", "dress", "dresses", "jeans", "jacket",
  "shoe", "shoes", "sneaker", "sneakers", "fashion", "apparel", "linen", "garment", "garments",
  "wear", "tshirt", "hoodie", "coat", "trousers", "pants", "abaya", "saree", "suit",
]);
const ELEC = new Set([
  "electronics", "electronic", "phone", "phones", "laptop", "laptops", "headphone", "headphones",
  "camera", "tablet", "computer", "computers", "earbuds", "tv", "television", "gadget", "gadgets",
  "charger", "speaker", "monitor", "console", "iphone", "android", "smartwatch",
]);

const BEAUTY = new Set(["cream", "cosmetic", "perfume", "soap", "shampoo", "skincare", "lotion", "makeup"]);
const HOME = new Set(["maker", "kettle", "blender", "vacuum", "fridge", "toaster", "iron", "lamp"]);

export function verticalFor(keywords: string[]): Vertical {
  if (keywords.some((k) => ["furniture", "sofa", "mattress"].includes(k))) return "general";
  if (keywords.some((k) => ELEC.has(k) || HOME.has(k))) return "electronics";
  if (keywords.some((k) => CLOTH.has(k))) return "clothing";
  if (keywords.some((k) => BEAUTY.has(k))) return "general";
  if (keywords.some((k) => FOOD.has(k))) return "food";
  if (keywords.some((k) => ["restaurant", "cafe", "hotel", "bar", "pharmacy"].includes(k))) return "place";
  return "general";
}

export function shopFilters(vertical: Vertical): string[] | null {
  if (vertical === "food") return [`["shop"="supermarket"]`, `["shop"="convenience"]`, `["shop"="greengrocer"]`, `["shop"="bakery"]`, `["shop"="butcher"]`];
  if (vertical === "clothing") return [`["shop"="clothes"]`, `["shop"="shoes"]`, `["shop"="boutique"]`, `["shop"="fashion"]`];
  if (vertical === "electronics") return [`["shop"="electronics"]`, `["shop"="mobile_phone"]`, `["shop"="computer"]`, `["shop"="appliance"]`];
  if (vertical === "general") return [`["shop"="department_store"]`, `["shop"="cosmetics"]`, `["shop"="furniture"]`, `["shop"="supermarket"]`];
  return null;
}

type OffProduct = {
  code?: string;
  product_name?: string;
  brands?: string;
  categories?: string;
  image_front_small_url?: string;
  image_front_url?: string;
  ingredients_text?: string;
  quantity?: string;
  countries?: string;
  nutriscore_grade?: string;
  nutriments?: Record<string, number>;
  url?: string;
  catalogKind?: "food" | "goods";
};

let catalogChain: Promise<unknown> = Promise.resolve();

function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = catalogChain.then(fn, fn);
  catalogChain = run.then(
    () => new Promise((resolve) => setTimeout(resolve, 220)),
    () => new Promise((resolve) => setTimeout(resolve, 220)),
  );
  return run;
}

async function fetchCatalog(hosts: string[], query: string): Promise<OffProduct[]> {
  return queued(async () => {
    const params = new URLSearchParams({
      search_terms: query,
      search_simple: "1",
      action: "process",
      json: "1",
      page_size: "6",
      fields:
        "code,product_name,brands,categories,image_front_small_url,image_front_url,ingredients_text,quantity,countries,nutriscore_grade,url,nutriments",
    });
    for (const base of hosts) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const res = await fetch(`${base}/cgi/search.pl?${params}`, {
          signal: ctrl.signal,
          headers: { "User-Agent": UA, Accept: "application/json" },
        });
        const text = await res.text();
        if (!res.ok || !text.trim().startsWith("{")) continue;
        const json = JSON.parse(text) as { products?: OffProduct[] };
        if (json.products?.length) return json.products;
      } catch {
        // try the next mirror
      } finally {
        clearTimeout(timer);
      }
    }
    return [];
  });
}

type WikiHit = { id: string; label: string; description?: string };

async function searchWikidataGoods(query: string): Promise<Place[]> {
  const searchParams = new URLSearchParams({
    action: "wbsearchentities",
    search: query,
    language: "en",
    format: "json",
    limit: "8",
    type: "item",
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const found = await fetch(`https://www.wikidata.org/w/api.php?${searchParams}`, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!found.ok) return [];
    const data = (await found.json()) as { search?: WikiHit[] };
    const rows = (data.search ?? []).filter((row) => goodsLike(row.label, row.description || "", query));
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id).join("|");
    const entityParams = new URLSearchParams({
      action: "wbgetentities",
      ids,
      props: "claims",
      format: "json",
    });
    const detail = await fetch(`https://www.wikidata.org/w/api.php?${entityParams}`, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    const entities = detail.ok
      ? ((await detail.json()) as { entities?: Record<string, { claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: string } } }>> }> }).entities
      : undefined;
    return rows.map((row) => {
      const file = entities?.[row.id]?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
      const image = file
        ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=320`
        : undefined;
      return {
        sourceId: `wd-goods:${row.id}`,
        source: "catalog" as const,
        name: row.label,
        industries: ["product"],
        image,
        description: row.description,
        facts: [row.description, `Wikidata ${row.id}`].filter(Boolean) as string[],
        website: `https://www.wikidata.org/wiki/${row.id}`,
        score: 0.84,
        why: `Wikidata · ${row.description || "product"}`,
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function goodsLike(label: string, description: string, query: string): boolean {
  const d = description.toLowerCase();
  if (/human|politician|film|album|municipality|village in|city in|river in|footballer|singer|musician|born in|patent|act of|statute|engineer|discipline|cooperative|university|language|scientific article|family name|surname|given name|episode|television|band\b|single by|journal|protein|gene|disease|song by|mill where|species of|taxon|disambiguation|chemical compound|wikimedia/.test(d)) {
    return false;
  }
  if (/product|brand|food|dish|clothing|garment|shoe|device|electronic|phone|computer|appliance|beverage|snack|cosmetic|toy|furniture|camera|headphone|shirt|oil|rice|fabric|wear|grocery|retail/.test(d)) {
    return true;
  }
  const first = query.toLowerCase().split(/\s+/)[0] ?? "";
  return first.length > 2 && label.toLowerCase().includes(first);
}

function nutrient(p: OffProduct, key: string, label: string, unit: string): string {
  const raw = p.nutriments?.[key];
  if (raw == null || Number.isNaN(Number(raw))) return "";
  return `${label}: ${Number(raw).toFixed(1)} ${unit}`;
}

function tidyCategory(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[a-z]{2}:/i.test(trimmed) && !trimmed.toLowerCase().startsWith("en:")) return null;
  const label = trimmed.replace(/^en:/i, "").replaceAll("-", " ").replaceAll("_", " ").trim();
  if (!label || label.length > 32) return null;
  if (/^(products?|foods?|groceries)$/i.test(label)) return null;
  return label;
}

function toPlace(p: OffProduct): Place | null {
  const name = (p.product_name || "").trim();
  if (!name || !p.code) return null;
  const categories = (p.categories || "")
    .split(",")
    .map((c) => tidyCategory(c))
    .filter((c): c is string => Boolean(c))
    .slice(0, 3);
  const facts = [
    p.brands ? `Brand: ${p.brands}` : "",
    p.quantity ? `Size: ${p.quantity}` : "",
    p.countries ? `Sold in: ${p.countries}` : "",
    p.nutriscore_grade ? `Nutri-Score: ${String(p.nutriscore_grade).toUpperCase()}` : "",
    nutrient(p, "energy-kcal_100g", "Energy", "kcal / 100g"),
    nutrient(p, "fat_100g", "Fat", "g / 100g"),
    nutrient(p, "sugars_100g", "Sugars", "g / 100g"),
    nutrient(p, "proteins_100g", "Protein", "g / 100g"),
    p.ingredients_text ? `Ingredients: ${p.ingredients_text.slice(0, 420)}` : "",
  ].filter(Boolean);
  const kind = p.catalogKind ?? (p.nutriscore_grade || p.ingredients_text ? "food" : "goods");
  return {
    sourceId: `${kind}:${p.code}`,
    source: "catalog",
    name,
    brand: p.brands,
    industries: categories.length ? categories : [kind === "food" ? "food" : "product"],
    image: p.image_front_small_url || p.image_front_url,
    description: facts[0],
    facts,
    website: p.url,
    score: 0.9,
    why: `${kind === "food" ? "Open Food Facts" : "Open Products Facts"} · product record ${p.code}`,
  };
}

const CATEGORY_SAMPLES: Record<string, string[]> = {
  clothing: ["shirt", "jeans", "dress", "sneakers", "jacket", "hoodie"],
  clothes: ["shirt", "jeans", "dress", "sneakers"],
  apparel: ["shirt", "dress", "jacket"],
  fashion: ["dress", "sneakers", "jacket"],
  foodstuffs: ["olive oil", "rice", "chocolate", "pasta", "honey", "cereal"],
  foodstuff: ["olive oil", "rice", "chocolate", "pasta"],
  food: ["olive oil", "rice", "chocolate", "pasta", "milk"],
  groceries: ["olive oil", "rice", "pasta", "cereal"],
  grocery: ["olive oil", "rice", "pasta"],
  electronics: ["headphones", "laptop", "smartphone", "tablet", "camera", "speaker"],
  electronic: ["headphones", "laptop", "smartphone"],
  gadgets: ["headphones", "smartphone", "speaker"],
  shopping: ["shirt", "olive oil", "headphones", "sneakers"],
};

/** Product records for food, clothing, electronics, or any other goods query. */
export async function explainItem(query: string): Promise<{ title: string; extract: string; url?: string; image?: string } | null> {
  const q = query.trim();
  if (q.length < 2) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const search = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: q,
      srlimit: "1",
      format: "json",
    });
    const found = await fetch(`https://en.wikipedia.org/w/api.php?${search}`, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!found.ok) return null;
    const title = ((await found.json()) as { query?: { search?: Array<{ title: string }> } }).query?.search?.[0]?.title;
    if (!title) return null;
    const page = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!page.ok) return null;
    const body = (await page.json()) as { title?: string; extract?: string; content_urls?: { desktop?: { page?: string } }; thumbnail?: { source?: string } };
    if (!body.extract) return null;
    return {
      title: body.title || title,
      extract: body.extract,
      url: body.content_urls?.desktop?.page,
      image: body.thumbnail?.source,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Product records for food, clothing, electronics, or any other goods query. */
export async function searchProducts(query: string, vertical: Vertical): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 2 || vertical === "place") return [];
  const key = q.toLowerCase();
  const samples = CATEGORY_SAMPLES[key];
  const queries = samples ? [...samples] : [q];
  const tail = q.split(/\s+/).at(-1);
  if (!samples && tail && tail.length > 3 && tail.toLowerCase() !== key) queries.push(tail);

  const jobs: Promise<OffProduct[]>[] = [];
  for (const term of queries) {
    if (vertical === "food" || vertical === "general") {
      jobs.push(fetchCatalog(["https://world.openfoodfacts.org", "https://us.openfoodfacts.org"], term).then((rows) => rows.map((row) => ({ ...row, catalogKind: "food" as const }))));
    }
    if (vertical !== "food") {
      jobs.push(fetchCatalog(["https://world.openproductsfacts.org"], term).then((rows) => rows.map((row) => ({ ...row, catalogKind: "goods" as const }))));
    }
  }
  if (vertical === "general" || /beauty|cosmetic|skincare|soap|perfume/.test(q)) {
    jobs.push(fetchCatalog(["https://world.openbeautyfacts.org"], q).then((rows) => rows.map((row) => ({ ...row, catalogKind: "goods" as const }))));
  }
  const [batches, ...wikiBatches] = await Promise.all([
    Promise.all(jobs),
    ...queries.map((term) => searchWikidataGoods(term)),
  ]);
  const seen = new Set<string>();
  const places: Place[] = [];
  const push = (place: Place | null) => {
    if (!place || seen.has(place.name.toLowerCase()) || seen.has(place.sourceId)) return;
    seen.add(place.sourceId);
    seen.add(place.name.toLowerCase());
    places.push(place);
  };
  for (const batch of batches) {
    for (const raw of batch) push(toPlace(raw));
  }
  for (const batch of wikiBatches) for (const place of batch) push(place);
  return places.slice(0, 36);
}
