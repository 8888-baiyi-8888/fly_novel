import { useEffect, useRef, useState } from "react";
import { ArrowRight, Dices, Upload, Undo2, X, Sparkles } from "lucide-react";
import type { PlanetAppearance, PlanetStyle } from "@fly-novel/contracts";
import { Preview } from "@/capabilities/universe";
import { createWorld, recommend, styleSchema } from "@/api/worlds";
import { readTexture } from "./texture";
import s from "./Create.module.css";
import ui from "./Atlas.module.css";

const colors = [
  "#54baff",
  "#e99452",
  "#af86ff",
  "#46d5b5",
  "#f7788a",
  "#acd9f4",
];
const types = [
  "蔚蓝海洋",
  "赤沙荒原",
  "星云气态",
  "翡翠森林",
  "熔岩裂谷",
  "极地冰原",
];
function fresh(): PlanetAppearance {
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] % 100000000;
  return {
    seed,
    color: colors[seed % colors.length],
    land: 25 + (seed % 52),
    cloud: 17 + (Math.floor(seed / 100) % 43),
    size: 90 + (Math.floor(seed / 1000) % 22),
    angle: (seed % 2 ? 1 : -1) * (14 + (seed % 26)),
    ring: seed % 3 === 0,
    longitude: 0,
  };
}
const choices = ["随机生成", "AI 推荐", "手动配置", "自定义贴图"];
const ranges = [
  ["land", "陆地占比", 0, 100],
  ["cloud", "云层密度", 0, 100],
  ["size", "星球大小", 70, 135],
  ["angle", "星环倾角", -70, 70],
  ["longitude", "贴图经度", -180, 180],
] as const;
function explain(e: unknown) {
  return e instanceof Error &&
    !(
      e instanceof TypeError ||
      e instanceof SyntaxError ||
      e instanceof DOMException
    )
    ? e.message
    : "请求失败，请检查连接后重试。";
}
export function Create({
  scope,
  created,
  close,
}: {
  scope: string;
  created: (id: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const saving = useRef<AbortController | null>(null);
  const [name, setName] = useState("");
  const [idea, setIdea] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const [tab, setTab] = useState(0);
  const [look, setLook] = useState(fresh);
  const [history, setHistory] = useState<PlanetAppearance[]>([]);
  const [notice, tell] = useState("");
  const [external, paste] = useState("");
  const [pending, setPending] = useState<"image" | "model" | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      el.close();
      saving.current?.abort();
      request.current?.abort();
    };
  }, []);
  function cancel() {
    request.current?.abort();
    request.current = null;
    setPending(null);
    tell("");
  }
  function change(patch: Partial<PlanetAppearance>) {
    cancel();
    setHistory((h) => [...h.slice(-15), look]);
    setLook({ ...look, ...patch });
  }
  function apply(style: PlanetStyle) {
    change({ ...style, texture: undefined, longitude: 0 });
    tell("已应用推荐，可继续调整或撤销。");
  }
  async function run(kind: "image" | "model", file?: File) {
    cancel();
    const controller = new AbortController();
    request.current = controller;
    setPending(kind);
    try {
      if (file) {
        const texture = await readTexture(file);
        if (!controller.signal.aborted)
          change({ texture, cloud: 0, longitude: 0 });
      } else {
        const style = await recommend(
          scope,
          name.trim(),
          idea.trim(),
          controller.signal,
        );
        if (!controller.signal.aborted) apply(style);
      }
    } catch (e) {
      if (!controller.signal.aborted)
        tell(
          file && e instanceof DOMException
            ? "无法解码图片，请更换文件。"
            : explain(e),
        );
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }
  async function submit() {
    if (saving.current || pending === "image") return;
    if (!name.trim()) {
      tell("请输入世界名称。");
      return;
    }
    cancel();
    const controller = new AbortController();
    saving.current = controller;
    setBusy(true);
    try {
      const result = await createWorld(
        scope,
        { id, name: name.trim(), idea: idea.trim(), appearance: look },
        controller.signal,
      );
      if (!controller.signal.aborted) created(result);
    } catch (e) {
      if (!controller.signal.aborted) tell(explain(e));
    } finally {
      saving.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function copy() {
    const prompt =
      "请根据世界名称和构想推荐星球外观。仅返回 JSON，示例 " +
      JSON.stringify({
        color: look.color,
        land: 50,
        cloud: 40,
        size: 100,
        ring: true,
        angle: 20,
      }) +
      "。land、cloud 为 0–100，size 为 70–135，angle 为 -70–70，数值取整数。" +
      JSON.stringify({ name, idea });
    try {
      await navigator.clipboard.writeText(prompt);
      tell("已复制推荐需求。");
    } catch {
      tell("无法复制，请检查剪贴板权限。");
    }
  }
  return (
    <dialog
      className={s.studio}
      aria-label="创建世界"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className={s.shell}>
        <section className={s.stage}>
          <small>PLANET STUDIO</small>
          <Preview look={look} />
          <div>
            <strong>{name.trim() || "未命名世界"}</strong>
            <output>SEED　/　{String(look.seed).padStart(8, "0")}</output>
          </div>
        </section>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy}>
            <div className={s.row}>
              <h2>创建世界</h2>
              <button type="button" aria-label="关闭" onClick={close}>
                <X />
              </button>
            </div>
            <label>
              世界名称
              <input
                autoFocus
                placeholder="为这颗星球命名"
                maxLength={120}
                value={name}
                onChange={(e) => {
                  cancel();
                  setName(e.target.value);
                }}
              />
            </label>
            <label>
              创作构想 <span>（选填）</span>
              <textarea
                placeholder="例如，双月照耀下的冰封海洋…"
                maxLength={12000}
                rows={2}
                value={idea}
                onChange={(e) => {
                  cancel();
                  setIdea(e.target.value);
                }}
              />
            </label>
            <div className={s.row}>
              <b>星球外观</b>
              <button
                type="button"
                disabled={!history.length}
                onClick={() => {
                  cancel();
                  setLook(history[history.length - 1]);
                  setHistory(history.slice(0, -1));
                }}
              >
                <Undo2 />
                撤销上次调整
              </button>
            </div>
            <div className={s.tabs}>
              {choices.map((choice, i) => (
                <button
                  type="button"
                  key={choice}
                  aria-pressed={tab === i}
                  onClick={() => {
                    cancel();
                    setTab(i);
                  }}
                >
                  {choice}
                </button>
              ))}
            </div>
            <section className={s.options}>
              {tab === 0 && (
                <>
                  <div className={s.row}>
                    <b>
                      {look.texture
                        ? "自定义贴图"
                        : (types[colors.indexOf(look.color)] ?? "自定义星球")}
                    </b>
                    <button
                      type="button"
                      onClick={() => change({ ...fresh(), texture: undefined })}
                    >
                      <Dices />
                      换一颗
                    </button>
                  </div>
                  <p>
                    已生成独立星球。可直接创建，也可继续调色、添加星环或上传贴图。
                  </p>
                </>
              )}
              {tab === 1 && (
                <>
                  <div className={s.row}>
                    <span>DeepSeek · 可选</span>
                    <button
                      type="button"
                      disabled={
                        pending === "model" || !(name.trim() || idea.trim())
                      }
                      onClick={() => void run("model")}
                    >
                      <Sparkles />
                      {pending === "model" ? "正在推荐…" : "根据构想推荐"}
                    </button>
                  </div>
                  <p>
                    点击推荐将名称与构想发送给已配置的模型，不发送贴图。可随时按当前预览创建。
                  </p>
                  <details>
                    <summary>使用 DSH / Codex 推荐</summary>
                    <button type="button" onClick={() => void copy()}>
                      复制推荐需求
                    </button>
                    <textarea
                      value={external}
                      onChange={(e) => paste(e.target.value)}
                      placeholder="粘贴外观 JSON"
                      aria-label="外部推荐参数"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          apply(styleSchema.parse(JSON.parse(external)));
                        } catch {
                          tell("推荐格式或范围不正确。");
                        }
                      }}
                    >
                      预览推荐方案
                    </button>
                  </details>
                </>
              )}
              {tab === 2 && (
                <div className={s.palette}>
                  <span>主色</span>
                  {colors.map((c, i) => (
                    <button
                      key={c}
                      title={types[i]}
                      aria-pressed={look.color === c}
                      style={{ background: c }}
                      type="button"
                      onClick={() => change({ color: c })}
                    />
                  ))}
                  <input
                    aria-label="主色"
                    type="color"
                    value={look.color}
                    onChange={(e) => change({ color: e.target.value })}
                  />
                </div>
              )}
              {tab === 3 && (
                <>
                  <input
                    hidden
                    type="file"
                    ref={picker}
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void run("image", file);
                    }}
                  />
                  <div className={s.row}>
                    <button
                      type="button"
                      onClick={() => picker.current?.click()}
                    >
                      <Upload />
                      {pending === "image" ? "处理图片…" : "选择本地图片"}
                    </button>
                    <button
                      type="button"
                      disabled={!look.texture}
                      onClick={() =>
                        change({ texture: undefined, longitude: 0 })
                      }
                    >
                      移除贴图
                    </button>
                  </div>
                  <p>
                    PNG、JPEG 或 WebP，最大 8 MB。推荐 2:1 全景图，缩放到 384 ×
                    192 保存。可继续调整云层和星环。
                  </p>
                </>
              )}
              {ranges.map(
                ([key, label, min, max]) =>
                  ((tab === 2 && key !== "longitude") ||
                    (tab === 3 && key === "longitude")) && (
                    <label className={s.range} key={key}>
                      {label}
                      <input
                        aria-label={label}
                        type="range"
                        min={min}
                        max={max}
                        value={look[key]}
                        disabled={
                          (key === "angle" && !look.ring) ||
                          (key === "longitude" && !look.texture) ||
                          (key === "land" && !!look.texture)
                        }
                        onChange={(e) =>
                          change({ [key]: Number(e.target.value) })
                        }
                      />
                      <output>
                        {look[key]}
                        {min < 0 ? "°" : "%"}
                      </output>
                    </label>
                  ),
              )}
              {tab === 2 && (
                <label className={s.row}>
                  显示星环
                  <input
                    type="checkbox"
                    checked={look.ring}
                    onChange={(e) => change({ ring: e.target.checked })}
                  />
                </label>
              )}
            </section>
            {notice && (
              <div className={s.notice} role="alert">
                {notice}
              </div>
            )}
            <div className={s.actions}>
              <span>保存在本机工作区</span>
              <button className={ui.primary} disabled={pending === "image"}>
                {busy ? "正在创建…" : "创建并定位"}
                <ArrowRight />
              </button>
            </div>
          </fieldset>
        </form>
      </div>
    </dialog>
  );
}
