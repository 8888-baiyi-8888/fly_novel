import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useBlocker, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BookPlus, PencilLine, Globe, LoaderCircle, X } from "lucide-react";
import type { WorldSummary, SaveNovelProfileInput } from "@fly-novel/contracts";
import { createManualNovel, saveProfile, type Novel } from "@/api/spaces";
import { href } from "@/app/routes";
import s from "./NovelDialog.module.css";

const limit = 48;
function validation(title: string) {
  if (!title) return "请输入小说名称。";
  if (title.length > limit) return "小说名称不能超过 48 个字符。";
  if (/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(title))
    return "请使用有效的单行小说名称。";
  return "";
}

export function NovelDialog({
  initial,
  world,
  scope,
  books,
  close,
}: {
  initial?: SaveNovelProfileInput & { id: string };
  world: WorldSummary;
  scope: string;
  books: Novel[];
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.title ?? "");
  const [text, setText] = useState(initial?.synopsis ?? "");
  const synopsis = text.trim() ? text : "";
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const client = useQueryClient();
  const title = name.trim();
  const dirty =
    !!initial && (title !== initial.title || synopsis !== initial.synopsis);
  const discard = "作品资料尚未保存，确定放弃本次修改吗？";
  const heading = initial ? "编辑资料" : "新建小说";
  const dismiss = () => {
    if (!busy && (!dirty || window.confirm(discard))) close();
  };
  useBlocker(
    () =>
      !!initial && (!!request.current || (dirty && !window.confirm(discard))),
  );
  useEffect(() => {
    if (!dirty && !busy) return;
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, busy]);
  const problem = validation(title);
  const duplicate =
    !!title && books.some((book) => book.title === title && book.id !== id);
  const error = failure || (name && problem);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    field.current?.focus();
    return () => {
      request.current?.abort();
      el.close();
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem || (initial && !dirty) || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure("");
    try {
      if (initial) {
        await saveProfile(
          scope,
          world.id,
          id,
          { title, synopsis, version: initial.version },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        close();
        void client.invalidateQueries({
          queryKey: ["target", scope, world.id],
        });
        return;
      }
      const created = await createManualNovel(
        scope,
        world.id,
        { id, title },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      void client.invalidateQueries({
        queryKey: ["target", scope, world.id],
        refetchType: "none",
      });
      close();
      void nav(href(world.id, scope, { page: "novel", id: created }));
    } catch (reason) {
      if (controller.signal.aborted) return;
      request.current = null;
      setBusy(false);
      setFailure(
        reason instanceof Error && reason.constructor === Error
          ? reason.message
          : initial
            ? "未能确认保存结果，请保留输入并重试。"
            : "未能确认创建结果，请保留名称并重试。",
      );
    }
  }
  return (
    <dialog
      className={initial ? s.dialog + " " + s.edit : s.dialog}
      ref={dialog}
      aria-labelledby="create-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <form onSubmit={submit} aria-busy={busy}>
        <div className={s.top}>
          {initial ? <PencilLine /> : <BookPlus />}
          <h2 id="create-title">{heading}</h2>
          <button
            type="button"
            className={s.close}
            aria-label={"关闭" + heading}
            disabled={busy}
            onClick={dismiss}
          >
            <X />
          </button>
        </div>
        {!initial && (
          <p className={s.world}>
            <Globe />
            所属世界 <strong>{world.name}</strong>
          </p>
        )}
        <label htmlFor="novel-name">
          小说名称{" "}
          <span>
            {title.length} / {limit}
          </span>
        </label>
        <input
          id="novel-name"
          ref={field}
          value={name}
          required
          autoComplete="off"
          readOnly={busy}
          aria-invalid={!!(name && problem)}
          aria-describedby={
            initial ? "novel-feedback" : "novel-hint novel-feedback"
          }
          placeholder="输入小说名称"
          onChange={(event) => {
            setName(event.target.value);
            setFailure("");
          }}
        />
        {!initial && <p id="novel-hint">创建后可随时补充简介和创作素材</p>}
        <div id="novel-feedback">
          {error ? (
            <p role="alert">{error}</p>
          ) : duplicate ? (
            <p role="status">
              当前世界已有同名作品，仍可继续{initial ? "保存" : "创建"}。
            </p>
          ) : null}
        </div>
        {initial && (
          <>
            <label htmlFor="synopsis">
              小说简介 <span>选填 · Markdown</span>
            </label>
            <textarea
              id="synopsis"
              placeholder="写下故事的起点…"
              rows={7}
              value={text}
              readOnly={busy}
              onChange={(e) => {
                setText(e.target.value);
                setFailure("");
              }}
            />
          </>
        )}
        <div className={s.actions}>
          <button type="button" onClick={dismiss} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            className={s.primary}
            disabled={busy || !!problem || (!!initial && !dirty)}
          >
            {busy ? (
              <>
                <LoaderCircle />
                {initial ? "保存中…" : "创建中…"}
              </>
            ) : initial ? (
              "保存修改"
            ) : (
              "创建小说"
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
