import { z } from "zod";

export const pages = {
  overview: "世界总览",
  initialization: "初始化工作台",
  delivery: "交付审核",
  versions: "版本记录",
  resources: "资料索引",
  resource: "世界资料",
  stories: "演绎总览",
  story: "故事演绎",
  novels: "全部作品",
  novel: "章节目录",
  "novel-overview": "作品总览",
  writing: "写作工作台",
  batch: "创作批次",
  evaluation: "章节评估",
  tasks: "任务中心",
  settings: "设置",
};
export type Page = keyof typeof pages;
export type Target = { page: Page; id?: string; item?: string };
export type Space = "world" | "story" | "novel";
export const homes = {
  world: "overview",
  story: "stories",
  novel: "novels",
} as const;
export function space(page: Page): Space {
  if (page === "stories" || page === "story") return "story";
  if (
    [
      "novels",
      "novel-overview",
      "novel",
      "writing",
      "batch",
      "evaluation",
    ].includes(page)
  )
    return "novel";
  return "world";
}
const key = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (v) =>
      v.trim() === v &&
      v !== "." &&
      v !== ".." &&
      !/[\u0000-\u001f\ufffd]/u.test(v),
  );
const schema = z.strictObject({
  world: key,
  scope: key.optional(),
  page: z.enum(pagesKeys()).default("overview"),
  id: key.optional(),
  item: key.optional(),
});
function pagesKeys() {
  return Object.keys(pages) as Page[];
}
export function parseRoute(search: string) {
  const q = new URLSearchParams(search);
  if (q.size !== new Set(q.keys()).size) return;
  const result = schema.safeParse(Object.fromEntries(q));
  if (!result.success) return;
  const { world, scope, page, id, item } = result.data;
  if (
    [
      "resource",
      "story",
      "novel",
      "novel-overview",
      "writing",
      "batch",
      "evaluation",
    ].includes(page) !== !!id ||
    (page === "novel" || page === "writing"
      ? !!item && !z.uuid().safeParse(item).success
      : ["batch", "evaluation"].includes(page) !== !!item)
  )
    return;
  if (space(page) === "novel" && id === "new") return;
  return { world, scope, target: { page, id, item } };
}
export function href(
  world: string,
  scope: string,
  { page, id, item }: Target = { page: "overview" },
) {
  const query = new URLSearchParams({ world, scope });
  if (page !== "overview") query.set("page", page);
  if (id) query.set("id", id);
  if (item) query.set("item", item);
  return "/workbench?" + query;
}
