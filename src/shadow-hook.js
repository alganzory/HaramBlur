// shadow-hook.js
// Runs in the page's MAIN world (see manifest.json) at document_start.
//
// Web components (e.g. Reddit's <shreddit-player>) often attach their shadow root
// only when the element is upgraded, i.e. after it was already inserted into the page.
// Nothing changes in the light DOM at that moment, so the content script's
// MutationObserver never hears about the new shadow root (or the <video> rendered inside it).
// This hook notifies the content script whenever an open shadow root is attached to an
// element that is already in the page. Elements that aren't connected yet don't need it:
// the content script finds their shadow root when they get inserted.
(() => {
    const originalAttachShadow = Element.prototype.attachShadow;
    if (!originalAttachShadow) return;

    Element.prototype.attachShadow = function (...args) {
        const shadowRoot = originalAttachShadow.apply(this, args);
        try {
            // closed shadow roots can't be accessed by the content script anyway
            if (args[0]?.mode === "open" && this.isConnected) {
                this.dispatchEvent(
                    new CustomEvent("hb-shadow-root-attached", {
                        bubbles: true,
                        composed: true,
                    })
                );
            }
        } catch (e) {
            // never break the page's own code
        }
        return shadowRoot;
    };
})();
