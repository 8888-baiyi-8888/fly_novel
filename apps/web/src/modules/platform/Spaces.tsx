import { Link } from "react-router";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CircleAlert,
  Clapperboard,
  Globe,
  Layers,
  RefreshCw,
  ScrollText,
} from "lucide-react";
import type { WorldSummary } from "@fly-novel/contracts";
import type { Index, Novel, Story } from "@/api/spaces";
import { href, homes, pages, type Target } from "@/app/routes";
import s from "./Spaces.module.css";

export function objectName(item: Story | Novel) {
  if ("name" in item) return item.name;
  return item.title || "作品 · " + item.id.slice(0, 8);
}
const progress: Record<string, string> = {
  "not-started": "尚未开始",
  unplanned: "尚未规划",
  planning: "规划中",
  running: "演绎中",
  paused: "已暂停",
  completed: "已完成",
  "awaiting-review": "等待审阅",
  "needs-review": "待核对",
  "no-events": "暂无事件",
};
function storyStatus(row: Story) {
  switch (row.operation?.status) {
    case "failed":
      return "上次操作失败";
    case "cancelled":
      return "已取消";
    case "running":
      return row.status === "planning" ? "规划中" : "进行中";
    default:
      return Object.hasOwn(progress, row.status)
        ? progress[row.status]
        : "状态待核对";
  }
}
function novelStatus(row: Novel) {
  switch (row.status) {
    case "existing":
      return row.chapterCount + " 章";
    case "running":
      return "创建中";
    case "uncreated":
      return "尚未完成创建";
    case "unavailable":
      return "暂时不可读取";
  }
}
export function SpaceEntry({
  world,
  scope,
  index,
  target,
  retry,
}: {
  world: WorldSummary;
  scope: string;
  index: Index;
  target: Target;
  retry: () => void;
}) {
  const story = index.kind === "story";
  const home = homes[index.kind];
  const label = story ? "演绎" : "作品";
  const address = (to: Target) => href(world.id, scope, to);
  const here = target.page === home;
  const items = index.items;
  const count = items?.length;
  const Icon = story ? Clapperboard : BookOpen;
  const selected = items?.find((x) => x.id === target.id);
  const shown = here ? items?.slice(0, 3) : selected ? [selected] : [];
  const peer = story ? "novels" : "stories";
  return (
    <section className={s.space} aria-labelledby="space-title">
      <div className={s.heading}>
        <h1 id="space-title">{pages[target.page]}</h1>
        {here && count !== undefined && (
          <span>
            {count}
            {story ? " 条演绎" : " 部作品"}
          </span>
        )}
        {here ? (
          <Link data-focus="world" to={address({ page: "overview" })}>
            <Globe />
            世界总览
          </Link>
        ) : (
          <Link data-focus="home" to={address({ page: home })}>
            返回{pages[home]}
            <ArrowRight />
          </Link>
        )}
      </div>
      {!items ? (
        <div className={s.blank} role="alert">
          <CircleAlert />
          <h2>{label}摘要暂时不可读</h2>
          <p>请检查当前工作区后重试。</p>
          <button data-focus="retry" onClick={retry}>
            <RefreshCw />
            重新读取
          </button>
        </div>
      ) : !items.length ? (
        <div className={s.blank}>
          <Icon />
          <h2>{story ? "暂无故事演绎" : "暂无小说作品"}</h2>
          <p>
            {story
              ? world.deliveryId
                ? "世界已有交付，尚无演绎记录。"
                : "这个世界尚未交付。故事演绎需要可用的世界交付。"
              : "当前世界还没有作品。手动创作无需世界交付或演绎素材。"}
          </p>
          <Link data-focus="peer" to={address({ page: peer })}>
            {story ? "前往小说空间" : "前往演绎空间"}
            <ArrowRight />
          </Link>
        </div>
      ) : (
        <>
          {here && (
            <p className={s.caption}>
              {items.length > 3
                ? "展示前 3 项，可在顶部切换" + label
                : story
                  ? "演绎实例"
                  : "当前世界的作品"}
            </p>
          )}
          <div className={story ? s.cards : s.rows}>
            {shown?.map((row) => {
              const name = objectName(row);
              const destination = address({ page: index.kind, id: row.id });
              const disabled = row.status === "unavailable";
              const contents =
                "name" in row ? (
                  <>
                    <div className={s.head}>
                      <b>{name}</b>
                      <small
                        className={
                          row.operation?.status === "failed" ? s.warning : ""
                        }
                      >
                        {storyStatus(row)}
                      </small>
                    </div>
                    <div className={s.meta}>
                      <Layers />
                      交付 · {row.deliveryId.slice(0, 8)}
                      <span>已完成 {row.completedCount} 项</span>
                    </div>
                    <div className={s.tail}>
                      <span>
                        {new Date(row.createdAt).toLocaleDateString("zh-CN")}{" "}
                        创建
                      </span>
                      {here && (
                        <strong>
                          定位演绎
                          <ArrowRight />
                        </strong>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <i>
                      <BookOpen />
                    </i>
                    <div>
                      <b>{name}</b>
                      <span className={disabled ? s.warning : ""}>
                        {novelStatus(row)}
                      </span>
                    </div>
                    {here && !disabled && <ChevronRight />}
                  </>
                );
              return here && !disabled ? (
                <Link key={row.id} data-focus={row.id} to={destination}>
                  {contents}
                </Link>
              ) : (
                <div key={row.id}>{contents}</div>
              );
            })}
          </div>
          {!here && (
            <div className={s.note}>
              <ScrollText />
              <p>
                已定位{label} · {target.id}
                {target.item ? " / " + target.item : ""}
                <br />
                当前仅展示摘要，{pages[target.page]}功能尚未开放。
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
