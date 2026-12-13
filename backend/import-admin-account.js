import dns from "node:dns";
import fs from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";

export function parseArguments(argv) {
  let authFile = "";
  let dnsServer = "";
  let mode = "";
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--auth-file") {
      const value = argv[index + 1];
      if (authFile || !value || value.startsWith("--")) {
        throw new Error("--auth-file must be supplied once with a path.");
      }
      authFile = value;
      index += 1;
    } else if (argument === "--dns-server") {
      const value = argv[index + 1];
      if (dnsServer || !value || value.startsWith("--") || isIP(value) === 0) {
        throw new Error("--dns-server must be supplied once with an IPv4 or IPv6 address literal.");
      }
      dnsServer = value;
      index += 1;
    } else if (argument === "--apply" || argument === "--dry-run") {
      const nextMode = argument === "--apply" ? "apply" : "dry-run";
      if (mode && mode !== nextMode) {
        throw new Error("Choose either --apply or --dry-run, not both.");
      }
      mode = nextMode;
    } else {
      throw new Error("Unknown option; use --auth-file, --dns-server, --dry-run, or --apply.");
    }
  }
  if (!authFile) throw new Error("Use --auth-file <path> to select the original backup.");
  return { authFile, dnsServer, mode: mode || "dry-run" };
}

export function configureDnsServer(dnsServer) {
  if (!dnsServer) return;
  if (isIP(dnsServer) === 0) {
    throw new Error("--dns-server must be an IPv4 or IPv6 address literal.");
  }
  dns.setServers([dnsServer]);
}

async function loadAdminBackup(authFile, validateAdminImportAccount) {
  let source;
  try {
    source = JSON.parse(await fs.readFile(path.resolve(authFile), "utf8"));
  } catch {
    throw new Error("Admin backup could not be read or parsed.");
  }
  const account = validateAdminImportAccount(source);
  if (source.email !== account.email) {
    throw new Error("Source admin email must already be normalized; refusing to alter it.");
  }
  return source;
}

async function main() {
  const { authFile, dnsServer, mode } = parseArguments(process.argv.slice(2));
  configureDnsServer(dnsServer);

  const { validateAdminImportAccount } = await import("./auth.js");
  const source = await loadAdminBackup(authFile, validateAdminImportAccount);

  if (mode === "dry-run") {
    console.log("Dry run passed: admin backup is valid and canonical. No database changes were made.");
    console.log("Target: decoration.website_data; apply will refuse if any admin account already exists.");
    return;
  }

  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required to apply the admin import.");
  }
  const [{ closeDb, connectDb }, { importAdminAccountIfAbsent }] = await Promise.all([
    import("./db.js"),
    import("./auth.js"),
  ]);
  try {
    await connectDb(undefined, { ensureIndexes: false });
    await importAdminAccountIfAbsent(source);
    console.log("Admin account imported into decoration.website_data.");
  } finally {
    await closeDb();
  }
}

export function sanitizeImportError(error) {
  const rawName = typeof error?.name === "string" ? error.name : "Error";
  const rawCode = error?.code ?? error?.cause?.code ?? "unknown";
  const name = /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(rawName) ? rawName : "Error";
  const code = /^[A-Za-z0-9_-]{1,64}$/.test(String(rawCode)) ? String(rawCode) : "unknown";
  const message = String(error?.message || "No error message was provided.")
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "[MongoDB URI redacted]")
    .replace(/\b(passwordHash|salt|password|token|username)\s*[:=]\s*("[^"]*"|'[^']*'|[^,\s}\]]+)/gi, "$1=[redacted]")
    .replace(/\b[A-F0-9]{32,}\b/gi, "[hex value redacted]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email redacted]")
    .replace(/\s+/g, " ")
    .slice(0, 400);
  return { name, code, message };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === path.resolve(import.meta.filename)) {
  try {
    await main();
  } catch (error) {
    console.error(`Admin-only import failed: ${JSON.stringify(sanitizeImportError(error))}`);
    process.exitCode = 1;
  }
}
