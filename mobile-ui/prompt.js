// Builds a Chat Completion prompt the way SillyTavern's prompt manager does,
// using the active preset's prompt list and order. Covers the common pieces:
// main/system prompt, character card fields, persona, world info (keyword
// matching), example dialogue, chat history, post-history instructions and
// the character's depth prompt.

const CHARS_PER_TOKEN = 3.35;
export const IMAGE_TOKENS = 800;
export const estimateTokens = (s) => Math.ceil((s || '').length / CHARS_PER_TOKEN) + 4;

/**
 * Replaces {{macros}}. `transform` (optional) is applied to every inserted value,
 * e.g. to escape names before they go into a regex pattern.
 */
export function substitute(text, ctx, transform = null) {
    if (!text) return '';
    let out = String(text);
    const now = new Date();
    const map = {
        char: ctx.charName,
        user: ctx.userName,
        group: ctx.groupNames || ctx.charName,
        groupnotmuted: ctx.groupNames || ctx.charName,
        charifnotgroup: ctx.groupNames || ctx.charName,
        notchar: ctx.notChar || ctx.userName,
        persona: ctx.persona || '',
        description: ctx.char?.description || '',
        personality: ctx.char?.personality || '',
        scenario: ctx.char?.scenario || '',
        mesexamples: ctx.char?.mes_example || '',
        charprompt: ctx.char?.data?.system_prompt || '',
        charjailbreak: ctx.char?.data?.post_history_instructions || '',
        original: ctx.original ?? '',
        time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: now.toLocaleDateString(),
        weekday: now.toLocaleDateString([], { weekday: 'long' }),
        isotime: now.toTimeString().slice(0, 5),
        isodate: now.toISOString().slice(0, 10),
        newline: '\n',
        lastmessage: ctx.lastMessage || '',
        model: ctx.model || '',
        input: ctx.input || '',
    };
    out = out.replace(/\{\{\/\/[\s\S]*?\}\}/g, '');
    out = out.replace(/\{\{noop\}\}/gi, '');
    out = out.replace(/\{\{random(?:::|:)([^}]*)\}\}/gi, (_, list) => {
        const items = list.includes('::') ? list.split('::') : list.split(',');
        return items[Math.floor(Math.random() * items.length)]?.trim() ?? '';
    });
    // {{roll:1d20}}, {{roll::1d20}}, {{roll 2d6+3}}, {{roll:20}} (= 1d20), like SillyTavern.
    out = out.replace(/\{\{roll(?:::?|\s)\s*([^}]*?)\s*\}\}/gi, (m, expr) => {
        const e = expr.replace(/\s+/g, '').toLowerCase();
        const dice = e.match(/^(\d*)d(\d+)([+-]\d+)?$/);
        const plain = e.match(/^(\d+)$/);
        if (!dice && !plain) return m;
        const n = dice ? (Number(dice[1]) || 1) : 1;
        const d = Number(dice ? dice[2] : plain[1]);
        if (!(d > 0) || n > 1000) return m;
        let sum = dice?.[3] ? Number(dice[3]) : 0;
        for (let i = 0; i < n; i++) sum += 1 + Math.floor(Math.random() * d);
        return String(sum);
    });
    const t = (v) => (transform ? transform(String(v ?? '')) : v);
    for (let pass = 0; pass < 2; pass++) {
        out = out.replace(/\{\{([a-zA-Z]+)\}\}/g, (m, key) => {
            const k = key.toLowerCase();
            return k in map ? t(map[k]) : m;
        });
        out = out.replace(/<USER>/gi, t(ctx.userName)).replace(/<BOT>/gi, t(ctx.charName));
    }
    out = out.replace(/\{\{trim\}\}\s*/gi, '');
    return out;
}

function parseExamples(raw, ctx) {
    if (!raw || !raw.trim()) return [];
    let text = raw.replace(/\r/g, '');
    if (!/<START>/i.test(text)) text = '<START>\n' + text;
    const blocks = text.split(/<START>/i).map(b => b.trim()).filter(Boolean);
    return blocks.map(block => {
        const msgs = [];
        const rx = new RegExp(`^(${escapeRx(ctx.userName)}|${escapeRx(ctx.charName)}|\\{\\{user\\}\\}|\\{\\{char\\}\\}):\\s?`, 'im');
        let current = null;
        for (const line of block.split('\n')) {
            const m = line.match(rx);
            if (m) {
                if (current) msgs.push(current);
                const who = m[1].toLowerCase();
                const isUser = who === '{{user}}' || who === ctx.userName.toLowerCase();
                current = { role: isUser ? 'user' : 'assistant', content: line.slice(m[0].length) };
            } else if (current) {
                current.content += '\n' + line;
            } else if (line.trim()) {
                current = { role: 'assistant', content: line };
            }
        }
        if (current) msgs.push(current);
        return msgs.map(x => ({ ...x, content: substitute(x.content.trim(), ctx) })).filter(x => x.content);
    });
}

