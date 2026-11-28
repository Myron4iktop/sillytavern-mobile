import { DOMPurify, showdown } from '/lib.js';
import * as api from './api.js';
import { buildPrompt, activateWorldInfo, substitute, estimateTokens } from './prompt.js';
import { buildTree, layoutTree, pathMessages, groupAlternatives } from './tree.js';
import { EXAMPLES } from './examples.js';
import { SoupWatch } from './soup.js';
import { wireControls, writeStateToSource, mountApps, writeAppState, compactHtml, hasApps } from './interactive.js';
import { PLACEMENT, applyRegex } from './regex.js';
import * as G from './groups.js';
import * as MEM from './memory.js';
import * as VIS from './visuals.js';
import { initCreator } from './creator.js';
import { initScenario } from './scenario.js';

export const GUIDE_HTML = `<interactive_html>
You may put interactive HTML into replies when it fits the scene: menus, shops, phone or terminal screens, character sheets, choices, control panels.
- Write plain HTML with inline style="" attributes straight into the reply. No Markdown code fences, no <script>, no global <style>.
- Make it usable: <button> for choices and actions; <input type="range" min="" max="" step="" value=""> for amounts and intensity; <input type="checkbox">, <select> with <option>. Give every control a short clear label (a <label> or aria-label).
- Let {{user}} write in their own words where it fits the scene: <input type="text"> for a note, a reply on a screen, a word to someone (a barkeep, a guard, a contact in a chat app). Use <input type="password"> for codes, PINs and passwords on doors, terminals, safes and phones. Whatever {{user}} types arrives in the [Chose: …] line; judge it in the story (a wrong code fails, a rude note gets a reaction).
- Mobile first: width 100%, nothing wider than 360px, readable contrast, touch-friendly sizes.
- When {{user}} uses a card, their next message starts with a line like [Chose: Deliver to Jacuzzi; Volume: 7 (0–10)]. Treat it as their action and continue the story from it. Used controls show in the earlier HTML as data-chosen="true", checked, selected or an updated value; don't repeat a finished card unless asked.
- Use cards when they add something. Most replies stay prose.
</interactive_html>`;

export const GUIDE_COMBAT = `<combat_hud>
A fight is happening or about to start. While it lasts, end every reply with a combat HUD card in plain interactive HTML (like the example below, styled to fit the scene):
- Bars for HP and other resources of {{user}} and of each enemy (a filled <div> with width as a percentage). Carry the numbers over from the previous HUD and change them by what happened this turn.
- A <select> for the target, an <input type="range"> for effort or risk, and 3–6 action <button>s that fit the situation and {{user}}'s abilities (attack, defend, item, spell, talk, flee…).
- A short line of what changed this turn (damage dealt and taken, status effects).
When {{user}} answers with [Chose: …], resolve that action fairly, including bad outcomes. When the fight ends, say how it ended and stop showing the HUD.
</combat_hud>`;

export const GUIDE_APPS = `<interactive_apps>
When a scene needs real logic (mini-games, inventories, puzzles, shops with totals, dice tables), you may write a small self-contained app in a fenced code block that starts with \`\`\`html. It runs in a sandbox: inline <script> and <style> work; there is no network and no files from URLs (use emoji, CSS, inline SVG or data: URIs).
Inside the app:
- st.choose("text") sends {{user}}'s action back; after they confirm it opens their next message as [Chose: text].
- st.save(object) stores the app's state after {{user}} confirms. On later loads it is in st.state (null the first time); always start from st.state when it exists.
Keep apps under about 150 lines, dark-theme friendly, width 100%, buttons at least 44px tall. Use plain interactive HTML (no code fence) for simple choices; use an app only when logic is needed.
</interactive_apps>`;

const $ = (s, root = document) => root.querySelector(s);
const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') n.className = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
    return n;
};
/** parent.append, skipping null/false (DOM append would insert the text "null"). */
const add = (parent, ...kids) => parent.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
const icon = (d) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.innerHTML = d;
    return s;
};
const ICONS = {
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 18l6-6-6-6"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    redo: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>',
    play: '<path d="M7 5v14l11-7L7 5Z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    swords: '<path d="M4 4l9 9M4 4h4M4 4v4M20 4l-9 9M20 4h-4M20 4v4M9 15l-3 3M15 15l3 3M6 21l-2-2M18 21l2-2"/>',
    tree: '<circle cx="12" cy="4" r="2"/><circle cx="6" cy="13" r="2"/><circle cx="18" cy="13" r="2"/><circle cx="18" cy="21" r="1.6"/><path d="M12 6v3M12 9l-6 2M12 9l6 2M18 15v4"/>',
    branch: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 8v8M18 10c0 4-6 3-10 7"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    memory: '<path d="M6 4h12v16H6z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    regex: '<path d="M8 4c-3 3-3 13 0 16M16 4c3 3 3 13 0 16"/><path d="M12 8v8M9 10l6 4M15 10l-6 4"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    mute: '<path d="M11 5L6 9H3v6h3l5 4V5Z"/><path d="M22 9l-6 6M16 9l6 6"/>',
    sound: '<path d="M11 5L6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
};

// ------------------------------------------------------------------------
// State
// ------------------------------------------------------------------------
const S = {
    settings: null,
    presets: [],
    worldNames: [],
    chars: [],
    secrets: {},
    char: null,
    chatFile: null,
    header: null,
    messages: [],
    busy: false,
    abort: null,
    personaFiles: [],
    pending: [],       // pictures waiting to be sent: { file, url }
    modelInfo: new Map(), // `${source}|${url}` -> Map(id -> model)
    groups: [],
    group: null,       // the open group chat, or null for a one-on-one chat
    members: [],       // full character objects of the open group's members
    assets: new Map(), // avatar -> loaded pictures (visuals.js)
    bg: null,          // chat background picture set by a message
};

const oai = () => (S.settings.oai_settings ??= {});
/** Mobile-only options, kept where SillyTavern keeps extension settings so the classic UI preserves them. */
const ui = () => {
    S.settings.extension_settings ??= {};
    const u = (S.settings.extension_settings.stmobile ??= {});
    u.interactive ??= true;
    u.scripts ??= false;
    u.guideOn ??= false;
    u.guideText ??= GUIDE_HTML;
    u.appGuideText ??= GUIDE_APPS;
    u.compactOld ??= false;
    u.compactKeep ??= 3;
    u.examplesOn ??= false;
    u.combatOn ??= false;
    u.combatText ??= GUIDE_COMBAT;
    u.soupGuard ??= true;
    u.soupRetry ??= false;
    // Character pictures (emotion images, backgrounds, pictures in messages): off until turned on.
    u.visuals ??= {};
    u.visuals.on ??= false;
    u.visuals.expressions ??= true;
    u.visuals.method ??= 'model';
    u.visuals.allReplies ??= false;
    u.visuals.backgrounds ??= true;
    u.visuals.assetTags ??= true;
    // Memory summary: off until you turn it on (offered when the chat outgrows the context).
    u.memoryOn ??= false;
    u.regexDismissed ??= [];
    return u;
};
const pu = () => (S.settings.power_user ??= {});

function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

function persistSettings() {
    clearTimeout(persistSettings._t);
    persistSettings._t = setTimeout(() => api.saveSettings(S.settings), 400);
}

// ------------------------------------------------------------------------
// Connection helpers
// ------------------------------------------------------------------------
const LOCAL_URL = 'http://127.0.0.1:18081/v1';
function localCfg() {
    const u = ui();
    u.local ||= { on: false, model: '', ctx: 4096, threads: 0 };
    return u.local;
}
/** Talks to the on-device engine through the app; resolves to parsed JSON. */
async function llm(action, args = {}) {
    if (!window.AndroidBridge?.llm) throw new Error('On-device models need the Android app.');
    const raw = await window.AndroidBridge.llm(action, args);
    if (action === 'log') return raw;
    const r = JSON.parse(raw || '{}');
    if (r.error) throw new Error(r.error);
    return r;
}

/** Starts the chosen on-device model if it isn't running yet, and waits until it can answer. */
async function ensureLocal() {
    const L = localCfg();
    let st = await llm('status');
    if (st.state === 'ready' && st.model === L.model && st.ctx === Number(L.ctx)) return;
    if (!(st.state === 'loading' && st.model === L.model)) st = await llm('start', { name: L.model, ctx: Number(L.ctx) || 4096, threads: Number(L.threads) || 0 });
    toast(`Loading ${L.model.replace(/\.gguf$/i, '')}…`, 4000);
    const until = Date.now() + 5 * 60_000;
    while (Date.now() < until) {
        await new Promise(r => setTimeout(r, 700));
        st = await llm('status');
        if (st.state === 'ready') return;
        if (st.state !== 'loading') throw new Error(st.message || 'The on-device model stopped.');
    }
    throw new Error('The on-device model took too long to load.');
}

function conn() {
    const o = oai();
    if (localCfg().on) return { source: 'custom', customUrl: LOCAL_URL, model: localCfg().model, local: true };
    const source = o.chat_completion_source === 'custom' ? 'custom' : 'openrouter';
    return {
        source,
        customUrl: (o.custom_url || '').trim().replace(/\/+$/, ''),
        model: source === 'custom' ? o.custom_model : o.openrouter_model,
    };
}

/** The model used for "Write my reply for me", or null to use the chat model. */
function impConn() {
    const imp = ui().impersonate;
    if (!imp?.model) return null;
    return { source: imp.source === 'custom' ? 'custom' : 'openrouter', customUrl: (oai().custom_url || '').trim().replace(/\/+$/, ''), model: imp.model };
}

function connReady(c) {
    if (!c?.model || c.model === 'OR_Website') return false;
    if (c.local) return true;
    if (c.source === 'custom' && !c.customUrl) return false;
    if (c.source === 'openrouter' && !hasKey('openrouter')) return false;
    return true;
}

function hasKey(source) {
    const k = api.SECRET[source];
    return Array.isArray(S.secrets[k]) ? S.secrets[k].length > 0 : !!S.secrets[k];
}

function isConnected() {
    const c = conn();
    if (c.local) return !!c.model;
    if (oai().chat_completion_source !== 'openrouter' && oai().chat_completion_source !== 'custom') return false;
    if (!c.model || c.model === 'OR_Website') return false;
    if (c.source === 'custom' && !c.customUrl) return false;
    if (c.source === 'openrouter' && !hasKey('openrouter')) return false;
    return true;
}

function modelLabel() {
    const c = conn();
    if (!isConnected()) return 'Not connected';
    if (c.local) return 'On phone · ' + c.model.replace(/\.gguf$/i, '');
    return c.model.split('/').pop();
}

// ------------------------------------------------------------------------
// Persona helpers
// ------------------------------------------------------------------------
function currentPersona() {
    const file = S.settings.user_avatar;
    const name = pu().personas?.[file] || S.settings.username || 'User';
    const desc = pu().persona_descriptions?.[file]?.description ?? pu().persona_description ?? '';
    return { file, name, description: desc };
}

// ------------------------------------------------------------------------
// Group chats and the "who is this message from" helpers
// ------------------------------------------------------------------------
const isGroup = () => !!S.group;
const groupNames = () => (isGroup() ? S.members.map(c => c.name).join(', ') : '');
const chatTitle = () => (isGroup() ? S.group.name : S.char.name);

/** The character who wrote a message (in a group, one of the members). */
function authorOf(m) {
    if (!isGroup()) return S.char;
    return S.members.find(c => c.avatar === m.original_avatar) || S.members.find(c => c.name === m.name) || S.members[0] || S.char;
}

function enabledMembers() {
    const off = S.group?.disabled_members || [];
    return S.members.filter(c => !off.includes(c.avatar));
}

async function loadChatFile(name) {
    return isGroup() ? api.getGroupChat(name) : api.getChat(S.char, name);
}

/** Point the character (or group) at a chat file so both interfaces open it next time. */
async function setCurrentChat(name) {
    if (isGroup()) {
        if (!S.group.chats.includes(name)) S.group.chats.push(name);
        S.group.chat_id = name;
        await api.saveGroup(S.group);
    } else {
        await api.setCharacterChat(S.char.avatar, name);
        S.char.chat = name;
    }
}

// ------------------------------------------------------------------------
// Regex scripts (SillyTavern's Regex extension)
// ------------------------------------------------------------------------
function presetRegex() {
    const list = oai().extensions?.regex_scripts;
    return Array.isArray(list) ? list : [];
}

function regexScripts(char = S.char) {
    const ext = S.settings.extension_settings || {};
    const out = Array.isArray(ext.regex) ? [...ext.regex] : [];
    const preset = oai().preset_settings_openai;
    if (preset && ext.preset_allowed_regex?.openai?.includes(preset)) out.push(...presetRegex());
    const own = char?.data?.extensions?.regex_scripts;
    if (char && Array.isArray(own) && ext.character_allowed_regex?.includes(char.avatar)) out.push(...own);
    return out;
}

function macroCtx(char = S.char) {
    return { charName: char?.name || '', userName: currentPersona().name, char, groupNames: groupNames() };
}

/** Runs the matching regex scripts on text (see regex.js for when each kind applies). */
function rx(text, placement, opts = {}, char = S.char) {
    const scripts = regexScripts(char);
    if (!scripts.length || !text) return text;
    const ctx = macroCtx(char);
    return applyRegex(text, placement, scripts, { ...opts, sub: (s, o) => substitute(s, ctx, o?.escape) });
}

/** Depth of message i counted from the end, like SillyTavern (system messages don't count). */
function depthOf(i) {
    let d = 0;
    for (let k = S.messages.length - 1; k > i; k--) if (!S.messages[k].is_system) d++;
    return d;
}

// ------------------------------------------------------------------------
// Routing (hash based, so Android back works naturally)
// ------------------------------------------------------------------------
function show(screen) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== screen;
}

async function route() {
    const h = location.hash;
    closeSheet(true);
    if (h.startsWith('#/tree/')) {
        const avatar = decodeURIComponent(h.slice(7));
        if (isGroup() || !S.char || S.char.avatar !== avatar) {
            const ok = await openCharacter(avatar);
            if (!ok) { location.replace('#/'); return; }
        }
        show('screen-tree');
        openTree();
        return;
    }
    if (h.startsWith('#/chat/') || h.startsWith('#/group/')) {
        const groupId = h.startsWith('#/group/') ? decodeURIComponent(h.slice(8)) : null;
        const avatar = groupId ? null : decodeURIComponent(h.slice(7));
        const same = groupId ? S.group?.id === groupId : (!isGroup() && S.char?.avatar === avatar);
        if (!same) {
            const ok = groupId ? await openGroup(groupId) : await openCharacter(avatar);
            if (!ok) { location.replace('#/'); return; }
        }
        show('screen-chat');
        if (S.pendingScroll !== null && S.pendingScroll !== undefined) {
            const i = S.pendingScroll;
            S.pendingScroll = null;
            requestAnimationFrame(() => {
                const n = document.querySelector(`.msg[data-i="${i}"]`);
                if (n) { n.scrollIntoView({ block: 'center' }); n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1700); }
            });
        } else {
            scrollToEnd();
        }
    } else {
        show('screen-chars');
        renderChars();
    }
}

window.stmBack = () => {
    if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return true; }
    if (!$('#sheet').hidden) { closeSheet(); return true; }
    if (/^#\/(chat|tree|group)\//.test(location.hash)) { history.back(); return true; }
    return false;
};

// ------------------------------------------------------------------------
// Characters screen
// ------------------------------------------------------------------------
function renderChars() {
    const q = $('#char-search').value.trim().toLowerCase();
    const grid = $('#char-grid');
    grid.textContent = '';
    const u = ui();
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    const memberNames = (g) => (g.members || []).map(a => S.chars.find(c => c.avatar === a)?.name).filter(Boolean);
    const groups = S.groups.map(g => ({ ...g, isGroup: true, names: memberNames(g) }));
    const list = [...S.chars, ...groups]
        .filter(c => !q || c.name.toLowerCase().includes(q) || (c.tags || []).join(' ').toLowerCase().includes(q)
            || (c.isGroup && c.names.join(' ').toLowerCase().includes(q)))
        .sort(u.charSort === 'name' ? byName : (a, b) => (Number(b.date_last_chat) || 0) - (Number(a.date_last_chat) || 0) || byName(a, b));
    grid.classList.toggle('list', u.charView === 'list');
    $('#btn-view').setAttribute('aria-label', u.charView === 'list' ? 'Switch to grid view' : 'Switch to list view');
    $('#btn-view .i-list').style.display = u.charView === 'list' ? 'none' : 'block';
    $('#btn-view .i-grid').style.display = u.charView === 'list' ? 'block' : 'none';
    $('#sort-recent').classList.toggle('on', u.charSort !== 'name');
    $('#sort-name').classList.toggle('on', u.charSort === 'name');
    const total = S.chars.length + S.groups.length;
    const countText = `${S.chars.length} character${S.chars.length === 1 ? '' : 's'}${S.groups.length ? ` · ${S.groups.length} group${S.groups.length === 1 ? '' : 's'}` : ''}`;
    $('#char-count').textContent = q ? `${list.length} of ${total}` : countText;
    $('#char-empty').hidden = total > 0;
    $('#conn-banner').hidden = isConnected();
    for (const c of list) {
        if (c.isGroup) {
            const faces = (c.members || []).slice(0, 4);
            grid.append(el('button', { class: 'char-card group-card', onclick: () => { location.hash = '#/group/' + encodeURIComponent(c.id); } },
                el('div', { class: `faces n${Math.max(1, faces.length)}` }, ...faces.map(a => el('img', { src: api.avatarThumb(a), alt: '', loading: 'lazy' }))),
                el('div', { class: 'cap' }, el('b', {}, c.name), el('span', {}, `Group · ${c.names.join(', ')}`), el('span', { class: 'when' }, lastChatLabel(c)))));
            continue;
        }
        const blurb = (c.creator_notes || c.data?.creator_notes || c.description || '').replace(/\s+/g, ' ').slice(0, 90);
        const card = el('button', { class: 'char-card', onclick: () => { if (card.dataset.held) { delete card.dataset.held; return; } location.hash = '#/chat/' + encodeURIComponent(c.avatar); } },
            el('img', { src: api.avatarThumb(c.avatar), alt: '', loading: 'lazy' }),
            el('div', { class: 'cap' }, el('b', {}, c.name), el('span', {}, blurb), el('span', { class: 'when' }, lastChatLabel(c))));
        onLongPress(card, () => { card.dataset.held = '1'; creator.editExisting(c.avatar); });
        grid.append(card);
    }
}

/** Calls fn after a ~550 ms press that doesn't move (scrolling cancels it). */
function onLongPress(node, fn) {
    let t = 0, x = 0, y = 0;
    const cancel = () => clearTimeout(t);
    node.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; cancel(); t = setTimeout(() => { navigator.vibrate?.(15); fn(); }, 550); });
    node.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 10) cancel(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => node.addEventListener(ev, cancel));
    node.addEventListener('contextmenu', (e) => e.preventDefault());
}

function lastChatLabel(c) {
    const t = Number(c.date_last_chat) || 0;
    if (!t) return 'No chats yet';
    const days = Math.floor((Date.now() - t) / 86400000);
    if (days <= 0) return 'Chatted today';
    if (days === 1) return 'Chatted yesterday';
    if (days < 30) return `Chatted ${days} days ago`;
    return `Last chat ${new Date(t).toLocaleDateString()}`;
}

async function refreshChars() {
    [S.chars, S.groups] = await Promise.all([api.listCharacters(), api.listGroups().catch(() => [])]);
    renderChars();
}

async function importFiles(files) {
    let ok = 0;
    for (const f of files) {
        try {
            toast(`Importing ${f.name}…`);
            await api.importCharacter(f);
            ok++;
        } catch (e) {
            toast(e.message, 4500);
        }
    }
    if (ok) {
        await refreshChars();
        toast(ok === 1 ? 'Character imported' : `${ok} characters imported`);
    }
}

