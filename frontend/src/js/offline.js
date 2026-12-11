if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch((error) => {
    console.error("Could not enable the offline fallback page.", error);
  });
}

window.addEventListener("offline", () => {
  if (navigator.serviceWorker.controller) window.location.reload();
});
