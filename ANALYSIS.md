# Code Analysis: `d:\wedding-decor.html`

## 1. Overview
`d:\wedding-decor.html` (329 lines) is a self-contained, single-file static website for **Shubh Mangalam Decor**, a wedding & event decoration business. It bundles HTML5 markup, CSS3 styling (with light/dark theme support), inline SVG illustrations, and vanilla ES2018+ JavaScript in one document.

## 2. Architecture & Sections
- **Head & Typography (lines 1–8)**: Loads `Playfair Display` (weights `500`, `700`) and `Poppins` (weights `400`, `500`) from Google Fonts, with `viewport-fit=cover` for notched mobile devices.
- **Styling (lines 9–142)**:
  - CSS custom properties (`--bg`, `--card`, `--ink`, `--muted`, `--gold`, `--gold2`, `--line`, `--shadow`) with automatic `@media (prefers-color-scheme:dark)` and `[data-theme="dark"]` / `[data-theme="light"]` overrides.
  - Responsive layout (`@media(min-width:700px)`) and `@media(prefers-reduced-motion:reduce)` support.
- **Markup (lines 144–244)**:
  - `#splash` loading screen (1.6s timeout).
  - Inline `<svg>` `<symbol>` definitions (`#arch`, `#chand`).
  - Sticky `<header>` with call/Instagram links, hamburger toggle (`#burger`), and slide-down `#menu`.
  - Main sections: `.hero`, `#services` (9 category cards), `#gallery-preview` (4-tile masonry), `#about` (20+ years / 1500+ events / 100% stats + `#rcard` review carousel), `#contact` (WhatsApp booking form `#f`).
  - Overlays & widgets: `.float` interactive animated SVG cat quick-action menu (WhatsApp + Call), `#lb` lightbox modal, `#rv` star-rating prompt modal, `#gpage` full gallery overlay (`#gallery`), `#album` category album overlay (`#albums`).
- **Client-side Logic (lines 246–327)**:
  - Category card generation (`cats`) + `IntersectionObserver` reveal animation.
  - Hash-based overlay routing (`#gallery`, `#albums`) via `hashchange`, `history.back()`, and `history.replaceState()`.
  - Lightbox navigation supporting click, keyboard (`Escape`, `ArrowLeft`, `ArrowRight`), and touch swipe (`touchstart`/`touchend`).
  - Client review carousel (`baseRev` merged with `localStorage` key `"myrev"`) and one-time prompt (`localStorage` key `"rvdone"`) triggered at 35% visibility of `#contact`.
  - Indian mobile number validation (`+91` / `91` / `0` prefix stripping, `^[6-9]\d{9}$`), Unicode letter name validation (`\p{L}`, `\p{M}`), and date minimum (`tdy`).

## 3. Requirements & Dependencies
- **Runtime**: Zero third-party JS libraries; pure browser DOM APIs (`IntersectionObserver`, `localStorage`, `history`, `URL` / `encodeURIComponent`, ES2018 Unicode regex property escapes).
- **External Network Assets**: Google Fonts (`fonts.googleapis.com`).
- **External Integrations**: `wa.me/919000000000` (WhatsApp deep links), `tel:` links, `https://instagram.com/`.
- **Tooling Added in Modular Project**:
  - `vite` (`dev`, `build`, `preview`) for local development server and production bundling.
  - `eslint` for JavaScript static analysis.
  - `html-validate` for HTML5 validation.

## 4. Issues & Improvement Opportunities Found
1. **Monolithic Single File**: HTML, CSS, SVG, data, and JS all live in one 329-line file (`d:\wedding-decor.html`), making maintenance, caching, and linting difficult.
2. **Implicit Global Element Lookups (line 281)**: `n.value`, `p.value`, `d.value`, `m.value` inside `#f` `onsubmit` rely on browser legacy named-element globals (`window.n`, etc.) rather than `document.getElementById(...)`, which breaks in strict ES modules.
3. **Dead CSS Selectors (lines 119–124)**: `.cat .head`, `.cat .eye`, `.cat .paw` and `@keyframes bob` / `@keyframes wave` are unused; the cat SVG actually uses `.ch`, `.ce`, `.cear`, and `.ct`.
4. **Splash Background Contrast (line 62)**: `#splash` hardcodes `#b9b9b9`, which clashes with the warm cream/dark-brown `--bg` theme tokens.
5. **Keyboard & Accessibility Gaps**:
   - Masonry tiles in `fillGal` (line 253) and `openAlbum` (line 258) are `<div>` elements without `role="button"`, `tabindex="0"`, or `keydown` handlers.
   - `#rv` modal, `#album`, `#gpage`, and `#menu` lack `Escape` key dismissal.
   - `#rt` (review textarea, line 224) is not wrapped in `.fld` with a `.fe` error container like `#rn`.
6. **Placeholder Content**: Phone numbers (`+91 90000 00000` / `00001`), Instagram URL (`https://instagram.com/`), and gallery/album CSS gradients are placeholders awaiting real photography and business contact info.
7. **Missing `fonts.gstatic.com` Preconnect**: Line 7 preconnects to `fonts.googleapis.com` without `https://fonts.gstatic.com` (`crossorigin`).

## 5. Fixes Applied in the Modular Project
All items 1–5 and 7 above were addressed in `C:\Users\acer\.gemini\antigravity\scratch\shubh-mangalam-decor` while keeping `d:\wedding-decor.html` intact.