// ------------------------------------------------------------------------
// Chat loading / saving
// ------------------------------------------------------------------------
function chatTimestamp(d = new Date()) {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}@${p(d.getHours())}h${p(d.getMinutes())}m${p(d.getSeconds())}s${p(d.getMilliseconds(), 3)}ms`;
}
const nowIso = () => new Date().toISOString();
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
}));

function greetingMessage(char, { random = false } = {}) {
    const ctx = { ...macroCtx(char), charName: char.name, char };
    const greetings = [char.first_mes, ...(char.data?.alternate_greetings || [])].filter(g => g && g.trim());
    if (!greetings.length) return null;
    // Like SillyTavern, greetings pass through the "character replies" regex scripts.
    const swipes = greetings.map(g => rx(substitute(g, ctx), PLACEMENT.AI_OUTPUT, {}, char));
    if (random) {
        // Group chats start with one greeting per member, picked at random (as in SillyTavern).
        const pick = swipes[Math.floor(Math.random() * swipes.length)];
        return {
            name: char.name, is_user: false, is_system: false, send_date: nowIso(), mes: pick,
            original_avatar: char.avatar, force_avatar: api.avatarThumb(char.avatar), extra: {},
        };
    }
    return {
        name: char.name, is_user: false, is_system: false, send_date: nowIso(),
        mes: swipes[0], extra: {}, swipe_id: 0, swipes,
        swipe_info: swipes.map(() => ({ send_date: nowIso(), extra: {} })),
    };
}

function resetChatState() {
    S.ctxNote = null;
    S.bg = null;
}

async function openCharacter(avatar) {
    resetChatState();
    try {
        const char = await api.getCharacter(avatar);
        if (!char?.name) throw new Error('Character not found');
        S.group = null;
        S.members = [];
        S.char = char;
        let file = char.chat;
        let msgs = file ? await api.getChat(char, file) : [];
        if (!file || !msgs.length) {
            await startNewChat(false);
        } else {
            S.chatFile = file.replace(/\.jsonl$/, '');
            ({ header: S.header, messages: S.messages } = splitChat(msgs));
        }
        await loadVisuals();
        renderChatHeader();
        renderMessages();
        return true;
    } catch (e) {
        toast('Could not open character: ' + e.message, 4000);
        return false;
    }
}

async function openGroup(id) {
    resetChatState();
    try {
        S.groups = await api.listGroups();
        const g = S.groups.find(x => x.id === id);
        if (!g) throw new Error('Group not found');
        g.chats ??= [];
        g.disabled_members ??= [];
        const members = (await Promise.all((g.members || []).map(a => api.getCharacter(a).catch(() => null)))).filter(c => c?.name);
        S.group = g;
        S.members = members;
        S.char = members[0] || { name: g.name, avatar: '', data: {} };
        const file = g.chat_id;
        const msgs = file ? await api.getGroupChat(file) : [];
        const { header, messages } = splitChat(msgs);
        if (!file || (!messages.length && !header.chat_metadata?.tainted)) {
            await startNewChat(false, { name: file || null, header: msgs.length ? header : null });
        } else {
            S.chatFile = file;
            S.header = header;
            S.messages = messages;
        }
        await loadVisuals();
        renderChatHeader();
        renderMessages();
        return true;
    } catch (e) {
        toast('Could not open group: ' + e.message, 4000);
        return false;
    }
}

async function startNewChat(render = true, reuse = {}) {
    resetChatState();
    S.header = reuse.header || {
        user_name: 'unused', character_name: 'unused', create_date: chatTimestamp(),
        chat_metadata: { integrity: uuid() },
    };
    S.header.chat_metadata ??= {};
    S.header.chat_metadata.integrity ??= uuid();
    if (isGroup()) {
        S.chatFile = reuse.name || chatTimestamp();
        S.messages = S.members.map(c => greetingMessage(c, { random: true })).filter(Boolean);
    } else {
        S.chatFile = `${S.char.name} - ${chatTimestamp()}`;
        const g = greetingMessage(S.char);
        S.messages = g ? [g] : [];
    }
    await saveChatNow();
    await setCurrentChat(S.chatFile);
    if (render) { renderChatHeader(); renderMessages(); }
}

async function switchChat(fileName) {
    resetChatState();
    const name = fileName.replace(/\.jsonl$/, '');
    const msgs = await loadChatFile(name);
    S.chatFile = name;
    ({ header: S.header, messages: S.messages } = splitChat(msgs));
    await setCurrentChat(name);
    renderChatHeader();
    renderMessages();
}

function splitChat(msgs) {
    const hasHeader = msgs[0] && !('mes' in msgs[0]);
    const header = hasHeader ? msgs[0] : { user_name: 'unused', character_name: 'unused', chat_metadata: {} };
    header.chat_metadata ??= {};
    return { header, messages: hasHeader ? msgs.slice(1) : msgs };
}

let saveTimer = null;
function saveChatSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveChatNow, 500);
}

async function saveChatNow(force = false) {
    clearTimeout(saveTimer);
    if ((!S.char && !S.group) || !S.chatFile) return;
    try {
        if (isGroup()) {
            await api.saveGroupChat(S.chatFile, S.header, S.messages, force);
            S.group.date_last_chat = Date.now();
            const listed = S.groups.find(g => g.id === S.group.id);
            if (listed) listed.date_last_chat = Date.now();
        } else {
            await api.saveChat(S.char, S.chatFile, S.header, S.messages, force);
            S.char.date_last_chat = Date.now();
            const listed = S.chars.find(c => c.avatar === S.char.avatar);
            if (listed) listed.date_last_chat = Date.now();
        }
    } catch (e) {
        if (e.integrity) {
            openSheet(el('div', {},
                el('h2', {}, 'This chat was changed elsewhere'),
                el('p', { class: 'hint' }, 'The chat file was modified outside this screen (for example in the full SillyTavern UI). Reload it to get the latest version, or overwrite it with what you see here.'),
                el('div', { class: 'btn-row' },
                    el('button', { class: 'btn', onclick: async () => { closeSheet(); await switchChat(S.chatFile); } }, 'Reload chat'),
                    el('button', { class: 'btn danger', onclick: () => { closeSheet(); saveChatNow(true); } }, 'Overwrite'))));
        } else {
            toast(e.message, 4000);
        }
    }
}

// ------------------------------------------------------------------------
// Chat rendering
// ------------------------------------------------------------------------
const md = new showdown.Converter({
    simpleLineBreaks: true, strikethrough: true, tables: true, openLinksInNewWindow: true,
    literalMidWordUnderscores: true, underline: false, emoji: false, disableForced4SpacesIndentedSublists: true,
});

function renderText(text) {
    let src = String(text ?? '');
    let html = md.makeHtml(src);
    // Colour "dialogue" like SillyTavern does (outside of tags).
    html = html.replace(/(^|>)([^<]*)/g, (m, a, txt) => a + txt.replace(/(&quot;|"|“)([^"“”<]*?)(&quot;|"|”)/g, '<q>$1$2$3</q>'));
    return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'script', 'iframe', 'form'], FORBID_ATTR: ['formaction', 'autofocus'], ADD_TAGS: ['q'] });
}

/** A message's text as shown: display-only regex scripts, then pictures named in it. */
function messageHtml(m, i) {
    const author = m.is_user ? S.char : authorOf(m);
    let text = rx(m.mes, m.is_user ? PLACEMENT.USER_INPUT : PLACEMENT.AI_OUTPUT, { isMarkdown: true, depth: depthOf(i) }, author);
    const v = ui().visuals;
    if (v.on && v.assetTags) {
        const r = VIS.renderAssetTags(text, S.assets.get((author || (isGroup() ? S.members[0] : S.char))?.avatar));
        text = r.text;
        if (r.background) S.bg = r.background;
    }
    return renderText(text);
}

function renderChatHeader() {
    if (isGroup()) {
        const pic = S.group.avatar_url && !/default|img\/ai4/i.test(S.group.avatar_url) ? S.group.avatar_url : api.avatarThumb(S.members[0]?.avatar || '');
        $('#chat-avatar').src = pic;
        $('#chat-name').textContent = S.group.name;
        const muted = (S.group.disabled_members || []).length;
        $('#chat-sub').textContent = `${S.members.length} members${muted ? ` (${muted} muted)` : ''} · ${modelLabel()}`;
        return;
    }
    $('#chat-avatar').src = api.avatarThumb(S.char.avatar);
    $('#chat-name').textContent = S.char.name;
    $('#chat-sub').textContent = `${modelLabel()} · ${currentPersona().name}${S.settings && ui().combatOn && ui().interactive ? ' · ⚔️ combat HUD' : ''}`;
}

/** Chat background: a picture a message asked for, the chat's locked background, or the character's own. */
function applyBackground() {
    const box = $('#messages');
    const v = ui().visuals;
    let url = null;
    if (v.on && v.backgrounds) {
        const locked = S.header?.chat_metadata?.custom_background;
        const m = typeof locked === 'string' && locked.match(/url\(["']?(.+?)["']?\)/);
        const own = S.assets.get((isGroup() ? S.members[0] : S.char)?.avatar)?.backgrounds?.[0]?.path;
        url = S.bg || (m ? m[1] : null) || own || null;
    }
    box.classList.toggle('has-bg', !!url);
    box.style.setProperty('--chat-bg', url ? `url("${String(url).replace(/"/g, '%22')}")` : 'none');
}

function lastCharIndex() {
    for (let i = S.messages.length - 1; i >= 0; i--) if (!S.messages[i].is_user && !S.messages[i].is_system) return i;
    return -1;
}

function disposeApps(root) {
    root?.querySelectorAll?.('iframe.st-app').forEach(f => f.dispatchEvent(new Event('stm-dispose')));
}

function renderMessages() {
    const box = $('#messages');
    disposeApps(box);
    box.textContent = '';
    S.bg = null;
    const banner = regexBanner();
    if (banner) box.append(banner);
    S.messages.forEach((m, i) => box.append(messageNode(m, i)));
    applyBackground();
    showCtxNote();
    scrollToEnd();
}

/** Characters (and presets) can bring regex scripts; like SillyTavern, they only run once you allow them. */
function regexBanner() {
    const ext = (S.settings.extension_settings ??= {});
    const u = ui();
    const chars = isGroup() ? S.members : [S.char];
    const waiting = chars.filter(c => {
        const list = c?.data?.extensions?.regex_scripts;
        return Array.isArray(list) && list.length && !ext.character_allowed_regex?.includes(c.avatar) && !u.regexDismissed.includes(c.avatar);
    });
    if (!waiting.length) return null;
    const n = waiting.reduce((k, c) => k + c.data.extensions.regex_scripts.length, 0);
    const who = waiting.map(c => c.name).join(', ');
    const box = el('div', { class: 'regex-banner' },
        el('span', {}, `${who} came with ${n} regex script${n === 1 ? '' : 's'}. They can change how messages look or what is sent to the model.`),
        el('div', { class: 'btn-row' },
            el('button', { class: 'btn small', onclick: () => creator.regexManager(waiting[0]) }, 'Look first'),
            el('button', { class: 'btn small', onclick: () => { u.regexDismissed.push(...waiting.map(c => c.avatar)); persistSettings(); box.remove(); } }, 'Not now'),
            el('button', {
                class: 'btn small primary', onclick: () => {
                    ext.character_allowed_regex = [...new Set([...(ext.character_allowed_regex || []), ...waiting.map(c => c.avatar)])];
                    persistSettings(); renderMessages(); toast('Regex scripts allowed');
                },
            }, 'Allow')));
    return box;
}

function rerenderMessage(i) {
    const node = document.querySelector(`.msg[data-i="${i}"]`);
    disposeApps(node);
    if (node) node.replaceWith(messageNode(S.messages[i], i));
    applyBackground();
}

