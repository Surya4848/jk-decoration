import { replaceAdminAccount } from "./auth.js";
import { closeDb, connectDb } from "./db.js";

const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!ADMIN_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
  throw new Error("Set ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD in backend/.env first.");
}

await connectDb();
try {
  await replaceAdminAccount({
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });
  console.log("Admin account configured.");
} finally {
  await closeDb();
}
