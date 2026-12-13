# Jk.orchid Decor

Full-stack wedding & event decorations web application with a storefront (`index.html`), responsive Admin Panel (`admin.html`), and Node/Express API + media upload backend.

## Setup & Running

### 1. Start the Backend (`http://localhost:3001`)

```bash
cd backend
npm install
npm test    # Run the backend test suite
npm start
```

The backend loads `backend/.env` when started with these npm scripts. Copy `backend/.env.example` to `backend/.env` and keep the latter private; it is Git-ignored. Configure `MONGODB_URI` and `CLOUDINARY_URL` before starting the backend. Website data and admin authentication use MongoDB Atlas (`decoration.website_data`); uploaded media is stored in Cloudinary. The Admin Panel remains login-only; account setup uses the existing protected `/api/auth/setup` endpoint or the explicit backend command below (no setup page was added).

To explicitly configure or replace the admin login, set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in the private `.env`, then run `npm run admin:configure` from `backend`. This command writes only a salted scrypt hash to MongoDB and clears active sessions. The live server removes these variables from its process environment. Use a unique password of at least 10 characters, and never commit `.env`.

### Security and deployment

- Production requires `NODE_ENV=production`, `MONGODB_URI`, `CLOUDINARY_URL`, an HTTPS `PUBLIC_ORIGIN`, and either both TLS certificate paths or a trusted `TRUST_PROXY`. On Render, set `HOST=0.0.0.0`, `TRUST_PROXY=1`, and `PUBLIC_ORIGIN=https://jk-decoration.vercel.app`; Render provides `PORT`. `DB_DIR`/`UPLOADS_DIR` are optional and only needed to serve old `/uploads/...` files while they are retained. The app does not fall back to JSON or temporary website storage if MongoDB is unavailable. Do not trust arbitrary forwarded headers. The backend binds to `127.0.0.1` in development and `0.0.0.0` in production by default. Use Node.js 20.19 or newer.
- Admin writes require a same-origin request and a per-session CSRF token. Session and one-time reset-token digests are stored in MongoDB with expiry; cookies remain `HttpOnly`, `SameSite=Strict`, and production-only `Secure`, and sessions expire after 12 hours or when credentials change. HTTPS/HSTS must also be configured on the public proxy or static frontend host.
- API responses use Helmet headers; the Vite dev/preview servers set frontend CSP and related headers. For any other static hosting provider, configure equivalent CSP, `frame-ancestors`, `Referrer-Policy`, `X-Content-Type-Options`, and HSTS headers at that host.
- Same-origin requests are enforced and CORS is not enabled. API and authentication rate limits use an in-memory store; use a shared rate-limit store before running multiple backend instances. Security events are emitted as structured JSON to stdout without credentials; forward logs to a protected monitoring service and apply a retention policy.
- MongoDB uses one typed document per site record in `decoration.website_data`; the admin record retains scrypt salt/hash and never stores a plaintext password. Use Atlas backups and restrict database/network access. The legacy JSON files are only migration inputs and are not used as a runtime fallback.
- Public pages receive Server-Sent Events from `/api/live-updates`; MongoDB Change Streams publish resource invalidations, and browsers refetch only changed settings, categories, or reviews. Atlas must support Change Streams. EventSource reconnects trigger a full public-data reconciliation; no new environment variables are required.
- Uploads accept JPEG, PNG, WebP, GIF, MP4, or WebM, verify file signatures, cap images at 20 MB and videos at 100 MB. New uploads and deletions use Cloudinary; old local media remains available through `/uploads` while retained. Password reset uses single-use 15-minute tokens; configure SMTP settings in `.env` before enabling email reset in production.
- The backend uses only one local process by default. It does not configure a database encryption key or external log service; deployments handling sensitive customer data should use encrypted storage/backups and managed monitoring.

### Migrating existing JSON and uploads

Back up the actual Render JSON database, admin auth file, and uploads before migration; the files in a local checkout may not match the live service. Keep the originals unchanged until post-cutover verification. The migration command is a dry run unless `--apply` is passed, validates all referenced upload files before uploading, deduplicates media by source filename, and reports aggregate counts only. Supplying `--auth-file` imports the existing salted hash; without it, no admin account is created.

```powershell
cd backend
npm run migrate:json -- --source-db "D:\backup\db.json" --source-uploads "D:\backup\uploads"
npm run migrate:json -- --source-db "D:\backup\db.json" --source-uploads "D:\backup\uploads" --auth-file "D:\backup\admin-auth.json" --apply
```

For the previous Render disk layout, run the equivalent command in Render Shell with the old files still present: `--source-db /var/data/db.json --source-uploads /var/data/uploads --auth-file /var/data/admin-auth.json`. Omit `--auth-file` if no recoverable admin file exists; the migration never creates an account.

Set `MONGODB_URI` and `CLOUDINARY_URL` privately in the environment before applying. Freeze site writes for the final import. If the target collection already has site data, the tool refuses to overwrite it unless `--replace-state` is explicitly added after verifying a backup. The migration is repeatable with deterministic Cloudinary IDs; it never deletes source JSON or media files. Verify the API and media before resuming writes.

### Restoring only an existing admin account

Use the admin-only importer when site data is already in MongoDB. It validates the original backup, preserves its canonical email and scrypt fields, inserts only the `auth:account` / `admin-account` document (without creating indexes), and refuses to proceed if any admin account already exists. The default is a local-file-only dry run; `--apply` is required to connect to MongoDB and insert the account. Confirm that the backup is the intended original and that `MONGODB_URI` points to the correct Atlas target before applying.

On Windows systems where Node's configured DNS stub is unavailable, pass `--dns-server <IP>` to override DNS for this CLI process only. It accepts an IPv4 or IPv6 address literal; omitting it keeps the system DNS configuration. This option is not used by the production server.

```powershell
cd backend
npm run auth:import -- --auth-file "data/admin-auth.json" --dry-run
npm run auth:import -- --auth-file "data/admin-auth.json" --dns-server 8.8.8.8 --apply
```

### 2. Start the Frontend (`http://localhost:4173`)

```bash
cd frontend
npm install
npm run check   # Validate HTML (index.html, admin.html) & lint JS
npm run dev     # Start Vite dev server with /api and /uploads proxied to :3001
npm run build   # Build production bundle into frontend/dist/
```
- After a first visit while online, the service worker caches an offline connection page and its mini-game. If a later page navigation fails or the browser goes offline, the cached page is shown; service workers require HTTPS (localhost is supported for development).
- The admin panel is login-only. Provision the admin from the backend before signing in; for remote deployment, protect backend access and set `ADMIN_SETUP_KEY` before starting the server. Serve the site over HTTPS in production.
- In **Admin Panel → Site Settings**, paste a CSS `font-family` value (for example `font-family: "Lora", Georgia, serif;`) and CSS color values such as `#7a1c24`. Preview the changes, then select **Save Settings** to apply them across the storefront and admin panel. Google Fonts load when available.
- In the admin upload sections, picture previews show the full image first. Selecting a preset ratio center-crops the actual picture; use **Crop** to adjust the area or **Free crop** for any shape. The top-right **×** removes the pending upload. Confirm to upload; videos remain uncropped. Homepage background media can be up to 100 MB.
