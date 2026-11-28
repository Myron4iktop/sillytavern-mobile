// Injected into the full SillyTavern UI.
// - Opens the character or group chat the mobile view was showing (?stm_char=… / ?stm_group=…).
// - Adds a "Mobile view" button that saves the chat and goes back to the same chat in the mobile view.
(function () {
    const params = new URLSearchParams(location.search);
    const wantChar = params.get('stm_char');
    const wantGroup = params.get('stm_group');
    if (wantChar || wantGroup) history.replaceState(null, '', location.pathname);

    const ctx = () => window.SillyTavern?.getContext?.();
    const ready = () => {
        const c = ctx();
        return c && Array.isArray(c.characters) && c.characters.length > 0 && !document.getElementById('preloader');
    };
    const whenReady = (fn, tries = 120) => {
        if (ready()) { fn(ctx()); return; }
        if (tries > 0) setTimeout(() => whenReady(fn, tries - 1), 250);
    };

    if (wantChar || wantGroup) {
        whenReady(async (c) => {
            try {
                if (wantGroup && typeof c.openGroupChat === 'function') {
                    const g = (c.groups || []).find(x => String(x.id) === wantGroup);
                    if (g) await c.openGroupChat(g.id, g.chat_id);
                } else if (wantChar) {
                    const i = c.characters.findIndex(x => x.avatar === wantChar);
                    if (i >= 0 && String(c.characterId) !== String(i)) await c.selectCharacterById(i);
                }
            } catch (e) { console.warn('[mobile] could not open the chat', e); }
        });
    }

    async function backToMobile() {
        let hash = '';
        try {
            const c = ctx();
            if (c?.groupId) hash = '#/group/' + encodeURIComponent(c.groupId);
            else if (c?.characterId !== undefined && c.characters?.[c.characterId]) hash = '#/chat/' + encodeURIComponent(c.characters[c.characterId].avatar);
            // Make sure the last change in the full UI is on disk before the mobile view reads it.
            if (hash && c.chat?.length && typeof c.saveChat === 'function') await c.saveChat();
        } catch (e) { console.warn('[mobile] save before leaving failed', e); }
        location.href = '/mobile/' + hash;
    }

    const b = document.createElement('button');
    b.textContent = 'Mobile view';
    b.setAttribute('aria-label', 'Back to this chat in the mobile view');
    b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(76px + env(safe-area-inset-bottom,0px));' +
        'z-index:99999;background:#e9b45a;color:#2a1d05;border:0;border-radius:16px;padding:8px 14px;font:600 13px system-ui,sans-serif;' +
        'box-shadow:0 4px 14px rgba(0,0,0,.4);opacity:.92';
    b.addEventListener('click', backToMobile);
    document.addEventListener('DOMContentLoaded', () => document.body.append(b));
    window.stmBack = () => { backToMobile(); return true; };
})();
