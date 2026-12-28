import type { PlanetAppearance } from "@fly-novel/contracts";
// 同一世界在列表与球面上使用相同的种子和色阶。
export function seedFor(id: string) {
  let seed = 2166136261;
  for (const ch of id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return seed >>> 0;
}

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => v * v * (3 - 2 * v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function field(seed: number) {
  const rand = random(seed);
  const table = Float32Array.from({ length: 65536 }, rand);
  function noise(x: number, y: number, mask: number) {
    const i = Math.floor(x),
      j = Math.floor(y);
    const u = smooth(x - i),
      v = smooth(y - j);
    const a = (j & 255) * 256,
      b = ((j + 1) & 255) * 256,
      l = i & mask,
      r = (i + 1) & mask;
    return mix(
      mix(table[a + l], table[a + r], u),
      mix(table[b + l], table[b + r], u),
      v,
    );
  }
  return (x: number, y: number, levels: number, period = 256) => {
    let value = 0,
      sum = 0,
      weight = 1;
    for (let o = 0; o < levels; o++) {
      value += noise(x, y, Math.min(256, period) - 1) * weight;
      sum += weight;
      weight *= 0.57;
      x *= 2;
      y *= 2;
      period *= 2;
    }
    return value / sum;
  };
}

export function paintSky(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = (canvas.width = 1440),
    H = (canvas.height = 900);
  const data = ctx.createImageData(W, H);
  const clouds = field(73456);
  const rand = random(5365);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = i / W,
        y = j / H;
      const f = clouds(x * 5, y * 3, 5);
      const v =
        y - 0.86 + 0.64 * x + 0.075 * Math.sin(8 * x) + 0.37 * (f - 0.5);
      const dust = clouds(x * 7 + f, v * 7 + 16, 8);
      const density = Math.exp(-v * v * 22) * Math.pow(dust, 2.65);
      const band = Math.exp(-v * v * 6) * f;
      const lane = 1 - 0.65 * Math.exp(-400 * (v + 0.23 * dust) ** 2);
      const tint = smooth(clamp((x - 0.18) * 1.5));
      const light = density * lane * (0.78 + 0.19 * rand());
      const p = (j * W + i) * 4;
      data.data[p] = 3 + band * 14 + light * (92 + 88 * tint);
      data.data[p + 1] = 8 + band * 16 + light * (120 - 30 * tint);
      data.data[p + 2] = 18 + band * 37 + light * 226 + f * 7;
      data.data[p + 3] = 255;
    }
  ctx.putImageData(data, 0, 0);
  for (let i = 0; i < 12500; i++) {
    const x = rand() * W,
      y = rand() * H,
      a = rand() ** 7;
    const size = 0.3 + rand() * 0.75 + a * 0.5;
    ctx.fillStyle = "rgba(204,225,255," + (0.07 + a * 0.52) + ")";
    ctx.fillRect(x, y, size, size);
    if (i < 58) {
      const r = rand() * 5 + 2;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "#c7eaffac");
      g.addColorStop(0.22, "#85bbff33");
      g.addColorStop(1, "#6995ff00");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      if (i < 10) {
        ctx.fillStyle = "#d8eeff82";
        ctx.fillRect(x - r * 0.65, y, 1.3 * r, 0.65);
        ctx.fillRect(x, y - r * 0.65, 0.65, r * 1.3);
      }
    }
  }
}

const palettes = [
  [0x071c53, 0x076bc4, 0x3dbaa5, 0xd3dcb5],
  [0x37111a, 0x9e4121, 0xec9145, 0xffda91],
  [0x221344, 0x573293, 0xb699f2, 0xf5ddff],
  [0x062733, 0x0b8176, 0x69d1a8, 0xf3ffdc],
  [0x400e28, 0x9a2443, 0xfb6d68, 0xffd798],
  [0x12284d, 0x547fa8, 0xb3dcef, 0xf7ffff],
];
export function appearance(id: string) {
  const seed = seedFor(id);
  const kind = seed % palettes.length;
  return {
    seed,
    kind,
    glow: ["#60b6ff", "#ffac60", "#c193ff", "#5effd7", "#ff778c", "#9cdfff"][
      kind
    ],
  };
}

export function terrain(id: string, width: number, style?: PlanetAppearance) {
  const { seed, kind } = appearance(id);
  const colors = palettes[kind].map((c) => [c >> 16, (c >> 8) & 255, c & 255]);
  const height = width / 2;
  const pixels = new Uint8Array(width * height * 4);
  const fbm = field(style?.seed ?? seed);
  const raw = style?.texture ? atob(style.texture) : null;
  if (style) {
    const rgb = parseInt(style.color.slice(1), 16);
    const base = [rgb >> 16, (rgb >> 8) & 255, rgb & 255];
    colors[0] = base.map((c) => c * 0.18);
    colors[1] = base.map((c) => c * 0.68);
    colors[2] = base.map((c) => Math.min(255, c * 1.12));
    colors[3] = base.map((c) => mix(c, 255, 0.68));
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height;
      const warp = fbm(u * 8, 4 * v, 5, 8) - 0.5;
      const detail = fbm(u * 32, 16 * v + warp, 5, 32);
      const land = fbm(u * 8 + warp, 5 * v + 0.7 * warp, 7, 8);
      const flow = v + warp * 0.084 + 0.018 * detail;
      const vapor = fbm(u * 16 + warp, flow * 28 + 48, 6, 16);
      const gas = !style && (kind === 1 || kind === 2);
      const strata =
        0.13 * Math.sin(flow * 117) +
        0.075 * Math.sin(flow * 273) +
        0.055 * Math.sin(flow * 59);
      const t = gas
        ? clamp(0.45 + strata + 1.4 * (vapor - 0.5))
        : clamp(
            0.45 +
              (style ? (style.land - 50) * 0.014 : 0) +
              (land - 0.49) * 1.95 +
              0.32 * (detail - 0.5),
          );
      const k = clamp(t * 3) + clamp((t - 0.48) * 24) + clamp((t - 0.62) * 3);
      const index = Math.min(2, Math.floor(k));
      let cloud = clamp((vapor + 0.34 * (detail - 0.5) - 0.545) * 4) * 0.86;
      if (!gas)
        cloud = Math.max(
          cloud,
          clamp((Math.abs(v - 0.5) - 0.385 + warp * 0.15) * 12),
        );
      if (style)
        cloud =
          style.cloud === 0
            ? 0
            : clamp(
                (vapor + 0.25 * (detail - 0.5) - 0.89 + style.cloud * 0.008) *
                  6,
              ) * 0.88;
      const sample =
        raw && style
          ? 3 *
            (Math.floor(((u + style.longitude / 360 + 1) % 1) * 384) +
              384 * (191 - Math.floor(v * 192)))
          : 0;
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const base = raw
          ? raw.charCodeAt(sample + c)
          : mix(colors[index][c], colors[index + 1][c], k - index);
        pixels[p + c] = Math.min(
          255,
          mix(base, 248, cloud) * (raw ? 1 : 0.68 + detail * 0.65),
        );
      }
      pixels[p + 3] = 255;
    }
  return pixels;
}
