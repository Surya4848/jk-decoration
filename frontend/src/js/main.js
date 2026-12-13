import Lenis from "lenis";
import "lenis/dist/lenis.css";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { initContactForm } from "./contact.js";
import "./offline.js";
import { initGallery } from "./gallery.js";
import { getMediaRecord } from "./mediaDb.js";
import { initReviews } from "./reviews.js";
import { getSettings, hydrateStore } from "./store.js";
import { applyDesignTheme } from "./theme.js";
import { getSafeWebUrl, normalizeWhatsAppUrl } from "./utils.js";
import { initWidgets } from "./widget.js";

let locationMap;
let locationMarker;
let locationDirectionsLink;

function aspectRatioCss(value) {
  const allowed = new Set(["16:9", "4:3", "3:2", "1:1", "9:16"]);
  return allowed.has(value) ? value.replace(":", " / ") : "";
}

function applyLocationSettings(settings) {
  const section = document.getElementById("location-section");
  const latitude = Number(settings.locationLat);
  const longitude = Number(settings.locationLng);
  const hasCoordinates = String(settings.locationLat).trim() !== ""
    && String(settings.locationLng).trim() !== ""
    && Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= -85.0511
    && latitude <= 85.0511
    && longitude >= -180
    && longitude <= 180;

  section.hidden = !hasCoordinates;
  if (!hasCoordinates) return;

  const coordinates = [latitude, longitude];
  if (!locationMap) {
    locationMap = L.map("location-map", {
      scrollWheelZoom: false,
      attributionControl: false,
    }).setView(coordinates, 15);
    const mapContainer = locationMap.getContainer();
    mapContainer.style.isolation = "isolate";
    mapContainer.style.zIndex = "0";
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(locationMap);
    locationMarker = L.marker(coordinates).addTo(locationMap);
    L.control.attribution({ position: "bottomleft" }).addTo(locationMap);

    const actions = L.control({ position: "bottomright" });
    actions.onAdd = () => {
      const container = L.DomUtil.create("div", "location-map-actions");
      const zoomButton = L.DomUtil.create("button", "location-map-action", container);
      zoomButton.id = "location-zoom-button";
      zoomButton.type = "button";
      zoomButton.title = "Zoom to business location";
      zoomButton.setAttribute("aria-label", "Zoom to business location");
      zoomButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M12 2v4m0 12v4M2 12h4m12 0h4"></path></svg>';
      zoomButton.addEventListener("click", () => {
        locationMap.setView(locationMarker.getLatLng(), 17, { animate: true });
      });

      locationDirectionsLink = L.DomUtil.create("a", "location-map-action", container);
      locationDirectionsLink.id = "location-directions-link";
      locationDirectionsLink.target = "_blank";
      locationDirectionsLink.rel = "noopener noreferrer";
      locationDirectionsLink.title = "Get directions in Google Maps";
      locationDirectionsLink.setAttribute("aria-label", "Get directions in Google Maps");
      locationDirectionsLink.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2"></circle><circle cx="18" cy="6" r="2"></circle><path d="M6 16v-4a4 4 0 0 1 4-4h4a4 4 0 0 0 4-4"></path></svg>';

      L.DomEvent.disableClickPropagation(container);
      L.DomEvent.disableScrollPropagation(container);
      return container;
    };
    actions.addTo(locationMap);
  } else {
    locationMap.setView(coordinates, 15);
    locationMarker.setLatLng(coordinates);
  }
  window.requestAnimationFrame(() => locationMap?.invalidateSize());

  const address = settings.locationAddress.trim();
  document.getElementById("location-address").textContent = address || "Jk.orchid Decor";
  const descriptionElement = document.getElementById("location-description");
  const description = String(settings.locationDescription || "").trim();
  descriptionElement.textContent = description;
  descriptionElement.hidden = !description;
  const directionsUrl = new URL("https://www.google.com/maps/dir/");
  directionsUrl.searchParams.set("api", "1");
  directionsUrl.searchParams.set("destination", `${latitude},${longitude}`);
  locationDirectionsLink.href = directionsUrl.toString();
  document.getElementById("location-map-link").href =
    `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}

async function applySettings() {
  const s = getSettings();
  applyDesignTheme(s);
  const brand = s.brandName || "Jk.orchid";
  const tag = s.brandTag ?? "Decor";
  const fullBrand = tag ? `${brand} ${tag}` : brand;

  document.title = `${fullBrand} – Wedding Decorations`;

  const splashLogo = document.querySelector("#splash .logo");
  if (splashLogo) splashLogo.textContent = brand;

  const mainLogo = document.querySelector("body > header > .logo");
  if (mainLogo) {
    mainLogo.textContent = brand;
    if (tag) {
      mainLogo.append(" ");
      const sm = document.createElement("small");
      sm.textContent = tag;
      mainLogo.appendChild(sm);
    }
  }

  document.querySelectorAll("#gpage header .logo, #dpage header .logo, #album header .logo").forEach((el) => {
    el.textContent = brand;
  });

  const aboutHeading = document.getElementById("about-heading");
  if (aboutHeading) aboutHeading.textContent = s.aboutHeading || "About Us";
  const aboutIntro = document.getElementById("about-intro");
  if (aboutIntro) {
    aboutIntro.textContent = String(s.aboutIntro || "").split("{brand}").join(fullBrand);
  }
  const aboutDetails = document.getElementById("about-details");
  if (aboutDetails) aboutDetails.textContent = s.aboutDetails || "";

  document.querySelectorAll("footer .logo").forEach((footerLogo) => {
    footerLogo.textContent = fullBrand;
  });

  document.querySelectorAll("footer p").forEach((footerCopy) => {
    footerCopy.textContent = `© 2026 ${fullBrand}. All rights reserved.`;
  });
  applyLocationSettings(s);

  const rvPill = document.querySelector("#rv .pill");
  if (rvPill) {
    rvPill.innerHTML = "";
    rvPill.append(document.createElement("i"), brand);
  }
  const rvSub = document.querySelector("#rvform > p");
  if (rvSub) rvSub.textContent = `Leave a star rating for ${fullBrand}.`;

  const heroTitle = document.querySelector(".hero h1");
  const heroSub = document.querySelector(".hero p");
  const heroCta = document.querySelector(".hero .btn");
  if (heroTitle) heroTitle.textContent = s.heroTitle;
  if (heroSub) heroSub.textContent = s.heroSubtitle;
  if (heroCta) heroCta.textContent = s.heroCta;

  const ownerHeading = document.getElementById("owner-profile-title");
  const ownerName = String(s.ownerName || "Surya");
  const ownerDegree = String(s.ownerDegree || "");
  const ownerSpecialties = String(s.ownerSpecialties || "")
    .split(",")
    .map((specialty) => specialty.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (ownerHeading) ownerHeading.textContent = s.ownerHeading || "The Person Behind Your Celebrations";
  const ownerNameHeading = document.getElementById("owner-profile-name");
  if (ownerNameHeading) ownerNameHeading.textContent = ownerName;
  const ownerRole = document.querySelector(".owner-profile-role");
  if (ownerRole) {
    ownerRole.textContent = s.ownerRole || "";
    ownerRole.hidden = !s.ownerRole;
  }
  const ownerIntro = document.querySelector(".owner-profile-intro");
  if (ownerIntro) {
    ownerIntro.textContent = s.ownerIntro || "";
    ownerIntro.hidden = !s.ownerIntro;
  }
  const ownerKicker = document.querySelector(".owner-profile-kicker");
  if (ownerKicker) ownerKicker.textContent = fullBrand;
  const ownerDegreeValue = document.getElementById("owner-profile-degree");
  if (ownerDegreeValue) ownerDegreeValue.textContent = ownerDegree;
  const ownerDegreeRow = document.getElementById("owner-profile-degree-row");
  if (ownerDegreeRow) ownerDegreeRow.hidden = !ownerDegree;
  const ownerSpecialtyHeading = document.querySelector(".owner-profile-specialty-heading");
  if (ownerSpecialtyHeading) ownerSpecialtyHeading.hidden = ownerSpecialties.length === 0;
  const ownerSpecialtyTags = document.querySelector(".owner-profile-tags");
  if (ownerSpecialtyTags) {
    ownerSpecialtyTags.replaceChildren(...ownerSpecialties.map((specialty) => {
      const tag = document.createElement("li");
      tag.textContent = specialty;
      return tag;
    }));
    ownerSpecialtyTags.hidden = ownerSpecialties.length === 0;
  }
  const ownerPhoto = document.querySelector(".owner-profile-photo");
  const ownerPhotoImage = ownerPhoto?.querySelector(".owner-profile-image");
  const ownerPhotoAvatar = ownerPhoto?.querySelector(".owner-profile-avatar");
  const ownerPhotoNote = ownerPhoto?.querySelector(".owner-profile-photo-note");
  let ownerPhotoUrl = s.ownerPhotoUrl || "";
  if (!ownerPhotoUrl && s.ownerPhotoId) {
    const ownerPhotoRecord = await getMediaRecord(s.ownerPhotoId);
    ownerPhotoUrl = ownerPhotoRecord?.url || "";
  }
  if (ownerPhotoImage) {
    ownerPhotoImage.loading = "lazy";
    ownerPhotoImage.decoding = "async";
    ownerPhotoImage.hidden = !ownerPhotoUrl;
    if (ownerPhotoUrl) {
      ownerPhotoImage.src = ownerPhotoUrl;
      ownerPhotoImage.alt = `${ownerName} profile photo`;
    } else {
      ownerPhotoImage.removeAttribute("src");
      ownerPhotoImage.alt = "";
    }
  }
  if (ownerPhotoAvatar) ownerPhotoAvatar.hidden = Boolean(ownerPhotoUrl);
  if (ownerPhotoNote) ownerPhotoNote.hidden = Boolean(ownerPhotoUrl);

  let heroMediaInfo = null;
  const hero = document.querySelector(".hero");
  if (hero) {
    let mediaUrl = s.heroVideoUrl;
    let mediaType = s.heroVideoType || "video";
    if (!mediaUrl && s.heroVideoId) {
      const media = await getMediaRecord(s.heroVideoId);
      mediaUrl = media?.url || "";
      mediaType = media?.mediaType || mediaType;
    }
    if (mediaUrl) {
      const isVideo = mediaType === "video";
      const media = document.createElement(isVideo ? "video" : "img");
      media.className = "hero-media";
      media.src = mediaUrl;
      media.style.objectFit = isVideo || s.heroObjectFit !== "contain" ? "cover" : "contain";
      media.setAttribute("aria-hidden", "true");
      if (isVideo) {
        media.autoplay = true;
        media.muted = true;
        media.defaultMuted = true;
        media.playsInline = true;
        media.setAttribute("muted", "");
        media.setAttribute("playsinline", "");
        media.preload = "auto";
      } else {
        media.alt = "";
        const applyNaturalRatio = () => {
          const width = media.naturalWidth;
          const height = media.naturalHeight;
          if (width && height && !aspectRatioCss(s.heroAspectRatio)) {
            hero.style.aspectRatio = `${width} / ${height}`;
          }
        };
        media.addEventListener("load", applyNaturalRatio, { once: true });
        const selectedRatio = aspectRatioCss(s.heroAspectRatio);
        if (selectedRatio) hero.style.aspectRatio = selectedRatio;
      }

      hero.classList.add("has-media");
      if (isVideo) hero.classList.add("has-video");
      hero.insertBefore(media, hero.firstChild);
      heroMediaInfo = { hero, media, isVideo };
    }
  }

  const statBold = document.querySelectorAll(".stats b");
  if (statBold[0]) statBold[0].textContent = s.statYears;
  if (statBold[1]) statBold[1].textContent = s.statEvents;
  if (statBold[2]) statBold[2].textContent = s.statHappiness;

  const cleanPhone1 = s.phone1.replace(/[^\d+]/g, "");
  document.querySelectorAll('a[aria-label="Call"]').forEach((el) => {
    el.href = `tel:${cleanPhone1}`;
  });
  const ig = document.querySelector('a[aria-label="Instagram"]');
  if (ig && s.instagram) ig.href = s.instagram;
  const instagramContinue = document.querySelector('a[aria-label="Continue in Instagram"]');
  const instagramUrl = getSafeWebUrl(s.instagram);
  if (instagramContinue && instagramUrl) instagramContinue.href = instagramUrl;

  const facebook = document.querySelector('a[aria-label="Facebook"]');
  if (facebook) {
    const facebookUrl = getSafeWebUrl(s.facebook);
    facebook.hidden = !facebookUrl;
    if (facebookUrl) facebook.href = facebookUrl;
    else facebook.removeAttribute("href");
  }

  const gmail = String(s.gmail || "").trim();
  const gmailLink = document.querySelector('a[aria-label="Gmail"]');
  if (gmailLink) {
    const validGmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(gmail);
    gmailLink.hidden = !validGmail;
    if (validGmail) {
      gmailLink.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(gmail)}`;
    } else {
      gmailLink.removeAttribute("href");
    }
  }

  const waFloat = document.querySelector('a[aria-label="WhatsApp"]');
  const whatsAppUrl = normalizeWhatsAppUrl(s.whatsappUrl, s.whatsapp);
  if (waFloat && whatsAppUrl) waFloat.href = whatsAppUrl;

  return heroMediaInfo;
}