function escapeRx(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Basic world-info activation: constant entries plus keyword matches in recent messages. */
export function activateWorldInfo(books, history, ctx, wiSettings = {}, { regex } = {}) {
    const depth = Number(wiSettings.world_info_depth ?? 2) || 2;
    const caseSensitive = !!wiSettings.world_info_case_sensitive;
    const wholeWords = wiSettings.world_info_match_whole_words ?? true;
    const recent = history.slice(-depth).map(m => m.mes).join('\n');
    const hay = caseSensitive ? recent : recent.toLowerCase();
    const matches = (key) => {
        let k = substitute(String(key || '').trim(), ctx);
        if (!k) return false;
        const re = k.match(/^\/(.+)\/([gimsuy]*)$/);
        if (re) {
            try { return new RegExp(re[1], re[2]).test(recent); } catch { return false; }
        }
        if (!caseSensitive) k = k.toLowerCase();
        if (wholeWords && !/\s/.test(k)) {
            return new RegExp(`(?:^|\\W)${escapeRx(k)}(?:$|\\W)`, caseSensitive ? '' : 'i').test(hay);
        }
        return hay.includes(k);
    };
    const active = [];
    for (const book of books) {
        const entries = Object.values(book?.entries || {});
        for (const e of entries) {
            if (e.disable) continue;
            let on = !!e.constant;
            if (!on && Array.isArray(e.key) && e.key.some(matches)) {
                on = true;
                const sec = (e.keysecondary || []).filter(Boolean);
                if (e.selective && sec.length) {
                    const logic = Number(e.selectiveLogic || 0); // 0 AND ANY, 1 NOT ALL, 2 NOT ANY, 3 AND ALL
                    const hits = sec.map(matches);
                    if (logic === 0) on = hits.some(Boolean);
                    else if (logic === 1) on = !hits.every(Boolean);
                    else if (logic === 2) on = !hits.some(Boolean);
                    else if (logic === 3) on = hits.every(Boolean);
                }
            }
            if (on && e.useProbability && e.probability < 100 && Math.random() * 100 > e.probability) on = false;
            if (on && e.content) active.push(e);
        }
    }
    active.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    const out = { before: [], after: [], depth: [] };
    for (const e of active) {
        const pos = Number(e.position ?? 0);
        let content = substitute(e.content, ctx);
        if (regex) content = regex(content, pos === 4 ? Number(e.depth ?? 4) : undefined);
        if (!content) continue;
        if (pos === 0) out.before.push(content);
        else if (pos === 4) out.depth.push({ content, depth: Number(e.depth ?? 4), role: roleName(e.role) });
        else out.after.push(content);
    }
    return out;
}

function roleName(r) {
    return r === 1 ? 'user' : r === 2 ? 'assistant' : 'system';
}

function getOrder(oai) {
    const orders = Array.isArray(oai.prompt_order) ? oai.prompt_order : [];
    const pick = orders.find(o => o.character_id === 100001) || orders.find(o => o.character_id === 100000) || orders[0];
    if (pick?.order?.length) return pick.order;
    return ['main', 'worldInfoBefore', 'personaDescription', 'charDescription', 'charPersonality', 'scenario',
        'enhanceDefinitions', 'nsfw', 'worldInfoAfter', 'dialogueExamples', 'chatHistory', 'jailbreak']
        .map(identifier => ({ identifier, enabled: identifier !== 'enhanceDefinitions' }));
}

/**
 * @param {object} p
 * @param {object} p.oai settings.oai_settings
 * @param {object} p.powerUser settings.power_user
 * @param {object} p.char full character object
 * @param {Array}  p.history chat messages (ST format) to include, oldest first
 * @param {string} p.userName
 * @param {string} p.persona persona description
 * @param {object} p.wi world info result from activateWorldInfo
 * @param {string} [p.impersonate] if set, ask the model to write as the user
 * @param {object} [p.group] group chat: { names, cards: {description, personality, scenario, mesExamples} | null }
 * @param {object} [p.memory] summary of older messages: { text, position, depth, role } (SillyTavern Summarize settings)
 * @param {(text: string, isUser: boolean, depth: number) => string} [p.regex] prompt-only regex scripts for history
 */
export function buildPrompt({ oai, powerUser, char, history, userName, persona, wi, impersonate, continuing, model, group, memory, regex, extraInject }) {
    const ctx = { charName: char.name, userName, char, persona, model, lastMessage: history.at(-1)?.mes || '', groupNames: group?.names };
    if (group?.cards) {
        // "Join character cards": every member's card fields together.
        char = { ...char, description: group.cards.description, personality: group.cards.personality, scenario: group.cards.scenario, mes_example: group.cards.mesExamples };
    }
    const prompts = Object.fromEntries((oai.prompts || []).map(p => [p.identifier, p]));
    const order = getOrder(oai);
    const fmt = (key, val) => {
        const template = oai[key];
        if (!val) return '';
        return template ? substitute(template.replace(/\{\{(scenario|personality)\}\}/gi, val), ctx) : val;
    };

    const markerContent = {
        charDescription: substitute(char.description, ctx),
        charPersonality: fmt('personality_format', substitute(char.personality, ctx)),
        scenario: fmt('scenario_format', substitute(char.scenario, ctx)),
        personaDescription: substitute(persona, ctx),
        worldInfoBefore: (wi?.before || []).join('\n'),
        worldInfoAfter: (wi?.after || []).join('\n'),
    };
    const wiWrap = (s) => (s && oai.wi_format ? oai.wi_format.replace('{0}', s) : s);
    markerContent.worldInfoBefore = wiWrap(markerContent.worldInfoBefore);
    markerContent.worldInfoAfter = wiWrap(markerContent.worldInfoAfter);

    const charSystem = char.data?.system_prompt;
    const charPost = char.data?.post_history_instructions;
    const preferChar = powerUser?.prefer_character_prompt ?? true;
    const preferCharJb = powerUser?.prefer_character_jailbreak ?? true;

    const before = [];
    const after = [];
    let examples = [];
    let seenHistory = false;
    let mainSeen = false;
    const inChat = [];
    const hasPersonaMarker = order.some(o => o.identifier === 'personaDescription');

    for (const { identifier, enabled } of order) {
        if (enabled === false) continue;
        const target = seenHistory ? after : before;
        if (identifier === 'chatHistory') { seenHistory = true; continue; }
        if (identifier === 'dialogueExamples') {
            examples = parseExamples(char.mes_example, ctx);
            continue;
        }
        const p = prompts[identifier] || {};
        // Prompts set to "in chat" go into the history at a depth instead (SillyTavern's absolute position).
        if (Number(p.injection_position) === 1 && !p.marker && identifier !== 'main') {
            const c = substitute(p.content, ctx);
            if (c && c.trim()) inChat.push({ depth: Number(p.injection_depth ?? 4), role: p.role || 'system', content: c.trim(), order: Number(p.injection_order ?? 100) });
            continue;
        }
        let content;
        if (identifier in markerContent) {
            content = markerContent[identifier];
            if (identifier === 'charDescription' && !hasPersonaMarker && markerContent.personaDescription) {
                target.push({ role: 'system', content: markerContent.personaDescription });
            }
        } else if (identifier === 'main') {
            const orig = substitute(p.content, ctx);
            content = (preferChar && charSystem) ? substitute(charSystem, { ...ctx, original: orig }) : orig;
            // The summary goes right before or after the main prompt, like SillyTavern's Summarize.
            if (memory?.text && Number(memory.position) === 2) target.push({ role: roleName(Number(memory.role)), content: memory.text });
            if (content && content.trim()) target.push({ role: p.role || 'system', content: content.trim() });
            if (memory?.text && Number(memory.position ?? 0) === 0) target.push({ role: roleName(Number(memory.role)), content: memory.text });
            mainSeen = true;
            continue;
        } else if (identifier === 'jailbreak') {
            const orig = substitute(p.content, ctx);
            content = (preferCharJb && charPost) ? substitute(charPost, { ...ctx, original: orig }) : orig;
        } else if (p.marker) {
            continue;
        } else {
            content = substitute(p.content, ctx);
        }
        if (content && content.trim()) {
            target.push({ role: p.role || 'system', content: content.trim() });
        }
    }

    // Examples go before history, each block introduced by the "example chat" prompt.
    const exampleMsgs = [];
    for (const block of examples) {
        exampleMsgs.push({ role: 'system', content: oai.new_example_chat_prompt || '[Example Chat]' });
        exampleMsgs.push(...block);
    }

    // Summary with no main prompt to sit next to: put it first.
    if (memory?.text && !mainSeen && [0, 2].includes(Number(memory.position ?? 0))) {
        before.unshift({ role: roleName(Number(memory.role)), content: memory.text });
    }

    // Names in the text: SillyTavern's "Character names behavior" (default: only in group chats).
    const namesMode = Number(oai.names_behavior ?? 0);
    const usable = history.filter(m => !m.is_system);
    const historyMsgs = usable.map((m, idx) => {
        let text = m.mes;
        const depth = usable.length - idx - (continuing ? 2 : 1);
        if (regex) text = regex(text, !!m.is_user, depth);
        text = substitute(text, ctx);
        if (namesMode === 2 || (namesMode === 0 && !m.is_user && (group || m.force_avatar) && m.name)) {
            if (text && m.name) text = `${m.name}: ${text}`;
        }
        const out = { role: m.is_user ? 'user' : 'assistant', content: text };
        const imgs = (m.extra?.media || []).filter(x => x?.type === 'image' && x.url);
        if (imgs.length) out.images = imgs.map(x => x.url);
        return out;
    });

    // Depth injections: character depth prompt(s) + world info at depth + summary "in chat".
    const inject = [];
    const depthPrompts = group?.depthPrompts || [char.data?.extensions?.depth_prompt];
    for (const dp of depthPrompts) {
        if (dp?.prompt) inject.push({ depth: Number(dp.depth ?? 4), role: dp.role || 'system', content: substitute(dp.prompt, { ...ctx, charName: dp.charName || ctx.charName }) });
    }
    for (const e of wi?.depth || []) inject.push(e);
    // Notes from ported extensions (e.g. Scenario Crafter's scenario note).
    for (const e of extraInject || []) inject.push(e);
    for (const e of inChat.sort((a, b) => a.order - b.order)) inject.push(e);
    if (memory?.text && Number(memory.position) === 1) inject.push({ depth: Number(memory.depth ?? 2), role: roleName(Number(memory.role)), content: memory.text });

    const startPrompt = group ? (oai.new_group_chat_prompt ?? '[Start a new group chat. Group members: {{group}}]') : oai.new_chat_prompt;
    const startMsg = { role: 'system', content: substitute(startPrompt || '[Start a new Chat]', ctx) };
    // Group chats: remind the model who speaks now, right after the history.
    const nudge = group && !impersonate
        ? substitute(oai.group_nudge_prompt ?? '[Write the next reply only as {{char}}.]', ctx) : '';

    const tail = [];
    if (impersonate) tail.push({ role: 'system', content: substitute(oai.impersonation_prompt || '', ctx) });
    else if (oai.assistant_prefill && /claude/i.test(model || '')) tail.push({ role: 'assistant', content: substitute(oai.assistant_prefill, ctx) });
    // Like SillyTavern: an empty send after the character's turn uses the "empty message" prompt.
    if (!impersonate && !continuing && oai.send_if_empty && historyMsgs.at(-1)?.role !== 'user') {
        historyMsgs.push({ role: 'user', content: substitute(oai.send_if_empty, ctx) });
    }

    // Fit into the context budget: drop oldest history (then examples) first.
    const budget = Math.max(512, (Number(oai.openai_max_context) || 8192) - (Number(oai.openai_max_tokens) || 300));
    const fixed = [...before, ...after, ...tail, ...inject].reduce((n, m) => n + estimateTokens(m.content), 0)
        + estimateTokens(startMsg.content) + estimateTokens(nudge);
    let room = budget - fixed;
    const keptHistory = [];
    for (let i = historyMsgs.length - 1; i >= 0; i--) {
        const t = estimateTokens(historyMsgs[i].content) + (historyMsgs[i].images?.length || 0) * IMAGE_TOKENS;
        if (t > room && keptHistory.length) break;
        room -= t;
        keptHistory.unshift(historyMsgs[i]);
    }
    let keptExamples = [];
    const exTokens = exampleMsgs.reduce((n, m) => n + estimateTokens(m.content), 0);
    if (exTokens <= room) { keptExamples = exampleMsgs; room -= exTokens; }

    // Apply depth injections counted from the end of the kept history.
    for (const inj of inject.sort((a, b) => b.depth - a.depth)) {
        const idx = Math.max(0, keptHistory.length - inj.depth);
        keptHistory.splice(idx, 0, { role: inj.role, content: inj.content });
    }

    const stats = {
        total: historyMsgs.length,
        kept: keptHistory.length - inject.length,
        context: Number(oai.openai_max_context) || 8192,
    };

    const messages = [
        ...before,
        ...keptExamples,
        startMsg,
        ...keptHistory,
        ...(nudge ? [{ role: 'system', content: nudge }] : []),
        ...after,
        ...tail,
    ].filter(m => (m.content && m.content.trim()) || m.images?.length);

    return { messages: oai.squash_system_messages ? squash(messages) : messages, stats, startContent: startMsg.content };
}

function squash(messages) {
    const out = [];
    for (const m of messages) {
        const last = out.at(-1);
        if (last && last.role === 'system' && m.role === 'system') last.content += '\n' + m.content;
        else out.push({ ...m });
    }
    return out;
}
