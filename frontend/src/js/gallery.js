import { getMediaRecord } from "./mediaDb.js";
import { getAllReviews, getCategories, getSettings } from "./store.js";
import { openWhatsApp } from "./utils.js";

const GALLERY_LIMIT = 50;

function bindTilt(element, strength = 6) {
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const supportsHover = window.matchMedia?.("(hover: hover)")?.matches;
  if (reducedMotion || !supportsHover) return;

  let frame = 0;
  let tiltX = 0;
  let tiltY = 0;
  let shineX = 50;
  let shineY = 40;
  const reset = () => {
    window.cancelAnimationFrame(frame);
    frame = 0;
    element.style.setProperty("--tilt-x", "0deg");
    element.style.setProperty("--tilt-y", "0deg");
  };

  element.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    const bounds = element.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const y = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    tiltX = (0.5 - y) * strength;
    tiltY = (x - 0.5) * strength;
    shineX = x * 100;
    shineY = y * 100;
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      element.style.setProperty("--tilt-x", `${tiltX}deg`);
      element.style.setProperty("--tilt-y", `${tiltY}deg`);
      element.style.setProperty("--shine-x", `${shineX}%`);
      element.style.setProperty("--shine-y", `${shineY}%`);
      frame = 0;
    });
  }, { passive: true });

  element.addEventListener("pointerleave", reset, { passive: true });
}

function createActionIcon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const shapes = name === "booking"
    ? [
        ["rect", { x: "3", y: "5", width: "18", height: "16", rx: "2" }],
        ["path", { d: "M8 3v4m8-4v4M3 10h18M8 15l2.5 2.5L16 12" }],
      ]
    : [
        ["circle", { cx: "18", cy: "5", r: "3" }],
        ["circle", { cx: "6", cy: "12", r: "3" }],
        ["circle", { cx: "18", cy: "19", r: "3" }],
        ["path", { d: "m8.7 10.5 6.6-4m-6.6 7.5 6.6 4" }],
      ];

  shapes.forEach(([tagName, attributes]) => {
    const shape = document.createElementNS(namespace, tagName);
    Object.entries(attributes).forEach(([attribute, value]) => shape.setAttribute(attribute, value));
    svg.appendChild(shape);
  });

  return svg;
}

/**
 * Initialize service cards, masonry galleries, album/gallery overlays, and lightbox.
 */
