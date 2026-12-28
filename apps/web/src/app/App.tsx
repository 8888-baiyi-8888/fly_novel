import { Atlas } from "@/modules/platform/Atlas";
import { useState } from "react";
import { BrowserRouter, useLocation, Navigate } from "react-router";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { currentScope, verify } from "@/api/navigation";
import { listWorlds } from "@/api/worlds";
import { href, parseRoute, pages, type Target } from "./routes";
import styles from "./App.module.css";

function Notice({ message }: { message: string }) {
  return (
    <main className={styles.panel}>
      <p role="alert">{message}</p>
      <a href="/">返回星图</a>
    </main>
  );
}
function Destination({
  world,
  scope,
  target,
}: {
  world: string;
  scope: string;
  target: Target;
}) {
  const result = useQuery({
    queryKey: ["target", scope, world, target],
    queryFn: async ({ signal }) => {
      const list = await listWorlds(scope, signal);
      const current = list.worlds.find((entry) => entry.id === world);
      if (!current) throw new Error("找不到此世界或数据暂时不可读。");
      await verify(scope, world, target, signal);
      return { current, worlds: list.worlds };
    },
  });
  if (result.isError) return <Notice message={result.error.message} />;
  if (!result.data) return <p role="status">正在核对世界与目标…</p>;
  return (
    <main className={styles.panel}>
      <h1>{result.data.current.name}</h1>
      <p>{pages[target.page]}</p>
      <a href="/">返回星图</a>
    </main>
  );
}
function Entry() {
  const { pathname, search } = useLocation();
  const scope = useQuery({
    queryKey: ["workspace"],
    queryFn: ({ signal }) => currentScope(signal),
    refetchInterval: 5000,
  });
  if (scope.isError)
    return <Notice message="无法核实数据目录，请刷新后重试。" />;
  if (!scope.data) return <p role="status">正在读取工作区…</p>;
  if (pathname === "/") return <Atlas key={scope.data} scope={scope.data} />;
  const route = parseRoute(search);
  if (!route)
    return <Notice message="工作台链接无效，请重新选择世界或对象。" />;
  if (!route.scope)
    return (
      <Navigate replace to={href(route.world, scope.data, route.target)} />
    );
  if (route.scope !== scope.data)
    return <Notice message="数据目录已切换，请返回星图重新选择。" />;
  return (
    <Destination
      key={route.scope + route.world}
      scope={route.scope}
      world={route.world}
      target={route.target}
    />
  );
}
export function App() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0 } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Entry />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
