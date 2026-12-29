import {
  lazy,
  Suspense,
  useLayoutEffect,
  useState,
  useRef,
  useMemo,
} from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  BookOpen,
  Feather,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Plus,
  ExternalLink,
  Library,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { href } from "@/app/routes";
import { readDraft, type Directory, type Chapter } from "@/api/chapters";
import { chapterAt, visibleChapters } from "./chapters";
import type { DirectoryPosition } from "./ChapterDirectory";
import { ChapterDialog } from "./ChapterDialog";
import s from "./Writing.module.css";

import { sessions } from "./localDrafts";

import { Recovery } from "./Recovery";
const WritingEditor = lazy(() => import("./WritingEditor"));
interface Props {
  windowId: string;
  chapterId?: string;
  scope: string;
  directory: Directory;
  name: string;
  row?: Chapter;
  position?: DirectoryPosition;
  collapsed?: boolean;
  remember: (value: {
    directory?: DirectoryPosition;
    collapsed?: boolean;
    recentChapter?: string;
  }) => void;
  retry: () => void;
}
export function Writing({
  windowId,
  chapterId,
  scope,
  directory,
  name,
  row,
  position,
  collapsed,
  remember,
  retry,
}: Props) {
  const { id, worldId, chapters, writable, pending } = directory;
  const nav = useNavigate();
  const [hidden, setHidden] = useState(
    () => collapsed ?? window.innerWidth <= 740,
  );
  useLayoutEffect(() => {
    const narrow = window.matchMedia("(max-width: 740px)");
    const collapse = () => {
      if (narrow.matches) setHidden(true);
    };
    narrow.addEventListener("change", collapse);
    return () => narrow.removeEventListener("change", collapse);
  }, []);
  const [search, setSearch] = useState(position?.search ?? "");
  const [reverse, setReverse] = useState(position?.reverse ?? false);
  const [jump, setJump] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [located, setLocated] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const offset = useRef(position?.offset ?? 0);
  const rows = useMemo(
    () => visibleChapters(chapters ?? [], search, reverse),
    [chapters, search, reverse],
  );
  const url = (item: string) =>
    href(worldId, scope, { page: "writing", id, item });
  const full = href(worldId, scope, { page: "novel", id });
  const draft = useQuery({
    queryKey: ["draft", scope, worldId, id, row?.id],
    enabled: !!row,
    networkMode: "always",
    queryFn: ({ signal }) => readDraft(scope, directory, row!, signal),
  });
  const data = draft.data;
  useLayoutEffect(() => {
    if (data) remember({ recentChapter: data.id });
  }, [data]);
  useLayoutEffect(() => {
    setLocated(undefined);
    setNotice("");
    setJump("");
  }, [row?.id]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    el.scrollTop = offset.current;
    el.querySelector<HTMLElement>('[data-located="true"]')?.scrollIntoView({
      block: "nearest",
    });
  }, [hidden, row?.id, reverse, located, chapters]);
  function save() {
    remember({
      directory: { search, reverse, offset: offset.current },
      collapsed: hidden,
    });
  }
  useLayoutEffect(save, [search, reverse, hidden]);
  function open(item: string, newTab = false) {
    if (window.innerWidth <= 740) setHidden(true);
    setLocated(undefined);
    if (item !== row?.id)
      nav(url(item), {
        state: !newTab && row ? { replaceWriting: url(row.id) } : undefined,
      });
  }
  function locate(item: string) {
    setSearch("");
    setJump("");
    setNotice("");
    setLocated(item);
    document
      .getElementById("side-" + item)
      ?.scrollIntoView({ block: "nearest" });
  }
  const toggle = (
    <button
      aria-expanded={!hidden}
      aria-label={hidden ? "展开目录" : "收起目录"}
      title={hidden ? "展开目录" : "收起目录"}
      onClick={() => setHidden(!hidden)}
    >
      {hidden ? <PanelLeftOpen /> : <PanelLeftClose />}
      <span>目录</span>
    </button>
  );
  const address = chapterId
    ? { scope, worldId, novelId: id, id: chapterId }
    : undefined;
  return (
    <section className={s.layout} aria-label="写作工作台">
      {!hidden && (
        <section className={s.side} aria-label="轻量章节目录">
          <Link to={href(worldId, scope, { page: "novel-overview", id })}>
            <ArrowLeft />
            作品总览
          </Link>
          <h2 title={name}>{name}</h2>
          <div className={s.head}>
            <strong>章节目录</strong>
            <span>{chapters?.length ?? 0} 章</span>
            <button
              aria-label={reverse ? "倒序，切换为正序" : "正序，切换为倒序"}
              onClick={() => setReverse(!reverse)}
            >
              {reverse ? <ArrowUpNarrowWide /> : <ArrowDownNarrowWide />}
              {reverse ? "倒序" : "正序"}
            </button>
          </div>
          <label className={s.field}>
            <Search />
            <input
              type="search"
              placeholder="搜索章节标题"
              aria-label="搜索章节标题"
              value={search}
              onChange={(event) => {
                offset.current = 0;
                if (list.current) list.current.scrollTop = 0;
                setSearch(event.target.value);
                setLocated(undefined);
              }}
            />
          </label>
          <form
            className={s.field}
            onSubmit={(event) => {
              event.preventDefault();
              const hit = chapterAt(chapters ?? [], jump);
              if (hit) locate(hit.id);
              else setNotice("请输入有效章号。");
            }}
          >
            <input
              inputMode="numeric"
              placeholder="输入章号"
              aria-label="章号"
              value={jump}
              onChange={(event) => {
                setJump(event.target.value);
                setNotice("");
              }}
            />
            <button>定位</button>
          </form>
          {notice && <small role="alert">{notice}</small>}
          {pending && (
            <small role="alert">
              章节写入中或有待核查记录，暂不可建章。
              <button onClick={retry}>刷新</button>
            </small>
          )}
          {search.trim() && (
            <small role="status">
              找到 {rows.length} 章{" "}
              <button onClick={() => setSearch("")}>清除搜索</button>
            </small>
          )}
          <div
            ref={list}
            className={s.list}
            onScroll={(event) => {
              offset.current = event.currentTarget.scrollTop;
              save();
            }}
          >
            {rows.map((c) => (
              <div
                key={c.id}
                id={"side-" + c.id}
                data-located={(located ?? row?.id) === c.id}
                className={s.row}
                data-current={c.id === row?.id}
              >
                <button
                  aria-current={c.id === row?.id ? "page" : undefined}
                  onClick={() => open(c.id)}
                  title={c.title}
                >
                  <span>第 {c.number} 章</span>
                  <strong>{c.title}</strong>
                </button>
                <button
                  aria-label={"在新标签打开第 " + c.number + " 章"}
                  title="在新标签打开"
                  onClick={() => open(c.id, true)}
                >
                  <ExternalLink />
                </button>
              </div>
            ))}
            {!rows.length && (
              <p>{chapters?.length ? "没有匹配的章节" : "暂无章节"}</p>
            )}
          </div>
          {writable && !pending && (
            <button className={s.create} onClick={() => setCreating(true)}>
              <Plus />
              新建章节
            </button>
          )}
          <Link className={s.full} to={full}>
            <Library />
            完整章节目录
          </Link>
        </section>
      )}
      <div className={s.center}>
        {data &&
        row &&
        ((writable && data.writable && !pending) ||
          sessions.has(url(data.id))) ? (
          <Suspense fallback={<p className={s.message}>正在加载编辑器…</p>}>
            <WritingEditor
              key={data.id}
              data={data}
              path={url(data.id)}
              disabled={
                draft.isError || !writable || !data.writable || !!pending
              }
              scope={scope}
              windowId={windowId}
              toggle={toggle}
            />
          </Suspense>
        ) : (
          <>
            <div className={s.bar}>
              {toggle}
              <span className={s.mode}>
                <LockKeyhole />
                只读作品
              </span>
            </div>
            {!row || draft.isError ? (
              <div className={s.message} role="alert">
                <p>
                  {!row
                    ? "未找到指定章节，请重新选择。"
                    : draft.error?.constructor === Error
                      ? draft.error.message
                      : "稿件读取失败，请检查连接后重试。"}
                </p>
                <button
                  onClick={() => {
                    retry();
                    if (row) void draft.refetch();
                  }}
                >
                  <RefreshCw />
                  重新读取
                </button>
                <Link to={full}>返回章节目录</Link>
                {address && <Recovery address={address} />}
              </div>
            ) : !data ? (
              <p className={s.message} role="status">
                正在读取稿件…
              </p>
            ) : (
              <>
                <div
                  key={data.id}
                  className={s.paper}
                  tabIndex={0}
                  aria-label="正文阅读区"
                >
                  <article>
                    <div className={s.number}>
                      <Feather />第 {data.number} 章
                    </div>
                    <h1>{data.title}</h1>
                    {!data.body.trim() && (
                      <div className={s.blank}>
                        <BookOpen />
                        <p>本章暂无正文</p>
                      </div>
                    )}
                    <pre>{data.body}</pre>
                    {address && <Recovery address={address} />}
                  </article>
                </div>
                <div className={s.status}>
                  <span>{data.body.trim() ? "Markdown 原文" : "空白草稿"}</span>
                  <span>草稿修订 {data.revision}</span>
                </div>
              </>
            )}
          </>
        )}
      </div>
      {creating && (
        <ChapterDialog
          scope={scope}
          directory={directory}
          name={name}
          next={(chapters?.length ?? 0) + 1}
          close={() => setCreating(false)}
          created={(item, write) => {
            setCreating(false);
            if (write) {
              setSearch("");
              open(item);
            } else locate(item);
          }}
        />
      )}
    </section>
  );
}
