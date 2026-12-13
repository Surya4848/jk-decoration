import { MongoClient } from "mongodb";

const DATABASE_NAME = "decoration";
const COLLECTION_NAME = "website_data";
const SITE_KINDS = ["settings", "category", "review", "inquiry"];
let client;
let collection;

function copy(value) {
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(copy);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)]));
  }
  return value;
}

function invalidData(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function matches(document, query = {}) {
  return Object.entries(query).every(([key, expected]) => {
    if (expected && typeof expected === "object" && Array.isArray(expected.$in)) {
      return expected.$in.includes(document[key]);
    }
    if (expected && typeof expected === "object" && Array.isArray(expected.$nin)) {
      return !expected.$nin.includes(document[key]);
    }
    return document[key] === expected;
  });
}

class MemoryCollection {
  documents = new Map();

  find(query) {
    return {
      toArray: async () => Array.from(this.documents.values())
        .filter((document) => matches(document, query))
        .map(copy),
    };
  }

  async findOne(query) {
    const document = Array.from(this.documents.values()).find((entry) => matches(entry, query));
    return document ? copy(document) : null;
  }

  async createIndex() {}

  async insertOne(document) {
    if (this.documents.has(document._id)) {
      const error = new Error("Duplicate key.");
      error.code = 11000;
      throw error;
    }
    this.documents.set(document._id, copy(document));
    return { insertedId: document._id };
  }

  async replaceOne(filter, replacement, options = {}) {
    const existing = Array.from(this.documents.values()).find((entry) => matches(entry, filter));
    if (!existing && !options.upsert) return { matchedCount: 0, modifiedCount: 0 };
    const id = existing?._id || replacement._id;
    this.documents.set(id, copy({ ...replacement, _id: id }));
    return { matchedCount: existing ? 1 : 0, modifiedCount: 1, upsertedId: existing ? null : id };
  }

  async deleteOne(filter) {
    const document = Array.from(this.documents.values()).find((entry) => matches(entry, filter));
    if (!document) return { deletedCount: 0 };
    this.documents.delete(document._id);
    return { deletedCount: 1 };
  }

  async deleteMany(filter) {
    let deletedCount = 0;
    for (const [id, document] of this.documents) {
      if (matches(document, filter)) {
        this.documents.delete(id);
        deletedCount += 1;
      }
    }
    return { deletedCount };
  }

  async bulkWrite(operations, options = {}) {
    for (const operation of operations) {
      await this.replaceOne(
        operation.replaceOne.filter,
        operation.replaceOne.replacement,
        { upsert: operation.replaceOne.upsert, session: options.session },
      );
    }
  }
}

class MemoryClient {
  async connect() {}

  db() {
    return { collection: () => collection };
  }

  startSession() {
    return {
      withTransaction: async (operation) => {
        const snapshot = new Map(Array.from(collection.documents, ([id, document]) => [id, copy(document)]));
        try {
          await operation();
        } catch (error) {
          collection.documents = snapshot;
          throw error;
        }
      },
      endSession: async () => {},
    };
  }

  async close() {}
}

export const DEFAULT_CATEGORIES = [
  { id: "cat-premium-decorations", title: "Premium Decorations", colors: ["#f3e3b3", "#d9b53f"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-gold-decorations", title: "Gold Decorations", colors: ["#fff1c1", "#b8901c"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-silver-decorations", title: "Silver Decorations", colors: ["#e6e6ea", "#8c8c99"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-muhurtham-stage", title: "Muhurtham Stage", colors: ["#ffd9a8", "#c4561a"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-maalai-garlands", title: "Maalai Garlands", colors: ["#ffc4cf", "#b2234c"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-reception-stage", title: "Reception Stage", colors: ["#e9d5ff", "#7a3fb0"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-haldi-mehendi", title: "Haldi & Mehendi", colors: ["#d9f2b4", "#5f9a1f"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-outdoor-decoration", title: "Outdoor Decoration", colors: ["#c9ecf5", "#2f8aa6"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
  { id: "cat-balloon-birthday", title: "Balloon & Birthday", colors: ["#ffe0b8", "#e0771c"], coverMediaUrl: "", coverMediaType: "", coverMediaCloudinaryPublicId: "", coverMediaCloudinaryResourceType: "", items: [] },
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
  heroVideoCloudinaryPublicId: "",
  heroVideoCloudinaryResourceType: "",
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
  ownerPhotoCloudinaryPublicId: "",
  ownerPhotoCloudinaryResourceType: "",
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

export async function connectDb(uri = process.env.MONGODB_URI, { ensureIndexes = true } = {}) {
  if (collection) return collection;
  if (process.env.NODE_ENV === "test" && !uri) {
    client = new MemoryClient();
    collection = new MemoryCollection();
  } else {
    if (!uri) throw new Error("MONGODB_URI is required; JSON storage is not used as a fallback.");
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    await client.connect();
    collection = client.db(DATABASE_NAME).collection(COLLECTION_NAME);
  }

  if (ensureIndexes) {
    await collection.createIndex({ kind: 1 }, { name: "website_data_kind" });
    await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "auth_expiration" });
  }
  return collection;
}

export async function closeDb() {
  if (client) await client.close();
  client = undefined;
  collection = undefined;
}

export function getCollection() {
  if (!collection) throw new Error("MongoDB has not been initialized.");
  return collection;
}

export async function hasStoredSiteData() {
  return Boolean(await getCollection().findOne({ kind: { $in: SITE_KINDS } }));
}

function stateDocuments(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw invalidData("Database update must be a JSON object.");
  }
  if (data.settings !== undefined && (!data.settings || typeof data.settings !== "object" || Array.isArray(data.settings))) {
    throw invalidData("Database settings must be an object.");
  }
  for (const key of ["categories", "reviews", "inquiries"]) {
    if (data[key] !== undefined && !Array.isArray(data[key])) {
      throw invalidData(`Database ${key} must be an array.`);
    }
  }
  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  const categories = Array.isArray(data.categories) ? data.categories : [];
  const reviews = Array.isArray(data.reviews) ? data.reviews : [];
  const inquiries = Array.isArray(data.inquiries) ? data.inquiries : [];
  if ([...categories, ...reviews, ...inquiries].some(
    (entry) => !entry || typeof entry !== "object" || Array.isArray(entry),
  )) {
    throw invalidData("Database records must be objects.");
  }
  for (const category of categories) {
    if (category.items !== undefined && !Array.isArray(category.items)) {
      throw invalidData("Category items must be an array.");
    }
    for (const item of category.items || []) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw invalidData("Category items must be objects.");
      }
      if (item.media !== undefined && !Array.isArray(item.media)) {
        throw invalidData("Item media must be an array.");
      }
      if ((item.media || []).some((media) => !media || typeof media !== "object" || Array.isArray(media))) {
        throw invalidData("Item media entries must be objects.");
      }
    }
  }
  const documents = [
    { _id: "site:settings", kind: "settings", data: settings },
    ...categories.map((entry, position) => ({
      _id: `site:category:${entry.id}`,
      kind: "category",
      id: entry.id,
      position,
      data: entry,
    })),
    ...reviews.map((entry, position) => ({
      _id: `site:review:${entry.id}`,
      kind: "review",
      id: entry.id,
      position,
      data: entry,
    })),
    ...inquiries.map((entry, position) => ({
      _id: `site:inquiry:${entry.id}`,
      kind: "inquiry",
      id: entry.id,
      position,
      data: entry,
    })),
  ];
  for (const kind of ["category", "review", "inquiry"]) {
    const records = documents.filter((document) => document.kind === kind);
    const ids = records.map((document) => document.id);
    if (ids.some((id) => typeof id !== "string" || !id || id.length > 256)) {
      throw invalidData(`Every ${kind} record must have a valid ID.`);
    }
    if (new Set(ids).size !== ids.length) {
      throw invalidData(`Duplicate ${kind} IDs are not allowed.`);
    }
  }
  return documents;
}

