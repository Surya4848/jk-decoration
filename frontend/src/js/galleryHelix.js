import * as THREE from "three";

const PANEL_COUNT = 12;
const LOOP_DURATION = 18;

function createPanelCanvas(tile, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const colors = tile.style.background.match(/#[\da-f]{3,8}\b|rgba?\([^)]+\)/gi) || [];
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, colors[0] || "#f3e3b3");
  gradient.addColorStop(1, colors[1] || "#7a1c24");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

function setTextureColorSpace(texture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
}

function createTextures(tile) {
  const sharpCanvas = createPanelCanvas(tile, 512, 288);
  const blurCanvas = createPanelCanvas(tile, 64, 36);
  const sharp = new THREE.CanvasTexture(sharpCanvas.canvas);
  const blur = new THREE.CanvasTexture(blurCanvas.canvas);
  setTextureColorSpace(sharp);
  setTextureColorSpace(blur);

  const updateTextures = (media) => {
    try {
      sharpCanvas.context.drawImage(media, 0, 0, 512, 288);
      blurCanvas.context.drawImage(media, 0, 0, 64, 36);
      sharp.needsUpdate = true;
      blur.needsUpdate = true;
    } catch (error) {
      window.console.warn("Could not load a gallery image into the 3D preview.", error);
    }
  };

  const image = tile.querySelector("img");
  if (image) {
    if (image.complete && image.naturalWidth) updateTextures(image);
    else image.addEventListener("load", () => updateTextures(image), { once: true });
  }

  const video = tile.querySelector("video");
  if (video) {
    if (video.readyState >= window.HTMLMediaElement.HAVE_CURRENT_DATA) updateTextures(video);
    else video.addEventListener("loadeddata", () => updateTextures(video), { once: true });
  }

  return { sharp, blur };
}

function nearestFrontPanel(panels, yaw, azimuth) {
  return panels.reduce((bestIndex, panel, index) => {
    const facing = Math.cos(panel.angle + yaw - azimuth);
    return facing > Math.cos(panels[bestIndex].angle + yaw - azimuth) ? index : bestIndex;
  }, 0);
}

export function initGalleryHelix(container, tiles, onSelect) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    container.classList.add("is-fallback");
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (error) {
    window.console.error("The 3D gallery could not start; showing the static gallery instead.", error);
    container.classList.add("is-fallback");
    return;
  }

  const canvas = renderer.domElement;
  canvas.className = "gallery-helix-canvas";
  canvas.setAttribute("role", "group");
  canvas.setAttribute("aria-label", "3D photo gallery. Drag to rotate. Use the arrow keys to choose a photo and Enter to view it.");
  canvas.tabIndex = 0;
  container.prepend(canvas);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xffffff, 9, 17);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 300);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d4e6, 0.75));
  const directionalLight = new THREE.DirectionalLight(0xffffff, 0.5);
  directionalLight.position.set(2, 4, 5);
  scene.add(directionalLight);

  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 128;
  shadowCanvas.height = 128;
  const shadowContext = shadowCanvas.getContext("2d");
  const shadowGradient = shadowContext.createRadialGradient(64, 64, 0, 64, 64, 64);
  shadowGradient.addColorStop(0, "rgba(60,50,90,.22)");
  shadowGradient.addColorStop(1, "rgba(60,50,90,0)");
  shadowContext.fillStyle = shadowGradient;
  shadowContext.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadowCanvas),
      transparent: true,
      depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -3.4;
  scene.add(shadow);

  const root = new THREE.Group();
  scene.add(root);
  const panels = [];
  const count = Math.min(PANEL_COUNT, tiles.length);
  tiles.slice(0, count).forEach((tile, index) => {
    const textures = createTextures(tile);
    const width = 2.3;
    const height = 1.294;
    const radius = 3.2;
    const geometry = new THREE.CylinderGeometry(radius, radius, height, 28, 1, true, -width / radius / 2, width / radius);
    geometry.translate(0, 0, -radius);
    const createMesh = (map, options) => new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        map,
        side: THREE.DoubleSide,
        roughness: 0.4,
        metalness: 0,
        ...options,
      })
    );
    const blur = createMesh(textures.blur, { transparent: true });
    const sharp = createMesh(textures.sharp, {
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    blur.renderOrder = 0;
    sharp.renderOrder = 1;
    const group = new THREE.Group();
    group.add(blur, sharp);
    root.add(group);
    panels.push({
      group,
      blur,
      sharp,
      index,
      radius,
      angle: index * 0.5,
      y: (index - (count - 1) / 2) * 0.32,
    });
  });

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let offset = 0;
  let velocity = 0;
  let yaw = 0;
  let previousTime = 0;
  let pointerStart = null;
  let selectedIndex = 0;
  let animationFrame = 0;
  let visible = true;

  function resize() {
    const { width, height } = container.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function hitTest(event) {
    const bounds = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(root.children, true)[0];
    if (!hit) return null;
    const panel = hit.object.parent;
    return Number.isInteger(panel.userData.index) ? panel.userData.index : null;
  }

  function select(index, time = window.performance.now() / 1000) {
    selectedIndex = (index + count) % count;
    const targetOffset = 1 - 1.2 / 8.68;
    const laps = Math.round(selectedIndex / count + time * 0.05 + offset * 0.08 - targetOffset);
    offset = (targetOffset + laps - selectedIndex / count - time * 0.05) / 0.08;
    velocity = 0;
    canvas.setAttribute("aria-label", `Selected photo ${selectedIndex + 1} of ${count}. Drag to rotate, use the arrow keys to choose another photo, or press Enter to view it.`);
  }

  function handlePointerDown(event) {
    if (event.button !== 0) return;
    pointerStart = { x: event.clientX, y: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event) {
    if (!pointerStart) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    pointerStart.x = event.clientX;
    pointerStart.y = event.clientY;
    if (Math.abs(dx) + Math.abs(dy) > 2) pointerStart.moved = true;
    offset -= dy * 0.008;
    yaw += dx * 0.006;
    velocity = Math.max(-4, Math.min(4, velocity * 0.5 - dy * 0.24));
  }

  function handlePointerUp(event) {
    if (!pointerStart) return;
    const moved = pointerStart.moved;
    pointerStart = null;
    if (!moved) {
      const hitIndex = hitTest(event);
      if (hitIndex !== null) {
        selectedIndex = hitIndex;
        onSelect(hitIndex);
      }
    }
  }

  function handleWheel(event) {
    offset += event.deltaY * 0.002;
    velocity = Math.max(-4, Math.min(4, velocity + event.deltaY * 0.004));
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      select(selectedIndex + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      select(selectedIndex - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(selectedIndex);
    }
  }

  function tick(timeMs) {
    animationFrame = window.requestAnimationFrame(tick);
    if (!visible || document.hidden) return;

    const time = timeMs / 1000;
    const delta = Math.min(0.05, previousTime ? time - previousTime : 0);
    previousTime = time;
    if (!pointerStart) offset += velocity * delta;
    velocity *= Math.pow(pointerStart ? 0.002 : 0.04, delta);
    root.rotation.y = yaw;
    root.rotation.x = Math.max(-0.3, Math.min(0.3, velocity * 0.03));

    const azimuth = Math.sin(time * 0.15) * 0.12;
    const distance = (10.8 + 2.2 * Math.sin(time * 0.25)) * Math.max(1, 1.6 / camera.aspect);
    scene.fog.near = distance - 1.5;
    scene.fog.far = distance + 7;
    camera.position.set(distance * Math.sin(azimuth), 0.5 + 0.5 * Math.sin(time * 0.1), distance * Math.cos(azimuth));
    camera.lookAt(0, 0, 0);

    panels.forEach((panel) => {
      const progress = (((panel.index / count + time / LOOP_DURATION + offset * 0.08) % 1) + 1) % 1;
      const angle = -1.2 + 8.68 * (1 - progress);
      const y = 2.4 - 4.8 * progress;
      const edgeFade = Math.min(1, progress * 14) * Math.min(1, (1 - progress) * 14);
      panel.group.position.set(
        panel.radius * Math.sin(angle),
        y + Math.sin(time * 0.9 + panel.index) * 0.05,
        panel.radius * Math.cos(angle)
      );
      panel.group.scale.setScalar(0.35 + 0.65 * edgeFade);
      panel.group.rotation.set(0.05 * Math.sin(time * 0.5 + panel.index), angle, -0.07);
      const facing = Math.min(1, Math.max(0, (Math.cos(angle + yaw - azimuth) - 0.1) / 0.6));
      panel.blur.material.opacity = edgeFade;
      panel.sharp.material.opacity = facing * edgeFade;
      panel.sharp.visible = facing > 0.01;
    });

    const frontIndex = nearestFrontPanel(panels, yaw, azimuth);
    if (document.activeElement === canvas && !pointerStart) selectedIndex = frontIndex;
    renderer.render(scene, camera);
  }

  const resizeObserver = new window.ResizeObserver(resize);
  resizeObserver.observe(container);
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) resize();
  });
  visibilityObserver.observe(container);
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("pointercancel", () => { pointerStart = null; });
  canvas.addEventListener("wheel", handleWheel, { passive: true });
  canvas.addEventListener("keydown", handleKeyDown);
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", () => { canvas.style.cursor = "grabbing"; });
  canvas.addEventListener("pointerup", () => { canvas.style.cursor = "grab"; });
  resize();
  animationFrame = window.requestAnimationFrame(tick);

  return () => {
    window.cancelAnimationFrame(animationFrame);
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
    renderer.dispose();
    panels.forEach((panel) => {
      panel.group.traverse((object) => {
        if (object.isMesh) {
          object.geometry.dispose();
          object.material.dispose();
          object.material.map?.dispose();
        }
      });
    });
  };
}
