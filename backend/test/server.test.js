import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NODE_ENV = "test";
process.env.PORT = "3001";
process.env.ADMIN_SETUP_KEY = "";
delete process.env.MONGODB_URI;
for (const key of ["TRUST_PROXY", "TLS_KEY_PATH", "TLS_CERT_PATH", "PUBLIC_ORIGIN"]) delete process.env[key];

const uploadedAssets = new Map();
let nextAssetId = 0;
let failNextCloudinaryUpload = false;
const { closeDb } = await import("../db.js");
const { configureCloudinaryForTests } = await import("../cloudinary.js");
configureCloudinaryForTests({
  config() {},
  uploader: {
    async upload(_filePath, options) {
      if (failNextCloudinaryUpload) {
        failNextCloudinaryUpload = false;
        throw new Error("provider failure");
      }
      const publicId = `test/asset-${++nextAssetId}`;
      uploadedAssets.set(publicId, options.resource_type);
      return {
        secure_url: `https://res.cloudinary.com/test/${options.resource_type}/upload/${publicId}.bin`,
        public_id: publicId,
      };
    },
    async destroy(publicId) {
      if (!uploadedAssets.has(publicId)) return { result: "not found" };
      uploadedAssets.delete(publicId);
      return { result: "ok" };
    },
  },
});

const { app } = await import("../server.js");

