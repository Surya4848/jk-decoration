const SYSTEM_FONTS = new Set([
  "arial",
  "arial black",
  "calibri",
  "cambria",
  "comic sans ms",
  "consolas",
  "courier new",
  "georgia",
  "helvetica",
  "impact",
  "lucida console",
  "lucida sans unicode",
  "palatino linotype",
  "segoe ui",
  "tahoma",
  "times new roman",
  "trebuchet ms",
  "verdana",
  "cursive",
  "fantasy",
  "math",
  "monospace",
  "sans-serif",
  "serif",
  "system-ui",
  "ui-monospace",
  "ui-rounded",
  "ui-sans-serif",
  "ui-serif",
]);

export function normalizeFontFamily(value) {
  let family = String(value || "").trim();
  if (/^font-family\s*:/i.test(family)) {
    family = family.replace(/^font-family\s*:\s*/i, "");
  }
  family = family.replace(/;\s*$/, "").trim();
  if (
    !family
    || family.length > 140
    || !/^[A-Za-z0-9_\s,'"-]+$/.test(family)
    || /^(inherit|initial|unset|revert|revert-layer)$/i.test(family)
  ) {
    return "";
  }
  return family;
}

export function normalizeThemeColor(value) {
  let color = String(value || "").trim();
  color = color.replace(/^(?:color|background-color|--[\w-]+)\s*:\s*/i, "");
  color = color.replace(/;\s*$/, "").trim();
  if (
    !color
    || color.length > 80
    || /^(inherit|initial|unset|revert|revert-layer)$/i.test(color)
    || /(?:var|url)\s*\(/i.test(color)
  ) {
    return "";
  }
  const probe = document.createElement("span");
  probe.style.color = color;
  return probe.style.color ? color : "";
}

export function loadGoogleFont(familyValue) {
  const family = normalizeFontFamily(familyValue);
  if (!family) return;
  const firstFamily = family.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  if (!firstFamily || SYSTEM_FONTS.has(firstFamily.toLowerCase())) return;

  let link = document.getElementById("smd-custom-font");
  if (!link) {
    link = document.createElement("link");
    link.id = "smd-custom-font";
    link.rel = "stylesheet";
    document.head.appendChild(link);
  }
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(firstFamily)}&display=swap`;
}

export function applyDesignTheme(settings) {
  const root = document.documentElement;
  const font = normalizeFontFamily(settings.siteFontFamily);
  const primaryColor = normalizeThemeColor(settings.sitePrimaryColor);
  const accentColor = normalizeThemeColor(settings.siteAccentColor);

  if (font) {
    root.style.setProperty("--font-body", font);
    root.style.setProperty("--font-heading", font);
    loadGoogleFont(font);
  } else {
    root.style.removeProperty("--font-body");
    root.style.removeProperty("--font-heading");
  }

  if (primaryColor) {
    root.style.setProperty("--accent", primaryColor);
    root.style.setProperty("--link", primaryColor);
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--link");
  }

  if (accentColor) {
    root.style.setProperty("--accent2", accentColor);
    root.style.setProperty("--gold", accentColor);
    root.style.setProperty("--gold2", accentColor);
  } else {
    root.style.removeProperty("--accent2");
    root.style.removeProperty("--gold");
    root.style.removeProperty("--gold2");
  }
}
