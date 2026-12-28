import { SettingsLink } from "./Settings";
import { TaskLink } from "./Tasks";
import { useLocation } from "react-router";
import { z } from "zod";
import { href } from "@/app/routes";
import { Sky, Thumbnail, Universe } from "@/capabilities/universe";
import { useMemo, useCallback, useEffect, useRef, useState } from "react";
import type { WorldList, WorldSummary } from "@fly-novel/contracts";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Globe2,
  List,
  Crosshair,
  Orbit,
  Plus,
  Search,
  X,
} from "lucide-react";
import { Create } from "./Create";
import { listWorlds } from "@/api/worlds";
import s from "./Atlas.module.css";

const recentKey = "fly-novel.atlas.recent";
function lastVisit(scope: string) {
  try {
    return localStorage.getItem(recentKey + scope);
  } catch {
    return null;
  }
}
function visit(scope: string, id: string) {
  try {
    localStorage.setItem(recentKey + scope, id);
  } catch {
    /* 隐私模式仍允许进入 */
  }
}
function status(w: WorldSummary) {
  if (!w.managed) return "外部交付";
  if (w.initializing) return "初始化进行中";
  if (w.deliveryId) return "已交付";
  return w.initializationStarted ? "已启动初始化" : "未初始化";
}
function failure(error: unknown) {
  return error instanceof Error &&
    !(error instanceof TypeError || error instanceof SyntaxError)
    ? error.message
    : "无法读取服务响应，请检查连接后重试。";
}

