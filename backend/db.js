import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  DATA_DIR,
  DB_PATH,
  ensurePersistentDirectory,
  ensurePrivateDirectory,
  isPathWithin,
} from "./storage.js";

const isProduction = process.env.NODE_ENV === "production";
export const UPLOADS_DIR = path.resolve(
  process.env.UPLOADS_DIR
    || (isProduction ? path.join(DATA_DIR, "uploads") : path.join(import.meta.dirname, "uploads"))
);

if (isProduction && !isPathWithin(DATA_DIR, DB_PATH)) {
  throw new Error("DB_PATH must be inside DB_DIR in production.");
}
if (isProduction && !isPathWithin(DATA_DIR, UPLOADS_DIR)) {
  throw new Error("UPLOADS_DIR must be inside DB_DIR in production.");
}

export const DEFAULT_CATEGORIES = [
  { id: "cat-premium-decorations", title: "Premium Decorations", colors: ["#f3e3b3", "#d9b53f"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-gold-decorations", title: "Gold Decorations", colors: ["#fff1c1", "#b8901c"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-silver-decorations", title: "Silver Decorations", colors: ["#e6e6ea", "#8c8c99"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-muhurtham-stage", title: "Muhurtham Stage", colors: ["#ffd9a8", "#c4561a"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-maalai-garlands", title: "Maalai Garlands", colors: ["#ffc4cf", "#b2234c"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-reception-stage", title: "Reception Stage", colors: ["#e9d5ff", "#7a3fb0"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-haldi-mehendi", title: "Haldi & Mehendi", colors: ["#d9f2b4", "#5f9a1f"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-outdoor-decoration", title: "Outdoor Decoration", colors: ["#c9ecf5", "#2f8aa6"], coverMediaUrl: "", coverMediaType: "", items: [] },
  { id: "cat-balloon-birthday", title: "Balloon & Birthday", colors: ["#ffe0b8", "#e0771c"], coverMediaUrl: "", coverMediaType: "", items: [] },
];

export const DEFAULT_REVIEWS = [
  {
    id: "rev-base-1",
    n: "Priya & Karthik",
    r: 5,
    t: "Our wedding stage looked like a dream. Every detail was perfect and the team was so patient with us.",
    source: "featured",
  },
  {
    id: "rev-base-2",
    n: "Meena Rajan",
    r: 5,
    t: "Beautiful garlands and a grand muhurtham stage. All our guests kept asking who did the decoration!",
    source: "featured",
  },
  {
    id: "rev-base-3",
    n: "Suresh Kumar",
    r: 4,
    t: "Very professional work, delivered on time. The reception decoration was elegant and well planned.",
    source: "featured",
  },
];

export const DEFAULT_SETTINGS = {
  brandName: "Jk.orchid",
  brandTag: "Decor",
  adminName: "Admin",
  whatsapp: "919000000000",
  whatsappUrl: "",
  phone1: "+91 90000 00000",
  facebook: "",
  instagram: "https://instagram.com/",
  driveFolderUrl: "",
  gmail: "",
  siteFontFamily: "",
  sitePrimaryColor: "",
  siteAccentColor: "",
  heroTitle: "We Design Your Dream Day With Us!",
  heroSubtitle: "Mandaps, stages, garlands and florals crafted for your perfect wedding.",
  heroCta: "Book a Consultation",
  heroVideoUrl: "",
  heroVideoType: "",
  heroAspectRatio: "auto",
  heroObjectFit: "cover",
  statYears: "20+",
  statEvents: "1500+",
  statHappiness: "100%",
  ownerHeading: "The Person Behind Your Celebrations",
  ownerName: "Surya",
  ownerRole: "Owner",
  ownerDegree: "B Tech IT",
  ownerIntro: "Thoughtful decoration for weddings and life's special celebrations.",
  ownerSpecialties: "Weddings, Receptions, Engagements, Baby showers, Birthdays, Corporate events",
  ownerPhotoUrl: "",
  ownerPhotoId: "",
  locationDescription: "We create custom wedding and event decorations in Kalasapakkam and nearby areas. Use the map to explore the location or get directions.",
  contactBadge: "Almost done!",
  contactEyebrow: "ONE QUESTION AT A TIME",
  contactCategoryQuestion: "What would you like decorated?",
  contactStyleQuestion: "Pick a style you like",
  contactBudgetQuestion: "What's your estimated budget?",
  contactNameQuestion: "What's your name?",
  contactDateQuestion: "When is the wedding?",
  contactDetailsQuestion: "Anything else we should know?",
  contactMobileQuestion: "Last one: your mobile number?",
  contactBudgets: "Under ₹50,000\n₹50,000 – ₹1,00,000\n₹1,00,000 – ₹2,00,000\n₹2,00,000 and above\nNot decided yet",
  contactSummaryTitle: "Looks good",
  contactConfirmLabel: "Confirm & Send on WhatsApp",
  contactRestartLabel: "Start over",
};

export function getDefaultDb() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, colors: [...c.colors], items: [] })),
    reviews: DEFAULT_REVIEWS.map((r) => ({ ...r })),
    inquiries: [],
  };
}

export function ensureStorage({ mountInfoText } = {}) {
  if (isProduction) {
    ensurePersistentDirectory(DATA_DIR, DATA_DIR, mountInfoText);
    ensurePersistentDirectory(path.dirname(DB_PATH), DATA_DIR, mountInfoText);
    ensurePersistentDirectory(UPLOADS_DIR, DATA_DIR, mountInfoText);
  } else {
    ensurePrivateDirectory(DATA_DIR);
    ensurePrivateDirectory(UPLOADS_DIR);
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(getDefaultDb(), null, 2), { encoding: "utf8", mode: 0o600 });
  } else if (process.platform !== "win32") {
    fs.chmodSync(DB_PATH, 0o600);
  }
}

export function readDb() {
  ensureStorage();
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  } catch (error) {
    throw new Error("Database file is unreadable or contains invalid JSON.", { cause: error });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Database file must contain a JSON object.");
  }
  return {
    settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
    categories: Array.isArray(parsed.categories) ? parsed.categories : getDefaultDb().categories,
    reviews: Array.isArray(parsed.reviews) ? parsed.reviews : getDefaultDb().reviews,
    inquiries: Array.isArray(parsed.inquiries) ? parsed.inquiries : [],
  };
}

export function writeDb(data) {
  ensureStorage();
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Database update must be a JSON object.");
  }
  const temporaryPath = path.join(DATA_DIR, `.db-${randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(data, null, 2), "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporaryPath, DB_PATH);
    if (process.platform !== "win32") fs.chmodSync(DB_PATH, 0o600);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
  return data;
}

export function deleteUploadFile(mediaUrl) {
  if (!mediaUrl || typeof mediaUrl !== "string" || !mediaUrl.startsWith("/uploads/")) return;
  const filename = path.basename(mediaUrl);
  const fullPath = path.resolve(UPLOADS_DIR, filename);
  if (!fullPath.startsWith(UPLOADS_DIR)) return;
  try {
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // Ignore file cleanup failures
  }
}

export function clearAllUploads() {
  ensureStorage();
  try {
    for (const name of fs.readdirSync(UPLOADS_DIR)) {
      const target = path.join(UPLOADS_DIR, name);
      if (fs.statSync(target).isFile()) {
        fs.unlinkSync(target);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}
