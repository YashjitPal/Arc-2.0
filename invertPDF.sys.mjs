/**
 * @file JSWindowActor for inverting PDF Viewer colors and synchronizing Arc preferences.
 */

export class InvertPDFActorChild extends JSWindowActorChild {
  static ACTOR_VERSION = 7;

  static config = {
    filter: "invert(98%) hue-rotate(176.4deg)",
    highlightColors: {
      yellow: "hsl(64, 70%, 50%)",
      green: "hsl(156.6, 100%, 66.3%)",
      blue: "hsl(189.4, 100%, 75.1%)",
      pink: "hsl(300, 70%, 85%)",
      red: "hsl(350, 80%, 85%)",
    },
    fontMap: {
      Nunito: "Nunito",
      "Nunito-Italic": "Nunito-Italic",
      "SF-Symbols": "SF-Symbols",
      "SF-Pro": "SF-Pro",
      SUSE: "Suse",
      "SUSE-Italic": "Suse-Italic",
    },
    prefVars: {
      "arc-border-radius": "12px",
      "arc-findbar-bg": "light-dark(rgba(255,255,255,0.5), rgba(0,0,0,0.5))",
      "arc-findbar-blur": "10px",
      "arc-findbar-saturate": "1",
      "arc-findbar-contrast": "1",
    },
  };

  async handleEvent(event) {
    if (event.type === "DOMContentLoaded" || event.type === "pageshow") {
      if (!this.isInternalOrPdf()) return;
      this.initStyles();
      this.syncPrefs();
      this.syncFont();

      if (this.isPdf()) {
        this.bindCompactShortcut();
        try {
          const state = await this.sendQuery("GetTabInvertState");
          if (state?.inverted) {
            this.setInvert(true);
          }
          if (state?.compact) {
            this.setCompact(true);
          }
        } catch (e) {}
      }
    }
  }

  isPdf() {
    const doc = this.document;
    if (!doc) return false;
    const origin = doc.nodePrincipal?.originNoSuffix || "";
    return (
      origin === "resource://pdf.js" ||
      origin === "chrome://pdfjs" ||
      (doc.documentURI || "").toLowerCase().includes("pdf.js") ||
      (doc.location?.href || "").toLowerCase().includes("pdf.js") ||
      !!doc.getElementById?.("viewerContainer")
    );
  }

  isInternalOrPdf() {
    const doc = this.document;
    if (!doc) return false;
    const uri = (doc.documentURI || doc.location?.href || "").toLowerCase();
    return (
      uri.startsWith("about:") ||
      uri.startsWith("chrome://") ||
      uri.startsWith("resource://pdf.js") ||
      this.isPdf()
    );
  }

  readPrefValue(prefName, fallback) {
    try {
      const type = Services.prefs.getPrefType(prefName);
      if (type === Services.prefs.PREF_STRING) {
        return Services.prefs.getStringPref(prefName, String(fallback));
      }
      if (type === Services.prefs.PREF_INT) {
        return String(Services.prefs.getIntPref(prefName, Number(fallback) || 0));
      }
      if (type === Services.prefs.PREF_BOOL) {
        return String(Services.prefs.getBoolPref(prefName, Boolean(fallback)));
      }
    } catch (e) {}
    return String(fallback);
  }

  syncFont() {
    try {
      const doc = this.document;
      if (!doc || !this.isInternalOrPdf()) return;
      const prefVal = this.readPrefValue("arc-font", "Nunito");
      const font =
        InvertPDFActorChild.config.fontMap[prefVal] || prefVal || "Nunito";
      doc.documentElement?.style?.setProperty("--arc-font", `"${font}"`, "important");
    } catch (e) {}
  }

  syncPrefs() {
    try {
      const doc = this.document;
      if (!doc || !this.isInternalOrPdf()) return;
      const style = doc.documentElement?.style;
      if (!style) return;

      for (const [prefName, fallback] of Object.entries(
        InvertPDFActorChild.config.prefVars,
      )) {
        const val = this.readPrefValue(prefName, fallback);
        if (val) {
          style.setProperty(`--${prefName}`, val, "important");
        }
      }
    } catch (e) {}
  }

  syncRadius() {
    this.syncPrefs();
  }

