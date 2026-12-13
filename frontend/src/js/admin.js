import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./offline.js";
import { getMediaRecord } from "./mediaDb.js";
import {
  addCategoryItem,
  addInquiry,
  addReview,
  createCategory,
  deleteCategory,
  deleteInquiry,
  deleteReview,
  exportAllData,
  getAllReviews,
  getCategories,
  getCategoryById,
  getInquiries,
  getSettings,
  hydrateAdminStore,
  importAllData,
  isBackendOnline,
  removeCategoryItem,
  reorderCategories,
  resetAllData,
  resetReviewPrompt,
  saveSettings,
  updateCategoryItem,
  clearHeroMedia,
  clearOwnerPhoto,
  uploadHeroMedia,
  uploadOwnerPhoto,
  updateCategoryCover,
  updateInquiryStatus,
} from "./store.js";
import {
  initializeAdminAuth,
  logoutAdmin,
  updateAdminProfile,
} from "./adminAuth.js";
import { getSafeWebUrl, openWhatsApp, parseWhatsAppUrl } from "./utils.js";
import {
  applyDesignTheme,
  loadGoogleFont,
  normalizeFontFamily,
  normalizeThemeColor,
} from "./theme.js";

const toastEl = document.getElementById("adm-toast");
const shellEl = document.getElementById("adm-shell");
const sideEl = document.getElementById("adm-side");
const backdropEl = document.getElementById("adm-backdrop");
const menuBtn = document.getElementById("adm-menu-toggle");

let toastTimer = null;
let activeTab = "overview";
let activeSettingsSection = "owner";
let activeCategoryId = null;
let editingCategoryItemId = null;
let adminProfile = null;
let pendingProfileLogoDataUrl;
let locationMap = null;
let locationMarker = null;
const pendingPreviewUrls = new Map();
const autoCroppedUploadFiles = new Map();
const manuallyCroppedUploadFiles = new Map();
const pendingCropVersions = new Map();

function notify(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearInterval(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

function isDesktop() {
  return window.innerWidth >= 860;
}

function closeMobileDrawer() {
  sideEl.classList.remove("open");
  backdropEl.classList.remove("open");
  menuBtn.setAttribute("aria-expanded", "false");
}

function toggleMenu() {
  if (isDesktop()) {
    const collapsed = shellEl.classList.toggle("collapsed");
    menuBtn.setAttribute("aria-expanded", String(!collapsed));
    return;
  }
  const open = sideEl.classList.toggle("open");
  backdropEl.classList.toggle("open", open);
  menuBtn.setAttribute("aria-expanded", String(open));
}

function mediaRatioCss(value) {
  const allowed = ["16:9", "4:3", "3:2", "1:1", "9:16"];
  return allowed.includes(value) ? value.replace(":", " / ") : "";
}

function applyPreviewSizing(container, aspectRatio, objectFit) {
  const ratio = mediaRatioCss(aspectRatio);
  const media = container.querySelector("img, video");
  if (ratio) {
    const [width, height] = aspectRatio.split(":").map(Number);
    container.style.aspectRatio = ratio;
    container.style.width = `min(100%, ${Math.min(320, (240 * width) / height)}px)`;
  } else if (media) {
    const isVideo = media.tagName === "VIDEO";
    const width = isVideo ? media.videoWidth : media.naturalWidth;
    const height = isVideo ? media.videoHeight : media.naturalHeight;
    if (width && height) {
      const naturalRatio = width / height;
      container.style.aspectRatio = `${width} / ${height}`;
      container.style.width = `min(100%, ${Math.min(320, 240 * naturalRatio)}px)`;
    } else {
      container.style.removeProperty("aspect-ratio");
      container.style.removeProperty("width");
    }
  } else {
    container.style.removeProperty("aspect-ratio");
    container.style.removeProperty("width");
  }
  container.querySelectorAll("img, video").forEach((media) => {
    media.style.objectFit = objectFit === "contain" ? "contain" : "cover";
  });
}

function syncAspectRatioPickers() {
  document.querySelectorAll(".adm-ratio-picker[data-ratio-select]").forEach((picker) => {
    const select = document.getElementById(picker.dataset.ratioSelect);
    picker.querySelectorAll(".adm-ratio-choice").forEach((choice) => {
      choice.setAttribute("aria-pressed", String(choice.dataset.value === select.value));
    });
  });
}

function initAspectRatioPickers() {
  document.querySelectorAll(".adm-ratio-picker[data-ratio-select]").forEach((picker) => {
    const select = document.getElementById(picker.dataset.ratioSelect);
    Array.from(select.options).forEach((option) => {
      if (["4:3", "3:2", "1:1", "9:16"].includes(option.value)) return;

      const choice = document.createElement("button");
      choice.type = "button";
      choice.className = "adm-ratio-choice";
      choice.dataset.value = option.value;
      choice.setAttribute("aria-label", option.textContent);

      const ratioParts = ["auto", "free"].includes(option.value)
        ? [4, 3]
        : option.value.split(":").map(Number);
      const scale = Math.min(42 / ratioParts[0], 28 / ratioParts[1]);
      const shape = document.createElement("span");
      shape.className = "adm-ratio-shape";
      shape.setAttribute("aria-hidden", "true");
      shape.style.width = `${ratioParts[0] * scale}px`;
      shape.style.height = `${ratioParts[1] * scale}px`;

      const label = document.createElement("span");
      label.className = "adm-ratio-label";
      label.textContent = option.value === "auto"
        ? "Original"
        : option.value === "free"
          ? "Free crop"
          : option.value;

      choice.append(shape, label);
      choice.addEventListener("click", () => {
        select.value = option.value;
        const changeEvent = new select.ownerDocument.defaultView.Event("change", { bubbles: true });
        select.dispatchEvent(changeEvent);
      });
      picker.appendChild(choice);
    });
    select.hidden = true;
    select.addEventListener("change", syncAspectRatioPickers);
  });
  syncAspectRatioPickers();
}

function cropAspectRatio(value) {
  if (!mediaRatioCss(value)) return null;
  const [width, height] = value.split(":").map(Number);
  return width / height;
}

function finishCropSession(result) {
  const dialog = document.getElementById("adm-image-crop-dialog");
  const session = dialog.cropSession;
  if (!session) return;
  dialog.cropSession = null;
  URL.revokeObjectURL(session.url);
  dialog.close();
  session.resolve(result);
}

function updateCropSelection(session, point) {
  const { start, bounds, ratio } = session;
  const deltaX = point.x - start.x;
  const deltaY = point.y - start.y;
  const directionX = deltaX < 0 ? -1 : 1;
  const directionY = deltaY < 0 ? -1 : 1;
  let width = Math.min(Math.abs(deltaX), directionX > 0 ? bounds.width - start.x : start.x);
  let height = Math.min(Math.abs(deltaY), directionY > 0 ? bounds.height - start.y : start.y);
  if (ratio) {
    width = Math.min(width, height * ratio);
    height = width / ratio;
  }
  const selection = {
    left: directionX < 0 ? start.x - width : start.x,
    top: directionY < 0 ? start.y - height : start.y,
    width,
    height,
  };
  session.selection = selection;
  showCropSelection(selection);
}

function showCropSelection(selection) {
  const box = document.getElementById("adm-crop-selection");
  const stage = document.getElementById("adm-crop-stage");
  const imageBounds = document.getElementById("adm-crop-image").getBoundingClientRect();
  const stageWidth = imageBounds.width;
  const stageHeight = imageBounds.height;
  box.hidden = selection.width < 2 || selection.height < 2;
  box.style.left = `${selection.left}px`;
  box.style.top = `${selection.top}px`;
  box.style.width = `${selection.width}px`;
  box.style.height = `${selection.height}px`;

  const right = selection.left + selection.width;
  const bottom = selection.top + selection.height;
  const areas = [
    { left: 0, top: 0, width: stageWidth, height: selection.top },
    { left: 0, top: bottom, width: stageWidth, height: stageHeight - bottom },
    { left: 0, top: selection.top, width: selection.left, height: selection.height },
    { left: right, top: selection.top, width: stageWidth - right, height: selection.height },
  ];
  stage.querySelectorAll(".adm-crop-blur").forEach((blur, index) => {
    blur.hidden = box.hidden;
    Object.assign(blur.style, {
      left: `${areas[index].left}px`,
      top: `${areas[index].top}px`,
      width: `${Math.max(0, areas[index].width)}px`,
      height: `${Math.max(0, areas[index].height)}px`,
    });
  });
}

function cropImageFile(file, image, selection, imageBounds) {
  const sourceX = Math.max(0, Math.round((selection.left * image.naturalWidth) / imageBounds.width));
  const sourceY = Math.max(0, Math.round((selection.top * image.naturalHeight) / imageBounds.height));
  const sourceWidth = Math.min(
    image.naturalWidth - sourceX,
    Math.max(1, Math.round((selection.width * image.naturalWidth) / imageBounds.width))
  );
  const sourceHeight = Math.min(
    image.naturalHeight - sourceY,
    Math.max(1, Math.round((selection.height * image.naturalHeight) / imageBounds.height))
  );
  const canvas = document.createElement("canvas");
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not prepare the crop.");
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    sourceWidth,
    sourceHeight
  );
  const outputType = ["image/jpeg", "image/png", "image/webp"].includes(file.type)
    ? file.type
    : "image/png";
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Your browser could not create the cropped picture."));
        return;
      }
      const extension = blob.type === "image/jpeg"
        ? "jpg"
        : blob.type === "image/webp"
          ? "webp"
          : "png";
      const baseName = file.name.replace(/\.[^.]+$/, "");
      resolve(new document.defaultView.File([blob], `${baseName}-cropped.${extension}`, {
        type: blob.type,
        lastModified: Date.now(),
      }));
    }, outputType);
  });
}

function centerCropFileToRatio(file, ratio) {
  const image = new document.defaultView.Image();
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    image.onload = async () => {
      try {
        const bounds = { width: image.naturalWidth, height: image.naturalHeight };
        let width = bounds.width;
        let height = bounds.height;
        let left = 0;
        let top = 0;
        if (width / height > ratio) {
          width = Math.round(height * ratio);
          left = Math.round((bounds.width - width) / 2);
        } else {
          height = Math.round(width / ratio);
          top = Math.round((bounds.height - height) / 2);
        }
        resolve(await cropImageFile(file, image, { left, top, width, height }, bounds));
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read the selected picture."));
    };
    image.src = url;
  });
}

