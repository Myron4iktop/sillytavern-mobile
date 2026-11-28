// Character pictures, RisuAI-style: emotion images (SillyTavern expression sprites),
// chat backgrounds and pictures referenced in messages ({{img::name}}, {{raw::name}}…).
// Everything is read from the folders SillyTavern already uses, so imported CHARX and
// RisuAI cards bring their pictures along and the full UI sees the same files.

import { post } from './api.js';

export const DEFAULT_EXPRESSIONS = [
    'admiration', 'amusement', 'anger', 'annoyance', 'approval', 'caring', 'confusion', 'curiosity', 'desire',
    'disappointment', 'disapproval', 'disgust', 'embarrassment', 'excitement', 'fear', 'gratitude', 'grief', 'joy',
    'love', 'nervousness', 'optimism', 'pride', 'realization', 'relief', 'remorse', 'sadness', 'surprise', 'neutral',
];

export const EXPRESSION_PROMPT = 'Ignore previous instructions. Classify the emotion of the last message. Output just one word, e.g. "joy" or "anger". Choose only one of the following labels: {{labels}}';

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_EXT = /\.(mp3|ogg|wav|m4a|flac|opus)$/i;

const cache = new Map();

async function getJson(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) return [];
    try { return await r.json(); } catch { return []; }
}

const baseName = (p) => decodeURIComponent(String(p).split('?')[0].split('/').pop() || '').replace(/\.[^.]+$/, '');

/** The sprite folder SillyTavern uses for a character (its name, unless overridden). */
export function spriteFolder(char, settings) {
    const file = String(char?.avatar || '').replace(/\.[^.]+$/, '');
    const o = (settings?.extension_settings?.expressionOverrides || []).find(e => e.name === file);
    return o?.path || char?.name || '';
}

/** Loads (and caches) a character's sprites, backgrounds and other pictures. */
export async function loadAssets(char, settings, { fresh = false } = {}) {
    const folder = spriteFolder(char, settings);
    if (!folder) return { folder, sprites: [], backgrounds: [], images: [] };
    if (!fresh && cache.has(folder)) return cache.get(folder);
    const [sprites, bgs, images] = await Promise.all([
        getJson(`/api/sprites/get?name=${encodeURIComponent(folder)}`),
        getJson(`/api/sprites/get?name=${encodeURIComponent(folder + '/backgrounds')}`),
        post('/api/images/list', { folder: char.name }).catch(() => []),
    ]);
    const out = {
        folder,
        sprites: (Array.isArray(sprites) ? sprites : []).map(s => ({ label: s.label, path: s.path, name: baseName(s.path) })),
        backgrounds: (Array.isArray(bgs) ? bgs : []).map(s => ({ name: baseName(s.path), path: s.path })),
        // Pictures you attached to messages are stored there too (named by time); they aren't assets.
        images: (Array.isArray(images) ? images : []).filter(f => typeof f === 'string' && !/^\d{10,}(_\d+)?\.[a-z0-9]+$/i.test(f))
            .map(f => ({ name: f.replace(/\.[^.]+$/, ''), path: `/user/images/${encodeURIComponent(char.name)}/${encodeURIComponent(f)}` })),
    };
    cache.set(folder, out);
    return out;
}

export function forgetAssets(folder) { if (folder) cache.delete(folder); else cache.clear(); }

export const spriteLabels = (assets) => [...new Set((assets?.sprites || []).map(s => s.label))];

export function spriteFor(assets, label) {
    if (!label || !assets?.sprites?.length) return null;
    const l = String(label).toLowerCase();
    return assets.sprites.find(s => s.label === l)?.path || assets.sprites.find(s => s.name.toLowerCase() === l)?.path || null;
}

/** Finds a picture by name: other pictures first, then sprites, then backgrounds. */
export function findAsset(assets, name) {
    if (!assets || !name) return null;
    const n = String(name).trim().toLowerCase().replace(/\.[a-z0-9]+$/, '');
    const all = [...assets.images, ...assets.sprites, ...assets.backgrounds];
    return all.find(a => a.name.toLowerCase() === n)?.path
        || assets.sprites.find(s => s.label === n)?.path
        || null;
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * Replaces RisuAI-style asset tags with pictures for display. Returns { text, background }.
 * {{img::x}} {{image::x}} {{asset::x}} {{emotion::x}} → picture, {{raw::x}} → its address,
 * {{video::x}} {{audio::x}} → player, {{bg::x}} → chat background, <img src="x"> → picture.
 */
export function renderAssetTags(text, assets) {
    let background = null;
    if (!text || !assets) return { text, background };
    let out = String(text).replace(/\{\{(img|image|asset|emotion|raw|video|audio|bg|background|bgm)::([^}]+?)\}\}/gi, (m, kind, name) => {
        const k = kind.toLowerCase();
        const url = findAsset(assets, name);
        if (!url) return k === 'raw' ? '' : m;
        if (k === 'raw') return url;
        if (k === 'bg' || k === 'background') { background = url; return ''; }
        if (k === 'video' || VIDEO_EXT.test(url)) return `<video class="asset" src="${escAttr(url)}" controls playsinline></video>`;
        if (k === 'audio' || k === 'bgm' || AUDIO_EXT.test(url)) return `<audio class="asset" src="${escAttr(url)}" controls></audio>`;
        return `<img class="asset" src="${escAttr(url)}" alt="${escAttr(name)}">`;
    });
    // <img src="name"> where name is an asset rather than an address.
    out = out.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"'/:]+?)\2/gi, (m, pre, q, name) => {
        const url = findAsset(assets, name);
        return url ? `${pre}${q}${escAttr(url)}${q}` : m;
    });
    return { text: out, background };
}

