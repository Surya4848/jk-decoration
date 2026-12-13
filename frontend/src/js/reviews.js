import { addReview, getAllReviews, getSettings } from "./store.js";
import { bindNameSanitizer, openWhatsApp, setFieldError, validateName } from "./utils.js";

/**
 * Initialize the client reviews carousel and the star-rating feedback modal.
 */
export function initReviews() {
  let reviews = [];
  let activeIndex = 0;
  let rotationTimer = null;

  const rcard = document.getElementById("rcard");
  const rdots = document.getElementById("rdots");

  function buildReviews() {
    reviews = getAllReviews();
    rdots.innerHTML = "";
    reviews.forEach((_, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", `Review ${idx + 1}`);
      btn.addEventListener("click", () => {
        showReview(idx);
        startCarousel();
      });
      rdots.appendChild(btn);
    });
  }

  function renderActiveReview() {
    const item = reviews[activeIndex];
    if (!item) return;
    rcard.innerHTML = "";

    const starsEl = document.createElement("div");
    starsEl.className = "st";
    starsEl.textContent = "\u2605".repeat(item.r) + "\u2606".repeat(5 - item.r);

    const quoteEl = document.createElement("p");
    quoteEl.textContent = `\u201C${item.t}\u201D`;

    const authorEl = document.createElement("b");
    authorEl.textContent = item.n;

    rcard.append(starsEl, quoteEl, authorEl);
    Array.from(rdots.children).forEach((dot, idx) => {
      dot.classList.toggle("on", idx === activeIndex);
    });
  }

  function showReview(idx, immediate = false) {
    if (!reviews.length) {
      activeIndex = 0;
      rcard.replaceChildren();
      return;
    }
    activeIndex = (idx + reviews.length) % reviews.length;
    if (immediate) {
      renderActiveReview();
      return;
    }
    rcard.classList.add("out");
    setTimeout(() => {
      renderActiveReview();
      rcard.classList.remove("out");
    }, 450);
  }

  function startCarousel() {
    clearInterval(rotationTimer);
    rotationTimer = setInterval(() => showReview(activeIndex + 1), 5000);
  }

  function refreshReviews() {
    buildReviews();
    activeIndex = Math.min(activeIndex, Math.max(reviews.length - 1, 0));
    showReview(activeIndex, true);
    startCarousel();
  }

  buildReviews();
  showReview(0, true);
  startCarousel();

  // Review modal
  let rating = 0;
  let promptShown = false;
  const starsBox = document.getElementById("stars");
  const modal = document.getElementById("rv");
  const nameInput = document.getElementById("rn");
  const textInput = document.getElementById("rt");
  const errEl = document.getElementById("rerr");

  for (let s = 1; s <= 5; s += 1) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerHTML = "&#9733;";
    btn.setAttribute("aria-label", `${s} star`);
    btn.addEventListener("click", () => {
      rating = s;
      errEl.textContent = "";
      Array.from(starsBox.children).forEach((starBtn, idx) => {
        starBtn.classList.toggle("on", idx < s);
      });
    });
    starsBox.appendChild(btn);
  }

  function hasSeenPrompt() {
    try {
      return localStorage.getItem("rvdone");
    } catch {
      return null;
    }
  }

  function triggerPrompt() {
    if (promptShown || hasSeenPrompt()) return;
    promptShown = true;
    setTimeout(() => modal.classList.add("open"), 1200);
  }

  function closeModal() {
    modal.classList.remove("open");
  }

  document.getElementById("rvx").addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("open")) {
      closeModal();
    }
  });

  const contactSection = document.getElementById("contact");
  new IntersectionObserver(
    (entries, observer) => {
      if (entries[0].isIntersecting) {
        triggerPrompt();
        observer.disconnect();
      }
    },
    { threshold: 0.35 }
  ).observe(contactSection);

  bindNameSanitizer(nameInput);
  nameInput.addEventListener("blur", () => {
    if (nameInput.value) {
      setFieldError(nameInput, validateName(nameInput.value));
    }
  });

  document.getElementById("rsub").addEventListener("click", async () => {
    const nm = nameInput.value.trim();
    const tx = textInput.value.trim();
    const nameErr = validateName(nm);
    const textErr = tx.length > 300 ? "Review must be under 300 characters." : "";

    setFieldError(nameInput, nameErr);
    setFieldError(textInput, textErr);

    if (!rating) {
      errEl.textContent = "Please tap a star rating.";
      return;
    }
    if (nameErr) {
      nameInput.focus();
      return;
    }
    if (textErr) {
      errEl.textContent = textErr;
      return;
    }

    errEl.textContent = "";
    const s = getSettings();
    const fullBrand = s.brandTag ? `${s.brandName} ${s.brandTag}` : s.brandName;
    const msg = `New review for ${fullBrand}\nRating: ${rating}/5\nName: ${nm}${tx ? `\nReview: ${tx}` : ""}`;
    openWhatsApp(s.whatsapp, msg);

    try {
      localStorage.setItem("rvdone", "1");
    } catch {
      // Ignore storage failures
    }

    if (tx) {
      await addReview({ n: nm, r: rating, t: tx, source: "visitor" });
      buildReviews();
      showReview(0);
      startCarousel();
    }

    document.getElementById("rvform").style.display = "none";
    document.getElementById("rvdone").style.display = "block";
    setTimeout(closeModal, 2800);
  });

  return refreshReviews;
}
