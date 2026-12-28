import { z } from "zod";
import { read } from "./navigation";

const id = z.string().min(1);
const summary = z.object({ id, title: id });
const groups = z.array(
  z.object({ id, label: id, resources: z.array(summary) }),
);
const delivery = z.object({
  id,
  createdAt: z.iso.datetime({ offset: true }),
  resourceCount: z.int().nonnegative(),
});
const novel = z.object({
  id,
  title: z.string().optional(),
  chapterCount: z.int().nonnegative(),
  status: id,
});
export async function overview(
  scope: string,
  world: string,
  signal: AbortSignal,
) {
  const get = (path: string) => read(scope, world, path, signal);
  const results = await Promise.allSettled([
    get("resources").then(
      (data) =>
        z
          .object({
            world: z.object({ id: z.literal(world) }),
            categories: groups,
          })
          .parse(data).categories,
    ),
    get("deliveries").then((data) => z.array(delivery).parse(data)),
    get("story-runs").then((data) =>
      z
        .array(
          z.object({
            id,
            worldId: z.literal(world),
            name: id,
            status: id,
            operation: z.object({ status: id }).optional(),
            completedCount: z.int().nonnegative(),
          }),
        )
        .parse(data),
    ),
    get("novels").then((data) => z.array(novel).parse(data)),
  ]);
  signal.throwIfAborted();
  const [catalog, versions, stories, novels] = results;
  return {
    groups: catalog.status === "fulfilled" ? catalog.value : null,
    deliveries: versions.status === "fulfilled" ? versions.value : null,
    stories: stories.status === "fulfilled" ? stories.value : null,
    novels: novels.status === "fulfilled" ? novels.value : null,
  };
}
export type Summary = Awaited<ReturnType<typeof overview>>;

export async function supplyIdea(
  scope: string,
  world: string,
  idea: string,
  signal: AbortSignal,
) {
  const response = await fetch(
    "/api/worlds/" + encodeURIComponent(world) + "/idea",
    {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fly-Workspace": scope },
      body: JSON.stringify({ idea }),
    },
  );
  if (!response.ok || response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("未能核实构想保存结果。");
  z.object({ id: z.literal(world) }).parse(await response.json());
}