function openImageCropDialog(file, aspectRatio) {
  const dialog = document.getElementById("adm-image-crop-dialog");
  const image = document.getElementById("adm-crop-image");
  const stage = document.getElementById("adm-crop-stage");
  const selectionBox = document.getElementById("adm-crop-selection");
  const applyButton = document.getElementById("adm-crop-apply");
  const url = URL.createObjectURL(file);
  selectionBox.hidden = true;
  applyButton.disabled = true;
  return new Promise((resolve) => {
    const session = {
      file,
      image,
      stage,
      ratio: cropAspectRatio(aspectRatio),
      url,
      resolve,
      selection: null,
    };
    dialog.cropSession = session;
    image.onload = () => {
      if (aspectRatio === "auto") session.ratio = image.naturalWidth / image.naturalHeight;
      const bounds = image.getBoundingClientRect();
      session.bounds = { width: bounds.width, height: bounds.height };
      const ratio = session.ratio || image.naturalWidth / image.naturalHeight;
      let width = bounds.width;
      let height = bounds.height;
      if (width / height > ratio) {
        width = height * ratio;
      } else {
        height = width / ratio;
      }
      if (aspectRatio === "free") {
        width *= 0.9;
        height *= 0.9;
      }
      session.selection = {
        left: (bounds.width - width) / 2,
        top: (bounds.height - height) / 2,
        width,
        height,
      };
      showCropSelection(session.selection);
      applyButton.disabled = false;
    };
    image.onerror = () => {
      notify("Could not open this picture for cropping.");
      finishCropSession(null);
    };
    image.src = url;
    dialog.showModal();
  });
}

function bindImageCropDialog() {
  const dialog = document.getElementById("adm-image-crop-dialog");
  const stage = document.getElementById("adm-crop-stage");
  const image = document.getElementById("adm-crop-image");

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    finishCropSession(null);
  });

  stage.addEventListener("pointerdown", (event) => {
    const session = dialog.cropSession;
    if (!session || image.complete === false || event.button !== 0) return;
    const bounds = image.getBoundingClientRect();
    const x = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const y = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
    session.bounds = { width: bounds.width, height: bounds.height };
    const selection = session.selection;
    if (
      selection
      && x >= selection.left
      && x <= selection.left + selection.width
      && y >= selection.top
      && y <= selection.top + selection.height
    ) {
      session.moveStart = { x, y, ...selection };
      stage.setPointerCapture(event.pointerId);
      return;
    }
    session.moveStart = null;
    session.start = { x, y };
    session.selection = null;
    updateCropSelection(session, { x, y });
    stage.setPointerCapture(event.pointerId);
  });

  stage.addEventListener("pointermove", (event) => {
    const session = dialog.cropSession;
    if (!session || !stage.hasPointerCapture(event.pointerId)) return;
    const bounds = image.getBoundingClientRect();
    if (session.moveStart) {
      const { moveStart } = session;
      const selection = {
        left: Math.max(0, Math.min(bounds.width - moveStart.width, moveStart.left + event.clientX - bounds.left - moveStart.x)),
        top: Math.max(0, Math.min(bounds.height - moveStart.height, moveStart.top + event.clientY - bounds.top - moveStart.y)),
        width: moveStart.width,
        height: moveStart.height,
      };
      session.selection = selection;
      showCropSelection(selection);
      return;
    }
    if (!session.start) return;
    updateCropSelection(session, {
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    });
  });

  stage.addEventListener("pointerup", () => {
    if (dialog.cropSession) {
      dialog.cropSession.start = null;
      dialog.cropSession.moveStart = null;
    }
  });

  document.getElementById("adm-crop-cancel").addEventListener("click", () => {
    finishCropSession(null);
  });

  document.getElementById("adm-crop-apply").addEventListener("click", async () => {
    const session = dialog.cropSession;
    if (!session) return;
    if (!session.selection || session.selection.width < 8 || session.selection.height < 8) {
      notify("Drag over the picture to choose the crop area.");
      return;
    }
    try {
      const croppedFile = await cropImageFile(
        session.file,
        session.image,
        session.selection,
        session.bounds
      );
      finishCropSession(croppedFile);
    } catch (error) {
      notify(`Could not crop picture: ${error.message}`);
    }
  });
}

function setPendingPreviewUrl(inputId, file) {
  const previousUrl = pendingPreviewUrls.get(inputId);
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  const nextUrl = URL.createObjectURL(file);
  pendingPreviewUrls.set(inputId, nextUrl);
  return nextUrl;
}

function clearPendingUpload(inputId) {
  const previewUrl = pendingPreviewUrls.get(inputId);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  pendingPreviewUrls.delete(inputId);
  autoCroppedUploadFiles.delete(inputId);
  manuallyCroppedUploadFiles.delete(inputId);
  pendingCropVersions.set(inputId, (pendingCropVersions.get(inputId) || 0) + 1);
}

function getPendingUpload(inputId) {
  return manuallyCroppedUploadFiles.get(inputId)
    || autoCroppedUploadFiles.get(inputId)
    || document.getElementById(inputId).files?.[0]
    || null;
}

function removePendingUpload(inputId) {
  if (inputId === "cat-media") {
    clearCategoryPreview();
  } else if (inputId === "cat-det-cover-input") {
    clearCategoryCoverPreview();
  } else if (inputId === "set-hero-video") {
    clearHeroMediaPreview();
  } else {
    document.getElementById(inputId).value = "";
    clearPendingUpload(inputId);
    document.getElementById("item-preview-wrap").hidden = true;
    document.getElementById("item-preview").innerHTML = "";
  }
}

function selectedAspectRatio(selectId) {
  const ratio = document.getElementById(selectId).value;
  return ratio === "free" ? "auto" : ratio;
}

function renderPendingUploadPreview(container, inputId, file, aspectId, fitId, cropSource = file) {
  const mediaType = file.type.startsWith("video/") ? "video" : "image";
  const url = setPendingPreviewUrl(inputId, file);
  const onCrop = mediaType === "image"
    ? async () => {
      try {
        const crop = await openImageCropDialog(
          cropSource,
          document.getElementById(aspectId).value
        );
        if (!crop) return;
        pendingCropVersions.set(inputId, (pendingCropVersions.get(inputId) || 0) + 1);
        autoCroppedUploadFiles.delete(inputId);
        manuallyCroppedUploadFiles.set(inputId, crop);
        renderPendingUploadPreview(container, inputId, crop, aspectId, fitId, cropSource);
      } catch (error) {
        notify(`Could not crop picture: ${error.message}`);
      }
    }
    : null;
  renderMediaPreview(
    container,
    url,
    mediaType,
    mediaType === "video",
    document.getElementById(aspectId).value,
    document.getElementById(fitId).value,
    onCrop,
    () => removePendingUpload(inputId)
  );
}

function updatePendingAspectCrop(inputId, container, aspectId, fitId) {
  const input = document.getElementById(inputId);
  const file = input.files?.[0];
  if (!file) return;
  if (input.files.length > 1) {
    const mediaType = file.type.startsWith("video/") ? "video" : "image";
    const url = setPendingPreviewUrl(inputId, file);
    renderMediaPreview(
      container,
      url,
      mediaType,
      mediaType === "video",
      document.getElementById(aspectId).value,
      document.getElementById(fitId).value
    );
    return;
  }
  const version = (pendingCropVersions.get(inputId) || 0) + 1;
  pendingCropVersions.set(inputId, version);
  autoCroppedUploadFiles.delete(inputId);
  manuallyCroppedUploadFiles.delete(inputId);
  renderPendingUploadPreview(container, inputId, file, aspectId, fitId, file);

  const selectedRatio = document.getElementById(aspectId).value;
  if (selectedRatio === "free" && file.type.startsWith("image/")) {
    openImageCropDialog(file, selectedRatio).then((croppedFile) => {
      if (!croppedFile || pendingCropVersions.get(inputId) !== version) return;
      manuallyCroppedUploadFiles.set(inputId, croppedFile);
      renderPendingUploadPreview(container, inputId, croppedFile, aspectId, fitId, file);
    }).catch((error) => {
      notify(`Could not crop picture: ${error.message}`);
    });
    return;
  }

  const ratio = cropAspectRatio(selectedRatio);
  if (!ratio || !file.type.startsWith("image/")) return;
  centerCropFileToRatio(file, ratio).then((croppedFile) => {
    if (pendingCropVersions.get(inputId) !== version) return;
    autoCroppedUploadFiles.set(inputId, croppedFile);
    renderPendingUploadPreview(container, inputId, croppedFile, aspectId, fitId, file);
  }).catch((error) => {
    if (pendingCropVersions.get(inputId) === version) {
      notify(`Could not resize picture: ${error.message}`);
    }
  });
}

function renderMediaPreview(
  container,
  url,
  mediaType,
  controls = false,
  aspectRatio = "auto",
  objectFit = "cover",
  onCrop = null,
  onRemove = null
) {
  container.innerHTML = "";
  if (!url) return;
  applyPreviewSizing(container, aspectRatio, objectFit);
  if (mediaType === "video") {
    const vid = document.createElement("video");
    vid.controls = controls;
    vid.muted = !controls;
    vid.playsInline = true;
    vid.style.objectFit = objectFit === "contain" ? "contain" : "cover";
    if (!controls) {
      vid.autoplay = true;
      vid.loop = true;
    }
    vid.addEventListener("loadedmetadata", () => {
      applyPreviewSizing(container, aspectRatio, objectFit);
    }, { once: true });
    vid.src = url;
    container.appendChild(vid);
    if (onRemove) appendPreviewRemoveButton(container, onRemove);
  } else {
    const img = document.createElement("img");
    img.alt = "Uploaded media";
    img.style.objectFit = objectFit === "contain" ? "contain" : "cover";
    img.addEventListener("load", () => {
      applyPreviewSizing(container, aspectRatio, objectFit);
    }, { once: true });
    img.src = url;
    container.appendChild(img);
    if (onCrop) {
      const cropButton = document.createElement("button");
      cropButton.type = "button";
      cropButton.className = "adm-preview-crop";
      cropButton.textContent = "Crop";
      cropButton.setAttribute("aria-label", "Crop uploaded picture");
      cropButton.addEventListener("click", onCrop);
      container.appendChild(cropButton);
    }
    if (onRemove) appendPreviewRemoveButton(container, onRemove);
  }
}