export function validateDbData(data) {
  stateDocuments(data);
  return true;
}

export async function readDb(session) {
  const documents = await getCollection().find(
    { kind: { $in: SITE_KINDS } },
    session ? { session } : undefined,
  ).toArray();
  const ordered = (kind) => documents
    .filter((document) => document.kind === kind)
    .sort((left, right) => left.position - right.position)
    .map((document) => document.data);
  if (!documents.length) return getDefaultDb();
  const settingsDocument = documents.find((document) => document.kind === "settings");
  return {
    settings: { ...DEFAULT_SETTINGS, ...(settingsDocument?.data || {}) },
    categories: ordered("category"),
    reviews: ordered("review"),
    inquiries: ordered("inquiry"),
  };
}

export async function writeDb(data, session) {
  const targetCollection = getCollection();
  const documents = stateDocuments(data);
  const options = session ? { session } : {};
  await targetCollection.bulkWrite(
    documents.map((document) => ({
      replaceOne: {
        filter: { _id: document._id },
        replacement: document,
        upsert: true,
      },
    })),
    { ordered: true, ...options },
  );
  await targetCollection.deleteMany(
    { kind: { $in: SITE_KINDS }, _id: { $nin: documents.map((document) => document._id) } },
    options,
  );
  return data;
}

export async function updateDb(mutator) {
  if (typeof mutator !== "function") throw new Error("Database update requires a mutator.");
  return runDbTransaction(async (session) => {
    const state = await readDb(session);
    const result = await mutator(state);
    await writeDb(state, session);
    return result;
  });
}

export async function runDbTransaction(operation) {
  if (!client) throw new Error("MongoDB has not been initialized.");
  const session = client.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await operation(session);
    });
  } finally {
    await session.endSession();
  }
  return result;
}
