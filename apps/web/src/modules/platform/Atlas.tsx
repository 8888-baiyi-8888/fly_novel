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
import { createWorld, listWorlds } from "@/api/worlds";
import s from "./Atlas.module.css";

const recentKey = "fly-novel.atlas.recent";
function lastVisit() {
  try {
    return localStorage.getItem(recentKey);
  } catch {
    return null;
  }
}
function visit(id: string) {
  try {
    localStorage.setItem(recentKey, id);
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

function Create({
  created,
  close,
}: {
  created: (id: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [id] = useState(() => crypto.randomUUID());
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => {
      pending.current?.abort();
      el.close();
    };
  }, []);
  async function submit() {
    if (pending.current) return;
    if (!name.trim()) {
      setError("请输入世界名称。");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await createWorld(
        { id, name: name.trim() },
        controller.signal,
      );
      if (!controller.signal.aborted) created(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(failure(e));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <dialog
      className={s.dialog}
      ref={ref}
      aria-label="创建世界"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <button
          className={s.close}
          type="button"
          disabled={busy}
          aria-label="关闭"
          onClick={close}
        >
          <X />
        </button>
        <small>NEW WORLD</small>
        <h2>创建世界</h2>
        <label>
          世界名称
          <input
            autoFocus
            value={name}
            maxLength={120}
            placeholder="为这颗星球命名"
            disabled={busy}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
          />
        </label>
        <p>只需一个名字，世界构想可稍后补充。</p>
        {error && <p role="alert">{error}</p>}
        <button className={s.primary} disabled={busy}>
          {busy ? "正在创建…" : "确认创建"}
          <ArrowRight />
        </button>
      </form>
    </dialog>
  );
}

export function Atlas({ inside }: { inside?: string }) {
  const [data, setData] = useState<WorldList>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [selected, select] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [map, showMap] = useState(true);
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
    visit(id);
    location.assign("/workbench?world=" + encodeURIComponent(id));
  }
  const [recent] = useState(lastVisit);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    listWorlds(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(failure(e));
      });
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (creating || inside) return;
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
  }, [creating, searching, inside]);
  const worlds = data?.worlds ?? [];
  const visible = worlds.filter((w) =>
    (w.name + " " + w.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const active = worlds.find((w) => w.id === (inside ?? selected));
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
  if (inside)
    return (
      <main className={s.atlas}>
        <section className={s.center}>
          {issue ?? details ?? <p>找不到此世界，请返回星图重新选择。</p>}
          <a href="/">返回星图</a>
        </section>
      </main>
    );
  return (
    <main className={s.atlas}>
      <Sky />
      {points.length > 0 && !failed && (
        <Universe
          points={points}
          active={map && !creating && !searching}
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
                <Thumbnail id={w.id} />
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
            href={"/workbench?world=" + encodeURIComponent(active.id)}
            onClick={() => visit(active.id)}
          >
            进入世界
            <ArrowRight />
          </a>
        </aside>
      )}
      {creating && (
        <Create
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
