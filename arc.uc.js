// ==UserScript==
// @name                 Arc 2.0
// @description          All-in-one JavaScript enhancements for Arc 2.0 theme
// @author               Arc-2.0
// @version              3.4
// ==/UserScript==

/* ==========================================================================
   MODULE 1: Tab Group Scrolling (arc-group-scroll)
   --------------------------------------------------------------------------
   Enables smooth mouse-wheel scrolling within expanded tab groups in Zen's
   sidebar tab bar. Allows navigating through tabs inside a group without
   scrolling the entire sidebar until the top or bottom of the group is reached.
   ========================================================================== */
(function () {
  "use strict";

  const LINE_HEIGHT = 20;

  function onWheel(event) {
    const group = event.target?.closest?.(
      "tab-group:not([split-view-group]):not([collapsed])",
    );
    if (!group || group.scrollHeight <= group.clientHeight) {
      return;
    }

    let delta = event.deltaY;
    if (event.deltaMode === event.DOM_DELTA_LINE) {
      delta *= LINE_HEIGHT;
    } else if (event.deltaMode === event.DOM_DELTA_PAGE) {
      delta *= group.clientHeight;
    }

    const max = group.scrollHeight - group.clientHeight;
    const next = Math.max(0, Math.min(max, group.scrollTop + delta));

    // At the group's top or bottom, let the event through so the sidebar scrolls.
    if (next === group.scrollTop) {
      return;
    }

    group.scrollTop = next;
    event.preventDefault();
    event.stopPropagation();
  }

  document.addEventListener("wheel", onWheel, {
    capture: true,
    passive: false,
  });
})();

/* ==========================================================================
   MODULE 2: Sidebar Media Cover Art (arc-media-cover)
   --------------------------------------------------------------------------
   Extracts active playback cover art (MediaSession metadata artwork, YouTube
   video thumbnails, or high-res page icons) and sets it as the dynamic
   background for Zen Browser's sidebar media player controls toolbar.
   Updates in real time when tracks/songs change across all platforms.
   ========================================================================== */
(function () {
  "use strict";

  const MEDIA_TOOLBAR_ID = "zen-media-controls-toolbar";
  const MEDIA_BG_PREF = "arc-media-player-background";
  const MEDIA_GLOW_PREF = "arc-mediaplayer-glow";

  function readMediaBgMode() {
    try {
      const type = Services.prefs.getPrefType(MEDIA_BG_PREF);
      if (type === Services.prefs.PREF_INT) {
        return Services.prefs.getIntPref(MEDIA_BG_PREF, 1);
      }
      if (type === Services.prefs.PREF_STRING) {
        const val = Number.parseInt(
          Services.prefs.getStringPref(MEDIA_BG_PREF, "1"),
          10,
        );
        if (Number.isInteger(val)) return val;
      }
    } catch (e) {}
    return 1;
  }

  function readMediaGlow() {
    try {
      const type = Services.prefs.getPrefType(MEDIA_GLOW_PREF);
      let val = Number.NaN;
      if (type === Services.prefs.PREF_STRING) {
        const raw = Services.prefs.getStringPref(MEDIA_GLOW_PREF, "").trim();
        if (raw !== "") val = Number(raw);
      } else if (type === Services.prefs.PREF_INT) {
        val = Services.prefs.getIntPref(MEDIA_GLOW_PREF, 1);
      }
      if (Number.isFinite(val)) {
        return Math.min(2, Math.max(0, val));
      }
    } catch (e) {}
    return 1;
  }

  function syncMediaGlow() {
    const toolbar = document.getElementById(MEDIA_TOOLBAR_ID);
    if (!toolbar) return;
    const glow = readMediaBgMode() === 1 ? readMediaGlow() : 0;
    if (glow > 0) {
      toolbar.style.setProperty("--arc-mediaplayer-glow-strength", String(glow));
      if (toolbar.getAttribute("arc-media-glow") !== "true") {
        toolbar.setAttribute("arc-media-glow", "true");
      }
    } else {
      toolbar.removeAttribute("arc-media-glow");
      toolbar.style.removeProperty("--arc-mediaplayer-glow-strength");
    }
  }

  /**
   * Extract cover art from MediaSession metadata, YouTube video ID, or tab icon.
   */
  function extractCoverUrl(mediaController, browser) {
    // 1. Try MediaSession metadata artwork
    try {
      const meta = mediaController?.getMetadata?.();
      const artwork = meta?.artwork;
      if (artwork && artwork.length > 0) {
        let bestSrc = null;
        let maxSize = -1;
        for (let i = 0; i < artwork.length; i++) {
          const item = artwork[i];
          if (!item?.src) continue;
          const size = parseInt(item.sizes) || 0;
          if (size > maxSize || !bestSrc) {
            maxSize = size;
            bestSrc = item.src;
          }
        }
        if (bestSrc) return bestSrc;
      }
    } catch (e) {}

    // 2. YouTube / YouTube Music video thumbnail
    try {
      const url = browser?.currentURI?.spec || "";
      const ytMatch = url.match(
        /(?:youtube\.com\/(?:watch\?.*v=|shorts\/)|youtu\.be\/|music\.youtube\.com\/(?:watch\?.*v=))([a-zA-Z0-9_-]{11})/,
      );
      if (ytMatch && ytMatch[1]) {
        return "https://i.ytimg.com/vi/" + ytMatch[1] + "/hqdefault.jpg";
      }
    } catch (e) {}

    // 3. Tab favicon / page icon fallback
    try {
      const tab =
        browser && window.gBrowser
          ? window.gBrowser.getTabForBrowser(browser)
          : null;
      const icon =
        browser?.mIconURL || (tab ? window.gBrowser.getIcon(tab) : null);
      if (icon && !icon.includes("default-favicon")) {
        return icon;
      }
    } catch (e) {}

    return null;
  }

  /**
   * Apply or clear the cover art CSS variable on a media card element.
   * Skips DOM mutations if the cover URL has not changed.
   */
  function applyCoverToCard(card, coverUrl) {
    if (!card) return;
    const normalized = coverUrl || "";
    if (card._arcLastCoverUrl === normalized) return;
    card._arcLastCoverUrl = normalized;

    const toolbar = document.getElementById(MEDIA_TOOLBAR_ID);
    if (normalized) {
      const cssVal = 'url("' + normalized + '")';
      card.style.setProperty("--arc-media-cover-url", cssVal);
      if (!card.hasAttribute("has-cover")) {
        card.setAttribute("has-cover", "true");
      }
      if (toolbar && toolbar._arcLastCoverUrl !== normalized) {
        toolbar._arcLastCoverUrl = normalized;
        toolbar.style.setProperty("--arc-media-cover-url", cssVal);
      }
    } else {
      card.style.removeProperty("--arc-media-cover-url");
      card.removeAttribute("has-cover");
    }
  }

  /**
   * Update cover art for a specific card using its direct controller/browser.
   */
  function updateCardCover(cardInstance) {
    if (!cardInstance) return;
    const element = cardInstance.element;
    if (!element) return;

    const cover = extractCoverUrl(
      cardInstance.controller,
      cardInstance.browser,
    );
    applyCoverToCard(element, cover);
  }

  /**
   * Synchronize all active cards with their playing media sessions.
   */
  function syncAllCards() {
    const toolbar = document.getElementById(MEDIA_TOOLBAR_ID);
    if (!toolbar) return;

    const cards = toolbar.querySelectorAll(".zen-media-card:not([hidden])");
    if (!cards.length) return;

    let tabsWithMedia = null;

    cards.forEach((cardEl, index) => {
      // 1. Check if card element has direct valid references attached
      let browser = cardEl._arcBrowser;
      let controller = cardEl._arcController;
      if (browser && !browser.isConnected) {
        browser = null;
        controller = null;
        cardEl._arcBrowser = null;
        cardEl._arcController = null;
      }

      // 2. Lazily query active media tabs only when a card lacks a direct reference
      if (!browser) {
        if (!tabsWithMedia) {
          const allTabs =
            window.gZenWorkspaces?.allStoredTabs ||
            window.gBrowser?.tabs ||
            [];
          tabsWithMedia = Array.from(allTabs).filter(
            (tab) =>
              tab.hasAttribute("soundplaying") ||
              tab.linkedBrowser?.browsingContext?.mediaController?.isActive,
          );
        }

        if (tabsWithMedia.length > 0) {
          const cardTitle =
            cardEl.querySelector(".zen-media-title")?.textContent?.trim() || "";

          let matchedTab = tabsWithMedia.find((tab) => {
            const c = tab.linkedBrowser?.browsingContext?.mediaController;
            const meta = c?.getMetadata?.();
            return (
              (meta?.title && meta.title.trim() === cardTitle) ||
              (tab.label && tab.label.trim() === cardTitle)
            );
          });

          if (!matchedTab && tabsWithMedia[index]) {
            matchedTab = tabsWithMedia[index];
          } else if (!matchedTab && tabsWithMedia.length === 1) {
            matchedTab = tabsWithMedia[0];
          }

          if (matchedTab) {
            browser = matchedTab.linkedBrowser;
            controller = browser?.browsingContext?.mediaController;
            cardEl._arcBrowser = browser;
            cardEl._arcController = controller;
          }
        }
      }

      if (browser || controller) {
        const cover = extractCoverUrl(controller, browser);
        applyCoverToCard(cardEl, cover);
      }
    });
  }

  /**
   * Hook ZenMediaCard.prototype so every metadata change event immediately updates cover art.
   */
  function tryHookCardPrototype() {
    const card = window.gZenMediaController?.frontCard;
    if (!card) return false;
    const proto = Object.getPrototypeOf(card);
    if (!proto || proto._arcCoverHooked) return true;

    const origUpdateMetadata = proto.updateMetadata;
    if (typeof origUpdateMetadata === "function") {
      proto.updateMetadata = function () {
        const res = origUpdateMetadata.apply(this, arguments);
        try {
          updateCardCover(this);
        } catch (e) {}
        return res;
      };
    }

    proto._arcCoverHooked = true;
    return true;
  }

  /**
   * Intercept Zen's controller to hook into every media session.
   */
  function hookZenMediaController() {
    if (!window.gZenMediaController) return false;

    // Try hooking prototype immediately if a card already exists
    tryHookCardPrototype();

    const origActivate = window.gZenMediaController.activateMediaControls;
    if (origActivate && !origActivate._arcHooked) {
      window.gZenMediaController.activateMediaControls = function (
        mediaController,
        browser,
      ) {
        const toolbar = document.getElementById(MEDIA_TOOLBAR_ID);
        const prevCount = toolbar?.children?.length || 0;

        origActivate.apply(this, arguments);

        // Track the newly created card element and associate browser/controller
        if (toolbar && toolbar.children.length > prevCount) {
          const newCardEl = toolbar.lastElementChild;
          if (newCardEl && newCardEl.classList.contains("zen-media-card")) {
            newCardEl._arcBrowser = browser;
            newCardEl._arcController = mediaController;
          }
        }

        // Try hooking card prototype as soon as first card is created
        tryHookCardPrototype();

        // Attach direct listeners on the mediaController once per controller instance
        if (
          mediaController &&
          !mediaController._arcEventsHooked &&
          typeof mediaController.addEventListener === "function"
        ) {
          mediaController._arcEventsHooked = true;
          const onMediaEvent = () => {
            tryHookCardPrototype();
            syncAllCards();
          };
          mediaController.addEventListener("metadatachange", onMediaEvent);
          mediaController.addEventListener("playbackstatechange", onMediaEvent);
        }

        setTimeout(syncAllCards, 50);
      };
      window.gZenMediaController.activateMediaControls._arcHooked = true;
    }

    return true;
  }

  function init() {
    // Hook Zen's controller if available or retry shortly
    if (!hookZenMediaController()) {
      const hookTimer = setInterval(() => {
        if (hookZenMediaController()) clearInterval(hookTimer);
      }, 300);
      setTimeout(() => clearInterval(hookTimer), 10000);
    }

    // Observe toolbar DOM mutations (cards added/removed/shown, AND title/artist text changes)
    let observer = null;
    const toolbar = document.getElementById(MEDIA_TOOLBAR_ID);
    if (toolbar) {
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          if (
            mutation.type === "childList" ||
            mutation.type === "characterData" ||
            (mutation.type === "attributes" &&
              (mutation.attributeName === "class" ||
                mutation.attributeName === "hidden" ||
                mutation.attributeName === "playing"))
          ) {
            tryHookCardPrototype();
            syncAllCards();
            break;
          }
        }
      });

      observer.observe(toolbar, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "hidden", "playing"],
      });
    }

    // Listen to tab audio events
    const onTabAttrModified = (event) => {
      if (event.detail?.changed?.includes("soundplaying")) {
        tryHookCardPrototype();
        setTimeout(syncAllCards, 150);
      }
    };
    const onTabSelect = () => {
      tryHookCardPrototype();
      setTimeout(syncAllCards, 200);
    };

    const glowPrefObserver = {
      observe(_subject, topic) {
        if (topic === "nsPref:changed") {
          syncMediaGlow();
        }
      },
    };
    try {
      Services.prefs.addObserver(MEDIA_BG_PREF, glowPrefObserver);
      Services.prefs.addObserver(MEDIA_GLOW_PREF, glowPrefObserver);
    } catch (e) {}

    window.addEventListener("TabAttrModified", onTabAttrModified);
    window.addEventListener("TabSelect", onTabSelect);

    window.addEventListener(
      "unload",
      () => {
        observer?.disconnect();
        try {
          Services.prefs.removeObserver(MEDIA_BG_PREF, glowPrefObserver);
          Services.prefs.removeObserver(MEDIA_GLOW_PREF, glowPrefObserver);
        } catch (e) {}
        window.removeEventListener("TabAttrModified", onTabAttrModified);
        window.removeEventListener("TabSelect", onTabSelect);
      },
      { once: true },
    );

    // Initial check
    syncMediaGlow();
    syncAllCards();
  }

  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 3: Invert Colors (Alt+=), Compact PDF Mode (Alt+P) & Customizations
   --------------------------------------------------------------------------
   - Attaches the `Alt`+`=` hotkey to toggle color inversion on
     PDF documents ONLY. Pressing it inverts colors, and pressing it again
     restores the original colors.
   - Attaches the `Alt`+`P` hotkey to toggle Compact PDF Mode per-tab on
     PDF documents ONLY, hiding the PDF Toolbar unless the Page Preview
     Sidebar, Secondary Menu, or top-edge hover is active.
   - For PDF documents, inverts PDF pages with color-preserving hue rotation
     and optimized highlight colors via InvertPDFActor & USER_SHEET.
   - Non-PDF web pages are unaffected (handled by addons like Dark Reader).
   - Live-syncs --arc-border-radius and --arc-font from about:config to all tabs.
   ========================================================================== */