  initStyles() {
    if (this._sheetLoaded) return;
    const doc = this.document;
    const win = this.contentWindow;
    if (!doc || !win || !this.isPdf()) return;

    const { highlightColors, filter } = InvertPDFActorChild.config;
    const css = `
      @-moz-document url-prefix("resource://pdf.js/"), url-prefix("chrome://pdfjs/") {
        :root[data-inverted] .pdfViewer,
        :root[data-inverted] #thumbnailView .thumbnailImage,
        :root[data-inverted] #thumbnailsView .thumbnailImage,
        :root[data-inverted] .editToolbar,
        :root[data-inverted] .freeTextEditor,
        :root[data-inverted] .inkEditorCanvas {
          filter: ${filter} !important;
        }
        :root[data-inverted] #viewerContainer #viewer .page,
        html.pdf-invert-colors #viewerContainer #viewer .page {
          filter: none !important;
        }
        :root[data-inverted] .highlight[fill="#FFFF98"] { fill: ${highlightColors.yellow} !important; }
        :root[data-inverted] .highlight[fill="#53FFBC"] { fill: ${highlightColors.green} !important; }
        :root[data-inverted] .highlight[fill="#80EBFF"] { fill: ${highlightColors.blue} !important; }
        :root[data-inverted] .highlight[fill="#FFCBE6"] { fill: ${highlightColors.pink} !important; }
        :root[data-inverted] .highlight[fill="#FF4F5F"] { fill: ${highlightColors.red} !important; }
        :root[data-inverted] .annotationEditorLayer :is(.freeTextEditor, .inkEditor, .stampEditor):is(.selectedEditor::before, > .resizers) {
          filter: ${filter} !important;
        }
      }
    `;
    try {
      const utils = win.windowUtils;
      const uri = "data:text/css;charset=utf-8," + encodeURIComponent(css);
      utils.loadSheetUsingURIString(uri, utils.USER_SHEET);
      this._sheetLoaded = true;
    } catch (e) {}
  }

  getPdfFilterInfo(doc) {
    const pdfViewerEl = doc?.querySelector?.(".pdfViewer");
    const computedFilter = pdfViewerEl
      ? this.contentWindow.getComputedStyle(pdfViewerEl).filter
      : "";
    return {
      hasViewer: Boolean(pdfViewerEl),
      computedFilter,
    };
  }

  setInvert(shouldInvert) {
    const doc = this.document;
    if (!doc || !this.isPdf()) return { handled: false };

    this.initStyles();

    const enable = Boolean(shouldInvert);
    if (enable) {
      doc.documentElement.setAttribute("data-inverted", "true");
      doc.documentElement.classList.add("pdf-invert-colors");
    } else {
      doc.documentElement.removeAttribute("data-inverted");
      doc.documentElement.classList.remove("pdf-invert-colors");
    }

    const { hasViewer, computedFilter } = this.getPdfFilterInfo(doc);
    return {
      handled: true,
      inverted: enable,
      hasViewer,
      computedFilter,
    };
  }

  toggleInvert() {
    const doc = this.document;
    const nowTs = Date.now();
    if (this._lastToggleAt && nowTs - this._lastToggleAt < 250) {
      const { hasViewer, computedFilter } = this.getPdfFilterInfo(doc);
      return {
        handled: Boolean(doc && this.isPdf()),
        inverted: Boolean(doc?.documentElement?.hasAttribute("data-inverted")),
        hasViewer,
        computedFilter,
      };
    }
    this._lastToggleAt = nowTs;

    if (!doc || !this.isPdf()) return { handled: false };
    const isInverted = doc.documentElement.hasAttribute("data-inverted");
    return this.setInvert(!isInverted);
  }

  bindCompactShortcut() {
    if (this._compactKeyBound) return;
    const win = this.contentWindow;
    if (!win || !this.isPdf()) return;
    this._compactKeyBound = true;

    win.addEventListener(
      "keydown",
      (e) => {
        if (!this.isPdf()) return;
        if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
        if (e.getModifierState?.("AltGraph")) return;
        if (
          e.code === "KeyP" ||
          e.key === "p" ||
          e.key === "P" ||
          e.keyCode === 80
        ) {
          e.preventDefault();
          e.stopPropagation();
          try {
            this.sendAsyncMessage("ToggleCompactFromContent");
          } catch (err) {}
        }
      },
      { capture: true },
    );
  }

