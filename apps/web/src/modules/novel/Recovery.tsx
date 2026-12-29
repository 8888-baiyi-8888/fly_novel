import { useStore } from "zustand";
import type { LocalDraft } from "./draftSession";
import { useState, useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { displaced, copies, type Address, type Copy } from "./localDrafts";
import s from "./Writing.module.css";

export function Takeout({
  title,
  body,
}: {
  title: string;
  body: () => string;
}) {
  const [notice, setNotice] = useState("");
  return (
    <span className={s.takeout}>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(title + "\n\n" + body());
            setNotice("已复制标题和正文");
          } catch {
            setNotice("复制失败，请导出正文");
          }
        }}
      >
        复制全稿
      </button>
      <button
        onClick={() => {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(
            new Blob([body()], { type: "text/markdown;charset=utf-8" }),
          );
          a.download = (title || "未命名") + ".md";
          a.click();
          window.setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        }}
      >
        导出正文
      </button>
      {notice}
    </span>
  );
}
export function CopyList({ items }: { items: Copy[] }) {
  return (
    <>
      {items.map((c) => (
        <details key={c.copyId}>
          <summary>
            {c.title || "（空标题）"} · {new Date(c.savedAt).toLocaleString()} ·
            窗口 {c.windowId.slice(0, 6)} · 基础修订 {c.baseRevision} · 本地序号{" "}
            {c.sequence}
          </summary>
          <Takeout title={c.title} body={() => c.body} />
          <pre>{c.body}</pre>
        </details>
      ))}
    </>
  );
}
export function Recovery({ address }: { address: Address }) {
  const result = useQuery({
    queryKey: ["copies", address],
    networkMode: "always",
    queryFn: () => copies(address),
  });
  if (result.isError)
    return (
      <p>
        本地副本读取失败。
        <button onClick={() => void result.refetch()}>重试读取</button>
      </p>
    );
  return result.data?.length ? (
    <div className={s.recovery}>
      本机未同步副本 · 仅供取回
      <CopyList items={result.data} />
    </div>
  ) : null;
}
/** 外部切根或目标失效可直接卸载工作台，此时路由拦截器不会运行。 */
export function InterruptedDraft() {
  const draft = useStore(displaced);
  return draft ? <Rescue draft={draft} /> : null;
}
function Rescue({ draft }: { draft: LocalDraft }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { title, sequence, saved, saving } = useStore(draft.ui);
  useLayoutEffect(() => {
    if (sequence === saved) {
      displaced.setState(undefined, true);
      return;
    }
    const el = dialog.current!;
    el.showModal();
    const warn = (e: BeforeUnloadEvent) => {
      if (draft.dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      el.close();
      window.removeEventListener("beforeunload", warn);
    };
  }, [sequence, saved, draft]);
  return (
    <dialog
      ref={dialog}
      className={s.recovery}
      onCancel={(e) => e.preventDefault()}
    >
      <p>
        原工作区已离开。
        {saving ? "正在暂存…" : "原稿仍在内存中，请备份并重试暂存。"}
      </p>
      <Takeout title={title} body={() => draft.editor.text} />
      <button disabled={saving} onClick={() => void draft.flush()}>
        重试暂存
      </button>
    </dialog>
  );
}
