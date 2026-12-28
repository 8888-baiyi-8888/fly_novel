import type { Index } from "@/api/spaces";
import { SpaceEntry, objectName } from "@/modules/platform/Spaces";
import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router";
import { useStore } from "zustand";
import {
  Orbit,
  Globe,
  Clapperboard,
  BookOpen,
  PanelsTopLeft,
  ListChecks,
  Settings,
  LayoutGrid,
  Sparkles,
  Library,
  History,
  X,
  ChevronDown,
  PanelLeft,
} from "lucide-react";
import type { WorldSummary } from "@fly-novel/contracts";
import { Sky, planetColor, Thumbnail } from "@/capabilities/universe";
import {
  href,
  pages,
  space,
  parseRoute,
  type Target,
  type Page,
} from "@/app/routes";
import type { Summary } from "@/api/overview";
import { Overview } from "@/modules/world/Overview";
import { workspace, lastWorldPage } from "./session";
import s from "./Workbench.module.css";

const sections = [
  ["world", "世界", Globe],
  ["story", "演绎", Clapperboard],
  ["novel", "小说", BookOpen],
] as const;
const menu = {
  world: [
    ["overview", LayoutGrid],
    ["initialization", Sparkles],
    ["resources", Library],
    ["versions", History],
  ],
  story: [["stories", Clapperboard]],
  novel: [["novels", BookOpen]],
} as const;
export function Workbench({
  scope,
  current,
  worlds,
  target,
  windowId,
  index,
  summary,
  retry,
}: {
  scope: string;
  current: WorldSummary;
  worlds: WorldSummary[];
  target: Target;
  windowId: string;
  index: Index | null;
  summary: Summary | null;
  retry: () => void;
}) {
  const area = space(target.page);
  const world = current.id;
  const path = href(world, scope, target);
  const nav = useNavigate();
  const state = useMemo(
    () => workspace(scope, world, windowId, area),
    [scope, world, windowId, area],
  );
  const tabs = useStore(state.store, (x) => x.tabs);
  const view = useRef<HTMLElement>(null);
  const activeTab = useRef<HTMLAnchorElement>(null);
  const url = (page: Page) => href(world, scope, { page });
  useLayoutEffect(() => {
    state.open(
      path,
      index?.items ? new Set(index.items.map((row) => row.id)) : undefined,
    );
    const el = view.current!;
    const pos = state.store.getState().positions[path];
    if (pos) {
      el.scrollTop = pos.scroll;
      Array.from(el.querySelectorAll<HTMLElement>("[data-focus]"))
        .find((node) => node.dataset.focus === pos.focus)
        ?.focus({ preventScroll: true });
    }
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    let lastFocus = pos?.focus;
    const track = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.dataset.focus)
        lastFocus = event.target.dataset.focus;
    };
    el.addEventListener("focusin", track);
    const save = () => {
      state.remember(path, {
        scroll: el.scrollTop,
        focus: lastFocus,
      });
    };
    window.addEventListener("pagehide", save);
    return () => {
      save();
      el.removeEventListener("focusin", track);
      window.removeEventListener("pagehide", save);
    };
  }, [state, path, index?.items]);
  const section = sections.find(([key]) => key === area)!;
  const SectionIcon = section[2];
  const lookup = useMemo(() => {
    const names = new Map<string, number>();
    for (const item of index?.items ?? []) {
      const name = objectName(item);
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    return new Map(
      index?.items?.map((item) => {
        const name = objectName(item);
        return [
          item.id,
          names.get(name) === 1 ? name : name + " · " + item.id.slice(0, 8),
        ] as const;
      }),
    );
  }, [index?.items]);
  const options = index?.items?.filter((x) => x.status !== "unavailable") ?? [];
  const label = index?.kind === "story" ? "演绎" : "作品";
  const tone = planetColor(world, current.appearance);
  return (
    <div
      className={s.shell}
      data-workbench-id={windowId}
      style={{ "--tone": tone } as CSSProperties}
    >
      <div className={s.sky}>
        <Sky />
      </div>
      <header className={index && options.length ? s.pickerHeader : undefined}>
        <div className={s.brand}>
          <a href="/" aria-label="返回星图">
            <Orbit /> <b>Fly Novel</b>
          </a>
          <label>
            <Thumbnail id={world} look={current.appearance} />
            <span>{current.name}</span>
            <ChevronDown />
            <select
              aria-label="切换世界"
              value={world}
              onChange={(e) =>
                nav(lastWorldPage(scope, e.target.value, windowId))
              }
            >
              {worlds.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          {index && options.length > 0 && (
            <select
              className={s.picker}
              aria-label={"切换" + label}
              value={target.id ?? ""}
              onChange={(e) =>
                nav(
                  e.target.value
                    ? href(world, scope, {
                        page: index.kind,
                        id: e.target.value,
                      })
                    : state.base,
                )
              }
            >
              <option value="">选择{label}</option>
              {options.map((row) => (
                <option key={row.id} value={row.id}>
                  {lookup.get(row.id)}
                </option>
              ))}
            </select>
          )}
        </div>
        <nav aria-label="工作空间">
          {sections.map(([key, name, Icon]) => {
            const other = workspace(scope, world, windowId, key);
            return (
              <Link
                key={key}
                aria-current={key === area ? "page" : undefined}
                to={
                  key === area
                    ? path
                    : (other.store.getState().active ?? other.base)
                }
              >
                <Icon />
                {name}
              </Link>
            );
          })}
        </nav>
        <div className={s.tools}>
          <a href="/">
            <Orbit />
            星图
          </a>
          <Link to={url("tasks")} title="任务中心" aria-label="任务中心">
            <ListChecks />
          </Link>
          <Link to={url("settings")} title="设置" aria-label="设置">
            <Settings />
          </Link>
        </div>
      </header>
      <aside aria-label={section[1] + "空间侧栏"}>
        {menu[area].map(([page, Icon]) =>
          page === "initialization" && !current.managed ? null : (
            <Link
              key={page}
              to={url(page)}
              aria-current={target.page === page ? "page" : undefined}
            >
              <Icon />
              {pages[page]}
            </Link>
          ),
        )}
        {index && (
          <>
            <small className={s.group}>
              {index.kind === "story" ? "演绎实例" : "小说作品"}
            </small>
            {options.slice(0, 3).map((row) => (
              <Link
                key={row.id}
                to={href(world, scope, { page: index.kind, id: row.id })}
                aria-current={
                  target.page === index.kind && target.id === row.id
                    ? "page"
                    : undefined
                }
                title={lookup.get(row.id)}
              >
                <SectionIcon />
                <span className={s.truncate}>{lookup.get(row.id)}</span>
              </Link>
            ))}
            {!options.length && (
              <span className={s.hint}>
                {!index.items
                  ? "读取失败"
                  : index.items.length
                    ? "暂无可读" + label
                    : "暂无" + label}
              </span>
            )}
            <Link to={url(index.kind === "story" ? "novels" : "stories")}>
              {index.kind === "story" ? <BookOpen /> : <Clapperboard />}
              {index.kind === "story" ? "小说空间" : "演绎空间"}
            </Link>
          </>
        )}
        {target.id &&
          (!index ||
            target.page !== index.kind ||
            !options.slice(0, 3).some((row) => row.id === target.id)) && (
            <Link aria-current="page" to={path}>
              <PanelLeft />
              {pages[target.page]}
            </Link>
          )}
      </aside>
      <nav className={s.tabs} aria-label="工作台标签">
        {tabs.map((tab) => {
          const entry = parseRoute(new URL(tab, location.origin).search)!;
          const label =
            (entry.target.id && entry.target.page === index?.kind
              ? lookup.get(entry.target.id)
              : undefined) ??
            pages[entry.target.page] +
              (entry.target.id
                ? " · " + (entry.target.item ?? entry.target.id).slice(0, 8)
                : "");
          return (
            <div key={tab} className={tab === path ? s.active : ""}>
              <Link
                ref={tab === path ? activeTab : null}
                to={tab}
                aria-current={tab === path ? "page" : undefined}
              >
                <PanelsTopLeft />
                <span title={label} className={s.truncate}>
                  {label}
                </span>
              </Link>
              {tab !== state.base && (
                <button
                  aria-label={"关闭" + label}
                  onClick={() => {
                    const next = state.close(tab);
                    if (tab === path) nav(next);
                  }}
                >
                  <X />
                </button>
              )}
            </div>
          );
        })}
      </nav>
      <main ref={view}>
        <div className={s.body}>
          <div className={s.crumb}>
            {section[1]}空间　 /　 {pages[target.page]}
          </div>
          {index ? (
            <SpaceEntry
              index={index}
              target={target}
              world={current}
              scope={scope}
              retry={retry}
            />
          ) : summary ? (
            <Overview
              windowId={windowId}
              world={current}
              data={summary}
              scope={scope}
              retry={retry}
            />
          ) : (
            <section className={s.placeholder}>
              <SectionIcon />
              <h1>{pages[target.page]}</h1>
              <p>
                {current.name}
                {target.id ? " · " + target.id : ""}
                {target.item ? " · " + target.item : ""}
              </p>
              <p>此页面尚未开放。</p>
              <Link data-focus="return" to={url("overview")}>
                返回世界总览
              </Link>
            </section>
          )}
        </div>
      </main>
      <footer>
        <span>人工操作　 ·　助手未连接</span>
        <span>
          {section[1]}空间　 /　 {pages[target.page]}
        </span>
      </footer>
    </div>
  );
}