(function () {
  "use strict";

  try {
    Services.prefs.deleteBranch("arc.debug.invert.");
  } catch (e) {}

  // 1. Ensure InvertPDFActor background module is imported and up to date
  const TARGET_ACTOR_VERSION = 7;
  try {
    let mod = null;
    try {
      mod = ChromeUtils.importESModule(
        "chrome://sine/content/Arc-2.0/invertPDF.sys.mjs",
      );
    } catch (e) {
      mod = ChromeUtils.importESModule(
        "chrome://userscripts/content/services/invertPDF.sys.mjs",
      );
    }
    if (mod?.InvertPDFActorChild?.ACTOR_VERSION !== TARGET_ACTOR_VERSION) {
      try {
        Services.appinfo.invalidateCachesOnRestart();
      } catch (e) {}
    }
  } catch (err) {
    console.warn("[Arc-2.0] Failed to import invertPDF.sys.mjs:", err);
  }

  const INVERT_FILTER = "invert(98%) hue-rotate(176.4deg)";
  const SESSION_INVERT_KEY = "arcPdfInverted";
  const SESSION_COMPACT_KEY = "arcPdfCompact";
  const INVERT_TOAST_ID = "arc-pdf-invert-toast";
  const COMPACT_TOAST_ID = "arc-pdf-compact-toast";
  let toastDismissTimer = null;

  function getSessionStore() {
    try {
      if (window.SessionStore) return window.SessionStore;
      const mod = ChromeUtils.importESModule(
        "resource:///modules/sessionstore/SessionStore.sys.mjs",
      );
      return mod?.SessionStore || null;
    } catch (e) {
      return null;
    }
  }

  function getPersistedTabInvert(tab) {
    try {
      const ss = getSessionStore();
      return ss?.getCustomTabValue?.(tab, SESSION_INVERT_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function setPersistedTabInvert(tab, inverted) {
    try {
      const ss = getSessionStore();
      if (!ss) return;
      if (inverted) {
        ss.setCustomTabValue?.(tab, SESSION_INVERT_KEY, "1");
      } else {
        ss.deleteCustomTabValue?.(tab, SESSION_INVERT_KEY);
      }
    } catch (e) {}
  }

  function getPersistedTabCompact(tab) {
    try {
      const ss = getSessionStore();
      return ss?.getCustomTabValue?.(tab, SESSION_COMPACT_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function setPersistedTabCompact(tab, compact) {
    try {
      const ss = getSessionStore();
      if (!ss) return;
      if (compact) {
        ss.setCustomTabValue?.(tab, SESSION_COMPACT_KEY, "1");
      } else {
        ss.deleteCustomTabValue?.(tab, SESSION_COMPACT_KEY);
      }
    } catch (e) {}
  }

  function isPdfBrowser(browser) {
    if (!browser) return false;
    const principalOrigin =
      browser.browsingContext?.currentWindowGlobal?.documentPrincipal
        ?.originNoSuffix ||
      browser.contentPrincipal?.originNoSuffix ||
      "";
    const contentType = (browser.documentContentType || "").toLowerCase();
    const url = (browser.currentURI?.spec || "").toLowerCase();
    return (
      principalOrigin === "resource://pdf.js" ||
      principalOrigin === "chrome://pdfjs" ||
      contentType === "application/pdf" ||
      url.endsWith(".pdf") ||
      url.includes(".pdf?") ||
      url.includes(".pdf#") ||
      url.startsWith("resource://pdf.js/") ||
      url.startsWith("chrome://pdfjs/")
    );
  }

  function showPdfToast(toastId, message) {
    try {
      const container = document.getElementById("zen-toast-container");
      if (!container) return;

      if (toastDismissTimer) {
        clearTimeout(toastDismissTimer);
        toastDismissTimer = null;
      }

      const existing = container.querySelectorAll(
        `[data-zen-toast-id="${INVERT_TOAST_ID}"], [data-zen-toast-id="${COMPACT_TOAST_ID}"]`,
      );
      existing.forEach((el) => el.remove());

      const wrapper = document.createXULElement("hbox");
      const main = document.createXULElement("vbox");
      const label = document.createXULElement("label");
      label.textContent = message;

      wrapper.classList.add("zen-toast");
      wrapper.setAttribute("data-zen-toast-id", toastId);
      main.appendChild(label);
      wrapper.appendChild(main);

      container.removeAttribute("hidden");
      container.append(wrapper);

      const motion = window.gZenUIManager?.motion;
      if (motion?.animate) {
        try {
          motion.animate(
            wrapper,
            { scale: [0, 1] },
            { duration: 0.25, type: "spring", bounce: 0.2 },
          );
        } catch (e) {}
      }

      toastDismissTimer = setTimeout(() => {
        toastDismissTimer = null;
        const cleanup = () => {
          try {
            wrapper.remove();
            if (container.children.length === 0) {
              container.setAttribute("hidden", "true");
            }
          } catch (e) {}
        };
        if (motion?.animate) {
          try {
            motion
              .animate(wrapper, { opacity: 0, scale: 0.9 }, { duration: 0.2 })
              .then(cleanup, cleanup);
            return;
          } catch (e) {}
        }
        cleanup();
      }, 2400);
    } catch (e) {}
  }

  function showInvertToast(enabled) {
    showPdfToast(
      INVERT_TOAST_ID,
      enabled ? "PDF Invert Colors Enabled" : "PDF Invert Colors Disabled",
    );
  }

  function showCompactToast(enabled) {
    showPdfToast(
      COMPACT_TOAST_ID,
      enabled ? "Compact PDF Mode Enabled" : "Compact PDF Mode Disabled",
    );
  }

  function getActivePdfTarget(explicitBrowser = null) {
    const activeEl = document.activeElement;
    const glanceTab = window.gZenGlanceManager?.getCurrentTab?.();
    let tab = glanceTab || window.gBrowser?.selectedTab;
    let browser = tab?.linkedBrowser || window.gBrowser?.selectedBrowser;
    if (explicitBrowser) {
      browser = explicitBrowser;
      tab = window.gBrowser?.getTabForBrowser?.(explicitBrowser) || tab;
    } else if (activeEl?.localName === "browser") {
      browser = activeEl;
      tab = window.gBrowser?.getTabForBrowser?.(activeEl) || tab;
    }
    if (!browser || !tab) return null;
    return { browser, tab };
  }

  // 2. Toggle Invert & Compact PDF Mode functions (PDFs ONLY)
  // Both the capture keydown listener and the native <key> may fire for one
  // press; debounce so a single press toggles exactly once.
  let lastInvertToggleAt = 0;
  async function toggleCurrentTabInvert() {
    const nowTs = Date.now();
    if (nowTs - lastInvertToggleAt < 250) return;
    lastInvertToggleAt = nowTs;

    const target = getActivePdfTarget();
    if (!target) return;
    const { browser, tab } = target;

    // Guard: Only activate on PDFs (via pdf.js principal, contentType, or PDF URL)
    if (!isPdfBrowser(browser)) return;

    let contentHandled = false;

    // A. Try toggling via InvertPDFActor (preserves PDF toolbar styling)
    try {
      const actor =
        browser.browsingContext?.currentWindowGlobal?.getActor(
          "InvertPDFActor",
        );
      if (actor) {
        const reply = await actor.sendQuery("ToggleInvert");
        if (
          reply &&
          reply.handled &&
          (!reply.inverted ||
            (reply.computedFilter && reply.computedFilter !== "none"))
        ) {
          contentHandled = true;
          tab._arcInverted = Boolean(reply.inverted);
          tab._arcInvertMode = "actor";
          browser.style.removeProperty("filter");
          browser.removeAttribute("arc-inverted");
        }
      }
    } catch (e) {}

    // B. Fallback: Apply filter directly to the browser element with !important.
    //    Safe because the PDF guard above ensures this only runs on PDF pages.
    if (!contentHandled) {
      tab._arcInverted = !tab._arcInverted;
      if (tab._arcInverted) {
        tab._arcInvertMode = "browser";
        browser.style.setProperty("filter", INVERT_FILTER, "important");
        browser.setAttribute("arc-inverted", "true");
      } else {
        tab._arcInvertMode = "actor";
        browser.style.removeProperty("filter");
        browser.removeAttribute("arc-inverted");
      }
    }

    setPersistedTabInvert(tab, Boolean(tab._arcInverted));
    showInvertToast(Boolean(tab._arcInverted));
  }

  let lastCompactToggleAt = 0;
  async function toggleCurrentTabCompact(explicitBrowser = null) {
    const nowTs = Date.now();
    if (nowTs - lastCompactToggleAt < 250) return;
    lastCompactToggleAt = nowTs;

    const target = getActivePdfTarget(explicitBrowser);
    if (!target) return;
    const { browser, tab } = target;

    if (!isPdfBrowser(browser)) return;

    const currentCompact =
      typeof tab._arcPdfCompact === "boolean"
        ? tab._arcPdfCompact
        : getPersistedTabCompact(tab);
    let nextCompact = !currentCompact;

    try {
      const actor =
        browser.browsingContext?.currentWindowGlobal?.getActor(
          "InvertPDFActor",
        );
      if (actor) {
        const reply = await actor.sendQuery("ToggleCompact");
        if (reply?.handled) {
          nextCompact = Boolean(reply.compact);
        }
      }
    } catch (e) {}

    tab._arcPdfCompact = Boolean(nextCompact);
    setPersistedTabCompact(tab, Boolean(tab._arcPdfCompact));
    showCompactToast(Boolean(tab._arcPdfCompact));
  }
  window._arcToggleCurrentTabCompact = toggleCurrentTabCompact;

  // 3. Hotkey matching functions: Alt + = (Invert) and Alt + P (Compact PDF Mode)
  function isMatchingHotkey(e) {
    if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return false;
    if (e.getModifierState?.("AltGraph")) return false;

    return (
      e.code === "Equal" ||
      e.code === "NumpadEqual" ||
      e.key === "=" ||
      e.keyCode === 61 ||
      e.keyCode === 187
    );
  }

  function isMatchingCompactHotkey(e) {
    if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return false;
    if (e.getModifierState?.("AltGraph")) return false;

    return (
      e.code === "KeyP" ||
      e.key === "p" ||
      e.key === "P" ||
      e.keyCode === 80
    );
  }

  function onKeyDown(event) {
    if (isMatchingHotkey(event)) {
      event.preventDefault();
      event.stopPropagation();
      toggleCurrentTabInvert();
      return;
    }

    if (isMatchingCompactHotkey(event)) {
      const target = getActivePdfTarget();
      if (target && isPdfBrowser(target.browser)) {
        event.preventDefault();
        event.stopPropagation();
        toggleCurrentTabCompact(target.browser);
      }
    }
  }

  // Attach keydown listener in both system group and normal capture phase
  window.addEventListener("keydown", onKeyDown, {
    capture: true,
    mozSystemGroup: true,
  });
  window.addEventListener("keydown", onKeyDown, { capture: true });

  // Register a dedicated <commandset> + fresh <keyset> on document.body
  // (appending <key> into an already-bound #mainKeyset does not register in
  // Gecko's C++ GlobalKeyListener; attaching a new <keyset> triggers BindToTree).
  function registerInvertKeyset() {
    try {
      const rootHost = document.body || document.documentElement;
      if (!rootHost) return;

      let cmdSet = document.getElementById("arcInvertCommandSet");
      if (!cmdSet) {
        cmdSet = document.createXULElement("commandset");
        cmdSet.id = "arcInvertCommandSet";
        rootHost.prepend(cmdSet);
      }

      let cmd = document.getElementById("cmd_arcInvertColors");
      if (!cmd) {
        cmd = document.createXULElement("command");
        cmd.id = "cmd_arcInvertColors";
        cmd.addEventListener("command", (e) => {
          e.stopPropagation();
          toggleCurrentTabInvert();
        });
        cmdSet.appendChild(cmd);
      }

      let compactCmd = document.getElementById("cmd_arcPdfCompact");
      if (!compactCmd) {
        compactCmd = document.createXULElement("command");
        compactCmd.id = "cmd_arcPdfCompact";
        compactCmd.addEventListener("command", (e) => {
          const target = getActivePdfTarget();
          if (target && isPdfBrowser(target.browser)) {
            e.stopPropagation();
            toggleCurrentTabCompact(target.browser);
          }
        });
        cmdSet.appendChild(compactCmd);
      }

      document.getElementById("key_arcInvertColors")?.remove();
      document.getElementById("key_arcInvertColorsVK")?.remove();
      document.getElementById("key_arcPdfCompact")?.remove();
      document.getElementById("arcInvertKeySet")?.remove();

      const keySet = document.createXULElement("keyset");
      keySet.id = "arcInvertKeySet";

      const keyChar = document.createXULElement("key");
      keyChar.id = "key_arcInvertColors";
      keyChar.setAttribute("modifiers", "alt");
      keyChar.setAttribute("key", "=");
      keyChar.setAttribute("command", "cmd_arcInvertColors");
      keyChar.setAttribute("zen-website-conflict-default", "zen");
      keyChar.setAttribute("reserved", "true");
      keySet.appendChild(keyChar);

      const keyVK = document.createXULElement("key");
      keyVK.id = "key_arcInvertColorsVK";
      keyVK.setAttribute("modifiers", "alt");
      keyVK.setAttribute("keycode", "VK_EQUALS");
      keyVK.setAttribute("command", "cmd_arcInvertColors");
      keyVK.setAttribute("zen-website-conflict-default", "zen");
      keyVK.setAttribute("reserved", "true");
      keySet.appendChild(keyVK);

      const keyCompact = document.createXULElement("key");
      keyCompact.id = "key_arcPdfCompact";
      keyCompact.setAttribute("modifiers", "alt");
      keyCompact.setAttribute("key", "p");
      keyCompact.setAttribute("command", "cmd_arcPdfCompact");
      keyCompact.setAttribute("zen-website-conflict-default", "website");
      keySet.appendChild(keyCompact);

      rootHost.appendChild(keySet);
    } catch (e) {}
  }

  if (document.body) {
    registerInvertKeyset();
  } else {
    window.addEventListener("DOMContentLoaded", registerInvertKeyset, {
      once: true,
    });
  }

  // Preserve per-tab invert state when switching tabs or Zen Spaces
  const applyTabInvertState = async (tab) => {
    const browser = tab?.linkedBrowser;
    if (!browser) return;

    if (typeof tab._arcInverted !== "boolean" && getPersistedTabInvert(tab)) {
      tab._arcInverted = true;
    }

    if (!tab._arcInverted || !isPdfBrowser(browser)) {
      if (browser.hasAttribute("arc-inverted") || browser.style.filter) {
        browser.style.removeProperty("filter");
        browser.removeAttribute("arc-inverted");
      }
      return;
    }

    if (tab._arcInvertMode === "browser") {
      browser.style.setProperty("filter", INVERT_FILTER, "important");
      if (!browser.hasAttribute("arc-inverted")) {
        browser.setAttribute("arc-inverted", "true");
      }
      return;
    }

    // Actor-managed inversion: ensure outer <browser> has no filter so the PDF
    // toolbar stays dark and pages are not double-inverted, then re-sync actor.
    if (browser.hasAttribute("arc-inverted") || browser.style.filter) {
      browser.style.removeProperty("filter");
      browser.removeAttribute("arc-inverted");
    }

    try {
      const actor =
        browser.browsingContext?.currentWindowGlobal?.getActor(
          "InvertPDFActor",
        );
      if (actor) {
        const reply = await actor.sendQuery("SetInvert", { inverted: true });
        if (window.gBrowser?.selectedTab !== tab || !tab._arcInverted) return;
        if (
          reply?.handled &&
          reply.hasViewer &&
          (!reply.computedFilter || reply.computedFilter === "none")
        ) {
          tab._arcInvertMode = "browser";
          browser.style.setProperty("filter", INVERT_FILTER, "important");
          browser.setAttribute("arc-inverted", "true");
          return;
        }
        if (reply?.handled) {
          tab._arcInvertMode = "actor";
        }
      }
    } catch (e) {}
  };

  const applyTabCompactState = async (tab) => {
    const browser = tab?.linkedBrowser;
    if (!browser) return;

    if (typeof tab._arcPdfCompact !== "boolean" && getPersistedTabCompact(tab)) {
      tab._arcPdfCompact = true;
    }

    if (!isPdfBrowser(browser)) return;

    try {
      const actor =
        browser.browsingContext?.currentWindowGlobal?.getActor(
          "InvertPDFActor",
        );
      await actor?.sendQuery("SetCompact", {
        compact: Boolean(tab._arcPdfCompact),
      });
    } catch (e) {}
  };

  const onInvertTabSelect = () => {
    const tab = window.gBrowser?.selectedTab;
    if (tab) {
      applyTabInvertState(tab);
      applyTabCompactState(tab);
    }
  };
  window.addEventListener("TabSelect", onInvertTabSelect);
  try {
    window.gZenWorkspaces?.addChangeListeners?.(onInvertTabSelect);
  } catch (e) {}

  // 4. Observe changes to Arc PDF/Content preferences in about:config and broadcast to tabs
  try {
    const getAllTabsAcrossSpaces = () =>
      window.gZenWorkspaces?.allStoredTabs || window.gBrowser?.tabs || [];

    const SYNCED_CONTENT_PREFS = {
      "arc-border-radius": "12px",
      "arc-findbar-bg": "light-dark(rgba(255,255,255,0.5), rgba(0,0,0,0.5))",
      "arc-findbar-blur": "10px",
      "arc-findbar-saturate": "1",
      "arc-findbar-contrast": "1",
    };

    const FONT_MAP = {
      Nunito: "Nunito",
      "Nunito-Italic": "Nunito-Italic",
      "SF-Symbols": "SF-Symbols",
      "SF-Pro": "SF-Pro",
      SUSE: "Suse",
      "SUSE-Italic": "Suse-Italic",
    };

    const resolveFontName = (val) => FONT_MAP[val] || val || "Nunito";

    const readPrefAsString = (prefName, fallback) => {
      try {
        const type = Services.prefs.getPrefType(prefName);
        if (type === Services.prefs.PREF_STRING) {
          return Services.prefs.getStringPref(prefName, String(fallback));
        }
        if (type === Services.prefs.PREF_INT) {
          return String(
            Services.prefs.getIntPref(prefName, Number(fallback) || 0),
          );
        }
        if (type === Services.prefs.PREF_BOOL) {
          return String(
            Services.prefs.getBoolPref(prefName, Boolean(fallback)),
          );
        }
      } catch (e) {}
      return String(fallback);
    };

    const collectContentPrefs = () => {
      const prefs = {};
      for (const [k, fallback] of Object.entries(SYNCED_CONTENT_PREFS)) {
        prefs[k] = readPrefAsString(k, fallback);
      }
      return prefs;
    };

    let currentVarsSheetURI = null;
    const updateDynamicContentVariablesSheet = (prefsObj) => {
      try {
        const sss = Cc["@mozilla.org/content/style-sheet-service;1"].getService(
          Ci.nsIStyleSheetService,
        );
        const prefs = prefsObj || collectContentPrefs();
        const fontPref = readPrefAsString("arc-font", "Nunito");
        const fontName = resolveFontName(fontPref);

        let css = ":root {\n";
        for (const [k, v] of Object.entries(prefs)) {
          if (v !== undefined && v !== null && v !== "") {
            css += `  --${k}: ${v} !important;\n`;
          }
        }
        css += `  --arc-font: "${fontName}" !important;\n`;
        css += "}\n";
        css += `
@-moz-document url-prefix("resource://pdf.js/"), url-prefix("chrome://pdfjs/") {
  :root[data-inverted] .pdfViewer,
  :root[data-inverted] #thumbnailView .thumbnailImage,
  :root[data-inverted] #thumbnailsView .thumbnailImage,
  :root[data-inverted] .editToolbar,
  :root[data-inverted] .freeTextEditor,
  :root[data-inverted] .inkEditorCanvas {
    filter: ${INVERT_FILTER} !important;
  }
  :root[data-inverted] #viewerContainer #viewer .page,
  html.pdf-invert-colors #viewerContainer #viewer .page {
    filter: none !important;
  }
  :root[data-inverted] .highlight[fill="#FFFF98"] { fill: hsl(64, 70%, 50%) !important; }
  :root[data-inverted] .highlight[fill="#53FFBC"] { fill: hsl(156.6, 100%, 66.3%) !important; }
  :root[data-inverted] .highlight[fill="#80EBFF"] { fill: hsl(189.4, 100%, 75.1%) !important; }
  :root[data-inverted] .highlight[fill="#FFCBE6"] { fill: hsl(300, 70%, 85%) !important; }
  :root[data-inverted] .highlight[fill="#FF4F5F"] { fill: hsl(350, 80%, 85%) !important; }
  :root[data-inverted] .annotationEditorLayer :is(.freeTextEditor, .inkEditor, .stampEditor):is(.selectedEditor::before, > .resizers) {
    filter: ${INVERT_FILTER} !important;
  }
}
`;

        const uri = Services.io.newURI(
          "data:text/css;charset=utf-8," + encodeURIComponent(css),
        );

        if (
          currentVarsSheetURI &&
          sss.sheetRegistered(currentVarsSheetURI, sss.USER_SHEET)
        ) {
          sss.unregisterSheet(currentVarsSheetURI, sss.USER_SHEET);
        }
        sss.loadAndRegisterSheet(uri, sss.USER_SHEET);
        currentVarsSheetURI = uri;
      } catch (e) {}
    };

    const syncContentPrefsToTabs = () => {
      try {
        const prefs = collectContentPrefs();
        updateDynamicContentVariablesSheet(prefs);

        for (const tab of getAllTabsAcrossSpaces()) {
          try {
            const actor =
              tab.linkedBrowser?.browsingContext?.currentWindowGlobal?.getActor(
                "InvertPDFActor",
              );
            actor?.sendAsyncMessage("ArcPrefsChanged", { prefs });
          } catch (err) {}
        }
      } catch (e) {}
    };

    const contentPrefsObserver = {
      observe(subject, topic, data) {
        if (data && Object.hasOwn(SYNCED_CONTENT_PREFS, data)) {
          syncContentPrefsToTabs();
        }
      },
    };
    for (const prefName of Object.keys(SYNCED_CONTENT_PREFS)) {
      Services.prefs.addObserver(prefName, contentPrefsObserver);
    }

    const syncFontToTabs = () => {
      try {
        const fontPref = Services.prefs.getStringPref("arc-font", "Nunito");
        const fontName = resolveFontName(fontPref);

        document.documentElement.style.setProperty(
          "--arc-font",
          `"${fontName}"`,
        );

        updateDynamicContentVariablesSheet();

        for (const tab of getAllTabsAcrossSpaces()) {
          try {
            const actor =
              tab.linkedBrowser?.browsingContext?.currentWindowGlobal?.getActor(
                "InvertPDFActor",
              );
            actor?.sendAsyncMessage("ArcFontChanged", {
              font: fontName,
              pref: fontPref,
            });
          } catch (err) {}
        }
      } catch (e) {}
    };

    const fontObserver = {
      observe(subject, topic, data) {
        if (data === "arc-font") {
          syncFontToTabs();
        }
      },
    };
    Services.prefs.addObserver("arc-font", fontObserver);

    // Initial sync of content variables & fonts
    syncContentPrefsToTabs();
    syncFontToTabs();

    window.addEventListener(
      "unload",
      () => {
        try {
          for (const prefName of Object.keys(SYNCED_CONTENT_PREFS)) {
            Services.prefs.removeObserver(prefName, contentPrefsObserver);
          }
          Services.prefs.removeObserver("arc-font", fontObserver);
          window.removeEventListener("keydown", onKeyDown, {
            capture: true,
            mozSystemGroup: true,
          });
          window.removeEventListener("keydown", onKeyDown, { capture: true });
          window.removeEventListener("TabSelect", onInvertTabSelect);
          window.gZenWorkspaces?.removeChangeListeners?.(onInvertTabSelect);
          if (toastDismissTimer) {
            clearTimeout(toastDismissTimer);
            toastDismissTimer = null;
          }
          delete window._arcToggleCurrentTabCompact;
        } catch (e) {}
      },
      { once: true },
    );
  } catch (e) {}

  console.log(
    "[Arc-2.0] All-in-one arc.uc.js with PDF-Only Invert Hotkey (Alt+=) and Compact PDF Mode (Alt+P) initialized successfully",
  );
})();

/* ==========================================================================
   MODULE 4: Stylesheet Auto-Setup (userChrome.css, userContent.css & Preferences)
   --------------------------------------------------------------------------
   Sine mod manager installs themes into `chrome/sine-mods/Arc-2.0/`, but
   does not create native `<profile>/chrome/userChrome.css` or `userContent.css`.
   Because Gecko's PDF Viewer (`resource://pdf.js/web/viewer.html`) is a resource
   document, it requires a user content stylesheet (userContent.css) to apply theme
   styling (such as betterpdf.css floating glass toolbar, rounded corners, and blurs).
   Auto-creating both `userChrome.css` and `userContent.css` ensures Arc-2.0 remains
   fully functional regardless of future browser updates or mod loader changes.
   Furthermore, Arc-2.0 relies on specific Gecko preferences for squircles
   and window appearance.
   This module ensures:
   1. `layout.css.corner-shape.enabled` is disabled (false) so custom border radius applies.
   2. `widget.windows.pip-decorations.enabled` is enabled (true) for PiP rounded corners.
   3. `browser.tabs.fadeOutUnloadedTabs` is enabled (true).
   4. `toolkit.legacyUserProfileCustomizations.stylesheets` is enabled.
   5. `<profile>/chrome/userChrome.css` automatically exists and imports Arc-2.0.
   6. `<profile>/chrome/userContent.css` automatically exists and imports Arc-2.0.
   7. Arc-2.0's userContent.css is dynamically registered via nsIStyleSheetService
      so styles apply immediately to all content and PDF viewer pages.
   Note: `browser.tabs.allow_transparent_browser` is left opt-in via Mod Settings
   because forcing transparent browser surfaces breaks WebRender HDR video overlays.
   ========================================================================== */
(function () {
  "use strict";

  try {
    // 1. Configure initial Arc-2.0 recommended preferences
    const arcInitPref = "arc.theme.initialized-defaults";
    if (!Services.prefs.getBoolPref(arcInitPref, false)) {
      Services.prefs.setBoolPref("layout.css.corner-shape.enabled", false);
      Services.prefs.setBoolPref("widget.windows.pip-decorations.enabled", true);
      Services.prefs.setBoolPref("browser.tabs.fadeOutUnloadedTabs", true);
      Services.prefs.setBoolPref(arcInitPref, true);
    }

    // Always ensure critical stylesheet customization is enabled
    if (
      !Services.prefs.getBoolPref(
        "toolkit.legacyUserProfileCustomizations.stylesheets",
        false,
      )
    ) {
      Services.prefs.setBoolPref(
        "toolkit.legacyUserProfileCustomizations.stylesheets",
        true,
      );
    }

    // Migrate string-typed filter prefs from legacy PREF_INT to PREF_STRING so decimal edits persist
    for (const prefName of [
      "arc-urlbar-saturate",
      "arc-urlbar-contrast",
      "arc-compact-sidebar-saturate",
      "arc-compact-sidebar-contrast",
      "arc-findbar-saturate",
      "arc-findbar-contrast",
    ]) {
      try {
        if (Services.prefs.getPrefType(prefName) === Services.prefs.PREF_INT) {
          const val = Services.prefs.getIntPref(prefName);
          Services.prefs.clearUserPref(prefName);
          Services.prefs.setStringPref(prefName, String(val));
        }
      } catch (e) {}
    }

    // Migrate mistyped audio-indicator pref name to match CSS
    try {
      const legacyAudioPref = "arc.tab.defaultValue-audio-indicator";
      const fixedAudioPref = "arc.tab.default-audio-indicator";
      if (Services.prefs.prefHasUserValue(legacyAudioPref)) {
        if (!Services.prefs.prefHasUserValue(fixedAudioPref)) {
          Services.prefs.setBoolPref(
            fixedAudioPref,
            Services.prefs.getBoolPref(legacyAudioPref, false),
          );
        }
        Services.prefs.clearUserPref(legacyAudioPref);
      }
    } catch (e) {}

    const chromeDir = Services.dirsvc.get("UChrm", Ci.nsIFile);

    // 2. Helper to ensure chrome/*.css exists and imports Arc-2.0
    function ensureStylesheetImport(fileName, importRelativePath) {
      try {
        const targetFile = chromeDir.clone();
        targetFile.append(fileName);

        const importLine = `@import "${importRelativePath}";\n`;
        let shouldWrite = false;
        let existingContent = "";

        if (!targetFile.exists()) {
          existingContent = importLine;
          shouldWrite = true;
        } else {
          const fstream = Cc[
            "@mozilla.org/network/file-input-stream;1"
          ].createInstance(Ci.nsIFileInputStream);
          const cstream = Cc[
            "@mozilla.org/intl/converter-input-stream;1"
          ].createInstance(Ci.nsIConverterInputStream);
          fstream.init(targetFile, -1, 0, 0);
          cstream.init(fstream, "UTF-8", 1024, 0);
          let str = {};
          while (cstream.readString(1024, str) > 0) {
            existingContent += str.value;
          }
          cstream.close();
          fstream.close();

          if (!existingContent.includes(importRelativePath)) {
            existingContent = importLine + existingContent;
            shouldWrite = true;
          }
        }

        if (shouldWrite) {
          const ostream = Cc[
            "@mozilla.org/network/file-output-stream;1"
          ].createInstance(Ci.nsIFileOutputStream);
          const costream = Cc[
            "@mozilla.org/intl/converter-output-stream;1"
          ].createInstance(Ci.nsIConverterOutputStream);
          ostream.init(targetFile, 0x02 | 0x08 | 0x20, 0o644, 0);
          costream.init(ostream, "UTF-8", 0, 0);
          costream.writeString(existingContent);
          costream.close();
          ostream.close();
        }
      } catch (err) {
        console.warn(`[Arc-2.0] Failed to ensure chrome/${fileName}:`, err);
      }
    }

    // Ensure both userChrome.css and userContent.css exist and import Arc-2.0
    ensureStylesheetImport("userChrome.css", "sine-mods/Arc-2.0/userChrome.css");
    ensureStylesheetImport("userContent.css", "sine-mods/Arc-2.0/userContent.css");

    // 3. Dynamically register Arc-2.0 userContent.css via nsIStyleSheetService
    try {
      const sss = Cc["@mozilla.org/content/style-sheet-service;1"].getService(
        Ci.nsIStyleSheetService,
      );
      const arcContentFile = chromeDir.clone();
      arcContentFile.append("sine-mods");
      arcContentFile.append("Arc-2.0");
      arcContentFile.append("userContent.css");

      if (arcContentFile.exists()) {
        const sheetURI = Services.io.newFileURI(arcContentFile);
        if (!sss.sheetRegistered(sheetURI, sss.USER_SHEET)) {
          sss.loadAndRegisterSheet(sheetURI, sss.USER_SHEET);
        }
      }
    } catch (err) {
      console.warn(
        "[Arc-2.0] Failed to dynamically register userContent.css via sss:",
        err,
      );
    }
  } catch (e) {
    console.warn("[Arc-2.0] Stylesheet auto-setup error:", e);
  }
})();

/* ==========================================================================
   MODULE 5: Tab Lifecycle Management (Auto-Unload & Auto-Clean)
   --------------------------------------------------------------------------
   Real-time, event-driven lifecycle management for tabs across all workspaces:
   1. Auto-Unload: Discards inactive regular tabs from memory after user-defined
      time (e.g. 30s, 15m, 1h, 1d).
      - Pinned and Essential tabs can optionally be included via checkbox.
      - Countdown starts when the user activates/updates the duration pref or
        when the tab becomes inactive (no instant retroactive unloading).
   2. Auto-Clean: Strictly cleans (closes) ONLY tabs that are ALREADY UNLOADED,
      tracking the exact timestamp each tab was unloaded via SessionStore.
      - Pinned and Essential tabs can optionally be included via checkbox.
      - Countdown starts when the user activates/updates the clean duration pref
        or when the tab is unloaded (no instant retroactive closing).
   3. Real-Time Scheduler: Calculates the exact millisecond wakeup time so tabs
      unload and clean at the exact second they expire with zero polling overhead.
   4. Exclusions: Active/selected tabs, the visible Split-View, multi-selected tabs,
      playing media, WebRTC sharing, PiP, and Zen empty placeholder tabs are protected.
   5. Glance & Split-View units: a Glance tab + its parent, and all panes of a
      Split-View, share one inactivity timer. They unload together and are only
      cleaned once every member is unloaded (Glance tabs are detached cleanly).
   6. Setting duration to 0 disables that feature with zero background overhead.
   7. Per-tab halt: tab context menu toggles to exclude a tab (and its Glance/Split unit) from Auto-Unload and/or Auto-Clean; persisted via SessionStore.
   ========================================================================== */
(function () {
  "use strict";

  const PREF_AUTO_UNLOAD = "arc-tab-auto-unload";
  const PREF_AUTO_CLEAN = "arc-tab-auto-clean";
  const PREF_AUTO_UNLOAD_PINNED = "arc-tab-auto-unload-pinned";
  const PREF_AUTO_CLEAN_PINNED = "arc-tab-auto-clean-pinned";
  const SESSION_STORE_KEY = "arcUnloadedAt";
  const HALT_UNLOAD_KEY = "arcHaltUnload";
  const HALT_CLEAN_KEY = "arcHaltClean";
  const MAX_TIMEOUT_MS = 2147483647; // Max 32-bit signed int for setTimeout
  const DURATION_REGEX = /^([0-9]+(?:\.[0-9]+)?)\s*([a-z]+)?$/;

  let gSchedulerTimer = null;
  let gCachedSessionStore = null;

  // Cached preference states (updated reactively via Services.prefs observer)
  let gUnloadMs = 0;
  let gCleanMs = 0;
  let gAllowUnloadPinned = false;
  let gAllowCleanPinned = false;

  // Activation timestamps to prevent instant retroactive unload/clean when user inputs duration
  let gUnloadPrefActivatedAt = Date.now();
  let gCleanPrefActivatedAt = Date.now();

  /**
   * Helper to resolve and cache SessionStore safely.
   */
  function getSessionStore() {
    if (gCachedSessionStore) return gCachedSessionStore;
    if (window.SessionStore) {
      gCachedSessionStore = window.SessionStore;
      return gCachedSessionStore;
    }
    try {
      gCachedSessionStore = ChromeUtils.importESModule(
        "resource:///modules/sessionstore/SessionStore.sys.mjs",
      ).SessionStore;
      return gCachedSessionStore;
    } catch (e) {
      return null;
    }
  }

  /**
   * Parse a duration string with unit suffix into milliseconds.
   * Units: 's' (seconds), 'm' (minutes), 'h' (hours), 'd' (days).
   * Pure numbers default to minutes. Returns 0 if disabled or invalid.
   */
  function parseDurationToMs(prefValue) {
    if (typeof prefValue === "number") {
      return prefValue > 0 ? Math.round(prefValue * 60 * 1000) : 0;
    }
    if (!prefValue || typeof prefValue !== "string") return 0;

    const trimmed = prefValue.trim().toLowerCase();
    if (!trimmed || trimmed === "0" || trimmed === "false") return 0;

    const match = trimmed.match(DURATION_REGEX);
    if (!match) return 0;

    const num = parseFloat(match[1]);
    if (isNaN(num) || num <= 0) return 0;

    const unit = match[2] || "m";
    switch (unit) {
      case "s":
      case "sec":
      case "secs":
      case "second":
      case "seconds":
        return Math.round(num * 1000);

      case "m":
      case "min":
      case "mins":
      case "minute":
      case "minutes":
        return Math.round(num * 60 * 1000);

      case "h":
      case "hr":
      case "hrs":
      case "hour":
      case "hours":
        return Math.round(num * 3600 * 1000);

      case "d":
      case "day":
      case "days":
        return Math.round(num * 86400 * 1000);

      default:
        return Math.round(num * 60 * 1000);
    }
  }

  /**
   * Safely retrieve the duration in ms for a given preference name.
   */
  function getPrefDurationMs(prefName) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      if (type === Services.prefs.PREF_STRING) {
        return parseDurationToMs(Services.prefs.getStringPref(prefName));
      } else if (type === Services.prefs.PREF_INT) {
        return parseDurationToMs(Services.prefs.getIntPref(prefName));
      }
      return 0;
    } catch (e) {
      return 0;
    }
  }

  /**
   * Refresh cached preferences from Services.prefs.
   */
  function refreshCachedPrefs() {
    gUnloadMs = getPrefDurationMs(PREF_AUTO_UNLOAD);
    gCleanMs = getPrefDurationMs(PREF_AUTO_CLEAN);
    gAllowUnloadPinned = Services.prefs.getBoolPref(
      PREF_AUTO_UNLOAD_PINNED,
      false,
    );
    gAllowCleanPinned = Services.prefs.getBoolPref(
      PREF_AUTO_CLEAN_PINNED,
      false,
    );
  }

  /**
   * Check if a tab is currently unloaded / discarded from memory.
   */
  function isTabDiscarded(tab) {
    return (
      tab.hasAttribute("pending") ||
      tab.hasAttribute("discarded") ||
      !tab.linkedBrowser?.isRemoteBrowser
    );
  }

  /**
   * Check if a tab is pinned or a Zen Essential tab.
   */
  function isPinnedOrEssential(tab) {
    return (
      tab.pinned ||
      tab.hasAttribute("pinned") ||
      tab.hasAttribute("zen-essential")
    );
  }

  /**
   * Retrieve all tabs across all Zen Spaces/Workspaces (including Essentials,
   * Pinned tabs, Normal tabs, and tabs inside Folders/Groups in every Space).
   * Note: `window.gBrowser.tabs` only returns tabs in the currently active Space!
   */
  function getAllTabsAcrossSpaces() {
    const zenTabs = window.gZenWorkspaces?.allStoredTabs;
    const base =
      zenTabs && zenTabs.length ? zenTabs : window.gBrowser?.tabs || [];
    // Glance tabs live nested inside their parent tab's `.tab-content`, so make
    // sure they are always included even if the stored-tab list skips them.
    const glanceTabs = document.querySelectorAll(
      ".tabbrowser-tab[zen-glance-tab]",
    );
    if (!glanceTabs.length) return base;
    const set = new Set(base);
    for (const g of glanceTabs) set.add(g);
    return Array.from(set);
  }

  /**
   * Split-View peers of a tab (all panes of its split group), or null.
   */
  function getSplitPeers(tab) {
    if (!tab?.splitView) return null;
    const group = window.gZenViewSplitter?._data?.find((d) =>
      d?.tabs?.includes(tab),
    );
    return group?.tabs?.length > 1 ? group.tabs : null;
  }

  /**
   * Glance peers of a tab (Glance child + its parent tab share `glance-id`), or null.
   */
  function getGlancePeers(tab) {
    const id = tab?.getAttribute?.("glance-id");
    if (!id) return null;
    const peers = Array.from(
      document.querySelectorAll(".tabbrowser-tab[glance-id]"),
    ).filter((t) => t.getAttribute("glance-id") === id);
    return peers.length > 1 ? peers : null;
  }

  /**
   * True if the user is currently viewing this Glance unit (parent or child is the selected tab).
   */
  function isGlanceUnitInUse(tab) {
    const selected = window.gBrowser?.selectedTab;
    if (!selected) return false;
    const peers = getGlancePeers(tab) || [tab];
    return peers.includes(selected);
  }

  function debugLifecycle(tab, msg) {
    try {
      if (!Services.prefs.getBoolPref("arc.debug.lifecycle", false)) return;
    } catch (e) {
      return;
    }
    const kind = tab?.hasAttribute?.("zen-glance-tab")
      ? " (glance)"
      : tab?.hasAttribute?.("glance-id")
        ? " (glance parent)"
        : "";
    console.log(`[Arc-2.0][lifecycle] "${tab?.label}"${kind}: ${msg}`);
  }

  /**
   * Discard a tab. Works with both the new Tabbrowser API
   * discardBrowser(tab, { forceDiscard, renderDiscarded, skipOnClose }) and the
   * legacy discardBrowser(tab, aForceDiscard) (the options object is truthy there).
   */
  function discardTabNow(tab) {
    const gb = window.gBrowser;
    if (!gb || !tab || tab.closing || !tab.isConnected) return false;
    if (tab === gb.selectedTab) return false;
    // Zen can leave a stale `visuallyselected` on a Glance parent; clear it so
    // the unloaded tab does not render as selected.
    if (tab.hasAttribute("glance-id") && tab.hasAttribute("visuallyselected")) {
      try {
        tab._visuallySelected = false;
      } catch (e) {}
    }
    const res = gb.discardBrowser(tab, {
      forceDiscard: true,
      renderDiscarded: true,
      skipOnClose: true,
    });
    return res !== false;
  }

  /**
   * A "unit" is a set of tabs that must be treated together: a tab, its
   * Split-View panes, and any Glance parent/child of those tabs.
   */
  function getUnitTabs(tab) {
    const unit = new Set([tab]);
    const split = getSplitPeers(tab);
    if (split) for (const t of split) unit.add(t);
    for (const t of Array.from(unit)) {
      const glance = getGlancePeers(t);
      if (glance) for (const g of glance) unit.add(g);
    }
    return Array.from(unit);
  }

  /**
   * Mark every tab of a unit as just-active (used when the user leaves it).
   */
  function touchUnit(tab, now = Date.now()) {
    if (!tab) return;
    for (const t of getUnitTabs(tab)) t._arcLastActiveAt = now;
  }

  /**
   * Remove a Glance tab cleanly (mirrors Zen's own glance finalize logic) so that
   * Zen's glance manager does not intercept the close.
   */
  function removeGlanceTab(glanceTab) {
    const id = glanceTab.getAttribute("glance-id");
    glanceTab.removeAttribute("zen-glance-tab");
    glanceTab.removeAttribute("glance-id");
    if (id) {
      for (const t of document.querySelectorAll(".tabbrowser-tab[glance-id]")) {
        if (t.getAttribute("glance-id") === id) t.removeAttribute("glance-id");
      }
    }
    window.gBrowser.removeTab(glanceTab, {
      animate: false,
      closeWindowWithLastTab: false,
    });
  }

  /**
   * Check if a tab belongs to the currently active Zen Space (or is an Essential tab).
   */
  function isTabInActiveSpace(tab) {
    if (!tab) return false;
    if (tab.hasAttribute("zen-essential")) return true;
    const activeWorkspaceId = window.gZenWorkspaces?.activeWorkspace;
    if (!activeWorkspaceId) return true;
    const tabWorkspaceId = tab.getAttribute("zen-workspace-id");
    return !tabWorkspaceId || tabWorkspaceId === activeWorkspaceId;
  }

  /**
   * Universal protection check.
   * Strictly protects active/split-view/multiselected tabs in the active Space,
   * playing media, WebRTC sharing, PiP, empty tabs, busy, crashed.
   */
  function isProtectedTab(tab) {
    if (!tab || tab.closing || !tab.isConnected) return true;

    // 1. Never touch the currently active tab
    if (tab.selected || tab === window.gBrowser?.selectedTab) {
      return true;
    }

    // 2. For tabs in the currently active Space, also protect visible Split-View panes
    //    and multi-selected tabs. (Tabs in inactive Spaces can retain stale
    //    `visuallyselected`, `multiselected`, or `splitView` properties after Space switch,
    //    so we only treat those as active protection if the tab is in the current Space.)
    if (isTabInActiveSpace(tab)) {
      const staleGlanceSelection =
        tab.hasAttribute("glance-id") && !isGlanceUnitInUse(tab);
      if (
        !staleGlanceSelection &&
        (tab.visuallySelected || tab.hasAttribute("visuallyselected"))
      ) {
        return true;
      }
      if (tab.multiselected || tab.hasAttribute("multiselected")) {
        return true;
      }
      if (
        tab.splitView &&
        window.gZenViewSplitter?.currentView >= 0 &&
        window.gZenViewSplitter?._data?.[
          window.gZenViewSplitter.currentView
        ]?.tabs?.includes(tab)
      ) {
        return true;
      }
    }

    // 3. Never touch Zen placeholder empty tabs (Glance tabs are handled as a
    //    unit together with their parent tab in checkTabsLifecycle)
    if (tab.hasAttribute("zen-empty-tab")) {
      return true;
    }

    // 4. Never touch tabs playing audio or active media sessions
    if (
      tab.hasAttribute("soundplaying") ||
      tab.soundPlaying ||
      tab.linkedBrowser?.browsingContext?.mediaController?.isPlaying
    ) {
      return true;
    }

    // 5. Never touch WebRTC sharing tabs (camera, microphone, screen sharing)
    if (tab.hasAttribute("sharing")) return true;

    // 6. Never touch Picture-in-Picture tabs
    if (tab.hasAttribute("pictureinpicture")) return true;

    // 7. Never touch busy/loading or crashed tabs
    if (tab.hasAttribute("busy") || tab.hasAttribute("crashed")) return true;

    return false;
  }

  /**
   * Get the timestamp when a tab was unloaded.
   * Checks in-memory cache first, then SessionStore.
   */
  function getTabUnloadedAt(tab) {
    if (typeof tab._arcUnloadedAt === "number" && tab._arcUnloadedAt > 0) {
      return tab._arcUnloadedAt;
    }
    const ss = getSessionStore();
    if (ss) {
      try {
        const saved = ss.getCustomTabValue(tab, SESSION_STORE_KEY);
        if (saved) {
          const ts = parseInt(saved, 10);
          if (!isNaN(ts) && ts > 0) {
            tab._arcUnloadedAt = ts;
            return ts;
          }
        }
      } catch (e) {}
    }
    return null;
  }

  /**
   * Record or clear the timestamp when a tab was unloaded.
   * Avoids redundant SessionStore writes if value is already in sync.
   */
  function setTabUnloadedAt(tab, timestamp) {
    const nextVal = timestamp || null;
    if (tab._arcUnloadedAt === nextVal) return;
    tab._arcUnloadedAt = nextVal;

    const ss = getSessionStore();
    if (ss) {
      try {
        if (nextVal) {
          ss.setCustomTabValue(tab, SESSION_STORE_KEY, String(nextVal));
        } else {
          ss.deleteCustomTabValue(tab, SESSION_STORE_KEY);
        }
      } catch (e) {}
    }
  }

  function syncHaltAttribute(tab, key, halted) {
    const attr = key === HALT_UNLOAD_KEY ? "arc-halt-unload" : "arc-halt-clean";
    if (halted) {
      tab.setAttribute(attr, "true");
    } else {
      tab.removeAttribute(attr);
    }
    if (key === HALT_UNLOAD_KEY) {
      try {
        tab.undiscardable = halted;
      } catch (e) {
        if (halted) {
          tab.setAttribute("undiscardable", "true");
        } else {
          tab.removeAttribute("undiscardable");
        }
      }
    }
  }

  /**
   * Check whether Auto-Unload or Auto-Clean is halted for this tab.
   */
  function isHalted(tab, key) {
    if (!tab) return false;
    const cacheProp = "_" + key;
    if (typeof tab[cacheProp] === "boolean") {
      return tab[cacheProp];
    }
    let halted = false;
    const ss = getSessionStore();
    if (ss) {
      try {
        halted = ss.getCustomTabValue(tab, key) === "1";
      } catch (e) {}
    }
    tab[cacheProp] = halted;
    syncHaltAttribute(tab, key, halted);
    return halted;
  }

  /**
   * Persist or clear the per-tab halt state for Auto-Unload or Auto-Clean.
   */
  function setHalted(tab, key, value) {
    if (!tab) return;
    const halted = Boolean(value);
    tab["_" + key] = halted;
    const ss = getSessionStore();
    if (ss) {
      try {
        if (halted) {
          ss.setCustomTabValue(tab, key, "1");
        } else {
          ss.deleteCustomTabValue(tab, key);
        }
      } catch (e) {}
    }
    syncHaltAttribute(tab, key, halted);
  }

  /**
   * Check whether Auto-Unload is halted for a tab or any peer in its Glance/Split unit.
   */
  function isTabOrUnitUnloadHalted(tab) {
    if (!tab) return false;
    return getUnitTabs(tab).some((t) => isHalted(t, HALT_UNLOAD_KEY));
  }

  /**
   * Sync persisted SessionStore halt flags and native `undiscardable` state
   * onto all existing tabs across all workspaces.
   */
  function syncAllHaltedTabs() {
    const tabs = getAllTabsAcrossSpaces();
    if (!tabs) return;
    for (let i = 0; i < tabs.length; i++) {
      isHalted(tabs[i], HALT_UNLOAD_KEY);
      isHalted(tabs[i], HALT_CLEAN_KEY);
    }
  }

  /**
   * Core lifecycle processor.
   * Evaluates all tabs across all Spaces, performs due actions, and schedules the exact next wakeup.
   */
  function checkTabsLifecycle() {
    if (gSchedulerTimer) {
      clearTimeout(gSchedulerTimer);
      gSchedulerTimer = null;
    }

    const tabs = getAllTabsAcrossSpaces();
    if (!tabs || !tabs.length) return;

    const unloadMs = gUnloadMs;
    const cleanMs = gCleanMs;
    const allowUnloadPinned = gAllowUnloadPinned;
    const allowCleanPinned = gAllowCleanPinned;

    // If both features are disabled, nothing to process or schedule
    if (unloadMs <= 0 && cleanMs <= 0) return;

    const now = Date.now();
    let nextWakeupMs = Infinity;

    // Count real (non-empty placeholder) tabs across all Spaces so we never close the last real tab
    let realTabCount = 0;
    for (let i = 0; i < tabs.length; i++) {
      if (!tabs[i].hasAttribute("zen-empty-tab") && !tabs[i].closing) {
        realTabCount++;
      }
    }

    // Iterate over a snapshot if Auto-Clean might remove tabs during iteration
    const tabList = cleanMs > 0 ? Array.from(tabs) : tabs;

    const handled = new Set();

    for (let i = 0; i < tabList.length; i++) {
      const tab = tabList[i];
      if (handled.has(tab)) continue;
      if (isProtectedTab(tab)) {
        if (tab.hasAttribute?.("glance-id")) {
          debugLifecycle(tab, "skipped: protected");
        }
        continue;
      }

      // Glance parent/child and Split-View panes are handled as one unit
      const unit = getUnitTabs(tab);
      const isUnit = unit.length > 1;
      if (
        isUnit &&
        unit.some((t) => t.selected || t === window.gBrowser?.selectedTab)
      ) {
        // Unit currently in use (e.g. Glance open over its parent, or a visible split)
        for (const t of unit) handled.add(t);
        continue;
      }

      const pinnedOrEssential = isPinnedOrEssential(tab);
      const discarded = isTabDiscarded(tab);
      const members = isUnit ? unit : [tab];

      if (discarded) {
        // ====================================================================
        // UNLOADED TAB: Target for Auto-Clean
        // ====================================================================
        if (cleanMs > 0) {
          if (
            (pinnedOrEssential || (isUnit && unit.some(isPinnedOrEssential))) &&
            !allowCleanPinned
          ) {
            continue;
          }
          if (members.some((t) => isHalted(t, HALT_CLEAN_KEY))) {
            continue;
          }

          // A unit is only cleaned once every member is unloaded and unprotected
          if (
            isUnit &&
            unit.some(
              (t) => t !== tab && (isProtectedTab(t) || !isTabDiscarded(t)),
            )
          ) {
            debugLifecycle(tab, "clean skipped: unit member loaded/protected");
            continue;
          }

          let unloadedAt = 0;
          for (const t of isUnit ? unit : [tab]) {
            let ts = getTabUnloadedAt(t);
            if (!ts) {
              ts = t.lastAccessed || now;
              setTabUnloadedAt(t, ts);
            }
            if (ts > unloadedAt) unloadedAt = ts;
          }

          // Inactivity starts from when tab became unloaded, but NOT earlier
          // than when the user activated/changed the Auto-Clean duration pref.
          const effectiveUnloadedStart = Math.max(
            unloadedAt,
            gCleanPrefActivatedAt,
          );
          const timeSinceUnloaded = now - effectiveUnloadedStart;

          if (timeSinceUnloaded >= cleanMs) {
            // Safety: Never close the only remaining real tab(s) in the browser
            const closeTargets = isUnit ? unit : [tab];
            if (realTabCount > closeTargets.length) {
              try {
                const kind = pinnedOrEssential ? "pinned/essential" : "regular";
                console.log(
                  `[Arc-2.0] Auto-cleaning unloaded ${kind} tab${isUnit ? ` (+${unit.length - 1} glance/split)` : ""}: "${tab.label}" (unloaded for ${Math.round(timeSinceUnloaded / 1000)}s)`,
                );

                // Glance tabs first (detached cleanly), then the remaining tabs
                const ordered = closeTargets
                  .slice()
                  .sort(
                    (a, b) =>
                      b.hasAttribute("zen-glance-tab") -
                      a.hasAttribute("zen-glance-tab"),
                  );
                for (const t of ordered) {
                  handled.add(t);
                  if (t.closing || !t.isConnected) continue;
                  setTabUnloadedAt(t, null);

                  // If this tab was remembered as the last selected tab in another Space,
                  // clear that reference so Zen selects a valid remaining tab when switching back.
                  const wsId = t.getAttribute("zen-workspace-id");
                  if (
                    wsId &&
                    window.gZenWorkspaces?.lastSelectedWorkspaceTabs?.[wsId] ===
                      t
                  ) {
                    delete window.gZenWorkspaces.lastSelectedWorkspaceTabs[wsId];
                  }

                  if (t.hasAttribute("zen-glance-tab")) {
                    removeGlanceTab(t);
                  } else {
                    window.gBrowser.removeTab(t, {
                      animate: isTabInActiveSpace(t),
                      closeWindowWithLastTab: false,
                    });
                  }
                  realTabCount--;
                }
                continue;
              } catch (e) {
                console.warn("[Arc-2.0] Auto-clean error:", e);
              }
            }
          } else {
            const remainingClean = cleanMs - timeSinceUnloaded;
            if (remainingClean < nextWakeupMs) {
              nextWakeupMs = remainingClean;
            }
          }
        }
      } else {
        // ====================================================================
        // LOADED TAB: Skipped by Auto-Clean, Target for Auto-Unload
        // ====================================================================
        if (unloadMs > 0) {
          if (
            (pinnedOrEssential || (isUnit && unit.some(isPinnedOrEssential))) &&
            !allowUnloadPinned
          ) {
            continue;
          }
          if (members.some((t) => isHalted(t, HALT_UNLOAD_KEY))) {
            for (const t of members) handled.add(t);
            continue;
          }
          // A unit unloads together; if another member is protected (media, PiP, sharing...), wait.
          if (
            isUnit &&
            unit.some(
              (t) => t !== tab && !isTabDiscarded(t) && isProtectedTab(t),
            )
          ) {
            for (const t of members) handled.add(t);
            debugLifecycle(tab, "unload skipped: unit member protected");
            continue;
          }

          let lastActive = 0;
          for (const t of members) {
            lastActive = Math.max(
              lastActive,
              t.lastAccessed || 0,
              t._arcLastActiveAt || 0,
            );
          }
          lastActive = lastActive || now;

          // Inactivity starts from when tab became inactive, but NOT earlier
          // than when the user activated/changed the Auto-Unload duration pref.
          const effectiveInactiveStart = Math.max(
            lastActive,
            gUnloadPrefActivatedAt,
          );
          const inactiveDuration = now - effectiveInactiveStart;

          if (inactiveDuration >= unloadMs) {
            const kind = pinnedOrEssential ? "pinned/essential" : "regular";
            console.log(
              `[Arc-2.0] Auto-unloading inactive ${kind} tab${isUnit ? ` (+${unit.length - 1} glance/split)` : ""}: "${tab.label}" (inactive for ${Math.round(inactiveDuration / 1000)}s)`,
            );
            // Glance tabs first, then their parent / remaining panes
            const targets = members
              .filter((t) => !t.closing && t.isConnected && !isTabDiscarded(t))
              .sort(
                (a, b) =>
                  b.hasAttribute("zen-glance-tab") -
                  a.hasAttribute("zen-glance-tab"),
              );
            let anyDiscarded = false;
            for (const t of targets) {
              try {
                if (discardTabNow(t)) {
                  setTabUnloadedAt(t, now);
                  anyDiscarded = true;
                } else {
                  debugLifecycle(t, "discardBrowser refused");
                }
              } catch (e) {
                console.warn("[Arc-2.0] Auto-unload error:", e);
              }
            }
            for (const t of members) handled.add(t);
            if (
              anyDiscarded &&
              cleanMs > 0 &&
              (!pinnedOrEssential || allowCleanPinned) &&
              cleanMs < nextWakeupMs
            ) {
              nextWakeupMs = cleanMs;
            }
          } else {
            for (const t of members) handled.add(t);
            const remainingUnload = unloadMs - inactiveDuration;
            if (remainingUnload < nextWakeupMs) {
              nextWakeupMs = remainingUnload;
            }
          }
        }
      }
    }

    // Schedule the exact next wakeup without periodic polling
    if (nextWakeupMs !== Infinity) {
      if (gSchedulerTimer) clearTimeout(gSchedulerTimer);
      const sleepTime = Math.max(250, Math.min(nextWakeupMs, MAX_TIMEOUT_MS));
      gSchedulerTimer = setTimeout(checkTabsLifecycle, sleepTime);
    }
  }

  /**
   * Request an immediate check (debounced).
   */
  function scheduleImmediateCheck(delayMs = 150) {
    if (gUnloadMs <= 0 && gCleanMs <= 0) {
      if (gSchedulerTimer) {
        clearTimeout(gSchedulerTimer);
        gSchedulerTimer = null;
      }
      return;
    }
    if (gSchedulerTimer) {
      clearTimeout(gSchedulerTimer);
      gSchedulerTimer = null;
    }
    gSchedulerTimer = setTimeout(checkTabsLifecycle, delayMs);
  }

  function init() {
    refreshCachedPrefs();
    gUnloadPrefActivatedAt = Date.now();
    gCleanPrefActivatedAt = Date.now();

    // Track the currently selected tab so when switching Tabs or Spaces,
    // the outgoing tab's inactivity timer starts from the exact moment you leave it.
    let lastKnownSelectedTab = window.gBrowser?.selectedTab || null;
    if (lastKnownSelectedTab) {
      lastKnownSelectedTab._arcLastActiveAt = Date.now();
    }

    // 1. Listen for tab unload events to record exact unloaded timestamps
    const onTabDiscarded = (event) => {
      const tab = event.target;
      if (tab) {
        setTabUnloadedAt(tab, Date.now());
      }
      scheduleImmediateCheck(200);
    };

    // 2. Listen for tab selection (including across Space switches):
    //    record outgoing tab's last active time & clear incoming tab's unloaded timestamp.
    const onTabSelect = (event) => {
      const now = Date.now();
      const prevTab = event.detail?.previousTab || lastKnownSelectedTab;
      if (prevTab && prevTab !== event.target) {
        // Leaving a tab also "leaves" its Split-View panes / Glance parent+child
        touchUnit(prevTab, now);
      }

      const tab = event.target || window.gBrowser?.selectedTab;
      if (tab) {
        lastKnownSelectedTab = tab;
        tab._arcLastActiveAt = now;
        if (tab._arcUnloadedAt !== null && tab._arcUnloadedAt !== undefined) {
          setTabUnloadedAt(tab, null);
        }
      }
      scheduleImmediateCheck(200);
    };

    // 3. Reset inactivity timestamp when a tab finishes playing audio, sharing, PiP, or loading
    //    and re-assert `undiscardable` if an external caller strips it from a halted tab.
    const onTabAttrModified = (event) => {
      const changed = event.detail?.changed;
      if (!changed) return;
      const tab = event.target;
      if (changed.includes("undiscardable") && tab) {
        if (isHalted(tab, HALT_UNLOAD_KEY) && !tab.undiscardable) {
          try {
            tab.undiscardable = true;
          } catch (e) {
            tab.setAttribute("undiscardable", "true");
          }
        }
      }
      if (
        changed.includes("soundplaying") ||
        changed.includes("sharing") ||
        changed.includes("pictureinpicture") ||
        changed.includes("busy") ||
        changed.includes("visuallyselected")
      ) {
        if (tab) {
          tab._arcLastActiveAt = Date.now();
        }
        scheduleImmediateCheck(250);
      }
    };

    const onTabOpen = (event) => {
      if (event.target) {
        event.target._arcLastActiveAt = Date.now();
        isHalted(event.target, HALT_UNLOAD_KEY);
      }
      scheduleImmediateCheck(300);
    };

    const onTabRestored = (event) => {
      const tab = event.target;
      if (tab) {
        delete tab["_" + HALT_UNLOAD_KEY];
        delete tab["_" + HALT_CLEAN_KEY];
        isHalted(tab, HALT_UNLOAD_KEY);
        isHalted(tab, HALT_CLEAN_KEY);
      }
      scheduleImmediateCheck(300);
    };

    const onTabClose = () => scheduleImmediateCheck(300);
    const onWorkspaceSessionRestore = () => {
      syncAllHaltedTabs();
      scheduleImmediateCheck(500);
    };

    window.addEventListener("TabBrowserDiscarded", onTabDiscarded);
    window.addEventListener("TabSelect", onTabSelect);
    window.addEventListener("TabAttrModified", onTabAttrModified);
    window.addEventListener("TabOpen", onTabOpen);
    window.addEventListener("SSTabRestored", onTabRestored);
    window.addEventListener("TabClose", onTabClose);
    window.addEventListener(
      "AfterWorkspacesSessionRestore",
      onWorkspaceSessionRestore,
    );

    // Hook Zen Space switching listener if available so Space switches always trigger a lifecycle check
    const onZenWorkspaceChange = () => {
      const now = Date.now();
      const currentSelected = window.gBrowser?.selectedTab;
      if (lastKnownSelectedTab && lastKnownSelectedTab !== currentSelected) {
        touchUnit(lastKnownSelectedTab, now);
      }
      if (currentSelected) {
        lastKnownSelectedTab = currentSelected;
        currentSelected._arcLastActiveAt = now;
      }
      scheduleImmediateCheck(250);
    };
    try {
      window.gZenWorkspaces?.addChangeListeners?.(onZenWorkspaceChange);
    } catch (e) {}

    // 4. Observe preference changes for immediate real-time response
    const prefObserver = {
      observe(subject, topic, data) {
        if (data === PREF_AUTO_UNLOAD || data === PREF_AUTO_UNLOAD_PINNED) {
          const prevUnloadMs = gUnloadMs;
          refreshCachedPrefs();
          if (gUnloadMs !== prevUnloadMs || data === PREF_AUTO_UNLOAD_PINNED) {
            // Reset activation timestamp so existing tabs are not unloaded instantly retroactively
            gUnloadPrefActivatedAt = Date.now();
          }
          scheduleImmediateCheck(50);
        } else if (data === PREF_AUTO_CLEAN || data === PREF_AUTO_CLEAN_PINNED) {
          const prevCleanMs = gCleanMs;
          refreshCachedPrefs();
          if (gCleanMs !== prevCleanMs || data === PREF_AUTO_CLEAN_PINNED) {
            // Reset activation timestamp so existing unloaded tabs are not cleaned instantly retroactively
            gCleanPrefActivatedAt = Date.now();
          }
          scheduleImmediateCheck(50);
        }
      },
    };
    try {
      Services.prefs.addObserver(PREF_AUTO_UNLOAD, prefObserver);
      Services.prefs.addObserver(PREF_AUTO_CLEAN, prefObserver);
      Services.prefs.addObserver(PREF_AUTO_UNLOAD_PINNED, prefObserver);
      Services.prefs.addObserver(PREF_AUTO_CLEAN_PINNED, prefObserver);
    } catch (e) {}

    /**
     * Add per-tab Halt Auto-Unload / Auto-Clean checkboxes to the tab context menu.
     */
    function initHaltMenu() {
      const menu = document.getElementById("tabContextMenu");
      if (!menu || document.getElementById("arc-context-halt-unload")) return null;

      const sep = document.createXULElement("menuseparator");
      sep.id = "arc-context-halt-separator";

      const unloadItem = document.createXULElement("menuitem");
      unloadItem.id = "arc-context-halt-unload";
      unloadItem.setAttribute("type", "checkbox");
      unloadItem.setAttribute("label", "Halt Auto-Unload for this tab");

      const cleanItem = document.createXULElement("menuitem");
      cleanItem.id = "arc-context-halt-clean";
      cleanItem.setAttribute("type", "checkbox");
      cleanItem.setAttribute("label", "Halt Auto-Clean for this tab");

      const anchor = document.getElementById("context_toggleMuteTab");
      if (anchor && anchor.parentNode === menu) {
        const next = anchor.nextSibling;
        menu.insertBefore(sep, next);
        menu.insertBefore(unloadItem, next);
        menu.insertBefore(cleanItem, next);
      } else {
        menu.appendChild(sep);
        menu.appendChild(unloadItem);
        menu.appendChild(cleanItem);
      }

      function targets() {
        const ctx = window.TabContextMenu?.contextTab;
        if (!ctx) return [];
        return ctx.multiselected ? window.gBrowser.selectedTabs : [ctx];
      }

      const onPopupShowing = (event) => {
        if (event.target !== menu) return;
        refreshCachedPrefs();
        const list = targets();
        const anyUnloadHalted = list.some((t) => isHalted(t, HALT_UNLOAD_KEY));
        const anyCleanHalted = list.some((t) => isHalted(t, HALT_CLEAN_KEY));

        unloadItem.hidden = !(gUnloadMs > 0 || anyUnloadHalted);
        cleanItem.hidden = !(gCleanMs > 0 || anyCleanHalted);
        sep.hidden = unloadItem.hidden && cleanItem.hidden;

        const unloadChecked =
          list.length > 0 && list.every((t) => isHalted(t, HALT_UNLOAD_KEY));
        const cleanChecked =
          list.length > 0 && list.every((t) => isHalted(t, HALT_CLEAN_KEY));

        if (unloadChecked) {
          unloadItem.setAttribute("checked", "true");
        } else {
          unloadItem.removeAttribute("checked");
        }
        if (cleanChecked) {
          cleanItem.setAttribute("checked", "true");
        } else {
          cleanItem.removeAttribute("checked");
        }
      };

      const toggleHalt = (key) => {
        const list = targets();
        if (!list.length) return;
        const next = !list.every((t) => isHalted(t, key));
        const now = Date.now();
        for (const t of list) {
          setHalted(t, key, next);
          if (!next) {
            if (key === HALT_UNLOAD_KEY) {
              t._arcLastActiveAt = now;
            } else if (key === HALT_CLEAN_KEY && isTabDiscarded(t)) {
              setTabUnloadedAt(t, now);
            }
          }
        }
        scheduleImmediateCheck(100);
      };

      menu.addEventListener("popupshowing", onPopupShowing);
      unloadItem.addEventListener("command", () => toggleHalt(HALT_UNLOAD_KEY));
      cleanItem.addEventListener("command", () => toggleHalt(HALT_CLEAN_KEY));

      return () => {
        menu.removeEventListener("popupshowing", onPopupShowing);
      };
    }

    /**
     * Protect halted tabs from any browser, Zen, extension, or mod unload calls
     * (TabUnloader, ZenSpaceManager, ZenPinnedTabManager, ZenViewSplitter, etc.).
     */
    function hookBrowserDiscardProtection() {
      const gb = window.gBrowser;
      if (!gb) return null;

      const origDiscard =
        typeof gb.discardBrowser === "function" ? gb.discardBrowser : null;
      const origPrepare =
        typeof gb.prepareDiscardBrowser === "function"
          ? gb.prepareDiscardBrowser
          : null;
      const origExplicit =
        typeof gb.explicitUnloadTabs === "function"
          ? gb.explicitUnloadTabs
          : null;

      if (origDiscard && !origDiscard._arcProtected) {
        const wrappedDiscard = function (aTab, ...rest) {
          if (isTabOrUnitUnloadHalted(aTab)) {
            return false;
          }
          return origDiscard.call(this, aTab, ...rest);
        };
        wrappedDiscard._arcProtected = true;
        gb.discardBrowser = wrappedDiscard;
      }

      if (origPrepare && !origPrepare._arcProtected) {
        const wrappedPrepare = function (aTab, ...rest) {
          if (isTabOrUnitUnloadHalted(aTab)) {
            return Promise.resolve();
          }
          return origPrepare.call(this, aTab, ...rest);
        };
        wrappedPrepare._arcProtected = true;
        gb.prepareDiscardBrowser = wrappedPrepare;
      }

      if (origExplicit && !origExplicit._arcProtected) {
        const wrappedExplicit = function (tabs, ...rest) {
          const allowed = Array.isArray(tabs)
            ? tabs.filter((t) => !isTabOrUnitUnloadHalted(t))
            : tabs;
          if (Array.isArray(allowed) && allowed.length === 0) {
            return Promise.resolve(false);
          }
          return origExplicit.call(this, allowed, ...rest);
        };
        wrappedExplicit._arcProtected = true;
        gb.explicitUnloadTabs = wrappedExplicit;
      }

      return () => {
        if (origDiscard && gb.discardBrowser?._arcProtected) {
          gb.discardBrowser = origDiscard;
        }
        if (origPrepare && gb.prepareDiscardBrowser?._arcProtected) {
          gb.prepareDiscardBrowser = origPrepare;
        }
        if (origExplicit && gb.explicitUnloadTabs?._arcProtected) {
          gb.explicitUnloadTabs = origExplicit;
        }
      };
    }

    syncAllHaltedTabs();
    const cleanupDiscardProtection = hookBrowserDiscardProtection();
    const cleanupHaltMenu = initHaltMenu();

    window.addEventListener(
      "unload",
      () => {
        if (cleanupHaltMenu) cleanupHaltMenu();
        if (cleanupDiscardProtection) cleanupDiscardProtection();
        if (gSchedulerTimer) {
          clearTimeout(gSchedulerTimer);
          gSchedulerTimer = null;
        }
        window.removeEventListener("TabBrowserDiscarded", onTabDiscarded);
        window.removeEventListener("TabSelect", onTabSelect);
        window.removeEventListener("TabAttrModified", onTabAttrModified);
        window.removeEventListener("TabOpen", onTabOpen);
        window.removeEventListener("SSTabRestored", onTabRestored);
        window.removeEventListener("TabClose", onTabClose);
        window.removeEventListener(
          "AfterWorkspacesSessionRestore",
          onWorkspaceSessionRestore,
        );
        try {
          window.gZenWorkspaces?.removeChangeListeners?.(onZenWorkspaceChange);
        } catch (e) {}
        try {
          Services.prefs.removeObserver(PREF_AUTO_UNLOAD, prefObserver);
          Services.prefs.removeObserver(PREF_AUTO_CLEAN, prefObserver);
          Services.prefs.removeObserver(PREF_AUTO_UNLOAD_PINNED, prefObserver);
          Services.prefs.removeObserver(PREF_AUTO_CLEAN_PINNED, prefObserver);
        } catch (e) {}
      },
      { once: true },
    );

    // 5. Initial check
    scheduleImmediateCheck(1000);
  }

  // Execute init() immediately
  try {
    init();
  } catch (e) {
    if (document.readyState === "complete" || document.readyState === "interactive") {
      init();
    } else {
      window.addEventListener("DOMContentLoaded", init, { once: true });
      window.addEventListener("load", init, { once: true });
    }
  }
})();

/* ==========================================================================
   MODULE 6: In-Window Ctrl+Tab Switcher
   --------------------------------------------------------------------------
   Converts `#ctrlTab-panel` from a separate XUL <panel> OS popup window into
   an in-window <vbox> overlay inside `#browser` so CSS backdrop-filter can
   blur web content and chrome using the URL Bar variables (`arc-urlbar-*`).
   ========================================================================== */
(function () {
  "use strict";

  function initCtrlTabOverlay() {
    const ctrlTabObj = window.ctrlTab;
    const oldPanel = document.getElementById("ctrlTab-panel");
    if (!ctrlTabObj || !oldPanel) return;

    if (oldPanel.localName !== "panel") {
      return;
    }

    const overlay = document.createXULElement("vbox");
    overlay.id = "ctrlTab-panel";
    overlay.setAttribute("hidden", "true");
    overlay.setAttribute("norestorefocus", "true");
    overlay.setAttribute("orient", "vertical");

    while (oldPanel.firstChild) {
      overlay.appendChild(oldPanel.firstChild);
    }
    oldPanel.remove();

    const host =
      document.getElementById("browser") ||
      document.getElementById("zen-main-app-wrapper") ||
      document.documentElement;
    host.appendChild(overlay);

    // XUL popup compatibility shim for tabPreviewPanelHelper and ctrlTab
    let panelState = "closed";
    Object.defineProperty(overlay, "state", {
      configurable: true,
      get() {
        return panelState;
      },
    });

    function openOverlay() {
      panelState = "open";
      overlay.hidden = false;
      overlay.setAttribute("panelopen", "true");
      overlay.dispatchEvent(new CustomEvent("popupshowing", { bubbles: false }));
      // Force synchronous layout so preview buttons have frames before setupGUI() focuses
      overlay.getBoundingClientRect();
      overlay.dispatchEvent(new CustomEvent("popupshown", { bubbles: false }));
    }

    overlay.openPopupAtScreen = openOverlay;
    overlay.openPopup = openOverlay;

    overlay.hidePopup = function () {
      if (panelState === "closed") return;
      panelState = "closed";
      overlay.removeAttribute("panelopen");
      overlay.dispatchEvent(new CustomEvent("popuphiding", { bubbles: false }));
      overlay.hidden = true;
      overlay.dispatchEvent(new CustomEvent("popuphidden", { bubbles: false }));
    };

    // Rebind ctrlTab.panel to our in-window overlay
    delete ctrlTabObj.panel;
    ctrlTabObj.panel = overlay;

    // Scale canvasWidth by 0.7 in JS so #ctrlTab-panel needs no CSS transform
    // (a CSS `scale` isolates backdrop-filter and shrinks border-radius).
    let scaledCanvasWidth =
      typeof ctrlTabObj.canvasWidth === "number"
        ? Math.ceil(ctrlTabObj.canvasWidth * 0.7)
        : 0;
    Object.defineProperty(ctrlTabObj, "canvasWidth", {
      configurable: true,
      get() {
        return scaledCanvasWidth;
      },
      set(val) {
        scaledCanvasWidth = Math.ceil(Number(val) * 0.7);
      },
    });

    // Track last focused preview inside the switcher as fallback if focus leaves
    let lastFocusedPreview = null;
    const onFocusIn = (event) => {
      const target = event.target?.closest?.(".ctrlTab-preview, #ctrlTab-showAll");
      if (target && overlay.contains(target)) {
        lastFocusedPreview = target;
      }
    };
    overlay.addEventListener("focusin", onFocusIn, true);

    const origSelectedDesc = Object.getOwnPropertyDescriptor(ctrlTabObj, "selected");
    if (origSelectedDesc?.get) {
      Object.defineProperty(ctrlTabObj, "selected", {
        configurable: true,
        get() {
          if (this._selectedIndex < 0) {
            const active = document.activeElement;
            if (active && overlay.contains(active)) {
              return active;
            }
            if (lastFocusedPreview && overlay.contains(lastFocusedPreview)) {
              return lastFocusedPreview;
            }
          }
          return origSelectedDesc.get.call(this);
        },
      });
    }

    // Outside click, Escape key, and window blur dismiss when open
    const onMouseDown = (event) => {
      if (overlay.state === "open" && !overlay.contains(event.target)) {
        ctrlTabObj.close();
      }
    };
    const onKeyDown = (event) => {
      if (overlay.state === "open" && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        ctrlTabObj.close();
      }
    };
    const onWindowBlur = () => {
      if (overlay.state === "open") {
        ctrlTabObj.close();
      }
    };

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onWindowBlur);

    window.addEventListener(
      "unload",
      () => {
        overlay.removeEventListener("focusin", onFocusIn, true);
        window.removeEventListener("mousedown", onMouseDown, true);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("blur", onWindowBlur);
      },
      { once: true },
    );
  }

  if (document.readyState === "complete") {
    initCtrlTabOverlay();
  } else {
    window.addEventListener("load", initCtrlTabOverlay, { once: true });
  }
})();

/* ==========================================================================
   MODULE 7: Inline SVG Backdrop Underlay Filters (arc-backdrop-filters)
   --------------------------------------------------------------------------
   Injects local same-document <filter> definitions (#arc-underlay-light and
   #arc-underlay-dark) into the browser window so CSS backdrop-filter can
   fill transparent page pixels before blurring, replacing Zen's removed
   zen-backdrop-filters.svg.
   ========================================================================== */
(function () {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const SVG_ID = "arc-backdrop-filters";

  function createUnderlayFilter(id, floodColor) {
    const filter = document.createElementNS(SVG_NS, "filter");
    filter.setAttribute("id", id);
    filter.setAttribute("x", "0");
    filter.setAttribute("y", "0");
    filter.setAttribute("width", "100%");
    filter.setAttribute("height", "100%");
    filter.setAttribute("color-interpolation-filters", "sRGB");

    const flood = document.createElementNS(SVG_NS, "feFlood");
    flood.setAttribute("flood-color", floodColor);
    flood.setAttribute("flood-opacity", "1");
    flood.setAttribute("result", "bg");

    const merge = document.createElementNS(SVG_NS, "feMerge");
    const nodeBg = document.createElementNS(SVG_NS, "feMergeNode");
    nodeBg.setAttribute("in", "bg");
    const nodeSrc = document.createElementNS(SVG_NS, "feMergeNode");
    nodeSrc.setAttribute("in", "SourceGraphic");

    merge.appendChild(nodeBg);
    merge.appendChild(nodeSrc);
    filter.appendChild(flood);
    filter.appendChild(merge);
    return filter;
  }

  function ensureBackdropFilters() {
    const container = document.body || document.documentElement;
    if (!container) {
      return false;
    }

    if (!document.getElementById(SVG_ID)) {
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("id", SVG_ID);
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("width", "0");
      svg.setAttribute("height", "0");
      svg.style.cssText =
        "position:fixed;width:0;height:0;pointer-events:none;overflow:hidden;visibility:hidden;";

      const defs = document.createElementNS(SVG_NS, "defs");
      defs.appendChild(createUnderlayFilter("arc-underlay-light", "#ffffff"));
      defs.appendChild(createUnderlayFilter("arc-underlay-dark", "#000000"));
      svg.appendChild(defs);
      container.appendChild(svg);
    }

    document.documentElement?.setAttribute("arc-backdrop-filters", "ready");
    return true;
  }

  if (!ensureBackdropFilters()) {
    window.addEventListener("DOMContentLoaded", ensureBackdropFilters, {
      once: true,
    });
    window.addEventListener("load", ensureBackdropFilters, { once: true });
  }
})();

/* ==========================================================================
   MODULE 8: Active Pinned & Regular Tab Favicon Glow (arc-tab-favicon-glow)
   --------------------------------------------------------------------------
   Syncs the active (selected) pinned or regular tab's favicon URL into
   `--arc-tab-icon` and sets `arc-tab-glow="1".."6"` based on the
   `arc-pinned-tab-favicon-glow` and `arc-regular-tab-favicon-glow` prefs.
   Injects a lightweight `.arc-tab-glow > .arc-tab-glow-ring` overlay inside
   `.tab-background` only while a mode is enabled, leaving inactive/hovered
   tabs untouched and removing all nodes/attributes when disabled.
   ========================================================================== */
(function () {
  "use strict";

  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const PINNED_PREF = "arc-pinned-tab-favicon-glow";
  const REGULAR_PREF = "arc-regular-tab-favicon-glow";
  const PINNED_OPACITY_PREF = "arc-pinned-tab-favicon-glow-opacity";
  const PINNED_SPREAD_PREF = "arc-pinned-tab-favicon-glow-spread";
  const REGULAR_OPACITY_PREF = "arc-regular-tab-favicon-glow-opacity";
  const REGULAR_SPREAD_PREF = "arc-regular-tab-favicon-glow-spread";
  const OBSERVED_PREFS = [
    PINNED_PREF,
    REGULAR_PREF,
    PINNED_OPACITY_PREF,
    PINNED_SPREAD_PREF,
    REGULAR_OPACITY_PREF,
    REGULAR_SPREAD_PREF,
  ];
  const ATTR_GLOW = "arc-tab-glow";
  const VAR_ICON = "--arc-tab-icon";
  const VAR_OPACITY = "--arc-tab-glow-opacity";
  const VAR_SPREAD = "--arc-tab-glow-spread";
  const HOST_CLASS = "arc-tab-glow";
  const RING_CLASS = "arc-tab-glow-ring";
  const MAX_MODE = 6;
  const DEFAULT_PINNED_MODE = 2; // Inset Glow (Left)
  const DEFAULT_REGULAR_MODE = 1; // Inset Glow (All Sides)
  const IGNORED_ICONS = new Set([
    "chrome://global/skin/icons/defaultFavicon.svg",
    "chrome://browser/skin/zen-icons/blank.svg",
  ]);
  const WATCHED_ATTRS = new Set([
    "image",
    "pinned",
    "selected",
    "visuallyselected",
    "zen-essential",
    "zen-empty-tab",
    "pending",
  ]);

  let pinnedMode = DEFAULT_PINNED_MODE;
  let regularMode = DEFAULT_REGULAR_MODE;
  let pinnedOpacity = 0.5;
  let pinnedSpread = 1;
  let regularOpacity = 0.5;
  let regularSpread = 1;
  let mutationObserver = null;
  let retryTimer = null;
  let retryCount = 0;
  let initialized = false;
  let destroyed = false;

  function readMode(prefName, fallback = 0) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      let val = fallback;
      if (type === Services.prefs.PREF_INT) {
        val = Services.prefs.getIntPref(prefName, fallback);
      } else if (type === Services.prefs.PREF_STRING) {
        val = Number.parseInt(
          Services.prefs.getStringPref(prefName, String(fallback)),
          10,
        );
      }
      if (Number.isInteger(val) && val >= 0 && val <= MAX_MODE) {
        return val;
      }
    } catch (e) {}
    return fallback;
  }

  function readNumber(prefName, fallback, min, max) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      let val = Number.NaN;
      if (type === Services.prefs.PREF_STRING) {
        const raw = Services.prefs.getStringPref(prefName, "").trim();
        if (raw !== "") {
          val = Number(raw);
        }
      } else if (type === Services.prefs.PREF_INT) {
        val = Services.prefs.getIntPref(prefName, fallback);
      }
      if (Number.isFinite(val)) {
        return Math.min(max, Math.max(min, val));
      }
    } catch (e) {}
    return fallback;
  }

  function toCssUrl(rawUrl) {
    if (typeof rawUrl !== "string") {
      return null;
    }
    const trimmed = rawUrl.trim();
    if (!trimmed || IGNORED_ICONS.has(trimmed)) {
      return null;
    }
    const escaped = trimmed
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/[\r\n]/g, "");
    return `url("${escaped}")`;
  }

  function isTabElement(node) {
    return Boolean(
      node && node.nodeType === 1 && node.classList?.contains("tabbrowser-tab"),
    );
  }

  function isEligibleTab(tab) {
    if (!isTabElement(tab)) {
      return false;
    }
    if (
      tab.hasAttribute("zen-essential") ||
      tab.hasAttribute("zen-empty-tab")
    ) {
      return false;
    }
    if (tab.parentElement?.closest?.(".tabbrowser-tab")) {
      return false;
    }
    return true;
  }

  function isActiveTab(tab) {
    return (
      tab.hasAttribute("visuallyselected") ||
      tab.hasAttribute("selected") ||
      tab === window.gBrowser?.selectedTab
    );
  }

  function ensureGlowHost(tab) {
    const bg = tab.querySelector(":scope > .tab-stack > .tab-background");
    if (!bg) {
      return;
    }
    let host = bg.querySelector(`:scope > .${HOST_CLASS}`);
    if (!host) {
      host = document.createElementNS(XHTML_NS, "span");
      host.className = HOST_CLASS;
      host.setAttribute("aria-hidden", "true");
      const ring = document.createElementNS(XHTML_NS, "span");
      ring.className = RING_CLASS;
      ring.setAttribute("aria-hidden", "true");
      host.appendChild(ring);
      bg.prepend(host);
    } else if (!host.querySelector(`:scope > .${RING_CLASS}`)) {
      const ring = document.createElementNS(XHTML_NS, "span");
      ring.className = RING_CLASS;
      ring.setAttribute("aria-hidden", "true");
      host.appendChild(ring);
    }
  }

  function clearTab(tab, removeNode = false) {
    if (!isTabElement(tab)) {
      return;
    }
    if (tab.hasAttribute(ATTR_GLOW)) {
      tab.removeAttribute(ATTR_GLOW);
    }
    if (tab._arcTabGlowIconUrl !== undefined) {
      tab.style.removeProperty(VAR_ICON);
      delete tab._arcTabGlowIconUrl;
    }
    if (tab._arcTabGlowOpacity !== undefined) {
      tab.style.removeProperty(VAR_OPACITY);
      delete tab._arcTabGlowOpacity;
    }
    if (tab._arcTabGlowSpread !== undefined) {
      tab.style.removeProperty(VAR_SPREAD);
      delete tab._arcTabGlowSpread;
    }
    if (removeNode) {
      tab
        .querySelector(`:scope > .tab-stack > .tab-background > .${HOST_CLASS}`)
        ?.remove();
    }
  }

  function hasGlowState(tab) {
    return (
      tab.hasAttribute(ATTR_GLOW) ||
      tab._arcTabGlowIconUrl !== undefined ||
      tab._arcTabGlowOpacity !== undefined ||
      tab._arcTabGlowSpread !== undefined
    );
  }

  function syncTab(tab) {
    if (destroyed || !isTabElement(tab)) {
      return;
    }
    if (!isEligibleTab(tab)) {
      if (hasGlowState(tab)) {
        clearTab(tab, true);
      }
      return;
    }
    const isPinned = tab.hasAttribute("pinned");
    const mode = isPinned ? pinnedMode : regularMode;
    if (mode === 0) {
      if (hasGlowState(tab)) {
        clearTab(tab, true);
      }
      return;
    }
    if (!isActiveTab(tab)) {
      if (hasGlowState(tab)) {
        clearTab(tab, false);
      }
      return;
    }
    const rawIcon =
      tab.getAttribute("image") || tab.iconImage?.getAttribute?.("src") || "";
    const cssUrl = toCssUrl(rawIcon);
    if (!cssUrl) {
      clearTab(tab, false);
      return;
    }
    ensureGlowHost(tab);
    if (tab._arcTabGlowIconUrl !== cssUrl) {
      tab.style.setProperty(VAR_ICON, cssUrl);
      tab._arcTabGlowIconUrl = cssUrl;
    }
    const opacityStr = String(isPinned ? pinnedOpacity : regularOpacity);
    if (tab._arcTabGlowOpacity !== opacityStr) {
      tab.style.setProperty(VAR_OPACITY, opacityStr);
      tab._arcTabGlowOpacity = opacityStr;
    }
    const spreadStr = String(isPinned ? pinnedSpread : regularSpread);
    if (tab._arcTabGlowSpread !== spreadStr) {
      tab.style.setProperty(VAR_SPREAD, spreadStr);
      tab._arcTabGlowSpread = spreadStr;
    }
    const modeStr = String(mode);
    if (tab.getAttribute(ATTR_GLOW) !== modeStr) {
      tab.setAttribute(ATTR_GLOW, modeStr);
    }
  }

  function syncActiveTabs() {
    if (destroyed) {
      return;
    }
    const seen = new Set();
    const visit = (tab) => {
      if (tab && !seen.has(tab)) {
        seen.add(tab);
        syncTab(tab);
      }
    };
    visit(window.gBrowser?.selectedTab);
    for (const tab of document.querySelectorAll(
      `.tabbrowser-tab[visuallyselected], .tabbrowser-tab[${ATTR_GLOW}]`,
    )) {
      visit(tab);
    }
  }

  function cleanupAllTabs() {
    for (const tab of document.querySelectorAll(
      `.tabbrowser-tab[${ATTR_GLOW}]`,
    )) {
      clearTab(tab, true);
    }
    for (const host of document.querySelectorAll(`.${HOST_CLASS}`)) {
      const tab = host.closest(".tabbrowser-tab");
      if (tab) {
        clearTab(tab, true);
      } else {
        host.remove();
      }
    }
  }

  function updateObserver() {
    if (destroyed) {
      return;
    }
    const container = window.gBrowser?.tabContainer;
    if (!container) {
      return;
    }
    if (pinnedMode === 0 && regularMode === 0) {
      if (mutationObserver) {
        mutationObserver.disconnect();
        mutationObserver = null;
      }
      return;
    }
    if (!mutationObserver) {
      mutationObserver = new MutationObserver((records) => {
        if (destroyed || (pinnedMode === 0 && regularMode === 0)) {
          return;
        }
        const seen = new Set();
        for (const record of records) {
          const target = record.target;
          if (!isTabElement(target) || seen.has(target)) {
            continue;
          }
          if (isActiveTab(target) || target.hasAttribute(ATTR_GLOW)) {
            seen.add(target);
            syncTab(target);
          }
        }
      });
      mutationObserver.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: ["image", "pinned", "zen-essential", "zen-empty-tab"],
      });
    }
  }

  function refreshAll() {
    if (destroyed) {
      return;
    }
    pinnedMode = readMode(PINNED_PREF, DEFAULT_PINNED_MODE);
    regularMode = readMode(REGULAR_PREF, DEFAULT_REGULAR_MODE);
    pinnedOpacity = readNumber(PINNED_OPACITY_PREF, 0.5, 0, 1);
    pinnedSpread = readNumber(PINNED_SPREAD_PREF, 1, 0, 2);
    regularOpacity = readNumber(REGULAR_OPACITY_PREF, 0.5, 0, 1);
    regularSpread = readNumber(REGULAR_SPREAD_PREF, 1, 0, 2);
    updateObserver();
    if (pinnedMode === 0 && regularMode === 0) {
      cleanupAllTabs();
    } else {
      syncActiveTabs();
    }
  }

  const prefObserver = {
    observe(_subject, topic) {
      if (topic === "nsPref:changed") {
        refreshAll();
      }
    },
  };

  const onTabSelect = (event) => {
    if (pinnedMode === 0 && regularMode === 0) {
      return;
    }
    if (event.detail?.previousTab) {
      syncTab(event.detail.previousTab);
    }
    syncTab(event.target);
    syncActiveTabs();
  };

  const onTabAttrModified = (event) => {
    if (pinnedMode === 0 && regularMode === 0) {
      return;
    }
    const changed = event.detail?.changed;
    if (!changed || changed.some((attr) => WATCHED_ATTRS.has(attr))) {
      syncTab(event.target);
    }
  };

  const onZenTabIconChanged = (event) => {
    if (pinnedMode === 0 && regularMode === 0) {
      return;
    }
    syncTab(event.detail?.tab || event.target);
  };

  const onTabLifecycle = (event) => {
    if (pinnedMode === 0 && regularMode === 0) {
      return;
    }
    syncTab(event.target);
  };

  const onWorkspaceChange = () => {
    if (pinnedMode === 0 && regularMode === 0) {
      return;
    }
    syncActiveTabs();
  };

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (initialized) {
      for (const pref of OBSERVED_PREFS) {
        try {
          Services.prefs.removeObserver(pref, prefObserver);
        } catch (e) {}
      }
      window.removeEventListener("TabSelect", onTabSelect);
      window.removeEventListener("TabAttrModified", onTabAttrModified);
      window.removeEventListener("ZenTabIconChanged", onZenTabIconChanged);
      window.removeEventListener("TabPinned", onTabLifecycle);
      window.removeEventListener("TabUnpinned", onTabLifecycle);
      window.removeEventListener("SSTabRestored", onTabLifecycle);
      window.removeEventListener("TabOpen", onTabLifecycle);
      try {
        window.gZenWorkspaces?.removeChangeListeners?.(onWorkspaceChange);
      } catch (e) {}
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (document.documentElement?.getAttribute("windowtype") !== "navigator:browser") {
      return;
    }
    if (!window.gBrowser?.tabContainer) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }
    initialized = true;
    for (const pref of OBSERVED_PREFS) {
      try {
        Services.prefs.addObserver(pref, prefObserver);
      } catch (e) {}
    }
    window.addEventListener("TabSelect", onTabSelect);
    window.addEventListener("TabAttrModified", onTabAttrModified);
    window.addEventListener("ZenTabIconChanged", onZenTabIconChanged);
    window.addEventListener("TabPinned", onTabLifecycle);
    window.addEventListener("TabUnpinned", onTabLifecycle);
    window.addEventListener("SSTabRestored", onTabLifecycle);
    window.addEventListener("TabOpen", onTabLifecycle);
    try {
      window.gZenWorkspaces?.addChangeListeners?.(onWorkspaceChange);
    } catch (e) {}
    refreshAll();
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 9: Active Essentials Outset Favicon Glow (arc-essentials-glow)
   --------------------------------------------------------------------------
   Controls the active-only outset favicon glow around standard and split-view
   Essential tiles via the `arc-essentials-glow` preference (0-2, default 1).
   Prepends a lightweight `.arc-essential-glow > .arc-essential-glow-ring`
   host outside `.tab-background` so the interior Essentials gradient and 2px
   border remain untouched, and cleans up completely when set to 0.
   ========================================================================== */
