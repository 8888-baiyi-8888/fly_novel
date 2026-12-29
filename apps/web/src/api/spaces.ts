import type {
  CreateManualNovelInput,
  SaveNovelProfileInput,
} from "@fly-novel/contracts";
import { z } from "zod";
import { currentScope, read } from "./navigation";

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

const profileSchema = z
  .object({
    id: z.string(),
    worldId: z.string(),
    createdAt: z.iso.datetime().optional(),
    writable: z.boolean(),
    sources: z.object({
      status: z.enum(["linked", "unlinked", "unavailable"]),
    }),
    availability: z.object({
      manual: z.boolean(),
      ai: z.boolean(),
      blockers: z.array(
        z.enum(["model", "readonly", "uncreated", "unlinked", "unavailable"]),
      ),
    }),
    version: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    novel: z.discriminatedUnion("status", [
      z.object({
        status: z.literal("existing"),
        title: z.string().min(1),
        synopsis: z.string(),
        chapters: z.array(z.object({ id: z.string() })),
      }),
      z.object({ status: z.literal("uncreated") }),
    ]),
  })
  .refine((p) => p.novel.status !== "existing" || !!p.version);
export type Profile = z.infer<typeof profileSchema>;
export function parseProfile(data: unknown) {
  return profileSchema.parse(data);
}

export async function saveProfile(
  scope: string,
  world: string,
  id: string,
  input: SaveNovelProfileInput,
  signal: AbortSignal,
) {
  const response = await fetch(
    "/api/worlds/" +
      encodeURIComponent(world) +
      "/novels/" +
      encodeURIComponent(id),
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Fly-Workspace": scope },
      body: JSON.stringify({ action: "save-profile", ...input }),
    },
  );
  if (response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("数据目录已变化，请先保留修改并返回原目录。");
  const data: unknown = await response.json();
  if (!response.ok) {
    const result = z.object({ error: z.string() }).safeParse(data);
    throw new Error(result.success ? result.data.error : "保存失败，请重试。");
  }
  if (
    !z.object({ id: z.literal(id), worldId: z.literal(world) }).safeParse(data)
      .success ||
    (await currentScope(signal)) !== scope
  )
    throw new Error("无法确认当前工作区的保存结果，请保留输入并重新核对。");
}

export async function createManualNovel(
  scope: string,
  world: string,
  input: CreateManualNovelInput,
  signal: AbortSignal,
) {
  const response = await fetch(
    "/api/worlds/" + encodeURIComponent(world) + "/novels",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Fly-Workspace": scope },
      body: JSON.stringify(input),
    },
  );
  if (response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("数据目录已变化，请返回星图重新选择。");
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = z.object({ error: z.string().min(1) }).safeParse(data);
    throw new Error(error.success ? error.data.error : "创建失败，请重试。");
  }
  if (
    !z
      .object({ id: z.literal(input.id), worldId: z.literal(world) })
      .safeParse(data).success
  )
    throw new Error("无法确认创建结果，请保持名称不变并重试。");
  if ((await currentScope(signal)) !== scope)
    throw new Error("数据目录已变化，请在原目录核对作品。");
  return input.id;
}
