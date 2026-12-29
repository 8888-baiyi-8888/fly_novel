import { useState } from "react";
import { NovelDialog } from "./NovelDialog";
import { Link } from "react-router";
import {
  Plus,
  Library,
  CircleAlert,
  RefreshCw,
  LockKeyhole,
  BookOpen,
  Link2Off,
} from "lucide-react";
import type { WorldSummary } from "@fly-novel/contracts";
import { NovelOverview } from "./NovelOverview";
import type { Novel, Profile } from "@/api/spaces";
import { href, pages, type Target } from "@/app/routes";
import { Cover, EmptyArt } from "./Cover";
import s from "./NovelSpace.module.css";

function NewBook({ open }: { open: () => void }) {
  return (
    <button
      type="button"
      data-focus="new-book"
      onClick={open}
      className={s.new}
    >
      <Plus />
      新建小说
    </button>
  );
}
function Info({ book, label }: { book: Novel; label: string }) {
  const failed = book.status === "unavailable";
  return (
    <>
      <div className={s.cover}>
        {failed ? <CircleAlert /> : <Cover id={book.id} />}
        {!failed && !book.writable && (
          <span className={s.lock}>
            <LockKeyhole />
            只读
          </span>
        )}
      </div>
      <div className={s.info}>
        <strong title={label}>
          {book.title ?? label}
          {book.title && label !== book.title && (
            <small>{label.slice(book.title.length)}</small>
          )}
        </strong>
        {failed ? (
          <span className={s.warning}>暂时不可读取</span>
        ) : (
          <span>
            <BookOpen />
            {book.chapterCount} 章
            {book.source === "unavailable" ? (
              <em className={s.warning}>
                <Link2Off />
                关联失效
              </em>
            ) : book.source === "unlinked" ? (
              <em>未关联素材</em>
            ) : null}
          </span>
        )}
      </div>
    </>
  );
}

export function NovelSpace({
  profile,
  items,
  labels,
  target,
  world,
  scope,
  retry,
}: {
  profile: Profile | null;
  items: Novel[] | null;
  labels: ReadonlyMap<string, string>;
  target: Target;
  world: WorldSummary;
  scope: string;
  retry: () => void;
}) {
  const [creating, setCreating] = useState(false);
  if (profile && items)
    return (
      <NovelOverview
        profile={profile}
        books={items}
        world={world}
        scope={scope}
      />
    );
  const home = target.page === "novels";
  const selected = items?.find((book) => book.id === target.id);
  return (
    <section aria-labelledby="shelf-title" className={s.shelf}>
      <div className={s.heading}>
        <h1 id="shelf-title">{pages[target.page]}</h1>
        {home ? (
          <>
            {items && <span>{items.length} 部作品</span>}
            {items?.length ? <NewBook open={() => setCreating(true)} /> : null}
          </>
        ) : (
          <Link
            data-focus="home"
            to={href(world.id, scope, { page: "novels" })}
          >
            <Library />
            全部作品
          </Link>
        )}
      </div>
      {!items ? (
        <div role="alert" className={s.blank}>
          <CircleAlert />
          <h2>作品摘要暂时不可读</h2>
          <p>请检查当前工作区后重试。</p>
          <button data-focus="retry" onClick={retry}>
            <RefreshCw />
            重新读取
          </button>
        </div>
      ) : !items.length ? (
        <div className={s.blank}>
          <EmptyArt />
          <h2>暂无小说作品</h2>
          <p>
            在「{world.name}」写下第一本小说。
            <br />
            无需初始化世界或准备演绎素材，即可手动创作。
          </p>
          <NewBook open={() => setCreating(true)} />
        </div>
      ) : selected ? (
        <div className={s.selection}>
          <div className={s.card}>
            <Info book={selected} label={labels.get(selected.id)!} />
          </div>
          <div>
            <h2>{labels.get(selected.id)}</h2>
            {target.page === "novel" && selected.status === "existing" ? (
              <p>
                {selected.chapterCount === 0
                  ? "暂无章节"
                  : "共 " + selected.chapterCount + " 章，章节管理尚未开放。"}
              </p>
            ) : (
              <p>
                已定位作品{target.item ? " · " + target.item : ""}。
                {pages[target.page]}功能尚未开放。
              </p>
            )}
          </div>
        </div>
      ) : (
        <ul className={s.grid}>
          {items.map((book) => {
            const label = labels.get(book.id)!;
            const content = <Info book={book} label={label} />;
            return (
              <li key={book.id}>
                {book.status === "unavailable" ? (
                  <div className={s.card} aria-disabled="true">
                    {content}
                  </div>
                ) : (
                  <Link
                    data-focus={book.id}
                    className={s.card}
                    to={href(world.id, scope, { page: "novel", id: book.id })}
                  >
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {creating && (
        <NovelDialog
          world={world}
          scope={scope}
          books={items ?? []}
          close={() => setCreating(false)}
        />
      )}
    </section>
  );
}
