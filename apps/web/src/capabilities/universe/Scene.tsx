import type { PlanetAppearance } from "@fly-novel/contracts";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as T from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { appearance, terrain } from "./art";
import type { ViewProps } from "./index";

const vertex = `
varying vec2 coord;
varying vec3 n;
varying vec3 eye;
void main(){
 coord=uv;
 n=normalMatrix*normal;
 vec4 mv=modelViewMatrix*vec4(position,1.);
 eye=-mv.xyz;
 gl_Position=projectionMatrix*mv;
}`;
const planet = `
varying vec2 coord;
varying vec3 n;
varying vec3 eye;
uniform sampler2D surface;
uniform vec3 hue;
void main(){
 vec3 normal=normalize(n);
 float d=dot(normal,normalize(vec3(-.88,.54,.24)));
 float rim=1.-max(0.,dot(normal,normalize(eye)));
 vec3 paint=texture2D(surface,coord).rgb;
 float daylight=smoothstep(-.29,.45,d);
 vec3 color=paint*(.062+daylight*(.52+max(d,0.)*.78));
 color+=pow(rim,3.)*(hue+.2)*(.23+daylight*1.23);
 color+=vec3(.016,.024,.045);
 gl_FragColor=vec4(color,1.);
}`;
const dust = `
varying vec2 coord;
uniform vec3 hue;
void main(){
 float d=length(coord-.5)*2.;
 float line=.24+.35*sin(77.*d)+.17*sin(181.*d)+.12*sin(340.*d);
 gl_FragColor=vec4(mix(hue,vec3(1.),.36),smoothstep(.58,.66,d)*(1.-smoothstep(.94,1.,d))*max(.025,line)*.78);
}`;
const halo = `
varying vec2 coord;
uniform vec3 hue;
void main(){
 float r=length(coord-.5);
 gl_FragColor=vec4(hue, .4*exp(-max(0.,r-.258)*17.)*(1.-smoothstep(.31,.5,r)));
}`;
type Body = {
  look?: PlanetAppearance;
  id: string;
  center: T.Vector3;
  radius: number;
};
function Planet({
  body,
  paused,
  select,
  hero,
}: {
  body: Body;
  paused: boolean;
  select: () => void;
  hero: boolean;
}) {
  const globe = useRef<T.Mesh>(null);
  const aura = useRef<T.Mesh>(null);
  const { id, center, radius, look } = body;
  const { kind, glow, seed } = appearance(id);
  const uniforms = useMemo(() => {
    const width = look ? 384 : hero ? 768 : 384;
    const texture = new T.DataTexture(
      terrain(id, width, look),
      width,
      width / 2,
    );
    texture.wrapS = T.RepeatWrapping;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return {
      surface: { value: texture },
      hue: { value: new T.Color(look?.color ?? glow).convertLinearToSRGB() },
    };
  }, [id, hero, glow, look]);
  useEffect(() => () => uniforms.surface.value.dispose(), [uniforms]);
  useFrame(({ camera }, delta) => {
    if (globe.current && !paused)
      globe.current.rotation.y += Math.min(0.1, delta) * 0.06;
    aura.current?.quaternion.copy(camera.quaternion);
  });
  return (
    <group position={center} scale={radius}>
      <mesh ref={aura} renderOrder={-2}>
        <planeGeometry args={[3.85, 3.85]} />
        <shaderMaterial
          uniforms={uniforms}
          transparent
          depthWrite={false}
          vertexShader={vertex}
          fragmentShader={halo}
          blending={T.AdditiveBlending}
        />
      </mesh>
      <mesh
        ref={globe}
        rotation={
          look
            ? [0, -Math.PI / 2, 0]
            : [0, (seed % 200) * 0.03, kind % 2 ? 0.25 : -0.21]
        }
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta < 6) select();
        }}
      >
        <sphereGeometry args={[1, 72, 48]} />
        <shaderMaterial
          uniforms={uniforms}
          vertexShader={vertex}
          fragmentShader={planet}
        />
      </mesh>
      {(look?.ring ?? (hero || kind === 2)) && (
        <group
          rotation={[
            0,
            0,
            look ? T.MathUtils.degToRad(look.angle) : hero ? 0.31 : -0.39,
          ]}
        >
          <mesh rotation={[-1.36, 0, 0]}>
            <ringGeometry args={[1.06, 1.82, 160]} />
            <shaderMaterial
              uniforms={uniforms}
              transparent
              side={T.DoubleSide}
              depthWrite={false}
              vertexShader={vertex}
              fragmentShader={dust}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}

const distance = 12;
const half = distance * Math.tan((20 * Math.PI) / 180);
function layout(ids: string[], aspect: number) {
  const narrow = aspect < 1;
  const width = half * aspect;
  const positions = narrow
    ? [
        [0, -0.09, 0],
        [-0.64, -0.46, 1],
        [0.56, 0.37, -1],
        [-0.57, 0.36, -2],
        [0.64, -0.46, 0],
      ]
    : [
        [0, 0.1, 0],
        [-0.79, -0.15, 1],
        [0.57, 0.55, -1],
        [-0.39, 0.5, -2],
        [0.76, -0.39, 0.4],
      ];
  // 在初始构图的空隙中放置更多星球，避免重复落在同一条椭圆轨迹上。
  for (let i = positions.length; i < ids.length; i++) {
    let best = [0, 0, 0],
      score = -1;
    for (let sample = 0; sample < 64; sample++) {
      const n = i * 64 + sample;
      const x = (((n * 0.754877666) % 1) - 0.5) * 1.72;
      const y =
        (((n * 0.569840296) % 1) - 0.5) * (narrow ? 1.13 : 1.42) +
        (narrow ? -0.04 : 0.07);
      if (!narrow && x < -0.55 && y > 0.44) continue;
      let gap = Infinity;
      for (let j = 0; j < positions.length; j++) {
        const p = positions[j];
        const distance = Math.hypot((x - p[0]) * aspect, y - p[1]);
        gap = Math.min(gap, distance / (j === 0 ? 1.9 : j < 5 ? 1.3 : 1));
      }
      if (gap > score) {
        score = gap;
        best = [x, y, -3 + (i % 6)];
      }
    }
    positions.push(best);
  }
  return ids.map((id, i) => {
    const [x, y, z] = positions[i];
    const scale = (distance - z) / distance;
    const radius =
      (i === 0 ? 1.28 : ([0.64, 0.55, 0.41, 0.46][i - 1] ?? 0.31)) *
      Math.min(1, width / 5.9) *
      scale;
    return {
      id,
      center: new T.Vector3(x * width * scale, y * half * scale, z),
      radius,
    };
  });
}

function System({
  points,
  active,
  paused,
  pan,
  command,
  labels,
  zoom,
  onSelect,
  onEnter,
  onFailure,
}: ViewProps) {
  const { camera, gl, size, invalidate } = useThree();
  const controller = useRef<OrbitControls | null>(null);
  const flight = useRef<{ target: T.Vector3; position: T.Vector3 } | null>(
    null,
  );
  const entering = useRef(false);
  const handled = useRef<ViewProps["command"]>(null);
  const bodies = useMemo(
    () =>
      layout(
        points.map((p) => p.id),
        size.width / size.height,
      ).map((body, i) => ({
        ...body,
        look: points[i].look,
        radius: (body.radius * (points[i].look?.size ?? 100)) / 100,
      })),
    [points, size],
  );
  const anchor = useMemo(() => new T.Vector3(), []);
  useEffect(() => {
    const el = gl.domElement;
    const controls = new OrbitControls(camera, el);
    controller.current = controls;
    controls.minDistance = 0.15;
    controls.maxDistance = 39;
    controls.zoomSpeed = 1.18;
    controls.enableDamping = false;
    controls.keyPanSpeed = 13;
    controls.listenToKeyEvents(el);
    el.setAttribute("aria-label", "三维世界星图");
    el.tabIndex = 0;
    const cancel = () => {
      flight.current = null;
    };
    const redraw = () => invalidate();
    controls.addEventListener("start", cancel);
    controls.addEventListener("change", redraw);
    el.addEventListener("webglcontextlost", onFailure);
    return () => {
      controls.removeEventListener("start", cancel);
      controls.removeEventListener("change", redraw);
      controls.dispose();
      controller.current = null;
      el.removeEventListener("webglcontextlost", onFailure);
    };
  }, [camera, gl, invalidate, onFailure]);
  useEffect(() => {
    const control = controller.current;
    if (!control) return;
    control.enabled = active;
    gl.domElement.tabIndex = active ? 0 : -1;
    control.mouseButtons.LEFT = pan ? T.MOUSE.PAN : T.MOUSE.ROTATE;
    if (active) invalidate();
  }, [active, pan, gl, invalidate]);
  useEffect(() => {
    const control = controller.current;
    if (!control || !command) return;
    const { type, id } = command;
    if (handled.current === command && type !== "focus") return;
    handled.current = command;
    const item = bodies.find((b) => b.id === id);
    if (type === "home")
      flight.current = {
        position: new T.Vector3(0, 0, distance),
        target: new T.Vector3(),
      };
    else if (type === "focus" && item) {
      const target = item.center.clone();
      const z = Math.max(6.1, (4.8 * size.height) / size.width) * item.radius;
      if (size.width > 820) target.x += z * 0.15;
      flight.current = {
        position: target.clone().add(new T.Vector3(0, 0, z)),
        target,
      };
    } else if (type === "in" || type === "out") {
      flight.current = null;
      const vec = camera.position.clone().sub(control.target);
      const length = T.MathUtils.clamp(
        vec.length() * (type === "in" ? 0.78 : 1.28),
        control.minDistance,
        control.maxDistance,
      );
      camera.position.copy(control.target).add(vec.setLength(length));
      control.update();
    }
    invalidate();
  }, [command, camera, invalidate, bodies, size]);
  useEffect(() => {
    if (paused) return;
    const handle = window.setInterval(() => {
      if (!document.hidden) invalidate();
    }, 1000 / 24);
    return () => clearInterval(handle);
  }, [paused, invalidate]);
  useFrame((_, delta) => {
    const control = controller.current;
    if (!control) return;
    if (!active) flight.current = null;
    const move = flight.current;
    if (move) {
      const t = 1 - Math.exp(-Math.min(delta, 0.08) * 7);
      camera.position.lerp(move.position, t);
      control.target.lerp(move.target, t);
      if (
        camera.position.distanceTo(move.position) < 0.004 &&
        control.target.distanceTo(move.target) < 0.004
      ) {
        camera.position.copy(move.position);
        control.target.copy(move.target);
        flight.current = null;
      }
      control.update();
      invalidate();
    }
    camera.updateMatrixWorld();
    const ratio = distance / control.getDistance();
    if (zoom.current) zoom.current.textContent = Math.round(100 * ratio) + "%";
    for (const b of bodies) {
      const tag = labels.current.get(b.id);
      if (!tag) continue;
      const dist = b.center.distanceTo(camera.position);
      anchor.copy(b.center).project(camera);
      const x = ((anchor.x + 1) * size.width) / 2;
      const y =
        ((1 - anchor.y) * size.height) / 2 +
        (b.radius * size.height * distance) / (2 * half * dist) +
        11;
      tag.hidden =
        anchor.z > 1 ||
        anchor.z < 0 ||
        y > size.height - 32 ||
        x < 0 ||
        x > size.width;
      tag.style.transform =
        "translate(-50%,0) translate(" +
        x.toFixed(1) +
        "px," +
        y.toFixed(1) +
        "px)";
      if (
        active &&
        !move &&
        !entering.current &&
        dist < b.radius * 2.45 &&
        Math.abs(anchor.x) < 0.9 &&
        Math.abs(anchor.y) < 0.9
      ) {
        entering.current = true;
        onEnter(b.id);
      }
    }
  });
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <group
          key={i}
          position={[0, -0.68, -0.8]}
          rotation={[0, 0, (i - 1.5) * 0.27]}
        >
          <mesh rotation={[1.12, 0, 0]}>
            <ringGeometry args={[5.12 + i * 0.28, 5.128 + i * 0.28, 256]} />
            <meshBasicMaterial
              color="#a0bdf9"
              transparent
              opacity={0.13}
              side={T.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      ))}
      {bodies.map((b, i) => (
        <Planet
          key={b.id}
          body={b}
          hero={i === 0}
          paused={paused}
          select={() => onSelect(b.id)}
        />
      ))}
    </>
  );
}

