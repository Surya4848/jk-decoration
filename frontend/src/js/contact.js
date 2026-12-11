import { addInquiry, getCategories, getSettings } from "./store.js";
import { openWhatsApp, validateName } from "./utils.js";

const DESIGN_IDEAS = [
  { pattern: /premium/i, ideas: ["Grand floral stage", "Traditional mandap setup", "Custom premium theme"] },
  { pattern: /gold/i, ideas: ["Gold floral stage", "Gold backdrop decor", "Custom gold theme"] },
  { pattern: /silver/i, ideas: ["Silver floral stage", "Elegant crystal backdrop", "Custom silver theme"] },
  { pattern: /muhurtham/i, ideas: ["Traditional mandap", "Floral mandap", "Temple-inspired setup"] },
  { pattern: /maalai|garland/i, ideas: ["Jasmine garland", "Rose garland", "Custom wedding garland"] },
  { pattern: /reception/i, ideas: ["Floral reception backdrop", "Stage with couple seating", "Custom reception theme"] },
  { pattern: /haldi|mehendi/i, ideas: ["Haldi floral backdrop", "Mehendi seating setup", "Colorful ceremony decor"] },
  { pattern: /outdoor/i, ideas: ["Garden mandap", "Outdoor aisle decor", "Custom outdoor setup"] },
  { pattern: /balloon|birthday/i, ideas: ["Balloon arch", "Birthday backdrop", "Custom celebration setup"] },
];

const BUDGETS = [
  "Under ₹50,000",
  "₹50,000 – ₹1,00,000",
  "₹1,00,000 – ₹2,00,000",
  "₹2,00,000 and above",
  "Not decided yet",
];

function validatePhone(value) {
  return /^[6-9]\d{9}$/.test(value) ? "" : "Enter a valid 10-digit mobile number.";
}

