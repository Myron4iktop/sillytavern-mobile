// Scenario Crafter for the mobile view.
// Ported from the SillyTavern extension "Scenario Crafter" by mokimoko (nrahis),
// https://github.com/mokimoko/SillyTavern-ScenarioCrafter — MIT licence (scenario-crafter/LICENSE.txt).
// The prompts, tropes, moods, tones and plot twists are the extension's own; the interface is rebuilt for phones.
// The scenario note is stored under the same chat-metadata key as the extension, so both understand it.

const DATA = './scenario-crafter/';
export const NOTE_KEY = 'scenariocrafter_note';

const DEFAULT_STYLE = `Write in third person past tense from {{char}}'s POV only. 2-4 paragraphs, 5-7 sentences each.
- Casual Prose: Plain modern English. BAN purple prose, flowery language, and cliched phrases. Use punchy, evocative language with striking imagery and visceral sensory detail.
- Show Don't Tell: Never state {{char}}'s emotions directly. Convey feeling through mannerisms, body language, tone, and dialogue.
- Critical — Do Not Write for {{user}}: NEVER narrate, describe, or imply {{user}}'s actions, dialogue, thoughts, feelings, decisions, or physical reactions. {{user}} is controlled entirely by the player. The scenario must end at a point where {{user}} can act or respond. Any content written from {{user}}'s perspective or depicting what {{user}} does is a violation of this rule.`;

const PREFIXES = ['Here is a scenario:', 'Here\'s a scenario:', 'Scenario:', 'Sure, here\'s a scenario:', 'Here you go:', 'Here\'s a roleplay scenario:'];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Removes chatty preambles and wrapping quotes, like the extension does. */
export function cleanResponse(text) {
    let t = String(text || '').trim();
    for (const p of PREFIXES) if (t.toLowerCase().startsWith(p.toLowerCase())) t = t.slice(p.length).trim();
    if (t.length > 1 && t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1);
    return t;
}

/** {{char}}/{{user}} → names, without cascading. */
const names = (text, charName, userName) => String(text || '').replace(/\{\{(char|user)\}\}/gi, (m, k) => (k.toLowerCase() === 'char' ? charName : userName));

/**
 * The extension's two-part prompt: everything known as context (system), and the instruction (user).
 * @param {object} p { char, userName, persona, history[], lore, style, tone, kind, instruction, rewrite, twist }
 */
export function buildScenarioPrompt(p) {
    const { char, userName } = p;
    const charName = char.name;
    const n = (t) => names(t, charName, userName);
    let charSection = `Character Information:\nName: ${charName}\n`;
    const d = char.data || {};
    const desc = d.description || char.description, pers = d.personality || char.personality, scen = d.scenario || char.scenario, ex = d.mes_example || char.mes_example;
    if (desc) charSection += `Description: ${n(desc)}\n`;
    if (pers) charSection += `Personality: ${n(pers)}\n`;
    if (scen) charSection += `Current Scenario: ${n(scen)}\n`;
    if (ex) charSection += `Example Dialogue:\n${n(ex)}\n`;
    if (p.persona) charSection += `\nUser Persona (${userName}):\n${n(p.persona)}\n`;
    const system = [charSection];
    if (p.lore) system.push(`World Information:\n${n(p.lore)}`);
    if (p.history?.length) system.push(`Recent Chat History:\n${p.history.map(m => `${m.is_user ? userName : charName}: ${m.mes}`).join('\n\n')}`);
    let style = `Style Guidelines:\n${n(p.style || DEFAULT_STYLE)}`;
    if (p.tone) style += `\nTone: ${p.tone}`;
    system.push(style);

    let user = `Output the scenario text only. No preamble, no meta-commentary, no explanations, no thought process.\nDo not write for ${userName}. ${userName}'s actions, dialogue, thoughts, and reactions are off-limits — the scenario must leave room for ${userName} to act.\n\n`;
    const instr = n(p.instruction || '');
    if (p.twist) {
        user += `Continue the current roleplay scene for ${charName}. The scenario should be based on this premise: Continue the scene, naturally incorporating this plot twist: ${p.twist}. Do not explain the twist.`;
    } else if (p.rewrite) {
        user += `Rewrite the following message as ${charName}. Preserve the core events but write from ${charName}'s perspective. `;
        user += `Original:\n${p.rewrite.name}: ${n(p.rewrite.mes)}\n\n`;
        if (instr) user += p.kind === 'custom' ? `Incorporate this scenario direction: ${instr}` : `Apply this scenario approach: ${instr}`;
    } else {
        user += `Write a new roleplay scenario/greeting for ${charName}. `;
        if (instr) user += p.kind === 'custom' ? `The scenario should be based on this premise: ${instr}` : instr;
    }
    return [{ role: 'system', content: system.join('\n\n') }, { role: 'user', content: user }];
}

