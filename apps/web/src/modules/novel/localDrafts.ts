import { openDB, type DBSchema } from "idb";
import { z } from "zod";
import { createStore } from "zustand/vanilla";
import type { LocalDraft } from "./draftSession";

export interface Address {
  scope: string;
  worldId: string;
  novelId: string;
  id: string;
}
const schema = z.object({
  formatVersion: z.literal(1),
  scope: z.string().min(1),
  worldId: z.string(),
  novelId: z.string(),
  id: z.string(),
  windowId: z.uuid(),
  copyId: z.uuid(),
  baseRevision: z.int().nonnegative(),
  sequence: z.int().positive(),
  savedAt: z.int().positive(),
  unsynced: z.literal(true),
  title: z.string(),
  body: z.string(),
});
export type Copy = z.infer<typeof schema>;
const fields = ["scope", "worldId", "novelId", "id"];
const key = (a: Address): [string, string, string, string] => [
  a.scope,
  a.worldId,
  a.novelId,
  a.id,
];
export const addressKey = (a: Address) => JSON.stringify(key(a));
interface Library extends DBSchema {
  drafts: {
    key: [string, string, string, string, string, string];
    value: Copy;
    indexes: { chapter: ReturnType<typeof key>; world: [string, string] };
  };
}
async function database() {
  return openDB<Library>("fly.local-drafts", 1, {
    upgrade(db) {
      const store = db.createObjectStore("drafts", {
        keyPath: [...fields, "windowId", "copyId"],
      });
      store.createIndex("chapter", fields);
      store.createIndex("world", ["scope", "worldId"]);
    },
  });
}
export const marked = createStore<ReadonlySet<string>>(() => new Set());
export function mark(keys: string[]) {
  if (keys.some((k) => !marked.getState().has(k)))
    marked.setState(new Set([...marked.getState(), ...keys]), true);
}
// 恢复标签标记只读主键，不读取其它章节正文。
export async function restoreMarks(scope: string, world: string) {
  const db = await database();
  try {
    mark(
      (await db.getAllKeysFromIndex("drafts", "world", [scope, world])).map(
        (k) => JSON.stringify(k.slice(0, 4)),
      ),
    );
  } finally {
    db.close();
  }
}
export async function copies(address: Address) {
  const db = await database();
  try {
    const rows = await db.getAllFromIndex("drafts", "chapter", key(address));
    if (rows.length) mark([addressKey(address)]);
    return schema.array().parse(rows);
  } finally {
    db.close();
  }
}
export async function put(copy: Copy, previous: number) {
  const db = await database();
  try {
    const tx = db.transaction("drafts", "readwrite");
    try {
      const old = await tx.store.get([
        ...key(copy),
        copy.windowId,
        copy.copyId,
      ]);
      if (old !== undefined) {
        const prior = schema.parse(old);
        if (
          prior.sequence !== previous ||
          prior.baseRevision !== copy.baseRevision
        )
          throw Error("副本已变化");
      }
      await tx.store.put(copy);
      await tx.done;
    } catch (error) {
      // 请求失败可能同时触发事务中止。
      await tx.done.catch(() => undefined);
      throw error;
    }
  } finally {
    db.close();
  }
}
export const sessions = new Map<string, LocalDraft>();
export const displaced = createStore<LocalDraft | undefined>(() => undefined);
