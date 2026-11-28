// Who speaks next in a group chat: SillyTavern's activation strategies.
// Members are full character objects; every function returns a list of avatars.

export const STRATEGY = { NATURAL: 0, LIST: 1, MANUAL: 2, POOLED: 3 };
export const STRATEGY_LABELS = [
    [STRATEGY.NATURAL, 'Natural', 'Characters reply when mentioned, or by how talkative they are.'],
    [STRATEGY.LIST, 'In order', 'Everyone replies once, in the order of the list.'],
    [STRATEGY.POOLED, 'Take turns', 'One character replies; those who haven’t spoken since you go first.'],
    [STRATEGY.MANUAL, 'You choose', 'Nobody replies on their own. Pick who answers from the + menu.'],
];
export const GEN_MODE = { SWAP: 0, APPEND: 1, APPEND_DISABLED: 2 };

const TALKATIVENESS_DEFAULT = 0.5;

const words = (s) => [...String(s || '').matchAll(/\b\w+\b/gim)].map(m => m[0].toLowerCase());
const shuffle = (a) => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const talk = (c) => {
    const t = Number(c.talkativeness ?? c.data?.extensions?.talkativeness);
    return Number.isNaN(t) ? TALKATIVENESS_DEFAULT : t;
};

export function activateNatural(members, input, lastMessage, allowSelf, isUserInput) {
    const banned = (!allowSelf && !isUserInput && lastMessage && !lastMessage.is_user) ? lastMessage.name : undefined;
    const out = [];
    if (input) {
        for (const w of words(input)) {
            for (const c of members) {
                if (c.name === banned) continue;
                if (words(c.name).includes(w)) { out.push(c.avatar); break; }
            }
        }
    }
    const chatty = [];
    for (const c of shuffle(members)) {
        if (c.name === banned) continue;
        const t = talk(c);
        if (t >= Math.random()) out.push(c.avatar);
        if (t > 0) chatty.push(c);
    }
    const pool = chatty.length ? chatty : members.filter(c => c.name !== banned);
    if (!out.length && pool.length) out.push(pool[Math.floor(Math.random() * pool.length)].avatar);
    if (!out.length && members.length) out.push(members[0].avatar);
    return [...new Set(out)];
}

export function activateList(members) {
    return [...new Set(members.map(c => c.avatar))];
}

export function activatePooled(members, chat, isUserInput) {
    const spoken = [];
    for (const m of [...chat].reverse()) {
        if (m.is_user || isUserInput) break;
        if (m.is_system) continue;
        if (m.original_avatar) spoken.push(m.original_avatar);
    }
    const fresh = members.filter(c => !spoken.includes(c.avatar));
    if (fresh.length) return [fresh[Math.floor(Math.random() * fresh.length)].avatar];
    const last = chat.at(-1);
    const pool = members.length > 1 && last && !last.is_user && last.original_avatar ? members.filter(c => c.avatar !== last.original_avatar) : members;
    return pool.length ? [pool[Math.floor(Math.random() * pool.length)].avatar] : [];
}

/** The character who wrote the last reply (for swipes, regenerate and continue). */
export function lastSpeaker(chat, members) {
    for (const m of [...chat].reverse()) {
        if (m.is_user || m.is_system) continue;
        if (m.original_avatar && members.some(c => c.avatar === m.original_avatar)) return m.original_avatar;
        const byName = members.find(c => c.name === m.name);
        if (byName) return byName.avatar;
        return null;
    }
    return null;
}

/** All members' card fields together ("Join character cards" generation mode). */
export function joinedCards(group, members, speaker, sub) {
    const mode = Number(group.generation_mode || 0);
    if (!mode) return null;
    const disabled = group.disabled_members || [];
    const use = members.filter(c => mode === GEN_MODE.APPEND_DISABLED || !disabled.includes(c.avatar) || c.avatar === speaker);
    const prefix = group.generation_mode_join_prefix || '';
    const suffix = group.generation_mode_join_suffix || '';
    const field = (label, get, pre) => use.map(c => {
        let v = String(get(c) || '').trim();
        if (!v) return '';
        if (pre) v = pre(v);
        const wrap = (t) => sub(String(t).replace(/<FIELDNAME>/gi, label), c);
        return `${wrap(prefix)}${wrap(v)}${wrap(suffix)}`;
    }).filter(Boolean).join('\n');
    return {
        description: field('Description', c => c.description),
        personality: field('Personality', c => c.personality),
        scenario: field('Scenario', c => c.scenario),
        mesExamples: field('Example Messages', c => c.mes_example, x => (x.startsWith('<START>') ? x : `<START>\n${x}`)),
    };
}