(function () {
  "use strict";

  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const ESSENTIALS_ID = "zen-essentials";
  const GLOW_PREF = "arc-essentials-glow";
  const ATTR_ACTIVE = "arc-essentials-glow";
  const VAR_STRENGTH = "--arc-essentials-glow-strength";
  const HOST_CLASS = "arc-essential-glow";
  const RING_CLASS = "arc-essential-glow-ring";
  const DIRECT_TAB_SEL =
    '#zen-essentials .zen-essentials-container > .tabbrowser-tab[zen-essential="true"]';
  const DIRECT_SPLIT_SEL =
    '#zen-essentials .zen-essentials-container > tab-group[split-view-group][zen-essential="true"]';

  let glowStrength = 1;
  let essentialsObserver = null;
  let retryTimer = null;
  let retryCount = 0;
  let initialized = false;
  let destroyed = false;

  function readGlowStrength() {
    try {
      const type = Services.prefs.getPrefType(GLOW_PREF);
      let val = Number.NaN;
      if (type === Services.prefs.PREF_STRING) {
        const raw = Services.prefs.getStringPref(GLOW_PREF, "").trim();
        if (raw !== "") {
          val = Number(raw);
        }
      } else if (type === Services.prefs.PREF_INT) {
        val = Services.prefs.getIntPref(GLOW_PREF, 1);
      }
      if (Number.isFinite(val)) {
        return Math.min(2, Math.max(0, val));
      }
    } catch (e) {}
    return 1;
  }

  function resolveEssentialTile(node) {
    if (!node || node.nodeType !== 1) {
      return null;
    }
    const splitGroup = node.closest?.(DIRECT_SPLIT_SEL);
    if (splitGroup) {
      return splitGroup;
    }
    return node.closest?.(DIRECT_TAB_SEL) || null;
  }

  function ensureGlowHost(tile) {
    if (!tile || tile.nodeType !== 1) {
      return;
    }
    let host = tile.querySelector(`:scope > .${HOST_CLASS}`);
    if (!host) {
      host = document.createElementNS(XHTML_NS, "span");
      host.className = HOST_CLASS;
      host.setAttribute("aria-hidden", "true");
      const ring = document.createElementNS(XHTML_NS, "span");
      ring.className = RING_CLASS;
      ring.setAttribute("aria-hidden", "true");
      host.appendChild(ring);
      tile.prepend(host);
    } else if (!host.querySelector(`:scope > .${RING_CLASS}`)) {
      const ring = document.createElementNS(XHTML_NS, "span");
      ring.className = RING_CLASS;
      ring.setAttribute("aria-hidden", "true");
      host.appendChild(ring);
    }
  }

  function syncActiveEssentials() {
    if (destroyed || glowStrength <= 0) {
      return;
    }
    const seen = new Set();
    const visit = (tile) => {
      if (tile && !seen.has(tile)) {
        seen.add(tile);
        ensureGlowHost(tile);
      }
    };
    visit(resolveEssentialTile(window.gBrowser?.selectedTab));
    for (const tile of document.querySelectorAll(
      `${DIRECT_TAB_SEL}[visuallyselected], ${DIRECT_SPLIT_SEL}[hasactivetab], ${DIRECT_SPLIT_SEL}[selected]`,
    )) {
      visit(tile);
    }
  }

  function cleanupAllGlowHosts() {
    for (const host of document.querySelectorAll(`.${HOST_CLASS}`)) {
      host.remove();
    }
  }

  function updateObserver() {
    if (destroyed) {
      return;
    }
    const root = document.getElementById(ESSENTIALS_ID);
    if (!root || glowStrength <= 0) {
      if (essentialsObserver) {
        essentialsObserver.disconnect();
        essentialsObserver = null;
      }
      return;
    }
    if (!essentialsObserver) {
      essentialsObserver = new MutationObserver((records) => {
        if (destroyed || glowStrength <= 0) {
          return;
        }
        let needsSync = false;
        for (const record of records) {
          if (record.type === "childList") {
            for (const added of record.addedNodes) {
              if (
                added.nodeType === 1 &&
                !added.classList?.contains(HOST_CLASS) &&
                !added.classList?.contains(RING_CLASS)
              ) {
                needsSync = true;
                break;
              }
            }
          } else if (record.type === "attributes") {
            needsSync = true;
          }
          if (needsSync) {
            break;
          }
        }
        if (needsSync) {
          syncActiveEssentials();
        }
      });
      essentialsObserver.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "visuallyselected",
          "hasactivetab",
          "selected",
          "zen-essential",
        ],
      });
    }
  }

  function refreshAll() {
    if (destroyed) {
      return;
    }
    const root = document.getElementById(ESSENTIALS_ID);
    glowStrength = readGlowStrength();
    updateObserver();
    if (!root) {
      return;
    }
    if (glowStrength > 0) {
      root.style.setProperty(VAR_STRENGTH, String(glowStrength));
      if (root.getAttribute(ATTR_ACTIVE) !== "true") {
        root.setAttribute(ATTR_ACTIVE, "true");
      }
      syncActiveEssentials();
    } else {
      root.removeAttribute(ATTR_ACTIVE);
      root.style.removeProperty(VAR_STRENGTH);
      cleanupAllGlowHosts();
    }
  }

  const prefObserver = {
    observe(_subject, topic) {
      if (topic === "nsPref:changed") {
        refreshAll();
      }
    },
  };

  const onSyncEvent = (event) => {
    if (glowStrength <= 0) {
      return;
    }
    const tile = resolveEssentialTile(event?.detail?.tab || event?.target);
    if (tile) {
      ensureGlowHost(tile);
    } else {
      syncActiveEssentials();
    }
  };

  const onWorkspaceChange = () => {
    if (glowStrength > 0) {
      syncActiveEssentials();
    }
  };

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (essentialsObserver) {
      essentialsObserver.disconnect();
      essentialsObserver = null;
    }
    if (initialized) {
      try {
        Services.prefs.removeObserver(GLOW_PREF, prefObserver);
      } catch (e) {}
      window.removeEventListener("TabSelect", onSyncEvent);
      window.removeEventListener("ZenTabIconChanged", onSyncEvent);
      window.removeEventListener("TabPinned", onSyncEvent);
      window.removeEventListener("SSTabRestored", onSyncEvent);
      window.removeEventListener("TabOpen", onSyncEvent);
      try {
        window.gZenWorkspaces?.removeChangeListeners?.(onWorkspaceChange);
      } catch (e) {}
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (
      document.documentElement?.getAttribute("windowtype") !==
      "navigator:browser"
    ) {
      return;
    }
    if (!window.gBrowser?.tabContainer || !document.getElementById(ESSENTIALS_ID)) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }
    initialized = true;
    try {
      Services.prefs.addObserver(GLOW_PREF, prefObserver);
    } catch (e) {}
    window.addEventListener("TabSelect", onSyncEvent);
    window.addEventListener("ZenTabIconChanged", onSyncEvent);
    window.addEventListener("TabPinned", onSyncEvent);
    window.addEventListener("SSTabRestored", onSyncEvent);
    window.addEventListener("TabOpen", onSyncEvent);
    try {
      window.gZenWorkspaces?.addChangeListeners?.(onWorkspaceChange);
    } catch (e) {}
    refreshAll();
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 10: Pinned Extensions Essential Gradient & Outset Glow
   --------------------------------------------------------------------------
   Applies an Essentials-style blurred icon color gradient, saturated border
   rim, frosted diagonal glass interior veil, and optional outset glow to
   pinned extensions regardless of whether `arc-pinned-extensions-mod` is
   enabled. Controlled live via:
     - `arc-pinned-extensions-gradient` (boolean, default true)
     - `arc-pinned-extensions-opacity`  (0-1 string, default 0.5)
     - `arc-pinned-extensions-glow`     (0-2 string, default 1; 0 disables)
   ========================================================================== */
