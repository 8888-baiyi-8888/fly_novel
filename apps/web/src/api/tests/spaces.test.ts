import { afterEach, expect, test, vi } from "vitest";
import { readDraft } from "../chapters";
import { createManualNovel, readIndex } from "../spaces";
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

test("建书回执须匹配作品、世界和数据根，返回后再次核对当前目录", async () => {
  const root = "a".repeat(64);
  const other = "b".repeat(64);
  const input = { id: story.id, title: "渡口" };
  const receipt = { id: input.id, worldId: "w" };
  const submit = () => createManualNovel(root, "w", input, signal);
  for (const body of [
    { ...receipt, id: story.deliveryId },
    { ...receipt, worldId: "other" },
  ]) {
    respond(body, root);
    await expect(submit()).rejects.toThrow("无法确认创建结果");
  }
  respond(receipt, other);
  await expect(submit()).rejects.toThrow("返回星图");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(receipt, { headers: { "X-Fly-Workspace": root } }),
      )
      .mockResolvedValueOnce(Response.json({ scope: other })),
  );
  await expect(submit()).rejects.toThrow("原目录核对作品");
});

test("稿件按根、世界、作品、章节和真实章号核对，正文逐字保留", async () => {
  const row = { id: story.id, title: "潮声", number: 1 };
  const directory = {
    worldId: "w",
    id: story.deliveryId,
    writable: true,
    pending: false,
    chapters: [row],
  };
  const draft = {
    ...row,
    novelId: directory.id,
    worldId: "w",
    revision: 0,
    writable: true,
    body: "  \r\n---\n\n　正文  ",
  };
  const get = () => readDraft(scope, directory, row, signal);
  respond(draft);
  expect(await get()).toEqual(draft);
  for (const change of [
    { worldId: "other" },
    { novelId: row.id },
    { id: directory.id },
    { number: 2 },
    { revision: -1 },
  ]) {
    respond({ ...draft, ...change });
    await expect(get()).rejects.toThrow("不匹配");
  }
  respond(draft, "other");
  await expect(get()).rejects.toThrow("数据目录");
});