function messageNode(m, i) {
    if (m.is_system) return el('div', { class: 'msg sys', 'data-i': i });
    const isLast = i === S.messages.length - 1;
    const node = el('div', { class: `msg ${m.is_user ? 'user' : 'char'}`, 'data-i': i });
    const author = m.is_user ? null : authorOf(m);
    const avatarSrc = m.is_user
        ? (m.force_avatar ? '/' + m.force_avatar.replace(/^\//, '') : api.personaThumb(S.settings.user_avatar))
        : api.avatarThumb(author?.avatar || S.char.avatar);
    const head = el('div', { class: 'msg-head' }, el('img', { src: avatarSrc, alt: '' }), el('b', {}, m.name));
    const body = el('div', { class: 'msg-body' });
    const wrap = el('div', { class: 'msg-wrap', style: m.is_user ? '' : 'width:100%' }, head);
    const sprite = !m.is_user && spriteNode(m, i, author);
    if (sprite) wrap.append(sprite);
    const reasoning = m.extra?.reasoning;
    if (!m.is_user && reasoning) {
        wrap.append(el('details', { class: 'thinking' }, el('summary', {}, 'Thinking'), el('div', {}, reasoning)));
    }
    body.innerHTML = messageHtml(m, i);
    const imgs = (m.extra?.media || []).filter(x => x?.type === 'image' && x.url);
    if (imgs.length) {
        wrap.append(el('div', { class: 'msg-images' + (imgs.length > 1 ? ' multi' : '') },
            ...imgs.map(x => el('img', { src: '/' + String(x.url).replace(/^\//, ''), alt: x.title || 'Attached picture', loading: 'lazy', onclick: (e) => { e.stopPropagation(); openLightbox(e.currentTarget.src); } }))));
    }
    if (m.mes || !imgs.length) wrap.append(body);
    node.append(wrap);
    if (!m.is_user) makeInteractive(body, wrap, i);

    body.addEventListener('click', (ev) => {
        if (ev.target.closest('a, button, input, select, textarea, label, iframe, .ui-bar')) return;
        if (S.busy) return;
        messageActions(i);
    });

    if (!m.is_user && isLast) {
        const count = Array.isArray(m.swipes) ? m.swipes.length : 1;
        const id = (m.swipe_id ?? 0) + 1;
        const bar = el('div', { class: 'swipe-bar' },
            el('button', { 'aria-label': 'Previous version', onclick: () => swipe(-1), disabled: id <= 1 || undefined }, icon(ICONS.left)),
            el('span', { class: 'swipe-count' }, `${id}/${count}`),
            el('button', { 'aria-label': 'Next version', onclick: () => swipe(1) }, icon(ICONS.right)),
            el('span', { class: 'spacer' }),
            el('button', { 'aria-label': 'Message actions', onclick: () => messageActions(i) }, icon(ICONS.more)));
        wrap.append(bar);
        attachSwipeGesture(body);
    }
    return node;
}

function attachSwipeGesture(body) {
    let x0 = null; let y0 = null; let dx = 0; let locked = null;
    body.addEventListener('touchstart', (e) => {
        if (S.busy || e.touches.length !== 1) return;
        if (e.target.closest?.('button, input, select, textarea, label, iframe, .ui-bar')) return;
        x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; locked = null;
    }, { passive: true });
    body.addEventListener('touchmove', (e) => {
        if (x0 === null) return;
        const mx = e.touches[0].clientX - x0;
        const my = e.touches[0].clientY - y0;
        if (locked === null && (Math.abs(mx) > 12 || Math.abs(my) > 12)) locked = Math.abs(mx) > Math.abs(my) * 1.4 ? 'x' : 'y';
        if (locked !== 'x') return;
        dx = mx;
        body.closest('.msg')?.classList.add('dragging');
        body.style.transform = `translateX(${dx * 0.6}px)`;
        body.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 500));
    }, { passive: true });
    const end = () => {
        if (x0 === null) return;
        body.closest('.msg')?.classList.remove('dragging');
        body.style.transform = '';
        body.style.opacity = '';
        if (locked === 'x' && Math.abs(dx) > 70) swipe(dx < 0 ? 1 : -1);
        x0 = null;
    };
    body.addEventListener('touchend', end);
    body.addEventListener('touchcancel', end);
}

function scrollToEnd() {
    const box = $('#messages');
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

function nearBottom() {
    const box = $('#messages');
    return box.scrollHeight - box.scrollTop - box.clientHeight < 140;
}

// ------------------------------------------------------------------------
// Generation
// ------------------------------------------------------------------------
async function loadWorldBooks() {
    const names = new Set(S.settings.world_info_settings?.world_info?.globalSelect || []);
    const chars = isGroup() ? enabledMembers() : [S.char];
    const embedded = [];
    for (const c of chars) {
        const linked = c?.data?.extensions?.world;
        if (linked) names.add(linked);
        else if (c?.data?.character_book?.entries) embedded.push(c.data.character_book);
    }
    const books = [];
    for (const n of names) {
        const b = await api.getWorld(n);
        if (b) books.push(b);
    }
    // Embedded books that were never imported: convert the V2 card format on the fly.
    for (const book of embedded) books.push(creator.bookFromCard(book));
    return books;
}

function generationBody(messages, c = conn()) {
    const o = oai();
    const body = {
        messages,
        model: c.model,
        chat_completion_source: c.source,
        temperature: Number(o.temp_openai ?? 1),
        frequency_penalty: Number(o.freq_pen_openai ?? 0),
        presence_penalty: Number(o.pres_pen_openai ?? 0),
        top_p: Number(o.top_p_openai ?? 1),
        max_tokens: Number(o.openai_max_tokens ?? 300),
        stream: o.stream_openai !== false,
        include_reasoning: !!o.show_thoughts,
    };
    if (Number(o.top_k_openai) > 0) body.top_k = Number(o.top_k_openai);
    if (o.reasoning_effort && o.reasoning_effort !== 'auto') body.reasoning_effort = o.reasoning_effort;
    if (Number(o.seed) >= 0) body.seed = Number(o.seed);
    if (c.source === 'openrouter') {
        if (Number(o.min_p_openai) > 0) body.min_p = Number(o.min_p_openai);
        if (Number(o.top_a_openai) > 0) body.top_a = Number(o.top_a_openai);
        if (Number(o.repetition_penalty_openai) && Number(o.repetition_penalty_openai) !== 1) body.repetition_penalty = Number(o.repetition_penalty_openai);
        const rule = modelRule(c.model);
        if (rule.only.length) {
            // "Only these": SillyTavern sends this as the provider order with fallbacks off.
            body.provider = rule.only;
            body.allow_fallbacks = false;
        } else if (Array.isArray(o.openrouter_providers) && o.openrouter_providers.length) {
            body.provider = o.openrouter_providers;
            body.allow_fallbacks = o.openrouter_allow_fallbacks ?? true;
        }
        // Providers you ticked whose precision OpenRouter doesn't list are trusted, so "unknown" is allowed for them.
        if (rule.precise) body.quantizations = rule.only.length && rule.trustUnknown ? [...PRECISE_QUANTS, 'unknown'] : PRECISE_QUANTS;
        body.middleout = o.openrouter_middleout || 'auto';
    } else if (c.local) {
        body.custom_url = c.customUrl;
        if (Number(o.min_p_openai) > 0) body.min_p = Number(o.min_p_openai);
        if (Number(o.repetition_penalty_openai) && Number(o.repetition_penalty_openai) !== 1) body.repeat_penalty = Number(o.repetition_penalty_openai);
    } else {
        body.custom_url = c.customUrl;
        body.custom_include_body = o.custom_include_body || '';
        body.custom_exclude_body = o.custom_exclude_body || '';
        body.custom_include_headers = o.custom_include_headers || '';
        if (o.custom_prompt_post_processing) body.custom_prompt_post_processing = o.custom_prompt_post_processing;
    }
    return body;
}

/**
 * mode: 'normal' (new reply), 'swipe' (new version of last reply), 'regenerate' (replace current version),
 *       'continue' (extend last reply), 'impersonate' (write a user message into the input box)
 * opts.speaker: in a group, the member who should reply (otherwise the group's reply order decides).
 * opts.userInput: true when this follows a message you just sent (affects who replies in a group).
 */
async function generate(mode = 'normal', opts = {}) {
    if (S.busy) return;
    if (!isGroup()) return generateOne(mode, { ...opts, speaker: S.char });
    if (!S.members.length) { toast('This group has no members. Add some in the group settings.'); return; }
    if (mode === 'impersonate') {
        const last = G.lastSpeaker(S.messages, S.members);
        return generateOne(mode, { ...opts, speaker: S.members.find(c => c.avatar === last) || S.members[0] });
    }
    let speakers;
    if (opts.speaker) speakers = [opts.speaker.avatar];
    else if (mode !== 'normal') {
        const last = G.lastSpeaker(S.messages, S.members);
        if (!last) { toast('The member who wrote that reply is no longer in the group.'); return; }
        speakers = [last];
    } else {
        const members = enabledMembers();
        const lastMsg = S.messages.at(-1);
        const strategy = Number(S.group.activation_strategy ?? G.STRATEGY.NATURAL);
        const input = opts.userInput ? (lastMsg?.mes || '') : (lastMsg && !lastMsg.is_system ? lastMsg.mes : '');
        if (strategy === G.STRATEGY.LIST) speakers = G.activateList(members);
        else if (strategy === G.STRATEGY.POOLED) speakers = G.activatePooled(members, S.messages, !!opts.userInput);
        else if (strategy === G.STRATEGY.MANUAL) speakers = opts.userInput || !members.length ? [] : [members[Math.floor(Math.random() * members.length)].avatar];
        else speakers = G.activateNatural(members, input, lastMsg, !!S.group.allow_self_responses, !!opts.userInput);
        if (!speakers.length) {
            if (strategy === G.STRATEGY.MANUAL) toast('Pick who replies from the + menu');
            else toast('Everyone in this group is muted. Unmute someone in the group settings.');
            return;
        }
    }
    S.groupStop = false;
    let m = mode;
    for (const av of speakers) {
        if (S.groupStop) break;
        const speaker = S.members.find(c => c.avatar === av);
        if (!speaker) continue;
        const ok = await generateOne(m, { ...opts, speaker });
        if (ok === false) break;
        m = 'normal';
    }
    S.groupStop = false;
}

/** Messages for the prompt, with the summary kept in step (see showCtxNote and memorySheet). */
function promptFor({ ch, promptHistory, persona, wi, mode, useConn, memory }) {
    // An on-device model only has the context it was started with.
    const promptOai = useConn.local
        ? { ...oai(), openai_max_context: Math.min(Number(oai().openai_max_context) || 8192, Number(localCfg().ctx) || 4096) }
        : oai();
    let group = null;
    if (isGroup()) {
        const sub = (t, c) => substitute(t, { ...macroCtx(c), charName: c.name, char: c });
        const joinMode = Number(S.group.generation_mode || 0);
        group = {
            names: groupNames(),
            cards: G.joinedCards(S.group, S.members, ch.avatar, sub),
            // In "join" modes every member's character note is used, like SillyTavern.
            depthPrompts: joinMode ? S.members.filter(c => joinMode === G.GEN_MODE.APPEND_DISABLED || !(S.group.disabled_members || []).includes(c.avatar) || c.avatar === ch.avatar)
                .map(c => ({ ...(c.data?.extensions?.depth_prompt || {}), charName: c.name })) : null,
        };
    }
    return buildPrompt({
        oai: promptOai, powerUser: pu(), char: ch, history: promptHistory, userName: persona.name,
        persona: persona.description, wi, impersonate: mode === 'impersonate', continuing: mode === 'continue', model: conn().model,
        group, memory, extraInject: scenario?.noteInject() || [],
        regex: (text, isUser, depth) => rx(text, isUser ? PLACEMENT.USER_INPUT : PLACEMENT.AI_OUTPUT, { isPrompt: true, depth }, ch),
    });
}

/** One reply from one character. Returns false if it was stopped or failed. */
async function generateOne(mode, opts) {
    if (S.busy) return false;
    const ch = opts.speaker || S.char;
    const imp = mode === 'impersonate' ? impConn() : null;
    if (imp && !connReady(imp)) { openSettings('connection'); toast(imp.source === 'openrouter' ? 'Save an OpenRouter key to use that model for writing your replies' : 'Set your OpenAI-compatible URL to use that model for writing your replies'); return false; }
    if (!imp && !isConnected()) { openSettings('connection'); toast('Set up a connection first'); return false; }
    const useConn = imp || conn();
    if (useConn.local) {
        try { await ensureLocal(); } catch (e) { toast(e.message, 5000); return false; }
    }
    const persona = currentPersona();
    const history = S.messages.filter(m => !m.is_system);
    let target = null;
    let base = '';
    let promptHistory = history;

    if (mode === 'swipe' || mode === 'regenerate') {
        const li = lastCharIndex();
        if (li !== S.messages.length - 1) return generateOne('normal', opts);
        target = S.messages[li];
        promptHistory = S.messages.slice(0, li).filter(m => !m.is_system);
    } else if (mode === 'continue') {
        const li = lastCharIndex();
        if (li !== S.messages.length - 1) return generateOne('normal', opts);
        target = S.messages[li];
        base = target.mes;
    }
    // The real message objects behind promptHistory (compaction below makes copies).
    const promptSource = promptHistory;

    const macro = { ...macroCtx(ch), charName: ch.name, char: ch };
    const books = await loadWorldBooks().catch(() => []);
    const wi = activateWorldInfo(books, promptHistory, macro, S.settings.world_info_settings || {},
        { regex: (text, depth) => rx(text, PLACEMENT.WORLD_INFO, { isPrompt: true, depth }, ch) });
    if (ui().compactOld) promptHistory = compactHistory(promptHistory);

    const useMemory = ui().memoryOn && mode !== 'impersonate';
    const memSet = MEM.memorySettings(S.settings);
    const memoryFor = (text) => (text ? { text: MEM.formatMemory(text, memSet.template), position: memSet.position, depth: memSet.depth, role: memSet.role } : null);
    let latest = useMemory ? latestIn(promptSource) : { text: '', index: -1 };
    let built = promptFor({ ch, promptHistory, persona, wi, mode, useConn, memory: memoryFor(latest.text) });

    // Memory summary: when older messages no longer fit, fold them into the summary first.
    if (useMemory && built.stats.kept < built.stats.total) {
        const dropped = built.stats.total - built.stats.kept;
        if (latest.index + 1 < dropped) {
            const upTo = Math.max(dropped, Math.min(promptSource.length - 2, dropped + Number(memSet.promptInterval || 10)));
            const fresh = await updateMemory(promptSource, latest, upTo, useConn);
            if (fresh) {
                latest = fresh;
                built = promptFor({ ch, promptHistory, persona, wi, mode, useConn, memory: memoryFor(latest.text) });
            }
        }
    }
    let { messages, stats, startContent } = built;
    messages = await inlineImages(messages);
    messages = addInteractiveGuide(messages, macro, startContent);
    if (mode === 'continue') {
        messages.push({ role: 'system', content: substitute(oai().continue_nudge_prompt || '[Continue your last message without repeating its original content.]', macro) });
    }

    // Prepare the message we stream into.
    const started = nowIso();
    if (mode === 'normal') {
        target = {
            name: ch.name, is_user: false, is_system: false, send_date: started, mes: '',
            extra: { api: 'openai', model: conn().model }, swipe_id: 0, swipes: [''],
            swipe_info: [{ send_date: started, gen_started: started, extra: {} }],
        };
        if (isGroup()) { target.original_avatar = ch.avatar; target.force_avatar = api.avatarThumb(ch.avatar); }
        S.messages.push(target);
    } else if (mode === 'swipe') {
        target.swipes ??= [target.mes];
        target.swipe_info ??= target.swipes.map(() => ({ send_date: target.send_date, extra: {} }));
        target.swipes.push('');
        target.swipe_info.push({ send_date: started, gen_started: started, extra: {} });
        target.swipe_id = target.swipes.length - 1;
        target.mes = '';
        target.extra = { ...(target.extra || {}), reasoning: '', stm_expression: undefined };
    } else if (mode === 'regenerate') {
        target.mes = '';
        target.extra = { ...(target.extra || {}), reasoning: '', stm_expression: undefined };
    }

    S.ctxNote = (mode !== 'impersonate' && stats.kept < stats.total) ? { ...stats, memory: !!latest.text } : null;
    document.querySelectorAll('.ctx-note').forEach(n => n.remove());
    setBusy(true);
    const ctrl = new AbortController();
    S.abort = ctrl;
    const idx = target ? S.messages.indexOf(target) : -1;
    if (mode === 'normal') $('#messages').append(messageNode(target, idx));
    else if (target) rerenderMessage(idx);
    let bodyNode = target ? document.querySelector(`.msg[data-i="${idx}"] .msg-body`) : null;
    if (bodyNode && !base) bodyNode.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    scrollToEnd();

    let result = { text: '', reasoning: '' };
    let error = null;
    let aborted = false;
    let lastPaint = 0;
    // Gibberish guard: watches the thinking and the reply separately.
    let soupHit = null;
    const soupBase = S.messages.slice(-6).map(m => m.mes || '').join('\n');
    const soup = ui().soupGuard ? { reasoning: new SoupWatch(soupBase), text: new SoupWatch(soupBase) } : null;
    try {
        result = await api.generate(generationBody(messages, useConn), {
            signal: ctrl.signal,
            onDelta: ({ text, reasoning }) => {
                result = { text, reasoning };
                if (soup && !soupHit) {
                    const r = soup.reasoning.check(reasoning);
                    const t = r ? null : soup.text.check(text);
                    if (r || t) { soupHit = { field: r ? 'reasoning' : 'text', cutAt: (r || t).cutAt, kind: (r || t).kind }; ctrl.abort(); return; }
                }
                if (mode === 'impersonate') { $('#input').value = text; autoGrow(); return; }
                const now = performance.now();
                if (now - lastPaint < 60) return;
                lastPaint = now;
                const stick = nearBottom();
                target.mes = base + text;
                if (reasoning) target.extra.reasoning = reasoning;
                bodyNode = document.querySelector(`.msg[data-i="${idx}"] .msg-body`);
                if (bodyNode) {
                    bodyNode.innerHTML = messageHtml(target, idx);
                    bodyNode.classList.add('caret');
                }
                if (reasoning && !text) {
                    const th = document.querySelector(`.msg[data-i="${idx}"] .thinking div`);
                    if (th) th.textContent = reasoning; else rerenderMessage(idx);
                }
                if (stick) scrollToEnd();
            },
        });
    } catch (e) {
        if (e.name !== 'AbortError') error = e;
        else if (!soupHit) aborted = true;
    }

    setBusy(false);
    S.abort = null;
    const finished = nowIso();
    if (mode === 'impersonate') {
        if (result.text) { $('#input').value = rx(result.text.trim(), PLACEMENT.USER_INPUT, {}, ch); autoGrow(); }
        if (error) toast(error.message, 5000);
        return !error;
    }

    if (soupHit) {
        result[soupHit.field] = (result[soupHit.field] || '').slice(0, soupHit.cutAt).replace(/\s+$/, '');
        const where = soupHit.field === 'reasoning' ? 'thinking' : 'reply';
        if (!result.text) {
            error = new Error(soupHit.kind === 'loop'
                ? `Stopped: the model's ${where} got stuck repeating itself, so nothing usable came back.`
                : `Stopped: the model's ${where} turned into gibberish, so nothing usable came back.`);
            error.soup = true;
        }
    }
    const retrySoup = () => generate(mode === 'continue' || mode === 'regenerate' ? mode : (S.messages.at(-1)?.is_user ? 'normal' : 'swipe'), { soupRetried: true, speaker: isGroup() ? ch : undefined });
    const soupNote = (msg) => el('div', { class: 'msg-error soup' }, el('span', {}, msg),
        el('button', { class: 'btn small', onclick: (e) => { e.currentTarget.parentElement.remove(); retrySoup(); } }, 'Try again'));
    const autoRetry = soupHit && ui().soupRetry && !opts.soupRetried;

    let text = result.text || '';
    if (mode !== 'continue') text = text.replace(/^\s+/, '');
    // "Character replies" regex scripts change the stored reply, like in SillyTavern.
    target.mes = rx((base + text).replace(/\s+$/, ''), PLACEMENT.AI_OUTPUT, {}, ch);
    if (result.reasoning) target.extra.reasoning = rx(result.reasoning, PLACEMENT.REASONING, {}, ch);

    if (!target.mes && !error && mode !== 'continue') error = new Error(aborted ? 'Stopped before the model wrote anything.' : 'The model returned an empty reply.');

    if (error && !target.mes) {
        // Undo the empty placeholder.
        if (mode === 'normal') S.messages.splice(idx, 1);
        else if (mode === 'swipe') {
            target.swipes.pop(); target.swipe_info.pop();
            target.swipe_id = target.swipes.length - 1;
            target.mes = target.swipes[target.swipe_id];
        }
        renderMessages();
        if (!aborted) $('#messages').append(error.soup ? soupNote(error.message) : el('div', { class: 'msg-error' }, error.message));
        scrollToEnd();
        if (mode === 'regenerate') saveChatSoon();
        if (autoRetry) { toast('The model went off the rails. Trying once more…'); retrySoup(); }
        return false;
    }

    if (Array.isArray(target.swipes)) {
        target.swipes[target.swipe_id ?? 0] = target.mes;
        const info = target.swipe_info?.[target.swipe_id ?? 0];
        if (info) { info.gen_finished = finished; info.extra = { ...(info.extra || {}), reasoning: target.extra.reasoning || undefined, model: conn().model }; }
    }
    target.gen_finished = finished;
    target.extra.model = conn().model;
    target.extra.api = 'openai';
    if (soupHit) target.extra.stopped_gibberish = true;
    rerenderMessage(idx);
    if (error) $('#messages').append(el('div', { class: 'msg-error' }, error.message));
    if (soupHit && !autoRetry) $('#messages').append(soupNote(`Stopped early: the model's ${soupHit.field === 'reasoning' ? 'thinking' : 'reply'} ${soupHit.kind === 'loop' ? 'got stuck repeating itself' : 'turned into gibberish'}. The part before that was kept.`));
    showCtxNote();
    scrollToEnd();
    await saveChatNow();
    // Emotion picture for the new reply (only when character pictures are turned on).
    detectExpression(target, ch, useConn).catch(e => console.warn('Emotion check failed:', e));
    if (autoRetry) { toast('The model went off the rails. Trying once more…'); retrySoup(); }
    return !aborted && !error;
}

function fmtTokens(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return `${+(n / 1000000).toFixed(2)}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}k`;
    return String(n);
}

function showCtxNote() {
    document.querySelectorAll('.ctx-note').forEach(n => n.remove());
    const st = S.ctxNote;
    if (!st) return;
    const text = st.kept <= 1
        ? `Only your last message fit in the ${fmtTokens(st.context)} context, so the model can't see the rest of this chat (${st.total} messages).`
        : `Only the last ${st.kept} of ${st.total} messages fit in the ${fmtTokens(st.context)} context. Older messages weren't sent.`;
    const raise = el('button', { class: 'btn small', onclick: () => openSettings('preset') }, 'Raise context size');
    const note = el('div', { class: 'ctx-note' }, el('span', {}, text));
    if (!ui().memoryOn) {
        // Memory is never turned on by itself: this is where it is offered.
        note.append(
            el('span', { class: 'ctx-q' }, 'Turn on memory summary? The model then keeps a short summary of what it can no longer see. It costs an extra request now and then.'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn small primary', onclick: () => turnOnMemory() }, 'Turn on memory'),
                raise));
    } else {
        note.append(
            el('span', { class: 'ctx-q' }, st.memory ? 'A memory summary covers the older messages.' : 'Memory summary is on; it updates with the next reply.'),
            el('div', { class: 'btn-row' }, el('button', { class: 'btn small', onclick: () => memorySheet() }, 'Memory'), raise));
    }
    $('#messages').append(note);
}

function turnOnMemory() {
    ui().memoryOn = true;
    MEM.memorySettings(S.settings);
    persistSettings();
    if (S.ctxNote) S.ctxNote.memory = false;
    showCtxNote();
    toast('Memory summary on. It updates with the next reply.');
}

/** The newest summary among these messages: { text, index } (index into the list). */
function latestIn(list) {
    for (let i = list.length - 1; i >= 0; i--) {
        const v = list[i]?.extra?.memory;
        if (typeof v === 'string' && v.trim()) return { text: v, index: i };
    }
    return { text: '', index: -1 };
}

/**
 * Folds list[latest.index + 1 .. upTo) into the summary and stores it on list[upTo - 1]
 * (message.extra.memory, as SillyTavern's Summarize does). Returns the new { text, index } or null.
 */
async function updateMemory(list, latest, upTo, useConn = conn(), { quiet = false } = {}) {
    const ms = MEM.memorySettings(S.settings);
    const from = Math.max(0, latest.index + 1);
    if (upTo <= from) return null;
    const lines = list.slice(from, upTo).map(m => {
        const t = String(m.mes || '').replace(/```html[\s\S]*?```/gi, '[app]').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim();
        return `${m.name || (m.is_user ? currentPersona().name : chatTitle())}: ${t}`;
    }).filter(l => l.length > 3);
    if (!lines.length) return null;
    const ctxSize = useConn.local ? Math.min(Number(oai().openai_max_context) || 8192, Number(localCfg().ctx) || 4096) : (Number(oai().openai_max_context) || 8192);
    const words = Number(ms.promptWords) || 200;
    const budget = Math.max(800, ctxSize - words * 2 - 700);
    const chunks = MEM.chunkLines(lines, budget, estimateTokens);
    let summary = latest.text || '';
    const notice = quiet ? null : el('div', { class: 'ctx-note memo-busy' }, el('span', {}, 'Updating the memory summary…'));
    if (notice) { $('#messages').append(notice); scrollToEnd(); }
    try {
        for (const chunk of chunks) {
            const msgs = MEM.summaryRequest({ previous: summary, lines: chunk, prompt: ms.prompt, words });
            const r = await api.generate({ ...generationBody(msgs, useConn), stream: false, max_tokens: Math.max(400, words * 3) });
            const clean = MEM.cleanSummary(r.text);
            if (clean) summary = clean;
        }
    } catch (e) {
        toast('Memory summary failed: ' + e.message, 5000);
        return null;
    } finally { notice?.remove(); }
    if (!summary || summary === latest.text) return null;
    const holder = list[upTo - 1];
    holder.extra ??= {};
    holder.extra.memory = summary;
    saveChatSoon();
    return { text: summary, index: upTo - 1 };
}

/** View, edit or rebuild the summary. */
function memorySheet() {
    const u = ui();
    const list = S.messages.filter(m => !m.is_system);
    const latest = latestIn(list);
    const ta = el('textarea', { rows: 10, placeholder: 'No summary yet. It is written when the chat no longer fits in the context, or when you tap “Update now”.' });
    ta.value = latest.text;
    const status = el('p', { class: 'status-line' }, latest.text
        ? `Covers messages 1–${latest.index + 1} of ${list.length}.`
        : '');
    const busy = (b) => { root.querySelectorAll('button').forEach(x => { x.disabled = b; }); };
    const run = async (fromScratch) => {
        if (!isConnected()) { toast('Set up a connection first'); return; }
        busy(true);
        status.className = 'status-line'; status.textContent = 'Summarising… this can take a minute.';
        const c = conn();
        if (c.local) { try { await ensureLocal(); } catch (e) { status.textContent = e.message; busy(false); return; } }
        const base = fromScratch ? { text: '', index: -1 } : latest;
        if (fromScratch) list.forEach(m => { if (m.extra?.memory) delete m.extra.memory; });
        const upTo = Math.max(base.index + 2, list.length - 2);
        const r = await updateMemory(list, base, Math.min(upTo, list.length), c, { quiet: true });
        busy(false);
        if (r) { memorySheet(); toast('Memory summary updated'); } else { status.className = 'status-line err'; status.textContent = 'Nothing new to summarise yet.'; }
    };
    const onCb = el('input', { type: 'checkbox' });
    onCb.checked = !!u.memoryOn;
    onCb.addEventListener('change', () => { u.memoryOn = onCb.checked; persistSettings(); showCtxNote(); });
    const root = el('div', {},
        el('h2', {}, 'Memory summary'),
        el('label', { class: 'toggle' }, el('span', {}, 'Keep a summary of older messages'), onCb),
        el('p', { class: 'hint' }, 'When the chat grows past the context size, older messages are folded into this summary, which is sent with every reply. It is saved in the chat, so the full SillyTavern interface (Summarize) uses it too.'),
        el('label', { class: 'field' }, el('span', {}, 'Summary'), ta),
        status,
        el('div', { class: 'btn-row' },
            el('button', {
                class: 'btn primary', onclick: () => {
                    const holder = latest.index >= 0 ? list[latest.index] : list.at(-2) || list.at(-1);
                    if (!holder) return;
                    holder.extra ??= {};
                    holder.extra.memory = ta.value.trim();
                    saveChatSoon(); toast('Summary saved');
                },
            }, 'Save'),
            el('button', { class: 'btn', onclick: () => run(false) }, 'Update now')),
        el('button', { class: 'btn block', style: 'margin-top:10px', onclick: (ev) => { if (confirmTwice(ev.currentTarget, 'Tap again to rebuild')) run(true); } }, 'Rebuild from the start'),
        el('p', { class: 'hint', style: 'margin-top:10px' }, 'Summary length, the instruction and where it goes in the prompt are under Settings → Advanced → Memory summary.'));
    openSheet(root, { tall: true });
}

function setBusy(b) {
    S.busy = b;
    $('#btn-send').classList.toggle('busy', b);
    $('#btn-send').setAttribute('aria-label', b ? 'Stop' : 'Send');
    if (!b) document.querySelectorAll('.caret').forEach(n => n.classList.remove('caret'));
}

async function send() {
    if (S.busy) { S.groupStop = true; S.abort?.abort(); return; }
    const input = $('#input');
    // "Your messages" regex scripts change what is stored, like in SillyTavern.
    const text = rx(input.value.trim(), PLACEMENT.USER_INPUT);
    document.querySelectorAll('.msg-error').forEach(n => n.remove());
    if (text || S.pending.length) {
        const persona = currentPersona();
        const extra = {};
        if (S.pending.length) {
            $('#btn-send').disabled = true;
            try {
                extra.media = await uploadPending();
                extra.media_index = extra.media.length - 1;
                extra.inline_image = true;
            } catch (e) {
                toast(e.message, 4000);
                return;
            } finally { $('#btn-send').disabled = false; }
            clearPending();
        }
        S.messages.push({
            name: persona.name, is_user: true, is_system: false, send_date: nowIso(), mes: text, extra,
            force_avatar: persona.file ? `User Avatars/${persona.file}` : undefined,
        });
        input.value = '';
        autoGrow();
        renderMessages();
        saveChatSoon();
        await generate('normal', { userInput: true });
        return;
    }
    // Empty send: ask for another reply.
    if (!S.messages.length) return;
    await generate('normal');
}

function swipe(dir) {
    if (S.busy) return;
    const i = S.messages.length - 1;
    const m = S.messages[i];
    if (!m || m.is_user) return;
    m.swipes ??= [m.mes];
    const cur = m.swipe_id ?? 0;
    const next = cur + dir;
    if (next < 0) return;
    if (next >= m.swipes.length) {
        // Past the last version: generate a new one (a greeting with no history just cycles).
        if (i === 0) return;
        generate('swipe');
        return;
    }
    m.swipes[cur] = m.mes;
    m.swipe_id = next;
    m.mes = m.swipes[next];
    const info = m.swipe_info?.[next];
    m.extra = { ...(m.extra || {}), reasoning: info?.extra?.reasoning || '', stm_expression: info?.extra?.stm_expression };
    rerenderMessage(i);
    saveChatSoon();
}

function autoGrow() {
    const t = $('#input');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, window.innerHeight * 0.4) + 'px';
}

// ------------------------------------------------------------------------
// Sheets
// ------------------------------------------------------------------------
function openSheet(content, { tall = false } = {}) {
    S.sheetGuard = null;
    const body = $('#sheet-body');
    body.textContent = '';
    body.append(content);
    $('#sheet').classList.toggle('tall', tall);
    $('#sheet').hidden = false;
    $('#scrim').hidden = false;
    body.scrollTop = 0;
}

function closeSheet(silent = false, force = false) {
    if ($('#sheet').hidden) return;
    // An open editor with unsaved changes can ask to stay open once.
    if (S.sheetGuard && !force && !silent && !S.sheetGuard()) return;
    S.sheetGuard = null;
    $('#sheet').hidden = true;
    $('#scrim').hidden = true;
    const inChat = /^#\/(chat|group)\//.test(location.hash);
    if (!silent && (S.char || S.group) && inChat) renderChatHeader();
    if (!silent && !inChat && !location.hash.startsWith('#/tree/')) renderChars();
}

function actionItem(iconName, label, fn, cls = '') {
    return el('button', { class: `list-item ${cls}`, onclick: () => { closeSheet(true); fn(); } }, icon(ICONS[iconName]), el('span', { class: 'li-main' }, label));
}

function messageActions(i) {
    const m = S.messages[i];
    const isLast = i === S.messages.length - 1;
    const items = [
        actionItem('edit', 'Edit', () => editMessage(i)),
        actionItem('copy', 'Copy text', async () => {
            try { await navigator.clipboard.writeText(m.mes); toast('Copied'); } catch { toast('Copy failed'); }
        }),
    ];
    if (!m.is_user && isLast && i > 0) {
        items.push(actionItem('redo', 'Regenerate', () => generate('regenerate')));
        items.push(actionItem('play', 'Continue', () => generate('continue')));
    }
    if (!isLast) items.push(actionItem('branch', 'Start a new chat from here', () => branchFrom(i)));
    const versions = (!m.is_user && isLast && Array.isArray(m.swipes)) ? m.swipes.length : 1;
    if (versions > 1) {
        const cur = m.swipe_id ?? 0;
        items.push(actionItem('trash', `Delete this version (${cur + 1}/${versions})`, () => {
            m.swipes.splice(cur, 1);
            if (Array.isArray(m.swipe_info)) m.swipe_info.splice(cur, 1);
            m.swipe_id = Math.min(cur, m.swipes.length - 1);
            m.mes = m.swipes[m.swipe_id];
            const info = m.swipe_info?.[m.swipe_id];
            m.extra = { ...(m.extra || {}), reasoning: info?.extra?.reasoning || '' };
            if (info?.send_date) m.send_date = info.send_date;
            rerenderMessage(i); saveChatSoon();
        }, 'danger'));
    }
    items.push(actionItem('trash', versions > 1 ? `Delete all ${versions} versions` : 'Delete message', () => {
        S.messages.splice(i, 1); renderMessages(); saveChatSoon();
    }, 'danger'));
    if (!isLast) items.push(actionItem('trash', 'Delete this and everything after', () => {
        S.messages.splice(i); renderMessages(); saveChatSoon();
    }, 'danger'));
    openSheet(el('div', { class: 'action-list' }, ...items));
}

async function branchFrom(i) {
    const keep = S.messages.slice(0, i + 1).map(m => structuredClone(m));
    const oldName = S.chatFile;
    S.chatFile = `Branch #${i + 1} - ${chatTimestamp()}`;
    S.header = { ...structuredClone(S.header), create_date: chatTimestamp() };
    S.header.chat_metadata = { ...(S.header.chat_metadata || {}), integrity: uuid(), main_chat: oldName };
    S.messages = keep;
    await saveChatNow();
    await setCurrentChat(S.chatFile);
    renderChatHeader(); renderMessages();
    toast('Started a branch');
}

function editMessage(i) {
    const m = S.messages[i];
    const ta = el('textarea', { rows: 10 });
    ta.value = m.mes;
    openSheet(el('div', {},
        el('h2', {}, m.is_user ? 'Edit your message' : `Edit ${m.name}'s message`),
        el('label', { class: 'field' }, ta),
        el('div', { class: 'btn-row' },
            el('button', { class: 'btn', onclick: () => closeSheet() }, 'Cancel'),
            el('button', {
                class: 'btn primary', onclick: () => {
                    m.mes = rx(ta.value, m.is_user ? PLACEMENT.USER_INPUT : PLACEMENT.AI_OUTPUT, { isEdit: true }, m.is_user ? S.char : authorOf(m));
                    if (Array.isArray(m.swipes)) m.swipes[m.swipe_id ?? 0] = m.mes;
                    closeSheet(); rerenderMessage(i); saveChatSoon();
                },
            }, 'Save'))), { tall: true });
    setTimeout(() => ta.focus(), 50);
}

function toolsSheet() {
    const items = [
        actionItem('image', 'Attach a picture', () => pickImages()),
        actionItem('user', impConn() ? `Write my reply for me (${impConn().model.split('/').pop()})` : 'Write my reply for me', () => generate('impersonate')),
    ];
    const li = lastCharIndex();
    if (li === S.messages.length - 1 && li > 0) {
        items.push(actionItem('redo', 'Regenerate last reply', () => generate('regenerate')));
        items.push(actionItem('play', 'Continue last reply', () => generate('continue')));
    } else if (S.messages.length && S.messages.at(-1).is_user) {
        items.push(actionItem('play', 'Get a reply', () => generate('normal')));
    }
    if (isGroup()) items.push(actionItem('users', 'Choose who replies', () => speakerSheet()));
    items.push(actionItem('plus', 'New chat', () => startNewChat()));
    if (ui().memoryOn) items.push(actionItem('memory', 'Memory summary', () => memorySheet()));
    if (ui().visuals.on) items.push(actionItem('image', 'Chat background', () => backgroundSheet()));
    items.push(actionItem('edit', S.header?.chat_metadata?.scenariocrafter_note ? 'Scenario Crafter (note active)' : 'Scenario Crafter', () => scenario.open()));
    items.push(actionItem('swords', ui().combatOn ? 'Combat HUD: on (tap to turn off)' : 'Combat HUD: off (tap to turn on)', () => {
        const u = ui();
        u.combatOn = !u.combatOn;
        persistSettings();
        renderChatHeader();
        toast(u.combatOn ? 'Combat HUD on. Replies will end with a fight HUD.' : 'Combat HUD off');
    }));
    items.push(actionItem('chat', isGroup() ? `All chats in ${S.group.name}` : 'All chats with ' + S.char.name, () => chatsSheet()));
    items.push(actionItem('external', 'Open this chat in full SillyTavern', () => { closeSheet(true); openFullUi(); }));
    if (!isGroup()) items.push(actionItem('tree', 'Chat tree', () => { location.hash = '#/tree/' + encodeURIComponent(S.char.avatar); }));
    openSheet(el('div', { class: 'action-list' }, ...items));
}

/** Group chats: pick the member who writes the next reply. */
function speakerSheet() {
    const off = S.group.disabled_members || [];
    openSheet(el('div', {},
        el('h2', {}, 'Who replies?'),
        el('p', { class: 'hint' }, 'The member you pick writes the next reply, even if muted.'),
        el('div', { class: 'action-list' }, ...S.members.map(c => el('button', {
            class: 'list-item', onclick: () => { closeSheet(true); generate('normal', { speaker: c }); },
        }, el('img', { src: api.avatarThumb(c.avatar), alt: '' }),
        el('div', { class: 'li-main' }, el('b', {}, c.name), el('span', {}, off.includes(c.avatar) ? 'Muted' : (c.data?.creator_notes || c.description || '').replace(/\s+/g, ' ').slice(0, 70))))))));
}

/** Pick this chat's background from the characters' own backgrounds (saved like SillyTavern's chat background lock). */
async function backgroundSheet() {
    await loadVisuals();
    const chars = isGroup() ? S.members : [S.char];
    const bgs = chars.flatMap(c => (S.assets.get(c.avatar)?.backgrounds || []).map(b => ({ ...b, who: c.name })));
    const meta = (S.header.chat_metadata ??= {});
    const set = (url) => {
        if (url) meta.custom_background = `url("${encodeURI(decodeURI(url))}")`; else delete meta.custom_background;
        saveChatSoon(); applyBackground(); closeSheet(true);
    };
    openSheet(el('div', {},
        el('h2', {}, 'Chat background'),
        bgs.length ? el('div', { class: 'bg-grid' }, ...bgs.map(b => el('button', { class: 'bg-tile', onclick: () => set(b.path) },
            el('img', { src: b.path, alt: '', loading: 'lazy' }), el('span', {}, b.name))))
            : el('p', { class: 'hint' }, 'No backgrounds yet. Add some to the character under Edit character → Pictures. Cards in CHARX format often bring their own.'),
        el('div', { class: 'btn-row', style: 'margin-top:12px' },
            el('button', { class: 'btn', onclick: () => set(null) }, 'Default'))), { tall: bgs.length > 4 });
}

async function chatsSheet() {
    const box = el('div', {}, el('h2', {}, 'Chats'), el('p', { class: 'hint' }, 'Loading…'));
    openSheet(box, { tall: true });
    const importInput = el('input', { type: 'file', accept: '.jsonl,.json,application/json,application/jsonl,text/plain', multiple: true, hidden: true });
    importInput.addEventListener('change', async () => {
        const files = [...importInput.files];
        importInput.value = '';
        let last = null;
        for (const f of files) {
            try {
                toast(`Importing ${f.name}…`);
                const names = await api.importChat(S.char, currentPersona().name, f);
                last = names.at(-1);
            } catch (e) { toast(e.message, 5000); }
        }
        if (last) {
            closeSheet(true);
            await switchChat(last);
            toast(files.length > 1 ? 'Chats imported. Showing the last one.' : 'Chat imported');
        }
    });
    let chats;
    if (isGroup()) {
        if (saveTimer) await saveChatNow();
        chats = (await Promise.all((S.group.chats || []).map(async (id) => {
            const info = await api.groupChatInfo(id);
            return info ? { ...info, file_name: id } : { file_name: id, chat_items: '?', mes: '' };
        })));
    } else {
        chats = await api.listChats(S.char.avatar);
    }
    chats = chats.sort((a, b) => (Date.parse(b.last_mes) || 0) - (Date.parse(a.last_mes) || 0));
    box.textContent = '';
    add(box, el('h2', {}, isGroup() ? `Chats in ${S.group.name}` : `Chats with ${S.char.name}`),
        el('div', { class: 'btn-row' },
            el('button', { class: 'btn primary', onclick: async () => { closeSheet(); await startNewChat(); } }, 'New chat'),
            isGroup() ? el('button', { class: 'btn', onclick: () => exportSheet(S.chatFile) }, 'Export chat')
                : el('button', { class: 'btn', onclick: () => importInput.click() }, 'Import chat')),
        isGroup() ? null : el('div', { class: 'btn-row', style: 'margin-top:10px' },
            el('button', { class: 'btn', onclick: () => exportSheet(S.chatFile) }, 'Export chat'),
            el('button', { class: 'btn', onclick: () => { closeSheet(true); location.hash = '#/tree/' + encodeURIComponent(S.char.avatar); } }, 'Show as a tree')),
        isGroup() ? null : el('p', { class: 'hint', style: 'margin-top:10px' }, 'Import accepts SillyTavern .jsonl chats, plus .json exports from Agnai, CAI Tools, oobabooga, RisuAI and Kobold Lite.'),
        importInput,
        el('h3', {}, `${chats.length} saved`));
    for (const c of chats) {
        const id = c.file_name.replace(/\.jsonl$/, '');
        const current = id === S.chatFile;
        const row = el('div', { class: 'list-item' },
            el('button', {
                class: 'li-main', style: 'border:0;background:none;text-align:left;padding:0',
                onclick: async () => { closeSheet(); await switchChat(id); },
            }, el('b', {}, id), el('span', {}, `${c.chat_items ?? '?'} messages · ${(c.mes || '').replace(/\s+/g, ' ').slice(0, 80)}`)),
            current ? el('span', { class: 'check' }, icon(ICONS.check)) : null,
            el('button', { class: 'icon-btn', 'aria-label': 'Chat options', onclick: () => chatOptions(id) }, icon(ICONS.more)));
        box.append(row);
    }
}

function saveTextFile(name, text, mime) {
    if (window.AndroidBridge?.saveFile) {
        const bytes = new TextEncoder().encode(text);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        window.AndroidBridge.saveFile(name, btoa(bin), mime);
        return;
    }
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name });
    document.body.append(a); a.click(); a.remove();
    toast(`Downloaded ${name}`);
}

function exportSheet(id) {
    const safe = id.replace(/[\\/:*?"<>|]/g, '_');
    const run = async (format) => {
        try {
            if (id === S.chatFile && saveTimer) await saveChatNow();
            const text = isGroup() ? await api.exportGroupChat(id, format) : await api.exportChat(S.char, id, format);
            saveTextFile(`${safe}.${format}`, text, format === 'txt' ? 'text/plain' : 'application/octet-stream');
            closeSheet(true);
        } catch (e) { toast(e.message, 4000); }
    };
    openSheet(el('div', {},
        el('h2', {}, 'Export chat'),
        el('p', { class: 'hint' }, id),
        el('div', { class: 'action-list' },
            el('button', { class: 'list-item', onclick: () => run('jsonl') },
                el('div', { class: 'li-main' }, el('b', {}, 'SillyTavern file (.jsonl)'), el('span', {}, 'Keeps swipes and settings. Import it again here or in any SillyTavern.'))),
            el('button', { class: 'list-item', onclick: () => run('txt') },
                el('div', { class: 'li-main' }, el('b', {}, 'Plain text (.txt)'), el('span', {}, 'Just names and messages, easy to read or share.')))),
        el('p', { class: 'hint' }, window.AndroidBridge ? 'Saved to Downloads/SillyTavern on your phone.' : '')));
}

function chatOptions(id) {
    const nameInput = el('input', { value: id });
    openSheet(el('div', {},
        el('h2', {}, 'Chat options'),
        el('label', { class: 'field' }, el('span', {}, 'Name'), nameInput),
        el('div', { class: 'btn-row' },
            el('button', {
                class: 'btn', onclick: async () => {
                    const n = nameInput.value.trim();
                    if (!n || n === id) return;
                    try {
                        if (isGroup()) {
                            if (saveTimer) await saveChatNow();
                            await api.renameGroupChat(id, n);
                            S.group.chats = S.group.chats.map(x => (x === id ? n : x));
                            if (S.chatFile === id) { S.chatFile = n; S.group.chat_id = n; }
                            await api.saveGroup(S.group);
                        } else {
                            await api.renameChat(S.char, id, n);
                            if (S.chatFile === id) { S.chatFile = n; await api.setCharacterChat(S.char.avatar, n); }
                        }
                        toast('Chat renamed'); chatsSheet();
                    } catch (e) { toast(e.message); }
                },
            }, 'Rename'),
            el('button', { class: 'btn', onclick: () => exportSheet(id) }, 'Export'),
            el('button', {
                class: 'btn danger', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete')) return;
                    if (isGroup()) {
                        await api.deleteGroupChat(id);
                        S.group.chats = S.group.chats.filter(x => x !== id);
                        if (S.chatFile === id) await startNewChat(); else await api.saveGroup(S.group);
                    } else {
                        await api.deleteChat(S.char, id);
                        if (S.chatFile === id) await startNewChat();
                    }
                    toast('Chat deleted'); chatsSheet();
                },
            }, 'Delete'))));
}

function confirmTwice(btn, label) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = '1';
    const old = btn.textContent;
    btn.textContent = label;
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
    return false;
}

function charInfoSheet() {
    const c = S.char;
    const block = (title, text) => text && text.trim() ? [el('h3', {}, title), el('div', { class: 'info-block' }, text)] : [];
    openSheet(el('div', {},
        el('div', { class: 'char-info-hero' }, el('img', { src: api.avatarThumb(c.avatar) + '&t=' + (S.picStamp || 0), alt: '' }),
            el('div', {}, el('b', {}, c.name), el('div', { class: 'hint' }, (c.tags || []).join(', ')))),
        el('div', { class: 'btn-row', style: 'margin-bottom:6px' },
            el('button', { class: 'btn primary', onclick: () => characterEditor() }, 'Edit character'),
            el('button', { class: 'btn', onclick: () => exportCharacterSheet() }, 'Export')),
        ...block('Creator notes', c.data?.creator_notes || c.creatorcomment),
        ...block('Description', c.description),
        ...block('Personality', c.personality),
        ...block('Scenario', c.scenario),
        el('h3', {}, 'More'),
        el('div', { class: 'action-list' },
            el('button', { class: 'list-item', onclick: () => creator.lorebookFor(c) }, icon(ICONS.book),
                el('div', { class: 'li-main' }, el('b', {}, 'Lorebook'), el('span', {}, c.data?.extensions?.world ? `Linked: ${c.data.extensions.world}` : c.data?.character_book?.entries?.length ? `${c.data.character_book.entries.length} entries inside the card` : 'None yet'))),
            el('button', { class: 'list-item', onclick: () => creator.regexManager(c) }, icon(ICONS.regex),
                el('div', { class: 'li-main' }, el('b', {}, 'Regex scripts'), el('span', {}, `${(c.data?.extensions?.regex_scripts || []).length} in this character`))),
            el('button', { class: 'list-item', onclick: () => creator.picturesFor(c) }, icon(ICONS.image),
                el('div', { class: 'li-main' }, el('b', {}, 'Pictures'), el('span', {}, 'Emotion images, backgrounds and other pictures')))),
        el('div', { class: 'btn-row', style: 'margin-top:14px' },
            el('button', { class: 'btn', onclick: () => openFullUi() }, 'Open full UI'),
            el('button', {
                class: 'btn danger', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete')) return;
                    await api.deleteCharacter(c.avatar, true);
                    S.chars = S.chars.filter(x => x.avatar !== c.avatar);
                    S.char = null;
                    closeSheet(true);
                    location.hash = '#/';
                    toast('Character deleted');
                },
            }, 'Delete character'))), { tall: true });
}

function saveBlob(name, blob) {
    if (window.AndroidBridge?.saveFile) {
        const fr = new FileReader();
        fr.onload = () => window.AndroidBridge.saveFile(name, String(fr.result).split(',')[1], blob.type || 'application/octet-stream');
        fr.readAsDataURL(blob);
        return;
    }
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    toast(`Downloaded ${name}`);
}

function exportCharacterSheet() {
    const c = S.char;
    const base = c.name.replace(/[\\/:*?"<>|]/g, '_');
    const run = async (format) => {
        try {
            const blob = await api.exportCharacter(c.avatar, format);
            saveBlob(`${base}.${format}`, blob);
            closeSheet(true);
        } catch (e) { toast(e.message, 4000); }
    };
    openSheet(el('div', {},
        el('h2', {}, `Export ${c.name}`),
        el('div', { class: 'action-list' },
            el('button', { class: 'list-item', onclick: () => run('png') },
                el('div', { class: 'li-main' }, el('b', {}, 'Character card (.png)'), el('span', {}, 'The picture with the whole card inside. Works in SillyTavern, Chub and most other apps.'))),
            el('button', { class: 'list-item', onclick: () => run('json') },
                el('div', { class: 'li-main' }, el('b', {}, 'Card data (.json)'), el('span', {}, 'Just the text, without the picture.')))),
        el('p', { class: 'hint' }, window.AndroidBridge ? 'Saved to Downloads/SillyTavern on your phone.' : '')));
}

function characterEditor() {
    creator.characterEditor(S.char);
}

/** Opens the full SillyTavern UI, on the chat shown here when there is one (see full-ui-return.js). */
async function openFullUi() {
    let q = '';
    try {
        if (S.chatFile && (S.char || S.group) && location.hash.match(/^#\/(chat|group)\//)) {
            await saveChatNow();
            q = isGroup() ? '?stm_group=' + encodeURIComponent(S.group.id) : '?stm_char=' + encodeURIComponent(S.char.avatar);
        }
    } catch { /* open the full UI anyway */ }
    location.href = '/' + q;
}

// ------------------------------------------------------------------------
// Settings
// ------------------------------------------------------------------------
function openSettings(tab = 'connection') {
    const tabs = [['connection', 'Connection'], ['persona', 'Persona'], ['preset', 'Preset'], ['advanced', 'Advanced']];
    const content = el('div');
    const bar = el('div', { class: 'tabs' }, ...tabs.map(([id, label]) =>
        el('button', { class: id === tab ? 'on' : '', onclick: () => openSettings(id) }, label)));
    const root = el('div', {}, el('h2', {}, 'Settings'), bar, content);
    openSheet(root, { tall: true });
    ({ connection: connectionTab, persona: personaTab, preset: presetTab, advanced: advancedTab })[tab](content);
}

function fmtBytes(n) {
    if (!(n > 0)) return '';
    return n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + ' GB' : Math.round(n / 1e6) + ' MB';
}

/** "On this phone": manage .gguf models and run one with the bundled llama.cpp engine. */
function localPanel(box) {
    const L = localCfg();
    if (!window.AndroidBridge?.llm) {
        box.append(el('p', { class: 'hint' }, 'On-device models run inside the Android app. Open this screen there to add and run one.'));
        return;
    }
    box.append(el('p', { class: 'hint' }, 'Runs a small model on your phone with llama.cpp: no internet or key needed, and nothing leaves the phone. Expect it to be slower and simpler than big online models.'));

    const status = el('div', { class: 'local-status' });
    const list = el('div', { class: 'local-models' });
    const transfer = el('div', { class: 'local-transfer', hidden: true });
    let last = null;

    const run = async (name) => {
        L.model = name; persistSettings();
        try { await llm('start', { name, ctx: Number(L.ctx) || 4096, threads: Number(L.threads) || 0 }); } catch (e) { toast(e.message); }
        refresh();
    };

    function draw(st) {
        last = st;
        const running = st.state === 'ready' || st.state === 'loading';
        status.className = 'local-status ' + st.state;
        status.replaceChildren(
            el('span', { class: 'dot' }),
            el('span', {}, st.state === 'ready' ? `Running ${st.model.replace(/\.gguf$/i, '')} · ${fmtTokens(st.ctx)} context`
                : st.state === 'loading' ? st.message || 'Loading…'
                : st.state === 'error' ? st.message
                : 'Not running. It starts by itself when you send a message.'),
            running ? el('button', { class: 'btn small', onclick: async () => { await llm('stop'); refresh(); } }, 'Stop') : '');

        if (!st.models.length) {
            list.replaceChildren(el('p', { class: 'hint' }, 'No models yet. Add one below.'));
        } else {
            list.replaceChildren(...st.models.map(m => {
                const chosen = m.name === L.model;
                const live = running && st.model === m.name;
                return el('div', { class: 'local-model' + (chosen ? ' on' : '') },
                    el('button', { class: 'lm-pick', onclick: () => { L.model = m.name; persistSettings(); draw(last); } },
                        el('span', { class: 'radio' }), el('span', { class: 'lm-name' }, m.name.replace(/\.gguf$/i, '')),
                        el('span', { class: 'lm-size' }, fmtBytes(m.size))),
                    live ? '' : el('button', { class: 'btn small', onclick: () => run(m.name) }, 'Run'),
                    el('button', { class: 'icon-btn', title: 'Delete', onclick: async () => {
                        if (!confirm(`Delete ${m.name} from this phone?`)) return;
                        if (L.model === m.name) { L.model = ''; persistSettings(); }
                        draw(await llm('delete', { name: m.name }));
                    } }, icon(ICONS.trash)));
            }));
        }
        if (!L.model && st.models.length) { L.model = st.models[0].name; persistSettings(); }

        const t = st.transfer;
        transfer.hidden = !t && !st.transferError;
        if (t) {
            const pct = t.total > 0 ? Math.min(100, Math.round(t.done / t.total * 100)) : null;
            transfer.replaceChildren(
                el('div', { class: 'lt-head' }, el('span', {}, `Saving ${t.name}`),
                    el('span', {}, pct == null ? fmtBytes(t.done) : `${pct}% · ${fmtBytes(t.done)} of ${fmtBytes(t.total)}`)),
                el('div', { class: 'lt-bar' }, el('i', { style: `width:${pct ?? 30}%` + (pct == null ? ';opacity:.5' : '') })),
                el('button', { class: 'btn small', onclick: () => llm('cancel').then(draw) }, 'Cancel'));
        } else if (st.transferError) {
            transfer.replaceChildren(el('p', { class: 'status-line err' }, st.transferError));
        }
    }

    let timer = 0;
    async function refresh() {
        clearTimeout(timer);
        if (!box.isConnected && last) return;
        try { draw(await llm('status')); } catch (e) { status.textContent = e.message; }
        const busy = last && (last.transfer || last.state === 'loading');
        timer = setTimeout(refresh, busy ? 700 : 2500);
    }

    box.append(el('h3', {}, 'Engine'), status, el('h3', {}, 'Your models'), list, transfer);

    // Adding models
    const repo = el('input', { placeholder: 'LiquidAI/LFM3-1.7B-GGUF', value: L.lastRepo || 'LiquidAI/LFM3-1.7B-GGUF', autocapitalize: 'off', spellcheck: 'false' });
    const files = el('div', { class: 'hf-files' });
    const listFiles = async () => {
        L.lastRepo = repo.value.trim(); persistSettings();
        files.replaceChildren(el('p', { class: 'hint' }, 'Looking…'));
        try {
            const r = await llm('hfFiles', { repo: L.lastRepo || repo.placeholder });
            if (!r.files.length) { files.replaceChildren(el('p', { class: 'hint' }, 'No .gguf files in that repo. Look for one whose name ends in -GGUF.')); return; }
            const best = r.files.find(f => /Q4_K_M/i.test(f.path)) || r.files.find(f => /Q4/i.test(f.path));
            files.replaceChildren(...r.files.map(f => el('button', {
                class: 'hf-file' + (f === best ? ' best' : ''),
                onclick: async () => {
                    if (last?.transfer) { toast('Wait for the current download to finish'); return; }
                    draw(await llm('download', { url: f.url, name: f.path.split('/').pop() }));
                    refresh();
                },
            }, el('span', {}, f.path.split('/').pop()), el('span', { class: 'lm-size' }, fmtBytes(f.size) + (f === best ? ' · good pick' : '')))),
            el('p', { class: 'hint' }, 'Q4_K_M is the usual balance of size and quality. Bigger numbers (Q5, Q6, Q8) are a bit better but slower and need more memory. Avoid F16/BF16 on a phone.'));
        } catch (e) { files.replaceChildren(el('p', { class: 'status-line err' }, e.message)); }
    };
    const link = el('input', { placeholder: 'https://…/model.gguf', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
    box.append(el('h3', {}, 'Add a model'),
        el('button', { class: 'btn block', onclick: async () => { draw(await llm('import')); setTimeout(refresh, 1500); } }, 'Pick a .gguf file on this phone'),
        el('label', { class: 'field', style: 'margin-top:12px' }, el('span', {}, 'Or get one from Hugging Face'),
            el('div', { class: 'field-row' }, repo, el('div', { style: 'flex:0' }, el('button', { class: 'btn small', onclick: listFiles }, 'Show files')))),
        files,
        el('label', { class: 'field' }, el('span', {}, 'Or paste a direct download link'),
            el('div', { class: 'field-row' }, link, el('div', { style: 'flex:0' }, el('button', { class: 'btn small', onclick: async () => {
                const u = link.value.trim(); if (!/^https?:\/\//.test(u)) { toast('Paste a link starting with https://'); return; }
                draw(await llm('download', { url: u, name: decodeURIComponent(u.split('?')[0].split('/').pop()) })); link.value = ''; refresh();
            } }, 'Download')))));

    // Engine settings
    const ctxSel = el('select', {}, ...[2048, 4096, 8192, 16384, 32768].map(n => el('option', { value: n, selected: Number(L.ctx) === n }, fmtTokens(n))));
    ctxSel.addEventListener('change', () => { L.ctx = Number(ctxSel.value); persistSettings(); });
    const cores = last?.cores || navigator.hardwareConcurrency || 8;
    const thSel = el('select', {}, el('option', { value: 0 }, 'Auto'), ...Array.from({ length: Math.min(cores, 12) - 1 }, (_, i) => i + 2).map(n => el('option', { value: n, selected: Number(L.threads) === n }, String(n))));
    thSel.addEventListener('change', () => { L.threads = Number(thSel.value); persistSettings(); });
    const logBox = el('pre', { class: 'log', hidden: true });
    box.append(el('h3', {}, 'Engine settings'),
        el('div', { class: 'two-col' },
            el('label', { class: 'field' }, el('span', {}, 'Context size'), ctxSel),
            el('label', { class: 'field' }, el('span', {}, 'CPU threads'), thSel)),
        el('p', { class: 'hint' }, 'More context remembers more of the chat but uses more memory and makes each reply start slower. 4k–8k suits most phones. Changes apply the next time the model starts. Your preset’s context size is capped to this while the on-device model is used. A 1.7B model at Q4 needs about 1.5 GB of free memory; a 4B one about 3 GB.'),
        el('button', { class: 'btn', onclick: async () => { logBox.hidden = !logBox.hidden; logBox.textContent = await llm('log'); logBox.scrollTop = logBox.scrollHeight; } }, 'Engine log'),
        logBox);

    const test = el('p', { class: 'status-line' });
    box.append(el('button', {
        class: 'btn block', style: 'margin-top:14px', onclick: async () => {
            if (!L.model) { test.className = 'status-line err'; test.textContent = 'Add and choose a model first.'; return; }
            test.className = 'status-line'; test.textContent = 'Starting the model and sending a test message…';
            try {
                await ensureLocal();
                const t0 = performance.now();
                const r = await api.generate({ ...generationBody([{ role: 'user', content: 'Reply with the single word: ready' }]), stream: false, max_tokens: 20 });
                test.className = 'status-line ok';
                test.textContent = `Working (${((performance.now() - t0) / 1000).toFixed(1)} s). The model replied: “${(r.text || r.reasoning || '').trim().slice(0, 60)}”`;
            } catch (e) { test.className = 'status-line err'; test.textContent = e.message; }
            refresh();
        },
    }, 'Test'), test);
    refresh();
}

function connectionTab(box) {
    const o = oai();
    const c = conn();
    const pick = (src, local) => () => {
        localCfg().on = local;
        if (src) o.chat_completion_source = src;
        S.settings.main_api = 'openai'; persistSettings(); openSettings('connection');
    };
    const seg = el('div', { class: 'seg' },
        el('button', { class: !c.local && c.source === 'openrouter' ? 'on' : '', onclick: pick('openrouter', false) }, 'OpenRouter'),
        el('button', { class: !c.local && c.source === 'custom' ? 'on' : '', onclick: pick('custom', false) }, 'OpenAI-compatible'),
        el('button', { class: c.local ? 'on' : '', onclick: pick(null, true) }, 'On this phone'));
    box.append(seg);
    if (c.local) { localPanel(box); return; }

    if (c.source === 'custom') {
        const url = el('input', { value: o.custom_url || '', placeholder: 'https://api.example.com/v1', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' });
        url.addEventListener('change', () => { o.custom_url = url.value.trim(); persistSettings(); });
        box.append(el('label', { class: 'field' }, el('span', {}, 'API base URL (usually ends in /v1)'), url));
    } else {
        box.append(el('p', { class: 'hint' }, 'Get a key at openrouter.ai/keys. One key gives access to hundreds of models.'));
    }

    const keySaved = hasKey(c.source);
    const key = el('input', { type: 'password', placeholder: keySaved ? 'Saved. Paste a new key to replace it' : (c.source === 'custom' ? 'sk-… (leave empty if not needed)' : 'sk-or-…'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const status = el('p', { class: 'status-line' }, keySaved ? 'Key saved on this device.' : '');
    const saveKey = el('button', {
        class: 'btn small', onclick: async () => {
            const v = key.value.trim();
            if (!v) return;
            await api.writeSecret(api.SECRET[c.source], v);
            S.secrets = await api.secretState();
            key.value = '';
            key.placeholder = 'Saved. Paste a new key to replace it';
            status.className = 'status-line ok';
            status.textContent = 'Key saved.';
        },
    }, 'Save key');
    box.append(el('label', { class: 'field' }, el('span', {}, 'API key'), el('div', { class: 'field-row' }, key, el('div', { style: 'flex:0' }, saveKey))), status);

    box.append(el('h3', {}, 'Model'));
    const current = c.model && c.model !== 'OR_Website' ? c.model : 'Choose a model';
    box.append(el('button', { class: 'model-pick', onclick: () => modelPicker() }, el('span', {}, current), icon(ICONS.right)));
    const manual = el('input', { placeholder: 'or type a model ID', value: '', autocapitalize: 'off', spellcheck: 'false' });
    manual.addEventListener('change', () => {
        const v = manual.value.trim();
        if (!v) return;
        if (c.source === 'custom') o.custom_model = v; else o.openrouter_model = v;
        persistSettings(); openSettings('connection');
    });
    box.append(el('label', { class: 'field' }, manual));

    if (c.source === 'openrouter' && c.model && c.model !== 'OR_Website') {
        const rule = modelRule(c.model);
        const summary = rule.only.length ? `Only ${rule.names.join(', ')}` : 'Any provider';
        box.append(el('h3', {}, 'Providers for this model'),
            el('button', { class: 'model-pick', onclick: () => providerPicker(c.model) },
                el('span', {}, summary + (rule.precise ? ' · no compressed versions' : '')), icon(ICONS.right)),
            el('p', { class: 'hint', style: 'margin-top:-6px' }, 'Saved for this model only; other models and your OpenRouter account settings are unchanged.'));
    }

    {
        const ic = impConn();
        box.append(el('h3', {}, 'Model for “Write my reply for me”'),
            el('button', { class: 'model-pick', onclick: () => impersonationSheet() },
                el('span', {}, ic ? `${ic.source === 'openrouter' ? 'OpenRouter' : 'OpenAI-compatible'} · ${ic.model}` : 'Same as chat model'), icon(ICONS.right)));
    }

    const test = el('p', { class: 'status-line' });
    box.append(el('button', {
        class: 'btn block', onclick: async () => {
            test.className = 'status-line'; test.textContent = 'Sending a test message…';
            try {
                const r = await api.generate({ ...generationBody([{ role: 'user', content: 'Reply with the single word: ready' }]), stream: false, max_tokens: 20 });
                test.className = 'status-line ok'; test.textContent = `Connected. The model replied: “${(r.text || r.reasoning || '').trim().slice(0, 60)}”`;
            } catch (e) {
                test.className = 'status-line err'; test.textContent = e.message;
            }
        },
    }, 'Test connection'), test);
}

const PRECISE_QUANTS = ['fp8', 'mxfp8', 'fp16', 'bf16', 'fp32'];
const COMPRESSED = new Set(['int4', 'int8', 'fp4', 'mxfp4', 'nvfp4', 'fp6']);

function modelRule(model) {
    const r = ui().modelProviders?.[model] || {};
    return { only: r.only || [], names: r.names || r.only || [], precise: !!r.precise, trustUnknown: !!r.trustUnknown };
}

function setModelRule(model, rule) {
    const u = ui();
    u.modelProviders ??= {};
    if (!rule.only.length && !rule.precise) delete u.modelProviders[model];
    else u.modelProviders[model] = { only: rule.only, names: rule.names, precise: rule.precise, trustUnknown: !!rule.trustUnknown };
    persistSettings();
}

const PRECISION_RANK = { fp32: 6, bf16: 5, fp16: 5, fp8: 4, mxfp8: 4, fp6: 3, int8: 3, unknown: 2, fp4: 1, mxfp4: 1, nvfp4: 1, int4: 0 };

function sortProviders(list, mode, precise) {
    const price = (e) => [Number.isFinite(e.priceOut) ? e.priceOut : Infinity, Number.isFinite(e.priceIn) ? e.priceIn : Infinity];
    const byPrice = (a, b) => { const [ao, ai] = price(a); const [bo, bi] = price(b); return ao - bo || ai - bi; };
    const cmp = {
        cheap: byPrice,
        pricey: (a, b) => byPrice(b, a),
        precision: (a, b) => (PRECISION_RANK[b.quantization] ?? 2) - (PRECISION_RANK[a.quantization] ?? 2) || byPrice(a, b),
        context: (a, b) => (b.context || 0) - (a.context || 0) || byPrice(a, b),
    }[mode];
    const out = list.map((e, i) => ({ e, i }));
    out.sort((x, y) => {
        // Providers the compression filter skips always go last.
        const sx = precise && COMPRESSED.has(x.e.quantization) ? 1 : 0;
        const sy = precise && COMPRESSED.has(y.e.quantization) ? 1 : 0;
        return sx - sy || (cmp ? cmp(x.e, y.e) : 0) || x.i - y.i;
    });
    return out.map(x => x.e);
}

async function providerPicker(model) {
    const box = el('div', {}, el('h2', {}, 'Providers'), el('p', { class: 'hint' }, model));
    const list = el('div', {}, el('p', { class: 'hint' }, 'Loading providers from OpenRouter…'));
    openSheet(el('div', {}, box, list), { tall: true });
    let eps = [];
    let loadError = null;
    try { eps = await api.openRouterEndpoints(model); } catch (e) { loadError = e.message; }
    const rule = modelRule(model);
    const chosen = new Set(rule.only);
    const names = new Map(eps.map(e => [e.tag, e.name]));
    rule.only.forEach((t, k) => { if (!names.has(t)) names.set(t, rule.names[k] || t); });
    let precise = rule.precise;
    const quantOf = new Map(eps.map(e => [e.tag, e.quantization || 'unknown']));
    const save = () => {
        const only = [...chosen];
        const trustUnknown = only.some(t => (quantOf.get(t) || 'unknown') === 'unknown');
        setModelRule(model, { only, names: only.map(t => names.get(t) || t), precise, trustUnknown });
        status.textContent = only.length ? `Only ${only.map(t => names.get(t) || t).join(', ')}${precise ? ', full precision' : ''}.` : (precise ? 'Any provider at full precision.' : 'Any provider (OpenRouter decides).');
    };
    const status = el('p', { class: 'status-line ok' });
    const fmtPrice = (n) => n === null || Number.isNaN(n) ? '' : (n === 0 ? 'free' : `$${n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 2 : 1)}`);
    const draw = () => {
        list.textContent = '';
        const pc = el('input', { type: 'checkbox' });
        pc.checked = precise;
        pc.addEventListener('change', () => { precise = pc.checked; save(); draw(); });
        list.append(el('label', { class: 'toggle' }, el('span', {}, 'Skip compressed versions (below FP8)'), pc),
            el('p', { class: 'hint', style: 'margin-top:-4px' }, 'Heavily compressed versions (FP4, INT4…) are cheaper to run but more likely to break down in long replies.'));
        list.append(el('h3', {}, 'Use only these providers'),
            el('p', { class: 'hint' }, 'Tick none to let OpenRouter choose. Ticked providers are the only ones used; if they are all down, the request fails instead of going elsewhere. Prices are per million tokens.'));
        if (loadError) {
            list.append(el('p', { class: 'status-line err' }, `${loadError} You can still type a provider slug below.`));
        }
        const SORTS = [['default', 'Default'], ['cheap', 'Price ↑'], ['pricey', 'Price ↓'], ['precision', 'Precision'], ['context', 'Context']];
        const u = ui();
        const mode = u.provSort || 'default';
        list.append(el('div', { class: 'tabs prov-sort', role: 'group', 'aria-label': 'Sort providers' }, ...SORTS.map(([id, label]) =>
            el('button', { class: id === mode ? 'on' : '', onclick: () => { u.provSort = id; persistSettings(); draw(); } }, label))));
        const known = sortProviders(eps.length ? eps : [...chosen].map(t => ({ tag: t, name: names.get(t) || t, quantization: '' })), mode, precise);
        for (const e of known) {
            const cb = el('input', { type: 'checkbox' });
            cb.checked = chosen.has(e.tag);
            const unknown = !e.quantization || e.quantization === 'unknown';
            const compressed = COMPRESSED.has(e.quantization);
            // What the request will really do: compressed ones are always blocked by the filter;
            // ones without a listed precision only pass when you tick them yourself.
            const blocked = precise && (compressed || (unknown && !chosen.has(e.tag)));
            const note = !precise ? '' : compressed ? (chosen.has(e.tag) ? ' · ⚠ blocked by the filter above' : ' · skipped by the filter above')
                : unknown ? (chosen.has(e.tag) ? ' · allowed because you picked it' : ' · blocked unless you tick it') : '';
            const dim = blocked;
            cb.addEventListener('change', () => { if (cb.checked) chosen.add(e.tag); else chosen.delete(e.tag); save(); draw(); });
            const meta = [e.quantization && e.quantization !== 'unknown' ? e.quantization.toUpperCase() : 'precision not listed',
                e.context ? `${fmtTokens(e.context)} context` : '',
                (e.priceIn !== undefined && e.priceIn !== null) ? `${fmtPrice(e.priceIn)} in / ${fmtPrice(e.priceOut)} out` : ''].filter(Boolean).join(' · ');
            list.append(el('label', { class: 'list-item prov' + (dim ? ' dim' : '') },
                el('div', { class: 'li-main' }, el('b', {}, e.name), el('span', {}, `${meta}${note}`), el('span', { class: 'slug' }, e.tag)),
                cb));
        }
        const blockedTicked = precise ? [...chosen].filter(t => COMPRESSED.has(quantOf.get(t))) : [];
        if (blockedTicked.length) {
            const allBlocked = blockedTicked.length === chosen.size;
            list.append(el('p', { class: 'status-line err' }, `${blockedTicked.map(t => names.get(t) || t).join(', ')} ${blockedTicked.length === 1 ? 'is' : 'are'} compressed below FP8, so the filter blocks ${blockedTicked.length === 1 ? 'it' : 'them'}.${allBlocked ? ' With nothing else ticked, every request would fail: untick the filter or pick another provider.' : ''}`));
        }
        const manual = el('input', { placeholder: 'Add a slug, e.g. z-ai', autocapitalize: 'off', spellcheck: 'false' });
        manual.addEventListener('keydown', (ev) => {
            if (ev.key !== 'Enter') return;
            const t = manual.value.trim().toLowerCase();
            if (!t) return;
            chosen.add(t); if (!names.has(t)) names.set(t, t); save(); draw();
        });
        list.append(el('label', { class: 'field', style: 'margin-top:12px' }, el('span', {}, 'Or type a provider slug'), manual), status,
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => { chosen.clear(); precise = false; save(); draw(); } }, 'Use any provider'),
                el('button', { class: 'btn primary', onclick: () => openSettings('connection') }, 'Done')));
    };
    draw();
    save();
}

function impersonationSheet() {
    const u = ui();
    const cur = impConn();
    let source = cur?.source || conn().source;
    const set = (model) => {
        u.impersonate = model ? { source, model } : null;
        persistSettings();
        openSettings('connection');
        toast(model ? `“Write my reply for me” now uses ${model.split('/').pop()}` : '“Write my reply for me” uses the chat model again');
    };
    const body = el('div');
    const draw = () => {
        body.textContent = '';
        const c = { source, customUrl: (oai().custom_url || '').trim().replace(/\/+$/, ''), model: '' };
        const ready = source === 'openrouter' ? hasKey('openrouter') : !!c.customUrl;
        const manual = el('input', { placeholder: 'or type a model ID', autocapitalize: 'off', spellcheck: 'false', value: cur?.source === source ? cur.model : '' });
        manual.addEventListener('keydown', (e) => { if (e.key === 'Enter' && manual.value.trim()) set(manual.value.trim()); });
        body.append(
            el('div', { class: 'seg' },
                el('button', { class: source === 'openrouter' ? 'on' : '', onclick: () => { source = 'openrouter'; draw(); } }, 'OpenRouter'),
                el('button', { class: source === 'custom' ? 'on' : '', onclick: () => { source = 'custom'; draw(); } }, 'OpenAI-compatible')),
            ready ? el('button', { class: 'model-pick', onclick: () => modelPicker({ conn: c, title: 'Model for your replies', current: cur?.model, onPick: (m) => set(m.id) }) },
                el('span', {}, 'Choose from the model list'), icon(ICONS.right))
                : el('p', { class: 'status-line err' }, source === 'openrouter' ? 'Save an OpenRouter key on the Connection tab first.' : 'Set your OpenAI-compatible URL on the Connection tab first.'),
            el('label', { class: 'field' }, manual),
            el('p', { class: 'hint' }, 'Uses your saved key for that service and your current preset. For OpenRouter models, provider rules you set for that model apply too.'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => set(null) }, 'Same as chat model'),
                el('button', { class: 'btn primary', onclick: () => { if (manual.value.trim()) set(manual.value.trim()); else openSettings('connection'); } }, 'Done')),
            cur?.source === 'openrouter' ? el('button', { class: 'btn block', style: 'margin-top:10px', onclick: () => providerPicker(cur.model) }, `Providers for ${cur.model.split('/').pop()}`) : null);
    };
    openSheet(el('div', {}, el('h2', {}, 'Write my reply for me'),
        el('p', { class: 'hint' }, 'Pick a different model for writing your replies, for example one that is better at your voice or cheaper.'), body), { tall: true });
    draw();
}

async function modelPicker(opts = {}) {
    const c = opts.conn || conn();
    const o = oai();
    const box = el('div', {}, el('h2', {}, opts.title || 'Choose a model'));
    const search = el('input', { type: 'search', placeholder: 'Search models', autocomplete: 'off' });
    const list = el('div', {}, el('p', { class: 'hint' }, 'Loading models…'));
    box.append(el('div', { class: 'field' }, search), list);
    openSheet(box, { tall: true });
    let models = [];
    try {
        models = await api.listModels(c);
    } catch (e) {
        list.textContent = '';
        list.append(el('p', { class: 'status-line err' }, e.message), el('button', { class: 'btn block', onclick: () => openSettings('connection') }, 'Back to connection'));
        return;
    }
    S.modelInfo.set(modelKey(c), new Map(models.map(m => [m.id, m])));
    const draw = () => {
        const q = search.value.trim().toLowerCase();
        list.textContent = '';
        const shown = models.filter(m => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)).slice(0, 300);
        if (!shown.length) list.append(el('p', { class: 'hint' }, 'No models match. You can also type the model ID on the connection tab.'));
        for (const m of shown) {
            const meta = [m.vision ? 'sees images' : '', m.context ? `${Math.round(m.context / 1000)}k context` : '', m.price !== null && !Number.isNaN(m.price) ? (m.price === 0 ? 'free' : `$${m.price.toFixed(2)}/M in`) : ''].filter(Boolean).join(' · ');
            list.append(el('button', {
                class: 'list-item', onclick: () => {
                    if (opts.onPick) { opts.onPick(m); return; }
                    if (c.source === 'custom') o.custom_model = m.id; else o.openrouter_model = m.id;
                    const curCtx = Number(o.openai_max_context) || 0;
                    if (m.context && curCtx > m.context) {
                        o.openai_max_context = m.context;
                        toast(`Context size set to ${fmtTokens(m.context)}, the most this model supports`);
                    } else if (m.context && curCtx <= 8192 && m.context > curCtx) {
                        o.openai_max_context = Math.min(m.context, 32768);
                        toast(`Context size raised to ${fmtTokens(o.openai_max_context)}. Change it under Preset.`);
                    }
                    persistSettings();
                    openSettings('connection');
                },
            }, el('div', { class: 'li-main' }, el('b', {}, m.name), el('span', {}, [m.id, meta].filter(Boolean).join(' · '))),
            m.id === (opts.current ?? c.model) ? el('span', { class: 'check' }, icon(ICONS.check)) : null));
        }
    };
    search.addEventListener('input', draw);
    draw();
}

async function personaTab(box) {
    const p = pu();
    p.personas ??= {};
    p.persona_descriptions ??= {};
    const cur = currentPersona();
    S.personaFiles = await api.listPersonaAvatars().catch(() => []);
    const files = [...new Set([...Object.keys(p.personas), ...S.personaFiles.filter(f => p.personas[f])])];

    box.append(el('p', { class: 'hint' }, 'Your persona is who you are in the story. Characters see its name and description.'));
    for (const f of files) {
        box.append(el('div', { class: 'list-item' },
            el('img', { src: api.personaThumb(f), alt: '' }),
            el('button', {
                class: 'li-main', style: 'border:0;background:none;text-align:left;padding:0', onclick: () => {
                    selectPersona(f); openSettings('persona');
                },
            }, el('b', {}, p.personas[f]), el('span', {}, (p.persona_descriptions[f]?.description || 'No description').slice(0, 90))),
            f === cur.file ? el('span', { class: 'check' }, icon(ICONS.check)) : null,
            el('button', { class: 'icon-btn', 'aria-label': 'Edit persona', onclick: () => personaEditor(f) }, icon(ICONS.edit))));
    }
    if (!files.length) box.append(el('p', { class: 'hint' }, `You're "${cur.name}". Create a persona to give yourself a name and description.`));
    box.append(el('button', { class: 'btn primary block', style: 'margin-top:14px', onclick: () => personaEditor(null) }, 'Create persona'));
}

function selectPersona(file) {
    const p = pu();
    S.settings.user_avatar = file;
    S.settings.username = p.personas[file];
    p.persona_description = p.persona_descriptions[file]?.description || '';
    p.persona_description_position = p.persona_descriptions[file]?.position ?? 0;
    persistSettings();
}

function personaEditor(file) {
    const p = pu();
    const name = el('input', { value: file ? p.personas[file] : '', placeholder: 'Name' });
    const desc = el('textarea', { rows: 7, placeholder: 'Appearance, personality, background…' });
    desc.value = file ? (p.persona_descriptions[file]?.description || '') : '';
    const pic = el('input', { type: 'file', accept: 'image/*' });
    openSheet(el('div', {},
        el('h2', {}, file ? 'Edit persona' : 'New persona'),
        el('label', { class: 'field' }, el('span', {}, 'Name'), name),
        el('label', { class: 'field' }, el('span', {}, 'Description'), desc),
        el('label', { class: 'field' }, el('span', {}, file ? 'Replace picture (optional)' : 'Picture (optional)'), pic),
        el('div', { class: 'btn-row' },
            el('button', { class: 'btn', onclick: () => openSettings('persona') }, 'Cancel'),
            el('button', {
                class: 'btn primary', onclick: async () => {
                    const n = name.value.trim();
                    if (!n) { toast('Give your persona a name'); return; }
                    try {
                        let target = file;
                        if (pic.files[0]) target = await api.uploadPersonaAvatar(pic.files[0], file || undefined);
                        else if (!target) {
                            const blob = await (await fetch('/img/user-default.png')).blob();
                            target = await api.uploadPersonaAvatar(blob);
                        }
                        p.personas[target] = n;
                        p.persona_descriptions[target] = { ...(p.persona_descriptions[target] || {}), description: desc.value, position: p.persona_descriptions[target]?.position ?? 0 };
                        selectPersona(target);
                        await api.saveSettings(S.settings);
                        openSettings('persona');
                    } catch (e) { toast(e.message, 4000); }
                },
            }, 'Save')),
        file ? el('button', {
            class: 'btn danger block', style: 'margin-top:12px', onclick: async (ev) => {
                if (!confirmTwice(ev.currentTarget, 'Tap again to delete')) return;
                delete p.personas[file];
                delete p.persona_descriptions[file];
                await api.post('/api/avatars/delete', { avatar: file }).catch(() => { });
                if (S.settings.user_avatar === file) {
                    const next = Object.keys(p.personas)[0];
                    if (next) selectPersona(next);
                }
                await api.saveSettings(S.settings);
                openSettings('persona');
            },
        }, 'Delete persona') : null), { tall: true });
}

// Preset fields that are copied into the live settings when a preset is chosen.
const PRESET_MAP = {
    temperature: 'temp_openai', frequency_penalty: 'freq_pen_openai', presence_penalty: 'pres_pen_openai',
    top_p: 'top_p_openai', top_k: 'top_k_openai', top_a: 'top_a_openai', min_p: 'min_p_openai',
    repetition_penalty: 'repetition_penalty_openai', openai_max_context: 'openai_max_context',
    openai_max_tokens: 'openai_max_tokens', names_behavior: 'names_behavior', send_if_empty: 'send_if_empty',
    impersonation_prompt: 'impersonation_prompt', new_chat_prompt: 'new_chat_prompt',
    new_group_chat_prompt: 'new_group_chat_prompt', new_example_chat_prompt: 'new_example_chat_prompt',
    continue_nudge_prompt: 'continue_nudge_prompt', wi_format: 'wi_format', scenario_format: 'scenario_format',
    personality_format: 'personality_format', group_nudge_prompt: 'group_nudge_prompt', stream_openai: 'stream_openai',
    prompts: 'prompts', prompt_order: 'prompt_order', assistant_prefill: 'assistant_prefill',
    assistant_impersonation: 'assistant_impersonation', use_sysprompt: 'use_sysprompt',
    squash_system_messages: 'squash_system_messages', continue_prefill: 'continue_prefill',
    continue_postfix: 'continue_postfix', show_thoughts: 'show_thoughts', reasoning_effort: 'reasoning_effort',
    seed: 'seed', max_context_unlocked: 'max_context_unlocked',
    extensions: 'extensions',
};

function applyPreset(name) {
    const entry = S.presets.find(p => p.name === name);
    if (!entry) return;
    const o = oai();
    for (const [pk, sk] of Object.entries(PRESET_MAP)) {
        if (entry.preset[pk] !== undefined) o[sk] = structuredClone(entry.preset[pk]);
    }
    // A preset without its own extensions (regex scripts…) must not keep the previous preset's.
    o.extensions = structuredClone(entry.preset.extensions || {});
    o.preset_settings_openai = name;
    persistSettings();
}

function presetFromSettings() {
    const o = oai();
    const name = o.preset_settings_openai;
    const base = structuredClone(S.presets.find(p => p.name === name)?.preset || {});
    for (const [pk, sk] of Object.entries(PRESET_MAP)) if (o[sk] !== undefined) base[pk] = structuredClone(o[sk]);
    return base;
}

function range(label, key, min, max, step, fmt = (v) => v) {
    const o = oai();
    const val = Number(o[key] ?? min);
    const out = el('output', {}, fmt(val));
    const input = el('input', { type: 'range', min, max, step, value: val });
    input.addEventListener('input', () => { out.textContent = fmt(Number(input.value)); });
    input.addEventListener('change', () => { o[key] = Number(input.value); persistSettings(); });
    return el('div', { class: 'range' }, el('div', { class: 'range-top' }, el('span', {}, label), out), input);
}

const CONTEXT_STOPS = [2048, 4096, 8192, 12288, 16384, 24576, 32768, 49152, 65536, 98304, 131072, 163840,
    200000, 262144, 400000, 524288, 1000000];
const RESPONSE_STOPS = [50, 100, 150, 200, 250, 300, 400, 500, 650, 800, 1000, 1250, 1500, 2000, 2500, 3000, 4000,
    5000, 6000, 8000, 10000, 12000, 16000, 20000, 24000, 32000, 48000, 65536];

/** Slider that moves through sensible stops, plus a box to type an exact number. */
function steppedRange(label, key, stops, fmt) {
    const o = oai();
    const val = Number(o[key]) || stops[0];
    const values = [...new Set([...stops, val])].sort((a, b) => a - b);
    const out = el('output', {}, fmt(val));
    const input = el('input', { type: 'range', min: 0, max: values.length - 1, step: 1, value: values.indexOf(val) });
    const exact = el('input', { type: 'number', inputmode: 'numeric', min: 1, value: val, class: 'exact', 'aria-label': `${label}, exact value` });
    input.addEventListener('input', () => { const v = values[Number(input.value)]; out.textContent = fmt(v); exact.value = v; });
    input.addEventListener('change', () => { o[key] = values[Number(input.value)]; persistSettings(); });
    exact.addEventListener('change', () => {
        const v = Math.round(Number(exact.value));
        if (!(v > 0)) { exact.value = o[key]; return; }
        o[key] = v; persistSettings();
        out.textContent = fmt(v);
        let i = values.findIndex(x => x >= v); if (i < 0) i = values.length - 1;
        input.value = i;
    });
    return el('div', { class: 'range' }, el('div', { class: 'range-top' }, el('span', {}, label), out),
        el('div', { class: 'range-row' }, input, exact));
}

function toggle(label, key, invert = false) {
    const o = oai();
    const cb = el('input', { type: 'checkbox' });
    cb.checked = invert ? o[key] === false : o[key] !== false && !!(o[key] ?? true);
    cb.addEventListener('change', () => { o[key] = invert ? !cb.checked : cb.checked; persistSettings(); });
    return el('label', { class: 'toggle' }, el('span', {}, label), cb);
}

function presetTab(box) {
    const o = oai();
    const sel = el('select', {}, ...S.presets.map(p => el('option', { value: p.name, selected: p.name === o.preset_settings_openai || undefined }, p.name)));
    sel.addEventListener('change', () => { applyPreset(sel.value); openSettings('preset'); toast(`Preset “${sel.value}” loaded`); });
    box.append(el('label', { class: 'field' }, el('span', {}, 'Preset'), sel));
    box.append(
        range('Temperature', 'temp_openai', 0, 2, 0.01, v => v.toFixed(2)),
        steppedRange('Response length (tokens)', 'openai_max_tokens', RESPONSE_STOPS, fmtTokens),
        steppedRange('Context size (tokens)', 'openai_max_context', CONTEXT_STOPS, fmtTokens),
        range('Top P', 'top_p_openai', 0, 1, 0.01, v => v.toFixed(2)),
        toggle('Stream replies as they are written', 'stream_openai'),
        toggle('Show the model’s thinking', 'show_thoughts'),
    );
    const status = el('p', { class: 'status-line' });
    const newName = el('input', { placeholder: 'New preset name, then press Enter', hidden: true, style: 'margin-top:10px;width:100%' , class: 'np'});
    newName.addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter') return;
        const name = newName.value.trim();
        if (!name) return;
        await api.savePreset(name, presetFromSettings());
        const fresh = await api.loadSettings(); S.presets = fresh.presets;
        o.preset_settings_openai = name; persistSettings(); openSettings('preset');
        toast(`Saved preset “${name}”`);
    });
    box.append(el('div', { class: 'btn-row' },
        el('button', {
            class: 'btn', onclick: async () => {
                const name = o.preset_settings_openai;
                if (!name) return;
                await api.savePreset(name, presetFromSettings());
                const fresh = await api.loadSettings(); S.presets = fresh.presets;
                status.className = 'status-line ok'; status.textContent = `Saved to “${name}”.`;
            },
        }, 'Save to preset'),
        el('button', {
            class: 'btn', onclick: () => {
                newName.hidden = false; newName.focus();
            },
        }, 'Save as new')), newName, status);
    box.append(el('p', { class: 'hint' }, 'Context size is how much of the chat is sent with each message. Bigger remembers more but costs more per reply. Choosing a model caps it at what the model supports. More samplers and the prompt list are under Advanced.'));
}

function advancedTab(box) {
    const o = oai();
    box.append(el('h3', {}, 'More samplers'),
        range('Frequency penalty', 'freq_pen_openai', -2, 2, 0.01, v => v.toFixed(2)),
        range('Presence penalty', 'pres_pen_openai', -2, 2, 0.01, v => v.toFixed(2)),
        range('Top K (0 = off)', 'top_k_openai', 0, 200, 1),
        range('Min P (OpenRouter)', 'min_p_openai', 0, 1, 0.01, v => v.toFixed(2)),
        range('Repetition penalty (OpenRouter)', 'repetition_penalty_openai', 1, 2, 0.01, v => v.toFixed(2)),
        toggle('Merge consecutive system messages', 'squash_system_messages'));
    {
        const u = ui();
        const tg = (label, key) => {
            const cb = el('input', { type: 'checkbox' });
            cb.checked = !!u[key];
            cb.addEventListener('change', () => { u[key] = cb.checked; persistSettings(); });
            return el('label', { class: 'toggle' }, el('span', {}, label), cb);
        };
        box.append(el('h3', {}, 'Gibberish guard'),
            tg('Stop replies that turn into gibberish or get stuck repeating', 'soupGuard'),
            tg('Then try once more automatically', 'soupRetry'),
            el('p', { class: 'hint' }, 'Some models sometimes break down mid-reply into random words from many languages, or loop the same few phrases endlessly. This stops the reply as soon as that is clear (usually within a few hundred tokens), keeps the good part, and offers to try again, so a broken run doesn’t use your whole response length.'));
    }

    const effort = el('select', {}, ...['auto', 'minimum', 'low', 'medium', 'high', 'maximum'].map(v =>
        el('option', { value: v, selected: (o.reasoning_effort || 'auto') === v || undefined }, v[0].toUpperCase() + v.slice(1))));
    effort.addEventListener('change', () => { o.reasoning_effort = effort.value; persistSettings(); });
    box.append(el('label', { class: 'field' }, el('span', {}, 'Reasoning effort (thinking models)'), effort));

    // Prompt list from the preset.
    box.append(el('h3', {}, 'Prompts'), el('p', { class: 'hint' }, 'The building blocks sent before your chat. Turn them on or off, or edit their text.'));
    const order = (o.prompt_order || []).find(x => x.character_id === 100001) || (o.prompt_order || []).find(x => x.character_id === 100000) || (o.prompt_order || [])[0];
    const prompts = o.prompts || [];
    for (const entry of order?.order || []) {
        const p = prompts.find(x => x.identifier === entry.identifier);
        if (!p) continue;
        const cb = el('input', { type: 'checkbox' });
        cb.checked = entry.enabled !== false;
        cb.addEventListener('change', () => { entry.enabled = cb.checked; persistSettings(); });
        const card = el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, p.name || p.identifier), cb));
        if (!p.marker) {
            const ta = el('textarea', {});
            ta.value = p.content || '';
            ta.addEventListener('change', () => { p.content = ta.value; persistSettings(); });
            card.append(ta);
        } else {
            card.append(el('div', { class: 'hint' }, 'Filled in automatically from the character, persona or chat.'));
        }
        box.append(card);
    }
    box.append(el('h3', {}, 'Utility prompts'),
        el('p', { class: 'hint' }, 'Short instructions used by specific actions. {{char}} and {{user}} are replaced with names. Use “Save to preset” on the Preset tab to keep changes in the preset.'));
    const UTIL = [
        ['impersonation_prompt', 'Write my reply for me', 'Added at the end of the prompt when the model writes your message.'],
        ['continue_nudge_prompt', 'Continue last reply', 'Added when you ask the model to keep writing its last message.'],
        ['send_if_empty', 'Empty message', 'Sent as your message when you tap send with an empty box. Leave empty to send nothing.'],
        ['new_chat_prompt', 'Chat start marker', 'Placed right before the chat history.'],
        ['new_example_chat_prompt', 'Example dialogue marker', 'Placed before each block of example dialogue.'],
        ['scenario_format', 'Scenario format', 'How the scenario is wrapped. {{scenario}} is the card’s scenario.'],
        ['personality_format', 'Personality format', 'How the personality is wrapped. {{personality}} is the card’s personality.'],
        ['wi_format', 'Lorebook format', 'How activated lorebook entries are wrapped. {0} is the entries.'],
        ['assistant_prefill', 'Reply prefill (Claude models)', 'Text the reply is forced to start with.'],
    ];
    for (const [key, label, help] of UTIL) {
        const ta = el('textarea', { rows: 3 });
        ta.value = o[key] ?? '';
        ta.addEventListener('change', () => { o[key] = ta.value; persistSettings(); });
        box.append(el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, label)), el('div', { class: 'hint' }, help), ta));
    }

    if (o.chat_completion_source === 'custom') {
        const inc = el('textarea', { rows: 3, placeholder: 'YAML, e.g.\nrepetition_penalty: 1.05' });
        inc.value = o.custom_include_body || '';
        inc.addEventListener('change', () => { o.custom_include_body = inc.value; persistSettings(); });
        const hdr = el('textarea', { rows: 2, placeholder: 'YAML, e.g.\nX-Title: SillyTavern' });
        hdr.value = o.custom_include_headers || '';
        hdr.addEventListener('change', () => { o.custom_include_headers = hdr.value; persistSettings(); });
        box.append(el('h3', {}, 'Custom API extras'),
            el('label', { class: 'field' }, el('span', {}, 'Extra request body fields'), inc),
            el('label', { class: 'field' }, el('span', {}, 'Extra request headers'), hdr));
    }

    {
        const u = ui();
        const tg = (label, key, after) => {
            const cb = el('input', { type: 'checkbox' });
            cb.checked = !!u[key];
            cb.addEventListener('change', () => { u[key] = cb.checked; persistSettings(); after?.(); });
            return el('label', { class: 'toggle' }, el('span', {}, label), cb);
        };
        const guideCard = (label, key, def, help) => {
            const ta = el('textarea', { rows: 8 });
            ta.value = u[key];
            ta.addEventListener('change', () => { u[key] = ta.value; persistSettings(); });
            return el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, label),
                el('button', { class: 'btn small', onclick: () => { ta.value = def; u[key] = def; persistSettings(); toast('Restored the default text'); } }, 'Reset')),
                el('div', { class: 'hint' }, help), ta);
        };
        const keep = el('input', { type: 'number', min: 0, value: u.compactKeep, inputmode: 'numeric', style: 'width:80px' });
        keep.addEventListener('change', () => { u.compactKeep = Math.max(0, Number(keep.value) || 0); persistSettings(); });
        box.append(el('h3', {}, 'Interactive messages'),
            el('p', { class: 'hint' }, 'Buttons, sliders and other controls in replies can be used. Your changes wait for the green check; confirming saves them into the message and adds a [Chose: …] line to your next message.'),
            tg('Make controls in replies usable', 'interactive', () => renderMessages()),
            tg('Run apps in replies (sandboxed scripts)', 'scripts', () => renderMessages()),
            el('p', { class: 'hint' }, 'Apps are ```html code blocks with scripts. They run sealed off: no internet, no access to your chats, keys or files.'),
            tg('Tell the model it can use interactive elements', 'guideOn'),
            guideCard('Interactive HTML guide', 'guideText', GUIDE_HTML, 'Added before the chat when the switch above is on. Copy it into your preset if you prefer.'),
            guideCard('Apps guide', 'appGuideText', GUIDE_APPS, 'Added too when apps are on.'),
            tg(`Show the model example cards (${EXAMPLE_KEYS.map(k => EXAMPLES[k].name).join(', ')})`, 'examplesOn'),
            el('p', { class: 'hint' }, `Helps models that make plain or broken cards. About ${Math.round(EXAMPLE_KEYS.reduce((n, k) => n + EXAMPLES[k].html.length, 0) / 3.35 / 100) * 100} tokens with every message while on.`),
            tg('Combat HUD', 'combatOn', () => { if (S.char) renderChatHeader(); }),
            el('p', { class: 'hint' }, `Asks for a fight HUD with bars and actions at the end of every reply. Turn it on before a fight and off after; it's also in the + menu in chats. About ${Math.round((EXAMPLES.hud.html.length + GUIDE_COMBAT.length) / 3.35 / 100) * 100} tokens per message while on.`),
            guideCard('Combat HUD instructions', 'combatText', GUIDE_COMBAT, 'Sent with the HUD example card while Combat HUD is on.'),
            tg('Send older cards as short text', 'compactOld'),
            el('label', { class: 'toggle' }, el('span', {}, 'Keep full HTML for the last … messages'), keep),
            el('p', { class: 'hint' }, 'Short text keeps labels, values and choices but drops styling, which saves tokens in long chats.'));
    }

    {
        // Names in the text sent to the model (SillyTavern's "Character names behavior").
        const sel = el('select', {}, ...[[0, 'Only in group chats (default)'], [2, 'Always'], [-1, 'Never']].map(([v, l]) =>
            el('option', { value: v, selected: Number(o.names_behavior ?? 0) === v || undefined }, l)));
        sel.addEventListener('change', () => { o.names_behavior = Number(sel.value); persistSettings(); });
        box.append(el('h3', {}, 'Names in messages'),
            el('label', { class: 'field' }, el('span', {}, 'Put “Name:” before each message sent to the model'), sel));
    }

    {
        const v = ui().visuals;
        const tg = (label, key, after) => {
            const cb = el('input', { type: 'checkbox' });
            cb.checked = !!v[key];
            cb.addEventListener('change', async () => { v[key] = cb.checked; persistSettings(); await after?.(); if (S.char || S.group) renderMessages(); });
            return el('label', { class: 'toggle' }, el('span', {}, label), cb);
        };
        const method = el('select', {},
            el('option', { value: 'model', selected: v.method === 'model' || undefined }, 'Ask the model (1 extra request per reply)'),
            el('option', { value: 'words', selected: v.method === 'words' || undefined }, 'Guess from words (free, rougher)'));
        method.addEventListener('change', () => { v.method = method.value; persistSettings(); });
        const sub = el('div', { class: 'sub-settings', hidden: !v.on || undefined },
            tg('Emotion images', 'expressions'),
            el('label', { class: 'field' }, el('span', {}, 'How the emotion is picked'), method),
            tg('Show on every reply (not just the latest)', 'allReplies'),
            tg('Chat backgrounds', 'backgrounds'),
            tg('Pictures named in messages ({{img::name}} and similar)', 'assetTags'));
        box.append(el('h3', {}, 'Character pictures'),
            tg('Show character pictures', 'on', async () => { sub.hidden = !v.on; if (v.on) await loadVisuals(true); }),
            el('p', { class: 'hint' }, 'Like RisuAI: an emotion picture with each reply, the character’s own chat background, and pictures the card refers to by name. Uses SillyTavern’s expression sprites, so CHARX and RisuAI cards bring theirs along. Add your own under a character’s Pictures.'),
            sub);
    }

    {
        const ms = MEM.memorySettings(S.settings);
        const u = ui();
        const onCb = el('input', { type: 'checkbox' });
        onCb.checked = !!u.memoryOn;
        onCb.addEventListener('change', () => { u.memoryOn = onCb.checked; persistSettings(); });
        const num = (label, key, min, max) => {
            const inp = el('input', { type: 'number', min, max, value: ms[key], inputmode: 'numeric', style: 'width:90px' });
            inp.addEventListener('change', () => { ms[key] = Math.min(max, Math.max(min, Number(inp.value) || min)); inp.value = ms[key]; persistSettings(); });
            return el('label', { class: 'toggle' }, el('span', {}, label), inp);
        };
        const pos = el('select', {}, ...[[0, 'After the main prompt'], [2, 'Before the main prompt'], [1, 'In the chat, at a depth']].map(([val, l]) =>
            el('option', { value: val, selected: Number(ms.position) === val || undefined }, l)));
        pos.addEventListener('change', () => { ms.position = Number(pos.value); persistSettings(); });
        const tpl = el('textarea', { rows: 2 });
        tpl.value = ms.template;
        tpl.addEventListener('change', () => { ms.template = tpl.value || MEM.DEFAULT_TEMPLATE; persistSettings(); });
        const prompt = el('textarea', { rows: 5 });
        prompt.value = ms.prompt;
        prompt.addEventListener('change', () => { ms.prompt = prompt.value || MEM.DEFAULT_PROMPT; persistSettings(); });
        box.append(el('h3', {}, 'Memory summary'),
            el('label', { class: 'toggle' }, el('span', {}, 'Keep a summary of messages that no longer fit'), onCb),
            el('p', { class: 'hint' }, 'Off unless you turn it on. When older messages drop out of the context, they are summarised with one extra request and the summary is sent instead. Shared with SillyTavern’s Summarize extension.'),
            num('Summary length (words)', 'promptWords', 25, 1000),
            num('Summarise this many extra messages each time', 'promptInterval', 0, 250),
            el('label', { class: 'field' }, el('span', {}, 'Where the summary goes'), pos),
            num('Depth (for “in the chat”)', 'depth', 0, 100),
            el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, 'Summary wrapper')), el('div', { class: 'hint' }, '{{summary}} is replaced with the summary.'), tpl),
            el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, 'Summarising instruction'),
                el('button', { class: 'btn small', onclick: () => { prompt.value = MEM.DEFAULT_PROMPT; ms.prompt = MEM.DEFAULT_PROMPT; persistSettings(); toast('Restored the default text'); } }, 'Reset')),
            el('div', { class: 'hint' }, '{{words}} is the summary length above.'), prompt));
    }

    box.append(el('h3', {}, 'Regex scripts'),
        el('p', { class: 'hint' }, 'Find-and-replace rules that tidy replies, hide status blocks or change what is sent. Shared with SillyTavern’s Regex extension.'),
        el('button', { class: 'btn block', onclick: () => creator.regexManager(null) }, 'Manage regex scripts'));

    backupSection(box);

    box.append(el('h3', {}, 'Full SillyTavern'),
        el('p', { class: 'hint' }, 'Extensions, themes, slash commands and every other setting live in the original interface. Your data is shared between both.'),
        el('button', { class: 'btn block', onclick: () => openFullUi() }, 'Open full SillyTavern'));

    if (window.AndroidBridge) {
        const log = el('div', { class: 'mono', hidden: true });
        box.append(el('h3', {}, 'App'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => { log.hidden = !log.hidden; Promise.resolve(window.AndroidBridge.serverLog()).then(t => { log.textContent = t; log.scrollTop = log.scrollHeight; }); } }, 'Server log'),
                el('button', { class: 'btn', onclick: () => window.AndroidBridge.restartServer() }, 'Restart server')),
            log);
    }
}

