import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useBlocker, useLocation, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Settings as Gear, KeyRound, FolderOpen, X } from "lucide-react";
import { currentScope } from "@/api/navigation";
import {
  inspect,
  loadProviders,
  message,
  readStorage,
  saveProvider,
  switchRoot,
  type CheckedPath,
  type Provider,
} from "@/api/settings";
import s from "./Settings.module.css";

export function SettingsLink() {
  const { pathname, search } = useLocation();
  return (
    <Link
      to={{ pathname, search, hash: "#settings" }}
      state={{ settingsOrigin: true }}
      title="设置"
      aria-label="设置"
    >
      <Gear />
    </Link>
  );
}
const labels = {
  new: "未添加",
  configured: "已配置",
  missing: "缺少凭据",
  invalid: "配置异常",
};
const discard = "放弃未保存的设置修改？";
export function Settings({ scope }: { scope: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nav = useNavigate();
  const { pathname, search, state } = useLocation();
  const client = useQueryClient();
  const [source] = useState(scope);
  const [storage, setStorage] = useState(false);
  const [name, select] = useState("");
  const [path, setPath] = useState("");
  const [checked, setChecked] = useState<CheckedPath>();
  const [dirty, mark] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [notice, notify] = useState("");
  const pending = useRef<AbortController | null>(null);
  const leaving = useRef(false);
  const models = useQuery({
    queryKey: ["providers"],
    queryFn: ({ signal }) => loadProviders(signal),
    enabled: !storage,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const directory = useQuery({
    queryKey: ["storage", source],
    queryFn: ({ signal }) => readStorage(source, signal),
    enabled: storage && scope === source,
    refetchOnWindowFocus: false,
  });
  const current =
    models.data?.find((p) => p.provider === name) ?? models.data?.[0];
  const query = storage ? directory : models;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      pending.current?.abort();
      el.close();
    };
  }, []);
  useBlocker(
    () =>
      !leaving.current &&
      (!!pending.current || (dirty && !window.confirm(discard))),
  );
  useEffect(() => {
    if (!dirty && !busy) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, busy]);
  function close() {
    if (state?.settingsOrigin) void nav(-1);
    else void nav({ pathname, search }, { replace: true });
  }
  function reset() {
    if (busy || (dirty && !confirm(discard))) return false;
    mark(false);
    setChecked(undefined);
    setPath("");
    notify("");
    report("");
    return true;
  }
  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    report("");
    notify("");
    try {
      await operation(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) report(message(e));
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function changeModel(row: Provider, form: HTMLFormElement, remove: boolean) {
    if (
      remove &&
      !confirm("删除 " + row.provider + " 配置及其专属凭据？共用凭据将保留。")
    )
      return;
    const data = new FormData(form);
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const connection = {
      baseURL: field("baseURL"),
      model: field("model"),
      credentialRef: field("credentialRef"),
    };
    const apiKey = field("apiKey");
    if (
      !remove &&
      row.connection &&
      connection.baseURL !== row.connection.baseURL &&
      !apiKey &&
      !confirm("接口地址已更改。确认允许向新地址发送原有凭据？")
    )
      return;
    void run(async (signal) => {
      const updated = await saveProvider(
        row.provider,
        remove
          ? { action: "delete" }
          : {
              action: row.status === "new" ? "add" : "edit",
              connection,
              apiKey: apiKey || undefined,
            },
        signal,
      );
      signal.throwIfAborted();
      client.setQueryData<Provider[]>(["providers"], (rows) =>
        rows?.map((p) => (p.provider === row.provider ? updated : p)),
      );
      form.reset();
      mark(false);
      notify(remove ? "配置已删除。" : "配置已保存。");
    });
  }
  function changeDirectory() {
    if (!checked) {
      void run(async (signal) => {
        const result = await inspect(source, path.trim(), signal);
        signal.throwIfAborted();
        setChecked(result);
      });
      return;
    }
    if (checked.action === "current") return;
    if (
      !confirm(
        (checked.action === "open"
          ? "打开已有数据目录"
          : "复制并校验受管数据，保留原目录") +
          "？\n" +
          checked.path +
          "\n所有窗口将切换目录，请先保存其他窗口的编辑。",
      )
    )
      return;
    void run(async (signal) => {
      setChecked(undefined);
      await switchRoot(source, checked, signal);
      await client.cancelQueries({ queryKey: ["workspace"] });
      const next = await currentScope(signal);
      signal.throwIfAborted();
      if (next === source) throw new Error("scope");
      leaving.current = true;
      client.setQueryData(["workspace"], next);
      await nav("/", { replace: true });
    });
  }
  const connection = current?.connection;
  const stale = scope !== source;
  return (
    <dialog
      className={s.panel}
      aria-label="系统设置"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <Gear />
        <h2>系统设置</h2>
        <button aria-label="关闭设置" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      <div className={s.layout}>
        <nav>
          {["模型凭据", "数据存储"].map((label, i) => (
            <button
              key={label}
              disabled={busy}
              aria-pressed={storage === !!i}
              onClick={() => {
                if (storage !== !!i && reset()) setStorage(!!i);
              }}
            >
              {i ? <FolderOpen /> : <KeyRound />}
              {label}
            </button>
          ))}
        </nav>
        <section>
          {storage && stale ? (
            <p role="alert">数据目录已切换，请关闭设置并返回星图重新选择。</p>
          ) : query.isError ? (
            <p role="alert">
              {message(query.error)}{" "}
              <button onClick={() => void query.refetch()}>重试</button>
            </p>
          ) : query.isPending ? (
            <p role="status">正在读取设置…</p>
          ) : storage ? (
            <>
              <h3>数据目录</h3>
              {directory.data?.editable ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    changeDirectory();
                  }}
                >
                  <fieldset disabled={busy}>
                    <p>当前目录</p>
                    <output>{directory.data.root}</output>
                    <label>
                      目标目录
                      <input
                        required
                        maxLength={4096}
                        value={path}
                        placeholder="输入本机绝对路径"
                        onChange={(e) => {
                          setPath(e.target.value);
                          mark(!!e.target.value);
                          setChecked(undefined);
                          report("");
                        }}
                      />
                    </label>
                    {checked ? (
                      <p>
                        {checked.path}
                        <br />
                        {checked.action === "current"
                          ? "已经是当前目录。"
                          : checked.action === "open"
                            ? "发现已有数据。打开后将返回星图，不合并当前数据。"
                            : "目标为空。复制并校验受管数据后切换，原目录保留。"}
                      </p>
                    ) : (
                      <p>
                        检查后再确认打开已有目录或迁移到空目录。外部绑定不随目录迁移。
                      </p>
                    )}
                    <button
                      className={s.primary}
                      disabled={!path.trim() || checked?.action === "current"}
                    >
                      {!checked
                        ? "检查目录"
                        : checked.action === "open"
                          ? "打开已有目录"
                          : checked.action === "move"
                            ? "迁移并切换"
                            : "当前目录"}
                    </button>
                  </fieldset>
                </form>
              ) : (
                <p>启动参数已指定独立数据路径，本次运行不能切换目录。</p>
              )}
            </>
          ) : (
            current && (
              <>
                <h3>模型配置</h3>
                <p>配置保存在本机，供各世界使用。保存不会调用模型。</p>
                <label>
                  供应商
                  <select
                    disabled={busy}
                    value={current.provider}
                    onChange={(e) => {
                      if (reset()) select(e.target.value);
                    }}
                  >
                    {models.data?.map((p) => (
                      <option key={p.provider} value={p.provider}>
                        {p.provider} · {labels[p.status]}
                      </option>
                    ))}
                  </select>
                </label>
                <form
                  key={JSON.stringify(current)}
                  autoComplete="off"
                  onChange={() => {
                    mark(true);
                    notify("");
                    report("");
                  }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    changeModel(current, e.currentTarget, false);
                  }}
                >
                  <fieldset disabled={busy}>
                    <label>
                      接口地址
                      <input
                        name="baseURL"
                        type="url"
                        required
                        maxLength={2048}
                        defaultValue={connection?.baseURL}
                        placeholder="https://…"
                      />
                    </label>
                    <div className={s.pair}>
                      <label>
                        模型名称
                        <input
                          name="model"
                          required
                          maxLength={256}
                          defaultValue={connection?.model}
                        />
                      </label>
                      <label>
                        凭据引用
                        <input
                          name="credentialRef"
                          required
                          maxLength={128}
                          defaultValue={connection?.credentialRef}
                        />
                      </label>
                    </div>
                    <label>
                      API Key
                      <input
                        type="password"
                        name="apiKey"
                        autoComplete="new-password"
                        maxLength={4096}
                        required={current.status === "new"}
                        placeholder={
                          current.status === "new"
                            ? "请输入密钥"
                            : "留空保留原有凭据"
                        }
                      />
                    </label>
                    <div className={s.actions}>
                      {current.status !== "new" && (
                        <button
                          type="button"
                          className={s.danger}
                          onClick={(e) =>
                            changeModel(current, e.currentTarget.form!, true)
                          }
                        >
                          删除配置
                        </button>
                      )}
                      <button className={s.primary} disabled={!dirty}>
                        保存配置
                      </button>
                    </div>
                  </fieldset>
                </form>
              </>
            )
          )}
          {busy && <p role="status">正在处理，请稍候…</p>}
          {notice && <p role="status">{notice}</p>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </dialog>
  );
}
