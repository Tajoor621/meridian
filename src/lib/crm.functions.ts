import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import type { Place, TargetProfile } from "@/lib/discovery/types";

const STATUSES = ["lead", "contacted", "qualified", "won", "lost"] as const;

function id() {
  return crypto.randomUUID();
}

export const listBoards = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const lists = await sql<{ id: string; name: string; created_at: string }>`
      select id, name, created_at from saved_lists
      where user_id = ${context.userId}
      order by created_at desc
    `;
    const counts = await sql<{ list_id: string; n: number }>`
      select list_id, count(*)::int as n from list_items
      where user_id = ${context.userId}
      group by list_id
    `;
    const by = new Map(counts.map((c) => [c.list_id, c.n]));
    return lists.map((l) => ({ ...l, count: by.get(l.id) ?? 0 }));
  });

export const createBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ name: z.string().trim().min(1).max(80) }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const boardId = id();
    await sql`
      insert into saved_lists (id, user_id, name)
      values (${boardId}, ${context.userId}, ${data.name})
    `;
    return { id: boardId, name: data.name };
  });

const placeSchema = z.object({
  sourceId: z.string(),
  source: z.enum(["overpass", "wikidata", "opencorporates", "catalog", "directory"]),
  name: z.string(),
  industries: z.array(z.string()),
  lat: z.number().optional(),
  lng: z.number().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  description: z.string().optional(),
  website: z.string().optional(),
  image: z.string().optional(),
  brand: z.string().optional(),
  facts: z.array(z.string()).optional(),
  distanceKm: z.number().optional(),
  score: z.number(),
  why: z.string(),
});

export const savePlace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) =>
    z
      .object({
        listId: z.string().optional(),
        listName: z.string().trim().min(1).max(80).optional(),
        place: placeSchema,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    let listId = data.listId;
    if (!listId) {
      const name = data.listName || "Prospects";
      const existing = await sql<{ id: string }>`
        select id from saved_lists where user_id = ${context.userId} and name = ${name} limit 1
      `;
      if (existing[0]) listId = existing[0].id;
      else {
        listId = id();
        await sql`
          insert into saved_lists (id, user_id, name) values (${listId}, ${context.userId}, ${name})
        `;
      }
    } else {
      const owned = await sql<{ id: string }>`
        select id from saved_lists where id = ${listId} and user_id = ${context.userId}
      `;
      if (!owned[0]) throw new Error("List not found");
    }
    const needle = `"sourceId":${JSON.stringify(data.place.sourceId)}`;
    const dup = await sql<{ id: string }>`
      select id from list_items
      where list_id = ${listId} and user_id = ${context.userId} and position(${needle} in entity) > 0
      limit 1
    `;
    if (dup[0]) return { listId, itemId: dup[0].id, already: true };
    const itemId = id();
    const entity = JSON.stringify(data.place satisfies Place);
    await sql`
      insert into list_items (id, list_id, user_id, status, source, entity)
      values (${itemId}, ${listId}, ${context.userId}, 'lead', ${data.place.source}, ${entity})
    `;
    await sql`
      insert into activity_log (id, user_id, list_item_id, action, payload)
      values (${id()}, ${context.userId}, ${itemId}, 'saved', ${JSON.stringify({ name: data.place.name })})
    `;
    return { listId, itemId };
  });

export type BoardItem = {
  id: string;
  status: string;
  notes: string;
  tags: string;
  last_contact: string | null;
  source: string | null;
  entity: Place;
  created_at: string;
};