// ------------------------------------------------------------------------
// Backup and restore
// ------------------------------------------------------------------------
async function bridgeCall(action, args = {}) {
    const raw = await window.AndroidBridge.data(action, args);
    const r = JSON.parse(raw || '{}');
    if (r.error) throw new Error(r.error);
    return r;
}

function backupSection(box) {
    const app = !!window.AndroidBridge?.data;
    const status = el('p', { class: 'status-line' });
    const keys = el('input', { type: 'checkbox' });
    const run = async (btn, fn) => {
        btn.disabled = true;
        try { await fn(); } catch (e) { status.className = 'status-line err'; status.textContent = e.message; } finally { btn.disabled = false; }
    };
    const backup = el('button', {
        class: 'btn primary', onclick: () => run(backup, async () => {
            if (saveTimer) await saveChatNow();
            await api.saveSettings(S.settings);
            status.className = 'status-line'; status.textContent = 'Packing your data… this can take a minute.';
            if (app) {
                const r = await bridgeCall('backup', { keys: keys.checked });
                status.className = 'status-line ok';
                status.textContent = `Saved ${r.name} to Downloads/SillyTavern (${fmtBytes(r.bytes)}, ${r.files} files).`;
            } else {
                const blob = await api.downloadBackup();
                saveBlob(`sillytavern-backup-${chatTimestamp().replace(/@.*/, '')}.zip`, blob);
                status.className = 'status-line ok'; status.textContent = `Backup downloaded (${fmtBytes(blob.size)}).`;
            }
        }),
    }, 'Back up everything');
    const restore = el('button', {
        class: 'btn', onclick: (ev) => {
            if (!confirmTwice(ev.currentTarget, 'Tap again: replaces your data')) return;
            run(restore, async () => {
                status.className = 'status-line'; status.textContent = 'Pick the backup .zip file…';
                const r = await bridgeCall('restore');
                if (r.cancelled) { status.textContent = ''; return; }
                status.className = 'status-line ok'; status.textContent = 'Restored. Restarting…';
            });
        },
    }, 'Restore a backup');
    add(box, el('h3', {}, 'Backup'),
        el('p', { class: 'hint' }, 'One .zip with your characters, chats, groups, lorebooks, presets, personas, pictures and settings, in the same layout as SillyTavern’s own backup, so it also opens in SillyTavern on a computer.'),
        app ? el('label', { class: 'toggle' }, el('span', {}, 'Include API keys (keep the file private)'), keys) : null,
        el('div', { class: 'btn-row' }, backup, app ? restore : null),
        status);
    if (!app) {
        box.append(el('p', { class: 'hint' }, 'Restoring works in the Android app. On a computer, unzip the backup into SillyTavern’s data/default-user folder.'));
        return;
    }
    bridgeCall('backupInfo').then((info) => {
        if (!info.undo) return;
        const undo = el('button', {
            class: 'btn block', style: 'margin-top:10px', onclick: (ev) => {
                if (!confirmTwice(ev.currentTarget, 'Tap again to go back')) return;
                run(undo, async () => { await bridgeCall('restoreUndo'); status.className = 'status-line ok'; status.textContent = 'Going back… restarting.'; });
            },
        }, `Undo the restore of ${new Date(info.undo).toLocaleString()}`);
        box.insertBefore(undo, status);
    }).catch(() => { /* older app */ });
}

