# Jk.orchid Decor

Full-stack wedding & event decorations web application with a storefront (`index.html`), responsive Admin Panel (`admin.html`), and Node/Express API + media upload backend.

## Setup & Running

### 1. Start the Backend (`http://localhost:3001`)

```bash
cd backend
npm install
npm test    # Run admin authentication tests
npm start
```

The backend loads `backend/.env` when started with these npm scripts. Copy `backend/.env.example` to `backend/.env` and keep the latter private; it is Git-ignored. The admin panel is for signing in and does not create accounts. Provision the first admin from the backend using the command below.

To configure or replace the admin login from `backend/.env`, set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` there, then run `npm run admin:configure` from `backend`. This explicit command replaces the current account; the password is stored as a salted hash in ignored runtime data. The live server removes those variables from its process environment. Use a unique password of at least 10 characters, and never commit `.env`.

### Security and deployment

- Production startup requires `NODE_ENV=production`, an HTTPS `PUBLIC_ORIGIN`, `DB_DIR` set to the persistent disk mount root, an absolute `ADMIN_AUTH_FILE` inside that root, and either both TLS certificate paths or a configured trusted `TRUST_PROXY`. For Render behind its reverse proxy, mount the disk at `/var/data` and set `DB_DIR=/var/data`, `ADMIN_AUTH_FILE=/var/data/admin-auth.json`, `HOST=0.0.0.0`, `TRUST_PROXY=1`, and `PUBLIC_ORIGIN=https://jk-decoration.vercel.app`; uploads default to `/var/data/uploads`, and Render provides `PORT`. The backend verifies the mount before using it, never creates or changes permissions on the mount root, and fails startup rather than falling back to temporary storage. Do not trust arbitrary forwarded headers. The backend binds to `127.0.0.1` in development and `0.0.0.0` in production by default.
- Admin writes require a same-origin request and a per-session CSRF token. Sessions use `HttpOnly`, `SameSite=Strict`, and production-only `Secure` cookies, expire after 12 hours, and are invalidated when credentials change. HTTPS/HSTS must also be configured on the public proxy or static frontend host.
- API responses use Helmet headers; the Vite dev/preview servers set frontend CSP and related headers. For any other static hosting provider, configure equivalent CSP, `frame-ancestors`, `Referrer-Policy`, `X-Content-Type-Options`, and HSTS headers at that host.
- Same-origin requests are enforced and CORS is not enabled. API and authentication rate limits use an in-memory store; use a shared rate-limit store before running multiple backend instances. Security events are emitted as structured JSON to stdout without credentials; forward logs to a protected monitoring service and apply a retention policy.
- The database is a local JSON file, not SQL, so parameterized SQL queries do not apply. Writes are atomic and data/auth files are private on POSIX systems; keep `backend/data` and `backend/uploads` outside public/static hosting and protect the Windows directory ACLs. Back up the data securely.
- Uploads accept JPEG, PNG, WebP, GIF, MP4, or WebM, verify file signatures, cap images at 20 MB and videos at 100 MB. Password reset uses single-use 15-minute tokens; configure SMTP settings in `.env` before enabling email reset in production.
- The backend uses only one local process by default. It does not configure a database encryption key or external log service; deployments handling sensitive customer data should use encrypted storage/backups and managed monitoring.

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
