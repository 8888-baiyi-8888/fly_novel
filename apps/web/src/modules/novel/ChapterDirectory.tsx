import {
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  type KeyboardEvent,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  Feather,
  Library,
  LockKeyhole,
  Plus,
  Search,
} from "lucide-react";
import type { Directory, Chapter } from "@/api/chapters";
import { href } from "@/app/routes";
import { chapterAt, visibleChapters } from "./chapters";
import { ChapterDialog } from "./ChapterDialog";
import s from "./ChapterDirectory.module.css";

export interface DirectoryPosition {
  search: string;
  reverse: boolean;
  selected?: string;
  offset: number;
}

export function ChapterDirectory({
  scope,
  directory,
  chapters,
  name,
  position,
  remember,
}: {
  scope: string;
  directory: Directory;
  chapters: Chapter[];
  name: string;
  position?: DirectoryPosition;
  remember: (value: DirectoryPosition) => void;
}) {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const requested = params.get("item");
  const initial = chapters.find(
    (c) => c.id === (requested ?? position?.selected),
  );
  const restore = !requested || requested === position?.selected;
  const [selected, setSelected] = useState(initial?.id);
  const [search, setSearch] = useState(restore ? (position?.search ?? "") : "");
  const [reverse, setReverse] = useState(position?.reverse ?? false);
  const [jump, setJump] = useState("");
  const [notice, setNotice] = useState(
    requested && !initial ? "未找到指定章节，请重新选择。" : "",
  );
  const [creating, setCreating] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(!restore && !!initial);
  const offset = useRef(restore ? (position?.offset ?? 0) : 0);
  const rows = useMemo(
    () => visibleChapters(chapters, search, reverse),
    [chapters, search, reverse],
  );
  const current = rows.findIndex((row) => row.id === selected);
  const count = chapters.length;
  const canCreate = directory.writable && !directory.pending;
  function persist() {
    remember({ search, reverse, selected, offset: offset.current });
  }
  function focusRow(id: string) {
    const el = list.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    document
      .getElementById("chapter-" + id)
      ?.scrollIntoView({ block: "nearest" });
  }
  useLayoutEffect(() => {
    const el = list.current;
    if (el) {
      if (pendingFocus.current && selected) {
        pendingFocus.current = false;
        focusRow(selected);
      } else el.scrollTop = offset.current;
      offset.current = el.scrollTop;
    }
    persist();
  }, [rows, selected]);
  function select(id: string, clear = false) {
    setNotice("");
    setJump("");
    if (clear) setSearch("");
    if (id === selected && (!clear || !search)) focusRow(id);
    else pendingFocus.current = true;
    setSelected(id);
    const query = new URLSearchParams(params);
    query.set("item", id);
    setParams(query, { replace: true, preventScrollReset: true });
  }
  function open(id: string) {
    remember({
      search,
      reverse,
      selected: id,
      offset: list.current?.scrollTop ?? offset.current,
    });
    nav(
      href(directory.worldId, scope, {
        page: "writing",
        id: directory.id,
        item: id,
      }),
    );
  }
  function locate(number: string) {
    const chapter = chapterAt(chapters, number);
    if (!chapter) {
      setNotice("请输入 1 至 " + count + " 的章号。");
      return;
    }
    select(chapter.id, true);
  }
  function filter(value: string) {
    offset.current = 0;
    setNotice("");
    setSearch(value);
  }
  function key(event: KeyboardEvent) {
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? rows.length - 1
          : event.key === "ArrowDown"
            ? Math.min(current + 1, rows.length - 1)
            : event.key === "ArrowUp"
              ? current < 0
                ? rows.length - 1
                : Math.max(0, current - 1)
              : event.key === "Enter"
                ? Math.max(0, current)
                : undefined;
    if (index === undefined || !rows[index]) return;
    event.preventDefault();
    if (event.key === "Enter") open(rows[index].id);
    else select(rows[index].id);
  }
  const create = (
    <button
      className={s.primary}
      data-focus="new-chapter"
      onClick={() => setCreating(true)}
    >
      <Plus />
      {count ? "新建章节" : "新建第一章"}
    </button>
  );
  return (
    <section className={s.page} aria-label="章节目录">
      <div className={s.heading}>
        <h1>章节目录</h1>
        <span>共 {count} 章</span>
        <Link
          aria-label="全部作品"
          title="全部作品"
          data-focus="home"
          to={href(directory.worldId, scope, { page: "novels" })}
        >
          <Library />
          <span>全部作品</span>
        </Link>
        {!directory.writable ? (
          <span className={s.lock}>
            <LockKeyhole />
            只读
          </span>
        ) : canCreate && count > 0 ? (
          create
        ) : null}
      </div>
      <h2 className={s.name}>
        <BookOpen />
        {name}
      </h2>
      {directory.pending && (
        <p role="alert" className={s.warning}>
          章节写入未结束或存在中断记录，请核查后刷新目录。
        </p>
      )}
      {count === 0 ? (
        <div className={s.blank}>
          <div className={s.orbit}>
            <Feather />
          </div>
          <h2>暂无章节</h2>
          {canCreate && (
            <>
              <p>从第一章开始，正文可以稍后再写。</p>
              {create}
            </>
          )}
        </div>
      ) : (
        <>
          <div className={s.tools}>
            <label className={s.search}>
              <Search />
              <input
                type="search"
                data-focus="search"
                placeholder="搜索章节标题"
                aria-label="搜索章节标题"
                value={search}
                onChange={(event) => filter(event.target.value)}
              />
            </label>
            <button
              className={s.order}
              onClick={() => {
                offset.current = 0;
                pendingFocus.current = current >= 0;
                setReverse(!reverse);
              }}
              aria-label={reverse ? "倒序，切换为正序" : "正序，切换为倒序"}
            >
              {reverse ? <ArrowUpNarrowWide /> : <ArrowDownNarrowWide />}
              {reverse ? "倒序" : "正序"}
            </button>
            <div className={s.locate}>
              <button onClick={() => locate("1")}>
                <ChevronsLeft />
                首章
              </button>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  locate(jump);
                }}
              >
                <input
                  inputMode="numeric"
                  aria-label="章号"
                  placeholder="章号"
                  value={jump}
                  onChange={(event) => {
                    setJump(event.target.value);
                    setNotice("");
                  }}
                />
                <button type="submit">定位</button>
              </form>
              <button onClick={() => locate(String(count))}>
                末章
                <ChevronsRight />
              </button>
            </div>
          </div>
          {notice && (
            <p className={s.warning} role="alert">
              {notice}
            </p>
          )}
          {search.trim() && (
            <div className={s.results} role="status">
              找到 {rows.length} 章
              <button onClick={() => filter("")}>清除搜索</button>
            </div>
          )}
          {rows.length === 0 ? (
            <p className={s.empty}>没有匹配的章节</p>
          ) : (
            <div
              ref={list}
              className={s.list}
              tabIndex={0}
              role="listbox"
              aria-label="章节列表"
              aria-activedescendant={
                current >= 0 ? "chapter-" + selected : undefined
              }
              onKeyDown={key}
              onScroll={(event) => {
                offset.current = event.currentTarget.scrollTop;
                persist();
              }}
            >
              {rows.map((row) => (
                <div
                  key={row.id}
                  id={"chapter-" + row.id}
                  role="option"
                  aria-selected={selected === row.id}
                  className={s.row}
                  onClick={() => select(row.id)}
                >
                  <span>第 {row.number} 章</span>
                  <strong
                    onClick={(event) => {
                      event.stopPropagation();
                      open(row.id);
                    }}
                    title={"打开 " + row.title}
                  >
                    {row.title}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {creating && (
        <ChapterDialog
          scope={scope}
          directory={directory}
          name={name}
          next={count + 1}
          close={() => setCreating(false)}
          created={(id, write) => {
            setCreating(false);
            if (write) open(id);
            else select(id, true);
          }}
        />
      )}
    </section>
  );
}