// ------------------------------------------------------------------------
// Interactive messages
// ------------------------------------------------------------------------
function makeInteractive(body, wrap, i) {
    const u = ui();
    if (!u.interactive) return;
    const m = S.messages[i];
    const pending = { changes: [], chosen: [], states: new Map() };
    let bar = null;
    const update = () => {
        const items = [...pending.changes, ...pending.chosen, ...(pending.states.size ? ['Progress saved'] : [])];
        if (!items.length) { bar?.remove(); bar = null; return; }
        if (!bar) {
            bar = el('div', { class: 'ui-bar', role: 'group', 'aria-label': 'Pending changes' },
                el('span', { class: 'ui-list' }),
                el('button', { class: 'ui-no', 'aria-label': 'Discard changes', onclick: () => rerenderMessage(i) }, icon(ICONS.x)),
                el('button', { class: 'ui-ok', 'aria-label': 'Confirm changes', onclick: confirm }, icon(ICONS.check)));
            wrap.append(bar);
        }
        bar.querySelector('.ui-list').textContent = items.join(' · ');
    };
    const wired = wireControls(body, { onChange: (c) => { pending.changes = c; update(); }, isBusy: () => S.busy });
    if (u.scripts && hasApps(m.mes)) {
        mountApps(body, m.mes, {
            onChoose: (text) => { pending.chosen = [...pending.chosen, text].slice(-8); update(); },
            onSave: (state, k) => { pending.states.set(k, state); update(); },
            onError: (t) => console.warn('App error:', t),
        });
    }
    async function confirm() {
        let src = m.mes;
        if (wired && pending.changes.length) {
            const next = writeStateToSource(src, wired.controls);
            if (next !== null) src = next;
        }
        for (const [k, state] of pending.states) src = writeAppState(src, k, state);
        m.mes = src;
        if (Array.isArray(m.swipes)) m.swipes[m.swipe_id ?? 0] = src;
        const note = [...pending.changes, ...pending.chosen];
        rerenderMessage(i);
        saveChatSoon();
        if (note.length) {
            const input = $('#input');
            const line = `[Chose: ${note.join('; ')}]`;
            input.value = input.value.trim() ? `${line}\n${input.value}` : `${line}\n`;
            autoGrow();
            toast('Added to your message. Add your words and send.');
        } else {
            toast('Saved');
        }
    }
}

