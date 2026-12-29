import type { CreateBlankChapterInput } from "@fly-novel/contracts";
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