let revealedAt = 0;
let isHeroSnapActive = false;
let heroSnapDirection = 0;
let hasSnappedFromHero = false;

function setupIntroSequence(heroMediaInfo) {
  const splash = document.getElementById("splash");
  const body = document.body;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  let splashHidden = !splash;
  let revealed = false;
  let fallbackTimer = null;
  let splashTimer = null;

  const interactionEvents = ["touchstart", "pointerdown", "wheel", "scroll", "keydown"];

  function removeInteractionListeners() {
    interactionEvents.forEach((evt) => {
      window.removeEventListener(evt, onUserInteract, { passive: true });
    });
  }

  function revealSite() {
    if (revealed) return;
    revealed = true;
    revealedAt = Date.now();
    clearTimeout(fallbackTimer);
    removeInteractionListeners();

    if (splash && !splash.classList.contains("hide")) {
      splash.classList.add("hide");
      splashHidden = true;
    }

    body.classList.remove("intro-pending", "intro-live");
    body.classList.add("intro-revealed");

    if (heroMediaInfo?.isVideo) {
      const vid = heroMediaInfo.media;
      vid.loop = true;
      if (vid.ended || vid.paused) {
        vid.play().catch(() => {});
      }
    }
  }

  function onUserInteract() {
    if (!splashHidden) {
      hideSplashNow();
      if (!heroMediaInfo) revealSite();
      return;
    }
    revealSite();
  }

  function hideSplashNow() {
    if (splashHidden) return;
    splashHidden = true;
    clearTimeout(splashTimer);
    if (splash) splash.classList.add("hide");

    if (!heroMediaInfo || reducedMotion) {
      revealSite();
      return;
    }

    if (heroMediaInfo.isVideo) {
      const vid = heroMediaInfo.media;
      vid.currentTime = 0;
      vid.play().catch(() => {
        revealSite();
      });
      const waitMs =
        vid.duration && Number.isFinite(vid.duration) ? Math.ceil(vid.duration * 1000) + 600 : 20000;
      fallbackTimer = setTimeout(revealSite, waitMs);
    } else {
      // Brief showcase of full-screen hero photo before revealing UI
      fallbackTimer = setTimeout(revealSite, 1400);
    }
  }

  if (heroMediaInfo) {
    body.classList.add("intro-live");
    const { hero, media, isVideo } = heroMediaInfo;

    media.addEventListener(
      "error",
      () => {
        hero.classList.remove("has-media");
        hero.classList.remove("has-video");
        hero.style.removeProperty("aspect-ratio");
        media.remove();
        heroMediaInfo = null;
        revealSite();
      },
      { once: true }
    );

    if (isVideo) {
      media.addEventListener("ended", revealSite, { once: true });
      media.addEventListener(
        "loadedmetadata",
        () => {
          if (media.duration && Number.isFinite(media.duration) && !revealed && splashHidden) {
            clearTimeout(fallbackTimer);
            fallbackTimer = setTimeout(revealSite, Math.ceil(media.duration * 1000) + 600);
          }
        },
        { once: true }
      );
    }
  }

  interactionEvents.forEach((evt) => {
    window.addEventListener(evt, onUserInteract, { passive: true });
  });

  if (reducedMotion) {
    hideSplashNow();
    return;
  }

  if (splash) {
    splashTimer = setTimeout(hideSplashNow, 1500);
  } else {
    hideSplashNow();
  }
}