test("API enforces same-origin writes, admin CSRF, route access, and upload signatures", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await closeDb();
  });

  const headers = { Origin: origin, "Content-Type": "application/json" };
  const crossOriginWrite = await fetch(`${origin}/api/inquiries`, {
    method: "POST",
    headers: { ...headers, Origin: "https://attacker.example" },
    body: JSON.stringify({ name: "Visitor", phone: "1234567890" }),
  });
  assert.equal(crossOriginWrite.status, 403);
  assert.equal(crossOriginWrite.headers.get("access-control-allow-origin"), null);
  const missingOrigin = await fetch(`${origin}/api/inquiries`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Visitor", phone: "1234567890" }),
  });
  assert.equal(missingOrigin.status, 403);

  const setupResponse = await fetch(`${origin}/api/auth/setup`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Test Admin",
      email: "security-test@example.com",
      password: "A-test-admin-password-123",
    }),
  });
  assert.equal(setupResponse.status, 201);
  const setCookies = setupResponse.headers.getSetCookie();
  const cookieHeader = setCookies.map((cookie) => cookie.split(";")[0]).join("; ");
  const csrfToken = cookieHeader.match(/(?:^|;\s*)smd_csrf=([^;]+)/)?.[1];
  assert.ok(csrfToken);
  assert.match(setCookies.find((cookie) => cookie.startsWith("smd_admin=")), /HttpOnly/i);
  assert.match(setCookies.find((cookie) => cookie.startsWith("smd_admin=")), /SameSite=Strict/i);
  assert.match(setCookies.find((cookie) => cookie.startsWith("smd_csrf=")), /SameSite=Strict/i);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failedLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "security-test@example.com", password: "incorrect-password" }),
    });
    assert.equal(failedLogin.status, 401);
  }
  const lockedLogin = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email: "security-test@example.com", password: "incorrect-password" }),
  });
  assert.equal(lockedLogin.status, 429);

  const adminState = await fetch(`${origin}/api/inquiries`, { headers: { Origin: origin } });
  assert.equal(adminState.status, 401);

  const featuredReview = await fetch(`${origin}/api/reviews`, {
    method: "POST",
    headers,
    body: JSON.stringify({ n: "Visitor", r: 5, t: "Attempted promotion", source: "featured" }),
  });
  assert.equal(featuredReview.status, 401);

  const categoriesResponse = await fetch(`${origin}/api/categories`);
  assert.match(categoriesResponse.headers.get("cache-control"), /no-store/i);
  const categories = await categoriesResponse.json();
  const reviewsResponse = await fetch(`${origin}/api/reviews`);
  assert.match(reviewsResponse.headers.get("cache-control"), /no-store/i);

  const liveUpdatesResponse = await fetch(`${origin}/api/live-updates`);
  assert.equal(liveUpdatesResponse.status, 200);
  assert.match(liveUpdatesResponse.headers.get("content-type"), /text\/event-stream/i);
  assert.match(liveUpdatesResponse.headers.get("cache-control"), /no-store/i);
  await liveUpdatesResponse.body.cancel();

  const reorderUrl = `${origin}/api/categories/reorder`;
  const adminCookies = { Origin: origin, Cookie: cookieHeader, "Content-Type": "application/json" };
  const missingCsrf = await fetch(reorderUrl, {
    method: "PUT",
    headers: adminCookies,
    body: JSON.stringify({ ids: categories.map((category) => category.id) }),
  });
  assert.equal(missingCsrf.status, 403);

  const validAdminWrite = await fetch(reorderUrl, {
    method: "PUT",
    headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ ids: categories.map((category) => category.id) }),
  });
  assert.equal(validAdminWrite.status, 200);

  const unauthenticatedOwnerPhoto = await fetch(`${origin}/api/settings/owner-photo`, {
    method: "PUT",
    headers: { Origin: origin },
  });
  assert.equal(unauthenticatedOwnerPhoto.status, 401);

  const ownerSettings = await fetch(`${origin}/api/settings`, {
    method: "PUT",
    headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
    body: JSON.stringify({
      ownerHeading: "Meet Our Owner",
      ownerName: "Test Owner",
      ownerRole: "Owner",
      ownerDegree: "B Tech IT",
      ownerIntro: "A test profile introduction.",
      ownerSpecialties: "Weddings, Receptions",
    }),
  });
  assert.equal(ownerSettings.status, 200);
  assert.equal((await ownerSettings.json()).ownerName, "Test Owner");
  const persistedOwnerSettings = await fetch(`${origin}/api/settings`);
  assert.match(persistedOwnerSettings.headers.get("cache-control"), /no-store/i);
  assert.equal((await persistedOwnerSettings.json()).ownerName, "Test Owner");

  const ownerPhoto = new FormData();
  ownerPhoto.set(
    "media",
    new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=", "base64")], {
      type: "image/png",
    }),
    "owner.png"
  );
  const uploadedOwnerPhoto = await fetch(`${origin}/api/settings/owner-photo`, {
    method: "PUT",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: ownerPhoto,
  });
  assert.equal(uploadedOwnerPhoto.status, 200);
  const uploadedPhotoSettings = await uploadedOwnerPhoto.json();
  assert.match(uploadedPhotoSettings.ownerPhotoUrl, /^https:\/\/res\.cloudinary\.com\//);
  assert.ok(uploadedAssets.has(uploadedPhotoSettings.ownerPhotoCloudinaryPublicId));

  failNextCloudinaryUpload = true;
  const failedCloudinaryUpload = await fetch(`${origin}/api/settings/owner-photo`, {
    method: "PUT",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: ownerPhoto,
  });
  assert.equal(failedCloudinaryUpload.status, 502);
  assert.equal(
    (await (await fetch(`${origin}/api/settings`)).json()).ownerPhotoUrl,
    uploadedPhotoSettings.ownerPhotoUrl,
  );

  const ownerVideo = new FormData();
  ownerVideo.set(
    "media",
    new Blob([Buffer.from("000000186674797069736f6d0000020069736f6d69736f32", "hex")], {
      type: "video/mp4",
    }),
    "not-a-photo.mp4"
  );
  const rejectedOwnerVideo = await fetch(`${origin}/api/settings/owner-photo`, {
    method: "PUT",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: ownerVideo,
  });
  assert.equal(rejectedOwnerVideo.status, 415);
  const photoSettingsAfterRejectedVideo = await fetch(`${origin}/api/settings`);
  assert.equal((await photoSettingsAfterRejectedVideo.json()).ownerPhotoUrl, uploadedPhotoSettings.ownerPhotoUrl);

  const removedOwnerPhoto = await fetch(`${origin}/api/settings/owner-photo`, {
    method: "DELETE",
    headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
  });
  assert.equal(removedOwnerPhoto.status, 200);
  assert.equal((await removedOwnerPhoto.json()).ownerPhotoUrl, "");
  assert.equal(uploadedAssets.has(uploadedPhotoSettings.ownerPhotoCloudinaryPublicId), false);

  const carouselUpload = new FormData();
  carouselUpload.set("name", "Carousel test");
  carouselUpload.set("aspectRatio", "16:9");
  carouselUpload.set("objectFit", "cover");
  const validPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=",
    "base64"
  );
  const uploadedCategoryCover = new FormData();
  uploadedCategoryCover.set("aspectRatio", "16:9");
  uploadedCategoryCover.set("objectFit", "cover");
  uploadedCategoryCover.append("media", new Blob([validPng], { type: "image/png" }), "cover.png");
  const coverUploadResponse = await fetch(`${origin}/api/categories/cat-premium-decorations`, {
    method: "PUT",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: uploadedCategoryCover,
  });
  assert.equal(coverUploadResponse.status, 200);
  const uploadedCover = await coverUploadResponse.json();
  assert.match(uploadedCover.coverMediaUrl, /^https:\/\/res\.cloudinary\.com\//);
  assert.ok(uploadedAssets.has(uploadedCover.coverMediaCloudinaryPublicId));

  const coverSettings = new FormData();
  coverSettings.set("aspectRatio", "auto");
  coverSettings.set("objectFit", "contain");
  const coverSettingsResponse = await fetch(`${origin}/api/categories/cat-premium-decorations`, {
    method: "PUT",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: coverSettings,
  });
  assert.equal(coverSettingsResponse.status, 200);
  const updatedCoverSettings = await coverSettingsResponse.json();
  assert.equal(updatedCoverSettings.coverMediaUrl, uploadedCover.coverMediaUrl);
  assert.equal(updatedCoverSettings.coverAspectRatio, "auto");
  assert.equal(updatedCoverSettings.coverObjectFit, "contain");
  assert.ok(uploadedAssets.has(uploadedCover.coverMediaCloudinaryPublicId));

  carouselUpload.append("media", new Blob([validPng], { type: "image/png" }), "photo-1.png");
  carouselUpload.append("media", new Blob([validPng], { type: "image/png" }), "photo-2.png");
  const uploadedCarouselItem = await fetch(`${origin}/api/categories/cat-premium-decorations/items`, {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: carouselUpload,
  });
  assert.equal(uploadedCarouselItem.status, 201);
  const carouselItem = await uploadedCarouselItem.json();
  assert.equal(carouselItem.media.length, 2);
  assert.equal(carouselItem.mediaUrl, carouselItem.media[0].mediaUrl);

  const editedCarouselResponse = await fetch(
    `${origin}/api/categories/cat-premium-decorations/items/${carouselItem.id}`,
    {
      method: "PUT",
      headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
      body: JSON.stringify({
        name: "Updated carousel",
        subtitle: "Signature floral stage",
        keyPoints: ["Fresh flowers", "Custom colors"],
        aspectRatio: "4:3",
        objectFit: "contain",
      }),
    }
  );
  assert.equal(editedCarouselResponse.status, 200);
  const editedCarouselItem = await editedCarouselResponse.json();
  assert.equal(editedCarouselItem.name, "Updated carousel");
  assert.equal(editedCarouselItem.subtitle, "Signature floral stage");
  assert.deepEqual(editedCarouselItem.keyPoints, ["Fresh flowers", "Custom colors"]);
  assert.equal(editedCarouselItem.aspectRatio, "4:3");
  assert.equal(editedCarouselItem.objectFit, "contain");
  assert.ok(editedCarouselItem.media.every((media) =>
    media.aspectRatio === "4:3" && media.objectFit === "contain"
  ));

  const invalidItemEdit = await fetch(
    `${origin}/api/categories/cat-premium-decorations/items/${carouselItem.id}`,
    {
      method: "PUT",
      headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ name: " " }),
    }
  );
  assert.equal(invalidItemEdit.status, 400);

  const invalidKeyPoints = await fetch(
    `${origin}/api/categories/cat-premium-decorations/items/${carouselItem.id}`,
    {
      method: "PUT",
      headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
      body: JSON.stringify({
        name: "Updated carousel",
        keyPoints: ["1", "2", "3", "4", "5", "6"],
      }),
    }
  );
  assert.equal(invalidKeyPoints.status, 400);

  const appendCarouselPhoto = new FormData();
  appendCarouselPhoto.append("media", new Blob([validPng], { type: "image/png" }), "photo-3.png");
  const updatedCarouselResponse = await fetch(
    `${origin}/api/categories/cat-premium-decorations/items/${carouselItem.id}/media`,
    {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookieHeader,
        "X-CSRF-Token": csrfToken,
      },
      body: appendCarouselPhoto,
    }
  );
  assert.equal(updatedCarouselResponse.status, 200);
  const updatedCarouselItem = await updatedCarouselResponse.json();
  assert.equal(updatedCarouselItem.media.length, 3);

  const carouselMedia = [...carouselItem.media, updatedCarouselItem.media[2]];
  assert.ok(carouselMedia.every((media) => uploadedAssets.has(media.cloudinaryPublicId)));

  const removedCarouselItem = await fetch(
    `${origin}/api/categories/cat-premium-decorations/items/${carouselItem.id}`,
    {
      method: "DELETE",
      headers: { ...adminCookies, "X-CSRF-Token": csrfToken },
    }
  );
  assert.equal(removedCarouselItem.status, 200);
  assert.ok(carouselMedia.every((media) => !uploadedAssets.has(media.cloudinaryPublicId)));

  const fakeImage = new FormData();
  fakeImage.set("title", "Spoofed image");
  fakeImage.set("media", new Blob(["not an image"], { type: "image/png" }), "spoof.png");
  const spoofedUpload = await fetch(`${origin}/api/categories`, {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
    },
    body: fakeImage,
  });
  assert.equal(spoofedUpload.status, 415);

  const securityHeaders = await fetch(`${origin}/api/health`);
  assert.equal(securityHeaders.headers.get("x-content-type-options"), "nosniff");
  assert.equal(securityHeaders.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(securityHeaders.headers.get("content-security-policy"), /object-src 'none'/);
});
