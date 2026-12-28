import { expect, test } from "vitest";
import type { Novel } from "@/api/spaces";
import { novelLabels } from "../labels";

function book(id: string, day?: number, hour = 12): Novel {
  return {
    id,
    title: "北境来信",
    worldId: "w",
    createdAt: day ? new Date(2026, 11, day, hour, 5).toISOString() : undefined,
    status: "existing",
    source: "unlinked",
    writable: true,
    chapterCount: 0,
  };
}
test("单本保留原名，同名优先显示本地日期或同日时分", () => {
  const first = book("a", 28);
  expect(novelLabels([first]).get("a")).toBe("北境来信");
  expect(novelLabels([first, book("b", 29)]).get("a")).toBe("北境来信 · 12/28");
  expect(novelLabels([first, book("b", 28, 18)]).get("b")).toBe(
    "北境来信 · 18:05",
  );
});
test("同分钟和无日期作品稳定编号，不显示身份片段", () => {
  const rows = [book("b", 29), book("a", 29)];
  expect(novelLabels(rows).get("a")).toBe("北境来信 · 12/29 #1");
  expect(novelLabels(rows.reverse()).get("b")).toBe("北境来信 · 12/29 #2");
  expect(novelLabels([book("x"), book("y")]).get("y")).toBe(
    "北境来信 · 第 2 本",
  );
});
