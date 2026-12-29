import { useState, useRef, useLayoutEffect, type FormEvent } from "react";
import { FilePlus2, BookOpen, LoaderCircle, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { appendBlank, type Directory } from "@/api/chapters";
import { chapterTitleProblem, titleLimit } from "./chapters";
import s from "./NovelDialog.module.css";

export function ChapterDialog({
  scope,
  directory,
  name,
  next,
  close,
  created,
}: {
  scope: string;
  directory: Directory;
  name: string;
  next: number;
  close: () => void;
  created: (id: string, write: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const client = useQueryClient();
  const problem = chapterTitleProblem(text);
  const error = failure || (text && problem);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    input.current?.focus();
    return () => {
      request.current?.abort();
      el.close();
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem || request.current) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const write =
      submitter instanceof HTMLButtonElement && submitter.value === "write";
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure("");
    try {
      const receipt = await appendBlank(
        scope,
        directory.worldId,
        { id, novelId: directory.id, title: text.trim() },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      await client.invalidateQueries({
        queryKey: ["target", scope, directory.worldId],
      });
      if (!controller.signal.aborted) created(receipt.id, write);
    } catch (reason) {
      if (controller.signal.aborted) return;
      request.current = null;
      setBusy(false);
      setFailure(
        reason instanceof Error && reason.constructor === Error
          ? reason.message
          : "未能确认创建结果，请保持标题不变并重试。",
      );
    }
  }
  return (
    <dialog
      ref={dialog}
      className={s.dialog}
      aria-labelledby="chapter-heading"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={submit} aria-busy={busy}>
        <div className={s.top}>
          <FilePlus2 />
          <h2 id="chapter-heading">新建章节</h2>
          <button
            type="button"
            className={s.close}
            disabled={busy}
            onClick={close}
            aria-label="关闭新建章节"
          >
            <X />
          </button>
        </div>
        <p className={s.world}>
          <BookOpen />
          所属作品 <strong>{name}</strong>
        </p>
        <label htmlFor="chapter-title">
          章节标题
          <span>
            {text.trim().length} / {titleLimit}
          </span>
        </label>
        <input
          id="chapter-title"
          ref={input}
          autoComplete="off"
          required
          value={text}
          readOnly={busy}
          aria-invalid={!!(text && problem)}
          aria-describedby="chapter-tip chapter-error"
          placeholder="输入章节标题"
          onChange={(event) => {
            setText(event.target.value);
            setFailure("");
          }}
        />
        <p id="chapter-tip">预计为第 {next} 章，实际章序以创建结果为准。</p>
        <div id="chapter-error">{error && <p role="alert">{error}</p>}</div>
        <div className={s.actions}>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" disabled={busy || !!problem}>
            仅创建
          </button>
          <button
            value="write"
            type="submit"
            className={s.primary}
            disabled={busy || !!problem}
          >
            {busy ? (
              <>
                <LoaderCircle />
                创建中…
              </>
            ) : (
              "创建并写作"
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
