import {
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  SRGBColorSpace,
  Scene,
  Vector2,
  WebGLRenderer,
} from "three";

const PANELS = 12; // chain length on the spiral
const RADIUS = 3.2;
const PANEL_W = 2.3; // 16:9, every picture the same size
const PANEL_H = (PANEL_W * 9) / 16;
const SPAN = 8.68; // spiral length in radians: starts top-right, ends bottom-left
const FLOW = 0.05; // loops per second

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function paintPanel(item, image) {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const c = canvas.getContext("2d");
  const [c1, c2] = item.colors || ["#f3e3b3", "#b8901c"];
  const g = c.createLinearGradient(0, 0, 640, 360);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  c.fillStyle = g;
  c.fillRect(0, 0, 640, 360);

  if (image && image.naturalWidth) {
    const s = Math.max(640 / image.naturalWidth, 360 / image.naturalHeight);
    const w = image.naturalWidth * s;
    const h = image.naturalHeight * s;
    try {
      c.drawImage(image, (640 - w) / 2, (360 - h) / 2, w, h);
    } catch {
      // ignore unreadable images and keep the gradient card
    }
  } else {
    c.strokeStyle = "rgba(255,255,255,.55)";
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(250, 250);
    c.lineTo(250, 160);
    c.arc(320, 160, 70, Math.PI, 0);
    c.lineTo(390, 250);
    c.stroke();
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.font = '600 34px "Playfair Display", Georgia, serif';
    c.fillText(item.title || "", 320, 316, 560);
  }

  const gloss = c.createLinearGradient(0, 0, 640, 360);
  gloss.addColorStop(0, "rgba(255,255,255,.16)");
  gloss.addColorStop(0.5, "rgba(255,255,255,0)");
  c.fillStyle = gloss;
  c.fillRect(0, 0, 640, 360);
  c.strokeStyle = "rgba(243,223,184,.95)";
  c.lineWidth = 8;
  c.strokeRect(4, 4, 632, 352);
  return canvas;
}

function makeTexture(item, image) {
  const texture = new CanvasTexture(paintPanel(item, image));
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function shadowTexture() {
  const k = document.createElement("canvas");
  k.width = k.height = 128;
  const c = k.getContext("2d");
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,.28)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  return new CanvasTexture(k);
}

/**
 * Mount the 3D panel helix into the gallery stage.
 * items: [{ title, category, colors, tile }] where tile is the accessible gallery button (or null).
 * Returns false when WebGL is unavailable so the CSS fallback stays visible.
 */