export function initScenario(ctx) {
    const { S, api, el, icon, ICONS, openSheet, closeSheet, toast, persistSettings, ui } = ctx;
    let data = null;
    const load = async () => {
        if (data) return data;
        const [t, w] = await Promise.all([fetch(DATA + 'templates.json').then(r => r.json()), fetch(DATA + 'twists.json').then(r => r.json())]);
        data = { trope: t.trope, mood: t.mood, tones: t.tones, twists: w };
        return data;
    };
    const cfg = () => {
        const u = ui();
        u.scenario ??= {};
        const c = u.scenario;
        c.tone ??= 'balanced'; c.apply ??= 'new'; c.history ??= false; c.historyRange ??= 5;
        c.lore ??= false; c.note ??= true; c.depth ??= 10; c.kind ??= 'trope';
        return c;
    };

    /** The "[Scenario: …]" note for the prompt, if this chat has one. */
    function noteInject() {
        const note = S.header?.chat_metadata?.[NOTE_KEY];
        if (!note?.text) return [];
        return [{ depth: Number(note.depth ?? 10), role: 'system', content: `[Scenario: ${note.text}]` }];
    }

    async function ask(messages, maxTokens) {
        const c = ctx.conn();
        if (c.local) await ctx.ensureLocal();
        const r = await api.generate({ ...ctx.generationBody(messages), stream: false, max_tokens: maxTokens });
        return r.text || '';
    }

    async function open() {
        if (!ctx.isConnected()) { ctx.openSettings('connection'); toast('Set up a connection first'); return; }
        const box = el('div', {}, el('h2', {}, 'Scenario Crafter'), el('p', { class: 'hint' }, 'Loading…'));
        openSheet(box, { tall: true });
        try { await load(); } catch (e) { box.lastChild.textContent = 'Could not load the scenario lists: ' + e.message; return; }
        const c = cfg();
        const group = ctx.isGroup();
        let who = group ? (ctx.lastSpeaker?.() || S.members[0]) : S.char;
        const pick = { trope: { cat: data.trope.categories[0], item: null, userLeads: false }, mood: { cat: Object.keys(data.mood)[0], item: null }, twist: { cat: Object.keys(data.twists)[0] }, custom: { text: c.customText || '' } };
        let result = null;

        const chips = (items, current, onPick, cls = '') => el('div', { class: 'sc-chips ' + cls }, ...items.map(([key, label]) =>
            el('button', { class: 'sc-chip' + (key === current ? ' on' : ''), onclick: () => onPick(key) }, label)));
        const seg = (opts, cur, onPick) => el('div', { class: 'seg' }, ...opts.map(([k, l]) => el('button', { class: k === cur ? 'on' : '', onclick: () => onPick(k) }, l)));
        const picker = el('div');
        const out = el('div');
        const status = el('p', { class: 'status-line' });

        const instruction = () => {
            if (c.kind === 'custom') return pick.custom.text.trim();
            if (c.kind === 'trope') {
                const e = data.trope[pick.trope.cat]?.[pick.trope.item];
                return e ? ((pick.trope.userLeads && e.prompt_swapped) || e.prompt || '') : '';
            }
            if (c.kind === 'mood') return data.mood[pick.mood.cat]?.[pick.mood.item] || '';
            return '';
        };

        function drawPicker() {
            const parts = [seg([['trope', 'Trope'], ['mood', 'Mood'], ['twist', 'Plot twist'], ['custom', 'Your idea']], c.kind, (k) => { c.kind = k; persistSettings(); drawPicker(); drawApply(); })];
            if (c.kind === 'trope') {
                const t = pick.trope;
                const list = Object.entries(data.trope[t.cat] || {});
                const cur = data.trope[t.cat]?.[t.item];
                parts.push(chips(data.trope.categories.map(k => [k, cap(k)]), t.cat, (k) => { t.cat = k; t.item = null; drawPicker(); }, 'sc-cats'),
                    chips(list.map(([k]) => [k, k]), t.item, (k) => { t.item = k; drawPicker(); }));
                if (cur) parts.push(el('p', { class: 'hint sc-desc' }, cur.description || cur.prompt));
                if (cur?.prompt_swapped) parts.push(el('div', { class: 'field' }, el('span', {}, 'Who leads?'),
                    seg([['char', who.name], ['user', 'You']], t.userLeads ? 'user' : 'char', (k) => { t.userLeads = k === 'user'; drawPicker(); })));
            } else if (c.kind === 'mood') {
                const m = pick.mood;
                parts.push(chips(Object.keys(data.mood).map(k => [k, k]), m.cat, (k) => { m.cat = k; m.item = null; drawPicker(); }, 'sc-cats'),
                    chips(Object.keys(data.mood[m.cat] || {}).map(k => [k, k]), m.item, (k) => { m.item = k; drawPicker(); }));
                if (m.item) parts.push(el('p', { class: 'hint sc-desc' }, names(data.mood[m.cat][m.item], who.name, ctx.persona().name)));
            } else if (c.kind === 'twist') {
                parts.push(chips(Object.keys(data.twists).map(k => [k, cap(k)]), pick.twist.cat, (k) => { pick.twist.cat = k; drawPicker(); }),
                    el('p', { class: 'hint sc-desc' }, 'A random twist from this list is woven into the next reply of the current scene.'));
            } else {
                const ta = el('textarea', { rows: 4, placeholder: 'e.g. {{char}} and {{user}} are snowed in at a mountain inn, and only one room is left.' });
                ta.value = pick.custom.text;
                ta.addEventListener('input', () => { pick.custom.text = ta.value; c.customText = ta.value; });
                ta.addEventListener('change', () => persistSettings());
                parts.push(el('label', { class: 'field', style: 'margin-top:10px' }, el('span', {}, 'Your scenario idea'), ta));
            }
            if (c.kind === 'trope' || c.kind === 'mood') {
                parts.push(el('button', {
                    class: 'btn small', style: 'margin-top:6px', onclick: () => {
                        if (c.kind === 'trope') {
                            const cats = data.trope.categories; const cat = cats[Math.floor(Math.random() * cats.length)];
                            const keys = Object.keys(data.trope[cat]); Object.assign(pick.trope, { cat, item: keys[Math.floor(Math.random() * keys.length)] });
                        } else {
                            const cats = Object.keys(data.mood); const cat = cats[Math.floor(Math.random() * cats.length)];
                            const keys = Object.keys(data.mood[cat]); Object.assign(pick.mood, { cat, item: keys[Math.floor(Math.random() * keys.length)] });
                        }
                        drawPicker();
                    },
                }, 'Surprise me'));
            }
            picker.replaceChildren(...parts);
        }

        const applyBox = el('div');
        function drawApply() {
            const hasReply = ctx.lastCharIndex() >= 0 && S.messages.length > 0;
            if (c.kind === 'twist') { applyBox.replaceChildren(el('p', { class: 'hint' }, 'Plot twists are added to this chat as the next reply.')); return; }
            if (c.apply === 'rewrite' && !hasReply) c.apply = 'new';
            applyBox.replaceChildren(el('div', { class: 'field' }, el('span', {}, 'Use it as'),
                seg([['new', 'New chat'], ['append', 'Next reply'], ...(hasReply ? [['rewrite', 'Rewrite last']] : [])], c.apply, (k) => { c.apply = k; persistSettings(); drawApply(); })));
        }

        const toneSel = el('select', {}, ...Object.keys(data.tones).map(k => el('option', { value: k, selected: k === c.tone || undefined }, cap(k))));
        toneSel.addEventListener('change', () => { c.tone = toneSel.value; persistSettings(); });
        const tog = (label, key, after) => {
            const cb = el('input', { type: 'checkbox' }); cb.checked = !!c[key];
            cb.addEventListener('change', () => { c[key] = cb.checked; persistSettings(); after?.(); });
            return el('label', { class: 'toggle' }, el('span', {}, label), cb);
        };
        const num = (key, min, max) => {
            const i = el('input', { type: 'number', min, max, value: c[key], inputmode: 'numeric', style: 'width:90px' });
            i.addEventListener('change', () => { c[key] = Math.min(max, Math.max(min, Number(i.value) || min)); i.value = c[key]; persistSettings(); });
            return i;
        };
        const styleTa = el('textarea', { rows: 7 });
        styleTa.value = c.style || DEFAULT_STYLE;
        styleTa.addEventListener('change', () => { c.style = styleTa.value.trim() === DEFAULT_STYLE ? undefined : styleTa.value; persistSettings(); });

        const whoSel = group ? el('select', {}, ...S.members.map(m => el('option', { value: m.avatar, selected: m.avatar === who.avatar || undefined }, m.name))) : null;
        whoSel?.addEventListener('change', () => { who = S.members.find(m => m.avatar === whoSel.value) || who; drawPicker(); });

        async function lorebookText(history) {
            if (!c.lore) return '';
            const books = await ctx.loadWorldBooks().catch(() => []);
            const wi = ctx.activateWorldInfo(books, history.length ? history : [{ mes: [who.description, who.scenario].join('\n') }]);
            return [...wi.before, ...wi.after, ...wi.depth.map(e => e.content)].filter(Boolean).join('\n\n');
        }

        async function generate() {
            const persona = ctx.persona();
            const instr = instruction();
            if (c.kind !== 'twist' && !instr) { status.className = 'status-line err'; status.textContent = c.kind === 'custom' ? 'Write your idea first.' : 'Pick one of the options first.'; return; }
            const chatHist = S.messages.filter(m => !m.is_system);
            const rewriteIdx = c.kind !== 'twist' && c.apply === 'rewrite' ? ctx.lastCharIndex() : -1;
            const useHistory = c.kind === 'twist' ? chatHist.slice(-Math.max(c.historyRange, 5)) : (c.history && rewriteIdx < 0 ? chatHist.slice(-c.historyRange) : []);
            let twist = null;
            if (c.kind === 'twist') {
                if (!chatHist.length) { status.className = 'status-line err'; status.textContent = 'A plot twist needs a chat in progress.'; return; }
                const list = data.twists[pick.twist.cat] || [];
                twist = list[Math.floor(Math.random() * list.length)];
            }
            const messages = buildScenarioPrompt({
                char: who, userName: persona.name, persona: persona.description,
                history: useHistory.map(m => ({ ...m, mes: m.mes })), lore: await lorebookText(chatHist.slice(-5)),
                style: c.style, tone: data.tones[c.tone] || '', kind: c.kind, instruction: instr, twist,
                rewrite: rewriteIdx >= 0 ? S.messages[rewriteIdx] : null,
            });
            status.className = 'status-line'; status.textContent = 'Writing the scenario…';
            genBtn.disabled = true;
            try {
                const maxTokens = Math.max(Number(ctx.oai().openai_max_tokens) || 300, 700);
                const text = cleanResponse(await ask(messages, maxTokens));
                if (!text) throw new Error('The model sent back an empty reply. Try again.');
                result = { text, twist, kind: c.kind, apply: c.kind === 'twist' ? 'append' : c.apply, who };
                status.textContent = twist ? `Twist: ${twist}` : '';
                drawResult();
            } catch (e) {
                status.className = 'status-line err'; status.textContent = e.message;
            } finally { genBtn.disabled = false; }
        }

        const genBtn = el('button', { class: 'btn primary block', onclick: generate }, 'Write scenario');
        function drawResult() {
            if (!result) { out.replaceChildren(); return; }
            const ta = el('textarea', { rows: 10, class: 'tall' });
            ta.value = result.text;
            ta.addEventListener('input', () => { result.text = ta.value; });
            const label = { new: 'Start new chat with it', append: 'Add to this chat', rewrite: 'Use as new version of last reply' }[result.apply];
            out.replaceChildren(el('label', { class: 'field', style: 'margin-top:14px' }, el('span', {}, 'Result (you can edit it before using it)'), ta),
                el('div', { class: 'btn-row' },
                    el('button', { class: 'btn', onclick: generate }, 'Try again'),
                    el('button', { class: 'btn primary', onclick: () => apply(result) }, label)));
            ta.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }

        async function apply(r) {
            const text = r.text.trim();
            if (!text) return;
            status.className = 'status-line'; status.textContent = 'Applying…';
            try {
                const msg = {
                    name: r.who.name, is_user: false, is_system: false, send_date: ctx.nowIso(), mes: text,
                    extra: { api: 'manual', model: 'Scenario Crafter' }, swipe_id: 0, swipes: [text],
                    swipe_info: [{ send_date: ctx.nowIso(), extra: {} }],
                };
                if (group) Object.assign(msg, { original_avatar: r.who.avatar, force_avatar: api.avatarThumb(r.who.avatar) });
                if (r.apply === 'new') {
                    await ctx.startNewChat(false);
                    S.messages = [msg];
                } else if (r.apply === 'rewrite') {
                    const li = ctx.lastCharIndex();
                    const m = S.messages[li];
                    m.swipes ??= [m.mes];
                    m.swipe_info ??= m.swipes.map(() => ({ send_date: m.send_date, extra: {} }));
                    m.swipes.push(text); m.swipe_info.push({ send_date: ctx.nowIso(), extra: { model: 'Scenario Crafter' } });
                    m.swipe_id = m.swipes.length - 1; m.mes = text;
                } else {
                    S.messages.push(msg);
                }
                const meta = (S.header.chat_metadata ??= {});
                if (c.note && r.kind !== 'twist') {
                    status.textContent = 'Writing a short scenario note…';
                    const summary = cleanResponse(await ask([
                        { role: 'system', content: 'Summarize roleplay scenarios in 1-2 factual sentences. Capture the key situation and setting. Be objective and concise.' },
                        { role: 'user', content: `Summarize this scenario for ${r.who.name} in 1-2 sentences:\n\n${text}` },
                    ], 200).catch(() => ''));
                    if (summary) meta[NOTE_KEY] = { text: summary, depth: c.depth };
                } else if (r.kind !== 'twist' && r.apply === 'new') {
                    delete meta[NOTE_KEY];
                }
                await ctx.saveChatNow();
                closeSheet(true, true);
                ctx.renderChatHeader(); ctx.renderMessages();
                toast(r.apply === 'new' ? 'New chat started with the scenario' : 'Scenario added');
            } catch (e) {
                status.className = 'status-line err'; status.textContent = e.message;
            }
        }

        drawPicker(); drawApply();
        const note = S.header?.chat_metadata?.[NOTE_KEY];
        const parts = [
            el('h2', {}, 'Scenario Crafter'),
            el('p', { class: 'hint' }, 'Writes a fresh opening, a new version of the last reply, or a plot twist. Ported from the Scenario Crafter extension by mokimoko.'),
            whoSel ? el('label', { class: 'field' }, el('span', {}, 'Character'), whoSel) : null,
            picker,
            el('label', { class: 'field', style: 'margin-top:12px' }, el('span', {}, 'Tone'), toneSel),
            applyBox,
            el('details', {}, el('summary', {}, 'Context and style'),
                el('div', { class: 'toggle' }, el('span', {}, 'Recent messages to include (for new openings)'), num('historyRange', 1, 50)),
                tog('Use recent messages', 'history'),
                tog('Use lorebook entries that match the chat', 'lore'),
                tog('Keep a short scenario note in the prompt', 'note'),
                el('div', { class: 'toggle' }, el('span', {}, 'Note depth (messages from the end)'), num('depth', 0, 100)),
                el('label', { class: 'field' }, el('span', {}, 'Writing style'), styleTa),
                el('button', { class: 'btn small', onclick: () => { styleTa.value = DEFAULT_STYLE; c.style = undefined; persistSettings(); } }, 'Reset writing style')),
            note?.text ? el('div', { class: 'prompt-card', style: 'margin-top:10px' },
                el('div', { class: 'pc-head' }, el('b', {}, 'Current scenario note'),
                    el('button', { class: 'btn small', onclick: (e) => { delete S.header.chat_metadata[NOTE_KEY]; ctx.saveChatNow(); e.currentTarget.closest('.prompt-card').remove(); toast('Scenario note removed'); } }, 'Remove')),
                el('div', { class: 'hint' }, note.text)) : null,
            el('div', { style: 'margin-top:14px' }, genBtn), status, out];
        box.replaceChildren(...parts.filter(Boolean));
    }

    return { open, noteInject };
}
