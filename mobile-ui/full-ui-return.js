// Injected into the full SillyTavern UI: a small button to get back to the mobile UI.
(function () {
    if (!window.AndroidBridge) return;
    const b = document.createElement('button');
    b.textContent = 'Mobile view';
    b.setAttribute('aria-label', 'Back to the mobile view');
    b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(76px + env(safe-area-inset-bottom,0px));' +
        'z-index:99999;background:#e9b45a;color:#2a1d05;border:0;border-radius:16px;padding:8px 14px;font:600 13px system-ui,sans-serif;' +
        'box-shadow:0 4px 14px rgba(0,0,0,.4);opacity:.92';
    b.addEventListener('click', () => window.AndroidBridge.openMobileUi());
    document.addEventListener('DOMContentLoaded', () => document.body.append(b));
    window.stmBack = () => { window.AndroidBridge.openMobileUi(); return true; };
})();