function initHeaderScroll() {
  const header = document.querySelector("body > header");
  if (header) {
    const sync = () => {
      header.classList.toggle("scrolled", window.scrollY > 40);
    };
    sync();
    window.addEventListener("scroll", sync, { passive: true });
  }

  for (const id of ["gpage", "dpage", "album"]) {
    const page = document.getElementById(id);
    const stickyHeader = page?.querySelector(".stk");
    if (!page || !stickyHeader) continue;

    const sync = () => {
      stickyHeader.classList.toggle("scrolled", page.scrollTop > 40);
    };
    sync();
    page.addEventListener("scroll", sync, { passive: true });
  }
}

function initHeroToDecorationsSnap(lenis) {
  const services = document.getElementById("services");
  const hero = document.querySelector(".hero");
  if (!services || !hero || hero.nextElementSibling !== services) return;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const heroServices = hero.closest(".hero-services");
  if (heroServices) {
    const videoLayerObserver = new IntersectionObserver((entries) => {
      hero.classList.toggle("video-background-pinned", entries.some((entry) => entry.isIntersecting));
    });
    videoLayerObserver.observe(heroServices);
  }

  let touchStartY = null;

  function hasOverlayOpen() {
    return Boolean(document.querySelector("#lb.open, #rv.open, #album.open, #gpage.open, #dpage.open, #menu.open"));
  }

  function canSnapFromHero() {
    if (hasSnappedFromHero) return false;
    if (!document.body.classList.contains("intro-revealed")) return false;
    if (Date.now() - revealedAt < 450) return false;
    if (hasOverlayOpen()) return false;
    return window.scrollY < Math.max(40, services.offsetTop - 90);
  }

  function canSnapToHero() {
    if (!document.body.classList.contains("intro-revealed")) return false;
    if (Date.now() - revealedAt < 450) return false;
    if (hasOverlayOpen() || window.scrollY < 40) return false;
    return services.getBoundingClientRect().top >= -80;
  }

  function cancelSnap() {
    const interruptedDirection = heroSnapDirection;
    isHeroSnapActive = false;
    heroSnapDirection = 0;
    if (interruptedDirection < 0) hasSnappedFromHero = false;
    lenis.scrollTo(window.scrollY, { immediate: true });
  }

  function snapTo(e, target, direction) {
    if (e?.cancelable) e.preventDefault();
    if (isHeroSnapActive) return;
    isHeroSnapActive = true;
    heroSnapDirection = direction;
    if (direction > 0) hasSnappedFromHero = true;
    lenis.scrollTo(target, {
      duration: 0.8,
      immediate: reducedMotion,
      onComplete: () => {
        if (heroSnapDirection !== direction) return;
        isHeroSnapActive = false;
        heroSnapDirection = 0;
      },
    });
  }

  window.addEventListener(
    "scroll",
    () => {
      if (window.scrollY < 40) hasSnappedFromHero = false;
    },
    { passive: true }
  );

  window.addEventListener(
    "wheel",
    (e) => {
      if (isHeroSnapActive) return;
      if (e.deltaY > 4 && canSnapFromHero()) {
        snapTo(e, services, 1);
      } else if (e.deltaY < -4 && canSnapToHero()) {
        snapTo(e, 0, -1);
      }
    },
    { passive: false }
  );

  window.addEventListener(
    "touchstart",
    (e) => {
      touchStartY = e.touches[0]?.clientY ?? null;
    },
    { passive: true }
  );

  window.addEventListener(
    "touchmove",
    (e) => {
      if (isHeroSnapActive) {
        const currentY = e.touches[0]?.clientY ?? touchStartY;
        const pageDelta = touchStartY === null ? 0 : touchStartY - currentY;
        if (
          touchStartY === null ||
          Math.abs(pageDelta) <= 16 ||
          Math.sign(pageDelta) === heroSnapDirection
        ) {
          if (e.cancelable) e.preventDefault();
          return;
        }
        cancelSnap();
      }
      if (touchStartY === null) return;
      const currentY = e.touches[0]?.clientY ?? touchStartY;
      if (touchStartY - currentY > 16 && canSnapFromHero()) {
        touchStartY = null;
        snapTo(e, services, 1);
      } else if (currentY - touchStartY > 16 && canSnapToHero()) {
        touchStartY = null;
        snapTo(e, 0, -1);
      }
    },
    { passive: false }
  );

  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if ((e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") && canSnapFromHero()) {
      snapTo(e, services, 1);
    } else if ((e.key === "ArrowUp" || e.key === "PageUp") && canSnapToHero()) {
      snapTo(e, 0, -1);
    }
  });
}

