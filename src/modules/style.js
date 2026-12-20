// style.js
// This module exports the style sheet and blur effect functions

import { emitEvent, listenToEvent } from "./helpers.js";

const BLURRY_START_MODE_TIMEOUT = 7000; // TODO: make this a setting maybe?
let hbStyleSheet, blurryStartStyleSheet, _settings;
let currentCss = "";
// styles in document.head don't apply inside shadow roots, so each shadow root
// containing media gets its own copy of the stylesheet
const shadowStyleSheets = new Map(); // ShadowRoot -> <style>

const applyCssToShadowRoots = () => {
    shadowStyleSheets.forEach((styleEl, root) => {
        // forget shadow roots whose host has been removed from the page
        if (!root.host?.isConnected) {
            shadowStyleSheets.delete(root);
            return;
        }
        styleEl.textContent = currentCss;
    });
};

const addShadowRootStyle = (root) => {
    let styleEl = shadowStyleSheets.get(root);
    // already in place (it can get wiped if the component re-renders its shadow root)
    if (styleEl?.parentNode === root) return;
    if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.className = "hb-stylesheet";
        shadowStyleSheets.set(root, styleEl);
    }
    styleEl.textContent = currentCss;
    root.appendChild(styleEl);
};

const initStylesheets = ({ detail }) => {
    _settings = detail;
    // console.log("HB==INIT STYLESHEETS")
    hbStyleSheet = document.createElement("style");
    hbStyleSheet.id = "hb-stylesheet";
    document.head.appendChild(hbStyleSheet);
};

const setStyle = ({ detail: settings }) => {
    _settings = settings;
    // console.log("HB==SET STYLE")
    if (!hbStyleSheet) {
        initStylesheets();
    }
    if (!_settings.shouldDetect()) {
        hbStyleSheet.innerHTML = "";
        currentCss = "";
        applyCssToShadowRoots();
        return;
    }
    const shouldBlurImages = _settings.shouldBlurImages();
    const shouldBlurVideos = _settings.shouldBlurVideos();
    const shouldUnblurImagesOnHover = _settings.shouldUnblurImages();
    const shouldUnblurVideosOnHover = _settings.shouldUnblurVideos();

    let blurSelectors = [];
    if (shouldBlurImages) blurSelectors.push("img" + ".hb-blur");
    if (shouldBlurVideos) blurSelectors.push("video" + ".hb-blur");
    blurSelectors = blurSelectors.join(", ");

    let unblurSelectors = [];
    if (shouldUnblurImagesOnHover)
        unblurSelectors.push("img" + ".hb-blur:hover");
    if (shouldUnblurVideosOnHover)
        unblurSelectors.push("video" + ".hb-blur:hover");
    unblurSelectors = unblurSelectors.join(", ");
    hbStyleSheet.innerHTML = `
    ${blurSelectors} {
      filter: blur(${_settings.getBlurAmount()}px) ${
          _settings.isGray() ? "grayscale(100%)" : ""
      } !important;
      transition: filter 0.1s ease !important;
      opacity: unset !important;
    }
	
  `;
    if (unblurSelectors) {
        hbStyleSheet.innerHTML += `
		${unblurSelectors} {
			filter: blur(0px) ${_settings.isGray() ? "grayscale(0%)" : ""} !important;
			transition: filter 0.5s ease !important;
			transition-delay: 1s !important;
		  }
	`;
    }

    hbStyleSheet.innerHTML += `
	.hb-blur-temp { 
		animation: hb-blur-temp ${BLURRY_START_MODE_TIMEOUT}ms ease-in-out forwards !important;
	}

	#hb-in-canvas {
		display: none !important;
		visibility: hidden !important;
	}

	@keyframes hb-blur-temp {
		0% { filter: blur(${_settings.getBlurAmount()}px) ${
            _settings.isGray() ? "grayscale(100%)" : ""
        }; }
		95% { filter: blur(${_settings.getBlurAmount()}px) ${
            _settings.isGray() ? "grayscale(100%)" : ""
        }; }
		100% { filter: blur(0px) ${_settings.isGray() ? "grayscale(0%)" : ""}; }
	}
  `;
    currentCss = hbStyleSheet.innerHTML;
    applyCssToShadowRoots();
};
const applyBlurryStart = (node) => {
    if (_settings?.isBlurryStartMode()) {
        node.classList.add("hb-blur-temp");
    }
};

const removeBlurryStart = (node) => {
    node.classList.remove("hb-blur-temp");
};

const attachStyleListener = () => {
    listenToEvent("settingsLoaded", initStylesheets);
    listenToEvent("toggleOnOffStatus", setStyle);
    listenToEvent("changeBlurAmount", setStyle);
    listenToEvent("changeGray", setStyle);
};

export {
    attachStyleListener,
    applyBlurryStart,
    removeBlurryStart,
    addShadowRootStyle,
};
