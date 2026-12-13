import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;

const { closeDb, connectDb, getCollection, readDb, updateDb, writeDb } = await import("../db.js");
await connectDb();

test("Mongo repository stores site data as typed documents and preserves ordering", async (t) => {
  t.after(async () => closeDb());

  const initial = await readDb();
  assert.ok(initial.categories.length > 0);
  const next = {
    settings: { ...initial.settings, brandName: "Mongo Test" },
    categories: [
      { id: "cat-second", title: "Second", colors: [], items: [] },
      { id: "cat-first", title: "First", colors: [], items: [] },
    ],
    reviews: [{ id: "review-a", n: "Name", r: 5, t: "Text" }],
    inquiries: [{ id: "inquiry-a", name: "Visitor", phone: "123" }],
  };
  await writeDb(next);

  assert.deepEqual(await readDb(), next);
  assert.equal(await getCollection().findOne({ _id: "site:category:cat-second", kind: "category" }) !== null, true);
  assert.equal(await getCollection().findOne({ kind: "category", id: "cat-first" }) !== null, true);

  await updateDb((state) => {
    state.reviews.unshift({ id: "review-b", n: "Another", r: 4, t: "Added" });
    state.settings.brandTag = "Decor";
  });
  const updated = await readDb();
  assert.deepEqual(updated.reviews.map((review) => review.id), ["review-b", "review-a"]);
  assert.equal(updated.settings.brandTag, "Decor");
  assert.equal(await getCollection().findOne({ _id: "site:category:cat-second" }) !== null, true);
});

test("MongoDB is required outside explicit test mode", async () => {
  const currentEnvironment = process.env.NODE_ENV;
  const previousUri = process.env.MONGODB_URI;
  process.env.NODE_ENV = "development";
  delete process.env.MONGODB_URI;
  await closeDb();
  await assert.rejects(connectDb(), /MONGODB_URI is required/);
  process.env.NODE_ENV = currentEnvironment;
  if (previousUri === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = previousUri;
});
