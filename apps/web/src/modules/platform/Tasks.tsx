import { useLayoutEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ListChecks,
  RefreshCw,
  X,
  ChevronRight,
  History,
  Orbit,
  BookOpen,
  Clapperboard,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { tasks, stopped } from "@/api/tasks";
import { listWorlds } from "@/api/worlds";
import { novels } from "@/api/spaces";
import { href, parseRoute } from "@/app/routes";
import s from "./Tasks.module.css";

export function TaskLink({
  scope,
  atlas,
}: {
  scope: string;
  atlas?: { map: boolean; query: string; selected: string | null };
}) {
  const { pathname, search } = useLocation();
  return (
    <Link
      to={{ pathname, search, hash: "#tasks" }}
      state={{ taskOrigin: scope, atlas }}
      title="任务中心"
      aria-label="任务中心"
    >
      <ListChecks />
    </Link>
  );
}

export function TaskReturn() {
  const { state, search } = useLocation();
  const nav = useNavigate();
  if (!state?.fromTasks || state.fromTasks !== parseRoute(search)?.scope)
    return null;
  return (
    <button className={s.back} onClick={() => nav(-1)}>
      返回任务中心
    </button>
  );
}

function taskCaption(task: { href: string; worldName: string }) {
  const params = new URLSearchParams(task.href.split("?")[1]);
  const id = params.get("item") ?? params.get("id");
  return id ? task.worldName + " · " + id.slice(0, 8) : task.worldName;
}

const icons = { world: Orbit, story: Clapperboard, novel: BookOpen };
const labels = {
  running: "运行中",
  waiting: "待处理",
  failed: "失败",
  cancelled: "已停止",
};
function Row({
  to,
  title,
  caption,
  scope,
  status,
  kind,
}: {
  to: string;
  title: string;
  caption: string;
  scope: string;
  status: keyof typeof labels;
  kind: keyof typeof icons;
}) {
  const Icon = icons[kind];
  return (
    <Link className={s.row} to={to} state={{ fromTasks: scope }}>
      <Icon />
      <span>
        <small>{caption}</small>
        <strong>{title}</strong>
      </span>
      <em data-status={status}>{labels[status]}</em>
      <ChevronRight />
    </Link>
  );
}

function HistoryList({ scope }: { scope: string }) {
  const { state, search, hash, pathname } = useLocation();
  const nav = useNavigate();
  const origin = parseRoute(search);
  const list = useQuery({
    queryKey: ["history-worlds", scope],
    queryFn: ({ signal }) => listWorlds(scope, signal),
  });
  const worlds = list.data?.worlds ?? [];
  const world =
    worlds.find((w) => w.id === (state?.historyWorld ?? origin?.world)) ??
    worlds[0];
  const books = useQuery({
    queryKey: ["history-books", scope, world?.id],
    enabled: !!world,
    queryFn: ({ signal }) => novels(scope, world.id, signal),
  });
  const rows = books.data ?? [];
  const book =
    rows.find((b) => b.id === (state?.historyBook ?? origin?.target.id)) ??
    rows[0];
  const batches = useQuery({
    queryKey: ["history", scope, world?.id, book?.id],
    enabled: !!book && book.status !== "unavailable",
    queryFn: ({ signal }) => stopped(scope, world.id, book.id, signal),
  });
  function choose(historyWorld: string, historyBook?: string) {
    nav(
      { pathname, search, hash },
      { replace: true, state: { ...state, historyWorld, historyBook } },
    );
  }
  const failed = [list, books, batches].find((q) => q.isError);
  return (
    <>
      <div className={s.pickers}>
        {world && (
          <select
            aria-label="历史所属世界"
            value={world.id}
            onChange={(e) => choose(e.target.value)}
          >
            {worlds.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        )}
        {book && (
          <select
            aria-label="历史所属作品"
            value={book.id}
            onChange={(e) => choose(world.id, e.target.value)}
          >
            {rows.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title ? b.title + " · " + b.id.slice(0, 8) : b.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {!!list.data?.issues.length && <p role="alert">部分世界暂时无法读取。</p>}
      {failed ? (
        <p role="alert">
          批次历史读取失败。
          <button onClick={() => void failed.refetch()}>重试</button>
        </p>
      ) : book?.status === "unavailable" ? (
        <p role="alert">作品暂时不可读。</p>
      ) : list.isPending ||
        (world && books.isPending) ||
        (book && batches.isPending) ? (
        <p role="status">正在读取历史…</p>
      ) : batches.data?.length ? (
        batches.data.map((b) => (
          <Row
            key={b.id}
            scope={scope}
            kind="novel"
            status="cancelled"
            caption={b.id}
            title={"章节创作 · " + b.chapterCount + " 章"}
            to={href(world.id, scope, {
              page: "batch",
              id: book.id,
              item: b.id,
            })}
          />
        ))
      ) : world || !list.data?.issues.length ? (
        <p>暂无已停止的批次</p>
      ) : null}
    </>
  );
}

export function Tasks({ scope }: { scope: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const nav = useNavigate();
  const { state, search, pathname, hash } = useLocation();
  const history = hash === "#stopped";
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const close = () =>
    state?.taskOrigin === scope
      ? nav(-1)
      : nav({ pathname, search }, { replace: true });
  const result = useQuery({
    queryKey: ["tasks", scope],
    queryFn: ({ signal }) => tasks(scope, signal),
    refetchInterval: 5000,
    enabled: !history,
  });
  const data = result.data;
  return (
    <dialog
      className={s.panel}
      ref={ref}
      aria-labelledby="tasks-title"
      onCancel={(e) => {
        e.preventDefault();
        void close();
      }}
    >
      <div className={s.head}>
        <ListChecks />
        <h2 id="tasks-title">任务中心</h2>
        {!history && (
          <button
            aria-label="刷新任务"
            title="刷新任务"
            disabled={result.isFetching}
            onClick={() => void result.refetch()}
          >
            <RefreshCw />
          </button>
        )}
        <button aria-label="关闭任务中心" onClick={close}>
          <X />
        </button>
      </div>
      <nav>
        {[
          ["#tasks", "全部任务"],
          ["#stopped", "停止批次历史"],
        ].map(([tab, title]) => (
          <Link
            key={tab}
            replace
            state={state}
            to={{ pathname, search, hash: tab }}
            aria-current={hash === tab ? "page" : undefined}
          >
            {tab === "#stopped" && <History />}
            {title}
          </Link>
        ))}
      </nav>
      <section key={hash}>
        {history ? (
          <HistoryList scope={scope} />
        ) : result.isError ? (
          <p role="alert">任务读取失败，请刷新任务重试。</p>
        ) : !data ? (
          <p role="status">正在读取各世界任务…</p>
        ) : (
          <>
            {data.issues.length > 0 && (
              <p role="alert">{data.issues.join(" ")}</p>
            )}
            {!data.tasks.length && !data.issues.length && (
              <p>暂无运行中、待处理或失败的任务</p>
            )}
            {(["running", "waiting", "failed"] as const).flatMap((status) =>
              data.tasks
                .filter((t) => t.status === status)
                .map((t) => (
                  <Row
                    key={t.href}
                    scope={scope}
                    kind={t.kind}
                    status={status}
                    title={t.title}
                    caption={taskCaption(t)}
                    to={t.href}
                  />
                )),
            )}
          </>
        )}
      </section>
    </dialog>
  );
}
