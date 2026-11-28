// SillyTavern's regex scripts (the built-in Regex extension), applied the same way here.
// Scripts live where SillyTavern keeps them, so both interfaces share one set:
//   global    settings.extension_settings.regex
//   preset    preset.extensions.regex_scripts      (only if allowed for that preset)
//   character char.data.extensions.regex_scripts   (only if allowed for that character)

export const PLACEMENT = {
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6,
};

export const PLACEMENT_LABELS = [
    [PLACEMENT.USER_INPUT, 'Your messages'],
    [PLACEMENT.AI_OUTPUT, 'Character replies'],
    [PLACEMENT.WORLD_INFO, 'Lorebook entries'],
    [PLACEMENT.REASONING, 'Thinking'],
    [PLACEMENT.SLASH_COMMAND, 'Slash commands'],
];

/** How macros like {{char}} are handled inside the find pattern. */
export const SUBSTITUTE = { NONE: 0, RAW: 1, ESCAPED: 2 };

const cache = new Map();

/** "/pattern/flags" or a plain pattern, like SillyTavern's regexFromString. Returns null if invalid. */
export function regexFromString(input) {
    const key = String(input ?? '');
    if (cache.has(key)) {
        const re = cache.get(key);
        if (re) re.lastIndex = 0;
        return re;
    }
    let re = null;
    try {
        const m = key.match(/(\/?)(.+)\1([a-z]*)/i);
        if (!m) throw new Error('empty');
        if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) re = new RegExp(key);
        else re = new RegExp(m[2], m[3]);
    } catch { re = null; }
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    cache.set(key, re);
    return re;
}

const escapeForRegex = (s) => String(s ?? '').replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (c) => ({
    '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v', '\f': '\\f', '\0': '\\0',
}[c] || '\\' + c));

export function newScript() {
    return {
        id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
        scriptName: '',
        findRegex: '',
        replaceString: '',
        trimStrings: [],
        placement: [PLACEMENT.AI_OUTPUT],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: SUBSTITUTE.NONE,
        minDepth: null,
        maxDepth: null,
    };
}

/**
 * Runs one script on a string.
 * @param {object} script
 * @param {string} text
 * @param {(s: string, opts?: {escape?: boolean}) => string} sub macro substitution ({{char}}, {{user}}…)
 */
export function runScript(script, text, sub = (s) => s) {
    if (!script || script.disabled || !script.findRegex || !text) return text;
    let pattern = script.findRegex;
    const mode = Number(script.substituteRegex || 0);
    if (mode === SUBSTITUTE.RAW) pattern = sub(pattern);
    else if (mode === SUBSTITUTE.ESCAPED) pattern = sub(pattern, { escape: escapeForRegex });
    const re = regexFromString(pattern);
    if (!re) return text;
    const trims = Array.isArray(script.trimStrings) ? script.trimStrings : [];
    return text.replace(re, function (match, ...rest) {
        const args = [match, ...rest];
        const groups = typeof args.at(-1) === 'object' && args.at(-1) !== null ? args.at(-1) : null;
        const replace = String(script.replaceString ?? '').replace(/{{match}}/gi, '$0');
        const filled = replace.replace(/\$(\d+)|\$<([^>]+)>/g, (_, num, name) => {
            let v = num !== undefined ? args[Number(num)] : groups?.[name];
            if (!v || typeof v !== 'string') return '';
            for (const t of trims) {
                const tt = sub(String(t));
                if (tt) v = v.split(tt).join('');
            }
            return v;
        });
        return sub(filled);
    });
}

/**
 * Applies every matching script, in SillyTavern's order and with its rules:
 * - display-only scripts (markdownOnly) run when rendering,
 * - prompt-only scripts (promptOnly) run when building the prompt,
 * - other scripts run on the stored text (when a message is sent or received).
 */
export function applyRegex(text, placement, scripts, { isMarkdown = false, isPrompt = false, isEdit = false, depth, sub } = {}) {
    if (typeof text !== 'string' || !text || !scripts?.length) return text ?? '';
    let out = text;
    for (const s of scripts) {
        const fits = (s.markdownOnly && isMarkdown) || (s.promptOnly && isPrompt)
            || (!s.markdownOnly && !s.promptOnly && !isMarkdown && !isPrompt);
        if (!fits) continue;
        if (isEdit && !s.runOnEdit) continue;
        if (typeof depth === 'number') {
            const min = s.minDepth === '' || s.minDepth === null || s.minDepth === undefined ? NaN : Number(s.minDepth);
            const max = s.maxDepth === '' || s.maxDepth === null || s.maxDepth === undefined ? NaN : Number(s.maxDepth);
            if (!Number.isNaN(min) && min >= -1 && depth < min) continue;
            if (!Number.isNaN(max) && max >= 0 && depth > max) continue;
        }
        if (!Array.isArray(s.placement) || !s.placement.map(Number).includes(placement)) continue;
        out = runScript(s, out, sub);
    }
    return out;
}

/** Turns an imported file (one script, a list, or {regex_scripts: […]}) into a clean list. */
export function scriptsFromJson(data) {
    const list = Array.isArray(data) ? data : Array.isArray(data?.regex_scripts) ? data.regex_scripts : [data];
    return list.filter(s => s && typeof s === 'object' && typeof s.findRegex === 'string').map(s => ({
        ...newScript(),
        ...s,
        id: s.id || newScript().id,
        placement: Array.isArray(s.placement) ? s.placement.map(Number) : [PLACEMENT.AI_OUTPUT],
        trimStrings: Array.isArray(s.trimStrings) ? s.trimStrings : [],
    }));
}