function appendPreviewRemoveButton(container, onRemove) {
  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "adm-preview-remove";
  removeButton.textContent = "\u00d7";
  removeButton.setAttribute("aria-label", "Remove selected upload");
  removeButton.addEventListener("click", onRemove);
  container.appendChild(removeButton);
}

async function mountMedia(container, mediaRef, fallbackColors, controls = false, aspectRatio = "auto", objectFit = "cover") {
  container.style.background = `linear-gradient(135deg, ${fallbackColors[0]}, ${fallbackColors[1]})`;
  if (mediaRef?.url) {
    renderMediaPreview(container, mediaRef.url, mediaRef.mediaType || "image", controls, aspectRatio, objectFit);
    return;
  }
  if (mediaRef?.id) {
    const rec = await getMediaRecord(mediaRef.id);
    if (rec) {
      renderMediaPreview(container, rec.url, rec.mediaType, controls, aspectRatio, objectFit);
    }
  }
}

function renderAdminIdentity() {
  const s = getSettings();
  const brand = s.brandName || "Jk.orchid";
  const fullBrand = s.brandTag ? `${brand} ${s.brandTag}` : brand;
  const name = adminProfile?.name || s.adminName || "Admin";

  document.title = `Admin Panel – ${fullBrand}`;
  document.getElementById("adm-brand-display").textContent = brand;
  document.getElementById("adm-name-display").textContent = name;
  document.getElementById("ov-admin-name").textContent = name;
  const logo = document.getElementById("adm-top-profile-logo");
  if (adminProfile?.logoDataUrl) {
    logo.src = adminProfile.logoDataUrl;
    logo.hidden = false;
  } else {
    logo.removeAttribute("src");
    logo.hidden = true;
  }
  const noteEl = document.querySelector(".adm-note");
  if (noteEl) {
    noteEl.textContent = isBackendOnline()
      ? "Connected to backend API (uploads & data saved on server)."
      : "Backend offline: saving locally in browser storage.";
  }
}

function getVisibleCategories() {
  const query = document.getElementById("adm-search-input").value.trim().toLocaleLowerCase();
  return getCategories().filter((category) =>
    !query || category.title.toLocaleLowerCase().includes(query)
  );
}

function renderSearchResults() {
  const input = document.getElementById("adm-search-input");
  const results = document.getElementById("adm-search-results");
  const query = input.value.trim().toLocaleLowerCase();
  results.replaceChildren();

  if (!query) {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    return;
  }

  const matches = getCategories().filter((category) =>
    category.title.toLocaleLowerCase().includes(query)
  );
  if (!matches.length) {
    const empty = document.createElement("div");
    empty.className = "adm-search-empty";
    empty.setAttribute("role", "option");
    empty.setAttribute("aria-disabled", "true");
    empty.textContent = "No matching decorations.";
    results.appendChild(empty);
  } else {
    matches.forEach((category) => {
      const result = document.createElement("button");
      result.type = "button";
      result.className = "adm-search-result";
      result.setAttribute("role", "option");
      result.setAttribute("aria-selected", "false");
      const title = document.createElement("span");
      title.textContent = category.title;
      const count = document.createElement("span");
      count.className = "adm-cat-pill";
      count.textContent = `${(category.items || []).length} items`;
      result.append(title, count);
      result.addEventListener("click", () => {
        input.value = "";
        renderSearchResults();
        renderCategories();
        openCategoryDetail(category.id);
      });
      results.appendChild(result);
    });
  }

  results.hidden = false;
  input.setAttribute("aria-expanded", "true");
}

function switchTab(tabId) {
  activeTab = tabId;
  if (tabId !== "category-detail") {
    activeCategoryId = null;
  }
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === (tabId === "category-detail" ? "categories" : tabId));
  });
  document.querySelectorAll(".adm-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
  if (tabId === "settings" && activeSettingsSection === "location") initializeLocationPicker();
  if (!isDesktop()) {
    closeMobileDrawer();
  }
}

function switchSettingsSection(sectionId, focusButton = false) {
  const buttons = Array.from(document.querySelectorAll("[data-settings-tab]"));
  const activeButton = buttons.find((button) => button.dataset.settingsTab === sectionId);
  if (!activeButton) return;

  activeSettingsSection = sectionId;
  buttons.forEach((button) => {
    const active = button === activeButton;
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll(".adm-settings-section").forEach((section) => {
    section.hidden = section.dataset.settingsPanel !== sectionId;
  });

  if (sectionId === "location" && activeTab === "settings") initializeLocationPicker();
  if (focusButton) activeButton.focus();
}

function openCategoryDetail(categoryId) {
  const cat = getCategoryById(categoryId);
  if (!cat) return;
  activeCategoryId = categoryId;
  switchTab("category-detail");
  hideAddItemForm();
  renderCategoryDetail();
}

function hideAddItemForm() {
  const form = document.getElementById("cat-item-form");
  form.hidden = true;
  form.reset();
  editingCategoryItemId = null;
  document.getElementById("item-media-field").hidden = false;
  document.getElementById("item-media").required = true;
  document.getElementById("cat-item-form-action").textContent = "Add Item to";
  document.getElementById("cat-item-target-name").textContent =
    getCategoryById(activeCategoryId)?.title || "Category";
  document.getElementById("item-save-btn").textContent = "Save";
  syncAspectRatioPickers();
  clearPendingUpload("item-media");
  document.getElementById("item-preview-wrap").hidden = true;
  document.getElementById("item-preview").innerHTML = "";
}

function itemKeyPoints(item) {
  return Array.isArray(item.keyPoints)
    ? item.keyPoints.filter((point) => typeof point === "string").map((point) => point.trim()).filter(Boolean)
    : [];
}

function createCategoryItemEditor(cat, item, itemsGrid) {
  const form = document.createElement("form");
  form.className = "adm-item-edit-form";
  form.setAttribute("aria-label", `Edit ${item.name}`);

  const heading = document.createElement("h3");
  heading.textContent = "Edit decoration details";

  const createField = (labelText, control) => {
    const field = document.createElement("div");
    field.className = "adm-field";
    const label = document.createElement("label");
    label.htmlFor = control.id;
    label.textContent = labelText;
    field.append(label, control);
    return field;
  };

  const nameInput = document.createElement("input");
  nameInput.id = "cat-item-edit-name";
  nameInput.type = "text";
  nameInput.maxLength = 60;
  nameInput.required = true;
  nameInput.value = item.name;

  const subtitleInput = document.createElement("input");
  subtitleInput.id = "cat-item-edit-subtitle";
  subtitleInput.type = "text";
  subtitleInput.maxLength = 120;
  subtitleInput.value = item.subtitle || "";
  subtitleInput.placeholder = "Short subtitle";

  const pointsInput = document.createElement("textarea");
  pointsInput.id = "cat-item-edit-points";
  pointsInput.rows = 4;
  pointsInput.maxLength = 504;
  pointsInput.value = itemKeyPoints(item).join("\n");
  pointsInput.placeholder = "One key point per line";

  const savedAspectRatio = item.aspectRatio || "auto";
  const aspectOptions = [
    ["auto", "Original", "Original media size", [4, 3]],
    ["16:9", "16:9", "Widescreen (16:9)", [16, 9]],
    ["free", "Free crop", "Free crop (any size)", [4, 3]],
  ];
  let selectedAspectChoice = aspectOptions.some(([value]) => value === savedAspectRatio)
    ? savedAspectRatio
    : null;
  let aspectRatioToSave = savedAspectRatio;
  const aspectField = document.createElement("div");
  aspectField.className = "adm-field";
  const aspectLabel = document.createElement("span");
  aspectLabel.className = "adm-item-edit-label";
  aspectLabel.id = "cat-item-edit-aspect-label";
  aspectLabel.textContent = "Aspect ratio";
  const aspectPicker = document.createElement("div");
  aspectPicker.className = "adm-ratio-picker";
  aspectPicker.setAttribute("role", "group");
  aspectPicker.setAttribute("aria-labelledby", aspectLabel.id);
  aspectOptions.forEach(([value, label, ariaLabel, ratioParts]) => {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "adm-ratio-choice";
    choice.dataset.value = value;
    choice.setAttribute("aria-label", ariaLabel);
    choice.setAttribute("aria-pressed", String(selectedAspectChoice === value));

    const scale = Math.min(42 / ratioParts[0], 28 / ratioParts[1]);
    const shape = document.createElement("span");
    shape.className = "adm-ratio-shape";
    shape.setAttribute("aria-hidden", "true");
    shape.style.width = `${ratioParts[0] * scale}px`;
    shape.style.height = `${ratioParts[1] * scale}px`;

    const ratioLabel = document.createElement("span");
    ratioLabel.className = "adm-ratio-label";
    ratioLabel.textContent = label;
    choice.append(shape, ratioLabel);
    choice.addEventListener("click", () => {
      selectedAspectChoice = value;
      aspectRatioToSave = value === "free" ? "auto" : value;
      aspectPicker.querySelectorAll(".adm-ratio-choice").forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.value === selectedAspectChoice));
      });
      legacyAspectHint.hidden = true;
    });
    aspectPicker.appendChild(choice);
  });
  const legacyAspectHint = document.createElement("small");
  legacyAspectHint.className = "adm-item-edit-legacy-ratio";
  legacyAspectHint.textContent = `Current saved ratio (${savedAspectRatio}) remains unless you choose another.`;
  legacyAspectHint.hidden = selectedAspectChoice !== null;
  aspectField.append(aspectLabel, aspectPicker, legacyAspectHint);

  const fitSelect = document.createElement("select");
  fitSelect.id = "cat-item-edit-fit";
  fitSelect.className = "adm-select";
  [["cover", "Fill frame"], ["contain", "Show full picture"]].forEach(([value, label]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    fitSelect.appendChild(option);
  });
  fitSelect.value = item.objectFit === "contain" ? "contain" : "cover";

  const pointsHint = document.createElement("small");
  pointsHint.textContent = "Up to 5 points, one per line (100 characters each).";
  const pointsField = createField("Key points", pointsInput);
  pointsField.appendChild(pointsHint);

  const actions = document.createElement("div");
  actions.className = "adm-form-actions";
  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.className = "adm-btn adm-btn-ghost adm-btn-sm";
  cancelButton.textContent = "Cancel";
  cancelButton.addEventListener("click", () => {
    editingCategoryItemId = null;
    renderCategoryDetail();
    Array.from(itemsGrid.querySelectorAll(".adm-item-edit-button"))
      .find((button) => button.dataset.itemId === item.id)
      ?.focus();
  });

  const saveButton = document.createElement("button");
  saveButton.type = "submit";
  saveButton.className = "adm-btn adm-btn-sm";
  saveButton.textContent = "Save";
  actions.append(cancelButton, saveButton);

  form.append(
    heading,
    createField("Name", nameInput),
    createField("Subtitle", subtitleInput),
    pointsField,
    aspectField,
    createField("Picture fit", fitSelect),
    actions
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const subtitle = subtitleInput.value.trim();
    const keyPoints = pointsInput.value.split(/\r?\n/).map((point) => point.trim()).filter(Boolean);
    if (keyPoints.length > 5 || keyPoints.some((point) => point.length > 100)) {
      notify("Enter up to 5 key points, each 100 characters or fewer.");
      pointsInput.focus();
      return;
    }

    try {
      await updateCategoryItem(cat.id, item.id, {
        name,
        subtitle,
        keyPoints,
        aspectRatio: aspectRatioToSave,
        objectFit: fitSelect.value,
      });
      editingCategoryItemId = null;
      renderAll();
      Array.from(document.querySelectorAll(".adm-item-edit-button"))
        .find((button) => button.dataset.itemId === item.id)
        ?.focus();
      notify(`Updated "${name}".`);
    } catch (error) {
      notify(`Could not update decoration: ${error.message}`);
    }
  });
  return form;
}