export function mountGalleryHelix(stage, initialItems, onOpenFallback) {
  let items = [...initialItems];
  if (!items.length) return false;
  // phones and low-memory devices get a lighter renderer
  const lowPower =
    window.matchMedia?.("(max-width: 820px), (pointer: coarse)")?.matches ||
    (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  let renderer;
  try {
    renderer = new WebGLRenderer({
      antialias: !lowPower,
      alpha: true,
      powerPreference: lowPower ? "low-power" : "high-performance",
    });
  } catch {
    return false;
  }
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 2));
  const canvas = renderer.domElement;
  canvas.className = "gallery-helix-canvas";
  canvas.setAttribute("aria-hidden", "true");
  stage.appendChild(canvas);
  stage.classList.add("is-webgl");

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 200);
  const root = new Group();
  scene.add(root);

  const floor = new Mesh(
    new PlaneGeometry(8, 8),
    new MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -3.5;
  scene.add(floor);

  // one texture per picture; repainted when its photo finishes loading
  let textures = items.map((item) => makeTexture(item, null));
  const itemObservers = [];
  let itemGeneration = 0;

  const geometry = new CylinderGeometry(RADIUS, RADIUS, PANEL_H, lowPower ? 14 : 28, 1, true, -PANEL_W / RADIUS / 2, PANEL_W / RADIUS);
  geometry.translate(0, 0, -RADIUS);
  const panels = [];
  const panelCount = PANELS;
  for (let i = 0; i < panelCount; i += 1) {
    const index = i % items.length;
    const mesh = new Mesh(
      geometry,
      new MeshBasicMaterial({ map: textures[index], side: DoubleSide, transparent: true, depthWrite: false, toneMapped: false })
    );
    root.add(mesh);
    panels.push({ mesh, index, slot: i });
  }

  function watchItems() {
    const generation = itemGeneration;
    itemObservers.forEach((observer) => observer.disconnect());
    itemObservers.length = 0;
    items.forEach((item, index) => {
      const load = () => {
        const url = item.tile?.dataset.mediaUrl;
        if (!url || item.tile.dataset.mediaType === "video" || item.loadedUrl === url) return;
        item.loadedUrl = url;
        const img = new window.Image();
        img.decoding = "async";
        img.onload = () => {
          if (generation !== itemGeneration) return;
          textures[index].dispose();
          textures[index] = makeTexture(item, img);
          panels.forEach((panel) => {
            if (panel.index === index) {
              panel.mesh.material.map = textures[index];
              panel.mesh.material.needsUpdate = true;
            }
          });
        };
        img.src = url;
      };
      load();
      if (item.tile) {
        const observer = new window.MutationObserver(load);
        observer.observe(item.tile, { attributes: true, attributeFilter: ["data-media-url"] });
        itemObservers.push(observer);
      }
    });
  }
  watchItems();

  let off = 0;
  let speed = 0;
  let direction = 1;
  let yaw = 0;
  let yawTarget = 0;
  let drag = null;
  let moved = 0;
  let running = false;
  let visible = false;
  let paused = false;
  let frame = 0;
  let last = window.performance.now();
  let clock = 0;
  let phase = 0;

  function setDirection(nextDirection) {
    direction = nextDirection < 0 ? -1 : 1;
  }

  function resize() {
    const w = Math.max(1, stage.clientWidth);
    const h = Math.max(1, stage.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function draw(dt) {
    clock += dt;
    if (!reduced) phase += dt * FLOW * direction;
    if (!drag) off += speed * dt;
    speed *= 0.04 ** dt;
    yaw += (yawTarget - yaw) * Math.min(1, dt * 6);
    if (!drag) yawTarget *= 0.5 ** dt;
    root.rotation.y = yaw;
    root.rotation.x = clamp(speed * 0.03, -0.3, 0.3);

    const dist = Math.max(13.2, 15.5 / camera.aspect) * (1 + 0.03 * Math.sin(clock * 0.25));
    camera.position.set(0, 0.5 + 0.3 * Math.sin(clock * 0.1), dist);
    camera.lookAt(0, 0, 0.8);

    const progress = phase + off * 0.08;
    panels.forEach((p) => {
      const panelProgress = progress + p.slot / panels.length;
      const cycle = Math.floor(panelProgress);
      const sequenceIndex = cycle === 0 ? p.slot : cycle * panels.length + panels.length - 1 - p.slot;
      const itemIndex = ((sequenceIndex % items.length) + items.length) % items.length;
      if (p.index !== itemIndex) {
        p.index = itemIndex;
        p.mesh.material.map = textures[itemIndex];
        p.mesh.material.needsUpdate = true;
      }
      const u = ((panelProgress % 1) + 1) % 1;
      const a = -1.2 + SPAN * (1 - u);
      const e = Math.min(1, u * 14) * Math.min(1, (1 - u) * 14);
      const front = clamp((Math.cos(a + yaw) + 0.2) / 1.2, 0, 1);
      p.mesh.position.set(RADIUS * Math.sin(a), 2.4 - 4.8 * u + Math.sin(clock * 0.9 + p.slot) * 0.05, RADIUS * Math.cos(a));
      p.mesh.rotation.set(0.05 * Math.sin(clock * 0.5 + p.slot), a, -0.07);
      p.mesh.scale.setScalar(0.35 + 0.65 * e);
      p.mesh.material.opacity = e * (0.3 + 0.7 * front);
      const shade = 0.55 + 0.45 * front;
      p.mesh.material.color.setScalar(shade);
      p.mesh.userData.e = e;
    });
    renderer.render(scene, camera);
  }

  function updateItems(nextItems) {
    itemGeneration += 1;
    itemObservers.forEach((observer) => observer.disconnect());
    itemObservers.length = 0;
    textures.forEach((texture) => texture.dispose());
    items = nextItems.length
      ? [...nextItems]
      : [{ title: "No event photos yet", category: "", colors: ["#121418", "#262a31"], tile: null }];
    textures = items.map((item) => makeTexture(item, null));
    panels.forEach((panel) => {
      panel.index = panel.slot % items.length;
      panel.mesh.material.map = textures[panel.index];
      panel.mesh.material.needsUpdate = true;
    });
    watchItems();
    if (!running) draw(0);
  }

  function tick(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    draw(dt);
    if (!reduced || drag) frame = window.requestAnimationFrame(tick);
    else running = false;
  }

  function start() {
    if (running || !visible || paused || document.hidden) return;
    running = true;
    last = window.performance.now();
    frame = window.requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    window.cancelAnimationFrame(frame);
  }

  new window.ResizeObserver(() => {
    resize();
    if (!running) draw(0);
  }).observe(stage);
  new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    if (visible) start();
    else stop();
  }, { threshold: 0.05 }).observe(stage);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  stage.addEventListener("galleryhelixresume", () => {
    paused = false;
    start();
  });
  resize();
  draw(0);

  // touch / mouse: vertical drag speeds the flow, horizontal drag turns the whole structure
  const ray = new Raycaster();
  const pointer = new Vector2();
  function pick(event) {
    const box = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(panels.map((p) => p.mesh)).find((h) => h.object.userData.e > 0.5);
    return hit ? panels.find((p) => p.mesh === hit.object) : null;
  }

  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY };
    moved = 0;
    canvas.setPointerCapture(e.pointerId);
    start();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) {
      canvas.style.cursor = e.pointerType === "mouse" && pick(e) ? "pointer" : "grab";
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    moved += Math.abs(dx) + Math.abs(dy);
    if (e.pointerType === "mouse") {
      off -= dy * 0.008;
      if (dy !== 0) setDirection(dy < 0 ? 1 : -1);
      speed = clamp(speed * 0.5 - dy * 0.24, -4, 4);
    }
    yawTarget = clamp(yawTarget + dx * 0.006, -0.9, 0.9);
  });
  const release = (e) => {
    if (drag && moved < 8 && e.type === "pointerup") {
      const hit = pick(e);
      if (hit) {
        const item = items[hit.index];
        if (onOpenFallback) {
          paused = true;
          stop();
          onOpenFallback(item, hit.index);
        } else if (item.tile) {
          item.tile.click();
        }
      }
    }
    drag = null;
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  return { updateItems };
}
