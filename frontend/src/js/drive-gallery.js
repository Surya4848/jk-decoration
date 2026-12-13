import { apiJson } from "./store.js";

const grid = document.getElementById("drive-grid");
const status = document.getElementById("drive-status");
const loadMoreButton = document.getElementById("drive-load-more");
let nextPageToken = "";
let loading = false;
let loaded = false;

function makeDriveTile(file) {
  if (!file || typeof file.thumb !== "string" || !file.thumb.startsWith("https://drive.google.com/")) return null;

  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "gallery-tile";
  tile.setAttribute("aria-label", `View ${typeof file.name === "string" && file.name ? file.name : "Drive photo"}`);
  tile.style.aspectRatio = "4 / 3";
  const image = document.createElement("img");
  image.loading = "lazy";
  image.decoding = "async";
  image.alt = typeof file.name === "string" ? file.name : "Drive photo";
  image.src = file.thumb;
  tile.appendChild(image);

  if (file.type === "video") {
    const play = document.createElement("span");
    play.className = "drive-video-play";
    play.setAttribute("aria-hidden", "true");
    play.textContent = "\u25B6";
    tile.appendChild(play);
  }

  const caption = document.createElement("span");
  caption.className = "gallery-tile-caption";
  const title = document.createElement("span");
  title.className = "gallery-tile-title";
  title.textContent = typeof file.name === "string" && file.name ? file.name : "Drive photo";
  caption.appendChild(title);
  tile.appendChild(caption);

  tile.addEventListener("click", () => {
    window.dispatchEvent(new window.CustomEvent("drive-gallery-open", {
      detail: {
        full: typeof file.full === "string" ? file.full : "",
        embed: typeof file.embed === "string" ? file.embed : "",
        type: file.type === "video" ? "video" : "image",
        name: typeof file.name === "string" ? file.name : "Drive photo",
        trigger: tile,
      },
    }));
  });
  return tile;
}

async function loadFiles(pageToken = "") {
  if (loading) return;
  loading = true;
  loadMoreButton.disabled = true;
  status.textContent = "Loading photos…";
  try {
    const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : "";
    const data = await apiJson(`/api/drive-gallery${query}`, { cache: "no-store" });
    const files = Array.isArray(data.files) ? data.files : [];
    files.forEach((file) => {
      const tile = makeDriveTile(file);
      if (tile) grid.appendChild(tile);
    });
    nextPageToken = typeof data.nextPageToken === "string" ? data.nextPageToken : "";
    loadMoreButton.hidden = !nextPageToken;
    status.textContent = grid.children.length ? "" : "No more photos yet.";
    loaded = true;
  } catch {
    status.textContent = "Couldn't load photos right now. Try again later.";
  } finally {
    loading = false;
    loadMoreButton.disabled = false;
  }
}

function loadWhenDrivePageOpens() {
  if (window.location.hash === "#drive" && grid && !grid.children.length && !loaded) {
    loadFiles();
  }
}

loadMoreButton?.addEventListener("click", () => {
  if (nextPageToken) loadFiles(nextPageToken);
});
window.addEventListener("hashchange", loadWhenDrivePageOpens);
loadWhenDrivePageOpens();