function renderCategoryDetail() {
  const cat = getCategoryById(activeCategoryId);
  if (!cat) {
    switchTab("categories");
    return;
  }

  document.getElementById("cat-det-title").textContent = cat.title;
  document.getElementById("cat-item-target-name").textContent = cat.title;
  const items = cat.items || [];
  document.getElementById("cat-det-count").textContent =
    `${items.length} uploaded ${items.length === 1 ? "item" : "items"}`;

  const coverCurrent = document.getElementById("cat-det-cover-current");
  const coverPreview = document.getElementById("cat-det-cover-preview");
  const hasStagedCover = Boolean(getPendingUpload("cat-det-cover-input"));
  coverCurrent.hidden = hasStagedCover;
  coverPreview.hidden = !hasStagedCover;
  if (!hasStagedCover) {
    coverCurrent.innerHTML = "";
    document.getElementById("cat-det-cover-aspect").value = cat.coverAspectRatio || "auto";
    document.getElementById("cat-det-cover-fit").value = cat.coverObjectFit || "cover";
    mountMedia(
      coverCurrent,
      { url: cat.coverMediaUrl, id: cat.coverMediaId, mediaType: cat.coverMediaType },
      cat.colors,
      false,
      cat.coverAspectRatio || "auto",
      cat.coverObjectFit || "cover"
    );
    syncAspectRatioPickers();
  }

  const itemsGrid = document.getElementById("cat-det-items");
  itemsGrid.innerHTML = "";

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "adm-card adm-empty";
    empty.textContent = `No photos or videos in "${cat.title}" yet. Click "+ Add" above to upload one.`;
    itemsGrid.appendChild(empty);
    return;
  }

  items.forEach((item) => {
    const card = document.createElement("div");
    card.className = "adm-cat-card";

    const mediaBox = document.createElement("div");
    mediaBox.className = "adm-swatch";
    const itemMedia = Array.isArray(item.media) && item.media.length ? item.media[0] : item;
    mountMedia(
      mediaBox,
      {
        url: itemMedia.mediaUrl || itemMedia.url,
        id: itemMedia.mediaId || itemMedia.id,
        mediaType: itemMedia.mediaType,
      },
      cat.colors,
      itemMedia.mediaType === "video",
      item.aspectRatio || "auto",
      item.objectFit || "cover"
    );

    const body = document.createElement("div");
    body.className = "adm-cat-body";

    const title = document.createElement("strong");
    title.textContent = item.name;

    const meta = document.createElement("span");
    meta.className = "adm-item-meta";
    const mediaCount = Array.isArray(item.media) && item.media.length ? item.media.length : 1;
    meta.textContent = mediaCount === 1
      ? itemMedia.mediaType === "video" ? "1 video" : "1 photo"
      : `${mediaCount} photos/videos`;

    const actions = document.createElement("div");
    actions.className = "adm-item-actions";

    if (editingCategoryItemId === item.id) {
      body.appendChild(createCategoryItemEditor(cat, item, itemsGrid));
    } else {
      body.appendChild(title);
      if (item.subtitle) {
        const subtitle = document.createElement("p");
        subtitle.className = "adm-item-subtitle";
        subtitle.textContent = item.subtitle;
        body.appendChild(subtitle);
      }

      const keyPoints = itemKeyPoints(item);
      if (keyPoints.length) {
        const pointsList = document.createElement("ul");
        pointsList.className = "adm-item-key-points";
        keyPoints.forEach((point) => {
          const pointElement = document.createElement("li");
          pointElement.textContent = point;
          pointsList.appendChild(pointElement);
        });
        body.appendChild(pointsList);
      }

      const editButton = document.createElement("button");
      editButton.type = "button";
      editButton.className = "adm-btn adm-btn-ghost adm-btn-sm adm-item-edit-button";
      editButton.textContent = "Edit";
      editButton.dataset.itemId = item.id;
      editButton.setAttribute("aria-label", `Edit ${item.name}`);
      editButton.addEventListener("click", () => {
        hideAddItemForm();
        editingCategoryItemId = item.id;
        renderCategoryDetail();
        itemsGrid.querySelector("#cat-item-edit-name")?.focus();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "adm-btn adm-btn-ghost adm-btn-sm";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", async () => {
        await removeCategoryItem(cat.id, item.id);
        renderAll();
        notify(`Deleted "${item.name}".`);
      });

      actions.append(editButton, delBtn);
      body.append(meta, actions);
    }
    card.append(mediaBox, body);
    itemsGrid.appendChild(card);
  });
}

function renderOverview() {
  const inquiries = getInquiries();
  const categories = getCategories();
  const reviews = getAllReviews();
  const settings = getSettings();

  const newCount = inquiries.filter((i) => i.status === "New").length;
  const avg = reviews.length
    ? (reviews.reduce((sum, r) => sum + Number(r.r || 5), 0) / reviews.length).toFixed(1)
    : "0.0";

  document.getElementById("kpi-inquiries").textContent = String(inquiries.length);
  document.getElementById("kpi-new").textContent = `${newCount} new`;
  document.getElementById("kpi-categories").textContent = String(categories.length);
  document.getElementById("kpi-reviews").textContent = String(reviews.length);
  document.getElementById("kpi-rating").textContent = `${avg} avg rating`;
  document.getElementById("kpi-wa").textContent = settings.whatsapp;

  const recentBox = document.getElementById("ov-recent");
  recentBox.innerHTML = "";
  const recent = inquiries.slice(0, 4);
  if (!recent.length) {
    const empty = document.createElement("p");
    empty.className = "adm-empty";
    empty.textContent = "No inquiries yet. Submissions from the contact form will appear here.";
    recentBox.appendChild(empty);
    return;
  }

  const list = document.createElement("div");
  list.className = "adm-list";
  recent.forEach((item) => {
    const row = document.createElement("div");
    row.className = "adm-item";
    const top = document.createElement("div");
    top.className = "adm-item-top";

    const title = document.createElement("span");
    title.className = "adm-item-title";
    title.textContent = `${item.name} (${item.phone})`;

    const pill = document.createElement("span");
    pill.className = `adm-pill ${item.status.toLowerCase()}`;
    pill.textContent = item.status;

    top.append(title, pill);
    const meta = document.createElement("div");
    meta.className = "adm-item-meta";
    meta.textContent = `Event: ${item.date || "Not decided"}${item.message ? ` — ${item.message}` : ""}`;
    row.append(top, meta);
    list.appendChild(row);
  });
  recentBox.appendChild(list);
}

function renderInquiries() {
  const filter = document.getElementById("inq-filter").value;
  const listEl = document.getElementById("inq-list");
  listEl.innerHTML = "";

  const all = getInquiries();
  const filtered = filter === "All" ? all : all.filter((i) => i.status === filter);

  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "adm-card adm-empty";
    empty.textContent = "No matching inquiries found.";
    listEl.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const card = document.createElement("div");
    card.className = "adm-item";

    const top = document.createElement("div");
    top.className = "adm-item-top";

    const title = document.createElement("span");
    title.className = "adm-item-title";
    title.textContent = `${item.name} • ${item.phone}`;

    const pill = document.createElement("span");
    pill.className = `adm-pill ${item.status.toLowerCase()}`;
    pill.textContent = item.status;
    top.append(title, pill);

    const meta = document.createElement("div");
    meta.className = "adm-item-meta";
    const created = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "";
    meta.textContent = `Event date: ${item.date || "Not decided"}${created ? ` • Received ${created}` : ""}`;

    card.append(top, meta);

    if (item.message) {
      const msg = document.createElement("p");
      msg.textContent = item.message;
      card.appendChild(msg);
    }

    const actions = document.createElement("div");
    actions.className = "adm-item-actions";

    const statusSelect = document.createElement("select");
    statusSelect.className = "adm-select";
    statusSelect.setAttribute("aria-label", `Status for ${item.name}`);
    ["New", "Contacted", "Booked"].forEach((st) => {
      const opt = document.createElement("option");
      opt.value = st;
      opt.textContent = st;
      opt.selected = item.status === st;
      statusSelect.appendChild(opt);
    });
    statusSelect.addEventListener("change", async () => {
      await updateInquiryStatus(item.id, statusSelect.value);
      renderAll();
      notify(`Updated ${item.name} to ${statusSelect.value}.`);
    });

    const waBtn = document.createElement("button");
    waBtn.type = "button";
    waBtn.className = "adm-btn adm-btn-sm";
    waBtn.textContent = "Reply on WhatsApp";
    waBtn.addEventListener("click", () => {
      const digits = item.phone.replace(/\D/g, "");
      const target = digits.length === 10 ? `91${digits}` : digits || getSettings().whatsapp;
      const s = getSettings();
      const fullBrand = s.brandTag ? `${s.brandName} ${s.brandTag}` : s.brandName;
      openWhatsApp(
        target,
        `Namaste ${item.name}, thank you for contacting ${fullBrand} regarding your event${item.date ? ` on ${item.date}` : ""}.`
      );
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "adm-btn adm-btn-ghost adm-btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      await deleteInquiry(item.id);
      renderAll();
      notify("Inquiry removed.");
    });

    actions.append(statusSelect, waBtn, delBtn);
    card.appendChild(actions);
    listEl.appendChild(card);
  });
}

