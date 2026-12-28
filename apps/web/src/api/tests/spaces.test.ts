import { afterEach, expect, test, vi } from "vitest";
import { readIndex } from "../spaces";
afterEach(() => vi.unstubAllGlobals());
const scope = "root";
const signal = new AbortController().signal;
const story = {
  id: "11111111-2222-4333-8444-000000000001",
  worldId: "w",
  deliveryId: "11111111-2222-4333-8444-000000000002",
  name: "渡口",
  status: "paused",
  completedCount: 3,
  createdAt: "2026-12-28T00:00:00Z",
};
function respond(body: unknown, root = scope) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(body, { headers: { "X-Fly-Workspace": root } }),
    ),
  );
}
test("演绎摘要只取所属世界，拒绝重复标识、错根和损坏计数", async () => {
  respond([story]);
  expect((await readIndex(scope, "w", "story", signal)).items).toEqual([story]);
  for (const rows of [
    [story, story],
    [{ ...story, worldId: "other" }],
    [{ ...story, completedCount: -1 }],
  ]) {
    respond(rows);
    expect((await readIndex(scope, "w", "story", signal)).items).toBeNull();
  }
  respond([story], "previous");
  expect((await readIndex(scope, "w", "story", signal)).items).toBeNull();
});
test("作品区分空集合、单本不可读与整个来源异常，取消不报空态", async () => {
  respond([]);
  expect((await readIndex(scope, "w", "novel", signal)).items).toEqual([]);
  const row = {
    worldId: "w",
    id: story.id,
    status: "unavailable",
    chapterCount: 0,
  };
  respond([row]);
  expect((await readIndex(scope, "w", "novel", signal)).items).toEqual([row]);
  respond([{ ...row, worldId: "other" }]);
  expect((await readIndex(scope, "w", "novel", signal)).items).toBeNull();
  respond([{ ...row, status: "unknown" }]);
  expect((await readIndex(scope, "w", "novel", signal)).items).toBeNull();
  const aborted = AbortSignal.abort();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw aborted.reason;
    }),
  );
  await expect(readIndex(scope, "w", "novel", aborted)).rejects.toBe(
    aborted.reason,
  );
});