function localToday() {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function getCategoryIdeas(category) {
  const uploadedItems = (category.items || []).filter((item) => item.name);
  if (uploadedItems.length) return uploadedItems.map((item) => item.name);
  return DESIGN_IDEAS.find((idea) => idea.pattern.test(category.title))?.ideas
    || ["Classic event setup", "Floral decor theme", "Custom decoration idea"];
}

export function initContactForm() {
  const controls = document.getElementById("contact-controls");
  const question = document.getElementById("contact-question");
  const stepLabel = document.getElementById("contact-step");
  const progressFill = document.getElementById("contact-progress-fill");
  const badge = document.getElementById("contact-badge");
  const errorEl = document.getElementById("contact-error");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const categories = getCategories();
  const settings = getSettings();
  const configuredBudgets = String(settings.contactBudgets || "").split("\n").map((item) => item.trim()).filter(Boolean);
  const WIZARD_STEPS = [
    { key: "Category", question: settings.contactCategoryQuestion || "What would you like decorated?", type: "choice" },
    { key: "Style", question: settings.contactStyleQuestion || "Pick a style you like", type: "choice" },
    { key: "Budget", question: settings.contactBudgetQuestion || "What's your estimated budget?", type: "choice", options: configuredBudgets.length ? configuredBudgets : BUDGETS },
    { key: "Name", question: settings.contactNameQuestion || "What's your name?", type: "text", placeholder: "Your name", autocomplete: "name" },
    { key: "Wedding date", question: settings.contactDateQuestion || "When is the wedding?", type: "date", optional: true },
    { key: "Details", question: settings.contactDetailsQuestion || "Anything else we should know?", type: "text", placeholder: "Optional", optional: true },
    { key: "Mobile", question: settings.contactMobileQuestion || "Last one: your mobile number?", type: "tel", placeholder: "10-digit number", autocomplete: "tel" },
  ];
  badge.textContent = settings.contactBadge || "Almost done!";
  const eyebrow = document.querySelector("#contact .contact-eyebrow");
  if (eyebrow) eyebrow.textContent = settings.contactEyebrow || "ONE QUESTION AT A TIME";
  const answers = [];
  let stepIndex = 0;
  let renderToken = 0;

  function getOptions(step) {
    if (step.key === "Category") return categories.map((category) => category.title);
    if (step.key === "Style") {
      const categoryIndex = categories.findIndex((category) => category.title === answers[0]);
      return [...getCategoryIdeas(categories[categoryIndex]), "I'd like your team to suggest a design"];
    }
    return step.options;
  }

  function updateProgress() {
    const complete = stepIndex >= WIZARD_STEPS.length;
    stepLabel.textContent = complete ? "ALL DONE" : `STEP ${stepIndex + 1} OF ${WIZARD_STEPS.length}`;
    progressFill.style.width = `${complete ? 100 : ((stepIndex + 1) / WIZARD_STEPS.length) * 100}%`;
    badge.classList.toggle("on", stepIndex === WIZARD_STEPS.length - 1 && !complete);
  }

  function typeQuestion(text, token, done) {
    if (reduceMotion) {
      question.textContent = text;
      done();
      return;
    }
    let position = 0;
    function tick() {
      if (token !== renderToken) return;
      question.textContent = text.slice(0, position);
      if (position < text.length) {
        const caret = document.createElement("span");
        caret.className = "contact-caret";
        caret.setAttribute("aria-hidden", "true");
        question.appendChild(caret);
        position += 1;
        window.setTimeout(tick, 22);
      } else {
        question.textContent = text;
        done();
      }
    }
    tick();
  }

  function showStep() {
    const token = ++renderToken;
    const step = WIZARD_STEPS[stepIndex];
    updateProgress();
    errorEl.textContent = "";
    controls.className = "contact-controls";
    controls.replaceChildren();
    question.textContent = "";

    typeQuestion(step.question, token, () => {
      if (token !== renderToken) return;
      if (step.type === "choice") {
        const options = getOptions(step);
        const choices = document.createElement("div");
        choices.className = "contact-options";
        options.forEach((option) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "contact-option";
          button.textContent = option;
          button.setAttribute("aria-pressed", "false");
          button.addEventListener("click", () => {
            choices.querySelectorAll(".contact-option").forEach((choice) => {
              choice.classList.toggle("on", choice === button);
              choice.setAttribute("aria-pressed", String(choice === button));
            });
            choices.classList.add("picked");
            if (stepIndex === 0 && answers[stepIndex] !== option) answers[1] = "";
            answers[stepIndex] = option;
            window.setTimeout(advance, reduceMotion ? 0 : 350);
          });
          if (answers[stepIndex] === option) {
            button.classList.add("on");
            button.setAttribute("aria-pressed", "true");
            choices.classList.add("picked");
          }
          choices.appendChild(button);
        });
        controls.appendChild(choices);
      } else {
        const input = document.createElement("input");
        input.type = step.type;
        input.placeholder = step.placeholder || "";
        input.autocomplete = step.autocomplete || "off";
        input.value = answers[stepIndex] || "";
        input.setAttribute("aria-label", step.key);
        if (step.type === "tel") {
          input.inputMode = "numeric";
          input.maxLength = 10;
          input.pattern = "[6-9][0-9]{9}";
        }
        if (step.type === "date") input.min = localToday();
        if (step.key === "Name") input.maxLength = 50;
        if (step.key === "Details") input.maxLength = 500;

        const next = document.createElement("button");
        next.type = "button";
        next.className = "contact-next";
        next.textContent = step.optional ? "Next / Skip" : "Next";

        function continueStep() {
          const value = input.value.trim();
          let error = "";
          if (!value && !step.optional) error = step.key === "Mobile"
            ? "Please enter your mobile number."
            : step.key === "Name"
              ? "Please enter your name."
              : "Please complete this field.";
          else if (step.key === "Name" && value) error = validateName(value);
          else if (step.key === "Mobile" && value) error = validatePhone(value);
          else if (step.key === "Wedding date" && value && value < localToday()) error = "Choose today or a future date.";

          if (error) {
            errorEl.textContent = error;
            input.focus();
            input.classList.remove("contact-shake");
            void input.offsetWidth;
            input.classList.add("contact-shake");
            return;
          }
          answers[stepIndex] = value;
          advance();
        }

        next.addEventListener("click", continueStep);
        input.addEventListener("input", () => {
          if (step.type === "tel") input.value = input.value.replace(/\D/g, "").slice(0, 10);
          errorEl.textContent = "";
          input.classList.remove("contact-shake");
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            continueStep();
          }
        });
        controls.append(input, next);
        window.setTimeout(() => input.focus({ preventScroll: true }), 50);
      }
      if (stepIndex > 0) {
        const back = document.createElement("button");
        back.type = "button";
        back.className = "contact-back";
        back.textContent = "Back";
        back.addEventListener("click", () => {
          stepIndex -= 1;
          showStep();
        });
        controls.appendChild(back);
      }
      window.requestAnimationFrame(() => controls.classList.add("show"));
    });
  }

  function inquiryText() {
    const lines = ["Wedding decoration enquiry", ...WIZARD_STEPS.map((step, index) =>
      answers[index] ? `${step.key}: ${answers[index]}` : ""
    )];
    return lines.filter(Boolean).join("\n");
  }

  function createSummaryRow(label, value) {
    const row = document.createElement("div");
    row.className = "contact-summary-row";
    const key = document.createElement("b");
    key.textContent = label;
    const answer = document.createElement("span");
    answer.textContent = value || "—";
    row.append(key, answer);
    return row;
  }

  function showSummary() {
    updateProgress();
    errorEl.textContent = "";
    question.textContent = `${settings.contactSummaryTitle || "Looks good"}, ${answers[3]}?`;
    controls.className = "contact-controls show";
    controls.replaceChildren();

    const summary = document.createElement("div");
    summary.className = "contact-summary";
    WIZARD_STEPS.forEach((step, index) => summary.appendChild(createSummaryRow(step.key, answers[index] || "")));

    const actions = document.createElement("div");
    actions.className = "contact-actions";
    const send = document.createElement("button");
    send.type = "button";
    send.className = "contact-send";
    send.textContent = settings.contactConfirmLabel || "Confirm & Send on WhatsApp";
    const restart = document.createElement("button");
    restart.type = "button";
    restart.className = "contact-restart";
    restart.textContent = settings.contactRestartLabel || "Start over";
    actions.append(send, restart);
    controls.append(summary, actions);

    const back = document.createElement("button");
    back.type = "button";
    back.className = "contact-back";
    back.textContent = "Back";
    back.addEventListener("click", () => {
      stepIndex = WIZARD_STEPS.length - 1;
      showStep();
    });
    controls.appendChild(back);

    send.addEventListener("click", async () => {
      send.disabled = true;
      errorEl.textContent = "";
      const categoryIndex = categories.findIndex((category) => category.title === answers[0]);
      const category = categories[categoryIndex];
      const message = inquiryText();
      try {
        await addInquiry({
          name: answers[3],
          phone: answers[6],
          date: answers[4] || "",
          message,
        });
      } catch {
        send.disabled = false;
        errorEl.textContent = "We couldn't save your request. Please try again.";
        return;
      }

      openWhatsApp(getSettings().whatsapp, message);
      question.textContent = "Thank you! Your enquiry is ready to send.";
      controls.className = "contact-controls show";
      controls.replaceChildren();
      const done = document.createElement("p");
      done.className = "contact-done";
      done.textContent = `Your ${category?.title || "decoration"} enquiry has been saved. WhatsApp has opened with your details.`;
      controls.appendChild(done);
    });

    restart.addEventListener("click", () => {
      answers.length = 0;
      stepIndex = 0;
      showStep();
    });
  }

  function advance() {
    stepIndex += 1;
    if (stepIndex >= WIZARD_STEPS.length) showSummary();
    else showStep();
  }

  showStep();
}
