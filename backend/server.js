import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { randomUUID, timingSafeEqual } from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { fileTypeFromFile } from "file-type";
import helmet from "helmet";
import multer from "multer";
import {
  authenticateAdmin,
  createPasswordResetToken,
  createAdminAccount,
  createAdminSession,
  getPublicAdminProfile,
  hasAdminAccount,
  isAdminCsrfTokenValid,
  isAdminSessionValid,
  removeAllAdminSessions,
  removeAdminSession,
  resetAdminPassword,
  updateAdminProfile,
} from "./auth.js";
import {
  clearAllUploads,
  deleteUploadFile,
  ensureStorage,
  getDefaultDb,
  readDb,
  UPLOADS_DIR,
  writeDb,
} from "./db.js";
import { config } from "./config.js";
import { isMailerConfigured, sendPasswordResetEmail } from "./mailer.js";

delete process.env.ADMIN_NAME;
delete process.env.ADMIN_EMAIL;
delete process.env.ADMIN_PASSWORD;

ensureStorage();
readDb();

const app = express();
app.set("trust proxy", config.trustProxy);

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "2mb" }));

function logSecurityEvent(req, event) {
  console.warn(JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ip: req.ip,
    method: req.method,
    path: req.path,
  }));
}

const isSafeMethod = (method) => ["GET", "HEAD", "OPTIONS"].includes(method);
function requestOrigin(req) {
  const host = config.trustProxy
    ? req.get("x-forwarded-host") || req.get("host")
    : req.get("host");
  return new URL(`${req.protocol}://${host}`).origin;
}

app.use((req, res, next) => {
  if (config.nodeEnv === "production" && !req.secure) {
    logSecurityEvent(req, "https_required");
    res.status(403).json({ error: "HTTPS is required." });
    return;
  }
  if (!isSafeMethod(req.method)) {
    const origin = req.get("origin");
    let expectedOrigin = "";
    try {
      expectedOrigin = config.publicOrigin || requestOrigin(req);
    } catch {
      expectedOrigin = "";
    }
    if (!origin || origin !== expectedOrigin || req.get("sec-fetch-site") === "cross-site") {
      logSecurityEvent(req, "cross_origin_write_rejected");
      res.status(403).json({ error: "Cross-origin requests are not allowed." });
      return;
    }
  }
  next();
});

const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logSecurityEvent(req, "api_rate_limited");
    res.status(429).json({ error: "Too many requests. Try again later." });
  },
});
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logSecurityEvent(req, "login_rate_limited");
    res.status(429).json({ error: "Too many sign-in attempts. Try again later." });
  },
});
const setupRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logSecurityEvent(req, "setup_rate_limited");
    res.status(429).json({ error: "Too many setup attempts. Try again later." });
  },
});
const resetRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logSecurityEvent(req, "password_reset_rate_limited");
    res.status(429).json({ error: "Too many reset attempts. Try again later." });
  },
});
const publicWriteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    logSecurityEvent(req, "public_write_rate_limited");
    res.status(429).json({ error: "Too many submissions. Try again later." });
  },
});
const driveGalleryCache = new Map();
const DRIVE_GALLERY_CACHE_TTL = 10 * 60 * 1000;