/** Older messages: HTML cards become short text, apps become a one-line summary. */
function compactHistory(history) {
    const keep = Math.max(0, Number(ui().compactKeep) || 0);
    return history.map((m, idx) => {
        if (m.is_user || idx >= history.length - keep || !/[<`]/.test(m.mes || '')) return m;
        let mes = String(m.mes).replace(/```html[^\n]*\n([\s\S]*?)```/gi, (_, code) => {
            const st = code.match(/<script type="application\/json" id="st-state">([\s\S]*?)<\/script>/i);
            return `[interactive app${st ? `, saved state: ${st[1].slice(0, 400)}` : ''}]`;
        });
        mes = compactHtml(mes);
        return { ...m, mes };
    });
}

const EXAMPLE_KEYS = ['parchment', 'glass', 'aero'];

function examplesBlock() {
    const parts = EXAMPLE_KEYS.map(k => `<!-- ${EXAMPLES[k].name}: ${EXAMPLES[k].note} -->\n${EXAMPLES[k].html}`);
    return `<interactive_examples>\nReference cards showing well-made interactive HTML in three different looks. Copy the technique (inline styles, labelled controls, text and password fields, compact mobile layout), not the content; invent a look that fits the current scene.\n\n${parts.join('\n\n')}\n</interactive_examples>`;
}

function combatBlock(u) {
    return `${u.combatText}\n<combat_hud_example>\n${EXAMPLES.hud.html}\n</combat_hud_example>`;
}

function addInteractiveGuide(messages, ctx, startContent) {
    const u = ui();
    const text = [
        u.guideOn ? u.guideText : '',
        u.guideOn && u.scripts ? u.appGuideText : '',
        u.examplesOn ? examplesBlock() : '',
        u.combatOn && u.interactive ? combatBlock(u) : '',
    ].filter(t => t && t.trim()).map(t => substitute(t, ctx)).join('\n\n');
    if (!text) return messages;
    const marker = startContent || oai().new_chat_prompt || '[Start a new Chat]';
    const at = messages.findIndex(x => x.role === 'system' && x.content === marker);
    const out = messages.slice();
    out.splice(at >= 0 ? at : Math.min(1, out.length), 0, { role: 'system', content: text });
    return out;
}

// ------------------------------------------------------------------------
// Character pictures: emotion images, backgrounds, pictures in messages
// ------------------------------------------------------------------------
async function loadVisuals(fresh = false) {
    if (!ui().visuals.on) return;
    const chars = isGroup() ? S.members : [S.char];
    await Promise.all(chars.map(async (c) => {
        if (!c?.avatar) return;
        try { S.assets.set(c.avatar, await VIS.loadAssets(c, S.settings, { fresh })); } catch (e) { console.warn('Pictures not loaded:', e); }
    }));
}

function spriteNode(m, i, author) {
    const v = ui().visuals;
    if (!v.on || !v.expressions) return null;
    const label = m.extra?.stm_expression;
    if (!label) return null;
    if (!v.allReplies && i !== lastCharIndex()) return null;
    const path = VIS.spriteFor(S.assets.get(author?.avatar), label);
    if (!path) return null;
    return el('div', { class: 'sprite' },
        el('img', { src: path, alt: `${author.name}: ${label}`, onclick: (e) => { e.stopPropagation(); openLightbox(path); } }),
        el('span', { class: 'sprite-label' }, label));
}

/** Picks an emotion picture for a new reply: by asking the model (one short request) or from words in it. */
async function detectExpression(target, ch, useConn = conn()) {
    const v = ui().visuals;
    if (!v.on || !v.expressions || !target?.mes || !ch?.avatar) return;
    let assets = S.assets.get(ch.avatar);
    if (!assets) { assets = await VIS.loadAssets(ch, S.settings); S.assets.set(ch.avatar, assets); }
    const labels = VIS.spriteLabels(assets);
    if (!labels.length) return;
    const text = String(target.mes).replace(/```html[\s\S]*?```/gi, ' ').replace(/<[^>]+>/g, ' ').slice(-2000);
    let label = null;
    if (v.method === 'model' && isConnected()) {
        try {
            const tpl = S.settings.extension_settings?.expressions?.llmPrompt || VIS.EXPRESSION_PROMPT;
            const prompt = substitute(String(tpl).replace(/{{labels}}/gi, labels.join(', ')), { ...macroCtx(ch), charName: ch.name, char: ch });
            const r = await api.generate({ ...generationBody([{ role: 'system', content: prompt }, { role: 'user', content: text }], useConn), stream: false, max_tokens: 60, include_reasoning: false });
            label = VIS.parseExpression(r.text, labels);
        } catch (e) { console.warn('Emotion check failed:', e.message); }
    }
    label ||= VIS.guessExpression(text, labels);
    if (!label) return;
    target.extra ??= {};
    target.extra.stm_expression = label;
    const info = Array.isArray(target.swipe_info) ? target.swipe_info[target.swipe_id ?? 0] : null;
    if (info) info.extra = { ...(info.extra || {}), stm_expression: label };
    const idx = S.messages.indexOf(target);
    if (idx >= 0) {
        const stick = nearBottom();
        rerenderMessage(idx);
        if (stick) {
            scrollToEnd();
            document.querySelector(`.msg[data-i="${idx}"] .sprite img`)?.addEventListener('load', () => scrollToEnd(), { once: true });
        }
    }
    saveChatSoon();
}

// ------------------------------------------------------------------------
// Pictures
// ------------------------------------------------------------------------
const modelKey = (c) => `${c.source}|${c.customUrl || ''}`;

/** true / false if we know whether the current model sees images, null if unknown. */
async function modelVision() {
    const c = conn();
    if (!c.model) return null;
    let info = S.modelInfo.get(modelKey(c));
    if (!info) {
        try {
            const models = await api.listModels(c);
            info = new Map(models.map(m => [m.id, m]));
            S.modelInfo.set(modelKey(c), info);
        } catch { return null; }
    }
    const m = info.get(c.model);
    return m ? m.vision : null;
}

async function pickImages() {
    const v = await modelVision();
    if (v === false) {
        toast(`${c_modelName()} can't see pictures. Pick a model marked “sees images” in Settings → Connection.`, 5000);
        return;
    }
    $('#image-input').click();
}
const c_modelName = () => (conn().model || 'This model').split('/').pop();

function addPending(files) {
    for (const f of files) {
        if (!f.type.startsWith('image/')) { toast(`${f.name} isn't a picture`); continue; }
        if (S.pending.length >= 6) { toast('Up to 6 pictures per message'); break; }
        S.pending.push({ file: f, url: URL.createObjectURL(f) });
    }
    renderPending();
}

function clearPending() {
    S.pending.forEach(p => URL.revokeObjectURL(p.url));
    S.pending = [];
    renderPending();
}

async function renderPending() {
    const strip = $('#attach-strip');
    strip.textContent = '';
    strip.hidden = !S.pending.length;
    if (!S.pending.length) return;
    S.pending.forEach((p, i) => strip.append(el('div', { class: 'attach-thumb' },
        el('img', { src: p.url, alt: p.file.name }),
        el('button', { 'aria-label': 'Remove picture', onclick: () => { URL.revokeObjectURL(p.url); S.pending.splice(i, 1); renderPending(); } }, icon(ICONS.x)))));
    const v = await modelVision();
    if (v === null) strip.append(el('span', { class: 'attach-note' }, `Couldn't check if ${c_modelName()} sees pictures. If it doesn't, the provider may return an error.`));
    else if (v === false) strip.append(el('span', { class: 'attach-note' }, `${c_modelName()} can't see pictures, so they'll be saved but not sent.`));
}

/** Shrinks big phone photos so requests stay small; returns { base64, format }. */
async function prepareImage(file) {
    const MAX = 2048;
    const bmp = await createImageBitmap(file).catch(() => null);
    const keep = ['png', 'jpeg', 'jpg', 'webp', 'gif'];
    const ext = (file.type.split('/')[1] || 'png').replace('jpg', 'jpeg');
    if (!bmp || (bmp.width <= MAX && bmp.height <= MAX && file.size < 3e6 && keep.includes(ext))) {
        const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
        return { base64: b64, format: ext === 'jpeg' ? 'jpg' : ext };
    }
    const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const data = cv.toDataURL('image/jpeg', 0.88);
    return { base64: data.split(',')[1], format: 'jpg' };
}

async function uploadPending() {
    const media = [];
    let n = 0;
    for (const p of S.pending) {
        const { base64, format } = await prepareImage(p.file);
        const name = `${Date.now()}_${++n}`;
        const url = await api.uploadImage(base64, format, chatTitle(), name);
        media.push({ url, type: 'image', title: p.file.name, source: 'upload' });
    }
    return media;
}

async function toDataUrl(path) {
    const r = await fetch('/' + String(path).replace(/^\//, ''), { cache: 'force-cache' });
    if (!r.ok) throw new Error('missing');
    const b = await r.blob();
    return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); });
}

/** Turns messages with pictures into the multi-part format vision models expect. */
async function inlineImages(messages) {
    if (!messages.some(m => m.images?.length)) return messages.map(({ images, ...m }) => m);
    const vision = await modelVision();
    const out = [];
    for (const { images, ...m } of messages) {
        if (!images?.length || vision === false) { out.push(m); continue; }
        const parts = [];
        if (m.content) parts.push({ type: 'text', text: m.content });
        for (const url of images) {
            try { parts.push({ type: 'image_url', image_url: { url: await toDataUrl(url), detail: oai().inline_image_quality || 'auto' } }); }
            catch { /* picture deleted from disk: skip it */ }
        }
        out.push(parts.length ? { ...m, content: parts } : m);
    }
    return out;
}

function openLightbox(src) {
    const lb = $('#lightbox');
    lb.querySelector('img').src = src;
    lb.hidden = false;
}

// ------------------------------------------------------------------------
// Chat tree
// ------------------------------------------------------------------------
const TREE = { view: { x: 0, y: 0, k: 1 }, data: null, sel: null };
const GAP_X = 34;
const GAP_Y = 36;
const R = 11;

async function openTree() {
    const canvas = $('#tree-canvas');
    canvas.textContent = '';
    $('#tree-view').querySelector('.tree-empty')?.remove();
    $('#tree-title').textContent = `${S.char.name}: chat tree`;
    $('#tree-sub').textContent = 'Loading chats…';
    if (saveTimer) await saveChatNow();
    const list = await api.listChats(S.char.avatar);
    const chats = [];
    for (let i = 0; i < list.length; i += 4) {
        const batch = await Promise.all(list.slice(i, i + 4).map(async (c) => {
            const file = c.file_name.replace(/\.jsonl$/, '');
            const { messages } = splitChat(await api.getChat(S.char, file));
            return { file, messages, mtime: Date.parse(c.last_mes) || 0 };
        }));
        chats.push(...batch);
    }
    const tree = buildTree(chats);
    const stacks = groupAlternatives(tree.root, (n) => n.on.some(r => r.file === S.chatFile));
    const { cols, maxDepth } = layoutTree(tree.root);
    TREE.data = { ...tree, stacks, chatsByFile: new Map(chats.map(c => [c.file, c])) };
    TREE.sel = null;
    const branches = tree.nodes.filter(n => n.children.size > 1).length;
    $('#tree-sub').textContent = `${chats.length} chat${chats.length === 1 ? '' : 's'} · ${tree.nodes.length} messages · ${branches} branch point${branches === 1 ? '' : 's'}`;
    if (!tree.nodes.length) {
        $('#tree-view').append(el('div', { class: 'tree-empty' }, 'No messages yet.'));
        return;
    }
    TREE.icons = {
        char: await sharpIcon(api.avatarFull(S.char.avatar), api.avatarThumb(S.char.avatar)),
        user: await sharpIcon('/User Avatars/' + encodeURIComponent(S.settings.user_avatar || ''), api.personaThumb(S.settings.user_avatar)),
    };
    drawTree(cols, maxDepth);
    focusCurrent(true);
}

function treeXY(n) {
    return [40 + n.x * GAP_X, 30 + n.depth * GAP_Y];
}

/** A 192px square icon cut from the full picture, so dots stay sharp when zoomed in. */
const iconCache = new Map();
async function sharpIcon(fullUrl, fallback) {
    if (iconCache.has(fullUrl)) return iconCache.get(fullUrl);
    let out = fallback;
    try {
        const r = await fetch(fullUrl, { cache: 'force-cache' });
        if (!r.ok) throw new Error();
        const bmp = await createImageBitmap(await r.blob());
        const size = 192;
        const cv = document.createElement('canvas');
        cv.width = cv.height = size;
        const side = Math.min(bmp.width, bmp.height);
        // Portrait cards: take the top part, where the face usually is.
        const sx = (bmp.width - side) / 2;
        const sy = bmp.height > bmp.width ? Math.min((bmp.height - side) * 0.15, bmp.height - side) : 0;
        const g = cv.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);
        out = cv.toDataURL('image/webp', 0.9);
    } catch { /* keep the thumbnail */ }
    iconCache.set(fullUrl, out);
    return out;
}

function drawTree(cols, maxDepth) {
    const { nodes, root } = TREE.data;
    const NS = 'http://www.w3.org/2000/svg';
    const W = 80 + cols * GAP_X;
    const H = 60 + (maxDepth + 1) * GAP_Y;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    const useImages = nodes.length <= 1500;
    svg.innerHTML = '<defs><clipPath id="cc" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>';
    const isCur = (n) => n.on.some(r => r.file === S.chatFile);
    const edges = document.createElementNS(NS, 'g');
    const dots = document.createElementNS(NS, 'g');
    const charImg = TREE.icons?.char || api.avatarThumb(S.char.avatar);
    const userImg = TREE.icons?.user || api.personaThumb(S.settings.user_avatar);
    for (const n of [...nodes.filter(x => !x.hidden), ...TREE.data.stacks]) {
        const [x, y] = treeXY(n);
        if (n.parent && n.parent !== root) {
            const [px, py] = treeXY(n.parent);
            const path = document.createElementNS(NS, 'path');
            const my = (py + y) / 2;
            path.setAttribute('d', px === x ? `M${px},${py}L${x},${y}` : `M${px},${py}C${px},${my} ${x},${my} ${x},${y}`);
            path.setAttribute('class', 'edge' + (isCur(n) && isCur(n.parent) ? ' cur' : ''));
            edges.append(path);
        }
        const g = document.createElementNS(NS, 'g');
        g.setAttribute('class', `node ${n.isUser ? 'user' : 'char'}${isCur(n) ? ' cur' : ''}${!n.on.length ? ' alt' : ''}`);
        g.dataset.id = n.id;
        g.setAttribute('transform', `translate(${x},${y})`);
        if (n.isStack) {
            g.setAttribute('class', `node stack ${n.isUser ? 'user' : 'char'}`);
            const href = n.isUser ? userImg : charImg;
            g.innerHTML = `<circle class="ring back" r="${R}" cx="5" cy="-3"/><circle class="ring back" r="${R}" cx="2.5" cy="-1.5"/>`
                + `<circle class="ring" r="${R}"/>`
                + (useImages ? `<image href="${href}" x="${-R + 2}" y="${-R + 2}" width="${2 * R - 4}" height="${2 * R - 4}" clip-path="url(#cc)" preserveAspectRatio="xMidYMid slice" opacity=".55"/>` : '')
                + `<circle class="badge" r="8" cx="${R - 1}" cy="${R - 2}"/><text class="badge-t" x="${R - 1}" y="${R + 1.5}" text-anchor="middle">${n.members.length}</text>`
                + `<circle class="hit" r="${R + 6}"/>`;
            dots.append(g);
            continue;
        }
        let inner = `<circle class="ring" r="${R}"/>`;
        if (useImages) {
            const href = n.isUser ? userImg : charImg;
            inner += `<image href="${href}" x="${-R + 2}" y="${-R + 2}" width="${2 * R - 4}" height="${2 * R - 4}" clip-path="url(#cc)" preserveAspectRatio="xMidYMid slice"/>`;
        } else if (n.isUser) {
            inner += `<circle class="u" r="${R - 4}"/>`;
        }
        inner += `<circle class="hit" r="${R + 6}"/>`;
        g.innerHTML = inner;
        dots.append(g);
    }
    svg.append(edges, dots);
    $('#tree-canvas').append(svg);
    TREE.size = { W, H };
}

function applyView() {
    const v = TREE.view;
    const cv = $('#tree-canvas');
    cv.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
    // Fast (layer) while moving, then redrawn sharp at the new zoom once it stops.
    cv.classList.add('moving');
    clearTimeout(applyView._t);
    applyView._t = setTimeout(() => cv.classList.remove('moving'), 180);
}

function focusNode(n, k) {
    const view = $('#tree-view');
    const [x, y] = treeXY(n);
    TREE.view.k = k ?? TREE.view.k;
    TREE.view.x = view.clientWidth / 2 - x * TREE.view.k;
    TREE.view.y = view.clientHeight * 0.45 - y * TREE.view.k;
    applyView();
}

function focusCurrent(initial = false) {
    if (!TREE.data) return;
    const tip = TREE.data.nodes.find(n => n.on.some(r => r.file === S.chatFile && r.last))
        || TREE.data.nodes.filter(n => n.on.some(r => r.file === S.chatFile)).pop()
        || TREE.data.nodes.at(-1);
    const fit = Math.min(1.2, Math.max(0.35, ($('#tree-view').clientWidth - 20) / TREE.size.W));
    focusNode(tip, initial ? fit : undefined);
}

function zoomAt(factor, cx, cy) {
    const v = TREE.view;
    const k = Math.min(3, Math.max(0.12, v.k * factor));
    v.x = cx - (cx - v.x) * (k / v.k);
    v.y = cy - (cy - v.y) * (k / v.k);
    v.k = k;
    applyView();
}

function setupTreeGestures() {
    const view = $('#tree-view');
    const pts = new Map();
    let moved = 0;
    let last = null;
    view.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.tree-zoom, .tree-legend')) return;
        view.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 1) { moved = 0; last = null; }
    });
    view.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId);
        const cur = { x: e.clientX, y: e.clientY };
        if (pts.size === 1) {
            TREE.view.x += cur.x - prev.x;
            TREE.view.y += cur.y - prev.y;
            moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
            applyView();
        } else if (pts.size === 2) {
            const [a, b] = [...pts.entries()].map(([id, p]) => (id === e.pointerId ? cur : p));
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            const rect = view.getBoundingClientRect();
            const mid = { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top };
            if (last) {
                zoomAt(dist / last.dist, mid.x, mid.y);
                TREE.view.x += mid.x - last.mid.x;
                TREE.view.y += mid.y - last.mid.y;
                applyView();
            }
            last = { dist, mid };
            moved += 100;
        }
        pts.set(e.pointerId, cur);
    });
    const up = (e) => {
        if (!pts.has(e.pointerId)) return;
        pts.delete(e.pointerId);
        if (pts.size < 2) last = null;
        if (pts.size === 0 && moved < 10 && e.type === 'pointerup') {
            const hit = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.closest?.('.node'));
            const g = hit?.closest('.node');
            if (g) { const id = Number(g.dataset.id); if (id < 0) stackSheet(id); else previewNode(id); }
        }
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = view.getBoundingClientRect();
        zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
    $('#btn-zoom-in').addEventListener('click', () => zoomAt(1.3, view.clientWidth / 2, view.clientHeight / 2));
    $('#btn-zoom-out').addEventListener('click', () => zoomAt(1 / 1.3, view.clientWidth / 2, view.clientHeight / 2));
    $('#btn-tree-current').addEventListener('click', () => focusCurrent());
    $('#btn-tree-back').addEventListener('click', () => { if (history.length > 1) history.back(); else location.hash = '#/chat/' + encodeURIComponent(S.char.avatar); });
}

