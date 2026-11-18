// Detects "token soup": output that collapses into random words from many writing
// systems glued together. Used to stop a runaway generation early.

const FAMILIES = [
    ['latin', /\p{Script=Latin}/u],
    ['cyrillic', /\p{Script=Cyrillic}/u],
    // Chinese, Japanese and Korean mix naturally (kanji + kana), so they count as one family.
    ['cjk', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u],
    ['arabic', /\p{Script=Arabic}/u],
    ['thai', /\p{Script=Thai}/u],
    ['hebrew', /\p{Script=Hebrew}/u],
    ['greek', /\p{Script=Greek}/u],
    ['indic', /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}]/u],
    ['other', /\p{L}/u],
];

function familyOf(ch) {
    for (const [name, rx] of FAMILIES) if (rx.test(ch)) return name;
    return null;
}

/** Measures one piece of text. */
export function measure(text) {
    const s = String(text || '')
        .replace(/<[^>]{0,400}>/g, ' ')          // HTML tags
        .replace(/```[\s\S]*?```/g, ' ')          // code blocks
        .replace(/https?:\/\/\S+/g, ' ');         // links
    const counts = {};
    let letters = 0;
    const words = s.split(/[^\p{L}\p{M}]+/u).filter(w => w.length > 1);
    let glued = 0;
    for (const w of words) {
        const fams = new Set();
        for (const ch of w) {
            const f = familyOf(ch);
            if (!f) continue;
            fams.add(f);
            counts[f] = (counts[f] || 0) + 1;
            letters++;
        }
        if (fams.size > 1) glued++;
    }
    // A family counts only with a few letters, so a lone "é" or "日" doesn't.
    const families = Object.entries(counts).filter(([, n]) => n >= 3).map(([f]) => f);
    return {
        families,
        gluedRate: words.length ? glued / words.length : 0,
        broken: (s.match(/�/g) || []).length,
        letters,
    };
}

/**
 * Watches one growing stream (the reply or the thinking).
 * baseline: recent chat text, so chats that normally mix languages aren't flagged.
 */
export class SoupWatch {
    constructor(baseline = '') {
        const b = measure(baseline.slice(-6000));
        this.baseFamilies = b.families.length;
        this.baseGlue = b.gluedRate;
        this.checkedAt = 0;
        this.hits = 0;
    }

    /** Returns null, or { cutAt } once the stream has clearly turned into soup. */
    check(text) {
        if (!text || text.length - this.checkedAt < 200) return null;
        this.checkedAt = text.length;
        const win = text.slice(-600);
        if (this.isSoup(measure(win))) this.hits++; else this.hits = 0;
        // Two bad windows in a row, so one odd line (a quoted spell, a foreign name) never triggers it.
        if (this.hits < 2) return null;
        return { cutAt: this.onset(text) };
    }

    isSoup(m) {
        if (m.letters < 80) return false;
        const manyFamilies = m.families.length >= Math.max(4, this.baseFamilies + 2);
        const muchGlue = m.gluedRate >= Math.max(0.06, this.baseGlue * 3 + 0.03);
        const broken = m.broken >= 2 && m.families.length >= 3;
        return (manyFamilies && muchGlue) || (broken && muchGlue);
    }

    /** Where the soup starts: walk back from the end while chunks look wrong, then back to a line or sentence break. */
    onset(text) {
        const SIZE = 100;
        const bad = (m) => m.letters >= 15 && (m.families.length >= 3
            || (m.families.length > this.baseFamilies && m.gluedRate >= Math.max(0.05, this.baseGlue * 2 + 0.03)));
        let start = text.length;
        for (let i = text.length - SIZE; i > -SIZE; i -= SIZE) {
            if (!bad(measure(text.slice(Math.max(0, i), i + SIZE)))) break;
            start = Math.max(0, i);
        }
        if (start >= text.length) start = Math.max(0, text.length - 600);
        const before = text.slice(0, start);
        const brk = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('. '), before.lastIndexOf('。'));
        return brk > 0 && brk > start - 300 ? brk + 1 : start;
    }
}
