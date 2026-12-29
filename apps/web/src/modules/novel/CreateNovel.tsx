import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BookPlus, Globe, LoaderCircle, X } from "lucide-react";
import type { WorldSummary } from "@fly-novel/contracts";
import { createManualNovel, type Novel } from "@/api/spaces";
import { href } from "@/app/routes";
import s from "./CreateNovel.module.css";

const limit = 48;
function validation(title: string) {
  if (!title) return "请输入小说名称。";
  if (title.length > limit) return "小说名称不能超过 48 个字符。";
  if (/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(title))
    return "请使用有效的单行小说名称。";
  return "";
}

export function CreateNovel({
  world,
  scope,
  books,
  close,
}: {
  world: WorldSummary;
  scope: string;
  books: Novel[];
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const client = useQueryClient();
  const title = name.trim();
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
    if (problem || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailure("");
    try {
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
          : "未能确认创建结果，请保留名称并重试。",
      );
    }
  }
  return (
    <dialog
      className={s.dialog}
      ref={dialog}
      aria-labelledby="create-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={submit} aria-busy={busy}>
        <div className={s.top}>
          <BookPlus />
          <h2 id="create-title">新建小说</h2>
          <button
            type="button"
            className={s.close}
            aria-label="关闭新建小说"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <p className={s.world}>
          <Globe />
          所属世界 <strong>{world.name}</strong>
        </p>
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
          aria-describedby="novel-hint novel-feedback"
          placeholder="输入小说名称"
          onChange={(event) => {
            setName(event.target.value);
            setFailure("");
          }}
        />
        <p id="novel-hint">创建后可随时补充简介和创作素材</p>
        <div id="novel-feedback">
          {error ? (
            <p role="alert">{error}</p>
          ) : duplicate ? (
            <p role="status">当前世界已有同名作品，仍可继续创建。</p>
          ) : null}
        </div>
        <div className={s.actions}>
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button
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
              "创建小说"
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
