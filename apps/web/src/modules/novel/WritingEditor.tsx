import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
} from "react";
import { useBlocker, useLocation } from "react-router";
import { useStore } from "zustand";
import { z } from "zod";
import {
  Undo2,
  Redo2,
  Search,
  Maximize,
  Minimize,
  Feather,
  Type,
  CodeXml,
  Eye,
} from "lucide-react";
import type { ChapterDraftView } from "@fly-novel/contracts";
import { chapterTitleProblem } from "./chapters";
import { LocalDraft } from "./draftSession";
import { copies, type Copy, displaced, sessions } from "./localDrafts";
import { CopyList, Takeout } from "./Recovery";
import s from "./Writing.module.css";

const defaults = { size: 18, leading: 1.9, width: 812 };
const limits = {
  size: ["字号", 14, 30, 1],
  leading: ["行高", 1.4, 2.6, 0.1],
  width: ["宽度", 520, 1120, 4],
} as const;
const preferences = "fly.typography.v1";
function load() {
  try {
    return z
      .object({
        size: z.number().min(14).max(30),
        leading: z.number().min(1.4).max(2.6),
        width: z.number().min(520).max(1120),
      })
      .parse(JSON.parse(localStorage.getItem(preferences) ?? "null"));
  } catch {
    return defaults;
  }
}
type Props = {
  path: string;
  scope: string;
  windowId: string;
  data: ChapterDraftView;
  toggle: ReactNode;
  disabled: boolean;
};
export default function WritingEditor(props: Props) {
  const { path, scope, windowId, data, toggle } = props;
  const [current, set] = useState<{ draft?: LocalDraft; items: Copy[] }>();
  useLayoutEffect(() => {
    let active = true;
    function open(items: Copy[], failed = false) {
      if (!active) return;
      let draft = sessions.get(path);
      if (
        draft &&
        !draft.ui.getState().sequence &&
        (draft.baseRevision !== data.revision || items.length)
      )
        draft = undefined;
      if (
        !draft &&
        (items.length === 0 ||
          (items.length === 1 && items[0].baseRevision === data.revision))
      ) {
        draft = new LocalDraft(scope, data, windowId, items[0], failed);
        sessions.set(path, draft);
      }
      set({ draft, items });
    }
    void copies({ scope, ...data }).then(
      (items) => open(items),
      () => open([], true),
    );
    return () => {
      active = false;
    };
  }, [path, data.revision, windowId, scope]);
  if (!current) return <p className={s.message}>正在核对本地稿件…</p>;
  const { draft, items } = current;
  if (!draft)
    return (
      <>
        <div className={s.bar}>{toggle}只读取回</div>
        <div className={s.recovery}>
          <p role="alert">
            {items.length > 1 ? "存在多个未同步副本。" : ""}
            {items.some((i) => i.baseRevision !== data.revision)
              ? "服务端稿件已发生变化。"
              : ""}
            已保留双方，请分别取回。
          </p>
          <CopyList items={items} />
          <h2>
            服务端 · {data.title} · 草稿修订 {data.revision}
          </h2>
          <Takeout title={data.title} body={() => data.body} />
          <pre>{data.body}</pre>
        </div>
      </>
    );
  return <Editor {...props} draft={draft} items={items} />;
}

function Guard({ draft }: { draft: LocalDraft }) {
  const blocker = useBlocker(() => draft.dirty);
  useLayoutEffect(() => {
    if (blocker.state !== "blocked") return;
    let active = true;
    void draft.flush().then((ok) => {
      if (active) {
        if (ok && !draft.dirty) blocker.proceed();
        else blocker.reset();
      }
    });
    return () => {
      active = false;
    };
  }, [blocker, draft]);
  return null;
}