export function Atlas({ scope }: { scope: string }) {
  const { state, hash } = useLocation();
  const [restore] = useState(() =>
    state?.taskOrigin === scope
      ? z
          .object({
            query: z.string(),
            selected: z.string().nullable(),
            map: z.boolean(),
          })
          .safeParse(state.atlas).data
      : undefined,
  );
  const covered =
    hash === "#settings" ||
    ((!state?.taskOrigin || state.taskOrigin === scope) &&
      (hash === "#tasks" || hash === "#stopped"));
  const [data, setData] = useState<WorldList>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState(restore?.query ?? "");
  const [searching, setSearching] = useState(false);
  const [selected, select] = useState<string | null>(restore?.selected ?? null);
  const search = useRef<HTMLInputElement>(null);
  const [map, showMap] = useState(restore?.map ?? true);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const fail = useCallback(() => {
    setFailed(true);
    showMap(false);
  }, []);
  const points = useMemo(
    () =>
      data?.worlds.map((w) => ({
        id: w.id,
        name: w.name,
        subtitle: status(w),
        look: w.appearance,
      })) ?? [],
    [data],
  );
  function locate(id: string) {
    choose(id);
    if (!failed) {
      showMap(true);
      setFocus({ id });
    }
  }
  function enter(id: string) {
    visit(scope, id);
    location.assign(href(id, scope));
  }
  const [recent] = useState(() => lastVisit(scope));
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    listWorlds(scope, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(failure(e));
      });
    return () => controller.abort();
  }, [refresh, scope]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (creating || covered) return;
      if (e.key === "/" && document.activeElement !== search.current) {
        e.preventDefault();
        search.current?.focus();
      }
      if (e.key === "Escape") {
        if (searching) {
          search.current?.blur();
          setSearching(false);
          setQuery("");
        } else select(null);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [creating, searching, covered]);
  const worlds = data?.worlds ?? [];
  const visible = worlds.filter((w) =>
    (w.name + " " + w.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const active = worlds.find((w) => w.id === selected);
  const last = worlds.find((w) => w.id === recent);
  function choose(id: string) {
    select(id);
    setQuery("");
    setSearching(false);
    search.current?.blur();
  }
  const issue = error ? (
    <div role="alert">
      {error}
      <button onClick={() => setRefresh((x) => x + 1)}>重试</button>
    </div>
  ) : !data ? (
    <p role="status">正在读取世界…</p>
  ) : null;
  const details = active && (
    <>
      <small>{active.managed ? "受管世界" : "外部世界"}</small>
      <h2>{active.name}</h2>
      <p>
        {active.description ||
          (active.managed ? "尚未填写世界构想" : "暂无世界说明")}
      </p>
      <dl>
        <dt>初始化</dt>
        <dd>
          {!active.managed
            ? "外部管理"
            : active.initializing
              ? "进行中"
              : active.initializationStarted || active.deliveryId
                ? "已启动"
                : "未初始化"}
        </dd>
        <dt>世界交付</dt>
        <dd>{active.deliveryId ? "已有交付" : "暂无交付"}</dd>
      </dl>
    </>
  );
  return (
    <main className={s.atlas}>
      <Sky />
      {points.length > 0 && !failed && (
        <Universe
          points={points}
          active={!covered && map && !creating && !searching}
          selected={selected}
          focus={focus}
          onSelect={select}
          onEnter={enter}
          onFailure={fail}
        />
      )}
      <header>
        <div className={s.brand}>
          <Orbit />
          Fly Novel
        </div>
        <TaskLink scope={scope} atlas={{ query, map, selected }} />
        <SettingsLink />
        <div
          className={s.search}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSearching(false);
          }}
        >
          <Search />
          <input
            aria-label="搜索世界"
            ref={search}
            value={query}
            onFocus={() => setSearching(true)}
            placeholder="搜索世界"
            onChange={(e) => {
              setQuery(e.target.value);
              setSearching(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visible[0]) locate(visible[0].id);
            }}
          />
          {query ? (
            <button
              aria-label="清空搜索"
              onClick={() => {
                setQuery("");
                search.current?.focus();
              }}
            >
              <X />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
          {searching && (
            <section>
              {visible.length ? (
                visible.map((w) => (
                  <button key={w.id} onClick={() => locate(w.id)}>
                    {w.name}
                    <span>{status(w)}</span>
                  </button>
                ))
              ) : (
                <p>没有匹配的世界</p>
              )}
            </section>
          )}
        </div>
        <button className={s.primary} onClick={() => setCreating(true)}>
          <Plus />
          创建世界
        </button>
      </header>
      <div className={s.intro}>
        <small>WORLD ATLAS</small>
        <h1>
          世界星图 <span>/ {String(worlds.length).padStart(2, "0")}</span>
        </h1>
        <div className={s.tabs}>
          <button
            aria-pressed={map}
            disabled={failed}
            onClick={() => {
              showMap(true);
              if (selected) setFocus({ id: selected });
            }}
          >
            <Orbit />
            星图
          </button>
          <button
            aria-pressed={!map}
            onClick={() => {
              showMap(false);
              select(null);
            }}
          >
            <List />
            列表
          </button>
        </div>
      </div>
      {failed && (
        <div className={s.fallback} role="status">
          三维不可用，已切换至列表
        </div>
      )}
      {data?.issues.length ? (
        <div role="alert" className={s.warn}>
          {data.issues.length} 个来源无法读取 · {data.issues[0].reason}
        </div>
      ) : null}
      {issue || !worlds.length ? (
        <section className={s.center}>
          {issue ??
            (data?.issues.length ? (
              <>
                <h2>暂时没有可读取的世界</h2>
                <p>请检查世界记录或交付文件，再刷新列表。</p>
                <button onClick={() => setRefresh((x) => x + 1)}>重试</button>
              </>
            ) : (
              <>
                <Globe2 />
                <h2>创建你的第一个世界</h2>
                <p>给世界起个名字，让第一颗星球在这里亮起。</p>
                <button className={s.primary} onClick={() => setCreating(true)}>
                  <Plus />
                  创建世界
                </button>
              </>
            ))}
        </section>
      ) : (
        !map && (
          <section className={s.list} aria-label="世界列表">
            {visible.map((w) => (
              <button
                key={w.id}
                onClick={() => choose(w.id)}
                aria-pressed={w === active}
              >
                <Thumbnail id={w.id} look={w.appearance} />
                <span>
                  <b>{w.name}</b>
                  <em>{w.managed ? "受管世界" : "外部世界"}</em>
                </span>
                <span>{status(w)}</span>
                {w === active ? <Check /> : <ArrowUpRight />}
              </button>
            ))}
            {!visible.length && <p>没有匹配的世界</p>}
          </section>
        )
      )}
      {last && (
        <button className={s.recent} onClick={() => locate(last.id)}>
          最近访问　{last.name}
          <ArrowUpRight />
        </button>
      )}
      {active && (
        <aside aria-label="世界详情">
          <button
            className={s.close}
            aria-label="关闭详情"
            onClick={() => select(null)}
          >
            <X />
          </button>
          {details}
          {!failed && (
            <button onClick={() => locate(active.id)}>
              <Crosshair />
              聚焦星球
            </button>
          )}
          <a
            className={s.primary}
            href={href(active.id, scope)}
            onClick={() => visit(scope, active.id)}
          >
            进入世界
            <ArrowRight />
          </a>
        </aside>
      )}
      {creating && (
        <Create
          scope={scope}
          close={() => setCreating(false)}
          created={(id) => {
            setCreating(false);
            locate(id);
            setRefresh((x) => x + 1);
          }}
        />
      )}
    </main>
  );
}