export const getBoard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ listId: z.string() }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const lists = await sql<{ id: string; name: string }>`
      select id, name from saved_lists where id = ${data.listId} and user_id = ${context.userId}
    `;
    if (!lists[0]) return null;
    const rows = await sql<{
      id: string;
      status: string;
      notes: string;
      tags: string;
      last_contact: string | null;
      source: string | null;
      entity: Place | string;
      created_at: string;
    }>`
      select id, status, notes, tags, last_contact, source, entity, created_at
      from list_items
      where list_id = ${data.listId} and user_id = ${context.userId}
      order by created_at desc
    `;
    const items: BoardItem[] = rows.map((r) => ({
      ...r,
      entity: typeof r.entity === "string" ? (JSON.parse(r.entity) as Place) : r.entity,
    }));
    const log = await sql<{ id: string; list_item_id: string; action: string; payload: string; created_at: string }>`
      select id, list_item_id, action, payload, created_at
      from activity_log
      where user_id = ${context.userId}
      order by created_at desc
      limit 80
    `;
    return { list: lists[0], items, log: log.filter((l) => items.some((i) => i.id === l.list_item_id)) };
  });

export const updateItem = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) =>
    z
      .object({
        itemId: z.string(),
        status: z.enum(STATUSES).optional(),
        notes: z.string().max(2000).optional(),
        tags: z.string().max(200).optional(),
        lastContact: z.string().max(20).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const current = await sql<{ status: string }>`
      select status from list_items where id = ${data.itemId} and user_id = ${context.userId}
    `;
    if (!current[0]) throw new Error("Item not found");
    await sql`
      update list_items set
        status = coalesce(${data.status ?? null}, status),
        notes = coalesce(${data.notes ?? null}, notes),
        tags = coalesce(${data.tags ?? null}, tags),
        last_contact = coalesce(${data.lastContact ?? null}, last_contact)
      where id = ${data.itemId} and user_id = ${context.userId}
    `;
    if (data.status && data.status !== current[0].status) {
      await sql`
        insert into activity_log (id, user_id, list_item_id, action, payload)
        values (${id()}, ${context.userId}, ${data.itemId}, 'status_change', ${JSON.stringify({ from: current[0].status, to: data.status })})
      `;
    }
    if (data.notes != null) {
      await sql`
        insert into activity_log (id, user_id, list_item_id, action, payload)
        values (${id()}, ${context.userId}, ${data.itemId}, 'note', '{}')
      `;
    }
    return { ok: true };
  });

export const listProfiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    return sql<TargetProfile>`
      select id, name, keywords, radius_km::float8 as radius_km, center_lat, center_lng, city, country
      from target_profiles
      where user_id = ${context.userId}
      order by created_at desc
      limit 12
    `;
  });

export const saveProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(80),
        keywords: z.string().trim().min(2).max(180),
        radiusKm: z.number().min(1).max(40),
        centerLat: z.number().optional(),
        centerLng: z.number().optional(),
        city: z.string().max(80).optional(),
        country: z.string().max(8).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const profileId = id();
    await sql`
      insert into target_profiles (id, user_id, name, keywords, radius_km, center_lat, center_lng, city, country)
      values (
        ${profileId}, ${context.userId}, ${data.name}, ${data.keywords}, ${data.radiusKm},
        ${data.centerLat ?? null}, ${data.centerLng ?? null}, ${data.city ?? null}, ${data.country ?? null}
      )
    `;
    return { id: profileId };
  });

export const deleteItem = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ itemId: z.string() }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    await sql`delete from activity_log where list_item_id = ${data.itemId} and user_id = ${context.userId}`;
    await sql`delete from list_items where id = ${data.itemId} and user_id = ${context.userId}`;
    return { ok: true };
  });

export const deleteBoard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ listId: z.string() }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      select id from saved_lists where id = ${data.listId} and user_id = ${context.userId}
    `;
    if (!owned[0]) throw new Error("List not found");
    await sql`
      delete from activity_log
      where user_id = ${context.userId}
        and list_item_id in (select id from list_items where list_id = ${data.listId} and user_id = ${context.userId})
    `;
    await sql`delete from list_items where list_id = ${data.listId} and user_id = ${context.userId}`;
    await sql`delete from saved_lists where id = ${data.listId} and user_id = ${context.userId}`;
    return { ok: true };
  });

export const deleteProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ id: z.string() }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    await sql`delete from target_profiles where id = ${data.id} and user_id = ${context.userId}`;
    return { ok: true };
  });