function Editor({
  scope,
  data,
  draft,
  items,
  toggle,
  disabled,
}: Props & { draft: LocalDraft; items: Copy[] }) {
  const { editor, ui } = draft;
  const { title, sequence, saved, saving, error, restored, live } =
    useStore(ui);
  const [format, setFormat] = useState(load);
  const [panel, show] = useState(false);
  const [focus, expand] = useState(false);
  const [feedback, say] = useState("");
  const [list, inspect] = useState<Copy[]>();
  const host = useRef<HTMLDivElement>(null);
  const hash = useLocation().hash;
  const changed = data.revision !== draft.baseRevision;
  const locked = disabled || changed;
  useLayoutEffect(() => editor.mount(host.current!), [editor]);
  useLayoutEffect(() => editor.lock(locked), [editor, locked]);
  useLayoutEffect(() => {
    const save = () => void draft.flush();
    const hide = () => {
      if (document.hidden) save();
    };
    function before(e: BeforeUnloadEvent) {
      if (draft.dirty) {
        save();
        e.preventDefault();
        e.returnValue = true;
      }
    }
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229 ||
        document.querySelector('[role="dialog"],dialog[open]')
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void draft
          .flush()
          .then((ok) =>
            say(
              ok && !draft.dirty
                ? ui.getState().sequence
                  ? "已在本机暂存"
                  : "没有需要暂存的修改"
                : "请检查暂存状态",
            ),
          );
      }
      if (e.key === "Escape") {
        if (editor.escape()) return;
        if (list) inspect(undefined);
        else if (panel) show(false);
        else expand(false);
      }
    }
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", before);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [draft, panel, list]);
  useLayoutEffect(() => {
    if (displaced.getState() === draft) displaced.setState(undefined, true);
    return () => {
      if (draft.dirty) {
        displaced.setState(draft, true);
        void draft.flush();
      }
    };
  }, [draft]);
  useLayoutEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => say(""), 2200);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  function apply(next: typeof defaults) {
    setFormat(next);
    try {
      localStorage.setItem(preferences, JSON.stringify(next));
    } catch {
      say("本次排版设置仅在当前页有效");
    }
  }
  useLayoutEffect(() => say(""), [sequence]);
  const issue = chapterTitleProblem(title);
  const status = saving
    ? "正在暂存"
    : error
      ? "本地暂存失败"
      : !sequence
        ? "无本地修改"
        : sequence !== saved
          ? "等待暂存 · 尚未同步"
          : "本地已暂存，尚未同步";
  return (
    <div className={s.editor} data-focus-mode={focus}>
      {hash !== "#settings" && <Guard draft={draft} />}
      <div className={s.bar}>
        {!focus && toggle}
        <button
          title="撤销"
          aria-label="撤销"
          disabled={locked}
          onClick={() => editor.command("undo")}
        >
          <Undo2 />
        </button>
        <button
          title="重做"
          aria-label="重做"
          disabled={locked}
          onClick={() => editor.command("redo")}
        >
          <Redo2 />
        </button>
        <button
          title="查找与替换"
          aria-label="查找与替换"
          onClick={() => editor.command("search")}
        >
          <Search />
        </button>
        <button
          title={live ? "切换到原文模式" : "切换到即时渲染"}
          disabled={editor.failed}
          onClick={() => {
            editor.switchMode(!live);
            ui.setState({ live: editor.live });
          }}
        >
          {live ? <Eye /> : <CodeXml />}
          {live ? "即时渲染" : "原文模式"}
        </button>
        <button
          title="排版设置"
          aria-label="排版设置"
          aria-expanded={panel}
          onClick={() => show(!panel)}
        >
          <Type />
          <span>排版</span>
        </button>
        <button
          title={focus ? "退出专注模式" : "专注模式"}
          aria-label={focus ? "退出专注模式" : "专注模式"}
          onClick={() => expand(!focus)}
        >
          {focus ? <Minimize /> : <Maximize />}
          <span>{focus ? "退出专注" : "专注"}</span>
        </button>
      </div>
      {panel && (
        <div className={s.preferences}>
          {(Object.keys(limits) as (keyof typeof limits)[]).map((k) => {
            const [name, min, max, step] = limits[k];
            return (
              <label key={k}>
                {name}
                <input
                  aria-label={name}
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={format[k]}
                  onChange={(e) =>
                    apply({ ...format, [k]: e.target.valueAsNumber })
                  }
                />
                {format[k]}
              </label>
            );
          })}
          <button onClick={() => apply(defaults)}>恢复默认</button>
          <button onClick={() => show(false)}>完成</button>
        </div>
      )}
      {(error || locked || editor.failed || items.length > 1) && (
        <div role="alert" className={s.warning}>
          {editor.failed && "即时渲染异常，已切回原文模式。"}
          {changed
            ? "服务端稿件已发生变化，当前本地稿件已锁定。"
            : disabled
              ? "当前只读，保留本地稿件。"
              : ""}
          {items.length > 1 && "存在多个未同步副本。"}
          {error && (
            <>
              {error}
              {draft.dirty ? "修改仍在内存中，请勿离开。" : ""}
              {draft.dirty ? (
                <button onClick={() => void draft.flush()}>重试暂存</button>
              ) : (
                <button onClick={() => location.reload()}>重新读取</button>
              )}
            </>
          )}
          <Takeout title={title} body={() => editor.text} />
        </div>
      )}
      {list && (
        <div className={s.recovery}>
          <button onClick={() => inspect(undefined)}>关闭取回</button>
          <p>
            当前稿件 <Takeout title={title} body={() => editor.text} />
          </p>
          <CopyList items={list} />
          <details>
            <summary>
              服务端 · {data.title} · 草稿修订 {data.revision}
            </summary>
            <Takeout title={data.title} body={() => data.body} />
            <pre>{data.body}</pre>
          </details>
        </div>
      )}
      <article
        className={s.sheet}
        style={
          {
            "--size": format.size + "px",
            "--leading": format.leading,
            "--width": format.width + "px",
          } as CSSProperties
        }
      >
        <div className={s.number}>
          <Feather />第 {data.number} 章
          {title !== data.title && (
            <small title={data.title}>登记标题 · {data.title}</small>
          )}
        </div>
        <textarea
          rows={1}
          readOnly={locked}
          aria-label="章节标题"
          placeholder="输入章节标题"
          value={title}
          aria-invalid={!!issue}
          onChange={(e) => draft.edit(e.target.value)}
        />
        {issue && <small role="alert">{issue}本地仍保留输入。</small>}
        <div ref={host} className={s.host} />
      </article>
      <div className={s.status}>
        <span title="正文非空白字符，含 Markdown 标记">
          {editor.characters} 字
        </span>
        <span role="status">
          {feedback ? feedback + " · " : ""}
          {restored ? "已恢复本地副本 · " : ""}
          {status}
        </span>
        <button
          onClick={async () => {
            try {
              inspect(await copies({ scope, ...data }));
            } catch {
              inspect([]);
              say("无法读取本地副本");
            }
          }}
        >
          取回稿件
        </button>
      </div>
    </div>
  );
}