app.use("/api", apiRateLimit);
app.use("/api/auth", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/uploads", express.static(UPLOADS_DIR));

function cookieValue(req, name) {
  const item = String(req.headers.cookie || "")
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${name}=`));
  return item ? item.slice(name.length + 1) : "";
}

function sessionToken(req) {
  return cookieValue(req, "smd_admin");
}

function requireAdmin(req, res, next) {
  const token = sessionToken(req);
  if (!isAdminSessionValid(token)) {
    logSecurityEvent(req, "admin_auth_rejected");
    res.status(401).json({ error: "Admin login required." });
    return;
  }
  if (!isSafeMethod(req.method)) {
    const csrfHeader = req.get("x-csrf-token") || "";
    const csrfCookie = cookieValue(req, "smd_csrf");
    if (!csrfHeader || csrfHeader !== csrfCookie || !isAdminCsrfTokenValid(token, csrfHeader)) {
      logSecurityEvent(req, "csrf_rejected");
      res.status(403).json({ error: "CSRF validation failed." });
      return;
    }
  }
  next();
}

function setSessionCookie(res, session) {
  res.cookie("smd_admin", session.token, {
    httpOnly: true,
    sameSite: "strict",
    secure: config.nodeEnv === "production",
    path: "/api",
    maxAge: session.maxAgeSeconds * 1000,
  });
  res.cookie("smd_csrf", session.csrfToken, {
    httpOnly: false,
    sameSite: "strict",
    secure: config.nodeEnv === "production",
    path: "/",
    maxAge: session.maxAgeSeconds * 1000,
  });
}

function clearSessionCookies(res) {
  for (const cookiePath of ["/api", "/"]) {
    res.clearCookie(cookiePath === "/api" ? "smd_admin" : "smd_csrf", {
      httpOnly: cookiePath === "/api",
      sameSite: "strict",
      secure: config.nodeEnv === "production",
      path: cookiePath,
    });
  }
}

const loginFailures = new Map();
function limitLoginAttempts(req, res, next) {
  const now = Date.now();
  for (const [storedKey, storedEntry] of loginFailures) {
    if (now - storedEntry.updatedAt >= 15 * 60 * 1000) loginFailures.delete(storedKey);
  }
  if (loginFailures.size > 5000) {
    const oldestKey = loginFailures.keys().next().value;
    if (oldestKey) loginFailures.delete(oldestKey);
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const key = `${req.ip}:${email}`;
  const entry = loginFailures.get(key);
  if (entry && entry.lockedUntil > now) {
    logSecurityEvent(req, "admin_login_locked");
    res.set("Retry-After", String(Math.ceil((entry.lockedUntil - now) / 1000)));
    res.status(429).json({ error: "Too many login attempts. Try again later." });
    return;
  }
  res.locals.loginFailureKey = key;
  next();
}

function recordLoginFailure(key) {
  const current = loginFailures.get(key);
  const recent = current && Date.now() - current.updatedAt < 15 * 60 * 1000 ? current : null;
  const failures = (recent?.failures || 0) + 1;
  loginFailures.set(key, {
    failures: failures >= 5 ? 0 : failures,
    lockedUntil: failures >= 5 ? Date.now() + 15 * 60 * 1000 : 0,
    updatedAt: Date.now(),
  });
}

function clearLoginFailures(key) {
  loginFailures.delete(key);
}

function loopbackRequest(req) {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return false;
  const origin = req.get("origin");
  if (!origin) return true;
  try {
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function validSetupKey(req, value) {
  const expected = process.env.ADMIN_SETUP_KEY;
  if (!expected) return loopbackRequest(req);
  if (typeof value !== "string") return false;
  const actualBytes = Buffer.from(value);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    cb(null, `${randomUUID()}${SAFE_MEDIA_TYPES[file.mimetype]?.extension || ""}`);
  },
});

const SAFE_MEDIA_TYPES = {
  "image/jpeg": { extension: ".jpg", category: "image" },
  "image/png": { extension: ".png", category: "image" },
  "image/webp": { extension: ".webp", category: "image" },
  "image/gif": { extension: ".gif", category: "image" },
  "video/mp4": { extension: ".mp4", category: "video" },
  "video/webm": { extension: ".webm", category: "video" },
};
const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => {
    const ok = Boolean(SAFE_MEDIA_TYPES[file.mimetype]);
    cb(ok ? null : new Error("Only JPEG, PNG, WebP, GIF, MP4, or WebM files are allowed."), ok);
  },
});

function requestUploads(req) {
  return Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
}

function deleteRequestUploads(req) {
  requestUploads(req).forEach((file) => deleteUploadFile(`/uploads/${file.filename}`));
}

async function validateUploadedMedia(req, res, next) {
  for (const file of requestUploads(req)) {
    const declaredType = SAFE_MEDIA_TYPES[file.mimetype];
    let detectedType;
    try {
      detectedType = await fileTypeFromFile(file.path);
    } catch (error) {
      deleteRequestUploads(req);
      next(error);
      return;
    }
    const isImageTooLarge = declaredType.category === "image" && file.size > 20 * 1024 * 1024;
    if (!detectedType || detectedType.mime !== file.mimetype || isImageTooLarge) {
      deleteRequestUploads(req);
      logSecurityEvent(req, "upload_rejected");
      res.status(isImageTooLarge ? 413 : 415).json({
        error: isImageTooLarge
          ? "Images must be 20 MB or smaller."
          : "File contents do not match an allowed image or video type.",
      });
      return;
    }
  }
  next();
}

function deleteItemUploads(item) {
  const mediaUrls = new Set([
    item.mediaUrl,
    ...(Array.isArray(item.media) ? item.media.map((media) => media.mediaUrl) : []),
  ]);
  mediaUrls.forEach(deleteUploadFile);
}

function mediaTypeFromFile(file) {
  return file && SAFE_MEDIA_TYPES[file.mimetype]?.category === "video" ? "video" : "image";
}

function validateUploadedImage(req, res, next) {
  if (req.file && mediaTypeFromFile(req.file) !== "image") {
    deleteUploadFile(`/uploads/${req.file.filename}`);
    logSecurityEvent(req, "upload_rejected");
    res.status(415).json({ error: "The owner profile photo must be an image." });
    return;
  }
  next();
}

function aspectRatioFrom(value) {
  const allowed = new Set(["auto", "16:9", "4:3", "3:2", "1:1", "9:16"]);
  const ratio = String(value || "auto");
  return allowed.has(ratio) ? ratio : "auto";
}

function objectFitFrom(value) {
  return value === "contain" ? "contain" : "cover";
}

function requireAdminForFeaturedReview(req, res, next) {
  if (req.body?.source === "visitor") {
    next();
    return;
  }
  requireAdmin(req, res, next);
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/auth/status", (req, res) => {
  res.set("Cache-Control", "no-store");
  const configured = hasAdminAccount();
  const profile = isAdminSessionValid(sessionToken(req)) ? getPublicAdminProfile() : null;
  res.json({
    configured,
    setupKeyRequired: Boolean(process.env.ADMIN_SETUP_KEY),
    authenticated: Boolean(profile),
    profile,
  });
});

app.post("/api/auth/setup", setupRateLimit, async (req, res) => {
  if (!validSetupKey(req, req.body?.setupKey)) {
    logSecurityEvent(req, "admin_setup_rejected");
    res.status(403).json({ error: "Admin setup is restricted to the local computer or requires the setup key." });
    return;
  }
  try {
    const profile = await createAdminAccount(req.body || {});
    setSessionCookie(res, createAdminSession());
    res.status(201).json({ profile });
  } catch (error) {
    logSecurityEvent(req, "admin_setup_failed");
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/auth/login", loginRateLimit, limitLoginAttempts, async (req, res) => {
  try {
    const profile = await authenticateAdmin(req.body?.email, req.body?.password);
    if (!profile) {
      recordLoginFailure(res.locals.loginFailureKey);
      logSecurityEvent(req, "admin_login_failed");
      res.status(401).json({ error: "Email or password is incorrect." });
      return;
    }
    clearLoginFailures(res.locals.loginFailureKey);
    logSecurityEvent(req, "admin_login_succeeded");
    setSessionCookie(res, createAdminSession());
    res.set("Cache-Control", "no-store");
    res.json({ profile });
  } catch (error) {
    logSecurityEvent(req, "admin_login_error");
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/auth/password-reset", resetRateLimit, async (req, res) => {
  if (!isMailerConfigured()) {
    res.status(503).json({ error: "Password reset email is not configured. Contact the site administrator." });
    return;
  }
  const email = String(req.body?.email || "").trim();
  const token = createPasswordResetToken(email);
  if (token) {
    try {
      await sendPasswordResetEmail(email, token, requestOrigin(req));
      logSecurityEvent(req, "password_reset_email_sent");
    } catch {
      logSecurityEvent(req, "password_reset_email_failed");
      res.status(503).json({ error: "Password reset email could not be sent. Try again later." });
      return;
    }
  }
  res.json({ message: "If the email matches an admin account, a reset link will be sent." });
});

app.post("/api/auth/password-reset/confirm", resetRateLimit, async (req, res) => {
  try {
    await resetAdminPassword(req.body?.token, req.body?.password);
    logSecurityEvent(req, "admin_password_reset_succeeded");
    clearSessionCookies(res);
    res.json({ message: "Password reset complete. Sign in with your new password." });
  } catch (error) {
    logSecurityEvent(req, "admin_password_reset_rejected");
    res.status(400).json({ error: error.message });
  }
});

app.post("/api/auth/logout", requireAdmin, (req, res) => {
  removeAdminSession(sessionToken(req));
  clearSessionCookies(res);
  res.json({ ok: true });
});

app.get("/api/auth/profile", requireAdmin, (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(getPublicAdminProfile());
});

app.put("/api/auth/profile", requireAdmin, async (req, res) => {
  try {
    const passwordChanged = Boolean(req.body?.newPassword);
    const profile = await updateAdminProfile(req.body || {});
    if (passwordChanged) {
      removeAllAdminSessions();
      setSessionCookie(res, createAdminSession());
    }
    res.set("Cache-Control", "no-store");
    res.json({ profile });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/state", (_req, res) => {
  const { settings, categories, reviews } = readDb();
  res.set("Cache-Control", "no-store");
  res.json({ settings, categories, reviews });
});

app.get("/api/admin/state", requireAdmin, (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(readDb());
});

// Settings
app.get("/api/settings", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(readDb().settings);
});

app.put("/api/settings", requireAdmin, (req, res) => {
  const db = readDb();
  if (Object.prototype.hasOwnProperty.call(req.body || {}, "driveFolderUrl")) {
    const rawDriveFolderUrl = req.body.driveFolderUrl;
    const driveFolderUrl = typeof rawDriveFolderUrl === "string" ? rawDriveFolderUrl.trim() : null;
    const validDriveFolderUrl = driveFolderUrl === ""
      || (
        driveFolderUrl !== null
        && driveFolderUrl.length <= 300
        && driveFolderUrl.startsWith("https://drive.google.com/")
        && (/\/folders\/[a-zA-Z0-9_-]+/.test(driveFolderUrl) || /[?&]id=[a-zA-Z0-9_-]+/.test(driveFolderUrl))
      );
    if (!validDriveFolderUrl) {
      res.status(400).json({ error: "Enter a valid Google Drive folder link." });
      return;
    }
    req.body.driveFolderUrl = driveFolderUrl;
  }
  db.settings = { ...db.settings, ...(req.body || {}) };
  writeDb(db);
  res.json(db.settings);
});

app.get("/api/drive-gallery", async (req, res) => {
  const driveFolderUrl = String(readDb().settings.driveFolderUrl || "");
  const folderId = driveFolderUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1]
    || driveFolderUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/)?.[1];
  if (!folderId) {
    res.json({ files: [], nextPageToken: "", configured: false });
    return;
  }
  const apiKey = process.env.GOOGLE_DRIVE_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "Drive gallery is not configured." });
    return;
  }
  const pageTokenValue = req.query.pageToken;
  if (pageTokenValue !== undefined && (typeof pageTokenValue !== "string" || pageTokenValue.length > 400)) {
    res.status(400).json({ error: "Invalid page token." });
    return;
  }
  const pageToken = pageTokenValue || "";
  const cacheKey = `${folderId}:${pageToken}`;
  const cached = driveGalleryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.json(cached.data);
    return;
  }
  if (cached) driveGalleryCache.delete(cacheKey);

  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set("q", `'${folderId}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')`);
  url.searchParams.set("key", apiKey);
  url.searchParams.set("pageSize", "60");
  url.searchParams.set("orderBy", "createdTime desc");
  url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType)");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  if (pageToken) url.searchParams.set("pageToken", pageToken);

  try {
    const response = await fetch(url);
    if (!response.ok) {
      const errorText = await response.text();
      console.error("Drive gallery request failed.", {
        status: response.status,
        error: errorText.slice(0, 1000).split(apiKey).join("[redacted]"),
      });
      res.status(502).json({ error: "Could not load Drive photos." });
      return;
    }
    const result = await response.json();
    const files = (Array.isArray(result.files) ? result.files : []).flatMap((file) => {
      if (!/^[a-zA-Z0-9_-]+$/.test(file.id || "")) return [];
      return [{
        id: file.id,
        name: String(file.name || ""),
        type: String(file.mimeType || "").startsWith("video/") ? "video" : "image",
        thumb: `https://drive.google.com/thumbnail?id=${encodeURIComponent(file.id)}&sz=w600`,
        full: `https://drive.google.com/thumbnail?id=${encodeURIComponent(file.id)}&sz=w1600`,
        embed: `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/preview`,
      }];
    });
    const data = {
      files,
      nextPageToken: typeof result.nextPageToken === "string" ? result.nextPageToken : "",
      configured: true,
    };
    driveGalleryCache.set(cacheKey, { data, expiresAt: Date.now() + DRIVE_GALLERY_CACHE_TTL });
    res.json(data);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error("Drive gallery request failed.", errorMessage.split(apiKey).join("[redacted]"));
    res.status(502).json({ error: "Could not load Drive photos." });
  }
});

