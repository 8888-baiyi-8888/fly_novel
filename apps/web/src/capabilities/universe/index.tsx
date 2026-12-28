import type { PlanetAppearance } from "@fly-novel/contracts";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { CircleHelp, Hand, Minus, Plus, Pause, Play, Scan } from "lucide-react";
import { appearance, paintSky, terrain } from "./art";
import s from "./Universe.module.css";

const Scene = lazy(() => import("./Scene"));
type Command = { type: "in" | "out" | "home" | "focus"; id?: string };
export type Point = {
  look?: PlanetAppearance;
  id: string;
  name: string;
  subtitle: string;
};
interface Props {
  points: Point[];
  selected: string | null;
  focus: { id: string } | null;
  active: boolean;
  onSelect: (id: string | null) => void;
  onEnter: (id: string) => void;
  onFailure: () => void;
}
export interface ViewProps extends Props {
  labels: RefObject<Map<string, HTMLButtonElement>>;
  zoom: RefObject<HTMLSpanElement | null>;
  paused: boolean;
  pan: boolean;
  command: Command | null;
}

class Boundary extends Component<{ children: ReactNode; fail: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.fail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (ref.current) paintSky(ref.current);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return <canvas className={s.sky} aria-hidden ref={ref} />;
}

export function planetColor(id: string, look?: PlanetAppearance) {
  return look?.color ?? appearance(id).glow;
}
export function Thumbnail({
  large = false,
  id,
  look,
}: {
  id: string;
  look?: PlanetAppearance;
  large?: boolean;
}) {
  const width = large ? 384 : 96;
  const half = width / 2;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const map = terrain(id, width, look);
    const image = ctx.createImageData(width, width);
    for (let y = 0; y < width; y++)
      for (let x = 0; x < width; x++) {
        const u = x / half - 1,
          v = y / half - 1,
          r = 1 - u * u - v * v;
        if (r < 0) continue;
        const z = Math.sqrt(r),
          l = 0.085 + 1.25 * Math.max(0, -u * 0.8 - v * 0.55 + z * 0.3);
        const i =
          Math.floor(half + Math.atan2(u, z) * ((width * 15) / 96)) +
          width *
            Math.floor(
              half / 2 + Math.asin(look ? -v : v) * ((width * 15) / 96),
            );
        const p = (x + y * width) * 4;
        for (let k = 0; k < 3; k++)
          image.data[p + k] = map[4 * i + k] * l + 35 * (1 - z) ** 4;
        image.data[p + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
  }, [id, look, width]);
  if (look)
    return (
      <span className={s.mini}>
        <canvas
          aria-hidden
          ref={ref}
          width={width}
          height={width}
          style={{ width: look.size * 0.69 + "%" }}
        />
        {look.ring && (
          <i
            style={{
              width: look.size * 1.08 + "%",
              borderColor: look.color,
              transform: `rotate(${-look.angle}deg)`,
            }}
          />
        )}
      </span>
    );
  return (
    <canvas
      aria-hidden
      ref={ref}
      width={width}
      height={width}
      className={s.thumb}
    />
  );
}

function useGraphics(fail: () => void) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) {
        fail();
        return;
      }
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      setReady(true);
    } catch {
      fail();
    }
  }, [fail]);
  return ready;
}
export function Universe(props: Props) {
  const { active, points, selected, focus, onSelect, onFailure } = props;
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const zoom = useRef<HTMLSpanElement>(null);
  const [command, send] = useState<Command | null>(null);
  const [pan, setPan] = useState(false);
  const [paused, pause] = useState(
    () =>
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const [help, toggle] = useState(false);
  const fail = onFailure;
  const ready = useGraphics(fail);
  useEffect(() => {
    if (focus) send({ type: "focus", id: focus.id });
  }, [focus]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !active ||
        e.target instanceof HTMLInputElement ||
        e.ctrlKey ||
        e.metaKey
      )
        return;
      if (e.key === "+" || e.key === "=") send({ type: "in" });
      if (e.key === "-") send({ type: "out" });
      if (e.key === "Escape") toggle(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active]);
  return (
    <>
      <div
        className={s.space}
        style={{
          pointerEvents: active ? "auto" : "none",
          cursor: pan ? "move" : "grab",
        }}
        inert={!active}
        aria-hidden={!active}
      >
        {ready && (
          <Boundary fail={fail}>
            <Suspense fallback={<p className={s.loading}>正在展开星图…</p>}>
              <Scene
                {...props}
                paused={paused || !active}
                command={command}
                pan={pan}
                labels={labels}
                zoom={zoom}
              />
            </Suspense>
          </Boundary>
        )}
        <div hidden={!active}>
          {points.map((p) => (
            <button
              className={s.tag}
              key={p.id}
              aria-pressed={p.id === selected}
              ref={(el) => {
                if (el) labels.current.set(p.id, el);
                else labels.current.delete(p.id);
              }}
              onClick={() => onSelect(p.id)}
            >
              {p.name}
              <span>{p.subtitle}</span>
            </button>
          ))}
        </div>
      </div>
      {active && (
        <>
          <div className={s.nav}>
            <div className={s.tip}>
              拖动旋转　·　滚轮缩放　·　右键平移　·　点击星球查看
            </div>
            <div className={s.tools}>
              <button title="缩小" onClick={() => send({ type: "out" })}>
                <Minus />
              </button>
              <span ref={zoom}>100%</span>
              <button title="放大" onClick={() => send({ type: "in" })}>
                <Plus />
              </button>
              <i />
              <button
                title="平移模式"
                aria-pressed={pan}
                onClick={() => setPan(!pan)}
              >
                <Hand />
              </button>
              <button
                title="复位视角"
                onClick={() => {
                  send({ type: "home" });
                  onSelect(null);
                  setPan(false);
                }}
              >
                <Scan />
              </button>
              <i />
              <button
                title={paused ? "恢复动态" : "暂停动态"}
                onClick={() => pause(!paused)}
              >
                {paused ? <Play /> : <Pause />}
              </button>
            </div>
          </div>
          <button
            className={s.help}
            title="操作说明"
            onClick={() => toggle(!help)}
          >
            <CircleHelp />
          </button>
          {help && (
            <div className={s.guide}>
              拖动旋转，右键或按住 Shift 拖动平移。滚轮、双指或 ＋ / −
              缩放。选中星球后聚焦，继续靠近即可进入世界。
            </div>
          )}
        </>
      )}
    </>
  );
}

const StudioScene = lazy(() =>
  import("./Scene").then((mod) => ({ default: mod.StudioScene })),
);
export function Preview({ look }: { look: PlanetAppearance }) {
  const [fallback, setFallback] = useState(false);
  const fail = useCallback(() => setFallback(true), []);
  const ready = useGraphics(fail);
  return (
    <div className={s.preview} aria-label="星球预览">
      {fallback ? (
        <>
          <Thumbnail id="preview" look={look} />
          <p>三维不可用 · 二维预览</p>
        </>
      ) : (
        <Boundary fail={fail}>
          <Suspense fallback={<span>载入星球…</span>}>
            {ready && <StudioScene look={look} fail={fail} />}
          </Suspense>
        </Boundary>
      )}
    </div>
  );
}