// ---- Emotion detection --------------------------------------------------------

/** Picks a label from a model's answer (exact word first, then any mention). */
export function parseExpression(answer, labels) {
    const a = String(answer || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').toLowerCase();
    try {
        const j = JSON.parse(a);
        if (labels.includes(j?.emotion)) return j.emotion;
    } catch { /* not JSON */ }
    const w = a.match(/[a-z]+/g) || [];
    for (const word of w) if (labels.includes(word)) return word;
    for (const l of labels) if (a.includes(l)) return l;
    return null;
}

// A small, free fallback: guesses from words in the reply.
const CUES = {
    joy: ['laugh', 'smile', 'grin', 'happy', 'glad', 'delight', 'cheer', 'yay', 'haha', 'giggle', 'beam'],
    amusement: ['chuckle', 'snicker', 'amused', 'smirk', 'tease', 'heh'],
    anger: ['angry', 'furious', 'rage', 'glare', 'snarl', 'growl', 'shout', 'damn', 'hate', 'clench'],
    annoyance: ['annoyed', 'sigh', 'roll her eyes', 'roll his eyes', 'rolls her eyes', 'rolls his eyes', 'tch', 'ugh', 'irritat'],
    sadness: ['sad', 'tear', 'cry', 'sob', 'sorrow', 'weep', 'frown', 'miss you', 'lonely'],
    grief: ['grief', 'mourn', 'devastat', 'heartbroken'],
    fear: ['afraid', 'fear', 'scared', 'terrified', 'tremble', 'shiver', 'panic', 'flinch'],
    nervousness: ['nervous', 'stammer', 'fidget', 'anxious', 'uh,', 'um,', 'gulp'],
    embarrassment: ['blush', 'embarrass', 'flustered', 'awkward', 'shy'],
    surprise: ['surprise', 'gasp', 'shock', 'wide-eyed', 'eyes widen', 'what?!', 'wow', 'oh!'],
    confusion: ['confus', 'puzzle', 'tilt her head', 'tilts her head', 'tilts his head', 'huh?', 'what do you mean'],
    curiosity: ['curious', 'wonder', 'intrigu', 'lean in', 'leans in', 'tell me more'],
    love: ['love', 'adore', 'darling', 'kiss', 'embrace', 'my dear', 'sweetheart'],
    caring: ['gently', 'soft', 'reassur', 'comfort', 'are you okay', 'take care', 'worried about you'],
    excitement: ['excited', 'thrill', "can't wait", 'eager', 'bounce'],
    disgust: ['disgust', 'gross', 'revolting', 'grimace'],
    pride: ['proud', 'smug', 'puff', 'triumph'],
    disappointment: ['disappoint', 'let down', 'deflat'],
    gratitude: ['thank', 'grateful', 'appreciate'],
    relief: ['relief', 'relieved', 'phew', 'exhale'],
    desire: ['desire', 'want you', 'hungry for', 'longing'],
    optimism: ['hope', 'optimis', 'bright side'],
    approval: ['nod', 'approve', 'agree', 'well done', 'good job'],
    disapproval: ['disapprov', 'shake her head', 'shakes her head', 'shakes his head', 'no way'],
    realization: ['realiz', 'understand now', 'oh, i see', 'it dawns'],
    remorse: ['sorry', 'apolog', 'regret', 'forgive me'],
};

export function guessExpression(text, labels) {
    const t = String(text || '').toLowerCase().slice(-1500);
    let best = null; let bestScore = 0;
    for (const [label, cues] of Object.entries(CUES)) {
        if (!labels.includes(label)) continue;
        let score = 0;
        for (const c of cues) {
            let i = t.indexOf(c);
            while (i !== -1) { score += 1 + i / t.length; i = t.indexOf(c, i + c.length); }
        }
        if (score > bestScore) { best = label; bestScore = score; }
    }
    return best || (labels.includes('neutral') ? 'neutral' : labels.includes('joy') ? 'joy' : labels[0] || null);
}

export function isImageFile(name) { return IMAGE_EXT.test(name || ''); }