app.put("/api/settings/hero-media", requireAdmin, upload.single("media"), validateUploadedMedia, (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "A picture or video file is required." });
    return;
  }

  const db = readDb();
  const previousUrl = db.settings.heroVideoUrl;
  db.settings = {
    ...db.settings,
    heroVideoUrl: `/uploads/${req.file.filename}`,
    heroVideoType: mediaTypeFromFile(req.file),
    heroAspectRatio: aspectRatioFrom(req.body?.aspectRatio),
    heroObjectFit: objectFitFrom(req.body?.objectFit),
  };
  writeDb(db);
  deleteUploadFile(previousUrl);
  res.json(db.settings);
});

app.delete("/api/settings/hero-media", requireAdmin, (_req, res) => {
  const db = readDb();
  deleteUploadFile(db.settings.heroVideoUrl);
  db.settings = {
    ...db.settings,
    heroVideoUrl: "",
    heroVideoType: "",
    heroAspectRatio: "auto",
    heroObjectFit: "cover",
  };
  writeDb(db);
  res.json(db.settings);
});

app.put("/api/settings/owner-photo", requireAdmin, upload.single("media"), validateUploadedMedia, validateUploadedImage, (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "A profile photo is required." });
    return;
  }

  const db = readDb();
  const previousUrl = db.settings.ownerPhotoUrl;
  db.settings = {
    ...db.settings,
    ownerPhotoUrl: `/uploads/${req.file.filename}`,
    ownerPhotoId: "",
  };
  writeDb(db);
  deleteUploadFile(previousUrl);
  res.json(db.settings);
});

