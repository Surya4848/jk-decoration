import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createLiveUpdates, resourceForDocumentId } from "../live-updates.js";

test("maps website-data documents to public resource invalidations", () => {
  assert.equal(resourceForDocumentId("site:settings"), "settings");
  assert.equal(resourceForDocumentId("site:category:cat-1"), "categories");
  assert.equal(resourceForDocumentId("site:review:rev-1"), "reviews");
  assert.equal(resourceForDocumentId("site:inquiry:inq-1"), null);
  assert.equal(resourceForDocumentId("auth:session:session-1"), null);
  assert.equal(resourceForDocumentId(undefined), null);
});

test("publishes only matching site-data changes to connected SSE clients", async () => {
  class FakeResponse extends EventEmitter {
    body = "";
    writableEnded = false;
    destroyed = false;

    status(code) {
      this.statusCode = code;
      return this;
    }

    set(headers) {
      this.headers = headers;
      return this;
    }

    flushHeaders() {}

    write(chunk) {
      this.body += chunk;
      return true;
    }

    end() {
      this.writableEnded = true;
      this.emit("close");
    }
  }

  const waiters = [];
  let firstPoll = true;
  const stream = {
    closed: false,
    tryNext() {
      if (firstPoll) {
        firstPoll = false;
        return Promise.resolve(null);
      }
      if (this.closed) return Promise.resolve(null);
      return new Promise((resolve) => waiters.push(resolve));
    },
    push(change) {
      waiters.shift()?.(change);
    },
    async close() {
      this.closed = true;
      waiters.splice(0).forEach((resolve) => resolve(null));
    },
  };
  const updates = createLiveUpdates({ watch: () => stream }, { logger: { warn() {} } });
  const response = new FakeResponse();
  updates.handleRequest({}, response);
  await new Promise((resolve) => setImmediate(resolve));

  stream.push({ _id: "resume-inquiry", documentKey: { _id: "site:inquiry:inq-1" } });
  await new Promise((resolve) => setImmediate(resolve));
  stream.push({ _id: "resume-category", documentKey: { _id: "site:category:cat-1" } });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(response.body, /event: site-update\ndata: \{"resources":\["categories"\]\}/);
  assert.doesNotMatch(response.body, /inquiries/);
  await updates.close();
});
