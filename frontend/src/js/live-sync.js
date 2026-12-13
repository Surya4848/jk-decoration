const LIVE_RESOURCES = ["settings", "categories", "reviews"];

export function startLiveSync(onResources) {
  const statusElement = document.getElementById("live-sync-status");
  const pendingResources = new Set();
  let flushTimer;
  let retryTimer;
  let retryDelay = 1000;
  let refreshing = false;
  let closed = false;

  function setStatus(state) {
    if (!statusElement) return;
    const messages = {
      connecting: "Connecting to live updates…",
      reconnecting: "Live updates reconnecting…",
      updating: "Syncing site updates…",
      retrying: "Site updates could not be loaded. Retrying…",
      unavailable: "Live updates are unavailable. The page will sync when reconnected.",
      connected: "",
    };
    statusElement.dataset.state = state;
    statusElement.textContent = messages[state] || "";
    statusElement.hidden = !statusElement.textContent;
  }

  function scheduleFlush(delay = 75) {
    if (closed || refreshing || flushTimer || retryTimer || !pendingResources.size) return;
    flushTimer = window.setTimeout(() => {
      flushTimer = undefined;
      void flushResources();
    }, delay);
  }

  function queueRefresh(resources) {
    for (const resource of resources) {
      if (LIVE_RESOURCES.includes(resource)) pendingResources.add(resource);
    }
    scheduleFlush();
  }

  async function flushResources() {
    if (closed || refreshing || !pendingResources.size) return;
    const resources = [...pendingResources];
    pendingResources.clear();
    refreshing = true;
    setStatus("updating");
    try {
      await onResources(resources);
      retryDelay = 1000;
      setStatus("connected");
    } catch (error) {
      console.error("Live website data refresh failed.", error);
      resources.forEach((resource) => pendingResources.add(resource));
      setStatus("retrying");
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        scheduleFlush(0);
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    } finally {
      refreshing = false;
      scheduleFlush();
    }
  }

  function onSiteUpdate(event) {
    try {
      const { resources } = JSON.parse(event.data);
      if (!Array.isArray(resources)) throw new Error("Invalid live update event.");
      queueRefresh(resources);
    } catch (error) {
      console.error("Could not read live website update.", error);
      queueRefresh(LIVE_RESOURCES);
    }
  }

  function onSyncStatus(event) {
    try {
      const { state } = JSON.parse(event.data);
      if (["connecting", "connected", "reconnecting", "unavailable"].includes(state)) {
        setStatus(state);
      }
    } catch (error) {
      console.error("Could not read live update connection status.", error);
    }
  }

  function onOnline() {
    queueRefresh(LIVE_RESOURCES);
  }

  if (!("EventSource" in window)) {
    setStatus("unavailable");
    return () => {};
  }

  setStatus("connecting");
  const eventSource = new window.EventSource("/api/live-updates");
  eventSource.addEventListener("site-update", onSiteUpdate);
  eventSource.addEventListener("sync-status", onSyncStatus);
  eventSource.onopen = () => {
    setStatus("updating");
    queueRefresh(LIVE_RESOURCES);
  };
  eventSource.onerror = () => setStatus("reconnecting");
  window.addEventListener("online", onOnline);

  return () => {
    closed = true;
    eventSource.close();
    window.removeEventListener("online", onOnline);
    window.clearTimeout(flushTimer);
    window.clearTimeout(retryTimer);
  };
}
