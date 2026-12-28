import { z } from "zod";

const text = z.string().min(1);
const connection = z.object({
  baseURL: text,
  model: text,
  credentialRef: text,
});
const provider = z.object({
  provider: text,
  status: z.enum(["new", "configured", "missing", "invalid"]),
  connection: connection.optional(),
});
const catalog = z.object({ providers: z.array(provider).min(1) });
export type Provider = z.infer<typeof provider>;
export type Connection = z.infer<typeof connection>;
type Edit =
  | { action: "delete" }
  | { action: "edit" | "add"; connection: Connection; apiKey?: string };
const storage = z.discriminatedUnion("editable", [
  z.object({ editable: z.literal(false) }),
  z.object({ editable: z.literal(true), root: text }),
]);
const target = z.object({
  path: text,
  action: z.enum(["move", "open", "current"]),
});
export type CheckedPath = z.infer<typeof target>;

class SettingsError extends Error {}
export function message(error: unknown) {
  return error instanceof SettingsError
    ? error.message
    : "无法核实操作结果，请检查连接并重新读取设置。";
}
async function request(
  path: string,
  signal: AbortSignal,
  scope?: string,
  body?: unknown,
): Promise<unknown> {
  const response = await fetch("/api/settings/" + path, {
    signal,
    headers: {
      ...(scope ? { "X-Fly-Workspace": scope } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  if (scope && response.headers.get("X-Fly-Workspace") !== scope)
    throw new SettingsError("数据目录已切换或正在切换，请返回星图重新检查。");
  const data: unknown = await response.json();
  if (!response.ok) {
    const reason = z.object({ error: text }).safeParse(data);
    throw new SettingsError(
      reason.success ? reason.data.error : "设置请求失败，请重试。",
    );
  }
  return data;
}
export async function loadProviders(signal: AbortSignal) {
  return catalog.parse(await request("model-credentials", signal)).providers;
}
export async function saveProvider(
  name: string,
  edit: Edit,
  signal: AbortSignal,
) {
  const result = provider.parse(
    await request("model-credentials", signal, undefined, {
      provider: name,
      ...edit,
    }),
  );
  if (result.provider !== name)
    throw new SettingsError("供应商不匹配，请重新读取。");
  return result;
}
export async function readStorage(scope: string, signal: AbortSignal) {
  return storage.parse(await request("storage", signal, scope));
}
export async function inspect(
  scope: string,
  path: string,
  signal: AbortSignal,
) {
  return target.parse(
    await request("storage", signal, scope, { action: "inspect", path }),
  );
}
export async function switchRoot(
  scope: string,
  checked: CheckedPath,
  signal: AbortSignal,
) {
  const result = storage.parse(
    await request("storage", signal, scope, checked),
  );
  if (!result.editable || result.root !== checked.path)
    throw new SettingsError("未能核实新目录，请重新读取。");
}
