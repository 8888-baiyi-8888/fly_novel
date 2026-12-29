import { test, expect, vi, afterEach } from "vitest";
import { href, parseRoute, type Target } from "../routes";
import { verify } from "@/api/navigation";
afterEach(() => vi.unstubAllGlobals());
test("任务目标可往返，拒绝歧义参数及路径跳转", () => {
  for (const target of [
    { page: "story", id: "a/b" },
    { page: "novel-overview", id: "book" },
    { page: "novel", id: "book", item: "11111111-2222-4333-8444-000000000000" },
    {
      page: "writing",
      id: "book",
      item: "11111111-2222-4333-8444-000000000000",
    },
    { page: "batch", id: "x+y", item: "b&c" },
    { page: "evaluation", id: "b", item: "c#2" },
  ] satisfies Target[]) {
    expect(
      parseRoute(
        new URL(href("世 界", "scope", target), "http://localhost").search,
      )?.target,
    ).toEqual(target);
  }
  for (const q of [
    "world=w&world=w",
    "world=w&page=story",
    "world=w&page=batch&id=n",
    "world=w&id=x",
    "world=..",
    "world=w&page=unknown",
    "world=w&page=novel&id=new",
    "world=w&page=novel&id=book&item=invalid",
    "world=w&page=writing&id=book&item=invalid",
    "world=w&page=novel-overview",
    "world=w&page=novel-overview&id=new",
  ])
    expect(parseRoute(q)).toBeUndefined();
});
test("任务定位核对故事所属世界、小说和批次，拒绝旧根响应", async () => {
  const read = vi.fn();
  vi.stubGlobal("fetch", read);
  const respond = (x: unknown, scope = "a") =>
    read.mockResolvedValueOnce(
      Response.json(x, { headers: { "X-Fly-Workspace": scope } }),
    );
  const check = (t: Target) =>
    verify("a", "w", t, new AbortController().signal);
  respond({ run: { worldId: "old", id: "s" } });
  await expect(check({ page: "story", id: "s" })).rejects.toThrow("不匹配");
  const batch: Target = { page: "batch", id: "n", item: "c" };
  respond({ id: "n", worldId: "w" });
  respond({ batch: { id: "b" } });
  await expect(check(batch)).rejects.toThrow("不匹配");
  respond({ id: "n", worldId: "w" });
  respond({ id: "c" });
  await expect(check(batch)).rejects.toThrow("不匹配");
  respond({ id: "n", worldId: "w" });
  respond({ batch: { id: "c" } });
  await check(batch);
  expect(read.mock.lastCall?.[0]).toBe("/api/worlds/w/novels/n/batches/c");
  respond({ id: "f" }, "b");
  await expect(check({ page: "resource", id: "f" })).rejects.toThrow("目录");
});
