const LIVE_RESOURCES = ["settings", "categories", "reviews"];
const CHANGE_PIPELINE = [
  {
    $match: {
      "documentKey._id": { $regex: "^site:(settings|category|review)(:|$)" },
    },
  },
];

export function resourceForDocumentId(id) {
  if (id === "site:settings") return "settings";
  if (typeof id !== "string") return null;
  if (id.startsWith("site:category:")) return "categories";
  if (id.startsWith("site:review:")) return "reviews";
  return null;
}

export function createLiveUpdates(collection, { logger = console } = {}) {
  const clients = new Set();
  const canWatch = typeof collection?.watch === "function";
  let watcherStatus = canWatch ? "connecting" : "unavailable";
  let activeStream;
  let watcherTask;
  let stopped = false;
  let resumeToken;
  let retryDelay = 1000;
  let retryTimer;
  let retryResolver;

  function writeEvent(response, eventName, data) {
    if (response.writableEnded || response.destroyed) {
      clients.delete(response);
      return;
    }
    if (!response.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)) {
      clients.delete(response);
      response.end();
    }
  }

  function broadcastStatus(state) {
    if (watcherStatus === state) return;
    watcherStatus = state;
    for (const response of clients) {
      writeEvent(response, "sync-status", { state });
    }
  }

  function broadcastResources(resources) {
    const uniqueResources = [...new Set(resources)].filter((resource) => LIVE_RESOURCES.includes(resource));
    if (!uniqueResources.length) return;
    for (const response of clients) {
      writeEvent(response, "site-update", { resources: uniqueResources });
    }
  }

  function publishChange(change) {
    resumeToken = change._id;
    const resource = resourceForDocumentId(change.documentKey?._id);
    if (resource) broadcastResources([resource]);
  }

  function waitBeforeRetry(milliseconds) {
    return new Promise((resolve) => {
      retryResolver = resolve;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        retryResolver = undefined;
        resolve();
      }, milliseconds);
    });
  }

  function logStreamError(error) {
    logger.warn("MongoDB site change stream interrupted.", {
      name: error instanceof Error ? error.name : "Error",
      code: error && typeof error === "object" ? error.code : undefined,
    });
  }

  async function watchChanges() {
    let hasConnected = false;
    while (!stopped) {
      try {
        const options = { fullDocument: "updateLookup", maxAwaitTimeMS: 1000 };
        if (resumeToken) options.resumeAfter = resumeToken;
        const stream = collection.watch(CHANGE_PIPELINE, options);
        activeStream = stream;
        const firstChange = await stream.tryNext();
        if (stopped) break;

        retryDelay = 1000;
        if (hasConnected) broadcastResources(LIVE_RESOURCES);
        hasConnected = true;
        broadcastStatus("connected");
        if (firstChange) publishChange(firstChange);

        while (!stopped) {
          const change = await stream.tryNext();
          if (change) publishChange(change);
          if (stream.closed && !stopped) throw new Error("MongoDB site change stream closed.");
        }
      } catch (error) {
        if (stopped) break;
        resumeToken = undefined;
        logStreamError(error);
        broadcastStatus("reconnecting");
        await waitBeforeRetry(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30000);
      } finally {
        const stream = activeStream;
        activeStream = undefined;
        if (stream) {
          try {
            await stream.close();
          } catch (error) {
            logStreamError(error);
          }
        }
      }
    }
  }

  if (canWatch) watcherTask = watchChanges();

  function handleRequest(_request, response) {
    response.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.flushHeaders();
    response.write("retry: 3000\n\n");
    clients.add(response);
    writeEvent(response, "sync-status", { state: watcherStatus });

    const heartbeat = setInterval(() => {
      if (!response.write(": keep-alive\n\n")) {
        clients.delete(response);
        clearInterval(heartbeat);
        response.end();
      }
    }, 20000);
    const cleanup = () => {
      clearInterval(heartbeat);
      clients.delete(response);
    };
    response.once("close", cleanup);
    response.once("error", cleanup);
  }

  async function close() {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = undefined;
    retryResolver?.();
    retryResolver = undefined;
    if (activeStream) {
      try {
        await activeStream.close();
      } catch (error) {
        logStreamError(error);
      }
    }
    for (const response of clients) response.end();
    clients.clear();
    await watcherTask;
  }

  return { handleRequest, close };
}
