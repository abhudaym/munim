import { useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping, Box3, Color, Mesh, MeshPhysicalMaterial, PerspectiveCamera, PMREMGenerator, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/** A slowly turning 3D car. Drag to spin, scroll or pinch to zoom. Loaded only on the Garage tab. */
export default function Car3D() {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const host = box.current!;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setState("failed");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    host.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";

    const scene = new Scene();
    const env = new RoomEnvironment();
    const camera = new PerspectiveCamera(35, 1, 0.1, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.autoRotate = !still;
    controls.autoRotateSpeed = 0.9;
    controls.minPolarAngle = 0.9;
    controls.maxPolarAngle = 1.55;
    controls.enableZoom = false; // keeps page scrolling on a phone

    const resize = () => {
      const w = host.clientWidth, h = host.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let alive = true, visible = true, raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      controls.update();
      renderer.render(scene, camera);
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(host);

    const gen = new PMREMGenerator(renderer);
    scene.environment = gen.fromScene(env, 0.04).texture;
    gen.dispose();

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      "models/elantra-n.glb",
      (gltf) => {
        if (!alive) return;
        const car = gltf.scene;
        car.traverse((o) => {
          const m = o as Mesh;
          if (!m.isMesh) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (/ClearCoatPaint|^NBlue$|^NLighterBlue$|^material-YlSpF$/i.test(mat.name)) {
              const m2 = mat as MeshPhysicalMaterial; // the Verna is black all over
              m2.color = new Color("#07070a");
              m2.metalness = 0.55;
              m2.roughness = 0.22;
              if ("clearcoat" in m2) {
                m2.clearcoat = 1;
                m2.clearcoatRoughness = 0.05;
              }
            }
          }
        });
        const b = new Box3().setFromObject(car);
        const c = b.getCenter(new Vector3());
        car.position.sub(new Vector3(c.x, b.min.y, c.z));
        scene.add(car);
        const size = b.getSize(new Vector3());
        const r = Math.max(size.x, size.z);
        const dir = new Vector3(0.8, 0.7, 0.95).normalize();
        const hfov = 2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
        const dist = Math.max(r * 1.45, (r * 0.62) / Math.tan(hfov / 2) + size.y); // whole car fits in a narrow phone card
        camera.position.copy(dir.multiplyScalar(dist)).add(new Vector3(0, size.y * 0.42, 0));
        controls.target.set(0, size.y * 0.42, 0);
        controls.minDistance = r * 0.7;
        controls.maxDistance = Math.max(r * 2.4, dist * 1.3);
        controls.update();
        setState("ready");
      },
      undefined,
      () => alive && setState("failed"),
    );
    loop();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div className="car3d" ref={box} role="img" aria-label="3D model of a black Hyundai Elantra N. Drag to rotate.">
      {state === "loading" && <span className="muted car3d-note">Loading model…</span>}
      {state === "failed" && <span className="muted car3d-note">Couldn’t load the 3D model on this device.</span>}
    </div>
  );
}