function initSmoothScroll() {
  const services = document.getElementById("services");

  window.addEventListener(
    "wheel",
    (event) => {
      if (isHeroSnapActive && event.deltaY * heroSnapDirection > 0 && event.cancelable) {
        event.preventDefault();
      }
    },
    { capture: true, passive: false }
  );

  const lenis = new Lenis({
    autoRaf: true,
    anchors: true,
    virtualScroll: ({ deltaY, event }) => {
      if (!isHeroSnapActive || event.type !== "wheel") return true;
      if (deltaY * heroSnapDirection > 0) return false;
      const interruptedDirection = heroSnapDirection;
      isHeroSnapActive = false;
      heroSnapDirection = 0;
      if (interruptedDirection < 0) hasSnappedFromHero = false;
      lenis.scrollTo(window.scrollY, { immediate: true });
      return true;
    },
    prevent: (node) => {
      if (isHeroSnapActive) return false;
      if (node.closest("#acts")) return true;
      if (!document.body.classList.contains("intro-revealed")) return true;
      if (node.closest("#lb.open, #rv.open, #album.open, #gpage.open, #dpage.open")) return true;
      return Boolean(
        !hasSnappedFromHero && services && window.scrollY < Math.max(40, services.offsetTop - 90)
      );
    },
  });
  return lenis;
}

async function boot() {
  document.body.classList.add("intro-pending");
  await hydrateStore();
  const heroMediaInfo = await applySettings();
  initHeaderScroll();
  const lenis = initSmoothScroll();
  initHeroToDecorationsSnap(lenis);
  initWidgets();
  initGallery();
  initReviews();
  initContactForm();
  setupIntroSequence(heroMediaInfo);
}

boot();