export function initGallery() {
  let categories = getCategories();
  const cardsEl = document.getElementById("cards");
  const allCardsEl = document.getElementById("cards-all");
  const moreDecorationsEl = document.getElementById("services-more");
  const galEl = document.getElementById("gal");
  const gal2El = document.getElementById("gal2");
  const albumEl = document.getElementById("album");
  const albumBackgroundEl = document.getElementById("album-background");
  const celebrationLayerEl = document.getElementById("album-celebration");
  const gpageEl = document.getElementById("gpage");
  const drivepageEl = document.getElementById("drivepage");
  const dpageEl = document.getElementById("dpage");
  const albumTitleEl = document.getElementById("at");
  const masonEl = document.getElementById("mason");
  const albumItemDetailEl = document.getElementById("album-item-detail");
  const galleryFiltersEl = document.getElementById("gallery-categories");
  const galleryMoreEl = document.getElementById("gallery-more");
  galleryMoreEl.hidden = !String(getSettings().driveFolderUrl || "").trim();
  let activeAlbumCategory = null;
  let activeAlbumItemTrigger = null;
  let albumItemDetailHistoryEntry = false;

  const celebrationThemes = [
    { match: /premium/, name: "premium", colors: ["#e6c35c", "#b8861b", "#fff1c1"] },
    { match: /gold/, name: "gold", colors: ["#f3d16b", "#b8861b", "#fff1c1"] },
    { match: /silver/, name: "silver", colors: ["#f4f7fb", "#a9b5c5", "#dce7f3"] },
    { match: /muhurtham/, name: "muhurtham", colors: ["#d8475b", "#f2a34a", "#ffe29a"] },
    { match: /maalai|garland/, name: "maalai", colors: ["#b72e55", "#668b42", "#f3c7d0"] },
    { match: /reception/, name: "reception", colors: ["#f5c2a8", "#d99a6c", "#fff0d9"] },
    { match: /haldi|mehendi/, name: "haldi", colors: ["#ffc928", "#ef7c24", "#fff19a"] },
    { match: /outdoor/, name: "outdoor", colors: ["#6d9d4e", "#b8cf77", "#e7f0c2"] },
    { match: /balloon|birthday/, name: "balloon", colors: ["#ee6683", "#5a9ee6", "#f5c84f"] },
  ];

  const lb = document.getElementById("lb");
  const lbPic = document.getElementById("lbpic");
  const lbCategory = document.getElementById("lbcategory");
  const lbTitle = document.getElementById("lbtitle");
  const lbDescription = document.getElementById("lbdescription");
  const lbCap = document.getElementById("lbcap");
  const lbEnquire = document.getElementById("lbenquire");
  const lbHomeParent = lb.parentElement;
  const lbHomeNextSibling = lb.nextSibling;
  let lbItems = [];
  let lbIndex = 0;
  let lbTrigger = null;
  let lbTransitionTimer = null;
  let galleryHelixStage = null;
  let galleryHelixController = null;
  let currentHelixItems = [];
  let activeGalleryCategory = "";
  let cleanupServicesCarousel = () => {};
  let cardObserver = null;
  let isHelixLightboxOpen = false;
  let albumBackgroundRequest = 0;
  let celebrationTimer = null;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const videoPreviewObserver = "IntersectionObserver" in window && !reducedMotion
    ? new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const video = entry.target;
          if (!video.isConnected) {
            videoPreviewObserver.unobserve(video);
          } else if (entry.isIntersecting) {
            video.preload = "metadata";
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        })
      }, { rootMargin: "120px" })
    : null;

  function clearAlbumBackground() {
    albumBackgroundRequest += 1;
    albumBackgroundEl.innerHTML = "";
    albumEl.classList.remove("has-background");
  }

  function clearAlbumCelebration() {
    window.clearTimeout(celebrationTimer);
    celebrationTimer = null;
    celebrationLayerEl.replaceChildren();
    albumEl.classList.remove("celebrating");
    albumEl.removeAttribute("data-celebration");
  }

  function celebrateAlbumOpen(cat) {
    clearAlbumCelebration();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const categoryName = `${cat.id || ""} ${cat.title || ""}`.toLowerCase();
    const theme = celebrationThemes.find((candidate) => candidate.match.test(categoryName))
      || { name: "default", colors: ["#e6c35c", "#c84f63", "#fff1c1"] };
    albumEl.dataset.celebration = theme.name;

    for (let i = 0; i < 22; i += 1) {
      const particle = document.createElement("span");
      particle.className = "album-celebration-particle";
      particle.style.setProperty("--particle-x", `${Math.random() * 100}%`);
      particle.style.setProperty("--particle-y", `${8 + Math.random() * 68}%`);
      particle.style.setProperty("--particle-drift", `${Math.round(Math.random() * 160 - 80)}px`);
      particle.style.setProperty("--particle-spin", `${Math.round(Math.random() * 640 - 320)}deg`);
      particle.style.setProperty("--particle-delay", `${Math.round(Math.random() * 240)}ms`);
      particle.style.setProperty("--particle-duration", `${1400 + Math.round(Math.random() * 700)}ms`);
      particle.style.setProperty("--particle-color", theme.colors[i % theme.colors.length]);
      if (theme.name === "balloon") particle.style.setProperty("--particle-y", "108%");
      celebrationLayerEl.appendChild(particle);
    }

    albumEl.classList.add("celebrating");
    celebrationTimer = setTimeout(clearAlbumCelebration, 2300);
  }

  function setAlbumBackground(cat) {
    const request = ++albumBackgroundRequest;
    albumBackgroundEl.innerHTML = "";
    albumEl.classList.remove("has-background");

    const renderBackground = (media) => {
      if (request !== albumBackgroundRequest || !media?.url) return;
      const isVideo = media.mediaType === "video";
      const element = document.createElement(isVideo ? "video" : "img");
      element.className = "album-background-media";
      element.style.objectFit = cat.coverObjectFit === "contain" ? "contain" : "cover";
      if (isVideo) {
        element.muted = true;
        element.loop = true;
        element.autoplay = true;
        element.playsInline = true;
      } else {
        element.alt = "";
      }
      element.src = media.url;
      albumBackgroundEl.appendChild(element);
      albumEl.classList.add("has-background");
    };

    if (cat.coverMediaUrl) {
      renderBackground({ url: cat.coverMediaUrl, mediaType: cat.coverMediaType });
    } else if (cat.coverMediaId) {
      getMediaRecord(cat.coverMediaId).then(renderBackground);
    }
  }

  function renderLightboxItem() {
    const el = lbItems[lbIndex];
    if (!el) return;
    lbPic.innerHTML = "";
    lbPic.style.backgroundImage = "";

    const mediaUrl = el.dataset.mediaUrl;
    const mediaType = el.dataset.mediaType;
    if (mediaUrl) {
      if (mediaType === "drive-video") {
        const frame = document.createElement("iframe");
        frame.src = el.dataset.embedUrl;
        frame.allow = "autoplay; fullscreen";
        frame.allowFullscreen = true;
        lbPic.appendChild(frame);
      } else if (mediaType === "video") {
        const vid = document.createElement("video");
        vid.src = mediaUrl;
        vid.controls = true;
        vid.autoplay = true;
        vid.playsInline = true;
        lbPic.appendChild(vid);
      } else {
        const img = document.createElement("img");
        img.src = mediaUrl;
        img.alt = el.dataset.title || el.title || "Gallery photo";
        img.decoding = "async";
        lbPic.appendChild(img);
      }
    } else {
      lbPic.style.backgroundImage = getComputedStyle(el).backgroundImage;
    }

    const title = el.dataset.title || el.title || "Celebration design";
    const category = el.dataset.category || "";
    const description = el.dataset.description || "";
    if (lbCategory) {
      lbCategory.textContent = category;
      lbCategory.hidden = !category;
    }
    if (lbTitle) lbTitle.textContent = title;
    if (lbDescription) {
      lbDescription.textContent = description;
      lbDescription.hidden = !description;
    }
    lbCap.textContent = `${lbIndex + 1} / ${lbItems.length}`;
  }

  function openLightbox(items, index, trigger = document.activeElement) {
    lbItems = Array.isArray(items)
      ? items
      : Array.from(items.children).filter((child) => child.dataset.galleryItem === "true");
    if (!lbItems.length) return;
    lbIndex = index;
    lbTrigger = trigger;
    renderLightboxItem();
    lb.classList.add("open");
    document.getElementById("lbx").focus();
  }

  function stepLightbox(delta) {
    if (!lbItems.length) return;
    lbIndex = (lbIndex + delta + lbItems.length) % lbItems.length;
    lbPic.classList.add("sw");
    window.clearTimeout(lbTransitionTimer);
    lbTransitionTimer = setTimeout(() => {
      renderLightboxItem();
      lbPic.classList.remove("sw");
    }, 180);
  }

  function closeLightbox() {
    lb.classList.remove("open");
    lbPic.innerHTML = "";
    window.clearTimeout(lbTransitionTimer);
    if (lbTrigger?.isConnected) lbTrigger.focus();
    lbTrigger = null;
    lbItems = [];
    lbIndex = 0;
    if (isHelixLightboxOpen) {
      isHelixLightboxOpen = false;
      const restoreAfterClose = (event) => {
        if (event.target !== lb || event.propertyName !== "opacity" || lb.classList.contains("open")) return;
        lb.removeEventListener("transitionend", restoreAfterClose);
        lb.classList.remove("gallery-helix-lightbox");
        if (lbHomeParent) {
          lbHomeParent.insertBefore(lb, lbHomeNextSibling?.parentNode === lbHomeParent ? lbHomeNextSibling : null);
        }
      };
      lb.addEventListener("transitionend", restoreAfterClose);
      galleryHelixStage?.dispatchEvent(new window.Event("galleryhelixresume"));
    }
  }

  function renderMediaInto(el, url, mediaType, fitMode = "cover", mediaRef = {}) {
    Array.from(el.children).forEach((child) => {
      if (!child.classList.contains("gallery-tile-caption")) child.remove();
    });
    el.dataset.mediaUrl = url;
    el.dataset.mediaType = mediaType;
    const aspectRatio = mediaRef.aspectRatio || "";
    const applySizing = (media) => {
      media.style.objectFit = mediaRef.objectFit === "contain" ? "contain" : fitMode;
      if (aspectRatio === "auto") {
        const width = mediaType === "video" ? media.videoWidth : media.naturalWidth;
        const height = mediaType === "video" ? media.videoHeight : media.naturalHeight;
        if (width && height) {
          el.style.height = "auto";
          el.style.aspectRatio = `${width} / ${height}`;
        }
      } else if (["16:9", "4:3", "3:2", "1:1", "9:16"].includes(aspectRatio)) {
        el.style.height = "auto";
        el.style.aspectRatio = aspectRatio.replace(":", " / ");
      }
    };

    if (mediaType === "video") {
      const vid = document.createElement("video");
      vid.muted = true;
      vid.loop = true;
      vid.autoplay = !reducedMotion && !videoPreviewObserver;
      vid.playsInline = true;
      vid.preload = videoPreviewObserver ? "none" : "metadata";
      if (aspectRatio === "auto") vid.addEventListener("loadedmetadata", () => applySizing(vid), { once: true });
      applySizing(vid);
      vid.src = url;
      el.appendChild(vid);
      videoPreviewObserver?.observe(vid);
    } else {
      const img = document.createElement("img");
      img.alt = el.title || "Decoration";
      img.loading = "lazy";
      img.decoding = "async";
      if (aspectRatio === "auto") img.addEventListener("load", () => applySizing(img), { once: true });
      applySizing(img);
      img.src = url;
      el.appendChild(img);
    }
  }

  function attachMediaToElement(el, mediaRef) {
    if (!mediaRef) return;
    if (mediaRef.url) {
      renderMediaInto(el, mediaRef.url, mediaRef.mediaType || "image", "cover", mediaRef);
      return;
    }
    if (mediaRef.id) {
      getMediaRecord(mediaRef.id).then((rec) => {
        if (rec) renderMediaInto(el, rec.url, rec.mediaType, "cover", mediaRef);
      });
    }
  }

  function makeTile(container, index, entry) {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "gallery-tile";
    tile.dataset.galleryItem = "true";
    tile.dataset.colorStart = entry.colors[0];
    tile.dataset.colorEnd = entry.colors[1];
    const uniformAspectRatio = container.classList.contains("gallery-preview-grid");
    if (uniformAspectRatio) {
      tile.classList.add("gallery-preview-tile");
    } else {
      const ratios = ["4 / 3", "3 / 2", "1 / 1", "2 / 3", "5 / 4"];
      tile.style.aspectRatio = ratios[index % ratios.length];
    }
    tile.style.animationDelay = `${Math.min(index * 45, 540)}ms`;
    tile.style.background = `linear-gradient(135deg, ${entry.colors[0]}, ${entry.colors[1]})`;
    tile.title = entry.title;
    tile.dataset.title = entry.title;
    tile.dataset.category = entry.category;
    tile.dataset.description = entry.description || "";
    tile.setAttribute("aria-label", `${entry.category}: ${entry.title}. View event.`);
    attachMediaToElement(tile, entry.mediaRef);

    const caption = document.createElement("span");
    caption.className = "gallery-tile-caption";
    const category = document.createElement("span");
    category.className = "gallery-tile-category";
    category.textContent = entry.category;
    const title = document.createElement("span");
    title.className = "gallery-tile-title";
    title.textContent = entry.title;
    const description = document.createElement("span");
    description.className = "gallery-tile-description";
    description.textContent = entry.description || "";
    description.hidden = !entry.description;
    const action = document.createElement("span");
    action.className = "gallery-tile-action";
    action.textContent = "View Event";
    caption.append(category, title, description, action);
    tile.appendChild(caption);

    if (!uniformAspectRatio) bindTilt(tile, 5);

    tile.addEventListener("click", () => openLightbox(container, index, tile));
    container.appendChild(tile);
  }

  function fillGallery(container, entries) {
    const uniformAspectRatio = container.classList.contains("gallery-preview-grid");
    const visibleEntries = uniformAspectRatio ? entries.slice(0, 10) : entries;
    visibleEntries.forEach((entry, index) => {
      const galleryEntry = uniformAspectRatio
        ? { ...entry, mediaRef: { ...entry.mediaRef, aspectRatio: "4:3" } }
        : entry;
      makeTile(container, index, galleryEntry);
    });
  }

  function buildGalleryEntries() {
    return categories.flatMap((cat) => {
      const items = (cat.items || []).flatMap((item) => {
        if (!item.mediaUrl && !item.mediaId) return [];
        return [{
          category: cat.title,
          categoryId: cat.id,
          createdAt: item.createdAt || "",
          title: item.name || cat.title,
          description: item.description || item.subtitle || "",
          colors: cat.colors,
          mediaRef: {
            url: item.mediaUrl,
            id: item.mediaId,
            mediaType: item.mediaType,
            aspectRatio: item.aspectRatio,
            objectFit: item.objectFit,
          },
        }];
      });
      const cover = cat.coverMediaUrl || cat.coverMediaId
        ? [{
            category: cat.title,
            categoryId: cat.id,
            title: cat.title,
            description: "",
            colors: cat.colors,
            mediaRef: {
              url: cat.coverMediaUrl,
              id: cat.coverMediaId,
              mediaType: cat.coverMediaType,
              aspectRatio: cat.coverAspectRatio,
              objectFit: cat.coverObjectFit,
            },
          }]
        : [];
      return [...items, ...cover];
    });
  }
  let galleryEntries = buildGalleryEntries();
  let newestGalleryEntries = [...galleryEntries].sort((a, b) => {
    const dateA = Date.parse(a.createdAt) || 0;
    const dateB = Date.parse(b.createdAt) || 0;
    return dateB - dateA;
  });

  function renderGalleryFilters(activeCategory = "") {
    const availableCategories = Array.from(
      new Map(galleryEntries.map((entry) => [entry.categoryId, entry.category])).entries()
    );
    activeGalleryCategory = activeCategory;
    galleryFiltersEl.replaceChildren();
    const options = [
      { title: "All Events", categoryId: "" },
      ...availableCategories.map(([categoryId, title]) => ({ title, categoryId })),
    ];
    options.forEach((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "gallery-filter";
      button.textContent = option.title;
      button.setAttribute("aria-pressed", String(option.categoryId === activeCategory));
      button.addEventListener("click", () => {
        renderGalleryFilters(option.categoryId);
        renderEventGallery(option.categoryId);
        galleryFiltersEl.querySelector('[aria-pressed="true"]')?.focus();
      });
      galleryFiltersEl.appendChild(button);
    });
  }

  function renderEventGallery(category = "") {
    gal2El.replaceChildren();
    const entries = category
      ? newestGalleryEntries.filter((entry) => entry.categoryId === category)
      : newestGalleryEntries;
    const visibleEntries = entries.slice(0, GALLERY_LIMIT);
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "gallery-empty";
      empty.textContent = "No event photos are available yet.";
      gal2El.appendChild(empty);
      return;
    }
    fillGallery(gal2El, visibleEntries);
  }

  function openAlbum(cat) {
    activeAlbumCategory = cat;
    closeAlbumItemDetail(false);
    albumTitleEl.textContent = cat.title;
    setAlbumBackground(cat);
    masonEl.innerHTML = "";
    const isPremiumAlbum = cat.id === "cat-premium-decorations";
    masonEl.classList.toggle("premium-album-products", isPremiumAlbum);
    const ratings = isPremiumAlbum
      ? getAllReviews()
        .map((review) => Number(review.r))
        .filter((rating) => Number.isFinite(rating) && rating >= 1 && rating <= 5)
      : [];
    const averageRating = ratings.length
      ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
      : null;
    const uploaded = cat.items || [];
    if (uploaded.length) {
      uploaded.forEach((item) => {
        const card = document.createElement("article");
        card.className = "album-product-card";

        const openButton = document.createElement("a");
        openButton.href = "#album-item-detail";
        openButton.className = "album-product-open";
        const accessibleLabel = [`View details for ${item.name}`];
        if (isPremiumAlbum) accessibleLabel.push("Premium Decoration");
        if (averageRating !== null) {
          accessibleLabel.push(`Average customer rating ${averageRating.toFixed(1)} out of 5`);
        }
        openButton.setAttribute("aria-label", accessibleLabel.join(". "));
        openButton.addEventListener("click", (event) => {
          event.preventDefault();
          activeAlbumItemTrigger = openButton;
          openAlbumItem(cat, item);
        });

        const imageArea = document.createElement("div");
        imageArea.className = "album-product-image";
        const mediaFrame = document.createElement("div");
        mediaFrame.className = "album-product-photo";
        mediaFrame.title = item.name;
        mediaFrame.dataset.title = item.name;
        mediaFrame.dataset.category = cat.title;
        mediaFrame.dataset.description = item.description || item.subtitle || "";
        const mediaSlides = (Array.isArray(item.media) && item.media.length ? item.media : [item])
          .map((media) => ({
            url: media.url || media.mediaUrl || "",
            id: media.id || media.mediaId || "",
            mediaType: media.mediaType || item.mediaType || "image",
            aspectRatio: isPremiumAlbum ? "16:9" : media.aspectRatio || item.aspectRatio,
            objectFit: media.objectFit || item.objectFit,
          }))
          .filter((media) => media.url || media.id);
        let activeMediaIndex = 0;
        let mediaRenderSequence = 0;
        let carouselDots = [];
        function showAlbumMedia(index) {
          if (!mediaSlides.length) return;
          activeMediaIndex = (index + mediaSlides.length) % mediaSlides.length;
          const media = mediaSlides[activeMediaIndex];
          const renderSequence = ++mediaRenderSequence;
          if (media.url) {
            attachMediaToElement(mediaFrame, media);
          } else {
            getMediaRecord(media.id).then((record) => {
              if (!record || renderSequence !== mediaRenderSequence) return;
              renderMediaInto(mediaFrame, record.url, record.mediaType, "cover", media);
            });
          }
          carouselDots.forEach((dot, dotIndex) => {
            dot.setAttribute("aria-current", String(dotIndex === activeMediaIndex));
          });
        }
        showAlbumMedia(0);
        const categoryLabel = document.createElement("span");
        categoryLabel.className = "album-product-category";
        if (isPremiumAlbum) {
          categoryLabel.classList.add("album-product-category-premium");
          const fullLabel = document.createElement("span");
          fullLabel.className = "album-product-category-full";
          fullLabel.textContent = "Premium Decoration";
          const compactLabel = document.createElement("span");
          compactLabel.className = "album-product-category-compact";
          compactLabel.textContent = "Premium";
          categoryLabel.append(fullLabel, compactLabel);
        } else {
          categoryLabel.textContent = cat.title;
        }
        imageArea.append(mediaFrame, categoryLabel);
        if (averageRating !== null) {
          const ratingStars = document.createElement("span");
          ratingStars.className = "album-product-rating";
          ratingStars.setAttribute("aria-hidden", "true");
          ratingStars.textContent = `★ ${averageRating.toFixed(1)}`;
          imageArea.appendChild(ratingStars);
        }
        openButton.append(imageArea);
        let carouselControls = null;
        if (mediaSlides.length > 1) {
          carouselControls = document.createElement("div");
          carouselControls.className = "album-product-carousel";
          carouselControls.setAttribute("role", "group");
          carouselControls.setAttribute("aria-label", `Photos of ${item.name}`);

          const previousButton = document.createElement("button");
          previousButton.type = "button";
          previousButton.className = "album-product-carousel-arrow";
          previousButton.setAttribute("aria-label", `Previous photo of ${item.name}`);
          previousButton.textContent = "‹";
          previousButton.addEventListener("click", () => {
            showAlbumMedia(activeMediaIndex - 1);
          });

          const dotGroup = document.createElement("div");
          dotGroup.className = "album-product-carousel-dots";
          dotGroup.setAttribute("role", "group");
          dotGroup.setAttribute("aria-label", `Choose a photo of ${item.name}`);
          carouselDots = mediaSlides.map((_, index) => {
            const dot = document.createElement("button");
            dot.type = "button";
            dot.className = "album-product-carousel-dot";
            dot.setAttribute("aria-label", `Photo ${index + 1} of ${mediaSlides.length}`);
            dot.addEventListener("click", () => showAlbumMedia(index));
            dotGroup.appendChild(dot);
            return dot;
          });
          carouselDots[activeMediaIndex].setAttribute("aria-current", "true");

          const nextButton = document.createElement("button");
          nextButton.type = "button";
          nextButton.className = "album-product-carousel-arrow";
          nextButton.setAttribute("aria-label", `Next photo of ${item.name}`);
          nextButton.textContent = "›";
          nextButton.addEventListener("click", () => {
            showAlbumMedia(activeMediaIndex + 1);
          });

          carouselControls.append(previousButton, dotGroup, nextButton);
        }

        const details = document.createElement("div");
        details.className = "album-product-details";
        const title = document.createElement("h3");
        title.textContent = item.name;
        openButton.append(title);
        if (item.subtitle) {
          const subtitle = document.createElement("p");
          subtitle.className = "album-product-subtitle";
          subtitle.textContent = item.subtitle;
          openButton.append(subtitle);
        }

        details.append(createAlbumActions(cat, item));
        card.append(openButton);
        if (carouselControls) card.appendChild(carouselControls);
        card.appendChild(details);
        bindTilt(card, 4);
        masonEl.appendChild(card);
      });
    } else {
      const empty = document.createElement("p");
      empty.className = "album-empty";
      empty.textContent = `No pictures have been uploaded to ${cat.title} yet.`;
      masonEl.appendChild(empty);
    }
    albumEl.classList.add("open");
    albumEl.classList.remove("showing-item-detail");
    albumItemDetailEl.hidden = true;
    albumEl.scrollTop = 0;
    celebrateAlbumOpen(cat);
    try {
      location.hash = "albums";
    } catch {
      // Ignore hash assignment failures in restricted contexts
    }
  }

  function createAlbumActions(cat, item, isDetail = false) {
    const actions = document.createElement("div");
    actions.className = "album-product-actions";

    const bookButton = document.createElement("button");
    bookButton.type = "button";
    bookButton.className = "album-book-now";
    const bookLabel = document.createElement("span");
    bookLabel.textContent = isDetail ? "Enquire About This Design" : "Book Now";
    bookButton.append(createActionIcon("booking"), bookLabel);
    bookButton.addEventListener("click", () => {
      openWhatsApp(
        getSettings().whatsapp,
        `Hello! I'm interested in ${item.name} from ${cat.title}. Please share more details.`
      );
    });

    const shareButton = document.createElement("button");
    shareButton.type = "button";
    shareButton.className = "album-share";
    shareButton.setAttribute("aria-label", `Share ${item.name}`);
    shareButton.title = `Share ${item.name}`;
    shareButton.appendChild(createActionIcon("share"));
    shareButton.addEventListener("click", async () => {
      const text = `${item.name} - ${cat.title}`;
      if (window.navigator.share) {
        try {
          await window.navigator.share({ title: item.name, text });
        } catch (error) {
          if (error.name !== "AbortError") window.alert("Could not share this decoration.");
        }
      } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
      }
    });

    actions.append(bookButton, shareButton);
    return actions;
  }

  function openAlbumItem(cat, item) {
    clearAlbumCelebration();
    clearAlbumBackground();
    history.pushState(history.state, "", location.href);
    albumItemDetailHistoryEntry = true;

    const detailCard = document.createElement("article");
    detailCard.className = "album-item-detail-card";

    const image = document.createElement("button");
    image.type = "button";
    image.className = "album-item-detail-photo";
    image.title = item.name;
    image.setAttribute("aria-label", `View all photos from ${cat.title}`);
    attachMediaToElement(image, {
      url: item.mediaUrl,
      id: item.mediaId,
      mediaType: item.mediaType,
      aspectRatio: cat.id === "cat-premium-decorations" ? "16:9" : item.aspectRatio,
      objectFit: item.objectFit,
    });
    image.dataset.title = item.name;
    image.dataset.category = cat.title;
    image.dataset.description = item.description || item.subtitle || "";
    image.addEventListener("click", () => {
      const photos = Array.from(masonEl.querySelectorAll(".album-product-photo"));
      const itemIndex = (cat.items || []).findIndex((entry) => entry.id === item.id);
      openLightbox(photos, Math.max(itemIndex, 0), image);
    });

    const info = document.createElement("div");
    info.className = "album-item-detail-info";
    const category = document.createElement("p");
    category.className = "album-item-detail-category";
    category.textContent = cat.title;
    const title = document.createElement("h2");
    title.className = "album-item-detail-title";
    title.id = "album-item-detail-title";
    title.tabIndex = -1;
    title.textContent = item.name;

    info.append(category, title);
    if (item.subtitle) {
      const subtitle = document.createElement("p");
      subtitle.className = "album-item-detail-subtitle";
      subtitle.textContent = item.subtitle;
      info.appendChild(subtitle);
    }
    if (item.description) {
      const description = document.createElement("p");
      description.className = "album-item-detail-description";
      description.textContent = item.description;
      info.appendChild(description);
    }
    const keyPoints = Array.isArray(item.keyPoints)
      ? item.keyPoints.filter((point) => typeof point === "string").map((point) => point.trim()).filter(Boolean)
      : [];
    if (keyPoints.length) {
      const pointsList = document.createElement("ul");
      pointsList.className = "album-item-detail-key-points";
      keyPoints.forEach((point) => {
        const pointElement = document.createElement("li");
        pointElement.textContent = point;
        pointsList.appendChild(pointElement);
      });
      info.appendChild(pointsList);
    }
    info.appendChild(createAlbumActions(cat, item, true));
    detailCard.append(image, info);
    bindTilt(detailCard, 3);
    albumItemDetailEl.replaceChildren(detailCard);
    albumItemDetailEl.hidden = false;
    albumEl.classList.add("showing-item-detail");
    albumEl.scrollTop = 0;
    title.focus();
  }

  function closeAlbumItemDetail(restoreFocus = true, useHistory = true) {
    if (!albumEl.classList.contains("showing-item-detail")) return;
    if (useHistory && albumItemDetailHistoryEntry) history.back();
    albumItemDetailHistoryEntry = false;
    albumEl.classList.remove("showing-item-detail");
    albumItemDetailEl.hidden = true;
    albumItemDetailEl.replaceChildren();
    if (activeAlbumCategory) setAlbumBackground(activeAlbumCategory);
    albumEl.scrollTop = 0;
    if (restoreFocus && activeAlbumItemTrigger?.isConnected) activeAlbumItemTrigger.focus();
  }

  function closeAlbum() {
    clearAlbumCelebration();
    closeAlbumItemDetail(false, false);
    if (location.hash === "#albums" && history.length > 1) {
      history.back();
    } else {
      albumEl.classList.remove("open");
    }
  }

  function goHome() {
    clearAlbumCelebration();
    closeAlbumItemDetail(false, false);
    albumEl.classList.remove("open");
    clearAlbumBackground();
    gpageEl.classList.remove("open");
    drivepageEl.classList.remove("open");
    dpageEl.classList.remove("open");
    try {
      history.replaceState(null, "", location.pathname);
    } catch {
      // Ignore replaceState failures in restricted contexts
    }
    window.scrollTo(0, 0);
  }

  function route() {
    const h = location.hash;
    if (h !== "#drive") drivepageEl.classList.remove("open");
    if (h !== "#albums") {
      clearAlbumCelebration();
      closeAlbumItemDetail(false, false);
      albumEl.classList.remove("open");
      clearAlbumBackground();
    }
    if (h === "#gallery") {
      if (!gpageEl.classList.contains("open")) {
        gpageEl.classList.add("open");
        gpageEl.scrollTop = 0;
      }
      drivepageEl.classList.remove("open");
      dpageEl.classList.remove("open");
    } else if (h === "#drive") {
      if (!drivepageEl.classList.contains("open")) {
        drivepageEl.classList.add("open");
        drivepageEl.scrollTop = 0;
      }
      gpageEl.classList.remove("open");
      dpageEl.classList.remove("open");
    } else if (h === "#decorations") {
      if (!dpageEl.classList.contains("open")) {
        dpageEl.classList.add("open");
        dpageEl.scrollTop = 0;
      }
      gpageEl.classList.remove("open");
      drivepageEl.classList.remove("open");
    } else if (h !== "#albums") {
      gpageEl.classList.remove("open");
      drivepageEl.classList.remove("open");
      dpageEl.classList.remove("open");
    }
  }

  function makeCategoryCard(cat) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "card";
    btn.dataset.categoryId = cat.id;
    bindTilt(btn, 7);
    const pic = document.createElement("div");
    pic.className = "pic";
    pic.style.background = `linear-gradient(135deg,${cat.colors[0]},${cat.colors[1]})`;
    pic.style.color = "#fff";
    pic.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><use href="#arch"/></svg>`;
    if (cat.coverMediaUrl || cat.coverMediaId) {
      pic.title = cat.title;
      attachMediaToElement(pic, {
        url: cat.coverMediaUrl,
        id: cat.coverMediaId,
        mediaType: cat.coverMediaType,
        aspectRatio: "16:9",
        objectFit: cat.coverObjectFit,
      });
    }
    const lbl = document.createElement("div");
    lbl.className = "lbl";
    lbl.textContent = cat.title;
    btn.append(pic, lbl);
    btn.addEventListener("click", () => openAlbum(cat));
    return btn;
  }

  function setupServicesCarousel() {
    cleanupServicesCarousel();
    const cards = Array.from(cardsEl.children);
    const previousButton = document.getElementById("services-prev");
    const nextButton = document.getElementById("services-next");
    const dotsEl = document.getElementById("services-dots");
    const listenerCleanups = [];
    const visibilityObserver = { current: null };
    let timer = 0;
    let transitionTimer = 0;
    const listen = (target, type, handler, options) => {
      target.addEventListener(type, handler, options);
      listenerCleanups.push(() => target.removeEventListener(type, handler, options));
    };
    cleanupServicesCarousel = () => {
      window.clearTimeout(timer);
      window.clearTimeout(transitionTimer);
      visibilityObserver.current?.disconnect();
      listenerCleanups.forEach((cleanup) => cleanup());
    };
    dotsEl.replaceChildren();
    if (!cards.length) {
      previousButton.hidden = true;
      nextButton.hidden = true;
      dotsEl.hidden = true;
      return;
    }
    previousButton.hidden = false;
    nextButton.hidden = false;

    let activeIndex = 0;
    let paused = false;
    let transitioning = false;
    let isVisible = false;
    let hasEntered = false;
    cards.forEach((card, index) => {
      card.hidden = index !== activeIndex;
    });
    if (cards.length < 2) {
      previousButton.hidden = true;
      nextButton.hidden = true;
      dotsEl.hidden = true;
      return;
    }

    dotsEl.hidden = false;
    const dots = cards.map((card, index) => {
      const dot = document.createElement("button");
      const title = card.querySelector(".lbl").textContent.trim();
      dot.type = "button";
      dot.setAttribute("aria-label", `Show ${title}`);
      dot.setAttribute("aria-pressed", String(index === activeIndex));
      listen(dot, "click", () => {
        showCard(index, index > activeIndex ? 1 : -1);
      });
      dotsEl.appendChild(dot);
      return dot;
    });

    function syncDots() {
      dots.forEach((dot, index) => {
        const isActive = index === activeIndex;
        dot.classList.toggle("on", isActive);
        dot.setAttribute("aria-pressed", String(isActive));
      });
    }

    syncDots();
    const rotator = cardsEl.closest(".services-carousel");
    function scheduleNext() {
      window.clearTimeout(timer);
      const overlayOpen = dpageEl.classList.contains("open")
        || gpageEl.classList.contains("open")
        || drivepageEl.classList.contains("open")
        || albumEl.classList.contains("open")
        || location.hash === "#decorations"
        || location.hash === "#gallery"
        || location.hash === "#drive"
        || location.hash === "#albums";
      if (reducedMotion || paused || transitioning || !isVisible || document.hidden || overlayOpen) return;
      timer = window.setTimeout(() => advance(1), 3240);
    }

    function showCard(nextIndex, direction) {
      if (transitioning || nextIndex === activeIndex) return;
      window.clearTimeout(timer);
      const current = cards[activeIndex];
      const next = cards[nextIndex];
      const enteringClass = direction > 0 ? "services-card-entering" : "services-card-entering-reverse";
      const leavingClass = direction > 0 ? "services-card-leaving" : "services-card-leaving-reverse";
      next.classList.remove(
        "services-card-entering",
        "services-card-entering-reverse",
        "services-card-leaving",
        "services-card-leaving-reverse",
      );
      next.hidden = false;
      void next.offsetWidth;
      transitioning = true;
      current.classList.add(leavingClass);
      next.classList.add(enteringClass);
      activeIndex = nextIndex;
      syncDots();

      transitionTimer = window.setTimeout(() => {
        transitionTimer = 0;
        current.hidden = true;
        current.classList.remove("services-card-leaving", "services-card-leaving-reverse");
        next.classList.remove("services-card-entering", "services-card-entering-reverse");
        transitioning = false;
        scheduleNext();
      }, 760);
    }

    function advance(direction) {
      showCard((activeIndex + direction + cards.length) % cards.length, direction);
    }

    listen(previousButton, "click", () => advance(-1));
    listen(nextButton, "click", () => advance(1));

    function pause() {
      paused = true;
      window.clearTimeout(timer);
    }

    function resume() {
      paused = false;
      scheduleNext();
    }

    listen(rotator, "mouseenter", pause);
    listen(rotator, "mouseleave", resume);
    listen(rotator, "focusin", pause);
    listen(rotator, "focusout", (event) => {
      if (!rotator.contains(event.relatedTarget)) resume();
    });
    listen(document, "visibilitychange", scheduleNext);
    listen(window, "hashchange", () => {
      window.clearTimeout(timer);
      window.requestAnimationFrame(scheduleNext);
    });
    visibilityObserver.current = new IntersectionObserver((entries) => {
      isVisible = entries.some((entry) => entry.isIntersecting);
      if (!isVisible) {
        window.clearTimeout(timer);
        return;
      }
      if (!hasEntered) {
        hasEntered = true;
        if (reducedMotion) {
          scheduleNext();
          return;
        }
        transitioning = true;
        const firstCard = cards[activeIndex];
        firstCard.classList.add("services-card-entering");
        transitionTimer = window.setTimeout(() => {
          transitionTimer = 0;
          firstCard.classList.remove("services-card-entering");
          transitioning = false;
          scheduleNext();
        }, 760);
        return;
      }
      scheduleNext();
    }, { threshold: 0.1 });
    visibilityObserver.current.observe(rotator);
    scheduleNext();
  }

  const helixStage = galEl.closest(".gallery-helix-stage");
  galleryHelixStage = helixStage;

  function renderCategoryCards() {
    cardsEl.replaceChildren();
    allCardsEl.replaceChildren();
    categories.forEach((cat) => {
      cardsEl.appendChild(makeCategoryCard(cat));
      allCardsEl.appendChild(makeCategoryCard(cat));
    });
    moreDecorationsEl.hidden = categories.length <= 5;
    setupServicesCarousel();
  }

  function renderGalleryPreview() {
    const previewEntries = galleryEntries.length
      ? galleryEntries
      : categories.map((cat) => ({
          category: cat.title,
          categoryId: cat.id,
          title: cat.title,
          description: "",
          colors: cat.colors,
          mediaRef: {
            url: cat.coverMediaUrl,
            id: cat.coverMediaId,
            mediaType: cat.coverMediaType,
            aspectRatio: cat.coverAspectRatio,
            objectFit: cat.coverObjectFit,
          },
        }));
    galEl.replaceChildren();
    fillGallery(galEl, previewEntries);
    galEl.querySelectorAll(".gallery-preview-tile").forEach((tile, index, tiles) => {
      const midpoint = (tiles.length - 1) / 2;
      tile.style.setProperty("--helix-angle", `${(index / tiles.length) * 360}deg`);
      tile.style.setProperty("--helix-y", `${(midpoint - index) * 20}px`);
      tile.style.setProperty("--helix-index", index);
      tile.style.setProperty("--helix-count", tiles.length);
    });
  }

  function buildHelixItems() {
    const galleryTiles = Array.from(gal2El.querySelectorAll('[data-gallery-item="true"]'));
    return galleryTiles.length
      ? galleryTiles.map((tile) => ({
          title: tile.dataset.title,
          category: tile.dataset.category,
          colors: [tile.dataset.colorStart, tile.dataset.colorEnd],
          tile,
        }))
      : categories.slice(0, 10).map((cat) => ({
          title: cat.title,
          category: cat.title,
          colors: cat.colors,
          tile: null,
        }));
  }

  function observeCategoryCards() {
    if (!cardObserver) {
      cardObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("show");
              cardObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.1 }
      );
    }
    cardObserver.disconnect();
    document.querySelectorAll(".card").forEach((card) => cardObserver.observe(card));
  }

  function refreshGallery() {
    const albumWasOpen = albumEl.classList.contains("open");
    const activeAlbumId = activeAlbumCategory?.id;
    categories = getCategories();
    galleryEntries = buildGalleryEntries();
    newestGalleryEntries = [...galleryEntries].sort((a, b) => {
      const dateA = Date.parse(a.createdAt) || 0;
      const dateB = Date.parse(b.createdAt) || 0;
      return dateB - dateA;
    });
    galleryMoreEl.hidden = !String(getSettings().driveFolderUrl || "").trim();
    renderCategoryCards();
    renderGalleryPreview();
    const availableCategoryIds = new Set(galleryEntries.map((entry) => entry.categoryId));
    if (!availableCategoryIds.has(activeGalleryCategory)) activeGalleryCategory = "";
    renderGalleryFilters(activeGalleryCategory);
    renderEventGallery(activeGalleryCategory);
    currentHelixItems = buildHelixItems();
    galleryHelixController?.updateItems(currentHelixItems);

    if (albumWasOpen && activeAlbumId) {
      const updatedCategory = categories.find((category) => category.id === activeAlbumId);
      if (updatedCategory) openAlbum(updatedCategory);
      else closeAlbum();
    }
    observeCategoryCards();
  }

  renderCategoryCards();
  renderGalleryPreview();
  renderGalleryFilters();
  renderEventGallery();
  currentHelixItems = buildHelixItems();

  if (helixStage) {
    import("./helix3d.js")
      .then(({ mountGalleryHelix }) => {
        const mounted = mountGalleryHelix(helixStage, currentHelixItems, (item, index) => {
          isHelixLightboxOpen = true;
          helixStage.appendChild(lb);
          lb.classList.add("gallery-helix-lightbox");
          if (item.tile) {
            openLightbox(gal2El, index);
          } else {
            const tile = document.createElement("div");
            tile.dataset.title = item.title;
            tile.dataset.category = item.category || "";
            tile.style.background = `linear-gradient(135deg, ${item.colors[0]}, ${item.colors[1]})`;
            openLightbox([tile], 0);
          }
        });
        if (!mounted) {
          helixStage.classList.add("is-fallback");
          galEl.classList.add("is-fallback");
        } else {
          galleryHelixController = mounted;
        }
      })
      .catch(() => {
        helixStage.classList.add("is-fallback");
        galEl.classList.add("is-fallback");
      });
  }

  observeCategoryCards();

  document.getElementById("home").addEventListener("click", goHome);
  document.getElementById("home2").addEventListener("click", goHome);
  document.getElementById("home3").addEventListener("click", goHome);
  document.getElementById("home-decorations").addEventListener("click", goHome);
  document.querySelectorAll(".back").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (drivepageEl.classList.contains("open")) {
        location.hash = "#gallery";
      } else if (albumEl.classList.contains("showing-item-detail")) {
        closeAlbumItemDetail();
      } else if (albumEl.classList.contains("open")) {
        closeAlbum();
      } else if (history.length > 1) {
        history.back();
      } else {
        goHome();
      }
    });
  });

  window.addEventListener("hashchange", route);
  window.addEventListener("popstate", () => {
    if (albumEl.classList.contains("showing-item-detail")) {
      closeAlbumItemDetail(true, false);
    }
    route();
  });
  route();

  // Lightbox controls
  document.getElementById("lbx").addEventListener("click", closeLightbox);
  document.getElementById("lbp").addEventListener("click", () => stepLightbox(-1));
  document.getElementById("lbnx").addEventListener("click", () => stepLightbox(1));
  if (lbEnquire) {
    lbEnquire.addEventListener("click", () => {
      const item = lbItems[lbIndex];
      if (!item) return;
      const title = item.dataset.title || item.title || "this design";
      const category = item.dataset.category || "";
      openWhatsApp(
        getSettings().whatsapp,
        `Hello! I'm interested in ${title}${category ? ` from ${category}` : ""}. Please share more details.`
      );
    });
  }
  lb.addEventListener("click", (e) => {
    if (e.target === lb) closeLightbox();
  });
  document.addEventListener("click", (e) => {
    if (
      isHelixLightboxOpen
      && e.target instanceof window.Element
      && !lb.contains(e.target)
      && !e.target.closest(".gallery-helix-canvas")
    ) {
      closeLightbox();
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    if (lb.classList.contains("open")) {
      if (e.key === "Escape") {
        closeLightbox();
      } else if (isHelixLightboxOpen && ["ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(e.key)) {
        closeLightbox();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepLightbox(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepLightbox(-1);
      } else if (e.key === "Tab") {
        const focusable = Array.from(
          lb.querySelectorAll("button:not([disabled]), video[controls]")
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
      return;
    }
    if (e.key === "Escape") {
      if (albumEl.classList.contains("showing-item-detail")) {
        closeAlbumItemDetail();
      } else if (albumEl.classList.contains("open")) {
        closeAlbum();
      } else if (gpageEl.classList.contains("open")) {
        goHome();
      } else if (dpageEl.classList.contains("open")) {
        goHome();
      } else if (drivepageEl.classList.contains("open")) {
        goHome();
      }
    }
  });

  document.addEventListener("drive-gallery-open", (event) => {
    const { full, embed, type, name, trigger } = event.detail || {};
    if (
      typeof full !== "string"
      || !full.startsWith("https://drive.google.com/")
      || (type === "video" && (typeof embed !== "string" || !embed.startsWith("https://drive.google.com/")))
    ) return;
    const item = document.createElement("button");
    item.dataset.mediaUrl = full;
    item.dataset.mediaType = type === "video" ? "drive-video" : "image";
    item.dataset.embedUrl = type === "video" ? embed : "";
    item.dataset.title = typeof name === "string" ? name : "Drive photo";
    item.dataset.category = "More Photos";
    openLightbox([item], 0, trigger);
  });

  let touchStartX = 0;
  let touchStartY = 0;
  lb.addEventListener(
    "touchstart",
    (e) => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );
  lb.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (isHelixLightboxOpen && Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx)) {
      closeLightbox();
      return;
    }
    if (Math.abs(dx) > 50) {
      stepLightbox(dx < 0 ? 1 : -1);
    }
  });
  lb.addEventListener("wheel", (e) => {
    if (isHelixLightboxOpen && Math.abs(e.deltaY) > 10) closeLightbox();
  }, { passive: true });

  return refreshGallery;
}
