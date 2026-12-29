import { SettingsLink } from "@/modules/platform/Settings";
import { TaskLink, TaskReturn } from "@/modules/platform/Tasks";
import type { Directory } from "@/api/chapters";
import type { Index, Profile } from "@/api/spaces";
import { novelLabels } from "@/modules/novel/labels";
import { NovelSpace } from "@/modules/novel/NovelSpace";
import { SpaceEntry } from "@/modules/platform/Spaces";
import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router";
import { useStore } from "zustand";
import {
  Orbit,
  Globe,
  Clapperboard,
  BookOpen,
  PanelsTopLeft,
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
  profile,
  directory,
  summary,
  retry,
}: {
  scope: string;
  current: WorldSummary;
  worlds: WorldSummary[];
  target: Target;
  windowId: string;
  index: Index | null;
  directory: Directory | null;
  profile: Profile | null;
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
      index?.items
        ? new Set(
            index.items
              .filter((row) => row.status !== "unavailable")
              .map((row) => row.id),
          )
        : undefined,
    );
    const el = view.current!;
    const pos = state.store.getState().positions[path];
    if (pos) {
      el.scrollTop = pos.scroll;
      Array.from(el.querySelectorAll<HTMLElement>("[data-focus]"))
        .find((node) => node.dataset.focus === pos.focus)
        ?.focus({ preventScroll: true });
    }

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
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tabs, path, index?.items]);
  const section = sections.find(([key]) => key === area)!;
  const SectionIcon = section[2];
  const lookup = useMemo(() => {
    if (index?.kind === "novel") return novelLabels(index.items ?? []);
    const labels = new Map<string, string>();
    const groups = new Map<string, string[]>();
    for (const item of index?.items ?? []) {
      const name = item.name;
      const group = groups.get(name) ?? [];
      group.push(item.id);
      groups.set(name, group);
    }
    for (const [name, ids] of groups) {
      const prefix =
        new Set(ids.map((id) => id.slice(0, 8))).size === ids.length;
      const suffix = new Set(ids.map((id) => id.slice(-8))).size === ids.length;
      for (const id of ids) {
        const tag = prefix ? id.slice(0, 8) : suffix ? id.slice(-8) : id;
        labels.set(id, ids.length === 1 ? name : name + " · " + tag);
      }
    }
    return labels;
  }, [index]);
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
              title={current.name}
              value={world}
              onChange={(e) =>
                nav(lastWorldPage(scope, e.target.value, windowId), {
                  state: { restoreWorld: true },
                })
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
              title={target.id ? lookup.get(target.id) : undefined}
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
              <option value="">
                {index.kind === "novel" ? "全部作品" : "选择演绎"}
              </option>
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
                state={
                  key === "novel" && key !== area
                    ? { resumeNovel: true }
                    : undefined
                }
                aria-current={key === area ? "page" : undefined}
                to={
                  key === area
                    ? path
                    : key === "novel"
                      ? other.base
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
          <TaskLink scope={scope} />
          <SettingsLink />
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
        {index?.kind === "novel" &&
        target.id &&
        (target.page === "novel" || target.page === "novel-overview") ? (
          <>
            <small className={s.group}>当前作品</small>
            <Link
              title={lookup.get(target.id)}
              to={href(world, scope, { page: "novel", id: target.id })}
              className={s.selectedBook}
            >
              <BookOpen />
              <span className={s.truncate}>
                {lookup.get(target.id) ?? "当前作品"}
              </span>
            </Link>
            {(["novel-overview", "novel"] as const).map((page) => (
              <Link
                key={page}
                to={href(world, scope, { page, id: target.id })}
                aria-current={target.page === page ? "page" : undefined}
              >
                {page === "novel" ? <Library /> : <LayoutGrid />}
                {pages[page]}
              </Link>
            ))}
          </>
        ) : (
          index && (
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
              <Link
                state={{ resumeNovel: true }}
                to={url(index.kind === "story" ? "novels" : "stories")}
              >
                {index.kind === "story" ? <BookOpen /> : <Clapperboard />}
                {index.kind === "story" ? "小说空间" : "演绎空间"}
              </Link>
            </>
          )
        )}
        {target.id &&
          target.page !== "novel-overview" &&
          target.page !== "novel" &&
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
            (entry.target.id &&
            entry.target.page === "novel-overview" &&
            lookup.has(entry.target.id)
              ? "总览 · " + lookup.get(entry.target.id)
              : entry.target.id && entry.target.page === index?.kind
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
          {target.page === "novels" ? (
            <TaskReturn />
          ) : (
            <div className={s.crumb}>
              {section[1]}空间　 /　 {pages[target.page]} <TaskReturn />
            </div>
          )}
          {index?.kind === "novel" ? (
            <NovelSpace
              directory={directory}
              position={state.store.getState().positions[path]?.directory}
              remember={(directory) =>
                state.remember(path, {
                  scroll: state.store.getState().positions[path]?.scroll ?? 0,
                  directory,
                })
              }
              profile={profile}
              items={index.items}
              labels={lookup}
              target={target}
              world={current}
              scope={scope}
              retry={retry}
            />
          ) : index ? (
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