function renderCategories() {
  const listEl = document.getElementById("cat-list");
  listEl.innerHTML = "";
  const categories = getVisibleCategories();

  if (!categories.length) {
    const empty = document.createElement("div");
    empty.className = "adm-card adm-empty";
    empty.textContent = document.getElementById("adm-search-input").value.trim()
      ? "No decoration categories match your search."
      : "No decoration categories yet.";
    listEl.appendChild(empty);
    return;
  }

  categories.forEach((cat, idx) => {
    const card = document.createElement("div");
    card.className = "adm-cat-card";
    card.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      openCategoryDetail(cat.id);
    });

    const swatch = document.createElement("div");
    swatch.className = "adm-swatch";
    mountMedia(
      swatch,
      { url: cat.coverMediaUrl, id: cat.coverMediaId, mediaType: cat.coverMediaType },
      cat.colors,
      false,
      cat.coverAspectRatio || "auto",
      cat.coverObjectFit || "cover"
    );

    const body = document.createElement("div");
    body.className = "adm-cat-body";

    const title = document.createElement("strong");
    title.textContent = cat.title;

    const meta = document.createElement("span");
    meta.className = "adm-item-meta";
    const count = (cat.items || []).length;
    meta.textContent = `${count} ${count === 1 ? "item" : "items"}`;

    const actions = document.createElement("div");
    actions.className = "adm-item-actions";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "adm-btn adm-btn-sm";
    openBtn.textContent = "Open";
    openBtn.addEventListener("click", () => openCategoryDetail(cat.id));

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "adm-btn adm-btn-ghost adm-btn-sm";
    upBtn.textContent = "Move Up";
    upBtn.disabled = idx === 0;
    upBtn.addEventListener("click", async () => {
      const ids = categories.map((c) => c.id);
      [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
      await reorderCategories(ids);
      renderAll();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "adm-btn adm-btn-ghost adm-btn-sm";
    delBtn.textContent = "Remove";
    delBtn.disabled = categories.length <= 1;
    delBtn.addEventListener("click", async () => {
      await deleteCategory(cat.id);
      if (activeCategoryId === cat.id) activeCategoryId = null;
      renderAll();
      notify(`Removed "${cat.title}".`);
    });

    actions.append(openBtn, upBtn, delBtn);
    body.append(title, meta, actions);
    card.append(swatch, body);
    listEl.appendChild(card);
  });
}

function renderReviews() {
  const listEl = document.getElementById("rev-list");
  listEl.innerHTML = "";
  const reviews = getAllReviews();

  if (!reviews.length) {
    const empty = document.createElement("div");
    empty.className = "adm-card adm-empty";
    empty.textContent = "No reviews published.";
    listEl.appendChild(empty);
    return;
  }

  reviews.forEach((rev) => {
    const card = document.createElement("div");
    card.className = "adm-item";

    const top = document.createElement("div");
    top.className = "adm-item-top";

    const title = document.createElement("span");
    title.className = "adm-item-title";
    title.textContent = `${rev.n} — ${"\u2605".repeat(rev.r)}${"\u2606".repeat(5 - rev.r)}`;

    const tag = document.createElement("span");
    tag.className = "adm-pill";
    tag.textContent = rev.source === "visitor" ? "Visitor" : "Featured";
    top.append(title, tag);

    const quote = document.createElement("p");
    quote.textContent = rev.t;

    const actions = document.createElement("div");
    actions.className = "adm-item-actions";
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "adm-btn adm-btn-ghost adm-btn-sm";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      await deleteReview(rev.id);
      renderAll();
      notify("Review deleted.");
    });

    actions.appendChild(delBtn);
    card.append(top, quote, actions);
    listEl.appendChild(card);
  });
}

function updateOwnerPhotoSettingsPreview() {
  const s = getSettings();
  const ownerPhotoPreview = document.getElementById("set-owner-photo-preview");
  ownerPhotoPreview.replaceChildren();
  ownerPhotoPreview.hidden = !s.ownerPhotoUrl;
  if (s.ownerPhotoUrl) {
    const ownerPhotoImage = document.createElement("img");
    ownerPhotoImage.src = s.ownerPhotoUrl;
    ownerPhotoImage.alt = `${s.ownerName || "Owner"} profile photo`;
    ownerPhotoPreview.appendChild(ownerPhotoImage);
  }
  document.getElementById("set-owner-photo-clear").hidden = !s.ownerPhotoUrl;
}

function getLocationCoordinatesFromForm() {
  const latitudeValue = document.getElementById("set-location-lat").value.trim();
  const longitudeValue = document.getElementById("set-location-lng").value.trim();
  if (!latitudeValue || !longitudeValue) return null;

  const latitude = Number(latitudeValue);
  const longitude = Number(longitudeValue);
  if (
    !Number.isFinite(latitude)
    || !Number.isFinite(longitude)
    || latitude < -85.0511
    || latitude > 85.0511
    || longitude < -180
    || longitude > 180
  ) {
    return null;
  }
  return [latitude, longitude];
}

function syncLocationMap() {
  if (!locationMap) return;
  const coordinates = getLocationCoordinatesFromForm();
  if (!coordinates) {
    locationMarker?.remove();
    locationMarker = null;
    locationMap.setView([20.5937, 78.9629], 5);
    return;
  }

  if (locationMarker) {
    locationMarker.setLatLng(coordinates);
  } else {
    locationMarker = L.marker(coordinates, {
      icon: L.divIcon({
        className: "adm-location-pin",
        html: "<span aria-hidden=\"true\"></span>",
        iconSize: [22, 22],
        iconAnchor: [11, 20],
      }),
    }).addTo(locationMap);
  }
  locationMap.setView(coordinates, 15);
}

