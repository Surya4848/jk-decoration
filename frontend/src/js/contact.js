import { addInquiry, getCategories, getSettings } from "./store.js";
import { openWhatsApp, validateName } from "./utils.js";

function validatePhone(value) {
  let x = value.replace(/[\s-]/g, "");
  if (!x) return "Please enter your mobile number.";
  if (/^\+91\d{10}$/.test(x)) x = x.slice(3);
  else if (/^91\d{10}$/.test(x)) x = x.slice(2);
  else if (/^0\d{10}$/.test(x)) x = x.slice(1);
  return /^[6-9]\d{9}$/.test(x) ? "" : "Enter a valid 10-digit mobile number.";
}

function todayIso() {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
}

const FALLBACK_DECOR = [
  "premium decoration", "Gold Decorations", "Silver Decorations", "Muhurtham Stage",
  "Maalai Garlands", "Reception Stage", "Haldi & Mehendi", "Outdoor Decoration", "Balloon & Birthday",
];
const OCCASIONS = ["Wedding", "Reception", "Engagement", "Baby shower", "Birthday", "Corporate event"];
const GUESTS = ["Under 100", "100 - 300", "300 - 600", "600+"];

export function initContactForm() {
  const form = document.getElementById("f");
  const body = document.getElementById("wz-body");
  const stepEl = document.getElementById("wz-step");
  const bar = document.getElementById("wz-bar");
  const err = document.getElementById("wz-error");
  const back = document.getElementById("wz-back");
  const next = document.getElementById("wz-next");
  if (!form || !body) return;

  const answers = {};
  let idx = 0;

  const decorOptions = () => {
    const names = getCategories().map((c) => c.title || c.name).filter(Boolean);
    return names.length ? names : FALLBACK_DECOR;
  };

  const steps = [
    { key: "decor", title: "What would you like decorated?", type: "chips", options: decorOptions },
    { key: "occasion", title: "What is the occasion?", type: "chips", options: () => OCCASIONS },
    { key: "date", title: "When is the event?", type: "date", optional: true },
    { key: "venue", title: "Where will it be held?", type: "text", placeholder: "Venue or town", max: 120 },
    { key: "guests", title: "How many guests?", type: "chips", options: () => GUESTS },
    { key: "name", title: "What is your name?", type: "text", placeholder: "Your name", max: 50, check: validateName },
    { key: "phone", title: "Your mobile number?", type: "tel", placeholder: "Mobile number (10 digits)", max: 16, check: validatePhone },
  ];

  function render() {
    const st = steps[idx];
    err.textContent = "";
    stepEl.textContent = `Step ${idx + 1} of ${steps.length}`;
    bar.style.width = `${((idx + 1) / steps.length) * 100}%`;
    back.hidden = idx === 0;
    next.textContent = idx === steps.length - 1 ? "Send on WhatsApp" : "Next";
    body.replaceChildren();

    const h = document.createElement("h3");
    h.className = "wz-title";
    h.textContent = st.title;
    body.append(h);

    if (st.type === "chips") {
      const wrap = document.createElement("div");
      wrap.className = "wz-chips";
      st.options().forEach((label) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "wz-chip";
        b.textContent = label;
        b.setAttribute("aria-pressed", String(answers[st.key] === label));
        b.addEventListener("click", () => {
          answers[st.key] = label;
          if (idx < steps.length - 1) { idx += 1; render(); }
        });
        wrap.append(b);
      });
      body.append(wrap);
      next.hidden = true;
      return;
    }

    next.hidden = false;
    const input = document.createElement("input");
    input.className = "wz-input";
    input.type = st.type;
    input.value = answers[st.key] || "";
    if (st.placeholder) input.placeholder = st.placeholder;
    if (st.max) input.maxLength = st.max;
    if (st.type === "date") input.min = todayIso();
    input.setAttribute("aria-label", st.title);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    body.append(input);
    if (st.optional) {
      const hint = document.createElement("p");
      hint.className = "wz-hint";
      hint.textContent = "Optional - leave empty if not decided.";
      body.append(hint);
    }
    st.input = input;
  }

  async function go() {
    const st = steps[idx];
    if (st.type !== "chips") {
      const v = st.input.value.trim();
      const msg = st.check ? st.check(v) : "";
      if (msg) { err.textContent = msg; st.input.focus(); return; }
      if (st.key === "date" && v && v < todayIso()) { err.textContent = "Please choose today or a future date."; return; }
      answers[st.key] = v;
    }
    if (idx < steps.length - 1) { idx += 1; render(); return; }

    next.disabled = true;
    try {
      await addInquiry({
        name: answers.name, phone: answers.phone, date: answers.date || "",
        message: `${answers.decor} for ${answers.occasion}. Venue: ${answers.venue || "-"}. Guests: ${answers.guests}.`,
      });
    } catch {
      next.disabled = false;
      err.textContent = "We couldn't save your enquiry. Please try again.";
      return;
    }
    const text =
      `Hello! I\u2019m ${answers.name} (${answers.phone}). I would like ${answers.decor} for my ${answers.occasion}. ` +
      `Date: ${answers.date || "not decided"}. Venue: ${answers.venue || "not decided"}. Guests: ${answers.guests}.`;
    openWhatsApp(getSettings().whatsapp, text);
    Object.keys(answers).forEach((k) => delete answers[k]);
    idx = 0; next.disabled = false; render();
  }

  back.addEventListener("click", () => { if (idx > 0) { idx -= 1; render(); } });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    go();
  });
  render();
}