export default function Scene(props: ViewProps) {
  return (
    <Canvas
      camera={{ position: [0, 0, distance], fov: 40, near: 0.02, far: 100 }}
      dpr={[1, 1.5]}
      gl={{ alpha: true, antialias: true }}
      frameloop="demand"
      onPointerMissed={() => props.onSelect(null)}
    >
      <System {...props} />
    </Canvas>
  );
}

function PreviewControls({ fail }: { fail: () => void }) {
  const { gl, camera, invalidate } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const ctrl = new OrbitControls(camera, canvas);
    ctrl.enablePan = false;
    ctrl.enableZoom = false;
    ctrl.addEventListener("change", invalidateScene);
    function invalidateScene() {
      invalidate();
    }
    canvas.addEventListener("webglcontextlost", fail);
    const interval = window.setInterval(() => {
      if (!document.hidden) invalidate();
    }, 1000 / 24);
    return () => {
      clearInterval(interval);
      canvas.removeEventListener("webglcontextlost", fail);
      ctrl.removeEventListener("change", invalidateScene);
      ctrl.dispose();
    };
  }, [camera, gl, invalidate, fail]);
  return null;
}

export function StudioScene({
  look,
  fail,
}: {
  look: PlanetAppearance;
  fail: () => void;
}) {
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 6.3], fov: 37 }}
      gl={{ alpha: true, antialias: true }}
    >
      <PreviewControls fail={fail} />
      <Planet
        body={{
          center: new T.Vector3(),
          id: "preview",
          look,
          radius: (look.size / 100) * (look.ring ? 0.88 : 1.08),
        }}
        hero
        paused={window.matchMedia("(prefers-reduced-motion: reduce)").matches}
        select={() => {}}
      />
    </Canvas>
  );
}
