import { getSettings } from "./store.js";
import { normalizeWhatsAppUrl } from "./utils.js";

/**
 * Initialize header navigation drawer and floating WhatsApp chat widget.
 */
export function initWidgets() {
  const menu = document.getElementById("menu");
  const burger = document.getElementById("burger");

  burger.addEventListener("click", () => {
    const isOpen = menu.classList.toggle("open");
    burger.setAttribute("aria-expanded", String(isOpen));
  });

  menu.addEventListener("click", () => {
    menu.classList.remove("open");
    burger.setAttribute("aria-expanded", "false");
  });

  const floatBox = document.querySelector(".float");
  const catBtn = document.getElementById("cat");
  const acts = document.getElementById("acts");
  const closeChatBtn = document.getElementById("acts-close");
  const chatForm = document.getElementById("acts-form");
  const messageInput = document.getElementById("acts-message");
  const chatStatus = acts.querySelector(".acts-status");
  const reviewModal = document.getElementById("rv");

  catBtn.setAttribute("aria-expanded", "false");
  acts.inert = true;
  const setChatOpen = (isOpen) => {
    floatBox.classList.toggle("open", isOpen);
    document.body.classList.toggle("chat-open", isOpen);
    catBtn.setAttribute("aria-expanded", String(isOpen));
    acts.inert = !isOpen;
  };

  catBtn.addEventListener("click", () => {
    setChatOpen(!floatBox.classList.contains("open"));
    catBtn.classList.remove("jump");
    void catBtn.offsetWidth;
    catBtn.classList.add("jump");
  });

  closeChatBtn.addEventListener("click", () => {
    setChatOpen(false);
    catBtn.focus();
  });

  chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = messageInput.value.trim();
    if (!message) {
      messageInput.value = "";
      messageInput.focus();
      return;
    }

    const settings = getSettings();
    const whatsappUrl = normalizeWhatsAppUrl(settings.whatsappUrl, settings.whatsapp);
    if (!whatsappUrl) {
      chatStatus.textContent = "WhatsApp is unavailable. Please call us instead.";
      return;
    }

    const userMessage = document.createElement("p");
    userMessage.className = "acts-bubble acts-bubble-user";
    userMessage.textContent = message;
    acts.querySelector(".acts-thread").appendChild(userMessage);
    messageInput.value = "";

    const target = new URL(whatsappUrl);
    target.searchParams.set("text", message);
    window.open(target.href, "_blank", "noopener,noreferrer");
  });

  document.addEventListener("click", (e) => {
    if (!floatBox.contains(e.target) && !reviewModal.contains(e.target)) {
      setChatOpen(false);
    }
    if (menu.classList.contains("open") && !menu.contains(e.target) && !burger.contains(e.target)) {
      menu.classList.remove("open");
      burger.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const reviewIsOpen = reviewModal.classList.contains("open");
      menu.classList.remove("open");
      burger.setAttribute("aria-expanded", "false");
      if (!reviewIsOpen) {
        setChatOpen(false);
        catBtn.focus();
      }
    }
  });
}