app.delete("/api/settings/owner-photo", requireAdmin, (_req, res) => {
  const db = readDb();
  deleteUploadFile(db.settings.ownerPhotoUrl);
  db.settings = {
    ...db.settings,
    ownerPhotoUrl: "",
    ownerPhotoId: "",
  };
  writeDb(db);
  res.json(db.settings);
});

// Categories
app.get("/api/categories", (_req, res) => {
  res.json(readDb().categories);
});

app.post("/api/categories", requireAdmin, upload.single("media"), validateUploadedMedia, (req, res) => {
  const title = String(req.body?.title || "").trim();
  if (!title) {
    if (req.file) deleteUploadFile(`/uploads/${req.file.filename}`);
    res.status(400).json({ error: "Category title is required." });
    return;
  }

  const db = readDb();
  const color1 = String(req.body?.color1 || "#f3e3b3");
  const color2 = String(req.body?.color2 || "#7a1c24");

  const category = {
    id: `cat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title,
    colors: [color1, color2],
    coverMediaUrl: req.file ? `/uploads/${req.file.filename}` : "",
    coverMediaType: req.file ? mediaTypeFromFile(req.file) : "",
    coverAspectRatio: req.file ? aspectRatioFrom(req.body?.aspectRatio) : "auto",
    coverObjectFit: req.file ? objectFitFrom(req.body?.objectFit) : "cover",
    items: [],
  };

  db.categories.push(category);
  writeDb(db);
  res.status(201).json(category);
});

app.put("/api/categories/reorder", requireAdmin, (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids)) {
    res.status(400).json({ error: "ids array is required." });
    return;
  }
  const db = readDb();
  const map = new Map(db.categories.map((c) => [c.id, c]));
  const reordered = ids.map((id) => map.get(id)).filter(Boolean);
  db.categories.forEach((c) => {
    if (!ids.includes(c.id)) reordered.push(c);
  });
  db.categories = reordered;
  writeDb(db);
  res.json(db.categories);
});

app.put("/api/categories/:id", requireAdmin, upload.single("media"), validateUploadedMedia, (req, res) => {
  const db = readDb();
  const idx = db.categories.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    if (req.file) deleteUploadFile(`/uploads/${req.file.filename}`);
    res.status(404).json({ error: "Category not found." });
    return;
  }

  const current = db.categories[idx];
  const next = { ...current };

  if (req.body?.title) next.title = String(req.body.title).trim();
  if (req.body?.color1 && req.body?.color2) {
    next.colors = [String(req.body.color1), String(req.body.color2)];
  }
  if (req.body?.clearCover === "true") {
    deleteUploadFile(current.coverMediaUrl);
    next.coverMediaUrl = "";
    next.coverMediaType = "";
    next.coverAspectRatio = "auto";
    next.coverObjectFit = "cover";
  }
  if (req.file) {
    deleteUploadFile(current.coverMediaUrl);
    next.coverMediaUrl = `/uploads/${req.file.filename}`;
    next.coverMediaType = mediaTypeFromFile(req.file);
    next.coverAspectRatio = aspectRatioFrom(req.body?.aspectRatio);
    next.coverObjectFit = objectFitFrom(req.body?.objectFit);
  } else if (req.body?.clearCover !== "true") {
    if (req.body?.aspectRatio !== undefined) {
      next.coverAspectRatio = aspectRatioFrom(req.body.aspectRatio);
    }
    if (req.body?.objectFit !== undefined) {
      next.coverObjectFit = objectFitFrom(req.body.objectFit);
    }
  }

  db.categories[idx] = next;
  writeDb(db);
  res.json(next);
});

app.delete("/api/categories/:id", requireAdmin, (req, res) => {
  const db = readDb();
  if (db.categories.length <= 1) {
    res.status(400).json({ error: "At least one category must remain." });
    return;
  }
  const target = db.categories.find((c) => c.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: "Category not found." });
    return;
  }

  deleteUploadFile(target.coverMediaUrl);
  (target.items || []).forEach(deleteItemUploads);

  db.categories = db.categories.filter((c) => c.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

// Category items (picture / video uploads inside a category)
app.post("/api/categories/:id/items", requireAdmin, upload.array("media", 6), validateUploadedMedia, (req, res) => {
  const db = readDb();
  const idx = db.categories.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    deleteRequestUploads(req);
    res.status(404).json({ error: "Category not found." });
    return;
  }

  const name = String(req.body?.name || "").trim();
  const files = requestUploads(req);
  if (!name || !files.length) {
    deleteRequestUploads(req);
    res.status(400).json({ error: "Item name and picture/video file are required." });
    return;
  }

  const aspectRatio = aspectRatioFrom(req.body?.aspectRatio);
  const objectFit = objectFitFrom(req.body?.objectFit);
  const media = files.map((file) => ({
    mediaUrl: `/uploads/${file.filename}`,
    mediaType: mediaTypeFromFile(file),
    aspectRatio,
    objectFit,
  }));
  const item = {
    id: `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    ...media[0],
    media,
    createdAt: new Date().toISOString(),
  };

  const cat = db.categories[idx];
  cat.items = [item, ...(cat.items || [])];
  writeDb(db);
  res.status(201).json(item);
});