function stackSheet(id) {
    const st = TREE.data.stacks.find(x => x.id === id);
    if (!st) return;
    const who = st.isUser ? (currentPersona().name || 'You') : S.char.name;
    const img = st.isUser ? api.personaThumb(S.settings.user_avatar) : api.avatarThumb(S.char.avatar);
    openSheet(el('div', {},
        el('h2', {}, `${st.members.length} other versions`),
        el('p', { class: 'hint' }, `Alternative replies by ${who} at message ${st.depth + 1} that no chat continues from. Tap one to read it or continue from it.`),
        ...st.members.map((n, k) => el('button', { class: 'list-item', onclick: () => previewNode(n.id) },
            el('img', { src: img, alt: '' }),
            el('div', { class: 'li-main' }, el('b', {}, `Version ${k + 1}`), el('span', {}, n.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110) || '(empty)'))))),
    { tall: st.members.length > 5 });
}

function previewNode(id) {
    const n = TREE.data.nodes.find(x => x.id === id);
    if (!n) return;
    document.querySelectorAll('#tree-canvas .node.sel').forEach(g => g.classList.remove('sel'));
    document.querySelector(`#tree-canvas .node[data-id="${id}"]`)?.classList.add('sel');
    const inCurrent = n.on.find(r => r.file === S.chatFile);
    const endsChat = n.on.find(r => r.last);
    const chips = [el('span', { class: 'chip' }, `Message ${n.depth + 1}`)];
    if (n.on.length) chips.push(el('span', { class: 'chip' }, `In ${n.on.length} chat${n.on.length === 1 ? '' : 's'}`));
    else chips.push(el('span', { class: 'chip' }, 'Alternative version (swipe)'));
    if (inCurrent) chips.push(el('span', { class: 'chip' }, 'In the current chat'));
    if (n.children.size > 1) chips.push(el('span', { class: 'chip' }, `${n.children.size} ways forward`));
    const body = el('div', { class: 'msg-body preview-text' });
    body.innerHTML = renderText(n.text);
    const buttons = [];
    if (n.on.length) {
        buttons.push(el('button', {
            class: 'btn', onclick: async () => {
                const ref = inCurrent || [...n.on].sort((a, b) => b.mtime - a.mtime)[0];
                closeSheet(true);
                if (ref.file !== S.chatFile) await switchChat(ref.file);
                S.pendingScroll = ref.index;
                location.hash = '#/chat/' + encodeURIComponent(S.char.avatar);
            },
        }, 'Show in chat'));
    }
    buttons.push(el('button', {
        class: 'btn primary', onclick: async () => {
            closeSheet(true);
            if (endsChat) {
                if (endsChat.file !== S.chatFile) await switchChat(endsChat.file);
                location.hash = '#/chat/' + encodeURIComponent(S.char.avatar);
                return;
            }
            const msgs = pathMessages(n, TREE.data.chatsByFile);
            const source = (n.on[0] || n.swipes[0]).file;
            const srcHeader = splitChat(await api.getChat(S.char, source)).header;
            S.chatFile = `Branch #${n.depth + 1} - ${chatTimestamp()}`;
            S.header = { ...structuredClone(srcHeader), create_date: chatTimestamp() };
            S.header.chat_metadata = { ...(S.header.chat_metadata || {}), integrity: uuid(), main_chat: source };
            S.messages = msgs;
            S.ctxNote = null;
            await saveChatNow();
            await api.setCharacterChat(S.char.avatar, S.chatFile);
            S.char.chat = S.chatFile;
            renderChatHeader();
            renderMessages();
            location.hash = '#/chat/' + encodeURIComponent(S.char.avatar);
            toast('New branch started here');
        },
    }, endsChat ? 'Continue this chat' : 'Continue from here'));
    openSheet(el('div', {},
        el('h2', {}, n.isUser ? (n.name || 'You') : (n.name || S.char.name)),
        el('div', { class: 'preview-meta' }, ...chips),
        body,
        el('div', { class: 'btn-row' }, ...buttons),
        el('p', { class: 'hint', style: 'margin-top:10px' }, endsChat
            ? 'A saved chat ends with this message, so continuing opens it.'
            : 'Continuing makes a new chat that ends at this message. Your other chats stay as they are.')));
}