(function () {
  "use strict";

  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const ENABLED_PREF = "arc-pinned-extensions-gradient";
  const OPACITY_PREF = "arc-pinned-extensions-opacity";
  const GLOW_PREF = "arc-pinned-extensions-glow";
  const MOD_PREF = "arc-pinned-extensions-mod";
  const ATTR_ENABLED = "arc-pinned-extensions-gradient";
  const ATTR_GLOW = "arc-pinned-extensions-glow";
  const ATTR_HAS_ICON = "arc-has-ext-icon";
  const VAR_OPACITY = "--arc-pinned-extensions-opacity-val";
  const VAR_GLOW = "--arc-pinned-extensions-glow-strength";
  const VAR_ICON = "--arc-pinned-ext-icon";
  const BG_CLASS = "arc-pinned-ext-bg";
  const GLOW_CLASS = "arc-pinned-ext-glow";
  const RING_CLASS = "arc-pinned-ext-glow-ring";

  const CONTAINER_IDS = [
    "TabsToolbar-customization-target",
    "zen-overflow-extensions-list",
    "nav-bar-customization-target",
    "zen-sidebar-top-buttons-customization-target",
    "zen-sidebar-foot-buttons",
  ];
  const PINNED_ITEM_SEL =
    CONTAINER_IDS.map((id) => `#${id} > toolbaritem.unified-extensions-item`).join(
      ", ",
    );

  const DARK_ICON_VARS = [
    "--webextension-menupanel-image-dark",
    "--webextension-toolbar-image-dark",
    "--webextension-menupanel-image",
    "--webextension-toolbar-image",
  ];
  const LIGHT_ICON_VARS = [
    "--webextension-menupanel-image",
    "--webextension-toolbar-image",
    "--webextension-menupanel-image-dark",
    "--webextension-toolbar-image-dark",
  ];

  let isEnabled = true;
  let opacityVal = 0.5;
  let glowStrength = 1;
  let darkMql = null;
  let containerObservers = new Map();
  let rafId = null;
  let retryTimer = null;
  let retryCount = 0;
  let initialized = false;
  let destroyed = false;

  function readEnabled() {
    try {
      const type = Services.prefs.getPrefType(ENABLED_PREF);
      if (type === Services.prefs.PREF_BOOL) {
        return Services.prefs.getBoolPref(ENABLED_PREF, true);
      }
      if (type === Services.prefs.PREF_INT) {
        return Services.prefs.getIntPref(ENABLED_PREF, 1) !== 0;
      }
      if (type === Services.prefs.PREF_STRING) {
        const raw = Services.prefs.getStringPref(ENABLED_PREF, "").trim().toLowerCase();
        if (raw === "false" || raw === "0") {
          return false;
        }
        if (raw === "true" || raw === "1") {
          return true;
        }
      }
    } catch (e) {}
    return true;
  }

  function readClampedNumber(pref, min, max, fallback) {
    try {
      const type = Services.prefs.getPrefType(pref);
      let val = Number.NaN;
      if (type === Services.prefs.PREF_STRING) {
        const raw = Services.prefs.getStringPref(pref, "").trim();
        if (raw !== "") {
          val = Number(raw);
        }
      } else if (type === Services.prefs.PREF_INT) {
        val = Services.prefs.getIntPref(pref, fallback);
      }
      if (Number.isFinite(val)) {
        return Math.min(max, Math.max(min, val));
      }
    } catch (e) {}
    return fallback;
  }

  function normalizeCssImageValue(raw) {
    if (!raw) {
      return "";
    }
    const cleaned = raw.trim().replace(/;+\s*$/, "").trim();
    if (!cleaned || cleaned === "none" || cleaned === "inherit" || cleaned === "initial" || cleaned === "unset") {
      return "";
    }
    return cleaned;
  }

  function resolveExtensionIcon(item) {
    if (!item || item.nodeType !== 1) {
      return "";
    }
    const btn =
      item.querySelector(".unified-extensions-item-action-button") ||
      item.querySelector("toolbarbutton");
    if (btn) {
      const isDark = Boolean(
        item.closest("toolbar[brighttext]") ||
          document.documentElement?.hasAttribute("lwtheme-brighttext") ||
          darkMql?.matches,
      );
      const vars = isDark ? DARK_ICON_VARS : LIGHT_ICON_VARS;
      for (const name of vars) {
        const val = normalizeCssImageValue(btn.style?.getPropertyValue?.(name));
        if (val) {
          return val;
        }
      }
      try {
        const computed = normalizeCssImageValue(
          window.getComputedStyle(btn).listStyleImage,
        );
        if (computed) {
          return computed;
        }
      } catch (e) {}
    }
    const iconEl = item.querySelector(".toolbarbutton-icon");
    const src = iconEl?.getAttribute?.("src")?.trim();
    if (src) {
      return `url(${JSON.stringify(src)})`;
    }
    return "";
  }

  function cleanupItem(item) {
    if (!item || item.nodeType !== 1) {
      return;
    }
    const bg = item.querySelector(`:scope > .${BG_CLASS}`);
    if (bg) {
      bg.remove();
    }
    const glow = item.querySelector(`:scope > .${GLOW_CLASS}`);
    if (glow) {
      glow.remove();
    }
    if (item.hasAttribute(ATTR_HAS_ICON)) {
      item.removeAttribute(ATTR_HAS_ICON);
    }
    item.style.removeProperty(VAR_ICON);
    delete item._arcLastExtIcon;
  }

  function ensureHosts(item, wantGlow) {
    let bg = item.querySelector(`:scope > .${BG_CLASS}`);
    if (!bg) {
      bg = document.createElementNS(XHTML_NS, "span");
      bg.className = BG_CLASS;
      bg.setAttribute("aria-hidden", "true");
      item.prepend(bg);
    }
    let glow = item.querySelector(`:scope > .${GLOW_CLASS}`);
    if (wantGlow) {
      if (!glow) {
        glow = document.createElementNS(XHTML_NS, "span");
        glow.className = GLOW_CLASS;
        glow.setAttribute("aria-hidden", "true");
        const ring = document.createElementNS(XHTML_NS, "span");
        ring.className = RING_CLASS;
        ring.setAttribute("aria-hidden", "true");
        glow.appendChild(ring);
        item.insertBefore(glow, bg);
      } else {
        if (!glow.querySelector(`:scope > .${RING_CLASS}`)) {
          const ring = document.createElementNS(XHTML_NS, "span");
          ring.className = RING_CLASS;
          ring.setAttribute("aria-hidden", "true");
          glow.appendChild(ring);
        }
        if (glow.nextElementSibling !== bg && bg.parentNode === item) {
          item.insertBefore(glow, bg);
        }
      }
    } else if (glow) {
      glow.remove();
    }
  }

  function syncItem(item) {
    const cssImg = resolveExtensionIcon(item);
    if (!cssImg) {
      cleanupItem(item);
      return;
    }
    ensureHosts(item, glowStrength > 0);
    if (item._arcLastExtIcon !== cssImg) {
      item._arcLastExtIcon = cssImg;
      item.style.setProperty(VAR_ICON, cssImg);
    }
    if (item.getAttribute(ATTR_HAS_ICON) !== "true") {
      item.setAttribute(ATTR_HAS_ICON, "true");
    }
  }

  function isHelperNode(node) {
    if (!node || node.nodeType !== 1) {
      return false;
    }
    const cl = node.classList;
    return Boolean(
      cl &&
        (cl.contains(BG_CLASS) ||
          cl.contains(GLOW_CLASS) ||
          cl.contains(RING_CLASS)),
    );
  }

  function disconnectObservers() {
    for (const observer of containerObservers.values()) {
      observer.disconnect();
    }
    containerObservers.clear();
  }

  function bindContainerObservers() {
    if (destroyed || !isEnabled) {
      disconnectObservers();
      return;
    }
    const liveContainers = new Set();
    for (const id of CONTAINER_IDS) {
      const el = document.getElementById(id);
      if (!el) {
        continue;
      }
      liveContainers.add(el);
      if (containerObservers.has(el)) {
        continue;
      }
      const observer = new MutationObserver((records) => {
        if (destroyed || !isEnabled) {
          return;
        }
        let needsSync = false;
        for (const record of records) {
          if (record.type === "childList") {
            for (const n of record.addedNodes) {
              if (n.nodeType === 1 && !isHelperNode(n)) {
                needsSync = true;
                break;
              }
            }
            if (!needsSync) {
              for (const n of record.removedNodes) {
                if (n.nodeType === 1 && !isHelperNode(n)) {
                  needsSync = true;
                  break;
                }
              }
            }
          } else if (record.type === "attributes") {
            if (
              record.attributeName === "style" &&
              record.target?.classList?.contains("unified-extensions-item")
            ) {
              continue;
            }
            needsSync = true;
          }
          if (needsSync) {
            break;
          }
        }
        if (needsSync) {
          scheduleSync();
        }
      });
      observer.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style", "src", "brighttext"],
      });
      containerObservers.set(el, observer);
    }
    for (const [el, observer] of containerObservers.entries()) {
      if (!liveContainers.has(el)) {
        observer.disconnect();
        containerObservers.delete(el);
      }
    }
  }

  function syncAll() {
    if (destroyed) {
      return;
    }
    const root = document.documentElement;
    if (!root) {
      return;
    }
    if (!isEnabled) {
      root.removeAttribute(ATTR_ENABLED);
      root.removeAttribute(ATTR_GLOW);
      root.style.removeProperty(VAR_OPACITY);
      root.style.removeProperty(VAR_GLOW);
      disconnectObservers();
      for (const el of document.querySelectorAll(
        `.unified-extensions-item[${ATTR_HAS_ICON}], .${BG_CLASS}, .${GLOW_CLASS}`,
      )) {
        if (el.classList?.contains(BG_CLASS) || el.classList?.contains(GLOW_CLASS)) {
          el.remove();
        } else {
          cleanupItem(el);
        }
      }
      return;
    }

    root.setAttribute(ATTR_ENABLED, "true");
    root.style.setProperty(VAR_OPACITY, String(opacityVal));
    if (glowStrength > 0) {
      root.setAttribute(ATTR_GLOW, "true");
      root.style.setProperty(VAR_GLOW, String(glowStrength));
    } else {
      root.removeAttribute(ATTR_GLOW);
      root.style.removeProperty(VAR_GLOW);
    }

    bindContainerObservers();

    const active = new Set();
    for (const item of document.querySelectorAll(PINNED_ITEM_SEL)) {
      active.add(item);
      syncItem(item);
    }
    for (const prev of document.querySelectorAll(
      `.unified-extensions-item[${ATTR_HAS_ICON}]`,
    )) {
      if (!active.has(prev)) {
        cleanupItem(prev);
      }
    }
  }

  function scheduleSync() {
    if (destroyed || rafId !== null) {
      return;
    }
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      syncAll();
    });
  }

  function refreshAll() {
    if (destroyed) {
      return;
    }
    isEnabled = readEnabled();
    opacityVal = readClampedNumber(OPACITY_PREF, 0, 1, 0.5);
    glowStrength = readClampedNumber(GLOW_PREF, 0, 2, 1);
    syncAll();
  }

  const prefObserver = {
    observe(_subject, topic) {
      if (topic === "nsPref:changed") {
        refreshAll();
      }
    },
  };

  const cuiListener = {
    onWidgetAdded() {
      scheduleSync();
    },
    onWidgetRemoved() {
      scheduleSync();
    },
    onWidgetMoved() {
      scheduleSync();
    },
    onWidgetAfterDOMChange() {
      scheduleSync();
    },
    onCustomizeEnd() {
      scheduleSync();
    },
    onAreaNodeRegistered() {
      scheduleSync();
    },
  };

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    disconnectObservers();
    if (initialized) {
      for (const pref of [ENABLED_PREF, OPACITY_PREF, GLOW_PREF, MOD_PREF]) {
        try {
          Services.prefs.removeObserver(pref, prefObserver);
        } catch (e) {}
      }
      try {
        window.CustomizableUI?.removeListener?.(cuiListener);
      } catch (e) {}
      try {
        darkMql?.removeEventListener?.("change", scheduleSync);
      } catch (e) {}
      window.removeEventListener("TabSelect", scheduleSync);
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (
      document.documentElement?.getAttribute("windowtype") !==
      "navigator:browser"
    ) {
      return;
    }
    if (!document.getElementById("TabsToolbar-customization-target")) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }
    initialized = true;
    try {
      darkMql = window.matchMedia("(prefers-color-scheme: dark)");
      darkMql.addEventListener("change", scheduleSync);
    } catch (e) {}
    for (const pref of [ENABLED_PREF, OPACITY_PREF, GLOW_PREF, MOD_PREF]) {
      try {
        Services.prefs.addObserver(pref, prefObserver);
      } catch (e) {}
    }
    try {
      window.CustomizableUI?.addListener?.(cuiListener);
    } catch (e) {}
    window.addEventListener("TabSelect", scheduleSync);
    refreshAll();
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 11: Synchronized Tab-Switch Animations & Split-View Pre-Warming
   --------------------------------------------------------------------------
   Drives Arc-2.0 tab-switch animations (`arc-tab-switch-animation`, 0-5) via
   the Web Animations API after ZenViewSplitter updates split-view layout and
   AsyncTabSwitcher / remote layer trees are ready. Also pre-warms sibling
   split-view tabs on hover/focus, suppresses #zen-tabbox-wrapper margin
   transitions during split<->normal switches, and defers deactivating leaving
   split-view docShells until the new tab paints so Zen does not flash blank
   panes with dangling split titlebars.
   ========================================================================== */