app.post(
  "/api/categories/:id/items/:itemId/media",
  requireAdmin,
  upload.array("media", 6),
  validateUploadedMedia,
  (req, res) => {
    const db = readDb();
    const cat = db.categories.find((category) => category.id === req.params.id);
    if (!cat) {
      deleteRequestUploads(req);
      res.status(404).json({ error: "Category not found." });
      return;
    }

    const item = (cat.items || []).find((entry) => entry.id === req.params.itemId);
    if (!item) {
      deleteRequestUploads(req);
      res.status(404).json({ error: "Item not found." });
      return;
    }

    const files = requestUploads(req);
    const existingMedia = Array.isArray(item.media) && item.media.length
      ? item.media
      : [{
          mediaUrl: item.mediaUrl,
          mediaType: item.mediaType,
          aspectRatio: item.aspectRatio,
          objectFit: item.objectFit,
        }];
    if (!files.length || existingMedia.length + files.length > 6) {
      deleteRequestUploads(req);
      res.status(400).json({ error: "An item carousel can contain up to six photos or videos." });
      return;
    }

    item.media = [
      ...existingMedia,
      ...files.map((file) => ({
        mediaUrl: `/uploads/${file.filename}`,
        mediaType: mediaTypeFromFile(file),
        aspectRatio: item.aspectRatio || "auto",
        objectFit: objectFitFrom(item.objectFit),
      })),
    ];
    writeDb(db);
    res.json(item);
  }
);

