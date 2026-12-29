import type { Chapter } from "@/api/chapters";

export const titleLimit = 65;
export function chapterTitleProblem(title: string) {
  if (!title.trim()) return "请输入章节标题。";
  if (title.trim().length > titleLimit) return "章节标题不能超过 65 个字符。";
  if (/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(title.trim()))
    return "请使用有效的单行章节标题。";
  return "";
}

export function visibleChapters(
  chapters: readonly Chapter[],
  search: string,
  reverse: boolean,
) {
  const keyword = search.trim().toLowerCase();
  const rows = keyword
    ? chapters.filter((row) => row.title.toLowerCase().includes(keyword))
    : chapters;
  return reverse ? [...rows].reverse() : rows;
}

/** 仅对已校验且按真实章序排列的完整目录定位。 */
export function chapterAt(chapters: readonly Chapter[], number: string) {
  if (!/^\d+$/.test(number.trim())) return;
  return chapters[Number(number) - 1];
}
