import { expect, test } from "vitest";
import { chapterAt, chapterTitleProblem, visibleChapters } from "../chapters";
import { parseDirectory } from "@/api/chapters";

const rows = ["初雪", "归途", "初雪"].map((title, i) => ({
  title,
  number: i + 1,
  id: "11111111-2222-4333-8444-00000000000" + i,
}));
test("筛选与倒序只改变展示，定位始终按原始章号", () => {
  expect(visibleChapters(rows, " 雪 ", true)).toEqual([rows[2], rows[0]]);
  expect(chapterAt(rows, "01")).toBe(rows[0]);
  for (const input of ["0", "-1", "4", "1.5", "1e0", ""])
    expect(chapterAt(rows, input)).toBeUndefined();
  expect(rows.map((row) => row.number)).toEqual([1, 2, 3]);
});
test("手动建章拒绝空标题、超长、断行和非法字符", () => {
  expect(chapterTitleProblem("字".repeat(65))).toBe("");
  for (const text of [
    "",
    "　 ",
    "字".repeat(66),
    "首\n尾",
    "\ud800",
    "首\u0000尾",
  ])
    expect(chapterTitleProblem(text)).toBeTruthy();
});
test("真实章号与顺序不符或章节身份重复时拒绝整个目录", () => {
  const data = {
    id: crypto.randomUUID(),
    worldId: "w",
    pending: false,
    writable: true,
    chapters: rows,
  };
  expect(parseDirectory(data).chapters).toEqual(rows);
  expect(() => parseDirectory({ ...data, chapters: [rows[1]] })).toThrow();
  expect(() =>
    parseDirectory({
      ...data,
      chapters: [rows[0], { ...rows[1], id: rows[0].id }],
    }),
  ).toThrow();
});
