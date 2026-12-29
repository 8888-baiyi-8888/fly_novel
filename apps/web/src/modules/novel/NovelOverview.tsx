import { useState } from "react";
import { Link } from "react-router";
import Markdown from "react-markdown";
import {
  BookOpen,
  ChevronRight,
  Globe,
  CalendarDays,
  PencilLine,
  Orbit,
  LockKeyhole,
} from "lucide-react";
import type { WorldSummary, SaveNovelProfileInput } from "@fly-novel/contracts";
import { href } from "@/app/routes";
import type { Novel, Profile } from "@/api/spaces";
import { Cover } from "./Cover";
import { NovelDialog } from "./NovelDialog";
import shelf from "./NovelSpace.module.css";
import s from "./NovelOverview.module.css";

const sources = {
  linked: "已关联素材",
  unlinked: "未关联素材",
  unavailable: "素材关联失效",
};
const reasons = {
  model: "请在设置中配置创作模型",
  readonly: "当前作品只读",
  uncreated: "作品尚未创建",
  unlinked: "需要关联世界交付与已结算的演绎素材",
  unavailable: "无法读取关联的世界交付或演绎素材",
};

export function NovelOverview({
  recent,
  selected,
  profile,
  books,
  scope,
  world,
}: {
  recent?: string;
  selected?: string;
  profile: Profile;
  books: Novel[];
  scope: string;
  world: WorldSummary;
}) {
  const { id, novel, availability, createdAt, version } = profile;
  const [draft, setDraft] = useState<SaveNovelProfileInput & { id: string }>();
  if (novel.status !== "existing" || !version)
    return <p role="status">作品尚未创建完成，暂时无法查看资料。</p>;
  const chapter =
    novel.chapters.find((c) => c.id === recent) ??
    novel.chapters.find((c) => c.id === selected) ??
    novel.chapters[0];
  const edit = () =>
    setDraft({ id, title: novel.title, synopsis: novel.synopsis, version });
  return (
    <section className={s.page} aria-label="作品总览">
      <div className={s.hero}>
        <div className={shelf.cover + " " + s.book}>
          <Cover id={id} />
        </div>
        <div className={s.info}>
          <div className={s.meta}>
            <span>
              <Globe />
              {world.name}
            </span>
            {createdAt && (
              <span>
                <CalendarDays />
                <time dateTime={createdAt}>
                  {new Date(createdAt).toLocaleDateString("zh-CN", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}{" "}
                  创建
                </time>
              </span>
            )}
          </div>
          <h1>{novel.title}</h1>
          {profile.writable ? (
            <button className={s.edit} data-focus="edit" onClick={edit}>
              <PencilLine />
              编辑资料
            </button>
          ) : (
            <span className={s.lock}>
              <LockKeyhole />
              只读作品
            </span>
          )}
        </div>
      </div>
      <div className={s.columns}>
        <article className={s.intro}>
          <h2>作品简介</h2>
          {novel.synopsis ? (
            <div className={s.markdown}>
              <Markdown
                skipHtml
                components={{
                  img: ({ alt }) => <span>{alt}</span>,
                  a: ({ href, children }) =>
                    href && /^https?:\/\//i.test(href) ? (
                      <a href={href} target="_blank" rel="noopener noreferrer">
                        {children}
                      </a>
                    ) : (
                      <span>{children}</span>
                    ),
                }}
              >
                {novel.synopsis}
              </Markdown>
            </div>
          ) : (
            <p className={s.empty}>
              暂未填写简介。
              {profile.writable && <button onClick={edit}>添加简介</button>}
            </p>
          )}
        </article>
        <div className={s.status}>
          <h2>
            <BookOpen />
            创作概况
          </h2>
          {chapter || profile.writable ? (
            <Link
              className={s.directory}
              to={href(
                world.id,
                scope,
                chapter
                  ? { page: "writing", id, item: chapter.id }
                  : { page: "novel", id },
              )}
            >
              <PencilLine />
              {chapter ? "继续写作" : "创建第一章"}
              <ChevronRight />
            </Link>
          ) : null}
          <Link
            className={s.directory}
            to={href(world.id, scope, { page: "novel", id })}
          >
            章节目录 <span>{novel.chapters.length} 章</span>
            <ChevronRight />
          </Link>
          <p>{availability.manual ? "可手动创作" : "手动创作不可用 · 只读"}</p>
          <h2>
            <Orbit />
            素材与 AI 创作
          </h2>
          <div>{sources[profile.sources.status]}</div>
          <p>{availability.ai ? "AI 创作条件已具备" : "AI 创作暂不可用"}</p>
          {availability.blockers.length > 0 && (
            <p>
              {availability.blockers.map((code) => reasons[code]).join("。")}。
            </p>
          )}
          {availability.blockers.includes("model") && (
            <Link
              state={{ settingsOrigin: true }}
              to={{ search: location.search, hash: "#settings" }}
            >
              打开设置
            </Link>
          )}
        </div>
      </div>
      {draft && (
        <NovelDialog
          world={world}
          scope={scope}
          books={books}
          initial={draft}
          close={() => setDraft(undefined)}
        />
      )}
    </section>
  );
}
