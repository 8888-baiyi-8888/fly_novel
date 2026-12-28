import { memo } from "react";
import s from "./NovelSpace.module.css";

// 夜空、天光、地平线、近山、远山和星体。
const palettes = [
  ["#101c40", "#15648e", "#8be4e0", "#102046", "#22769b", "#f7e6b6"],
  ["#231938", "#995071", "#ffc386", "#261d3d", "#ac5963", "#ffedb9"],
  ["#151731", "#4855af", "#d1bbff", "#160f39", "#6661ae", "#fff8dc"],
  ["#0b2430", "#237367", "#d4eaa7", "#092837", "#408674", "#ffe7a7"],
  ["#28172f", "#653466", "#f7a7b9", "#251235", "#994782", "#fff0da"],
  ["#0a2141", "#23528c", "#ffb776", "#111d39", "#4265a0", "#ffdea6"],
  ["#0e2036", "#456490", "#b5e8fa", "#0e2439", "#587ba2", "#ebfafc"],
  ["#291b30", "#a04d44", "#ffcc88", "#2c1726", "#b6694c", "#fff2bc"],
];

function generator(id: string) {
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export const Cover = memo(function Cover({ id }: { id: string }) {
  const rand = generator(id);
  const [night, sky, light, ink, ridge, moon] =
    palettes[Math.floor(rand() * palettes.length)];
  const x = 48 + rand() * 104,
    y = 58 + rand() * 46,
    r = 21 + rand() * 29;
  const tilt = rand() * 55 - 32;
  const ring = rand() > 0.42;
  const water = rand() > 0.48;
  const url = (name: string) => "url(#" + name + id + ")";
  function mountain(layer: number) {
    let path = "M-2 280";
    const shift = rand() * 6;
    for (let i = 0; i <= 100; i++) {
      const wave =
        Math.sin(shift + i * 0.11) * 11 +
        Math.cos(shift + i * 0.24) * 6 +
        Math.sin(i * 0.023 + shift) * 9;
      const height =
        140 +
        layer * 16 +
        wave +
        rand() * 6 +
        (water ? 18 - Math.abs(i - 50) * 0.45 : 0);
      path += " L" + i * 2 + " " + height.toFixed(1);
    }
    return path + " V280Z";
  }
  return (
    <svg
      aria-hidden="true"
      className={s.art}
      viewBox="0 0 200 266"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={"sky" + id} x2="0" y2="1">
          <stop stopColor={night} />
          <stop offset=".39" stopColor={sky} />
          <stop offset=".63" stopColor={light} />
          <stop offset="1" stopColor={ink} />
        </linearGradient>
        <linearGradient id={"orb" + id} x1=".1" x2=".85" y2=".95">
          <stop stopColor={moon} />
          <stop offset=".46" stopColor={light} />
          <stop offset="1" stopColor={sky} />
        </linearGradient>
        <radialGradient id={"glow" + id}>
          <stop stopColor={moon} stopOpacity=".65" />
          <stop offset="1" stopColor={moon} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="200" height="266" fill={url("sky")} />
      <circle cx={x} cy={y} r={r * 2.35} fill={url("glow")} />
      {Array.from({ length: 54 }, (_, i) => (
        <circle
          key={i}
          cx={rand() * 200}
          cy={rand() * 145}
          r={rand() * 0.87 + 0.18}
          fill="white"
          opacity={rand() * 0.7 + 0.25}
        />
      ))}
      <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
        <circle
          r={r + 10}
          stroke={moon}
          strokeOpacity=".45"
          fill="none"
          strokeWidth=".5"
        />
        {ring && (
          <ellipse
            rx={r * 1.85}
            ry={r * 0.26}
            stroke={moon}
            strokeWidth="1"
            fill="none"
          />
        )}
        <circle r={r} fill={url("orb")} />
        {ring && (
          <path
            d={`M${-r * 1.85} 0 a${r * 1.85} ${r * 0.26} 0 0 0 ${r * 3.7} 0`}
            fill="none"
            stroke={moon}
            strokeWidth="2.3"
          />
        )}
      </g>
      <path
        d={`M${rand() * 165 + 65} 5 l-63 49 56-46Z`}
        fill="white"
        opacity=".66"
      />
      <circle
        cx={x > 100 ? 39 : 161}
        cy={y + 27}
        r={4 + rand() * 7}
        fill={moon}
      />
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          d={mountain(i)}
          fill={i < 2 ? ridge : ink}
          opacity={
            i === 0 ? 0.38 : i === 1 ? 0.62 : i === 2 ? 0.4 : i === 3 ? 0.65 : 1
          }
        />
      ))}
      {water && (
        <>
          <rect y="201" width="200" height="65" fill={url("sky")} />
          <rect y="201" width="200" height="65" fill={ink} opacity=".42" />
          {Array.from({ length: 24 }, (_, i) => (
            <path
              key={i}
              d={`M${x + rand() * 32 - 24} ${202 + rand() * 52} h${rand() * 25}`}
              stroke={moon}
              opacity={rand() * 0.55}
              strokeWidth=".85"
            />
          ))}
          <path
            d="M0 181L35 213 81 220 44 225 71 240 142 248 200 222V266H0Z"
            fill={ink}
          />
        </>
      )}
      <g fill={ink}>
        {Array.from({ length: 19 }, (_, i) => {
          const tx = rand() * 200,
            h = ((rand() * 56 + 16) * Math.abs(tx - 100)) / 100,
            ty = water ? 261 : 249;
          return (
            <path
              key={i}
              d={`M${tx} ${ty - h} l${-h * 0.14} ${h}h${h * 0.28}Z`}
            />
          );
        })}
      </g>
    </svg>
  );
});