app.put("/api/categories/:id/items/:itemId", requireAdmin, (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (!name || name.length > 60) {
    res.status(400).json({ error: "Item name must be between 1 and 60 characters." });
    return;
  }

  let subtitle;
  if (req.body?.subtitle !== undefined) {
    if (typeof req.body.subtitle !== "string" || req.body.subtitle.trim().length > 120) {
      res.status(400).json({ error: "Subtitle must be 120 characters or fewer." });
      return;
    }
    subtitle = req.body.subtitle.trim();
  }

  let keyPoints;
  if (req.body?.keyPoints !== undefined) {
    if (!Array.isArray(req.body.keyPoints)) {
      res.status(400).json({ error: "Key points must be an array of up to 5 short strings." });
      return;
    }
    if (
      req.body.keyPoints.some((point) => typeof point !== "string" || point.trim().length > 100)
    ) {
      res.status(400).json({ error: "Each key point must be 100 characters or fewer." });
      return;
    }
    keyPoints = req.body.keyPoints.map((point) => point.trim()).filter(Boolean);
    if (keyPoints.length > 5) {
      res.status(400).json({ error: "Enter no more than 5 key points." });
      return;
    }
  }

  const db = readDb();
  const cat = db.categories.find((category) => category.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: "Category not found." });
    return;
  }
  const itemIndex = (cat.items || []).findIndex((item) => item.id === req.params.itemId);
  if (itemIndex === -1) {
    res.status(404).json({ error: "Item not found." });
    return;
  }

  const item = cat.items[itemIndex];
  const aspectRatio = aspectRatioFrom(req.body?.aspectRatio);
  const objectFit = objectFitFrom(req.body?.objectFit);
  const updatedItem = {
    ...item,
    name,
    ...(subtitle !== undefined ? { subtitle } : {}),
    ...(keyPoints !== undefined ? { keyPoints } : {}),
    aspectRatio,
    objectFit,
    ...(Array.isArray(item.media) && item.media.length
      ? {
          media: item.media.map((media) => ({
            ...media,
            aspectRatio,
            objectFit,
          })),
        }
      : {}),
  };
  cat.items[itemIndex] = updatedItem;
  writeDb(db);
  res.json(updatedItem);
});

