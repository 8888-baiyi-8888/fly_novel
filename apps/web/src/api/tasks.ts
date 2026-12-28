import type { TaskOverview } from "@fly-novel/contracts";
import { z } from "zod";
import { parseRoute, href, space } from "@/app/routes";
import { read, currentScope } from "./navigation";

const task = z.object({
  kind: z.enum(["world", "story", "novel"]),
  status: z.enum(["running", "waiting", "failed"]),
  title: z.string().min(1),
  worldName: z.string().min(1),
  href: z.string(),
});
const projection = z.object({
  tasks: z.array(task),
  issues: z.array(z.string()),
});

// 仅允许当前根下的任务目标，复用工作台解析器重建站内地址。
export function parseTasks(value: unknown, scope: string): TaskOverview {
  const { tasks, issues } = projection.parse(value);
  const valid = tasks.flatMap((row) => {
    const route =
      row.href.startsWith("/workbench?") && !row.href.includes("#")
        ? parseRoute(row.href.slice("/workbench".length))
        : undefined;
    if (
      !route ||
      route.scope !== scope ||
      space(route.target.page) !== row.kind ||
      ![
        "initialization",
        "delivery",
        "story",
        "novel",
        "writing",
        "batch",
        "evaluation",
      ].includes(route.target.page)
    ) {
      issues.push("任务链接无效，已跳过：" + row.title);
      return [];
    }
    return [{ ...row, href: href(route.world, scope, route.target) }];
  });
  return { tasks: valid, issues };
}

export async function tasks(scope: string, signal: AbortSignal) {
  const response = await fetch("/api/tasks", {
    signal,
    headers: { "X-Fly-Workspace": scope },
  });
  if (!response.ok || response.headers.get("X-Fly-Workspace") !== scope)
    throw new Error("无法读取任务。");
  const result = parseTasks(await response.json(), scope);
  if ((await currentScope(signal)) !== scope)
    throw new Error("数据目录已切换。");
  return result;
}

const history = z.object({
  batches: z.array(
    z.object({
      id: z.uuid(),
      status: z.string(),
      chapterCount: z.int().positive(),
    }),
  ),
});
export async function stopped(
  scope: string,
  world: string,
  book: string,
  signal: AbortSignal,
) {
  const data = await read(
    scope,
    world,
    "novels/" + encodeURIComponent(book) + "/batches",
    signal,
  );
  const batches = history.parse(data).batches;
  if ((await currentScope(signal)) !== scope)
    throw new Error("数据目录已切换。");
  return batches.filter((b) => b.status === "cancelled");
}
