import type {
  ChapterDraftView,
  CreateBlankChapterInput,
} from "@fly-novel/contracts";
import { z } from "zod";
import { currentScope } from "./navigation";

const chapter = z.object({
  id: z.uuid(),
  title: z.string().min(1),
  number: z.int().positive(),
});
const directory = z.object({
  id: z.uuid(),
  worldId: z.string(),
  writable: z.boolean(),
  pending: z.boolean(),
  chapters: z
    .array(chapter)
    .refine(
      (rows) =>
        rows.every((row, index) => row.number === index + 1) &&
        new Set(rows.map((row) => row.id)).size === rows.length,
    )
    .nullable(),
});
export type Directory = z.infer<typeof directory>;
export type Chapter = z.infer<typeof chapter>;
export function parseDirectory(value: unknown) {
  return directory.parse(value);
}

export async function appendBlank(
  scope: string,
  world: string,
  input: CreateBlankChapterInput,
  signal: AbortSignal,
) {
  const response = await fetch(
    "/api/worlds/" +
      encodeURIComponent(world) +
      "/novels/" +
      encodeURIComponent(input.novelId) +
      "/chapters",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "X-Fly-Workspace": scope },
      body: JSON.stringify(input),
    },
  );
  if (response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("数据目录已变化，请在原目录核对章节。");
  const data: unknown = await response.json();
  if (!response.ok) {
    const result = z.object({ error: z.string().min(1) }).safeParse(data);
    throw new Error(result.success ? result.data.error : "创建失败，请重试。");
  }
  const receipt = z
    .object({
      worldId: z.literal(world),
      novelId: z.literal(input.novelId),
      id: z.literal(input.id),
      number: z.int().positive(),
    })
    .safeParse(data);
  if (!receipt.success || (await currentScope(signal)) !== scope)
    throw new Error("无法确认创建结果，请返回原目录核对。");
  return receipt.data;
}
export async function readDraft(
  scope: string,
  directory: Directory,
  row: Chapter,
  signal: AbortSignal,
): Promise<ChapterDraftView> {
  const { worldId, id: novelId } = directory;
  const response = await fetch(
    "/api/worlds/" +
      encodeURIComponent(worldId) +
      "/novels/" +
      encodeURIComponent(novelId) +
      "/drafts/" +
      row.id,
    { headers: { "X-Fly-Workspace": scope }, signal },
  );
  if (response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("数据目录已切换，请返回星图重新选择。");
  if (!response.ok) {
    const reason = z
      .object({ error: z.string().min(1) })
      .safeParse(await response.json());
    throw new Error(reason.success ? reason.data.error : "暂时无法读取稿件。");
  }
  const draft = z
    .object({
      worldId: z.literal(worldId),
      novelId: z.literal(novelId),
      id: z.literal(row.id),
      number: z.literal(row.number),
      title: z.string().min(1),
      body: z.string(),
      revision: z.int().nonnegative(),
      writable: z.boolean(),
    })
    .safeParse(await response.json());
  if (!draft.success)
    throw new Error("稿件与当前章节不匹配，请刷新目录后重试。");
  return draft.data;
}
