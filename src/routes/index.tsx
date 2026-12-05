import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Shell } from "@/components/shell";
import { MapPanel } from "@/components/map-panel";
import { searchPlaces } from "@/lib/discovery.functions";
import { createBoard, deleteProfile, listBoards, listProfiles, savePlace, saveProfile } from "@/lib/crm.functions";
import type { Place, PlaceSource, SearchPayload, TargetProfile } from "@/lib/discovery/types";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/")({ component: SearchPage });

const DUBAI = { lat: 25.2048, lng: 55.2708 };
const SOURCE_LABEL: Record<PlaceSource, string> = {
  overpass: "Nearby shops",
  wikidata: "Wikidata",
  opencorporates: "Company register",
  catalog: "Product record",
  directory: "Directory",
};

const EXAMPLES = [
  { label: "Dubai", query: "business directories in Dubai" },
  { label: "London", query: "business directories in London" },
  { label: "Paris", query: "business directories in Paris" },
  { label: "New York", query: "business directories in New York" },
  { label: "Singapore", query: "business directories in Singapore" },
  { label: "Mumbai", query: "business directories in Mumbai" },
];

function tidyIndustry(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "company") return null;
  if (/^[a-z]{2}:/i.test(trimmed) && !trimmed.toLowerCase().startsWith("en:")) return null;
  const label = trimmed.replace(/^en:/i, "").replaceAll("_", " ").replaceAll("-", " ").trim();
  if (!label || label.length > 28) return null;
  if (/^(product|products|item|items)$/i.test(label)) return null;
  return label;
}

