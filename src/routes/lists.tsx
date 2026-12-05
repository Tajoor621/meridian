import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import { SignInGate } from "@/lib/auth/gates";
import { getBoard, listBoards, updateItem, createBoard, deleteItem, deleteBoard } from "@/lib/crm.functions";
import type { BoardItem } from "@/lib/crm.functions";

export const Route = createFileRoute("/lists")({
  validateSearch: (search: Record<string, unknown>) => ({
    id: typeof search.id === "string" ? search.id : "",
  }),
  component: ListsPage,
});

const STATUSES = ["lead", "contacted", "qualified", "won", "lost"] as const;

function ListsPage() {
  return (
    <Shell>
      <SignInGate fallback={<SignedOutLists />}>
        <Pipeline />
      </SignInGate>
    </Shell>
  );
}

function SignedOutLists() {
  return (
    <div className="rounded-card border border-line bg-surface p-8">
      <h1 className="font-display text-3xl">Your pipeline stays private</h1>
      <p className="mt-2 max-w-md text-sm text-muted">
        Sign in to save places, move them from lead to won, and export a CSV.
      </p>
      <Link to="/login" className="mt-4 inline-block rounded-full bg-primary px-4 py-2 text-sm text-primary-fg">
        Sign in
      </Link>
    </div>
  );
}

function Pipeline() {
  const { id } = Route.useSearch();
  const navigate = useNavigate();
  const [boards, setBoards] = useState<{ id: string; name: string; count: number }[]>([]);
  const [items, setItems] = useState<BoardItem[]>([]);
  const [name, setName] = useState("");
  const [active, setActive] = useState<BoardItem | null>(null);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [contact, setContact] = useState("");
  const [log, setLog] = useState<{ id: string; action: string; created_at: string; list_item_id: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  async function refreshBoards() {
    const rows = await listBoards();
    setBoards(rows);
    if (!id && rows[0]) navigate({ to: "/lists", search: { id: rows[0].id } });
  }

  useEffect(() => {
    refreshBoards().catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!id) return;
    getBoard({ data: { listId: id } })
      .then((res) => {
        if (!res) return;
        setName(res.list.name);
        setItems(res.items);
        setLog(res.log);
        setActive(res.items[0] ?? null);
        setNotes(res.items[0]?.notes ?? "");
        setTags(res.items[0]?.tags ?? "");
        setContact(res.items[0]?.last_contact ?? "");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load list"));
  }, [id]);

  async function changeStatus(item: BoardItem, status: (typeof STATUSES)[number]) {
    await updateItem({ data: { itemId: item.id, status } });
    setItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, status } : p)));
  }

  function exportCsv() {
    const header = ["name", "status", "city", "source", "notes", "website"];
    const lines = items.map((i) =>
      [i.entity.name, i.status, i.entity.city ?? "", i.source ?? "", i.notes, i.entity.website ?? ""]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name || "list"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-accent">Lightweight CRM</p>
          <h1 className="font-display text-3xl">{name || "Pipeline"}</h1>
        </div>
        <button
          type="button"
          onClick={async () => {
            if (!id) return;
            await deleteBoard({ data: { listId: id } });
            const rows = await listBoards();
            setBoards(rows);
            navigate({ to: "/lists", search: { id: rows[0]?.id ?? "" } });
          }}
          className="rounded-full border border-line bg-surface px-4 py-2 text-sm"
        >
          Delete list
        </button>
        <button type="button" onClick={exportCsv} className="rounded-full border border-line bg-surface px-4 py-2 text-sm">
          Export CSV
        </button>
      </div>
      <form
        className="mb-3 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          const created = await createBoard({ data: { name: draft.trim() } });
          setDraft("");
          await refreshBoards();
          navigate({ to: "/lists", search: { id: created.id } });
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="New list name"
          aria-label="New list name"
          className="w-48 rounded-xl border border-line bg-surface px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-full bg-primary px-4 py-2 text-sm text-primary-fg">
          Add list
        </button>
      </form>
      {error && <p className="mb-3 text-sm text-accent">{error}</p>}
      {boards.length === 0 && (
        <p className="rounded-card border border-dashed border-line bg-surface p-6 text-sm text-muted">
          Nothing saved yet. Search for a place and use Save to list.
        </p>
      )}
      <div className="mb-3 flex flex-wrap gap-2">
        {boards.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => navigate({ to: "/lists", search: { id: b.id } })}
            className={`rounded-full px-3 py-2 text-sm ${b.id === id ? "bg-primary text-primary-fg" : "bg-surface border border-line"}`}
          >
            {b.name} · {b.count}
          </button>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-[1.2fr_0.8fr]">
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-card border border-line bg-surface p-3">
              <button type="button" className="w-full text-left" onClick={() => { setActive(item); setNotes(item.notes); setTags(item.tags); setContact(item.last_contact ?? ""); }}>
                <div className="font-medium">{item.entity.name}</div>
                <div className="text-xs text-muted">{item.entity.city} · {item.source}</div>
              </button>
              <label className="mt-2 block text-xs text-muted">
                Status
                <select
                  value={item.status}
                  onChange={(e) => changeStatus(item, e.target.value as (typeof STATUSES)[number])}
                  className="mt-1 w-full rounded-lg border border-line bg-bg px-2 py-2 text-sm text-ink"
                  aria-label={`Status for ${item.entity.name}`}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
        <aside className="rounded-card border border-line bg-surface p-4">
          {active ? (
            <>
              <h2 className="font-display text-xl">{active.entity.name}</h2>
              <p className="text-sm text-muted">{active.entity.why}</p>
              <label className="mt-3 block text-sm">
                Notes
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 min-h-28 w-full rounded-xl border border-line bg-bg p-2"
                  aria-label="Notes"
                />
              </label>
              <label className="mt-3 block text-sm">
                Tags
                <input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-2 py-2"
                  aria-label="Tags"
                />
              </label>
              <label className="mt-3 block text-sm">
                Last contact
                <input
                  type="date"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-2 py-2"
                  aria-label="Last contact"
                />
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (!active) return;
                    await updateItem({ data: { itemId: active.id, notes, tags, lastContact: contact } });
                    setItems((prev) => prev.map((p) => (p.id === active.id ? { ...p, notes, tags, last_contact: contact } : p)));
                    setActive({ ...active, notes, tags, last_contact: contact });
                  }}
                  className="rounded-full bg-primary px-4 py-2 text-sm text-primary-fg"
                >
                  Save details
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!active) return;
                    await deleteItem({ data: { itemId: active.id } });
                    const next = items.filter((p) => p.id !== active.id);
                    setItems(next);
                    setActive(next[0] ?? null);
                    setNotes(next[0]?.notes ?? "");
                    setTags(next[0]?.tags ?? "");
                    setContact(next[0]?.last_contact ?? "");
                    setBoards((prev) => prev.map((b) => (b.id === id ? { ...b, count: Math.max(0, b.count - 1) } : b)));
                  }}
                  className="rounded-full border border-line px-4 py-2 text-sm"
                >
                  Remove
                </button>
              </div>
              <h3 className="mt-4 text-sm font-medium">Activity</h3>
              <ul className="mt-1 space-y-1 text-xs text-muted">
                {log.filter((l) => l.list_item_id === active.id).map((l) => (
                  <li key={l.id}>{l.action} · {new Date(l.created_at).toLocaleString()}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">Select a saved place.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
