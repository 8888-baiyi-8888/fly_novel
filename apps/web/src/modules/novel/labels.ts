import type { Novel } from "@/api/spaces";

const two = (n: number) => String(n).padStart(2, "0");

/** 展示本地创建日期。同一天有不同时间时用时分，其余冲突按创建顺序编号。 */
export function novelLabels(books: readonly Novel[]) {
  const labels = new Map<string, string>();
  const groups = new Map<string, Novel[]>();
  for (const book of books) {
    const name =
      book.title ??
      (book.status === "running"
        ? "正在创建"
        : book.status === "uncreated"
          ? "尚未完成创建"
          : "作品不可用");
    const group = groups.get(name) ?? [];
    group.push(book);
    groups.set(name, group);
  }
  for (const [name, group] of groups) {
    if (group.length === 1) {
      labels.set(group[0].id, name);
      continue;
    }
    const rows = group
      .map((book) => {
        const date =
          book.status !== "unavailable" && book.createdAt
            ? new Date(book.createdAt)
            : undefined;
        return {
          id: book.id,
          stamp: date?.getTime() ?? Infinity,
          year: date?.getFullYear(),
          day: date ? two(date.getMonth() + 1) + "/" + two(date.getDate()) : "",
          time: date ? two(date.getHours()) + ":" + two(date.getMinutes()) : "",
        };
      })
      .sort((a, b) => a.stamp - b.stamp || a.id.localeCompare(b.id));
    const years = new Set(rows.map((row) => row.year)).size > 1;
    const showTime =
      !years &&
      new Set(rows.map((row) => row.day)).size === 1 &&
      new Set(rows.map((row) => row.time)).size > 1;
    const tags = new Map<string, string[]>();
    for (const row of rows) {
      const tag = showTime
        ? row.time
        : years && row.year
          ? row.year + "/" + row.day
          : row.day;
      const ids = tags.get(tag) ?? [];
      ids.push(row.id);
      tags.set(tag, ids);
    }
    for (const [tag, ids] of tags) {
      ids.forEach((id, i) => {
        const suffix = !tag
          ? "第 " + (i + 1) + " 本"
          : ids.length === 1
            ? tag
            : tag + " #" + (i + 1);
        labels.set(id, name + " · " + suffix);
      });
    }
  }
  return labels;
}
