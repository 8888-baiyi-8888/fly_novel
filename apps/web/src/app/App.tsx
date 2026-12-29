import { InterruptedDraft, Recovery } from "@/modules/novel/Recovery";
import { Settings } from "@/modules/platform/Settings";
import { Tasks, TaskReturn } from "@/modules/platform/Tasks";
import { parseDirectory } from "@/api/chapters";
import { readIndex, parseProfile } from "@/api/spaces";
import { Workbench } from "@/shell/Workbench";
import { identify, workspace } from "@/shell/session";
import { overview } from "@/api/overview";
import { Atlas } from "@/modules/platform/Atlas";
import { useState, useEffect } from "react";
import {
  createBrowserRouter,
  RouterProvider,
  useLocation,
  useNavigationType,
  Navigate,
} from "react-router";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { currentScope, verify } from "@/api/navigation";
import { listWorlds } from "@/api/worlds";
import { href, parseRoute, homes, space, type Target } from "./routes";
import styles from "./App.module.css";

function Notice({
  message,
  back,
  recover = false,
}: {
  message: string;
  back?: string;
  recover?: boolean;
}) {
  const route = parseRoute(useLocation().search);
  return (
    <main className={styles.panel}>
      <p role="alert">{message}</p>
      {route?.scope &&
        route.target.page === "writing" &&
        route.target.item &&
        recover && (
          <Recovery
            address={{
              scope: route.scope,
              worldId: route.world,
              novelId: route.target.id!,
              id: route.target.item,
            }}
          />
        )}
      <TaskReturn />
      {back && (
        <>
          <a href={back}>返回所属空间</a>　
        </>
      )}
      <a href="/">返回星图</a>
    </main>
  );
}
let windowIdentity: Promise<string> | undefined;
function Destination({
  world,
  scope,
  target,
}: {
  world: string;
  scope: string;
  target: Target;
}) {
  const { state } = useLocation();
  const action = useNavigationType();
  // 章内导航共享作品目录，正文按章节身份单独查询。
  const bookTarget =
    target.page === "writing" ? { page: target.page, id: target.id } : target;
  const result = useQuery({
    networkMode: target.page === "writing" ? "always" : "online",
    queryKey: ["target", scope, world, bookTarget],
    // 资料草稿按打开版本保存，后台读取失败不能卸载正在编辑的弹窗。
    refetchOnWindowFocus: target.page !== "novel-overview",
    refetchOnReconnect: target.page !== "novel-overview",
    queryFn: async ({ signal }) => {
      const list = await listWorlds(scope, signal);
      const current = list.worlds.find((entry) => entry.id === world);
      if (!current) throw new Error("找不到此世界或数据暂时不可读。");
      const detail = await verify(scope, world, bookTarget, signal);
      const profile =
        target.page === "novel-overview" ? parseProfile(detail) : null;
      const windowId = await (windowIdentity ??= identify());
      const summary =
        target.page === "overview"
          ? await overview(scope, world, signal)
          : null;
      const area = space(target.page);
      const index =
        area === "world" ? null : await readIndex(scope, world, area, signal);
      if ((await currentScope(signal)) !== scope)
        throw new Error("数据目录已切换，请重新选择世界。");
      return {
        current,
        worlds: list.worlds,
        windowId,
        summary,
        index,
        directory:
          target.page === "novel" || target.page === "writing"
            ? parseDirectory(detail)
            : null,
        profile,
      };
    },
  });
  if (
    action === "PUSH" &&
    state?.resumeNovel &&
    target.page === "novels" &&
    result.data?.index?.kind === "novel" &&
    result.data.index.items
  ) {
    const session = workspace(scope, world, result.data.windowId, "novel");
    const active = session.store.getState().active;
    const selected =
      active && parseRoute(new URL(active, location.origin).search)?.target;
    if (
      active &&
      selected &&
      selected.id &&
      result.data.index.items.some(
        (row) => row.id === selected.id && row.status !== "unavailable",
      )
    )
      return <Navigate replace to={active} state={{ restoreWorld: true }} />;
  }
  if (
    state?.restoreWorld &&
    target.id &&
    space(target.page) === "novel" &&
    target.page !== "writing" &&
    result.isError
  )
    return <Navigate replace to={href(world, scope, { page: "novels" })} />;
  if (
    result.data?.index?.items &&
    target.id &&
    !result.data.index.items.some(
      (item) => item.id === target.id && item.status !== "unavailable",
    )
  ) {
    return (
      <Notice
        message="目标已不在当前世界中，请重新选择。"
        back={href(world, scope, { page: homes[space(target.page)] })}
      />
    );
  }
  if (result.isError && !(target.page === "writing" && result.data)) {
    const message =
      result.error.name === "Error"
        ? result.error.message
        : "暂时无法核对目标，请检查连接后重试。";
    return (
      <Notice
        recover
        message={message}
        back={
          target.id ||
          target.page === "delivery" ||
          target.page === "initialization"
            ? href(world, scope, { page: homes[space(target.page)] })
            : undefined
        }
      />
    );
  }
  if (!result.data)
    return (
      <p role="status" className={styles.panel}>
        {target.page === "novels" ? "正在读取作品…" : "正在核对世界与目标…"}
      </p>
    );
  return (
    <Workbench
      key={href(world, scope, bookTarget)}
      scope={scope}
      target={target}
      {...result.data}
      directory={
        result.isError && result.data.directory
          ? { ...result.data.directory, writable: false }
          : result.data.directory
      }
      retry={() => void result.refetch()}
    />
  );
}
function Entry() {
  const { hash, search, pathname, state } = useLocation();
  const scope = useQuery({
    queryKey: ["workspace"],
    networkMode: "always",
    queryFn: ({ signal }) => currentScope(signal),
    refetchInterval: 5000,
  });
  if (
    scope.isError &&
    !(
      scope.data &&
      (hash === "#settings" ||
        parseRoute(search)?.target.page === "writing" ||
        parseRoute(search)?.target.page === "novel-overview")
    )
  )
    return <Notice recover message="无法核实数据目录，请刷新后重试。" />;
  if (!scope.data) return <p role="status">正在读取工作区…</p>;
  const open =
    (hash === "#tasks" || hash === "#stopped") &&
    (!state?.taskOrigin || state.taskOrigin === scope.data) &&
    (pathname === "/" || parseRoute(search)?.scope === scope.data);
  return (
    <>
      <Surface scope={scope.data} />
      {hash === "#settings" && <Settings scope={scope.data} />}
      {open && <Tasks key={scope.data} scope={scope.data} />}
    </>
  );
}
function Surface({ scope }: { scope: string }) {
  const { pathname, search, hash } = useLocation();
  if (pathname === "/") return <Atlas key={scope} scope={scope} />;
  const route = parseRoute(search);
  if (!route)
    return <Notice message="工作台链接无效，请重新选择世界或对象。" />;
  if (!route.scope)
    return (
      <Navigate replace to={href(route.world, scope, route.target) + hash} />
    );
  if (route.scope !== scope)
    return <Notice message="数据目录已切换，请返回星图重新选择。" />;
  if (route.target.page === "settings")
    return <Navigate replace to={href(route.world, scope) + "#settings"} />;
  if (route.target.page === "tasks")
    return <Navigate replace to={href(route.world, scope) + "#tasks"} />;
  return (
    <Destination
      key={route.scope + route.world}
      scope={route.scope}
      world={route.world}
      target={
        route.target.page === "novel"
          ? { page: "novel", id: route.target.id }
          : route.target
      }
    />
  );
}
export function App() {
  const [router, setRouter] =
    useState<ReturnType<typeof createBrowserRouter>>();
  useEffect(() => {
    const instance = createBrowserRouter([{ path: "*", element: <Entry /> }]);
    setRouter(instance);
    return () => instance.dispose();
  }, []);
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {router && <RouterProvider router={router} />}
      <InterruptedDraft />
    </QueryClientProvider>
  );
}
