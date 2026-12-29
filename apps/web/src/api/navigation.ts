import { z } from "zod";
import type { Target } from "@/app/routes";

export async function currentScope(signal: AbortSignal) {
  const response = await fetch("/api/workspace", { signal });
  if (!response.ok) throw new Error("无法核实当前数据目录，请稍后重试。");
  return z
    .object({ scope: z.string().regex(/^[a-f0-9]{64}$/) })
    .parse(await response.json()).scope;
}
export async function read(
  scope: string,
  world: string,
  path: string,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await fetch(
    "/api/worlds/" + encodeURIComponent(world) + "/" + path,
    { headers: { "X-Fly-Workspace": scope }, signal },
  );
  if (response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("数据目录已切换，请返回星图重新选择。");
  if (!response.ok) throw new Error("目标不存在、不属于此世界或暂时不可读取。");
  return response.json();
}
/** 深链、任务和恢复入口共用服务端按世界限定的读取接口，详情匹配后方可打开标签。 */
export async function verify(
  scope: string,
  world: string,
  { page, id, item }: Target,
  signal: AbortSignal,
) {
  const get = (path: string) => read(scope, world, path, signal);
  const fail = () => {
    throw new Error("目标与当前世界或作品不匹配，可能已失效。");
  };
  if (page === "initialization" || page === "delivery") {
    const state = z
      .object({
        world: z.object({ id: z.string() }),
        delivery: z.unknown().optional(),
      })
      .parse(await get("initialization"));
    if (state.world.id !== world || (page === "delivery" && !state.delivery))
      fail();
    return;
  }
  if (!id) return;
  const value = encodeURIComponent(id);
  const owned = z.object({ id: z.literal(id), worldId: z.literal(world) });
  if (page === "resource") {
    if (
      !z
        .object({ id: z.literal(id) })
        .safeParse(await get("resources/" + value)).success
    )
      fail();
  } else if (page === "story") {
    if (
      !z.object({ run: owned }).safeParse(await get("story-runs/" + value))
        .success
    )
      fail();
  } else {
    const path = "novels/" + value;
    const directory = page === "novel" || page === "writing";
    const data = await get(directory ? path + "/chapters" : path);
    if (!owned.safeParse(data).success) fail();
    if (page === "novel-overview" || directory) return data;
    if (item) {
      const idSchema = z.object({ id: z.literal(item) });
      const detail =
        page === "batch" ? z.object({ batch: idSchema }) : idSchema;
      const suffix = page === "batch" ? "/batches/" : "/chapters/";
      if (
        !detail.safeParse(await get(path + suffix + encodeURIComponent(item)))
          .success
      )
        fail();
    }
  }
}