function initializeLocationPicker() {
  if (!locationMap) {
    locationMap = L.map("set-location-map", { scrollWheelZoom: false }).setView([20.5937, 78.9629], 5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(locationMap);
    locationMap.on("click", (event) => {
      document.getElementById("set-location-lat").value = event.latlng.lat.toFixed(6);
      document.getElementById("set-location-lng").value = event.latlng.lng.toFixed(6);
      syncLocationMap();
    });
  }
  syncLocationMap();
  window.requestAnimationFrame(() => locationMap?.invalidateSize());
}

function getOptionalWebUrl(inputId, label) {
  const input = document.getElementById(inputId);
  const value = input.value.trim();
  if (!value) return "";
  const url = getSafeWebUrl(value);
  if (url) return url;
  notify(`${label} must be a valid HTTP or HTTPS URL.`);
  input.focus();
  return null;
}

function isValidDriveFolderUrl(value) {
  const url = String(value || "").trim();
  return !url || (
    url.length <= 300
    && url.startsWith("https://drive.google.com/")
    && (/\/folders\/[a-zA-Z0-9_-]+/.test(url) || /[?&]id=[a-zA-Z0-9_-]+/.test(url))
  );
}

function populateSettingsForm() {
  const s = getSettings();
  document.getElementById("set-site-font").value = s.siteFontFamily || "";
  document.getElementById("set-site-primary-color").value = s.sitePrimaryColor || "";
  document.getElementById("set-site-accent-color").value = s.siteAccentColor || "";
  document.getElementById("set-brand-name").value = s.brandName || "Jk.orchid";
  document.getElementById("set-brand-tag").value = s.brandTag ?? "Decor";
  document.getElementById("set-wa").value =
    parseWhatsAppUrl(s.whatsappUrl)?.url || `https://wa.me/${String(s.whatsapp).replace(/\D/g, "")}`;
  document.getElementById("set-facebook").value = s.facebook || "";
  document.getElementById("set-ig").value = s.instagram;
  document.getElementById("set-drive").value = s.driveFolderUrl || "";
  const driveFolderError = document.getElementById("set-drive-error");
  const driveFolderValid = isValidDriveFolderUrl(s.driveFolderUrl);
  driveFolderError.hidden = driveFolderValid;
  driveFolderError.textContent = driveFolderValid ? "" : "Enter a valid Google Drive folder link.";
  document.getElementById("set-drive").setAttribute("aria-invalid", String(!driveFolderValid));
  document.getElementById("set-gmail").value = s.gmail || "";
  document.getElementById("set-p1").value = s.phone1;
  document.getElementById("set-contact-badge").value = s.contactBadge || "Almost done!";
  document.getElementById("set-contact-eyebrow").value = s.contactEyebrow || "ONE QUESTION AT A TIME";
  document.getElementById("set-contact-category-question").value = s.contactCategoryQuestion || "What would you like decorated?";
  document.getElementById("set-contact-style-question").value = s.contactStyleQuestion || "Pick a style you like";
  document.getElementById("set-contact-budget-question").value = s.contactBudgetQuestion || "What's your estimated budget?";
  document.getElementById("set-contact-budgets").value = s.contactBudgets || "";
  document.getElementById("set-contact-name-question").value = s.contactNameQuestion || "What's your name?";
  document.getElementById("set-contact-date-question").value = s.contactDateQuestion || "When is the wedding?";
  document.getElementById("set-contact-details-question").value = s.contactDetailsQuestion || "Anything else we should know?";
  document.getElementById("set-contact-mobile-question").value = s.contactMobileQuestion || "Last one: your mobile number?";
  document.getElementById("set-contact-summary-title").value = s.contactSummaryTitle || "Looks good";
  document.getElementById("set-contact-confirm-label").value = s.contactConfirmLabel || "Confirm & Send on WhatsApp";
  document.getElementById("set-contact-restart-label").value = s.contactRestartLabel || "Start over";
  document.getElementById("set-ht").value = s.heroTitle;
  document.getElementById("set-hs").value = s.heroSubtitle;
  document.getElementById("set-cta").value = s.heroCta;
  document.getElementById("set-y").value = s.statYears;
  document.getElementById("set-e").value = s.statEvents;
  document.getElementById("set-happy").value = s.statHappiness;
  document.getElementById("set-owner-heading").value = s.ownerHeading || "";
  document.getElementById("set-owner-name").value = s.ownerName || "";
  document.getElementById("set-owner-role").value = s.ownerRole || "";
  document.getElementById("set-owner-degree").value = s.ownerDegree || "";
  document.getElementById("set-owner-intro").value = s.ownerIntro || "";
  document.getElementById("set-owner-specialties").value = s.ownerSpecialties || "";
  document.getElementById("about-admin-heading").value = s.aboutHeading || "";
  document.getElementById("about-admin-intro").value = s.aboutIntro || "";
  document.getElementById("about-admin-details").value = s.aboutDetails || "";
  document.getElementById("set-location-address").value = s.locationAddress || "";
  document.getElementById("set-location-description").value = s.locationDescription || "";
  document.getElementById("set-location-lat").value = s.locationLat ?? "";
  document.getElementById("set-location-lng").value = s.locationLng ?? "";
  syncLocationMap();
  updateOwnerPhotoSettingsPreview();
  document.getElementById("set-hero-aspect").value = s.heroAspectRatio || "auto";
  document.getElementById("set-hero-fit").value = s.heroObjectFit || "cover";
  syncAspectRatioPickers();
  updateDesignThemePreview();

  const videoPreview = document.getElementById("set-hero-video-preview");
  const clearVideoButton = document.getElementById("set-hero-video-clear");
  videoPreview.innerHTML = "";
  const hasMedia = Boolean(s.heroVideoUrl || s.heroVideoId);
  videoPreview.hidden = !hasMedia;
  clearVideoButton.hidden = !hasMedia;
  if (hasMedia) {
    mountMedia(videoPreview, {
      url: s.heroVideoUrl,
      id: s.heroVideoId,
      mediaType: s.heroVideoType || "video",
    }, ["#000", "#000"], true, s.heroAspectRatio || "auto", s.heroObjectFit || "cover");
  }
}

function populateAdminProfileForm() {
  const profile = adminProfile || {};
  document.getElementById("adm-profile-name").value = profile.name || "";
  document.getElementById("adm-profile-email").value = profile.email || "";

  const logoDataUrl = pendingProfileLogoDataUrl === undefined
    ? profile.logoDataUrl || ""
    : pendingProfileLogoDataUrl;
  const preview = document.getElementById("adm-profile-logo-preview");
  if (logoDataUrl) {
    preview.src = logoDataUrl;
    preview.hidden = false;
  } else {
    preview.removeAttribute("src");
    preview.hidden = true;
  }
  document.getElementById("adm-profile-logo-clear").hidden = !logoDataUrl;
}

function renderAll() {
  applyDesignTheme(getSettings());
  renderAdminIdentity();
  renderOverview();
  renderInquiries();
  renderCategories();
  if (activeTab === "category-detail" && activeCategoryId) {
    renderCategoryDetail();
  }
  renderReviews();
  populateSettingsForm();
  populateAdminProfileForm();
}

function updateDesignThemePreview() {
  const preview = document.getElementById("set-theme-preview");
  const values = [
    ["set-site-font", normalizeFontFamily, ["--theme-preview-font-body", "--theme-preview-font-heading"]],
    ["set-site-primary-color", normalizeThemeColor, ["--theme-preview-primary"]],
    ["set-site-accent-color", normalizeThemeColor, ["--theme-preview-accent"]],
  ];

  values.forEach(([inputId, normalize, properties]) => {
    const input = document.getElementById(inputId);
    const rawValue = input.value.trim();
    const value = normalize(rawValue);
    input.setAttribute("aria-invalid", String(Boolean(rawValue && !value)));

    properties.forEach((property) => {
      if (value) {
        preview.style.setProperty(property, value);
      } else {
        preview.style.removeProperty(property);
      }
    });

    if (inputId === "set-site-font" && value) loadGoogleFont(value);
  });
}

function getDesignThemeFormValues() {
  const fields = [
    ["set-site-font", "siteFontFamily", normalizeFontFamily, "Enter a valid CSS font-family value."],
    ["set-site-primary-color", "sitePrimaryColor", normalizeThemeColor, "Enter a valid CSS primary color."],
    ["set-site-accent-color", "siteAccentColor", normalizeThemeColor, "Enter a valid CSS accent color."],
  ];
  const result = {};

  for (const [inputId, settingKey, normalize, message] of fields) {
    const input = document.getElementById(inputId);
    const rawValue = input.value.trim();
    const value = normalize(rawValue);
    if (rawValue && !value) {
      input.focus();
      notify(message);
      return null;
    }
    result[settingKey] = value;
  }

  return result;
}

function clearCategoryPreview() {
  clearPendingUpload("cat-media");
  document.getElementById("cat-media").value = "";
  const prev = document.getElementById("cat-media-preview");
  prev.innerHTML = "";
  prev.hidden = true;
  document.getElementById("cat-media-clear").hidden = true;
  document.getElementById("cat-media-aspect").value = "auto";
  document.getElementById("cat-media-fit").value = "cover";
  syncAspectRatioPickers();
  applyPreviewSizing(prev, "auto", "cover");
}

function clearCategoryCoverPreview() {
  clearPendingUpload("cat-det-cover-input");
  document.getElementById("cat-det-cover-input").value = "";
  const preview = document.getElementById("cat-det-cover-preview");
  preview.innerHTML = "";
  preview.hidden = true;
  document.getElementById("cat-det-cover-current").hidden = false;
  document.getElementById("cat-det-cover-cancel").hidden = true;
}

function clearHeroMediaPreview() {
  clearPendingUpload("set-hero-video");
  document.getElementById("set-hero-video").value = "";
  const preview = document.getElementById("set-hero-video-pending-preview");
  preview.innerHTML = "";
  preview.hidden = true;
  document.getElementById("set-hero-video-save").hidden = true;
  document.getElementById("set-hero-video-cancel").hidden = true;
}

function clearOwnerPhotoPreview() {
  clearPendingUpload("set-owner-photo");
  document.getElementById("set-owner-photo").value = "";
  const preview = document.getElementById("set-owner-photo-pending-preview");
  preview.replaceChildren();
  preview.hidden = true;
  document.getElementById("set-owner-photo-save").hidden = true;
  document.getElementById("set-owner-photo-cancel").hidden = true;
}

function isSupportedMediaFile(file) {
  return file && [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/webm",
  ].includes(file.type);
}

function bindPreviewSizing(aspectId, fitId, previewIds, inputId) {
  const update = () => {
    const aspectRatio = document.getElementById(aspectId).value;
    const objectFit = document.getElementById(fitId).value;
    previewIds.forEach((id) => {
      applyPreviewSizing(document.getElementById(id), aspectRatio, objectFit);
    });
  };
  document.getElementById(aspectId).addEventListener("change", () => {
    update();
    updatePendingAspectCrop(inputId, document.getElementById(previewIds[previewIds.length - 1]), aspectId, fitId);
  });
  document.getElementById(fitId).addEventListener("change", update);
}

function bindEvents() {
  menuBtn.addEventListener("click", toggleMenu);
  document.getElementById("adm-side-close").addEventListener("click", closeMobileDrawer);
  backdropEl.addEventListener("click", closeMobileDrawer);
  [
    "set-site-font",
    "set-site-primary-color",
    "set-site-accent-color",
  ].forEach((inputId) => {
    document.getElementById(inputId).addEventListener("input", updateDesignThemePreview);
  });

  // Editable website brand name in header
  const brandView = document.getElementById("adm-brand-view");
  const brandForm = document.getElementById("adm-brand-form");
  const brandInput = document.getElementById("adm-brand-input");
  const tagInput = document.getElementById("adm-tag-input");

  document.getElementById("adm-brand-edit-btn").addEventListener("click", () => {
    const s = getSettings();
    brandInput.value = s.brandName || "Jk.orchid";
    tagInput.value = s.brandTag ?? "Decor";
    brandView.hidden = true;
    brandForm.hidden = false;
    brandInput.focus();
  });

  document.getElementById("adm-brand-cancel").addEventListener("click", () => {
    brandForm.hidden = true;
    brandView.hidden = false;
  });

  brandForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nextBrand = brandInput.value.trim();
    if (!nextBrand) return;
    const nextTag = tagInput.value.trim();
    await saveSettings({ ...getSettings(), brandName: nextBrand, brandTag: nextTag });
    brandForm.hidden = true;
    brandView.hidden = false;
    renderAll();
    notify(`Website name updated to "${nextTag ? `${nextBrand} ${nextTag}` : nextBrand}".`);
  });

  document.getElementById("adm-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (btn) switchTab(btn.dataset.tab);
  });

  const settingsTabs = document.getElementById("settings-subnav");
  settingsTabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-settings-tab]");
    if (btn) switchSettingsSection(btn.dataset.settingsTab);
  });
  settingsTabs.addEventListener("keydown", (e) => {
    const buttons = Array.from(settingsTabs.querySelectorAll("[data-settings-tab]"));
    const currentIndex = buttons.indexOf(document.activeElement);
    if (currentIndex < 0) return;

    let nextIndex = currentIndex;
    if (e.key === "ArrowRight") nextIndex = (currentIndex + 1) % buttons.length;
    else if (e.key === "ArrowLeft") nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = buttons.length - 1;
    else return;

    e.preventDefault();
    switchSettingsSection(buttons[nextIndex].dataset.settingsTab, true);
  });

  document.querySelector(".adm-profile-nav").addEventListener("click", () => switchTab("profile"));

  document.getElementById("adm-logout").addEventListener("click", async () => {
    try {
      await logoutAdmin();
      window.location.reload();
    } catch (error) {
      notify(`Could not log out: ${error.message}`);
    }
  });

  document.getElementById("adm-profile-logo").addEventListener("change", (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type) || file.size > 1_000_000) {
      notify("Choose a PNG, JPEG, WebP, or GIF image smaller than 1 MB.");
      input.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        notify("Could not read the selected profile logo.");
        return;
      }
      pendingProfileLogoDataUrl = reader.result;
      populateAdminProfileForm();
    };
    reader.onerror = () => notify("Could not read the selected profile logo.");
    reader.readAsDataURL(file);
  });

  document.getElementById("adm-profile-logo-clear").addEventListener("click", () => {
    pendingProfileLogoDataUrl = "";
    document.getElementById("adm-profile-logo").value = "";
    populateAdminProfileForm();
  });

  document.getElementById("adm-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentPassword = document.getElementById("adm-profile-current-password").value;
    const newPassword = document.getElementById("adm-profile-new-password").value;
    const confirmPassword = document.getElementById("adm-profile-confirm-password").value;
    if (newPassword !== confirmPassword) {
      notify("The new passwords do not match.");
      return;
    }
    if (newPassword && !currentPassword) {
      notify("Enter your current password to change it.");
      return;
    }
    if (!newPassword && (currentPassword || confirmPassword)) {
      notify("Enter a new password or clear the password fields.");
      return;
    }

    const profileData = {
      name: document.getElementById("adm-profile-name").value,
      email: document.getElementById("adm-profile-email").value,
      currentPassword,
      newPassword,
    };
    if (pendingProfileLogoDataUrl !== undefined) {
      profileData.logoDataUrl = pendingProfileLogoDataUrl;
    }

    try {
      const { profile } = await updateAdminProfile(profileData);
      adminProfile = profile;
      pendingProfileLogoDataUrl = undefined;
      document.getElementById("adm-profile-current-password").value = "";
      document.getElementById("adm-profile-new-password").value = "";
      document.getElementById("adm-profile-confirm-password").value = "";
      renderAll();
      notify("Admin profile saved.");
    } catch (error) {
      notify(`Could not save admin profile: ${error.message}`);
    }
  });

  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.jump));
  });

  document.getElementById("inq-filter").addEventListener("change", renderInquiries);

  document.getElementById("inq-add-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await addInquiry({
      name: document.getElementById("inq-name").value.trim(),
      phone: document.getElementById("inq-phone").value.trim(),
      date: document.getElementById("inq-date").value,
      status: document.getElementById("inq-status").value,
      message: document.getElementById("inq-msg").value.trim(),
    });
    e.target.reset();
    renderAll();
    notify("Inquiry added.");
  });

  initAspectRatioPickers();
  bindImageCropDialog();
  bindPreviewSizing("cat-media-aspect", "cat-media-fit", ["cat-media-preview"], "cat-media");
  bindPreviewSizing(
    "cat-det-cover-aspect",
    "cat-det-cover-fit",
    ["cat-det-cover-preview"],
    "cat-det-cover-input"
  );
  bindPreviewSizing("item-aspect", "item-fit", ["item-preview"], "item-media");
  bindPreviewSizing("set-hero-aspect", "set-hero-fit", [
    "set-hero-video-preview",
    "set-hero-video-pending-preview",
  ], "set-hero-video");

  // Add category with picture/video preview
  document.getElementById("cat-media").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    clearPendingUpload("cat-media");
    const prev = document.getElementById("cat-media-preview");
    const clearBtn = document.getElementById("cat-media-clear");
    if (!file) {
      prev.innerHTML = "";
      prev.hidden = true;
      clearBtn.hidden = true;
      return;
    }
    if (!isSupportedMediaFile(file)) {
      notify("Please choose an image or video file.");
      clearCategoryPreview();
      return;
    }
    updatePendingAspectCrop("cat-media", prev, "cat-media-aspect", "cat-media-fit");
    prev.hidden = false;
    clearBtn.hidden = false;
  });

  document.getElementById("cat-media-clear").addEventListener("click", clearCategoryPreview);

  document.getElementById("cat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = document.getElementById("cat-title").value.trim();
    if (!title) return;

    const c1 = document.getElementById("cat-c1").value;
    const c2 = document.getElementById("cat-c2").value;
    const file = getPendingUpload("cat-media");

    await createCategory({
      title,
      colors: [c1, c2],
      file,
      aspectRatio: selectedAspectRatio("cat-media-aspect"),
      objectFit: document.getElementById("cat-media-fit").value,
    });

    e.target.reset();
    document.getElementById("cat-c1").value = "#f2d7a4";
    document.getElementById("cat-c2").value = "#5c3311";
    clearCategoryPreview();
    renderAll();
    notify(`Added "${title}" to Decorations.`);
  });

  const adminSearch = document.getElementById("adm-search-input");
  adminSearch.addEventListener("input", () => {
    renderSearchResults();
    renderCategories();
  });
  adminSearch.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      adminSearch.value = "";
      renderSearchResults();
      renderCategories();
    } else if (event.key === "ArrowDown") {
      const firstResult = document.querySelector("#adm-search-results .adm-search-result");
      if (firstResult) {
        event.preventDefault();
        firstResult.focus();
      }
    } else if (event.key === "Enter") {
      const firstResult = document.querySelector("#adm-search-results .adm-search-result");
      if (firstResult) {
        event.preventDefault();
        firstResult.click();
      }
    }
  });

  // Category detail: cover upload / clear
  document.getElementById("cat-det-cover-input").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    const preview = document.getElementById("cat-det-cover-preview");
    clearPendingUpload("cat-det-cover-input");
    if (!file) return;
    if (!isSupportedMediaFile(file)) {
      notify("Please choose an image or video file.");
      clearCategoryCoverPreview();
      return;
    }
    document.getElementById("cat-det-cover-current").hidden = true;
    updatePendingAspectCrop(
      "cat-det-cover-input",
      preview,
      "cat-det-cover-aspect",
      "cat-det-cover-fit"
    );
    preview.hidden = false;
    document.getElementById("cat-det-cover-cancel").hidden = false;
  });

  document.getElementById("cat-det-cover-save").addEventListener("click", async () => {
    const file = getPendingUpload("cat-det-cover-input");
    const cat = getCategoryById(activeCategoryId);
    if (!cat) return;
    try {
      await updateCategoryCover(cat.id, {
        file,
        aspectRatio: selectedAspectRatio("cat-det-cover-aspect"),
        objectFit: document.getElementById("cat-det-cover-fit").value,
      });
      clearCategoryCoverPreview();
      renderAll();
      notify(`Updated cover for "${cat.title}".`);
    } catch (error) {
      notify(`Could not save category cover: ${error.message}`);
    }
  });

  document.getElementById("cat-det-cover-cancel").addEventListener("click", clearCategoryCoverPreview);

  document.getElementById("cat-det-cover-clear").addEventListener("click", async () => {
    const cat = getCategoryById(activeCategoryId);
    if (!cat) return;
    clearCategoryCoverPreview();
    await updateCategoryCover(cat.id, { clearCover: true });
    renderAll();
    notify("Cover media cleared.");
  });

  // Category detail: add new items from the upload form.
  document.getElementById("cat-item-add-btn").addEventListener("click", () => {
    hideAddItemForm();
    const form = document.getElementById("cat-item-form");
    form.hidden = false;
    document.getElementById("item-name").focus();
  });

  document.getElementById("cat-det-back").addEventListener("click", () => switchTab("categories"));

  document.getElementById("item-cancel-btn").addEventListener("click", hideAddItemForm);

  document.getElementById("item-media").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    clearPendingUpload("item-media");
    const wrap = document.getElementById("item-preview-wrap");
    const prev = document.getElementById("item-preview");
    if (!files.length) {
      wrap.hidden = true;
      prev.innerHTML = "";
      return;
    }
    if (files.length > 6) {
      notify("Choose no more than six photos or videos.");
      e.target.value = "";
      wrap.hidden = true;
      return;
    }
    if (files.some((file) => !isSupportedMediaFile(file))) {
      notify("Please choose supported image or video files.");
      e.target.value = "";
      wrap.hidden = true;
      return;
    }
    updatePendingAspectCrop("item-media", prev, "item-aspect", "item-fit");
    const count = document.getElementById("item-media-count");
    count.textContent = files.length === 1
      ? "1 photo or video selected. Select more to enable the photo carousel."
      : `${files.length} photos or videos selected for the photo carousel.`;
    wrap.hidden = false;
  });

  document.getElementById("cat-item-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cat = getCategoryById(activeCategoryId);
    if (!cat) return;
    const name = document.getElementById("item-name").value.trim();
    const files = Array.from(document.getElementById("item-media").files || []);
    if (!name || !files.length) return;
    if (files.length === 1) files[0] = getPendingUpload("item-media");

    try {
      await addCategoryItem(cat.id, {
        name,
        files,
        aspectRatio: selectedAspectRatio("item-aspect"),
        objectFit: document.getElementById("item-fit").value,
      });
      hideAddItemForm();
      renderAll();
      notify(`Saved "${name}" to ${cat.title}.`);
    } catch (error) {
      notify(`Could not save item: ${error.message}`);
    }
  });

  // Reviews
  document.getElementById("rev-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const n = document.getElementById("rev-name").value.trim();
    const r = Number(document.getElementById("rev-rating").value);
    const t = document.getElementById("rev-text").value.trim();
    if (!n || !t) return;
    await addReview({ n, r, t, source: "featured" });
    e.target.reset();
    renderAll();
    notify("Review published.");
  });

  document.getElementById("rev-reset-prompt").addEventListener("click", () => {
    resetReviewPrompt();
    notify("Visitor review prompt flag cleared.");
  });

  // Settings
  const contactWizardForm = document.getElementById("contact-wizard-form");
  contactWizardForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = contactWizardForm.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    saveButton.textContent = "Saving...";
    try {
      await saveSettings({
        contactBadge: document.getElementById("set-contact-badge").value.trim(),
        contactEyebrow: document.getElementById("set-contact-eyebrow").value.trim(),
        contactCategoryQuestion: document.getElementById("set-contact-category-question").value.trim(),
        contactStyleQuestion: document.getElementById("set-contact-style-question").value.trim(),
        contactBudgetQuestion: document.getElementById("set-contact-budget-question").value.trim(),
        contactBudgets: document.getElementById("set-contact-budgets").value.trim(),
        contactNameQuestion: document.getElementById("set-contact-name-question").value.trim(),
        contactDateQuestion: document.getElementById("set-contact-date-question").value.trim(),
        contactDetailsQuestion: document.getElementById("set-contact-details-question").value.trim(),
        contactMobileQuestion: document.getElementById("set-contact-mobile-question").value.trim(),
        contactSummaryTitle: document.getElementById("set-contact-summary-title").value.trim(),
        contactConfirmLabel: document.getElementById("set-contact-confirm-label").value.trim(),
        contactRestartLabel: document.getElementById("set-contact-restart-label").value.trim(),
      });
      renderAll();
      saveButton.textContent = "Saved ✓";
      notify("Contact Wizard settings saved.");
    } catch (error) {
      saveButton.textContent = "Save failed";
      notify(`Could not save Contact Wizard settings: ${error.message}`);
    } finally {
      saveButton.disabled = false;
      window.setTimeout(() => {
        saveButton.textContent = "Save Contact Wizard";
      }, 2200);
    }
  });

  const settingsForm = document.getElementById("set-form");
  const driveFolderInput = document.getElementById("set-drive");
  const driveFolderError = document.getElementById("set-drive-error");
  const validateDriveFolder = () => {
    const valid = isValidDriveFolderUrl(driveFolderInput.value);
    driveFolderError.hidden = valid;
    driveFolderError.textContent = valid ? "" : "Enter a valid Google Drive folder link.";
    driveFolderInput.setAttribute("aria-invalid", String(!valid));
    return valid;
  };
  driveFolderInput.addEventListener("input", validateDriveFolder);
  settingsForm.addEventListener("invalid", (e) => {
    const section = e.target.closest(".adm-settings-section");
    if (section) switchSettingsSection(section.dataset.settingsPanel);
  }, true);
  const settingsSaveButton = settingsForm.querySelector('button[type="submit"]');
  const defaultSaveLabel = settingsSaveButton.textContent;
  let settingsSaveFeedbackTimer = null;
  const resetSettingsSaveButton = () => {
    settingsSaveButton.textContent = defaultSaveLabel;
    settingsSaveButton.removeAttribute("data-save-state");
  };
  const scheduleSettingsSaveReset = () => {
    clearTimeout(settingsSaveFeedbackTimer);
    settingsSaveFeedbackTimer = setTimeout(resetSettingsSaveButton, 2200);
  };
  settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!validateDriveFolder()) {
      driveFolderInput.focus();
      return;
    }
    const designTheme = getDesignThemeFormValues();
    if (!designTheme) return;
    const whatsappContact = parseWhatsAppUrl(document.getElementById("set-wa").value.trim());
    if (!whatsappContact) {
      notify("Enter a WhatsApp chat URL such as https://wa.me/919000000000.");
      document.getElementById("set-wa").focus();
      return;
    }
    const facebookUrl = getOptionalWebUrl("set-facebook", "Facebook URL");
    if (facebookUrl === null) return;
    const locationAddress = document.getElementById("set-location-address").value.trim();
    const locationDescription = document.getElementById("set-location-description").value.trim();
    const locationLat = document.getElementById("set-location-lat").value.trim();
    const locationLng = document.getElementById("set-location-lng").value.trim();
    const hasLocationCoordinates = Boolean(locationLat || locationLng);
    if (hasLocationCoordinates && (!locationLat || !locationLng || !getLocationCoordinatesFromForm())) {
      notify("Choose a valid map location or clear both coordinates.");
      return;
    }
    clearTimeout(settingsSaveFeedbackTimer);
    settingsSaveButton.disabled = true;
    settingsSaveButton.setAttribute("aria-busy", "true");
    settingsSaveButton.dataset.saveState = "saving";
    settingsSaveButton.textContent = "Saving...";
    try {
      await saveSettings({
        ...designTheme,
        brandName: document.getElementById("set-brand-name").value.trim() || "Jk.orchid",
        brandTag: document.getElementById("set-brand-tag").value.trim(),
        whatsapp: whatsappContact.phone,
        whatsappUrl: whatsappContact.url,
        facebook: facebookUrl,
        instagram: document.getElementById("set-ig").value.trim(),
        driveFolderUrl: driveFolderInput.value.trim(),
        gmail: document.getElementById("set-gmail").value.trim(),
        phone1: document.getElementById("set-p1").value.trim(),
        heroTitle: document.getElementById("set-ht").value.trim(),
        heroSubtitle: document.getElementById("set-hs").value.trim(),
        heroCta: document.getElementById("set-cta").value.trim(),
        statYears: document.getElementById("set-y").value.trim(),
        statEvents: document.getElementById("set-e").value.trim(),
        statHappiness: document.getElementById("set-happy").value.trim(),
        ownerHeading: document.getElementById("set-owner-heading").value.trim(),
        ownerName: document.getElementById("set-owner-name").value.trim(),
        ownerRole: document.getElementById("set-owner-role").value.trim(),
        ownerDegree: document.getElementById("set-owner-degree").value.trim(),
        ownerIntro: document.getElementById("set-owner-intro").value.trim(),
        ownerSpecialties: document.getElementById("set-owner-specialties").value.trim(),
        locationAddress,
        locationDescription,
        locationLat,
        locationLng,
      });
    } catch (error) {
      settingsSaveButton.disabled = false;
      settingsSaveButton.removeAttribute("aria-busy");
      settingsSaveButton.dataset.saveState = "error";
      settingsSaveButton.textContent = "Save failed";
      notify(`Could not save settings: ${error.message}`);
      scheduleSettingsSaveReset();
      return;
    }
    renderAll();
    settingsSaveButton.disabled = false;
    settingsSaveButton.removeAttribute("aria-busy");
    settingsSaveButton.dataset.saveState = "success";
    settingsSaveButton.textContent = "Saved ✓";
    notify("Settings saved.");
    scheduleSettingsSaveReset();
  });
  const aboutForm = document.getElementById("about-form");
  aboutForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = aboutForm.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    try {
      await saveSettings({
        aboutHeading: document.getElementById("about-admin-heading").value.trim(),
        aboutIntro: document.getElementById("about-admin-intro").value.trim(),
        aboutDetails: document.getElementById("about-admin-details").value.trim(),
      });
      renderAll();
      notify("About Us content saved.");
    } catch (error) {
      notify(`Could not save About Us content: ${error.message}`);
    } finally {
      saveButton.disabled = false;
    }
  });
  document.getElementById("set-location-clear").addEventListener("click", () => {
    document.getElementById("set-location-address").value = "";
    document.getElementById("set-location-lat").value = "";
    document.getElementById("set-location-lng").value = "";
    syncLocationMap();
  });
  document.getElementById("set-location-lat").addEventListener("change", syncLocationMap);
  document.getElementById("set-location-lng").addEventListener("change", syncLocationMap);

  document.getElementById("set-owner-photo").addEventListener("change", (e) => {
    const input = e.target;
    const file = input.files?.[0];
    clearPendingUpload("set-owner-photo");
    const preview = document.getElementById("set-owner-photo-pending-preview");
    preview.replaceChildren();
    preview.hidden = true;
    document.getElementById("set-owner-photo-save").hidden = true;
    document.getElementById("set-owner-photo-cancel").hidden = true;
    if (!file) return;

    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type) || file.size > 20 * 1024 * 1024) {
      input.value = "";
      notify("Choose a JPEG, PNG, WebP, or GIF image up to 20 MB.");
      return;
    }

    const image = document.createElement("img");
    image.src = setPendingPreviewUrl("set-owner-photo", file);
    image.alt = "New owner profile photo preview";
    preview.appendChild(image);
    preview.hidden = false;
    document.getElementById("set-owner-photo-save").hidden = false;
    document.getElementById("set-owner-photo-cancel").hidden = false;
  });

  document.getElementById("set-owner-photo-save").addEventListener("click", async () => {
    const file = getPendingUpload("set-owner-photo");
    if (!file) return;
    try {
      await uploadOwnerPhoto(file);
      clearOwnerPhotoPreview();
      updateOwnerPhotoSettingsPreview();
      notify("Owner profile picture saved.");
    } catch (error) {
      notify(`Could not upload profile picture: ${error.message}`);
    }
  });

  document.getElementById("set-owner-photo-cancel").addEventListener("click", clearOwnerPhotoPreview);

  document.getElementById("set-owner-photo-clear").addEventListener("click", async () => {
    try {
      await clearOwnerPhoto();
      updateOwnerPhotoSettingsPreview();
      notify("Owner profile picture removed.");
    } catch (error) {
      notify(`Could not remove profile picture: ${error.message}`);
    }
  });

  document.getElementById("set-hero-video").addEventListener("change", (e) => {
    const input = e.target;
    const file = input.files?.[0];
    clearPendingUpload("set-hero-video");
    if (!file) return;
    if (!isSupportedMediaFile(file)) {
      notify("Please choose an image or video file.");
      clearHeroMediaPreview();
      return;
    }

    const preview = document.getElementById("set-hero-video-pending-preview");
    updatePendingAspectCrop(
      "set-hero-video",
      preview,
      "set-hero-aspect",
      "set-hero-fit"
    );
    preview.hidden = false;
    document.getElementById("set-hero-video-save").hidden = false;
    document.getElementById("set-hero-video-cancel").hidden = false;
  });

  document.getElementById("set-hero-video-save").addEventListener("click", async () => {
    const file = getPendingUpload("set-hero-video");
    if (!file) return;
    try {
      await uploadHeroMedia(file, {
        aspectRatio: selectedAspectRatio("set-hero-aspect"),
        objectFit: document.getElementById("set-hero-fit").value,
      });
      clearHeroMediaPreview();
      renderAll();
      notify("Homepage background saved.");
    } catch (error) {
      notify(`Could not upload homepage background: ${error.message}`);
    }
  });

  document.getElementById("set-hero-video-cancel").addEventListener("click", clearHeroMediaPreview);

  document.getElementById("set-hero-video-clear").addEventListener("click", async () => {
    try {
      await clearHeroMedia();
      renderAll();
      notify("Homepage background media removed.");
    } catch (error) {
      notify(`Could not remove hero video: ${error.message}`);
    }
  });

  document.getElementById("bk-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(exportAllData(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "shubh-mangalam-backup.json";
    link.click();
    URL.revokeObjectURL(url);
    notify("Backup exported.");
  });

  document.getElementById("bk-import").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await importAllData(JSON.parse(String(reader.result || "{}")));
        renderAll();
        notify("Backup imported.");
      } catch {
        notify("Could not import backup: invalid JSON.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  const resetBtn = document.getElementById("bk-reset");
  let resetArmed = false;
  resetBtn.addEventListener("click", async () => {
    if (!resetArmed) {
      resetArmed = true;
      resetBtn.textContent = "Click again to confirm reset";
      setTimeout(() => {
        resetArmed = false;
        resetBtn.textContent = "Reset All to Defaults";
      }, 3500);
      return;
    }
    resetArmed = false;
    resetBtn.textContent = "Reset All to Defaults";
    await resetAllData();
    activeCategoryId = null;
    switchTab("overview");
    renderAll();
    notify("All data reset to defaults.");
  });
}

async function boot() {
  await initializeAdminAuth(async (profile) => {
    adminProfile = profile;
    await hydrateAdminStore();
    bindEvents();
    renderAll();
  });
}

boot();