app.delete("/api/categories/:id/items/:itemId", requireAdmin, (req, res) => {
  const db = readDb();
  const cat = db.categories.find((c) => c.id === req.params.id);
  if (!cat) {
    res.status(404).json({ error: "Category not found." });
    return;
  }
  const target = (cat.items || []).find((i) => i.id === req.params.itemId);
  if (!target) {
    res.status(404).json({ error: "Item not found." });
    return;
  }
  deleteItemUploads(target);
  cat.items = (cat.items || []).filter((i) => i.id !== req.params.itemId);
  writeDb(db);
  res.json({ ok: true });
});

// Reviews
app.get("/api/reviews", (_req, res) => {
  res.json(readDb().reviews);
});

app.post("/api/reviews", publicWriteRateLimit, requireAdminForFeaturedReview, (req, res) => {
  const n = String(req.body?.n || "").trim();
  const r = Math.max(1, Math.min(5, Number(req.body?.r) || 5));
  const t = String(req.body?.t || "").trim();
  const source = req.body?.source === "visitor" ? "visitor" : "featured";
  if (!n || !t) {
    res.status(400).json({ error: "Reviewer name and text are required." });
    return;
  }
  const db = readDb();
  const entry = {
    id: `rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    n,
    r,
    t,
    source,
    createdAt: new Date().toISOString(),
  };
  db.reviews.unshift(entry);
  writeDb(db);
  res.status(201).json(entry);
});

app.delete("/api/reviews/:id", requireAdmin, (req, res) => {
  const db = readDb();
  db.reviews = db.reviews.filter((r) => r.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

// Inquiries
app.get("/api/inquiries", requireAdmin, (_req, res) => {
  res.json(readDb().inquiries);
});

app.post("/api/inquiries", publicWriteRateLimit, (req, res) => {
  const name = String(req.body?.name || "").trim();
  const phone = String(req.body?.phone || "").trim();
  if (!name || !phone) {
    res.status(400).json({ error: "Name and phone are required." });
    return;
  }
  const db = readDb();
  const entry = {
    id: `inq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    phone,
    date: String(req.body?.date || ""),
    message: String(req.body?.message || "").trim(),
    status: ["New", "Contacted", "Booked"].includes(req.body?.status) ? req.body.status : "New",
    createdAt: new Date().toISOString(),
  };
  db.inquiries.unshift(entry);
  writeDb(db);
  res.status(201).json(entry);
});