(function () {
  const PREF_NAME = "arc-tab-switch-animation";
  const DEFAULT_MODE = 2;
  const LAYER_WAIT_FALLBACK_MS = 350;
  const TAB_SWITCH_FALLBACK_MS = 240;
  const DEACTIVATE_FALLBACK_MS = 350;

  let currentMode = DEFAULT_MODE;
  let destroyed = false;
  let initialized = false;
  let retryCount = 0;
  let retryTimer = null;
  let switchSeq = 0;
  let lastViewKey = "";
  let lastWasSplit = false;
  let tabContainer = null;
  let tabpanels = null;
  let tabboxWrapper = null;
  let reducedMotionMql = null;

  let splitterRef = null;
  let origSetTabsDocShellState = null;
  let hadOwnSetTabsDocShellState = false;

  let splitSwitchRaf1 = null;
  let splitSwitchRaf2 = null;

  const activeAnimations = new Set();
  const pendingCleanups = new Set();
  const deferredDeactivations = new Map();

  function readMode() {
    try {
      const type = Services.prefs.getPrefType(PREF_NAME);
      let raw = DEFAULT_MODE;
      if (type === Services.prefs.PREF_INT) {
        raw = Services.prefs.getIntPref(PREF_NAME);
      } else if (type === Services.prefs.PREF_STRING) {
        raw = parseInt(Services.prefs.getStringPref(PREF_NAME), 10);
      } else {
        return DEFAULT_MODE;
      }
      if (!Number.isInteger(raw) || raw < 0 || raw > 5) {
        return DEFAULT_MODE;
      }
      return raw;
    } catch (e) {
      return DEFAULT_MODE;
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(reducedMotionMql?.matches);
    } catch (e) {
      return false;
    }
  }

  function safeCancelRaf(id) {
    if (id !== null && typeof cancelAnimationFrame === "function") {
      try {
        cancelAnimationFrame(id);
      } catch (e) {}
    }
  }

  function clearSplitSwitchSuppress() {
    safeCancelRaf(splitSwitchRaf1);
    safeCancelRaf(splitSwitchRaf2);
    splitSwitchRaf1 = null;
    splitSwitchRaf2 = null;
    if (tabboxWrapper) {
      try {
        tabboxWrapper.removeAttribute("data-arc-split-switching");
      } catch (e) {}
    }
  }

  function suppressSplitWrapperTransition() {
    if (!tabboxWrapper) {
      tabboxWrapper = document.getElementById("zen-tabbox-wrapper");
    }
    if (!tabboxWrapper) {
      return;
    }
    safeCancelRaf(splitSwitchRaf1);
    safeCancelRaf(splitSwitchRaf2);
    splitSwitchRaf1 = null;
    splitSwitchRaf2 = null;
    try {
      tabboxWrapper.setAttribute("data-arc-split-switching", "true");
    } catch (e) {}
    splitSwitchRaf1 = requestAnimationFrame(() => {
      splitSwitchRaf1 = null;
      if (destroyed) {
        return;
      }
      splitSwitchRaf2 = requestAnimationFrame(() => {
        splitSwitchRaf2 = null;
        if (destroyed || !tabboxWrapper) {
          return;
        }
        try {
          tabboxWrapper.removeAttribute("data-arc-split-switching");
        } catch (e) {}
      });
    });
  }

  function cancelDeferredDeactivation(tab) {
    const cancel = deferredDeactivations.get(tab);
    if (cancel) {
      deferredDeactivations.delete(tab);
      try {
        cancel();
      } catch (e) {}
    }
  }

  function cancelAllDeferredDeactivations() {
    for (const [tab, cancel] of Array.from(deferredDeactivations.entries())) {
      deferredDeactivations.delete(tab);
      try {
        cancel();
      } catch (e) {}
    }
  }

  function scheduleDeactivateDocShell(tab, browser) {
    cancelDeferredDeactivation(tab);

    let done = false;
    let rafId = null;
    let timer = null;
    const sw = window.gBrowser?._switcher;
    let painted = false;
    let switched = !(
      sw &&
      sw.requestedTab &&
      sw.visibleTab !== sw.requestedTab
    );
    const gBrowser = window.gBrowser;

    const removeListeners = () => {
      window.removeEventListener("MozAfterPaint", onAfterPaint);
      if (gBrowser) {
        gBrowser.removeEventListener("TabSwitched", onTabReady);
        gBrowser.removeEventListener("TabSwitchDone", onTabReady);
      }
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (rafId !== null) {
        safeCancelRaf(rafId);
        rafId = null;
      }
    };

    const cleanupEntry = () => {
      if (done) {
        return;
      }
      done = true;
      removeListeners();
      deferredDeactivations.delete(tab);
    };

    const finalizeNow = () => {
      if (done) {
        return;
      }
      done = true;
      removeListeners();
      deferredDeactivations.delete(tab);
      if (
        !destroyed &&
        tab.isConnected &&
        !tab.closing &&
        tab.linkedBrowser === browser &&
        !browser.mDestroyed &&
        !browser.zenModeActive &&
        tab !== window.gBrowser?.selectedTab
      ) {
        try {
          browser.docShellIsActive = false;
        } catch (e) {}
      }
    };

    const maybeCommit = () => {
      if (done || !painted || !switched || rafId !== null) {
        return;
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        finalizeNow();
      });
    };

    const onAfterPaint = () => {
      window.removeEventListener("MozAfterPaint", onAfterPaint);
      painted = true;
      maybeCommit();
    };

    const onTabReady = () => {
      if (gBrowser) {
        gBrowser.removeEventListener("TabSwitched", onTabReady);
        gBrowser.removeEventListener("TabSwitchDone", onTabReady);
      }
      switched = true;
      maybeCommit();
    };

    deferredDeactivations.set(tab, cleanupEntry);
    window.addEventListener("MozAfterPaint", onAfterPaint);
    if (!switched && gBrowser) {
      gBrowser.addEventListener("TabSwitched", onTabReady);
      gBrowser.addEventListener("TabSwitchDone", onTabReady);
    }
    timer = setTimeout(finalizeNow, DEACTIVATE_FALLBACK_MS);
  }

  function ensureSplitterPatch() {
    if (destroyed) {
      return;
    }
    const splitter = window.gZenViewSplitter;
    if (!splitter || splitter === splitterRef) {
      return;
    }
    if (typeof splitter.setTabsDocShellState !== "function") {
      return;
    }
    splitterRef = splitter;
    hadOwnSetTabsDocShellState = Object.prototype.hasOwnProperty.call(
      splitter,
      "setTabsDocShellState",
    );
    origSetTabsDocShellState = splitter.setTabsDocShellState;
    splitter.setTabsDocShellState = function (tabs, active) {
      if (!Array.isArray(tabs)) {
        return origSetTabsDocShellState.call(this, tabs, active);
      }
      if (active) {
        for (const tab of tabs) {
          cancelDeferredDeactivation(tab);
        }
        return origSetTabsDocShellState.call(this, tabs, active);
      }
      for (const tab of tabs) {
        const browser = tab?.linkedBrowser;
        if (!browser) {
          continue;
        }
        try {
          browser.zenModeActive = false;
        } catch (e) {}
        const container = browser.closest?.(".browserSidebarContainer");
        if (container) {
          if (this.onBrowserDragStart) {
            container.removeEventListener("dragstart", this.onBrowserDragStart);
          }
          if (this.onBrowserDragEnd) {
            container.removeEventListener("dragend", this.onBrowserDragEnd);
          }
        }
        if (tab === window.gBrowser?.selectedTab) {
          continue;
        }
        scheduleDeactivateDocShell(tab, browser);
      }
    };
  }

  function getSplitTabsForTab(tab) {
    if (!tab) {
      return [];
    }
    try {
      const data = window.gZenViewSplitter?._data;
      if (data && typeof data.values === "function") {
        for (const group of data.values()) {
          if (Array.isArray(group?.tabs) && group.tabs.includes(tab)) {
            return group.tabs.filter(Boolean);
          }
        }
      }
    } catch (e) {}
    try {
      const splitGroup = tab.group?.hasAttribute?.("split-view-group")
        ? tab.group
        : tab.closest?.("tab-group[split-view-group]");
      if (splitGroup) {
        return Array.from(splitGroup.querySelectorAll(".tabbrowser-tab"));
      }
    } catch (e) {}
    return [];
  }

  function getViewKey(tab, splitTabs) {
    if (!tab) {
      return "";
    }
    if (splitTabs.length > 1) {
      const panels = splitTabs
        .map((t) => t.linkedPanel || "")
        .filter(Boolean)
        .sort()
        .join("|");
      return "split:" + panels;
    }
    return "tab:" + (tab.linkedPanel || "");
  }

  function isGlanceContainer(container) {
    if (!container) {
      return true;
    }
    if (
      container.classList.contains("zen-glance-background") ||
      container.classList.contains("zen-glance-overlay")
    ) {
      return true;
    }
    try {
      return Boolean(container.querySelector(".zen-glance-background"));
    } catch (e) {
      return false;
    }
  }

  function cancelActiveWork() {
    for (const anim of Array.from(activeAnimations)) {
      try {
        anim.cancel();
      } catch (e) {}
    }
    activeAnimations.clear();
    for (const fn of Array.from(pendingCleanups)) {
      try {
        fn();
      } catch (e) {}
    }
    pendingCleanups.clear();
  }

  function getAnimationSpec(mode, container) {
    switch (mode) {
      case 1:
        return {
          target: container,
          keyframes: [{ scale: "0.97" }, { scale: "1" }],
          options: {
            duration: 280,
            easing: "cubic-bezier(0.25, 0.85, 0.35, 1)",
          },
        };
      case 2:
        return {
          target: container,
          keyframes: [{ scale: "0.95" }, { scale: "1" }],
          options: {
            duration: 460,
            easing: "cubic-bezier(0.34, 1.38, 0.64, 1)",
          },
        };
      case 3:
        return {
          target: container,
          keyframes: [
            { scale: "0.975", translate: "0 22px" },
            { scale: "1", translate: "0 0" },
          ],
          options: {
            duration: 340,
            easing: "cubic-bezier(0.22, 1.18, 0.36, 1)",
          },
        };
      case 4:
        return {
          target: container,
          keyframes: [
            { scale: "0.985", opacity: 0 },
            { scale: "1", opacity: 1 },
          ],
          options: {
            duration: 280,
            easing: "cubic-bezier(0.25, 0.85, 0.35, 1)",
          },
        };
      case 5:
        return {
          target:
            container.querySelector(":scope > .browserContainer") || container,
          keyframes: [
            { scale: "1.06", filter: "blur(8px)" },
            { scale: "1", filter: "blur(0px)" },
          ],
          options: {
            duration: 340,
            easing: "cubic-bezier(0.22, 0.85, 0.36, 1)",
          },
        };
      default:
        return null;
    }
  }

  function animateContainers(containers, seq, mode) {
    if (!containers || containers.length === 0) {
      return;
    }
    requestAnimationFrame(() => {
      if (destroyed || seq !== switchSeq) {
        return;
      }
      const specs = [];
      for (const container of containers) {
        if (!container?.isConnected) {
          continue;
        }
        const spec = getAnimationSpec(mode, container);
        if (spec && typeof spec.target?.animate === "function") {
          specs.push(spec);
        }
      }
      if (specs.length === 0) {
        return;
      }
      try {
        if (tabpanels?.isConnected) {
          void tabpanels.getBoundingClientRect();
        }
      } catch (e) {}
      for (const spec of specs) {
        try {
          const anim = spec.target.animate(spec.keyframes, spec.options);
          activeAnimations.add(anim);
          const done = () => activeAnimations.delete(anim);
          anim.onfinish = done;
          anim.oncancel = done;
        } catch (e) {}
      }
    });
  }

  function animateContainer(container, seq, mode) {
    animateContainers([container], seq, mode);
  }

  function isTabWarm(tab) {
    const browser = tab?.linkedBrowser;
    return (
      !browser?.isRemoteBrowser ||
      Boolean(browser.hasLayers) ||
      tab.hasAttribute("pending")
    );
  }

  function schedulePaneAnimation(tab, container, seq, mode) {
    if (destroyed || seq !== switchSeq) {
      return;
    }
    if (isTabWarm(tab)) {
      animateContainer(container, seq, mode);
      return;
    }

    const browser = tab?.linkedBrowser;
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      window.removeEventListener("MozLayerTreeReady", onLayerReady);
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingCleanups.delete(cleanupWait);
    };
    const cleanupWait = () => {
      finish();
    };
    const onLayerReady = (event) => {
      if ((event?.originalTarget || event?.target) !== browser) {
        return;
      }
      finish();
      animateContainer(container, seq, mode);
    };
    pendingCleanups.add(cleanupWait);
    window.addEventListener("MozLayerTreeReady", onLayerReady);
    timer = setTimeout(() => {
      finish();
      animateContainer(container, seq, mode);
    }, LAYER_WAIT_FALLBACK_MS);
  }

  function warmupSplitSiblings(event) {
    if (destroyed) {
      return;
    }
    const target = event?.target;
    if (!target?.closest) {
      return;
    }
    const splitGroup = target.closest("tab-group[split-view-group]");
    if (!splitGroup) {
      return;
    }
    const gBrowser = window.gBrowser;
    if (!gBrowser || typeof gBrowser.warmupTab !== "function") {
      return;
    }
    const selectedTab = gBrowser.selectedTab;
    const tabs = splitGroup.querySelectorAll(".tabbrowser-tab:not([pending])");
    for (const tab of tabs) {
      if (tab === selectedTab) {
        continue;
      }
      try {
        gBrowser.warmupTab(tab);
      } catch (e) {}
    }
  }

  function onTabSelect(event) {
    if (destroyed) {
      return;
    }
    ensureSplitterPatch();
    const tab = event?.target || window.gBrowser?.selectedTab;
    if (!tab) {
      return;
    }
    const splitTabs = getSplitTabsForTab(tab);
    const isSplit = splitTabs.length > 1;
    const viewKey = getViewKey(tab, splitTabs);
    if (viewKey === lastViewKey) {
      return;
    }
    if (isSplit !== lastWasSplit) {
      suppressSplitWrapperTransition();
    }
    lastWasSplit = isSplit;
    lastViewKey = viewKey;

    const seq = ++switchSeq;
    cancelActiveWork();

    const mode = currentMode;
    if (mode === 0 || prefersReducedMotion()) {
      return;
    }

    Promise.resolve().then(() => {
      if (destroyed || seq !== switchSeq) {
        return;
      }
      const tabsToAnimate = isSplit ? splitTabs : [tab];
      const targets = [];
      const seen = new Set();
      for (const t of tabsToAnimate) {
        const container = t?.linkedBrowser?.closest?.(
          ".browserSidebarContainer",
        );
        if (!container || seen.has(container) || isGlanceContainer(container)) {
          continue;
        }
        seen.add(container);
        targets.push({ tab: t, container });
      }
      if (targets.length === 0) {
        return;
      }

      const startAll = () => {
        if (destroyed || seq !== switchSeq) {
          return;
        }
        if (targets.length > 1) {
          const warmContainers = [];
          const coldTargets = [];
          for (const item of targets) {
            if (isTabWarm(item.tab)) {
              warmContainers.push(item.container);
            } else {
              coldTargets.push(item);
            }
          }
          if (warmContainers.length > 0) {
            animateContainers(warmContainers, seq, mode);
          }
          for (const item of coldTargets) {
            schedulePaneAnimation(item.tab, item.container, seq, mode);
          }
          return;
        }
        schedulePaneAnimation(targets[0].tab, targets[0].container, seq, mode);
      };

      const isShown =
        targets.length > 1
          ? targets.some(
              ({ container }) =>
                container.classList.contains("deck-selected") ||
                container.hasAttribute("zen-split"),
            )
          : targets[0].container.classList.contains("deck-selected");
      const sw = window.gBrowser?._switcher;
      const holdingOld = Boolean(
        sw && sw.requestedTab === tab && sw.visibleTab !== tab,
      );

      if (targets.length > 1) {
        if (isShown) {
          startAll();
          return;
        }
      } else if (isShown && !holdingOld) {
        startAll();
        return;
      }

      const gBrowser = window.gBrowser;
      if (!gBrowser) {
        startAll();
        return;
      }
      let settled = false;
      let timer = null;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        gBrowser.removeEventListener("TabSwitched", onTabSwitched);
        gBrowser.removeEventListener("TabSwitchDone", onSwitchDone);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pendingCleanups.delete(cleanupWait);
      };
      const cleanupWait = () => {
        finish();
      };
      const onTabSwitched = (ev) => {
        if (ev?.detail?.tab && ev.detail.tab !== tab) {
          return;
        }
        finish();
        startAll();
      };
      const onSwitchDone = () => {
        finish();
        startAll();
      };
      pendingCleanups.add(cleanupWait);
      gBrowser.addEventListener("TabSwitched", onTabSwitched);
      gBrowser.addEventListener("TabSwitchDone", onSwitchDone);
      timer = setTimeout(() => {
        finish();
        startAll();
      }, TAB_SWITCH_FALLBACK_MS);
    });
  }

  const prefObserver = {
    observe(subject, topic, data) {
      if (destroyed || topic !== "nsPref:changed" || data !== PREF_NAME) {
        return;
      }
      currentMode = readMode();
      if (currentMode === 0) {
        ++switchSeq;
        cancelActiveWork();
      }
    },
  };

  function onReducedMotionChange() {
    if (prefersReducedMotion()) {
      ++switchSeq;
      cancelActiveWork();
    }
  }

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    ++switchSeq;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    clearSplitSwitchSuppress();
    cancelActiveWork();
    cancelAllDeferredDeactivations();
    if (splitterRef && origSetTabsDocShellState) {
      try {
        if (hadOwnSetTabsDocShellState) {
          splitterRef.setTabsDocShellState = origSetTabsDocShellState;
        } else {
          delete splitterRef.setTabsDocShellState;
        }
      } catch (e) {}
      splitterRef = null;
      origSetTabsDocShellState = null;
      hadOwnSetTabsDocShellState = false;
    }
    if (initialized) {
      try {
        Services.prefs.removeObserver(PREF_NAME, prefObserver);
      } catch (e) {}
      try {
        reducedMotionMql?.removeEventListener?.(
          "change",
          onReducedMotionChange,
        );
      } catch (e) {}
      tabContainer?.removeEventListener("TabSelect", onTabSelect);
      tabContainer?.removeEventListener("mouseover", warmupSplitSiblings);
      tabContainer?.removeEventListener("focusin", warmupSplitSiblings);
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (
      document.documentElement?.getAttribute("windowtype") !==
      "navigator:browser"
    ) {
      return;
    }
    tabContainer = window.gBrowser?.tabContainer || null;
    tabpanels = document.getElementById("tabbrowser-tabpanels");
    tabboxWrapper = document.getElementById("zen-tabbox-wrapper");
    if (!tabContainer || !tabpanels) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }
    initialized = true;
    currentMode = readMode();
    try {
      reducedMotionMql = window.matchMedia("(prefers-reduced-motion: reduce)");
      reducedMotionMql.addEventListener("change", onReducedMotionChange);
    } catch (e) {}
    try {
      Services.prefs.addObserver(PREF_NAME, prefObserver);
    } catch (e) {}

    ensureSplitterPatch();

    const selected = window.gBrowser?.selectedTab;
    if (selected) {
      const splitTabs = getSplitTabsForTab(selected);
      lastWasSplit = splitTabs.length > 1;
      lastViewKey = getViewKey(selected, splitTabs);
    }

    tabContainer.addEventListener("TabSelect", onTabSelect);
    tabContainer.addEventListener("mouseover", warmupSplitSiblings, {
      passive: true,
    });
    tabContainer.addEventListener("focusin", warmupSplitSiblings, {
      passive: true,
    });
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 12: Arc Menu Button Placement in Multiple Toolbar Mode
   --------------------------------------------------------------------------
   In Multiple Toolbar Mode (:root:not([zen-single-toolbar="true"])), controls
   placement of #PanelUI-button (the Arc application menu button) via
   `arc-panelui-button-placement`:
     - 0 ("Left", default): directly on the left side of
       #zen-toggle-compact-mode inside #zen-sidebar-top-buttons so it stays
       anchored next to the compact mode toggle in both normal and compact
       states.
     - 1 ("Right"): restores #PanelUI-button to its native right-side position
       inside #nav-bar (before window controls / post-tabs spacer).
   Defers to Zen in Single Toolbar Mode and restores to #nav-bar during
   Customize Toolbar mode.
   ========================================================================== */
