import assert from "node:assert/strict";
import { test } from "node:test";
import { startLiveSync } from "../src/js/live-sync.js";
import { getSettings, refreshPublicResources } from "../src/js/store.js";

test("does not apply an older public refresh after a newer response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let resolveOlderRequest;
  let requestCount = 0;
  globalThis.fetch = (url) => {
    assert.equal(url, "/api/settings");
    requestCount += 1;
    if (requestCount === 1) {
      return new Promise((resolve) => {
        resolveOlderRequest = resolve;
      });
    }
    return Promise.resolve({
      ok: true,
      async json() {
        return { brandName: "Latest update" };
      },
    });
  };

  const olderRefresh = refreshPublicResources(["settings"]);
  await Promise.resolve();
  await refreshPublicResources(["settings"]);
  resolveOlderRequest({
    ok: true,
    async json() {
      return { brandName: "Stale update" };
    },
  });
  await olderRefresh;

  assert.equal(getSettings().brandName, "Latest update");
});

test("refreshes only notified resources and reconciles after EventSource reconnects", async (t) => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const refreshBatches = [];
  const statusElement = { dataset: {}, hidden: true, textContent: "" };

  class FakeEventSource {
    static current;

    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      FakeEventSource.current = this;
    }

    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }

    close() {
      this.closed = true;
    }
  }

  globalThis.document = {
    getElementById(id) {
      return id === "live-sync-status" ? statusElement : null;
    },
  };
  globalThis.window = {
    EventSource: FakeEventSource,
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  };
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  });

  const stop = startLiveSync(async (resources) => {
    refreshBatches.push(resources);
  });
  const source = FakeEventSource.current;
  assert.equal(source.url, "/api/live-updates");

  source.onopen();
  await new Promise((resolve) => setTimeout(resolve, 100));
  source.listeners.get("site-update")({ data: JSON.stringify({ resources: ["categories"] }) });
  await new Promise((resolve) => setTimeout(resolve, 100));
  source.onerror();
  assert.equal(statusElement.dataset.state, "reconnecting");
  source.onopen();
  await new Promise((resolve) => setTimeout(resolve, 100));
  stop();

  assert.deepEqual(refreshBatches, [
    ["settings", "categories", "reviews"],
    ["categories"],
    ["settings", "categories", "reviews"],
  ]);
  assert.equal(source.closed, true);
});