app.patch("/api/inquiries/:id", requireAdmin, (req, res) => {
  const db = readDb();
  const item = db.inquiries.find((i) => i.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: "Inquiry not found." });
    return;
  }
  if (["New", "Contacted", "Booked"].includes(req.body?.status)) {
    item.status = req.body.status;
  }
  writeDb(db);
  res.json(item);
});

app.delete("/api/inquiries/:id", requireAdmin, (req, res) => {
  const db = readDb();
  db.inquiries = db.inquiries.filter((i) => i.id !== req.params.id);
  writeDb(db);
  res.json({ ok: true });
});

// Backup / Restore / Reset
app.get("/api/export", requireAdmin, (_req, res) => {
  res.json({ exportedAt: new Date().toISOString(), ...readDb() });
});

app.post("/api/import", requireAdmin, (req, res) => {
  const payload = req.body;
  if (!payload || typeof payload !== "object") {
    res.status(400).json({ error: "Invalid JSON payload." });
    return;
  }
  const current = readDb();
  const next = {
    settings: payload.settings ? { ...current.settings, ...payload.settings } : current.settings,
    categories: Array.isArray(payload.categories) ? payload.categories : current.categories,
    reviews: Array.isArray(payload.reviews) ? payload.reviews : current.reviews,
    inquiries: Array.isArray(payload.inquiries) ? payload.inquiries : current.inquiries,
  };
  writeDb(next);
  res.json(next);
});

app.post("/api/reset", requireAdmin, (_req, res) => {
  clearAllUploads();
  const defaults = writeDb(getDefaultDb());
  res.json(defaults);
});

app.use((err, req, res, _next) => {
  const isMulterTypeError = String(err?.message || "").startsWith("Only JPEG, PNG");
  const isMulterError = err instanceof multer.MulterError;
  const status = err?.code === "LIMIT_FILE_SIZE"
    ? 413
    : isMulterTypeError
      ? 415
      : isMulterError
        ? 400
      : Number.isInteger(err?.status) && err.status >= 400 && err.status < 500
        ? err.status
        : 500;
  logSecurityEvent(req, status >= 500 ? "request_failed" : "request_rejected");
  res.status(status).json({
    error: status === 500 ? "Internal server error." : err?.message || "Bad request.",
  });
});

const listener = config.tlsKeyPath
  ? https.createServer({
      key: fs.readFileSync(config.tlsKeyPath),
      cert: fs.readFileSync(config.tlsCertPath),
    }, app)
  : http.createServer(app);

if (config.nodeEnv !== "test") {
  listener.listen(config.port, config.host, () => {
    console.log(`Backend listening on ${config.host}:${config.port}.`);
  });
}

export { app, listener };
