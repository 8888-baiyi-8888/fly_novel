import { useRef, useState, useEffect } from "react";
import { Link } from "react-router";
import {
  BookOpen,
  Clapperboard,
  ChevronRight,
  FilePenLine,
  Users,
  Map,
  Landmark,
  GitBranch,
  ShieldCheck,
  Clock3,
  Sparkles,
  Library,
  ArrowRight,
} from "lucide-react";
import type { WorldSummary } from "@fly-novel/contracts";
import { supplyIdea, type Summary } from "@/api/overview";
import { Thumbnail } from "@/capabilities/universe";
import { href, type Page } from "@/app/routes";
import s from "./Overview.module.css";

const categories = [
  ["人物与关系", Users, ["characters", "relationships"]],
  ["地图与空间", Map, ["maps", "places"]],
  ["势力与组织", Landmark, ["organizations"]],
  ["历史与发展", GitBranch, ["history", "development", "situation"]],
  ["其他资料", Library, ["basics", "specific", "other"]],
] as const;
// 固定山脊轮廓，切换世界只改变星球与天光。
const ridges = Array.from({ length: 4 }, (_, k) => {
  let seed = 582 + k;
  let y = 0;
  return (
    "M0 260 " +
    Array.from({ length: 401 }, (_, i) => {
      seed = (seed * 16807) % 2147483647;
      y = y * 0.92 + (seed / 2147483647 - 0.5) * 5;
      return (
        "L" +
        i * 3 +
        " " +
        Math.round(
          120 +
            k * 30 +
            Math.sin(i * 0.035 + k) * 17 +
            Math.sin(i * 0.09 - k) * 6 +
            y,
        )
      );
    }).join(" ") +
    " L1200 260 Z"
  );
});
function Idea({
  draftKey,
  world,
  scope,
  refresh,
}: {
  draftKey: string;
  world: string;
  scope: string;
  refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, update] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  });
  function set(value: string) {
    update(value);
    try {
      if (value) sessionStorage.setItem(draftKey, value);
      else sessionStorage.removeItem(draftKey);
    } catch {
      report("无法在当前窗口暂存，离开前请复制构想。");
    }
  }
  const [error, report] = useState("");
  const [busy, pending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!text) return;
    function guard(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [text]);
  async function save() {
    if (!text.trim() || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    pending(true);
    report("");
    try {
      await supplyIdea(scope, world, text.trim(), controller.signal);
      if (!controller.signal.aborted) {
        set("");
        dialog.current?.close();
        refresh();
      }
    } catch {
      if (!controller.signal.aborted)
        report("未能确认补录结果，请保留文字并核对当前世界与目录。");
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        pending(false);
      }
    }
  }
  function close() {
    if (busy || (text && !confirm("放弃尚未保存的构想？"))) return;
    set("");
    report("");
    dialog.current?.close();
  }
  return (
    <>
      <button
        className={s.edit}
        data-focus="idea"
        onClick={() => dialog.current?.showModal()}
      >
        <FilePenLine />
        {text ? "继续补充" : "补充构想"}
      </button>
      <dialog
        ref={dialog}
        aria-label="补充世界构想"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <strong>补充世界构想</strong>
        <p>保存后暂不支持改写，请确认内容。</p>
        <textarea
          aria-label="世界构想"
          disabled={busy}
          value={text}
          onChange={(e) => set(e.target.value)}
          maxLength={12000}
        />
        {error && <p role="alert">{error}</p>}
        <button onClick={close} disabled={busy}>
          取消
        </button>
        <button
          className={s.primary}
          disabled={busy || !text.trim()}
          onClick={save}
        >
          {busy ? "保存中…" : "确认保存"}
        </button>
      </dialog>
    </>
  );
}
export function Overview({
  windowId,
  world,
  scope,
  data,
  retry,
}: {
  windowId: string;
  world: WorldSummary;
  scope: string;
  data: Summary;
  retry: () => void;
}) {
  const { groups, deliveries, stories, novels } = data;
  const latest = deliveries?.[0];
  const url = (page: Page, id?: string) => href(world.id, scope, { page, id });
  const total = groups?.reduce((sum, g) => sum + g.resources.length, 0);
  const status = world.initializing
    ? "初始化进行中"
    : world.deliveryId
      ? "已交付"
      : world.initializationStarted
        ? "已启动初始化"
        : world.managed
          ? "未初始化"
          : "外部管理";
  const collections = categories.map(([name, Icon, ids]) => ({
    name,
    Icon,
    items: groups
      ?.filter((g) => ids.some((k) => k === g.id))
      .flatMap((g) => g.resources),
  }));
  return (
    <div className={s.overview}>
      <section className={s.hero}>
        <div className={s.planet}>
          <Thumbnail large id={world.id} look={world.appearance} />
        </div>
        <svg
          className={s.ridges}
          aria-hidden="true"
          viewBox="0 0 1200 260"
          preserveAspectRatio="none"
        >
          {ridges.map((d, i) => (
            <path
              key={i}
              d={d}
              fill={["#426487", "#2a4669", "#162e4d", "#08162c"][i]}
            />
          ))}
        </svg>
        <div className={s.copy}>
          <div className={s.micro}>
            WORLD　/　{world.managed ? "受管世界" : "外部世界"}　·　{status}
          </div>
          <h1>{world.name}</h1>
          <p>
            {world.description ||
              (world.managed
                ? "尚未填写世界构想。你可以稍后补充，或先进入小说空间。"
                : "暂无世界说明。")}
          </p>
          <div className={s.actions}>
            {world.managed && !world.deliveryId && (
              <Link
                className={s.primary}
                data-focus="init"
                to={url("initialization")}
              >
                <Sparkles />
                初始化工作台
              </Link>
            )}
            <Link
              className={world.deliveryId ? s.primary : ""}
              data-focus="books"
              state={{ resumeNovel: true }}
              to={url("novels")}
            >
              <BookOpen />
              小说空间
            </Link>
            {world.deliveryId && (
              <Link data-focus="stories" to={url("stories")}>
                <Clapperboard />
                查看演绎
              </Link>
            )}
          </div>
        </div>
        {world.managed && !world.description && (
          <Idea
            draftKey={JSON.stringify([
              "fly.idea.v1",
              scope,
              windowId,
              world.id,
            ])}
            world={world.id}
            scope={scope}
            refresh={retry}
          />
        )}
      </section>
      {Object.values(data).includes(null) && (
        <div role="alert">
          部分内容读取失败，已保留可用结果。
          <button onClick={retry}>重试</button>
        </div>
      )}
      <section className={s.report}>
        <Link data-focus="resources" to={url("resources")}>
          <span className={s.count}>{total ?? "—"}</span>
          <div>
            世界资料
            <small>
              {!groups
                ? "资料暂时不可读"
                : total
                  ? "最新交付中的资料条目"
                  : "暂无已交付资料"}
            </small>
          </div>
          <ChevronRight />
        </Link>
        <Link data-focus="versions" to={url("versions")}>
          <i>{latest ? <ShieldCheck /> : <Clock3 />}</i>
          <div>
            {!deliveries
              ? "交付暂时不可读"
              : latest
                ? "最新交付 · " +
                  new Date(latest.createdAt).toLocaleDateString("zh-CN")
                : "暂无交付版本"}
            <small>
              {latest
                ? latest.resourceCount + " 项资料 · 只读快照"
                : "交付后可用于故事演绎"}
            </small>
          </div>
          <ChevronRight />
        </Link>
      </section>
      <div className={s.bar}>
        <h2>资料索引</h2>
        <Link data-focus="index" to={url("resources")}>
          全部资料
          <ChevronRight />
        </Link>
      </div>
      <div className={s.tiles}>
        {collections
          .filter((c, i) => i < 4 || c.items?.length)
          .map(({ name, Icon, items }) => {
            const body = (
              <>
                <i>
                  <Icon />
                </i>
                <div>
                  <b>{items?.length ?? "—"}</b>
                  <small>{name}</small>
                </div>
              </>
            );
            return items?.length ? (
              <Link
                key={name}
                data-focus={name}
                to={url("resource", items[0].id)}
                title={"查看" + items[0].title}
              >
                {body}
                <ChevronRight />
              </Link>
            ) : (
              <div key={name}>{body}</div>
            );
          })}
      </div>
      <div className={s.columns}>
        {(
          [
            ["故事演绎", "stories", Clapperboard],
            ["小说作品", "novels", BookOpen],
          ] as const
        ).map(([name, page, Icon]) => {
          const rows =
            page === "stories"
              ? stories?.map((x) => ({
                  id: x.id,
                  label: x.name,
                  detail:
                    x.operation?.status === "failed"
                      ? "上次操作失败"
                      : x.operation?.status === "running"
                        ? "进行中"
                        : x.status === "unplanned"
                          ? "尚未规划"
                          : x.status === "awaiting-review"
                            ? "等待审阅"
                            : "已完成 " + x.completedCount + " 项",
                  disabled: false,
                }))
              : novels?.map((x) => ({
                  id: x.id,
                  label:
                    x.title ||
                    (x.status === "running"
                      ? "正在创建"
                      : x.status === "unavailable"
                        ? "作品 " + x.id.slice(0, 8)
                        : "尚未完成创建"),
                  detail:
                    x.status === "unavailable"
                      ? "暂时不可读取"
                      : x.status === "existing"
                        ? x.chapterCount + " 章"
                        : "暂无章节",
                  disabled: x.status === "unavailable",
                }));
          return (
            <section key={name}>
              <div className={s.bar}>
                <h2>{name}</h2>
                <Link data-focus={page + "-list"} to={url(page)}>
                  查看全部
                  <ChevronRight />
                </Link>
              </div>
              <div className={s.list}>
                {rows?.length ? (
                  rows.slice(0, 3).map((row) => {
                    const body = (
                      <>
                        <i>
                          <Icon />
                        </i>
                        <div>
                          {row.label}
                          <small>{row.detail}</small>
                        </div>
                      </>
                    );
                    return row.disabled ? (
                      <div key={row.id}>{body}</div>
                    ) : (
                      <Link
                        key={row.id}
                        data-focus={page + row.id}
                        to={url(page === "stories" ? "story" : "novel", row.id)}
                      >
                        {body}
                        <ChevronRight />
                      </Link>
                    );
                  })
                ) : (
                  <div className={s.blank}>
                    <i>
                      <Icon />
                    </i>
                    <div>
                      {rows ? "暂无" + name : name + "暂时不可读"}
                      <small>
                        {rows
                          ? page === "stories"
                            ? "演绎记录将在这里显示"
                            : "作品与章节数将在这里显示"
                          : "请稍后重试"}
                      </small>
                    </div>
                    {rows && (
                      <Link
                        data-focus={"go-" + page}
                        to={url(page)}
                        aria-label={"进入" + name}
                      >
                        <ArrowRight />
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