function SearchPage() {
  const { user } = useCurrentUserState();
  const [text, setText] = useState("business directories in Dubai");
  const [radius, setRadius] = useState(8);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SearchPayload | null>(null);
  const [selected, setSelected] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<TargetProfile[]>([]);
  const [boards, setBoards] = useState<{ id: string; name: string }[]>([]);
  const [listId, setListId] = useState("");
  const [lensName, setLensName] = useState("");
  const [sourceFilter, setSourceFilter] = useState<PlaceSource | "all">("all");
  const [tag, setTag] = useState<string | "all">("all");

  useEffect(() => {
    if (!user) {
      setProfiles([]);
      return;
    }
    listProfiles().then(setProfiles).catch(() => setProfiles([]));
    listBoards()
      .then((rows) => {
        setBoards(rows);
        setListId((current) => current || rows[0]?.id || "");
      })
      .catch(() => setBoards([]));
  }, [user]);

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of data?.results ?? []) {
      for (const raw of p.industries) {
        const label = tidyIndustry(raw);
        if (!label) continue;
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label]) => label);
  }, [data]);

  const visible = useMemo(() => {
    return (data?.results ?? []).filter((p) => {
      if (sourceFilter !== "all" && p.source !== sourceFilter) return false;
      if (tag !== "all" && !p.industries.some((raw) => tidyIndustry(raw) === tag)) return false;
      return true;
    });
  }, [data, sourceFilter, tag]);

  async function run(nextText = text, nextRadius = radius) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setTag("all");
    try {
      const res = await searchPlaces({ data: { text: nextText, radiusKm: Number.isFinite(nextRadius) ? nextRadius : 8 } });
      setData(res);
      setSelected(res.results[0]?.sourceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  async function onSearch(e: React.FormEvent) {
    e.preventDefault();
    await run();
  }

  async function onSave(p: Place) {
    if (!user) {
      setNotice("Sign in to keep this place on a private list.");
      return;
    }
    try {
      const boardsNow = boards.length ? boards : await listBoards();
      let target = listId || boardsNow[0]?.id;
      if (!target) {
        const created = await createBoard({ data: { name: "Prospects" } });
        target = created.id;
        setBoards([{ id: created.id, name: created.name }]);
      }
      const saved = await savePlace({ data: { listId: target, place: p } });
      setListId(target);
      setNotice(
        saved.already ? `“${p.name}” is already on that list.` : `Saved “${p.name}” to your pipeline.`,
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not save");
    }
  }

  async function onSaveProfile() {
    if (!user) {
      setNotice("Sign in to keep a named location lens.");
      return;
    }
    const name = lensName.trim() || text.trim();
    if (!name) return;
    await saveProfile({
      data: {
        name,
        keywords: text,
        radiusKm: radius,
        centerLat: data?.center?.lat,
        centerLng: data?.center?.lng,
        city: data?.city,
        country: data?.country,
      },
    });
    setProfiles(await listProfiles());
    setLensName("");
    setNotice(`Saved lens “${name}”.`);
  }

  const center = data?.center ?? DUBAI;
  const hasShops = visible.some((p) => p.lat != null && p.lng != null);

  return (
    <Shell>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-accent">Directory</p>
          <h1 className="font-display text-3xl text-ink">Discover local business directories</h1>
          <p className="max-w-xl text-sm text-muted">
            Search a city. Chambers of commerce, company registers, and mapped directories come back with a link, coverage, and a pin when the record has one.
          </p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example.label}
            type="button"
            className="rounded-full border border-line bg-surface px-3 py-2 text-sm"
            onClick={() => {
              setText(example.query);
              void run(example.query, radius);
            }}
          >
            {example.label}
          </button>
        ))}
      </div>
      {profiles.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {profiles.map((p) => (
            <span key={p.id} className="inline-flex items-center rounded-full border border-line bg-surface">
            <button
              type="button"
              className="rounded-full px-3 py-2 text-sm"
              onClick={() => {
                setText(p.keywords);
                setRadius(Number(p.radius_km) || 8);
                void run(p.keywords, Number(p.radius_km) || 8);
              }}
            >
              {p.name}
            </button>
            <button
              type="button"
              className="rounded-full px-2 py-2 text-sm text-muted"
              aria-label={`Remove lens ${p.name}`}
              onClick={async () => {
                await deleteProfile({ data: { id: p.id } });
                setProfiles((prev) => prev.filter((row) => row.id !== p.id));
              }}
            >
              ×
            </button>
            </span>
          ))}
        </div>
      )}

      <form onSubmit={onSearch} className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-3">
        <label className="block min-w-48 flex-1">
          <span className="sr-only">Search</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-xl border border-line bg-bg px-3 py-3 text-ink outline-none focus:border-primary"
            aria-label="What and where to search"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-muted">
          Radius
          <input
            type="number"
            min={1}
            max={40}
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
            className="w-20 rounded-xl border border-line bg-bg px-2 py-3 text-ink"
            aria-label="Radius in kilometers"
          />
          km
        </label>
        <label className="flex items-center gap-2 text-sm text-muted">
          Lens
          <input
            value={lensName}
            onChange={(e) => setLensName(e.target.value)}
            placeholder="Name"
            aria-label="Lens name"
            className="w-28 rounded-xl border border-line bg-bg px-2 py-3 text-ink"
          />
        </label>
        <button
          type="button"
          onClick={onSaveProfile}
          className="rounded-xl border border-line bg-bg px-4 py-3 text-sm"
        >
          Save lens
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-primary px-5 py-3 font-medium text-primary-fg disabled:opacity-60"
        >
          {busy ? "Searching…" : "Search"}
        </button>
      </form>

      {error && (
        <p className="mb-3 rounded-xl border border-accent/40 bg-surface px-3 py-2 text-sm text-accent" role="alert">
          {error}
        </p>
      )}
      {data?.coverageNote && (
        <p className="mb-3 rounded-xl border border-line bg-bg px-3 py-2 text-sm text-muted">{data.coverageNote}</p>
      )}
      {notice && <p className="mb-3 text-sm text-primary">{notice}</p>}
      {data && (
        <p className="mb-3 text-sm text-muted">
          {(data.directories?.length ?? 0) > 0
            ? `${data.directories?.length} directories${hasShops ? ` · ${visible.filter((p) => p.lat != null).length} on the map` : ""}`
            : `${visible.filter((p) => p.source === "catalog").length} products${hasShops ? ` · ${visible.filter((p) => p.lat != null).length} nearby shops` : ""}`}
          {" · "}
          {data.tookMs} ms
        </p>
      )}

      {data && (
        <div className="mb-3 flex flex-wrap gap-2">
          {(["all", "directory", "catalog", "overpass", "wikidata", "opencorporates"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSourceFilter(s)}
              className={`rounded-full px-3 py-2 text-sm ${sourceFilter === s ? "bg-primary text-primary-fg" : "border border-line bg-surface"}`}
            >
              {s === "all" ? "All" : SOURCE_LABEL[s]}
            </button>
          ))}
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTag(tag === t ? "all" : t)}
              className={`rounded-full px-3 py-2 text-sm ${tag === t ? "bg-accent text-primary-fg" : "border border-line bg-surface"}`}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      <div className={hasShops ? "grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]" : "grid gap-4"}>
        {hasShops && (
        <section className="overflow-hidden rounded-card border border-line bg-surface">
          <div className="h-80 lg:h-[34rem]">
            <MapPanel center={center} places={visible} selectedId={selected} onSelect={setSelected} />
          </div>
          <p className="border-t border-line px-3 py-2 text-xs text-muted">
            {visible.filter((p) => p.lat != null).length} pins near {data?.city || "the search"} · {data?.sourcesUsed.join(" + ")}
          </p>
        </section>
        )}

        <section className={`grid max-h-[40rem] grid-cols-1 gap-2 overflow-auto sm:grid-cols-2 ${hasShops ? "" : "lg:grid-cols-3"}`}>
          {!data && !busy && (
            <div className="rounded-card border border-dashed border-line bg-surface p-6 text-sm text-muted sm:col-span-2 lg:col-span-3">
              Pick a city. Each card is a chamber, register, or business directory you can open.
            </div>
          )}
          {data?.summary && (
            <article className="rounded-card border border-line bg-bg p-3 sm:col-span-2 lg:col-span-3">
              <p className="text-xs uppercase tracking-wide text-accent">Category note</p>
              <h2 className="font-display text-lg">{data.summary.title}</h2>
              <p className="mt-1 line-clamp-3 text-sm text-muted">{data.summary.extract}</p>
            </article>
          )}
          {busy &&
            [0, 1, 2].map((i) => (
              <div key={i} className="h-36 animate-pulse rounded-card border border-line bg-surface" />
            ))}
          {visible.map((p) => (
            <article
              key={p.sourceId}
              className={`rounded-card border bg-surface p-3 ${selected === p.sourceId ? "border-primary" : "border-line"}`}
            >
              <button type="button" className="flex w-full gap-3 text-left" onClick={() => setSelected(p.sourceId)}>
                {p.image ? (
                  <img src={p.image} alt="" className="h-16 w-16 shrink-0 rounded-xl border border-line object-cover" />
                ) : null}
                <span className="min-w-0">
                  <span className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-lg leading-tight">{p.name}</h2>
                    <span className="shrink-0 text-xs text-muted">
                      {p.distanceKm != null ? `${p.distanceKm} km` : p.brand || "item"}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs uppercase tracking-wide text-primary">
                    {SOURCE_LABEL[p.source]}
                    {tidyIndustry(p.industries[0] || "") ? ` · ${tidyIndustry(p.industries[0] || "")}` : ""}
                  </span>
                  {p.brand && <span className="mt-1 block text-sm">Brand · {p.brand}</span>}
                  {(p.facts ?? []).slice(0, 3).map((fact) => (
                    <span key={fact} className="mt-1 block text-sm text-muted">{fact}</span>
                  ))}
                  {!p.facts?.length && <span className="mt-1 block text-sm text-muted">{p.why}</span>}
                </span>
              </button>
              {selected === p.sourceId && (
                <div className="mt-3 space-y-2 border-t border-line pt-3">
                  {p.image && (
                    <img src={p.image} alt="" className="h-28 w-28 rounded-xl border border-line object-cover" />
                  )}
                  {p.brand && <p className="text-sm">Brand · {p.brand}</p>}
                  {p.facts?.map((fact) => (
                    <p key={fact} className="text-sm text-muted">{fact}</p>
                  ))}
                  {!p.facts?.length && p.description && <p className="text-sm text-muted">{p.description}</p>}
                  <p className="text-xs text-muted">
                    {[p.city, p.country].filter(Boolean).join(", ") || "Location from the search center"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {p.website && (
                      <a className="text-sm text-primary underline" href={p.website} target="_blank" rel="noreferrer">
                        Website
                      </a>
                    )}
                    {p.lat != null && p.lng != null && (
                      <a
                        className="text-sm text-primary underline"
                        href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lng}#map=17/${p.lat}/${p.lng}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Map pin
                      </a>
                    )}
                    {user && boards.length > 0 && (
                      <label className="text-xs text-muted">
                        List
                        <select
                          value={listId}
                          onChange={(e) => setListId(e.target.value)}
                          aria-label="List to save into"
                          className="ml-2 rounded-lg border border-line bg-bg px-2 py-2 text-sm text-ink"
                        >
                          {boards.map((b) => (
                            <option key={b.id} value={b.id}>{b.name}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => onSave(p)}
                      className="rounded-full bg-primary px-3 py-2 text-sm text-primary-fg"
                    >
                      Save to list
                    </button>
                    {!user && (
                      <Link to="/login" className="self-center text-sm text-accent">
                        Sign in to save
                      </Link>
                    )}
                  </div>
                </div>
              )}
            </article>
          ))}
          {data && visible.length === 0 && !busy && (
            <p className="rounded-card border border-dashed border-line bg-surface p-4 text-sm text-muted sm:col-span-2">
              Nothing matches these filters. Clear a source or category chip.
            </p>
          )}
        </section>
      </div>
    </Shell>
  );
}
