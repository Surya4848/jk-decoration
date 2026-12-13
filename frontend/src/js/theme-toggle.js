const root = document.documentElement;
const btn = document.getElementById("theme-toggle");
if (btn) {
  const paint = () => {
    const dark = root.dataset.theme !== "light";
    btn.textContent = dark ? "\u263E" : "\u2600";
    btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  };
  paint();
  btn.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    try { localStorage.setItem("theme", root.dataset.theme); } catch {}
    paint();
  });
}
