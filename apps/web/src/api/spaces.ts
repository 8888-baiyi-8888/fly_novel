import { z } from "zod";
import { read } from "./navigation";

const id = z.string().min(1);
const identity = z.object({
  id: z.uuid(),
  worldId: id,
  chapterCount: z.int().nonnegative(),
});
const novel = z.union([
  identity.extend({
    status: z.literal("unavailable"),
    title: z.never().optional(),
  }),
  identity
    .extend({
      status: z.enum(["existing", "uncreated", "running"]),
      writable: z.boolean(),
      createdAt: z.iso.datetime().optional(),
      source: z.enum(["linked", "unlinked", "unavailable"]),
      title: id.optional(),
    })
    .refine((row) => row.status !== "existing" || !!row.title),
]);
const story = z.object({
  id: z.uuid(),
  worldId: id,
  name: id,
  status: id,
  operation: z.object({ status: id }).optional(),
  completedCount: z.int().nonnegative(),
  deliveryId: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type Story = z.infer<typeof story>;
export type Novel = z.infer<typeof novel>;
export type Index =
  | { kind: "story"; items: Story[] | null }
  | { kind: "novel"; items: Novel[] | null };

function unique<T extends { id: string }>(items: T[]) {
  if (new Set(items.map((x) => x.id)).size !== items.length)
    throw new Error("摘要标识重复。");
  return items;
}
export async function stories(
  scope: string,
  world: string,
  signal: AbortSignal,
) {
  const rows = unique(
    z.array(story).parse(await read(scope, world, "story-runs", signal)),
  );
  if (rows.some((x) => x.worldId !== world))
    throw new Error("演绎不属于当前世界。");
  return rows;
}
export async function novels(
  scope: string,
  world: string,
  signal: AbortSignal,
) {
  const rows = unique(
    z.array(novel).parse(await read(scope, world, "novels", signal)),
  );
  if (rows.some((row) => row.worldId !== world))
    throw new Error("作品不属于当前世界。");
  return rows;
}
export async function readIndex(
  scope: string,
  world: string,
  kind: Index["kind"],
  signal: AbortSignal,
): Promise<Index> {
  try {
    return kind === "story"
      ? { kind, items: await stories(scope, world, signal) }
      : { kind, items: await novels(scope, world, signal) };
  } catch {
    signal.throwIfAborted();
    return { kind, items: null };
  }
}