  setCompact(shouldCompact) {
    const doc = this.document;
    if (!doc || !this.isPdf()) return { handled: false };

    const enable = Boolean(shouldCompact);
    if (enable) {
      doc.documentElement.setAttribute("data-arc-pdf-compact", "true");
    } else {
      doc.documentElement.removeAttribute("data-arc-pdf-compact");
    }

    return {
      handled: true,
      compact: enable,
    };
  }

  toggleCompact() {
    const doc = this.document;
    const nowTs = Date.now();
    if (this._lastCompactToggleAt && nowTs - this._lastCompactToggleAt < 250) {
      return {
        handled: Boolean(doc && this.isPdf()),
        compact:
          doc?.documentElement?.getAttribute("data-arc-pdf-compact") === "true",
      };
    }
    this._lastCompactToggleAt = nowTs;

    if (!doc || !this.isPdf()) return { handled: false };
    const isCompact =
      doc.documentElement.getAttribute("data-arc-pdf-compact") === "true";
    return this.setCompact(!isCompact);
  }

  receiveMessage(message) {
    if (message.name === "ToggleInvert") {
      return this.toggleInvert();
    }

    if (message.name === "SetInvert") {
      return this.setInvert(Boolean(message.data?.inverted));
    }

    if (message.name === "ToggleCompact") {
      return this.toggleCompact();
    }

    if (message.name === "SetCompact") {
      return this.setCompact(Boolean(message.data?.compact));
    }

    if (message.name === "ArcRadiusChanged") {
      if (this.isInternalOrPdf()) {
        this.document?.documentElement?.style?.setProperty(
          "--arc-border-radius",
          message.data?.radius || "12px",
          "important",
        );
      }
    }

    if (message.name === "ArcPrefsChanged") {
      if (this.isInternalOrPdf()) {
        const style = this.document?.documentElement?.style;
        const prefs = message.data?.prefs;
        if (style && prefs && typeof prefs === "object") {
          for (const [k, v] of Object.entries(prefs)) {
            if (v !== undefined && v !== null && v !== "") {
              style.setProperty(`--${k}`, String(v), "important");
            }
          }
        } else {
          this.syncPrefs();
        }
      }
    }

    if (message.name === "ArcFontChanged") {
      if (this.isInternalOrPdf()) {
        this.document?.documentElement?.style?.setProperty(
          "--arc-font",
          `"${message.data?.font || "Nunito"}"`,
          "important",
        );
      }
    }
    return null;
  }
}

export class InvertPDFActorParent extends JSWindowActorParent {
  receiveMessage(message) {
    if (message.name === "GetTabInvertState") {
      try {
        const browser = this.browsingContext?.top?.embedderElement;
        const win = browser?.ownerGlobal;
        const tab = win?.gBrowser?.getTabForBrowser?.(browser);
        if (!tab) return { inverted: false, compact: false };
        const ss =
          win.SessionStore ||
          ChromeUtils.importESModule(
            "resource:///modules/sessionstore/SessionStore.sys.mjs",
          ).SessionStore;
        let inverted =
          typeof tab._arcInverted === "boolean" ? tab._arcInverted : null;
        if (inverted === null) {
          inverted = ss?.getCustomTabValue?.(tab, "arcPdfInverted") === "1";
        }
        let compact =
          typeof tab._arcPdfCompact === "boolean" ? tab._arcPdfCompact : null;
        if (compact === null) {
          compact = ss?.getCustomTabValue?.(tab, "arcPdfCompact") === "1";
        }
        return { inverted: Boolean(inverted), compact: Boolean(compact) };
      } catch (e) {
        return { inverted: false, compact: false };
      }
    }

    if (message.name === "ToggleCompactFromContent") {
      try {
        const browser = this.browsingContext?.top?.embedderElement;
        const win = browser?.ownerGlobal;
        win?._arcToggleCurrentTabCompact?.(browser);
      } catch (e) {}
      return null;
    }

    return null;
  }
}

if (Services.appinfo.processType === Services.appinfo.PROCESS_TYPE_DEFAULT) {

  let esModuleURI = import.meta.url;
  try {
    ChromeUtils.unregisterWindowActor("InvertPDFActor");
  } catch (e) {}
  try {
    ChromeUtils.registerWindowActor("InvertPDFActor", {
      child: {
        esModuleURI,
        events: {
          DOMContentLoaded: {},
          pageshow: {},
        },
      },
      parent: { esModuleURI },
      allFrames: true,
      messageManagerGroups: ["browsers"],
      safeForUntrustedWebProcess: true,
    });
  } catch (e) {}
}
