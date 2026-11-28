// Memory summary: a running summary of older messages, stored the way SillyTavern's
// Summarize extension stores it (message.extra.memory), so the full UI picks it up too.

export const DEFAULT_PROMPT = 'Ignore previous instructions. Summarize the most important facts and events in the story so far. If a summary already exists in your memory, use that as a base and expand with new facts. Limit the summary to {{words}} words or less. Your response should include nothing but the summary.';
export const DEFAULT_TEMPLATE = '[Summary: {{summary}}]';
export const POSITION = { BEFORE_MAIN: 2, AFTER_MAIN: 0, IN_CHAT: 1, OFF: -1 };

/** SillyTavern's Summarize settings, with its defaults filled in where missing. */
export function memorySettings(settings) {
    settings.extension_settings ??= {};
    const m = (settings.extension_settings.memory ??= {});
    m.prompt ??= DEFAULT_PROMPT;
    m.template ??= DEFAULT_TEMPLATE;
    m.position ??= POSITION.AFTER_MAIN;
    m.role ??= 0;
    m.depth ??= 2;
    m.promptWords ??= 200;
    m.promptInterval ??= 10;
    return m;
}

/** The newest summary in the chat and the index of the message it is stored on. */
export function latestMemory(messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
        const v = messages[i]?.extra?.memory;
        if (typeof v === 'string' && v.trim()) return { text: v, index: i };
    }
    return { text: '', index: -1 };
}

export function formatMemory(text, template) {
    if (!text || !text.trim()) return '';
    const t = template || DEFAULT_TEMPLATE;
    return t.includes('{{summary}}') ? t.replace(/{{summary}}/gi, text.trim()) : `${t}\n${text.trim()}`;
}

/** Messages for one summarising request. */
export function summaryRequest({ previous, lines, prompt, words }) {
    const instruction = String(prompt || DEFAULT_PROMPT).replace(/{{words}}/gi, String(words || 200));
    const body = [
        previous ? `Summary so far:\n${previous.trim()}\n` : null,
        `Messages to add:\n${lines.join('\n\n')}`,
        '',
        'Write the updated summary now.',
    ].filter(x => x !== null).join('\n');
    return [
        { role: 'system', content: instruction },
        { role: 'user', content: body },
    ];
}

/** Splits messages into chunks that fit a token budget. */
export function chunkLines(lines, budgetTokens, estimate) {
    const chunks = [];
    let cur = [];
    let used = 0;
    for (const l of lines) {
        const t = estimate(l);
        if (cur.length && used + t > budgetTokens) { chunks.push(cur); cur = []; used = 0; }
        cur.push(l.length > budgetTokens * 3 ? l.slice(0, budgetTokens * 3) + '…' : l);
        used += t;
    }
    if (cur.length) chunks.push(cur);
    return chunks;
}

/** Strips thinking tags some models leave in plain replies. */
export function cleanSummary(text) {
    return String(text || '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/^\s*(summary|updated summary)\s*:\s*/i, '').trim();
}