// ------------------------------------------------------------------------
// Boot
// ------------------------------------------------------------------------
async function boot() {
    scenario = initScenario({
        S, api, el, icon, ICONS, openSheet, closeSheet, toast, persistSettings, ui, oai,
        conn, ensureLocal, generationBody, isConnected, openSettings, isGroup, lastCharIndex, nowIso,
        persona: () => currentPersona(), loadWorldBooks,
        activateWorldInfo: (books, hist) => activateWorldInfo(books, hist, { charName: S.char?.name, userName: currentPersona().name, char: S.char }, S.settings.world_info_settings || {}),
        startNewChat, saveChatNow, renderChatHeader, renderMessages,
    });
    creator = initCreator({
        S, api, el, icon, ICONS, openSheet, closeSheet, toast, persistSettings, confirmTwice, saveBlob, saveTextFile,
        oai, ui, pu, applyPreset, presetFromSettings, range, steppedRange, toggle, fmtTokens, openSettings,
        renderChatHeader, renderMessages, refreshChars, renderChars, loadVisuals, isGroup, substitute, macroCtx,
        setSheetGuard: (fn) => { S.sheetGuard = fn; },
        reloadPresets: async () => { const fresh = await api.loadSettings(); S.presets = fresh.presets; S.worldNames = fresh.worldNames; },
        openChat: (hash) => { location.hash = hash; },
        reopenGroup: async () => { if (S.group) { await openGroup(S.group.id); } },
    });
    const loaded = await api.loadSettings();
    S.settings = loaded.settings;
    S.presets = loaded.presets;
    S.worldNames = loaded.worldNames;
    S.secrets = await api.secretState();
    if (S.settings.firstRun) { S.settings.firstRun = false; }
    const o = oai();
    if (o.chat_completion_source !== 'openrouter' && o.chat_completion_source !== 'custom') {
        o.chat_completion_source = 'openrouter';
    }
    S.settings.main_api = 'openai';
    if (o.openrouter_model === 'OR_Website') o.openrouter_model = '';
    await refreshChars();

    $('#char-search').addEventListener('input', renderChars);
    $('#sort-recent').addEventListener('click', () => { ui().charSort = 'recent'; persistSettings(); renderChars(); });
    $('#sort-name').addEventListener('click', () => { ui().charSort = 'name'; persistSettings(); renderChars(); });
    $('#btn-view').addEventListener('click', () => { const u = ui(); u.charView = u.charView === 'list' ? 'grid' : 'list'; persistSettings(); renderChars(); });
    $('#btn-import').addEventListener('click', () => $('#import-input').click());
    $('#import-input').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
    $('#btn-open-settings').addEventListener('click', () => openSettings('connection'));
    $('#btn-banner-connect').addEventListener('click', () => openSettings('connection'));
    $('#btn-back').addEventListener('click', () => { if (history.length > 1) history.back(); else location.hash = '#/'; });
    $('#btn-chats').addEventListener('click', () => chatsSheet());
    $('#btn-chat-settings').addEventListener('click', () => openSettings('connection'));
    $('#btn-char-info').addEventListener('click', () => (isGroup() ? creator.groupEditor(S.group) : charInfoSheet()));
    $('#btn-create').addEventListener('click', () => creator.hub());
    $('#btn-tools').addEventListener('click', () => { if (!S.busy) toolsSheet(); });
    $('#btn-send').addEventListener('click', send);
    $('#scrim').addEventListener('click', () => closeSheet());
    $('#sheet-close').addEventListener('click', () => closeSheet());
    const input = $('#input');
    input.addEventListener('input', autoGrow);
    input.addEventListener('keydown', (e) => {
        // Hardware keyboards: Enter sends, Shift+Enter adds a line.
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
            e.preventDefault(); send();
        }
    });
    setupTreeGestures();
    // Pictures load after the chat is drawn; keep the view at the bottom if it was there.
    const box = $('#messages');
    let pinned = true;
    box.addEventListener('scroll', () => { pinned = nearBottom(); }, { passive: true });
    box.addEventListener('load', () => { if (pinned) box.scrollTop = box.scrollHeight; }, true);
    $('#image-input').addEventListener('change', (e) => { addPending([...e.target.files]); e.target.value = ''; });
    $('#lightbox').addEventListener('click', () => { $('#lightbox').hidden = true; });
    $('#input').addEventListener('paste', (e) => {
        const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
        if (files.length) { e.preventDefault(); addPending(files); }
    });
    window.addEventListener('hashchange', route);
    window.addEventListener('beforeunload', () => { if (saveTimer) saveChatNow(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveChatNow(); });
    persistSettings();
    await route();
}

let creator = null;
let scenario = null;

boot().catch((e) => {
    console.error(e);
    document.body.append(el('div', { class: 'empty' }, el('p', { class: 'empty-title' }, 'Could not load'), el('p', {}, e.message)));
});