(function () {
  const PLACEMENT_PREF = "arc-panelui-button-placement";
  const DEFAULT_PLACEMENT = "left";

  let destroyed = false;
  let initialized = false;
  let retryCount = 0;
  let retryTimer = null;
  let syncScheduled = false;
  let movedByArc = false;
  let rootObserver = null;
  let navBarObserver = null;
  let topTargetObserver = null;

  function readPlacement() {
    try {
      const type = Services.prefs.getPrefType(PLACEMENT_PREF);
      if (type === Services.prefs.PREF_INT) {
        return Services.prefs.getIntPref(PLACEMENT_PREF, 0) === 1
          ? "right"
          : "left";
      }
      if (type === Services.prefs.PREF_STRING) {
        const s = Services.prefs.getStringPref(PLACEMENT_PREF, "")
          .trim()
          .toLowerCase();
        if (s === "right" || s === "1") {
          return "right";
        }
        if (s === "left" || s === "0") {
          return "left";
        }
      }
    } catch (e) {}
    return DEFAULT_PLACEMENT;
  }

  function restoreToNavBar(panelUI, navBar) {
    const postSpacer = navBar.querySelector(
      ':scope > .titlebar-spacer[type="post-tabs"]',
    );
    const privateIndicator = navBar.querySelector(
      ":scope > .private-browsing-indicator-with-label, :scope > .private-browsing-indicator-button",
    );
    const windowControls = navBar.querySelector(
      ":scope > .titlebar-buttonbox-container",
    );
    const overflowBtn = document.getElementById("nav-bar-overflow-button");

    let anchor = null;
    if (postSpacer && postSpacer.parentElement === navBar) {
      anchor = postSpacer;
    } else if (privateIndicator && privateIndicator.parentElement === navBar) {
      anchor = privateIndicator;
    } else if (windowControls && windowControls.parentElement === navBar) {
      anchor = windowControls;
    }

    if (anchor) {
      if (
        panelUI.parentElement !== navBar ||
        panelUI.nextElementSibling !== anchor
      ) {
        navBar.insertBefore(panelUI, anchor);
      }
    } else if (overflowBtn && overflowBtn.parentElement === navBar) {
      if (
        panelUI.parentElement !== navBar ||
        overflowBtn.nextElementSibling !== panelUI
      ) {
        navBar.insertBefore(panelUI, overflowBtn.nextElementSibling);
      }
    } else if (panelUI.parentElement !== navBar) {
      navBar.appendChild(panelUI);
    }

    panelUI.removeAttribute("overflows");
    movedByArc = false;
  }

  function syncPlacement() {
    syncScheduled = false;
    if (destroyed) {
      return;
    }
    const root = document.documentElement;
    const panelUI = document.getElementById("PanelUI-button");
    const navBar = document.getElementById("nav-bar");
    const topTarget = document.getElementById(
      "zen-sidebar-top-buttons-customization-target",
    );
    if (!root || !panelUI || !navBar || !topTarget) {
      return;
    }

    // Single Toolbar Mode is already managed by ZenVerticalTabsManager
    if (root.hasAttribute("zen-single-toolbar")) {
      movedByArc = false;
      return;
    }

    // Restore to #nav-bar while Customize Toolbar is open so CustomizableUI
    // does not encounter a non-removable item inside top-buttons
    if (root.hasAttribute("customizing")) {
      if (movedByArc && panelUI.parentElement !== navBar) {
        restoreToNavBar(panelUI, navBar);
      }
      return;
    }

    // Right placement: keep/restore #PanelUI-button in its native #nav-bar slot
    if (readPlacement() === "right") {
      const topButtons = document.getElementById("zen-sidebar-top-buttons");
      if (
        movedByArc ||
        topTarget.contains(panelUI) ||
        topButtons?.contains(panelUI)
      ) {
        restoreToNavBar(panelUI, navBar);
      }
      return;
    }

    const compactBtn = document.getElementById("zen-toggle-compact-mode");
    let desiredParent = topTarget;
    let desiredNext = topTarget.firstElementChild;

    if (compactBtn && topTarget.contains(compactBtn)) {
      desiredParent = compactBtn.parentElement;
      desiredNext = compactBtn;
    } else if (compactBtn && navBar.contains(compactBtn)) {
      desiredParent = compactBtn.parentElement;
      desiredNext = compactBtn;
    }

    const alreadyPlaced =
      desiredNext === panelUI
        ? panelUI.parentElement === desiredParent
        : panelUI.parentElement === desiredParent &&
          panelUI.nextElementSibling === desiredNext;

    if (!alreadyPlaced) {
      if (desiredNext && desiredNext.parentElement === desiredParent) {
        desiredParent.insertBefore(panelUI, desiredNext);
      } else {
        desiredParent.prepend(panelUI);
      }
    }
    if (panelUI.getAttribute("overflows") !== "false") {
      panelUI.setAttribute("overflows", "false");
    }
    movedByArc = true;
  }

  function scheduleSync() {
    if (destroyed || syncScheduled) {
      return;
    }
    syncScheduled = true;
    Promise.resolve().then(syncPlacement);
  }

  const prefObserver = {
    observe(_subject, topic, data) {
      if (destroyed || topic !== "nsPref:changed") {
        return;
      }
      if (data === PLACEMENT_PREF) {
        scheduleSync();
      }
    },
  };

  const cuiListener = {
    onWidgetAdded: scheduleSync,
    onWidgetMoved: scheduleSync,
    onWidgetRemoved: scheduleSync,
    onAreaNodeRegistered: scheduleSync,
    onCustomizeStart: scheduleSync,
    onCustomizeEnd: scheduleSync,
  };

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (rootObserver) {
      rootObserver.disconnect();
      rootObserver = null;
    }
    if (navBarObserver) {
      navBarObserver.disconnect();
      navBarObserver = null;
    }
    if (topTargetObserver) {
      topTargetObserver.disconnect();
      topTargetObserver = null;
    }
    if (initialized) {
      try {
        Services.prefs.removeObserver(PLACEMENT_PREF, prefObserver);
      } catch (e) {}
      window.removeEventListener("ZenCompactMode:LayoutUpdate", scheduleSync);
      window.removeEventListener("aftercustomization", scheduleSync);
      try {
        window.CustomizableUI?.removeListener?.(cuiListener);
      } catch (e) {}
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (
      document.documentElement?.getAttribute("windowtype") !==
      "navigator:browser"
    ) {
      return;
    }
    const panelUI = document.getElementById("PanelUI-button");
    const navBar = document.getElementById("nav-bar");
    const topTarget = document.getElementById(
      "zen-sidebar-top-buttons-customization-target",
    );
    if (!panelUI || !navBar || !topTarget) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }

    initialized = true;

    try {
      Services.prefs.addObserver(PLACEMENT_PREF, prefObserver);
    } catch (e) {}

    rootObserver = new MutationObserver(scheduleSync);
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "zen-single-toolbar",
        "zen-compact-mode",
        "zen-sidebar-expanded",
        "zen-right-side",
        "customizing",
      ],
    });

    navBarObserver = new MutationObserver(scheduleSync);
    navBarObserver.observe(navBar, { childList: true });

    topTargetObserver = new MutationObserver(scheduleSync);
    topTargetObserver.observe(topTarget, { childList: true });

    window.addEventListener("ZenCompactMode:LayoutUpdate", scheduleSync);
    window.addEventListener("aftercustomization", scheduleSync);
    try {
      window.CustomizableUI?.addListener?.(cuiListener);
    } catch (e) {}

    syncPlacement();
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();

