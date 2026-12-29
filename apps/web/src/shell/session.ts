import { createStore } from "zustand/vanilla";
import {
  parseRoute,
  href,
  space,
  homes,
  type Space,
  type Target,
} from "@/app/routes";
import { z } from "zod";

const identity = "fly.workbench.window";
function load(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* 存储不可用时仍保留当前页面内的导航。 */
  }
}
// 复制标签页也会复制 sessionStorage，以浏览器独占锁区分仍存活的窗口。
export async function identify(): Promise<string> {
  const candidate = z.uuid().safeParse(load(identity));
  const id = candidate.success ? candidate.data : crypto.randomUUID();
  if (!navigator.locks) return crypto.randomUUID();
  return claim(id);
}
function claim(id: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    navigator.locks
      .request("fly:" + id, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          resolve(claim(crypto.randomUUID()));
          return;
        }
        save(identity, id);
        resolve(id);
        await new Promise<void>((done) =>
          window.addEventListener("pagehide", () => done(), { once: true }),
        );
      })
      .catch(reject);
  });
}
const position = z.object({
  directory: z
    .object({
      search: z.string(),
      reverse: z.boolean(),
      selected: z.uuid().optional(),
      offset: z.number().nonnegative(),
    })
    .optional(),
  chapterLabel: z.string().optional(),
  recentChapter: z.uuid().optional(),
  collapsed: z.boolean().optional(),
  scroll: z.number().nonnegative(),
  focus: z.string().optional(),
});
const record = z.object({
  tabs: z.array(z.string()),
  active: z.string().optional(),
  positions: z.record(z.string(), position),
});

function lastKey(scope: string, world: string, windowId: string) {
  return JSON.stringify(["fly.last.v1", scope, windowId, world]);
}
export function lastWorldPage(scope: string, world: string, windowId: string) {
  const area = load(lastKey(scope, world, windowId));
  const session = workspace(
    scope,
    world,
    windowId,
    area === "story" || area === "novel" ? area : "world",
  );
  return session.store.getState().active ?? session.base;
}
export function workspace(
  scope: string,
  world: string,
  windowId: string,
  area: Space,
) {
  const key = JSON.stringify(["fly.tabs.v1", scope, windowId, world, area]);
  const url = (target: Target) => href(world, scope, target);
  const base = url({ page: homes[area] });
  function valid(path: string) {
    const route = parseRoute(path.slice(path.indexOf("?")));
    return (
      route &&
      route.world === world &&
      route.scope === scope &&
      space(route.target.page) === area &&
      url(route.target) === path
    );
  }
  function restore(): z.infer<typeof record> {
    try {
      const data = record.parse(JSON.parse(load(key) ?? "null"));
      const tabs = [...new Set([base, ...data.tabs.filter(valid)])];
      return {
        ...data,
        tabs,
        active: data.active && tabs.includes(data.active) ? data.active : base,
      };
    } catch {
      return { positions: {}, tabs: [base], active: base };
    }
  }
  const store = createStore(() => restore());
  store.subscribe((value) => save(key, JSON.stringify(value)));
  function open(
    path: string,
    available?: ReadonlySet<string>,
    replaceWriting?: string,
  ) {
    save(lastKey(scope, world, windowId), area);
    const tabs = store.getState().tabs.filter((tab) => {
      if (!available) return true;
      const id = new URL(tab, location.origin).searchParams.get("id");
      return !id || available.has(id);
    });
    if (
      replaceWriting &&
      replaceWriting === store.getState().active &&
      !tabs.includes(path)
    ) {
      const slot = tabs.indexOf(replaceWriting);
      if (
        slot >= 0 &&
        parseRoute(new URL(replaceWriting, location.origin).search)?.target
          .page === "writing"
      )
        tabs[slot] = path;
    }
    store.setState({
      active: path,
      tabs: tabs.includes(path) ? tabs : [...tabs, path],
    });
  }
  function close(path: string) {
    const state = store.getState();
    const tabs = state.tabs.filter((tab) => tab !== path);
    const active = state.active === path ? tabs.at(-1) : state.active;
    store.setState({ tabs, active });
    return active ?? base;
  }
  function remember(path: string, value: z.infer<typeof position>) {
    store.setState(({ positions }) => ({
      positions: { ...positions, [path]: { ...positions[path], ...value } },
    }));
  }
  return { store, open, close, remember, base };
}