export function EmptyArt() {
  return (
    <svg
      aria-hidden="true"
      className={s.illustration}
      viewBox="0 0 340 220"
      fill="none"
    >
      <defs>
        <linearGradient id="paper" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".75" />
          <stop offset="1" stopColor="#213858" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id="shine">
          <stop stopColor="currentColor" stopOpacity=".32" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="170" cy="125" rx="160" ry="95" fill="url(#shine)" />
      <g stroke="currentColor">
        <ellipse
          cx="170"
          cy="115"
          rx="145"
          ry="45"
          transform="rotate(-16 170 115)"
          opacity=".28"
        />
        <circle cx="170" cy="111" r="85" strokeDasharray="1 6" opacity=".54" />
        <circle cx="170" cy="77" r="26" fill="url(#paper)" />
        <ellipse
          cx="170"
          cy="77"
          rx="43"
          ry="8"
          transform="rotate(-24 170 77)"
        />
        <circle cx="95" cy="76" r="6" />
        <circle cx="244" cy="39" r="3" fill="currentColor" />
        {[1, -1].map((sign) => (
          <g key={sign} transform={"translate(170 0) scale(" + sign + " 1)"}>
            <path
              d="M0 189 Q42 166 98 174 L92 131 Q31 120 0 162"
              fill="#122542"
              strokeWidth="2"
            />
            <path
              d="M0 183 Q32 160 91 168 L82 121 Q35 116 0 155Z"
              fill="#162e4f"
            />
            <path
              d="M0 178 Q27 150 79 158 L66 110 Q19 115 0 153Z"
              fill="url(#paper)"
              strokeWidth="1.4"
            />
            <path
              d="M12 157 Q26 136 56 132 M17 161 Q33 143 60 139"
              opacity=".52"
            />
          </g>
        ))}
      </g>
      {[
        [109, 44, 6],
        [218, 89, 9],
        [270, 129, 5],
        [60, 111, 4],
        [150, 120, 5],
        [201, 27, 3],
        [272, 62, 3],
      ].map(([x, y, size]) => (
        <path
          key={x}
          fill="#ffebbd"
          transform={`translate(${x} ${y}) scale(${size})`}
          d="M0-1L.2-.2 1 0 .2.2 0 1-.2.2-1 0-.2-.2Z"
        />
      ))}
    </svg>
  );
}