/* ==========================================================================
   MODULE 13: URL Bar Suggestion Background Modes & Border Glow
   --------------------------------------------------------------------------
   Applies selectable backgrounds and optional 6-mode regular/pinned-tab
   border glow to selected/hovered URL Bar suggestion rows in `#urlbar-results`.
   Controlled live via:
     - `arc-urlbar-suggestion-bg`             (0-2 dropdown, default 0)
         0: Essential-like (blurred favicon gradient + frosted glass veil)
         1: Favicon's main color (light-dark: lightest vivid in light mode,
            darkest vivid in dark mode)
         2: Theme color (var(--zen-primary-color))
     - `arc-urlbar-suggestion-bg-opacity`     (0-1 string, default 0.75; mode 0 only)
     - `arc-urlbar-suggestion-glow`           (0-6 dropdown, default 6; mode 0 only)
     - `arc-urlbar-suggestion-glow-opacity`   (0-1 string, default 0.5; mode 0 only)
     - `arc-urlbar-suggestion-glow-spread`    (0-2 string, default 0.75; mode 0 only)
   ========================================================================== */
(function () {
  "use strict";

  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const BG_MODE_PREF = "arc-urlbar-suggestion-bg";
  const LEGACY_ENABLED_PREF = "arc-urlbar-suggestion-essential-bg";
  const BG_OPACITY_PREF = "arc-urlbar-suggestion-bg-opacity";
  const GLOW_MODE_PREF = "arc-urlbar-suggestion-glow";
  const GLOW_OPACITY_PREF = "arc-urlbar-suggestion-glow-opacity";
  const GLOW_SPREAD_PREF = "arc-urlbar-suggestion-glow-spread";
  const OBSERVED_PREFS = [
    BG_MODE_PREF,
    LEGACY_ENABLED_PREF,
    BG_OPACITY_PREF,
    GLOW_MODE_PREF,
    GLOW_OPACITY_PREF,
    GLOW_SPREAD_PREF,
  ];

  const ATTR_ROOT_BG_MODE = "arc-urlbar-bg-mode";
  const ATTR_GLOW_MODE = "arc-urlbar-glow";
  const ATTR_HAS_ICON = "arc-has-urlbar-icon";
  const ATTR_HAS_COLOR = "arc-has-urlbar-color";
  const VAR_BG_OPACITY = "--arc-urlbar-suggestion-bg-opacity";
  const VAR_GLOW_OPACITY = "--arc-urlbar-glow-opacity";
  const VAR_GLOW_SPREAD = "--arc-urlbar-glow-spread";
  const VAR_ROW_ICON = "--arc-urlbar-row-icon";
  const VAR_ROW_COLOR = "--arc-urlbar-row-color";
  const BG_CLASS = "arc-urlbar-bg";
  const SHEEN_CLASS = "arc-urlbar-sheen";
  const GLOW_CLASS = "arc-urlbar-glow";
  const RING_CLASS = "arc-urlbar-glow-ring";

  const DEFAULT_BG_MODE = 0;
  const MAX_BG_MODE = 2;
  const DEFAULT_BG_OPACITY = 0.75;
  const DEFAULT_GLOW_MODE = 6;
  const DEFAULT_GLOW_OPACITY = 0.5;
  const DEFAULT_GLOW_SPREAD = 0.75;
  const MAX_GLOW_MODE = 6;
  const SAMPLE_SIZE = 24;
  const MAX_COLOR_CACHE = 256;

  let bgMode = DEFAULT_BG_MODE;
  let bgOpacity = DEFAULT_BG_OPACITY;
  let glowMode = DEFAULT_GLOW_MODE;
  let glowOpacity = DEFAULT_GLOW_OPACITY;
  let glowSpread = DEFAULT_GLOW_SPREAD;

  let destroyed = false;
  let initialized = false;
  let retryCount = 0;
  let retryTimer = null;
  let syncScheduled = false;
  let resultsEl = null;
  let resultsObserver = null;
  let sampleCanvas = null;
  let sampleCtx = null;
  const colorCache = new Map();

  function readBool(prefName, fallback) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      if (type === Services.prefs.PREF_BOOL) {
        return Services.prefs.getBoolPref(prefName, fallback);
      }
      if (type === Services.prefs.PREF_INT) {
        return Services.prefs.getIntPref(prefName, fallback ? 1 : 0) !== 0;
      }
      if (type === Services.prefs.PREF_STRING) {
        const s = Services.prefs.getStringPref(prefName, "").trim().toLowerCase();
        if (s === "true" || s === "1") return true;
        if (s === "false" || s === "0") return false;
      }
    } catch (e) {}
    return fallback;
  }

  function readIntRange(prefName, fallback, min, max) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      let raw = fallback;
      if (type === Services.prefs.PREF_INT) {
        raw = Services.prefs.getIntPref(prefName, fallback);
      } else if (type === Services.prefs.PREF_STRING) {
        raw = Number.parseInt(
          Services.prefs.getStringPref(prefName, String(fallback)),
          10,
        );
      } else {
        return fallback;
      }
      if (!Number.isInteger(raw) || raw < min || raw > max) {
        return fallback;
      }
      return raw;
    } catch (e) {
      return fallback;
    }
  }

  function readBgMode() {
    try {
      const type = Services.prefs.getPrefType(BG_MODE_PREF);
      if (type !== Services.prefs.PREF_INVALID) {
        return readIntRange(BG_MODE_PREF, DEFAULT_BG_MODE, 0, MAX_BG_MODE);
      }
      const legacyType = Services.prefs.getPrefType(LEGACY_ENABLED_PREF);
      if (legacyType !== Services.prefs.PREF_INVALID) {
        return readBool(LEGACY_ENABLED_PREF, true) ? 0 : 2;
      }
    } catch (e) {}
    return DEFAULT_BG_MODE;
  }

  function readNumber(prefName, fallback, min, max) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      let raw;
      if (type === Services.prefs.PREF_STRING) {
        raw = Number.parseFloat(Services.prefs.getStringPref(prefName, ""));
      } else if (type === Services.prefs.PREF_INT) {
        raw = Services.prefs.getIntPref(prefName);
      } else {
        return fallback;
      }
      if (!Number.isFinite(raw)) {
        return fallback;
      }
      return Math.min(max, Math.max(min, raw));
    } catch (e) {
      return fallback;
    }
  }

  function toCssIconUrl(rawSrc) {
    if (typeof rawSrc !== "string") {
      return null;
    }
    const trimmed = rawSrc.trim();
    if (!trimmed || /[\r\n]/.test(trimmed)) {
      return null;
    }
    const lower = trimmed.toLowerCase();
    // Skip generic monochrome Firefox/Zen UI icons (search glass, default globe, etc.)
    if (
      lower.startsWith("chrome://global/skin/") ||
      lower.startsWith("chrome://browser/skin/") ||
      lower.startsWith("about:") ||
      lower.startsWith("javascript:")
    ) {
      return null;
    }
    if (
      !lower.startsWith("page-icon:") &&
      !lower.startsWith("moz-anno:") &&
      !lower.startsWith("data:image/") &&
      !lower.startsWith("https://") &&
      !lower.startsWith("http://") &&
      !lower.startsWith("moz-extension://") &&
      !lower.startsWith("resource://") &&
      !lower.startsWith("blob:") &&
      !lower.startsWith("chrome://branding/")
    ) {
      return null;
    }
    const escaped = trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `url("${escaped}")`;
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) {
      return [0, 0, l];
    }
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) {
      h = (g - b) / d + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    return [h * 60, s, l];
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) {
      r = c;
      g = x;
    } else if (h < 120) {
      r = x;
      g = c;
    } else if (h < 180) {
      g = c;
      b = x;
    } else if (h < 240) {
      g = x;
      b = c;
    } else if (h < 300) {
      r = x;
      b = c;
    } else {
      r = c;
      b = x;
    }
    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255),
    ];
  }

  function extractVividColorPairFromPixels(data) {
    if (!data || data.length < 4) {
      return null;
    }
    const BUCKET_COUNT = 24;
    const buckets = Array.from({ length: BUCKET_COUNT }, () => ({
      weight: 0,
      satSum: 0,
      lumSum: 0,
      darkWeight: 0,
      darkCosSum: 0,
      darkSinSum: 0,
      darkSatSum: 0,
      darkLightSum: 0,
      lightWeight: 0,
      lightCosSum: 0,
      lightSinSum: 0,
      lightSatSum: 0,
      lightLightSum: 0,
    }));

    let vividCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 140) {
        continue;
      }
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);
      if (s < 0.18 || l > 0.92 || l < 0.06) {
        continue;
      }
      vividCount += 1;
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const idx = Math.floor(h / 15) % BUCKET_COUNT;
      const w = a / 255;
      const dw = w * (0.4 + 0.6 * s) * (1.15 - Math.min(0.95, lum));
      const lw = w * (0.4 + 0.6 * s) * (0.2 + 0.95 * Math.min(0.95, lum));
      const rad = (h * Math.PI) / 180;
      const cosH = Math.cos(rad);
      const sinH = Math.sin(rad);
      const bucket = buckets[idx];
      bucket.weight += w;
      bucket.satSum += s * w;
      bucket.lumSum += lum * w;
      bucket.darkWeight += dw;
      bucket.darkCosSum += cosH * dw;
      bucket.darkSinSum += sinH * dw;
      bucket.darkSatSum += s * dw;
      bucket.darkLightSum += l * dw;
      bucket.lightWeight += lw;
      bucket.lightCosSum += cosH * lw;
      bucket.lightSinSum += sinH * lw;
      bucket.lightSatSum += s * lw;
      bucket.lightLightSum += l * lw;
    }

    if (vividCount < 4) {
      return null;
    }

    const smooth = new Array(BUCKET_COUNT);
    let maxSmooth = 0;
    for (let i = 0; i < BUCKET_COUNT; i += 1) {
      const prev = buckets[(i + BUCKET_COUNT - 1) % BUCKET_COUNT].weight;
      const next = buckets[(i + 1) % BUCKET_COUNT].weight;
      const val = buckets[i].weight + 0.22 * (prev + next);
      smooth[i] = val;
      if (val > maxSmooth) {
        maxSmooth = val;
      }
    }
    if (maxSmooth <= 0) {
      return null;
    }

    let bestDarkBucket = null;
    let bestDarkScore = -1;
    let bestLightBucket = null;
    let bestLightScore = -1;
    const threshold = maxSmooth * 0.42;

    for (let i = 0; i < BUCKET_COUNT; i += 1) {
      const bucket = buckets[i];
      if (
        bucket.weight <= 0 ||
        bucket.darkWeight <= 0 ||
        bucket.lightWeight <= 0 ||
        smooth[i] < threshold
      ) {
        continue;
      }
      const dominance = Math.pow(smooth[i] / maxSmooth, 0.75);
      const avgSat = bucket.satSum / bucket.weight;
      const avgLum = bucket.lumSum / bucket.weight;
      const vividFactor = 0.55 + 0.45 * avgSat;

      const darkness = Math.pow(1 - Math.min(0.92, avgLum), 1.5);
      const darkScore = dominance * vividFactor * (0.2 + 0.8 * darkness);
      if (darkScore > bestDarkScore) {
        bestDarkScore = darkScore;
        bestDarkBucket = bucket;
      }

      const lightness = Math.pow(Math.min(0.95, avgLum), 1.5);
      const lightScore = dominance * vividFactor * (0.2 + 0.8 * lightness);
      if (lightScore > bestLightScore) {
        bestLightScore = lightScore;
        bestLightBucket = bucket;
      }
    }

    if (!bestDarkBucket || !bestLightBucket) {
      return null;
    }

    // Dark-mode color: darkest vivid main hue
    const darkHue =
      ((Math.atan2(bestDarkBucket.darkSinSum, bestDarkBucket.darkCosSum) *
        180) /
        Math.PI +
        360) %
      360;
    const rawDarkSat = bestDarkBucket.darkSatSum / bestDarkBucket.darkWeight;
    const rawDarkL = bestDarkBucket.darkLightSum / bestDarkBucket.darkWeight;
    const darkSat = Math.max(0.55, Math.min(0.92, rawDarkSat * 1.12));
    let darkMinL = 0.18;
    let darkMaxL = 0.28;
    if (darkHue >= 215 && darkHue <= 285) {
      darkMinL = 0.2;
      darkMaxL = 0.34;
    } else if (darkHue >= 45 && darkHue <= 195) {
      darkMinL = 0.16;
      darkMaxL = 0.24;
    }
    const darkL = Math.max(darkMinL, Math.min(darkMaxL, rawDarkL * 0.62));
    const [dr, dg, db] = hslToRgb(darkHue, darkSat, darkL);

    // Light-mode color: lightest vivid main hue
    const lightHue =
      ((Math.atan2(bestLightBucket.lightSinSum, bestLightBucket.lightCosSum) *
        180) /
        Math.PI +
        360) %
      360;
    const rawLightSat =
      bestLightBucket.lightSatSum / bestLightBucket.lightWeight;
    const rawLightL =
      bestLightBucket.lightLightSum / bestLightBucket.lightWeight;
    const lightSat = Math.max(0.68, Math.min(0.95, rawLightSat * 1.15));
    let lightMinL = 0.68;
    let lightMaxL = 0.77;
    if (lightHue >= 215 && lightHue <= 285) {
      lightMinL = 0.72;
      lightMaxL = 0.8;
    } else if (lightHue >= 42 && lightHue <= 195) {
      lightMinL = 0.64;
      lightMaxL = 0.74;
    }
    const lightL = Math.max(
      lightMinL,
      Math.min(lightMaxL, 0.42 + rawLightL * 0.45),
    );
    const [lr, lg, lb] = hslToRgb(lightHue, lightSat, lightL);

    return `light-dark(rgb(${lr}, ${lg}, ${lb}), rgb(${dr}, ${dg}, ${db}))`;
  }

  function setCachedColor(key, value) {
    if (colorCache.size >= MAX_COLOR_CACHE) {
      const oldestKey = colorCache.keys().next().value;
      if (oldestKey !== undefined) {
        colorCache.delete(oldestKey);
      }
    }
    colorCache.set(key, value);
  }

  function getSampleContext() {
    if (sampleCtx) {
      return sampleCtx;
    }
    try {
      sampleCanvas = document.createElementNS(XHTML_NS, "canvas");
      sampleCanvas.width = SAMPLE_SIZE;
      sampleCanvas.height = SAMPLE_SIZE;
      sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    } catch (e) {
      sampleCtx = null;
    }
    return sampleCtx;
  }

  function extractFaviconMainColor(favicon, cacheKey, row) {
    if (!favicon || !cacheKey) {
      return null;
    }
    if (colorCache.has(cacheKey)) {
      return colorCache.get(cacheKey);
    }
    const resolvedSrc = favicon.src || cacheKey;
    const staleRecycled = Boolean(
      favicon.currentSrc && favicon.currentSrc !== resolvedSrc,
    );
    if (
      staleRecycled ||
      !favicon.complete ||
      favicon.naturalWidth === 0 ||
      favicon.naturalHeight === 0
    ) {
      if (favicon._arcPendingColorSrc !== cacheKey) {
        favicon._arcPendingColorSrc = cacheKey;
        favicon.addEventListener(
          "load",
          () => {
            if (destroyed || favicon._arcPendingColorSrc !== cacheKey) {
              return;
            }
            delete favicon._arcPendingColorSrc;
            syncRow(row);
          },
          { once: true },
        );
      }
      return null;
    }
    const ctx = getSampleContext();
    if (!ctx) {
      return null;
    }
    try {
      ctx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      ctx.drawImage(favicon, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const imageData = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      const color = extractVividColorPairFromPixels(imageData.data);
      setCachedColor(cacheKey, color);
      return color;
    } catch (e) {
      return null;
    }
  }

  function isHelperNode(node) {
    if (!node || node.nodeType !== 1) {
      return false;
    }
    const cl = node.classList;
    return Boolean(
      cl &&
        (cl.contains(BG_CLASS) ||
          cl.contains(SHEEN_CLASS) ||
          cl.contains(GLOW_CLASS) ||
          cl.contains(RING_CLASS)),
    );
  }

  function clearRowColor(row) {
    if (!row) {
      return;
    }
    if (row.hasAttribute(ATTR_HAS_COLOR)) {
      row.removeAttribute(ATTR_HAS_COLOR);
    }
    if (row._arcUrlbarColor !== undefined) {
      row.style.removeProperty(VAR_ROW_COLOR);
      delete row._arcUrlbarColor;
    }
  }

  function clearRow(row, removeNodes) {
    if (!row) {
      return;
    }
    if (row.hasAttribute(ATTR_HAS_ICON)) {
      row.removeAttribute(ATTR_HAS_ICON);
    }
    if (row._arcUrlbarIcon !== undefined) {
      row.style.removeProperty(VAR_ROW_ICON);
      delete row._arcUrlbarIcon;
    }
    clearRowColor(row);
    if (removeNodes) {
      row.querySelector(`:scope > .${BG_CLASS}`)?.remove();
      row.querySelector(`:scope > .${GLOW_CLASS}`)?.remove();
    }
  }

  function ensureRowHosts(row, wantGlow) {
    let bg = row.querySelector(`:scope > .${BG_CLASS}`);
    if (!bg) {
      bg = document.createElementNS(XHTML_NS, "span");
      bg.className = BG_CLASS;
      bg.setAttribute("aria-hidden", "true");
      const sheen = document.createElementNS(XHTML_NS, "span");
      sheen.className = SHEEN_CLASS;
      sheen.setAttribute("aria-hidden", "true");
      bg.appendChild(sheen);
      row.prepend(bg);
    } else if (!bg.querySelector(`:scope > .${SHEEN_CLASS}`)) {
      const sheen = document.createElementNS(XHTML_NS, "span");
      sheen.className = SHEEN_CLASS;
      sheen.setAttribute("aria-hidden", "true");
      bg.appendChild(sheen);
    }
    let glow = row.querySelector(`:scope > .${GLOW_CLASS}`);
    if (wantGlow) {
      if (!glow) {
        glow = document.createElementNS(XHTML_NS, "span");
        glow.className = GLOW_CLASS;
        glow.setAttribute("aria-hidden", "true");
        const ring = document.createElementNS(XHTML_NS, "span");
        ring.className = RING_CLASS;
        ring.setAttribute("aria-hidden", "true");
        glow.appendChild(ring);
        if (bg.parentNode === row) {
          bg.after(glow);
        } else {
          row.prepend(glow);
        }
      }
    } else if (glow) {
      glow.remove();
    }
  }

  function syncRow(row) {
    if (!row || !row.classList?.contains("urlbarView-row")) {
      return;
    }
    const favicon = row.querySelector(".urlbarView-favicon");
    const rawSrc = favicon?.getAttribute("src") || favicon?.currentSrc || "";
    const cssUrl = toCssIconUrl(rawSrc);

    ensureRowHosts(row, Boolean(bgMode === 0 && cssUrl && glowMode > 0));

    if (cssUrl) {
      if (row._arcUrlbarIcon !== cssUrl) {
        row._arcUrlbarIcon = cssUrl;
        row.style.setProperty(VAR_ROW_ICON, cssUrl);
      }
      if (row.getAttribute(ATTR_HAS_ICON) !== "true") {
        row.setAttribute(ATTR_HAS_ICON, "true");
      }
      if (bgMode === 1) {
        const mainColor = extractFaviconMainColor(favicon, rawSrc.trim(), row);
        if (mainColor) {
          if (row._arcUrlbarColor !== mainColor) {
            row._arcUrlbarColor = mainColor;
            row.style.setProperty(VAR_ROW_COLOR, mainColor);
          }
          if (row.getAttribute(ATTR_HAS_COLOR) !== "true") {
            row.setAttribute(ATTR_HAS_COLOR, "true");
          }
        } else {
          clearRowColor(row);
        }
      } else {
        clearRowColor(row);
      }
    } else {
      if (row.hasAttribute(ATTR_HAS_ICON)) {
        row.removeAttribute(ATTR_HAS_ICON);
      }
      if (row._arcUrlbarIcon !== undefined) {
        row.style.removeProperty(VAR_ROW_ICON);
        delete row._arcUrlbarIcon;
      }
      clearRowColor(row);
    }
  }

  function syncAllRows() {
    syncScheduled = false;
    if (destroyed || !resultsEl) {
      return;
    }
    const rows = resultsEl.querySelectorAll(":scope > .urlbarView-row");
    for (const row of rows) {
      syncRow(row);
    }
  }

  function scheduleSync() {
    if (destroyed || syncScheduled) {
      return;
    }
    syncScheduled = true;
    Promise.resolve().then(syncAllRows);
  }

  function disconnectObserver() {
    if (resultsObserver) {
      resultsObserver.disconnect();
      resultsObserver = null;
    }
  }

  function cleanupAllRows() {
    if (!resultsEl) {
      return;
    }
    resultsEl.removeAttribute(ATTR_GLOW_MODE);
    resultsEl.style.removeProperty(VAR_BG_OPACITY);
    resultsEl.style.removeProperty(VAR_GLOW_OPACITY);
    resultsEl.style.removeProperty(VAR_GLOW_SPREAD);
    for (const row of resultsEl.querySelectorAll(":scope > .urlbarView-row")) {
      clearRow(row, true);
    }
  }

  function ensureObserver() {
    if (destroyed || !resultsEl || resultsObserver) {
      return;
    }
    resultsObserver = new MutationObserver((records) => {
      if (destroyed) {
        return;
      }
      for (const rec of records) {
        if (rec.type === "childList") {
          const allHelpers =
            Array.from(rec.addedNodes).every(isHelperNode) &&
            Array.from(rec.removedNodes).every(isHelperNode);
          if (allHelpers) {
            continue;
          }
          scheduleSync();
          return;
        }
        if (rec.type === "attributes" && !isHelperNode(rec.target)) {
          scheduleSync();
          return;
        }
      }
    });
    resultsObserver.observe(resultsEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "selected"],
    });
  }

  function refreshAll() {
    if (destroyed) {
      return;
    }
    bgMode = readBgMode();
    bgOpacity = readNumber(BG_OPACITY_PREF, DEFAULT_BG_OPACITY, 0, 1);
    glowMode = readIntRange(GLOW_MODE_PREF, DEFAULT_GLOW_MODE, 0, MAX_GLOW_MODE);
    glowOpacity = readNumber(GLOW_OPACITY_PREF, DEFAULT_GLOW_OPACITY, 0, 1);
    glowSpread = readNumber(GLOW_SPREAD_PREF, DEFAULT_GLOW_SPREAD, 0, 2);

    const root = document.documentElement;
    if (root) {
      root.setAttribute(ATTR_ROOT_BG_MODE, String(bgMode));
      root.removeAttribute("arc-urlbar-essential-bg");
    }

    if (!resultsEl) {
      resultsEl = document.getElementById("urlbar-results");
    }
    if (!resultsEl) {
      return;
    }

    if (bgMode === 0) {
      resultsEl.style.setProperty(VAR_BG_OPACITY, String(bgOpacity));
      resultsEl.style.setProperty(VAR_GLOW_OPACITY, String(glowOpacity));
      resultsEl.style.setProperty(VAR_GLOW_SPREAD, String(glowSpread));
      if (glowMode > 0) {
        resultsEl.setAttribute(ATTR_GLOW_MODE, String(glowMode));
      } else {
        resultsEl.removeAttribute(ATTR_GLOW_MODE);
      }
    } else {
      resultsEl.removeAttribute(ATTR_GLOW_MODE);
      resultsEl.style.removeProperty(VAR_BG_OPACITY);
      resultsEl.style.removeProperty(VAR_GLOW_OPACITY);
      resultsEl.style.removeProperty(VAR_GLOW_SPREAD);
    }

    ensureObserver();
    syncAllRows();
  }

  const prefObserver = {
    observe(_subject, topic, data) {
      if (destroyed || topic !== "nsPref:changed") {
        return;
      }
      if (OBSERVED_PREFS.includes(data)) {
        refreshAll();
      }
    },
  };

  function cleanup() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    disconnectObserver();
    cleanupAllRows();
    colorCache.clear();
    sampleCanvas = null;
    sampleCtx = null;
    try {
      document.documentElement?.removeAttribute(ATTR_ROOT_BG_MODE);
      document.documentElement?.removeAttribute("arc-urlbar-essential-bg");
    } catch (e) {}
    if (initialized) {
      for (const pref of OBSERVED_PREFS) {
        try {
          Services.prefs.removeObserver(pref, prefObserver);
        } catch (e) {}
      }
    }
  }

  function init() {
    if (destroyed || initialized) {
      return;
    }
    if (
      document.documentElement?.getAttribute("windowtype") !==
      "navigator:browser"
    ) {
      return;
    }
    resultsEl = document.getElementById("urlbar-results");
    if (!resultsEl) {
      if (retryCount < 20) {
        retryCount += 1;
        retryTimer = setTimeout(init, 250);
      }
      return;
    }
    initialized = true;
    for (const pref of OBSERVED_PREFS) {
      try {
        Services.prefs.addObserver(pref, prefObserver);
      } catch (e) {}
    }
    refreshAll();
  }

  window.addEventListener("unload", cleanup, { once: true });
  if (document.readyState === "complete") {
    init();
  } else {
    window.addEventListener("load", init, { once: true });
  }
})();
