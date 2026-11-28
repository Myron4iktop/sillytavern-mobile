// "Create" next to Import: make and edit characters, groups, lorebooks, presets (with their
// prompts) and regex scripts. Everything is saved in SillyTavern's own formats and folders,
// so the full interface shows the same things.

import { PLACEMENT_LABELS, SUBSTITUTE, newScript, applyRegex, regexFromString, scriptsFromJson } from './regex.js';
import { STRATEGY_LABELS, GEN_MODE } from './groups.js';
import * as VIS from './visuals.js';

const tokens = (t) => Math.ceil((t || '').length / 3.35);
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim();
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(16) + Math.random().toString(16).slice(2));

// SillyTavern's built-in prompt identifiers (can't be deleted, only turned off).
const BUILT_IN_PROMPTS = new Set(['main', 'nsfw', 'jailbreak', 'enhanceDefinitions', 'worldInfoBefore', 'worldInfoAfter',
    'charDescription', 'charPersonality', 'scenario', 'personaDescription', 'dialogueExamples', 'chatHistory']);

const WI_POSITIONS = [
    [0, 'Before the character'], [1, 'After the character'], [5, 'Before example dialogue'], [6, 'After example dialogue'],
    [2, 'Top of author’s note'], [3, 'Bottom of author’s note'], [4, 'In the chat, at a depth'],
];
const WI_LOGIC = [[0, 'and any of these'], [3, 'and all of these'], [2, 'but none of these'], [1, 'but not all of these']];

/** A new lorebook entry with SillyTavern's defaults. */
function newEntry(uid) {
    return {
        uid, key: [], keysecondary: [], comment: '', content: '', constant: false, vectorized: false, selective: true,
        selectiveLogic: 0, addMemo: true, order: 100, position: 0, disable: false, ignoreBudget: false,
        excludeRecursion: false, preventRecursion: false, matchPersonaDescription: false, matchCharacterDescription: false,
        matchCharacterPersonality: false, matchCharacterDepthPrompt: false, matchScenario: false, matchCreatorNotes: false,
        delayUntilRecursion: 0, probability: 100, useProbability: true, depth: 4, outletName: '', group: '',
        groupOverride: false, groupWeight: 100, scanDepth: null, caseSensitive: null, matchWholeWords: null,
        useGroupScoring: null, automationId: '', role: 0, sticky: null, cooldown: null, delay: null,
        triggers: [], displayIndex: uid, characterFilter: { isExclude: false, names: [], tags: [] },
    };
}

/** A V2 card's character_book as a SillyTavern lorebook (like SillyTavern's convertCharacterBook). */
export function bookFromCard(book) {
    const entries = {};
    (book?.entries || []).forEach((e, index) => {
        const id = e.id ?? index;
        const x = e.extensions || {};
        entries[id] = {
            ...newEntry(id),
            key: e.keys || [], keysecondary: e.secondary_keys || [], comment: e.comment || '', content: e.content || '',
            constant: !!e.constant, selective: !!e.selective, order: e.insertion_order ?? 100,
            position: x.position ?? (e.position === 'before_char' ? 0 : 1),
            disable: e.enabled === false, addMemo: !!e.comment, displayIndex: x.display_index ?? index,
            probability: x.probability ?? 100, useProbability: x.useProbability ?? true, depth: x.depth ?? 4,
            selectiveLogic: x.selectiveLogic ?? 0, group: x.group ?? '', role: x.role ?? 0,
            excludeRecursion: x.exclude_recursion ?? false, preventRecursion: x.prevent_recursion ?? false,
            scanDepth: x.scan_depth ?? null, caseSensitive: x.case_sensitive ?? null, matchWholeWords: x.match_whole_words ?? null,
            sticky: x.sticky ?? null, cooldown: x.cooldown ?? null, delay: x.delay ?? null, extensions: x,
        };
    });
    return { entries, originalData: book };
}

export function initCreator(ctx) {
    const { S, api, el, icon, ICONS, openSheet, closeSheet, toast, persistSettings, confirmTwice, saveBlob, saveTextFile, oai, ui } = ctx;

    // ---- small helpers --------------------------------------------------------------
    /** parent.append, skipping null/false (DOM append would insert the text "null"). */
    const add = (parent, ...kids) => parent.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
    const pickFile = (accept, multiple = false) => new Promise((resolve) => {
        const inp = el('input', { type: 'file', accept, hidden: true, multiple: multiple || undefined });
        document.body.append(inp);
        inp.addEventListener('change', () => { const f = [...inp.files]; inp.remove(); resolve(multiple ? f : f[0] || null); });
        inp.click();
    });
    const readJson = async (file) => JSON.parse(await file.text());
    const field = (label, input, hint) => el('label', { class: 'field' }, el('span', {}, label), hint ? el('div', { class: 'hint', style: 'margin:-2px 0 6px' }, hint) : null, input);
    const textArea = (value, rows = 4, attrs = {}) => { const t = el('textarea', { rows, ...attrs }); t.value = value ?? ''; return t; };
    const input = (value, attrs = {}) => el('input', { value: value ?? '', ...attrs });
    const select = (options, value) => el('select', {}, ...options.map(([v, l]) => el('option', { value: v, selected: String(v) === String(value) || undefined }, l)));
    const check = (label, checked, onChange) => {
        const cb = el('input', { type: 'checkbox' });
        cb.checked = !!checked;
        cb.addEventListener('change', () => onChange(cb.checked));
        return el('label', { class: 'toggle' }, el('span', {}, label), cb);
    };
    const statusLine = () => el('p', { class: 'status-line' });
    const setStatus = (st, text, kind = '') => { st.className = 'status-line' + (kind ? ' ' + kind : ''); st.textContent = text; };
    /** Keeps a sheet open once when there are unsaved changes. */
    const guard = (isDirty, status) => {
        let warned = false;
        const can = () => {
            if (!isDirty() || warned) return true;
            warned = true;
            setStatus(status, 'Unsaved changes. Close again to discard.', 'err');
            setTimeout(() => { warned = false; }, 3500);
            return false;
        };
        ctx.setSheetGuard(can);
        return can;
    };
    const ext = () => (S.settings.extension_settings ??= {});
    const charByAvatar = (a) => S.chars.find(c => c.avatar === a);
    const freshChar = async (avatar) => {
        const fresh = await api.getCharacter(avatar);
        if (S.char?.avatar === avatar) Object.assign(S.char, fresh);
        const i = S.members.findIndex(c => c.avatar === avatar);
        if (i >= 0) S.members[i] = fresh;
        const listed = charByAvatar(avatar);
        if (listed) Object.assign(listed, { name: fresh.name, description: fresh.description, tags: fresh.tags, data: fresh.data, creator_notes: fresh.data?.creator_notes });
        return fresh;
    };

    // ---- hub ------------------------------------------------------------------------
    function hub() {
        const tile = (ic, title, text, fn) => el('button', { class: 'hub-tile', onclick: fn }, icon(ICONS[ic]), el('b', {}, title), el('span', {}, text));
        const preset = oai().preset_settings_openai;
        const st = statusLine();
        openSheet(el('div', {},
            el('h2', {}, 'Create & edit'),
            el('div', { class: 'hub-grid' },
                tile('edit', 'New character', 'Write a character card from scratch.', () => characterEditor(null)),
                tile('users', 'New group', 'Several characters in one chat.', () => groupEditor(null)),
                tile('book', 'Lorebooks', 'World facts that come up when keywords appear.', () => lorebooks()),
                tile('sliders', 'Presets & prompts', 'Samplers and the prompts sent with every message.', () => presets()),
                tile('regex', 'Regex scripts', 'Find-and-replace rules for replies and prompts.', () => regexManager(S.char && !S.group ? S.char : null)),
                tile('user', 'Personas', 'Who you are in the story.', () => ctx.openSettings('persona'))),
            el('button', { class: 'hub-tile hub-wide', onclick: () => pickCharacterToEdit() }, icon(ICONS.edit), el('b', {}, 'Edit a character'), el('span', {}, 'All fields of a card you already have, Advanced included. Tip: long-press a character in the list.')),
            draftList(),
            preset ? el('div', { class: 'prompt-card', style: 'margin-top:10px' },
                el('div', { class: 'pc-head' }, el('span', {}, 'Preset: ', el('b', {}, preset)),
                    el('button', {
                        class: 'btn small primary', onclick: async () => {
                            try { await api.savePreset(preset, ctx.presetFromSettings()); await ctx.reloadPresets(); setStatus(st, `Saved to “${preset}”.`, 'ok'); } catch (e) { setStatus(st, e.message, 'err'); }
                        },
                    }, 'Save preset')),
                el('div', { class: 'hint', style: 'margin-top:6px' }, 'Keeps your current samplers and prompts in the preset file.'), st) : null), { tall: true });
    }

    // ---- characters ---------------------------------------------------------------
    // Unfinished new characters, kept in the app's settings until created or deleted.
    const drafts = () => (ui().charDrafts ??= []);
    const shrinkPic = (file) => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const k = Math.min(1, 768 / Math.max(img.width, img.height));
            const cv = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
            cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
            resolve(cv.toDataURL('image/jpeg', 0.88));
        };
        img.onerror = () => resolve(null);
        img.src = URL.createObjectURL(file);
    });

    async function characterEditor(c, draft = null) {
        const creating = !c;
        if (draft) c = structuredClone(draft.card);
        else if (creating) c = { name: '', description: '', personality: '', scenario: '', first_mes: '', mes_example: '', data: { extensions: {} }, tags: [] };
        let draftId = draft?.id || null;
        const d = c.data || {};
        const fields = {};
        let dirty = false;
        const status = statusLine();
        const markDirty = () => { dirty = true; setStatus(status, 'Unsaved changes'); };
        const text = (key, label, value, { rows = 4, tall = false, hint = '', counted = false, placeholder } = {}) => {
            const ta = textArea(value, rows, { class: tall ? 'tall' : '', placeholder });
            const tok = counted ? el('span', { class: 'tok' }, `~${tokens(ta.value)} tokens`) : null;
            ta.addEventListener('input', () => { markDirty(); if (tok) tok.textContent = `~${tokens(ta.value)} tokens`; });
            fields[key] = ta;
            return el('label', { class: 'field' }, el('span', {}, label, tok), hint ? el('div', { class: 'hint', style: 'margin:-2px 0 6px' }, hint) : null, ta);
        };
        const line = (key, label, value, attrs = {}) => {
            const inp = input(value, attrs);
            inp.addEventListener('input', markDirty);
            fields[key] = inp;
            return el('label', { class: 'field' }, el('span', {}, label), inp);
        };

        const greetBox = el('div');
        const greetings = [...(d.alternate_greetings || [])];
        const drawGreetings = () => {
            greetBox.textContent = '';
            greetings.forEach((g, i) => {
                const ta = textArea(g, 4);
                ta.addEventListener('input', () => { greetings[i] = ta.value; markDirty(); });
                greetBox.append(el('div', { class: 'field greet' }, el('span', {}, `Greeting ${i + 2}`),
                    el('button', { class: 'icon-btn', 'aria-label': `Remove greeting ${i + 2}`, onclick: (e) => { e.preventDefault(); greetings.splice(i, 1); markDirty(); drawGreetings(); } }, icon(ICONS.trash)), ta));
            });
            greetBox.append(el('button', { class: 'btn small', style: 'margin-bottom:14px', onclick: () => { greetings.push(''); markDirty(); drawGreetings(); } }, 'Add a greeting'));
        };
        drawGreetings();

        const dp = d.extensions?.depth_prompt || {};
        const roleSel = select([['system', 'System'], ['user', 'User'], ['assistant', 'Assistant']], dp.role || 'system');
        roleSel.addEventListener('change', markDirty);

        // Lorebook link (SillyTavern's "character lorebook").
        const worlds = await api.listWorlds().catch(() => []);
        const worldSel = select([['', 'None'], ...worlds.map(w => [w.file_id, w.name || w.file_id])], d.extensions?.world || '');
        worldSel.addEventListener('change', markDirty);
        const talk = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: c.talkativeness ?? d.extensions?.talkativeness ?? 0.5 });
        const talkOut = el('output', {}, Number(talk.value).toFixed(2));
        talk.addEventListener('input', () => { talkOut.textContent = Number(talk.value).toFixed(2); markDirty(); });

        const pic = el('input', { type: 'file', accept: 'image/*', hidden: true });
        const picImg = el('img', { src: creating ? '/img/ai4.png' : api.avatarThumb(c.avatar) + '&t=' + (S.picStamp || 0), alt: '' });
        let newPic = null;
        let picData = draft?.pic || null;
        if (picData) { picImg.src = picData; fetch(picData).then(r => r.blob()).then(b => { newPic = new File([b], 'avatar.jpg', { type: 'image/jpeg' }); }); }
        pic.addEventListener('change', () => {
            newPic = pic.files[0] || null;
            picData = null;
            if (newPic) { picImg.src = URL.createObjectURL(newPic); markDirty(); }
        });

        /** Everything typed so far, shaped like a character card. */
        const collect = () => {
            const v = (k) => fields[k]?.value ?? '';
            const tags = v('tags').split(',').map(t => t.trim()).filter(Boolean);
            return {
                name: v('name'), description: v('description'), personality: v('personality'), scenario: v('scenario'),
                first_mes: v('first_mes'), mes_example: v('mes_example'), tags, talkativeness: Number(talk.value),
                data: {
                    system_prompt: v('system_prompt'), post_history_instructions: v('post_history_instructions'),
                    creator_notes: v('creator_notes'), tags, creator: v('creator'), character_version: v('character_version'),
                    alternate_greetings: [...greetings],
                    extensions: { depth_prompt: { prompt: v('depth_prompt'), depth: Number(v('depth_depth')) || 0, role: roleSel.value }, world: worldSel.value, talkativeness: Number(talk.value) },
                },
            };
        };
        const saveDraft = async (quiet = false) => {
            if (newPic && !picData) picData = await shrinkPic(newPic);
            const card = collect();
            const list = drafts();
            const entry = { id: draftId || 'd' + Date.now().toString(36), updated: Date.now(), card, pic: picData };
            draftId = entry.id;
            const i = list.findIndex(x => x.id === entry.id);
            if (i >= 0) list[i] = entry; else list.unshift(entry);
            dirty = false;
            await persistSettings();
            setStatus(status, 'Saved to drafts. Find it under Create.', 'ok');
            if (quiet) toast(`Saved “${card.name.trim() || 'Untitled'}” to drafts`);
        };
        const dropDraft = () => {
            if (!draftId) return;
            ui().charDrafts = drafts().filter(x => x.id !== draftId);
            persistSettings();
        };

        const save = async () => {
            const v = (k) => fields[k].value;
            const name = v('name').trim();
            if (!name) { setStatus(status, 'The character needs a name.', 'err'); return; }
            const tags = v('tags').split(',').map(t => t.trim()).filter(Boolean);
            const depthPrompt = { prompt: v('depth_prompt'), depth: Math.max(0, Number(v('depth_depth')) || 0), role: roleSel.value };
            setStatus(status, 'Saving…');
            try {
                if (creating) {
                    const avatar = await api.createCharacter({
                        ch_name: name, description: v('description'), personality: v('personality'), scenario: v('scenario'),
                        first_mes: v('first_mes'), mes_example: v('mes_example'), creator_notes: v('creator_notes'),
                        system_prompt: v('system_prompt'), post_history_instructions: v('post_history_instructions'),
                        tags: tags.join(', '), creator: v('creator'), character_version: v('character_version'),
                        alternate_greetings: greetings.filter(g => g.trim()), talkativeness: talk.value, fav: 'false',
                        world: worldSel.value, depth_prompt_prompt: depthPrompt.prompt, depth_prompt_depth: depthPrompt.depth,
                        depth_prompt_role: depthPrompt.role,
                    }, newPic);
                    dirty = false;
                    dropDraft();
                    await ctx.refreshChars();
                    closeSheet(true, true);
                    toast(`${name} created`);
                    ctx.openChat('#/chat/' + encodeURIComponent(avatar));
                    return;
                }
                const update = {
                    name, description: v('description'), personality: v('personality'), scenario: v('scenario'),
                    first_mes: v('first_mes'), mes_example: v('mes_example'), creatorcomment: v('creator_notes'), tags,
                    talkativeness: Number(talk.value),
                    data: {
                        name, description: v('description'), personality: v('personality'), scenario: v('scenario'),
                        first_mes: v('first_mes'), mes_example: v('mes_example'), creator_notes: v('creator_notes'),
                        system_prompt: v('system_prompt'), post_history_instructions: v('post_history_instructions'),
                        alternate_greetings: greetings.filter(g => g.trim()), tags,
                        creator: v('creator'), character_version: v('character_version'),
                        // Merged into the card's other extensions (regex scripts etc. are kept).
                        extensions: { depth_prompt: depthPrompt, world: worldSel.value, talkativeness: Number(talk.value) },
                    },
                };
                await api.updateCharacter(c.avatar, update);
                if (newPic) { await api.changeCharacterPicture(c.avatar, newPic); S.picStamp = Date.now(); }
                await freshChar(c.avatar);
                dirty = false;
                ctx.renderChatHeader?.();
                if (newPic) { document.querySelectorAll('img').forEach(im => { if (im.src.includes(encodeURIComponent(c.avatar))) im.src = api.avatarThumb(c.avatar) + '&t=' + S.picStamp; }); newPic = null; }
                setStatus(status, 'Saved', 'ok');
                toast('Character saved');
            } catch (e) {
                setStatus(status, e.message, 'err');
            }
        };

        const extras = creating ? null : el('div', { class: 'action-list', style: 'margin-bottom:12px' },
            el('button', { class: 'list-item', onclick: () => lorebookFor(c) }, icon(ICONS.book), el('div', { class: 'li-main' }, el('b', {}, 'Lorebook'), el('span', {}, 'Edit the entries of this character’s lorebook'))),
            el('button', { class: 'list-item', onclick: () => picturesFor(c) }, icon(ICONS.image), el('div', { class: 'li-main' }, el('b', {}, 'Pictures'), el('span', {}, 'Emotion images, backgrounds and pictures for messages'))),
            el('button', { class: 'list-item', onclick: () => regexManager(c) }, icon(ICONS.regex), el('div', { class: 'li-main' }, el('b', {}, 'Regex scripts'), el('span', {}, `${(d.extensions?.regex_scripts || []).length} in this character`))));

        const root = el('div', { class: 'editor' },
            el('h2', {}, creating ? (draftId ? 'Draft character' : 'New character') : `Edit ${c.name}`),
            el('div', { class: 'char-info-hero' },
                el('button', { class: 'pic-btn', 'aria-label': 'Change picture', onclick: () => pic.click() }, picImg, el('span', {}, creating ? 'Picture' : 'Change')),
                el('div', { style: 'flex:1;min-width:0' }, line('name', 'Name', c.name, { placeholder: 'Character name' }))),
            pic,
            text('description', 'Description', c.description, { rows: 8, tall: true, counted: true, hint: 'Who the character is: appearance, background, how they act.' }),
            text('first_mes', 'First message', c.first_mes, { rows: 6, counted: true, hint: 'How every new chat starts.' }),
            el('h3', {}, 'Other greetings'),
            el('p', { class: 'hint' }, 'Alternative first messages. Swipe the first message to switch between them.'),
            greetBox,
            text('personality', 'Personality', c.personality, { rows: 3, counted: true }),
            text('scenario', 'Scenario', c.scenario, { rows: 3, counted: true }),
            text('mes_example', 'Example dialogue', c.mes_example, { rows: 6, counted: true, hint: 'Start each example with <START>, then lines like {{user}}: … and {{char}}: …' }),
            field('Lorebook', worldSel, 'World facts sent when their keywords come up. Create and edit lorebooks under Create → Lorebooks.'),
            extras,
            el('details', {},
                el('summary', {}, 'Advanced'),
                text('system_prompt', 'System prompt override', d.system_prompt, { rows: 4, hint: 'Replaces the preset’s main prompt for this character. {{original}} inserts the preset’s version.' }),
                text('post_history_instructions', 'Post-history instructions', d.post_history_instructions, { rows: 4, hint: 'Sent after the chat history. {{original}} inserts the preset’s version.' }),
                text('depth_prompt', 'Character note', dp.prompt, { rows: 3, hint: 'Inserted into the chat a few messages from the end, every turn.' }),
                el('div', { class: 'field-row' }, line('depth_depth', 'Note depth', dp.depth ?? 4, { type: 'number', min: 0, inputmode: 'numeric' }),
                    el('label', { class: 'field' }, el('span', {}, 'Note role'), roleSel)),
                el('div', { class: 'range' }, el('div', { class: 'range-top' }, el('span', {}, 'Talkativeness in groups'), talkOut), talk),
                text('creator_notes', 'Creator’s notes', d.creator_notes || c.creatorcomment, { rows: 3, hint: 'Shown to people using the card; not sent to the model.' }),
                line('tags', 'Tags (comma separated)', (d.tags || c.tags || []).join(', ')),
                el('div', { class: 'field-row' }, line('creator', 'Creator', d.creator), line('character_version', 'Version', d.character_version))),
            el('div', { class: 'save-bar' }, status,
                creating
                    ? el('button', { class: 'btn', onclick: () => saveDraft() }, 'Save draft')
                    : el('button', { class: 'btn', onclick: () => { if (can()) closeSheet(false, true); } }, 'Close'),
                el('button', { class: 'btn primary', onclick: save }, creating ? 'Create' : 'Save')));
        openSheet(root, { tall: true });
        // A new character is never thrown away by closing: unsaved work goes to drafts.
        if (creating) ctx.setSheetGuard(() => { if (dirty) saveDraft(true); return true; });
        const can = creating ? () => true : guard(() => dirty, status);
    }

    /** Opens the full editor for a saved character. */
    async function editExisting(avatar) {
        try { characterEditor(await api.getCharacter(avatar)); } catch (e) { toast(e.message); }
    }

    function pickCharacterToEdit() {
        const q = el('input', { type: 'search', placeholder: 'Search characters' });
        const list = el('div', { class: 'action-list' });
        const draw = () => {
            const term = q.value.trim().toLowerCase();
            const found = S.chars.filter(c => !term || c.name.toLowerCase().includes(term)).slice(0, 200);
            list.replaceChildren(...found.map(c => el('button', { class: 'list-item', onclick: () => editExisting(c.avatar) },
                el('img', { src: api.avatarThumb(c.avatar), alt: '', loading: 'lazy' }), el('div', { class: 'li-main' }, el('b', {}, c.name)))));
            if (!found.length) list.append(el('p', { class: 'hint' }, 'No characters match.'));
        };
        q.addEventListener('input', draw);
        openSheet(el('div', {}, el('h2', {}, 'Edit a character'), el('label', { class: 'field' }, q), list), { tall: true });
        draw();
    }

    function draftList() {
        if (!drafts().length) return null;
        const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        const box = el('div', { class: 'action-list', style: 'margin-top:10px' });
        const draw = () => {
            box.replaceChildren(el('h3', { style: 'margin:4px 0 6px' }, 'Drafts'), ...drafts().map(dr => el('div', { class: 'list-item draft-item' },
                dr.pic ? el('img', { src: dr.pic, alt: '' }) : icon(ICONS.edit),
                el('button', { class: 'li-main', onclick: () => characterEditor(null, dr) },
                    el('b', {}, dr.card.name.trim() || 'Untitled character'), el('span', {}, 'Saved ' + when(dr.updated))),
                el('button', {
                    class: 'icon-btn', 'aria-label': 'Delete draft', onclick: (e) => {
                        if (!confirmTwice(e.currentTarget, 'Delete?')) return;
                        ui().charDrafts = drafts().filter(x => x.id !== dr.id); persistSettings();
                        if (drafts().length) draw(); else box.remove();
                    },
                }, icon(ICONS.trash)))));
        };
        draw();
        return box;
    }

    // ---- groups -------------------------------------------------------------------
    function groupEditor(g) {
        const creating = !g;
        const draft = creating
            ? { name: '', members: [], disabled_members: [], activation_strategy: 0, generation_mode: 0, allow_self_responses: false }
            : structuredClone(g);
        draft.disabled_members ??= [];
        let dirty = false;
        const status = statusLine();
        const markDirty = () => { dirty = true; setStatus(status, 'Unsaved changes'); };
        const name = input(draft.name, { placeholder: 'Group name (optional)' });
        name.addEventListener('input', markDirty);
        const membersBox = el('div');
        const search = el('input', { type: 'search', placeholder: 'Add characters: search', autocomplete: 'off' });
        const candidates = el('div', { class: 'action-list' });
        const drawMembers = () => {
            membersBox.textContent = '';
            if (!draft.members.length) membersBox.append(el('p', { class: 'hint' }, 'No members yet. Add characters below.'));
            draft.members.forEach((a, i) => {
                const c = charByAvatar(a);
                const muted = draft.disabled_members.includes(a);
                membersBox.append(el('div', { class: 'member-row' + (muted ? ' muted' : '') },
                    el('img', { src: api.avatarThumb(a), alt: '' }),
                    el('div', { class: 'li-main' }, el('b', {}, c?.name || a), el('span', {}, muted ? 'Muted: only replies when you pick them' : `Talkativeness ${Number(c?.talkativeness ?? c?.data?.extensions?.talkativeness ?? 0.5).toFixed(2)}`)),
                    el('div', { class: 'mini-btns' },
                        el('button', { class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0 || undefined, onclick: () => { [draft.members[i - 1], draft.members[i]] = [draft.members[i], draft.members[i - 1]]; markDirty(); drawMembers(); } }, icon(ICONS.up)),
                        el('button', { class: 'icon-btn', 'aria-label': muted ? 'Unmute' : 'Mute', onclick: () => { draft.disabled_members = muted ? draft.disabled_members.filter(x => x !== a) : [...draft.disabled_members, a]; markDirty(); drawMembers(); } }, icon(muted ? ICONS.sound : ICONS.mute)),
                        el('button', { class: 'icon-btn', 'aria-label': 'Remove from group', onclick: () => { draft.members.splice(i, 1); draft.disabled_members = draft.disabled_members.filter(x => x !== a); markDirty(); drawMembers(); drawCandidates(); } }, icon(ICONS.trash)))));
            });
        };
        const drawCandidates = () => {
            const q = search.value.trim().toLowerCase();
            candidates.textContent = '';
            const list = S.chars.filter(c => !draft.members.includes(c.avatar) && (!q || c.name.toLowerCase().includes(q)))
                .sort((a, b) => a.name.localeCompare(b.name)).slice(0, q ? 50 : 12);
            for (const c of list) {
                candidates.append(el('button', { class: 'list-item', onclick: () => { draft.members.push(c.avatar); markDirty(); drawMembers(); drawCandidates(); } },
                    el('img', { src: api.avatarThumb(c.avatar), alt: '', loading: 'lazy' }), el('div', { class: 'li-main' }, el('b', {}, c.name)), icon(ICONS.plus)));
            }
            if (!list.length) candidates.append(el('p', { class: 'hint' }, q ? 'No other characters match.' : 'Everyone is already in the group.'));
        };
        search.addEventListener('input', drawCandidates);
        drawMembers(); drawCandidates();

        const strategy = select(STRATEGY_LABELS.map(([v, l]) => [v, l]), draft.activation_strategy ?? 0);
        const strategyHint = el('p', { class: 'hint', style: 'margin-top:-8px' });
        const showHint = () => { strategyHint.textContent = STRATEGY_LABELS.find(x => String(x[0]) === strategy.value)?.[2] || ''; };
        strategy.addEventListener('change', () => { draft.activation_strategy = Number(strategy.value); showHint(); markDirty(); });
        showHint();
        const mode = select([[GEN_MODE.SWAP, 'Only the speaker’s card'], [GEN_MODE.APPEND, 'All members’ cards (except muted)'], [GEN_MODE.APPEND_DISABLED, 'All members’ cards (including muted)']], draft.generation_mode ?? 0);
        mode.addEventListener('change', () => { draft.generation_mode = Number(mode.value); markDirty(); });

        const save = async () => {
            if (!draft.members.length) { setStatus(status, 'Add at least one character.', 'err'); return; }
            draft.name = name.value.trim() || `Group: ${draft.members.map(a => charByAvatar(a)?.name || a).join(', ')}`;
            setStatus(status, 'Saving…');
            try {
                if (creating) {
                    const stamp = new Date();
                    const p = (n, l = 2) => String(n).padStart(l, '0');
                    const chatName = `${stamp.getFullYear()}-${p(stamp.getMonth() + 1)}-${p(stamp.getDate())}@${p(stamp.getHours())}h${p(stamp.getMinutes())}m${p(stamp.getSeconds())}s${p(stamp.getMilliseconds(), 3)}ms`;
                    const made = await api.createGroup({ ...draft, avatar_url: '', chat_id: chatName, chats: [chatName], auto_mode_delay: 5, fav: false });
                    dirty = false;
                    await ctx.refreshChars();
                    closeSheet(true, true);
                    toast(`${draft.name} created`);
                    ctx.openChat('#/group/' + encodeURIComponent(made.id));
                    return;
                }
                const listed = S.groups.find(x => x.id === draft.id) || {};
                const merged = { ...listed, ...draft };
                await api.saveGroup(merged);
                dirty = false;
                if (S.group?.id === draft.id) await ctx.reopenGroup();
                await ctx.refreshChars();
                setStatus(status, 'Saved', 'ok');
                toast('Group saved');
            } catch (e) { setStatus(status, e.message, 'err'); }
        };

        const root = el('div', { class: 'editor' },
            el('h2', {}, creating ? 'New group' : `Edit ${draft.name}`),
            field('Name', name),
            el('h3', {}, 'Members'),
            membersBox,
            el('div', { class: 'field', style: 'margin-top:12px' }, search),
            candidates,
            el('h3', {}, 'Replies'),
            field('Who replies', strategy), strategyHint,
            check('Let a character reply to itself', draft.allow_self_responses, (v) => { draft.allow_self_responses = v; markDirty(); }),
            field('Character cards sent to the model', mode, 'Joining all cards gives the model everyone’s description at once; only the speaker’s card is cheaper.'),
            creating ? null : el('button', {
                class: 'btn danger block', style: 'margin-top:12px', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again: deletes the group and its chats')) return;
                    await api.deleteGroup(draft.id);
                    dirty = false;
                    closeSheet(true, true);
                    if (S.group?.id === draft.id) { S.group = null; location.hash = '#/'; }
                    await ctx.refreshChars();
                    toast('Group deleted');
                },
            }, 'Delete group'),
            el('div', { class: 'save-bar' }, status,
                el('button', { class: 'btn', onclick: () => { if (can()) closeSheet(false, true); } }, 'Close'),
                el('button', { class: 'btn primary', onclick: save }, creating ? 'Create' : 'Save')));
        openSheet(root, { tall: true });
        const can = guard(() => dirty, status);
    }

    // ---- lorebooks ----------------------------------------------------------------
    const globalBooks = () => {
        S.settings.world_info_settings ??= {};
        S.settings.world_info_settings.world_info ??= {};
        const wi = S.settings.world_info_settings.world_info;
        wi.globalSelect ??= [];
        return wi;
    };

    async function lorebooks() {
        const box = el('div', {}, el('h2', {}, 'Lorebooks'), el('p', { class: 'hint' }, 'Loading…'));
        openSheet(box, { tall: true });
        const list = await api.listWorlds().catch(() => []);
        const global = globalBooks().globalSelect;
        const linked = (name) => S.chars.filter(c => c.data?.extensions?.world === name).map(c => c.name);
        box.textContent = '';
        add(box, el('h2', {}, 'Lorebooks'),
            el('p', { class: 'hint' }, 'Entries are sent to the model when their keywords show up in the chat. A lorebook works when it is linked to a character or turned on for every chat.'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn primary', onclick: () => newLorebook() }, 'New lorebook'),
                el('button', { class: 'btn', onclick: () => importLorebook() }, 'Import')),
            el('h3', {}, `${list.length} lorebook${list.length === 1 ? '' : 's'}`));
        for (const w of list) {
            const who = linked(w.file_id);
            const tags = [global.includes(w.file_id) ? 'Every chat' : '', who.length ? `Linked: ${who.join(', ')}` : ''].filter(Boolean).join(' · ') || 'Not in use';
            add(box, el('button', { class: 'list-item', onclick: () => lorebookEditor(w.file_id) },
                icon(ICONS.book), el('div', { class: 'li-main' }, el('b', {}, w.name || w.file_id), el('span', {}, tags)), icon(ICONS.right)));
        }
    }

    async function newLorebook(forChar = null) {
        const nameIn = input(forChar ? `${forChar.name}'s Lorebook` : '', { placeholder: 'Name' });
        const st = statusLine();
        openSheet(el('div', {},
            el('h2', {}, 'New lorebook'),
            field('Name', nameIn),
            forChar ? el('p', { class: 'hint' }, `It will be linked to ${forChar.name}.`) : null,
            st,
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => (forChar ? lorebookFor(forChar) : lorebooks()) }, 'Cancel'),
                el('button', {
                    class: 'btn primary', onclick: async () => {
                        const n = safeName(nameIn.value);
                        if (!n) { setStatus(st, 'Give it a name.', 'err'); return; }
                        const existing = await api.listWorlds().catch(() => []);
                        if (existing.some(w => w.file_id === n)) { setStatus(st, 'A lorebook with that name already exists.', 'err'); return; }
                        await api.saveWorld(n, { entries: {} });
                        if (forChar) await linkBook(forChar, n);
                        lorebookEditor(n);
                    },
                }, 'Create'))));
        setTimeout(() => nameIn.focus(), 50);
    }

    /** A lorebook file name that isn't taken yet (importing over an existing one would replace it). */
    async function freeBookName(base) {
        const taken = new Set((await api.listWorlds().catch(() => [])).map(w => w.file_id.toLowerCase()));
        let n = safeName(base) || 'Lorebook';
        for (let k = 2; taken.has(n.toLowerCase()); k++) n = `${safeName(base)} (${k})`;
        return n;
    }

    async function linkBook(char, name) {
        await api.updateCharacter(char.avatar, { data: { extensions: { world: name } } });
        await freshChar(char.avatar);
    }

    async function importLorebook() {
        const files = await pickFile('.json,application/json', true);
        let last = null;
        for (const f of files || []) {
            try {
                const data = await readJson(f);
                // SillyTavern lorebooks import as they are; card books (V2 character_book) are converted.
                const book = data?.entries && !Array.isArray(data.entries) ? null
                    : Array.isArray(data?.entries) ? bookFromCard(data)
                        : Array.isArray(data?.data?.character_book?.entries) ? bookFromCard(data.data.character_book) : null;
                if (!data?.entries && !book) throw new Error(`${f.name} isn't a lorebook.`);
                const name = await freeBookName(f.name.replace(/\.json$/i, ''));
                const file = new File([await f.text()], `${name}.json`, { type: 'application/json' });
                last = await api.importWorld(file, book);
            } catch (e) { toast(e.message, 4500); }
        }
        if (last) { toast('Lorebook imported'); lorebookEditor(last); } else lorebooks();
    }

    /** The lorebook of a character: open it, make the card's built-in one editable, or create one. */
    async function lorebookFor(char) {
        const linked = char.data?.extensions?.world;
        if (linked) { lorebookEditor(linked, char); return; }
        const embedded = char.data?.character_book;
        const worlds = await api.listWorlds().catch(() => []);
        const pickSel = select([['', 'Choose a lorebook'], ...worlds.map(w => [w.file_id, w.name || w.file_id])], '');
        openSheet(el('div', {},
            el('h2', {}, `${char.name}: lorebook`),
            embedded?.entries?.length ? el('div', { class: 'prompt-card' },
                el('b', {}, `The card has ${embedded.entries.length} lorebook entries built in.`),
                el('p', { class: 'hint' }, 'They are already used in chats. To edit them, save them as a lorebook linked to this character (the same as SillyTavern’s “import embedded lorebook”).'),
                el('button', {
                    class: 'btn primary block', onclick: async () => {
                        const name = await freeBookName(embedded.name || `${char.name}'s Lorebook`);
                        const file = new File([JSON.stringify(embedded)], `${name}.json`, { type: 'application/json' });
                        const saved = await api.importWorld(file, bookFromCard(embedded));
                        await linkBook(char, saved);
                        toast('Lorebook saved and linked');
                        lorebookEditor(saved, char);
                    },
                }, 'Make it editable')) : el('p', { class: 'hint' }, `${char.name} has no lorebook yet.`),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => newLorebook(char) }, 'Create a new one')),
            worlds.length ? el('div', { class: 'field', style: 'margin-top:16px' }, el('span', {}, 'Or link an existing lorebook'),
                el('div', { class: 'field-row' }, pickSel, el('div', { style: 'flex:0' }, el('button', {
                    class: 'btn small', onclick: async () => {
                        if (!pickSel.value) return;
                        await linkBook(char, pickSel.value);
                        toast('Lorebook linked');
                        lorebookEditor(pickSel.value, char);
                    },
                }, 'Link')))) : null));
    }

    async function lorebookEditor(name, forChar = null) {
        const box = el('div', {}, el('h2', {}, name), el('p', { class: 'hint' }, 'Loading…'));
        openSheet(box, { tall: true });
        const book = await api.getWorld(name);
        if (!book) { box.lastChild.textContent = 'This lorebook could not be read.'; return; }
        book.entries ??= {};
        const wi = globalBooks();
        const linkedTo = S.chars.filter(c => c.data?.extensions?.world === name);
        const entries = Object.values(book.entries).sort((a, b) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid));
        const st = statusLine();
        box.textContent = '';
        add(box, el('h2', {}, name),
            check('Use in every chat', wi.globalSelect.includes(name), (on) => {
                wi.globalSelect = on ? [...new Set([...wi.globalSelect, name])] : wi.globalSelect.filter(x => x !== name);
                persistSettings();
                toast(on ? 'Used in every chat' : 'Only used where linked');
            }),
            el('p', { class: 'hint' }, linkedTo.length ? `Linked to ${linkedTo.map(c => c.name).join(', ')}.` : 'Not linked to a character. Link it in a character’s editor, or use it in every chat.'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn primary', onclick: () => entryEditor(name, book, null, forChar) }, 'New entry'),
                el('button', { class: 'btn', onclick: () => saveTextFile(`${safeName(name)}.json`, JSON.stringify(book, null, 2), 'application/json') }, 'Export')),
            el('h3', {}, `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`));
        if (!entries.length) add(box, el('p', { class: 'hint' }, 'No entries yet. An entry is a short fact plus the keywords that bring it up, e.g. keywords “Eldoria, capital” for a paragraph about the capital city.'));
        for (const e of entries) {
            const kind = e.disable ? 'off' : e.constant ? 'constant' : '';
            const title = e.comment || (e.key || []).join(', ') || '(no keywords)';
            const sub = e.disable ? 'Off' : e.constant ? 'Always on' : `Keywords: ${(e.key || []).join(', ') || 'none'}`;
            add(box, el('button', { class: 'list-item' + (e.disable ? ' off' : ''), onclick: () => entryEditor(name, book, e.uid, forChar) },
                el('span', { class: `status-dot ${kind}` }),
                el('div', { class: 'li-main' }, el('b', {}, title), el('span', {}, `${sub} · ~${tokens(e.content)} tokens`)), icon(ICONS.right)));
        }
        add(box, el('h3', {}, 'Lorebook'), st,
            el('button', {
                class: 'btn danger block', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete this lorebook')) return;
                    try {
                        await api.deleteWorld(name);
                        wi.globalSelect = wi.globalSelect.filter(x => x !== name);
                        persistSettings();
                        for (const c of linkedTo) await api.updateCharacter(c.avatar, { data: { extensions: { world: '' } } }).then(() => freshChar(c.avatar)).catch(() => {});
                        toast('Lorebook deleted');
                        lorebooks();
                    } catch (e) { setStatus(st, e.message, 'err'); }
                },
            }, 'Delete lorebook'));
    }

    function entryEditor(bookName, book, uid, forChar) {
        const creating = uid === null || uid === undefined;
        const nextUid = Math.max(-1, ...Object.values(book.entries).map(x => Number(x.uid) || 0)) + 1;
        const e = creating ? newEntry(nextUid) : structuredClone(book.entries[uid]);
        let dirty = false;
        const status = statusLine();
        const markDirty = () => { dirty = true; setStatus(status, 'Unsaved changes'); };
        const watch = (n) => { n.addEventListener('input', markDirty); n.addEventListener('change', markDirty); return n; };
        const title = watch(input(e.comment, { placeholder: 'Short name for this entry' }));
        const keys = watch(input((e.key || []).join(', '), { placeholder: 'e.g. Eldoria, capital, the city', autocapitalize: 'off' }));
        const keys2 = watch(input((e.keysecondary || []).join(', '), { placeholder: 'optional', autocapitalize: 'off' }));
        const logic = watch(select(WI_LOGIC, e.selectiveLogic ?? 0));
        const content = watch(textArea(e.content, 8, { class: 'tall' }));
        const tok = el('span', { class: 'tok' }, `~${tokens(e.content)} tokens`);
        content.addEventListener('input', () => { tok.textContent = `~${tokens(content.value)} tokens`; });
        const statusSel = watch(select([['keyword', 'When a keyword appears'], ['constant', 'Always'], ['off', 'Off']], e.disable ? 'off' : e.constant ? 'constant' : 'keyword'));
        const position = watch(select(WI_POSITIONS, e.position ?? 0));
        const depth = watch(input(e.depth ?? 4, { type: 'number', min: 0, inputmode: 'numeric' }));
        const role = watch(select([[0, 'System'], [1, 'User'], [2, 'Assistant']], e.role ?? 0));
        const depthRow = el('div', { class: 'field-row' }, field('Depth', depth), field('Role', role));
        const showDepth = () => { depthRow.hidden = position.value !== '4'; };
        position.addEventListener('change', showDepth); showDepth();
        const order = watch(input(e.order ?? 100, { type: 'number', inputmode: 'numeric' }));
        const prob = watch(input(e.probability ?? 100, { type: 'number', min: 0, max: 100, inputmode: 'numeric' }));
        const split = (s) => s.split(',').map(x => x.trim()).filter(Boolean);
        const save = async () => {
            Object.assign(e, {
                comment: title.value.trim(), key: split(keys.value), keysecondary: split(keys2.value),
                selective: true, selectiveLogic: Number(logic.value), content: content.value,
                constant: statusSel.value === 'constant', disable: statusSel.value === 'off',
                position: Number(position.value), depth: Math.max(0, Number(depth.value) || 0), role: Number(role.value),
                order: Number(order.value) || 0, probability: Math.min(100, Math.max(0, Number(prob.value) || 0)),
                useProbability: Number(prob.value) < 100 ? true : (e.useProbability ?? true), addMemo: !!title.value.trim() || e.addMemo,
            });
            if (statusSel.value === 'keyword' && !e.key.length) { setStatus(status, 'Add at least one keyword, or set it to “Always”.', 'err'); return; }
            book.entries[e.uid] = e;
            setStatus(status, 'Saving…');
            try {
                await api.saveWorld(bookName, book);
                dirty = false;
                toast('Entry saved');
                lorebookEditor(bookName, forChar);
            } catch (err) { setStatus(status, err.message, 'err'); }
        };
        const root = el('div', { class: 'editor' },
            el('h2', {}, creating ? 'New entry' : (e.comment || 'Edit entry')),
            field('Name', title),
            field('Comes up', statusSel),
            field('Keywords (comma separated)', keys, 'Matched as whole words, not case-sensitive. /regex/ works too.'),
            el('label', { class: 'field' }, el('span', {}, 'Content', tok), content),
            el('details', {},
                el('summary', {}, 'More'),
                el('div', { class: 'field-row' }, field('Also needs', logic), field('These keywords', keys2)),
                field('Where it goes', position), depthRow,
                el('div', { class: 'field-row' }, field('Order (higher = later)', order), field('Chance (%)', prob))),
            creating ? null : el('button', {
                class: 'btn danger block', style: 'margin:6px 0 10px', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete the entry')) return;
                    delete book.entries[e.uid];
                    await api.saveWorld(bookName, book);
                    dirty = false;
                    toast('Entry deleted');
                    lorebookEditor(bookName, forChar);
                },
            }, 'Delete entry'),
            el('div', { class: 'save-bar' }, status,
                el('button', { class: 'btn', onclick: () => { if (can()) lorebookEditor(bookName, forChar); } }, 'Back'),
                el('button', { class: 'btn primary', onclick: save }, 'Save')));
        openSheet(root, { tall: true });
        const can = guard(() => dirty, status);
    }

    // ---- presets & prompts --------------------------------------------------------
    function presets() {
        const cur = oai().preset_settings_openai;
        const st = statusLine();
        const box = el('div', {},
            el('h2', {}, 'Presets & prompts'),
            el('p', { class: 'hint' }, 'A preset holds the samplers and the list of prompts sent with every message. Edit the one in use; “Save preset” writes your changes into its file.'),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn primary', onclick: () => presetEditor() }, cur ? `Edit “${cur}”` : 'Edit current settings'),
                el('button', { class: 'btn', onclick: () => importPreset() }, 'Import')),
            st,
            el('h3', {}, `${S.presets.length} preset${S.presets.length === 1 ? '' : 's'}`));
        for (const p of [...S.presets].sort((a, b) => a.name.localeCompare(b.name))) {
            const on = p.name === cur;
            add(box, el('div', { class: 'list-item' },
                el('button', {
                    class: 'li-main', style: 'border:0;background:none;text-align:left;padding:0', onclick: () => {
                        ctx.applyPreset(p.name); toast(`Using “${p.name}”`); presets();
                    },
                }, el('b', {}, p.name), el('span', {}, `${(p.preset.prompts || []).length} prompts · temp ${p.preset.temperature ?? '—'} · ${ctx.fmtTokens(p.preset.openai_max_context)} context`)),
                on ? el('span', { class: 'check' }, icon(ICONS.check)) : null,
                el('button', { class: 'icon-btn', 'aria-label': 'Preset options', onclick: () => presetOptions(p.name) }, icon(ICONS.more))));
        }
        openSheet(box, { tall: true });
    }

    function presetOptions(name) {
        const entry = S.presets.find(p => p.name === name);
        const nameIn = input(name);
        const st = statusLine();
        openSheet(el('div', {},
            el('h2', {}, name),
            field('Name', nameIn),
            el('div', { class: 'btn-row' },
                el('button', {
                    class: 'btn', onclick: async () => {
                        const n = nameIn.value.trim();
                        if (!n || n === name) return;
                        try {
                            await api.savePreset(n, structuredClone(entry.preset));
                            await api.deletePreset(name);
                            if (oai().preset_settings_openai === name) { oai().preset_settings_openai = n; persistSettings(); }
                            await ctx.reloadPresets();
                            toast('Preset renamed'); presets();
                        } catch (e) { setStatus(st, e.message, 'err'); }
                    },
                }, 'Rename'),
                el('button', {
                    class: 'btn', onclick: async () => {
                        let n = `${name} (copy)`;
                        let k = 2;
                        while (S.presets.some(p => p.name === n)) n = `${name} (copy ${k++})`;
                        await api.savePreset(n, structuredClone(entry.preset));
                        await ctx.reloadPresets();
                        toast(`Saved as “${n}”`); presets();
                    },
                }, 'Duplicate')),
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => saveTextFile(`${safeName(name)}.json`, JSON.stringify(entry.preset, null, 4), 'application/json') }, 'Export'),
                el('button', {
                    class: 'btn danger', onclick: async (ev) => {
                        if (S.presets.length < 2) { setStatus(st, 'Keep at least one preset.', 'err'); return; }
                        if (!confirmTwice(ev.currentTarget, 'Tap again to delete')) return;
                        try {
                            await api.deletePreset(name);
                            await ctx.reloadPresets();
                            if (oai().preset_settings_openai === name) ctx.applyPreset(S.presets[0].name);
                            toast('Preset deleted'); presets();
                        } catch (e) { setStatus(st, e.message, 'err'); }
                    },
                }, 'Delete')),
            st,
            el('button', { class: 'btn block', style: 'margin-top:10px', onclick: () => presets() }, 'Back')));
    }

    async function importPreset() {
        const files = await pickFile('.json,application/json', true);
        let last = null;
        for (const f of files || []) {
            try {
                const data = await readJson(f);
                if (!data || typeof data !== 'object' || !('prompts' in data || 'temperature' in data || 'prompt_order' in data)) throw new Error(`${f.name} isn't a Chat Completion preset.`);
                const n = f.name.replace(/\.json$/i, '');
                await api.savePreset(n, data);
                last = n;
            } catch (e) { toast(e.message, 4500); }
        }
        await ctx.reloadPresets();
        if (last) { ctx.applyPreset(last); toast(`Imported and using “${last}”`); }
        presets();
    }

    function promptOrder() {
        const o = oai();
        o.prompt_order ??= [];
        let entry = o.prompt_order.find(x => x.character_id === 100001) || o.prompt_order.find(x => x.character_id === 100000) || o.prompt_order[0];
        if (!entry) {
            entry = { character_id: 100001, order: (o.prompts || []).map(p => ({ identifier: p.identifier, enabled: true })) };
            o.prompt_order.push(entry);
        }
        entry.order ??= [];
        return entry.order;
    }

    function presetEditor() {
        const o = oai();
        o.prompts ??= [];
        const name = o.preset_settings_openai;
        const st = statusLine();
        const list = el('div');
        const drawPrompts = () => {
            list.textContent = '';
            const order = promptOrder();
            order.forEach((entry, i) => {
                const p = o.prompts.find(x => x.identifier === entry.identifier);
                if (!p) return;
                const cb = el('input', { type: 'checkbox', 'aria-label': `Use ${p.name || p.identifier}` });
                cb.checked = entry.enabled !== false;
                cb.addEventListener('change', () => { entry.enabled = cb.checked; persistSettings(); drawPrompts(); });
                const where = p.marker ? 'Filled in automatically' : Number(p.injection_position) === 1 ? `In the chat, depth ${p.injection_depth ?? 4}` : `${p.role || 'system'} · ~${tokens(p.content)} tokens`;
                list.append(el('div', { class: 'list-item' + (entry.enabled === false ? ' off' : '') },
                    cb,
                    el('button', { class: 'li-main', style: 'border:0;background:none;text-align:left;padding:0', onclick: () => promptEditor(p.identifier) },
                        el('b', {}, p.name || p.identifier), el('span', {}, where)),
                    el('div', { class: 'mini-btns' },
                        el('button', { class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0 || undefined, onclick: () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; persistSettings(); drawPrompts(); } }, icon(ICONS.up)),
                        el('button', { class: 'icon-btn', 'aria-label': 'Move down', disabled: i === order.length - 1 || undefined, onclick: () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; persistSettings(); drawPrompts(); } }, icon(ICONS.down)))));
            });
        };
        drawPrompts();
        const UTIL = [
            ['impersonation_prompt', 'Write my reply for me'], ['continue_nudge_prompt', 'Continue last reply'],
            ['send_if_empty', 'Empty message'], ['new_chat_prompt', 'Chat start marker'],
            ['new_group_chat_prompt', 'Group chat start marker'], ['group_nudge_prompt', 'Group: who speaks next'],
            ['new_example_chat_prompt', 'Example dialogue marker'], ['scenario_format', 'Scenario format'],
            ['personality_format', 'Personality format'], ['wi_format', 'Lorebook format'],
        ];
        const utils = el('div');
        for (const [key, label] of UTIL) {
            const ta = textArea(o[key] ?? '', 2);
            ta.addEventListener('change', () => { o[key] = ta.value; persistSettings(); });
            utils.append(el('div', { class: 'prompt-card' }, el('div', { class: 'pc-head' }, el('b', {}, label)), ta));
        }
        const newName = input('', { placeholder: 'New preset name' });
        const saveNew = async () => {
            const n = newName.value.trim();
            if (!n) { newName.focus(); return; }
            try {
                await api.savePreset(n, ctx.presetFromSettings());
                await ctx.reloadPresets();
                o.preset_settings_openai = n; persistSettings();
                setStatus(st, `Saved as “${n}”.`, 'ok');
            } catch (e) { setStatus(st, e.message, 'err'); }
        };
        const root = el('div', { class: 'editor' },
            el('h2', {}, name ? `Preset: ${name}` : 'Current settings'),
            el('h3', {}, 'Samplers'),
            ctx.range('Temperature', 'temp_openai', 0, 2, 0.01, v => v.toFixed(2)),
            ctx.steppedRange('Response length (tokens)', 'openai_max_tokens', [50, 100, 150, 200, 250, 300, 400, 500, 650, 800, 1000, 1500, 2000, 3000, 4000, 6000, 8000, 16000, 32000], ctx.fmtTokens),
            ctx.steppedRange('Context size (tokens)', 'openai_max_context', [2048, 4096, 8192, 12288, 16384, 24576, 32768, 65536, 131072, 200000, 1000000], ctx.fmtTokens),
            ctx.range('Top P', 'top_p_openai', 0, 1, 0.01, v => v.toFixed(2)),
            el('details', {}, el('summary', {}, 'More samplers'),
                ctx.range('Frequency penalty', 'freq_pen_openai', -2, 2, 0.01, v => v.toFixed(2)),
                ctx.range('Presence penalty', 'pres_pen_openai', -2, 2, 0.01, v => v.toFixed(2)),
                ctx.range('Top K (0 = off)', 'top_k_openai', 0, 200, 1),
                ctx.range('Min P', 'min_p_openai', 0, 1, 0.01, v => v.toFixed(2)),
                ctx.range('Repetition penalty', 'repetition_penalty_openai', 1, 2, 0.01, v => v.toFixed(2)),
                ctx.toggle('Merge consecutive system messages', 'squash_system_messages')),
            el('h3', {}, 'Prompts'),
            el('p', { class: 'hint' }, 'Sent in this order. Tick to use, tap to edit, arrows to move. “Chat History” is where the conversation goes.'),
            list,
            el('button', { class: 'btn block', style: 'margin:8px 0 4px', onclick: () => promptEditor(null) }, 'Add a prompt'),
            el('details', {}, el('summary', {}, 'Utility prompts'), utils),
            el('div', { class: 'field', style: 'margin-top:14px' }, el('span', {}, 'Save as a new preset'),
                el('div', { class: 'field-row' }, newName, el('div', { style: 'flex:0' }, el('button', { class: 'btn small', onclick: saveNew }, 'Save as new')))),
            el('div', { class: 'save-bar' }, st,
                el('button', { class: 'btn', onclick: () => presets() }, 'Back'),
                el('button', {
                    class: 'btn primary', onclick: async () => {
                        if (!name) { newName.focus(); setStatus(st, 'Name the preset below first.', 'err'); return; }
                        try {
                            await api.savePreset(name, ctx.presetFromSettings());
                            await ctx.reloadPresets();
                            setStatus(st, `Saved to “${name}”.`, 'ok');
                            toast('Preset saved');
                        } catch (e) { setStatus(st, e.message, 'err'); }
                    },
                }, 'Save preset')));
        openSheet(root, { tall: true });
    }

    function promptEditor(identifier) {
        const o = oai();
        const creating = !identifier;
        const p = creating
            ? { identifier: uuid(), name: '', role: 'system', content: '', system_prompt: false, marker: false, injection_position: 0, injection_depth: 4, injection_order: 100, forbid_overrides: false }
            : o.prompts.find(x => x.identifier === identifier);
        if (!p) { presetEditor(); return; }
        const nameIn = input(p.name || '', { placeholder: 'e.g. Writing style' });
        const role = select([['system', 'System'], ['user', 'User'], ['assistant', 'Assistant']], p.role || 'system');
        const content = textArea(p.content || '', 10, { class: 'tall' });
        const pos = select([[0, 'In the list (where it is ordered)'], [1, 'In the chat, at a depth']], Number(p.injection_position || 0));
        const depth = input(p.injection_depth ?? 4, { type: 'number', min: 0, inputmode: 'numeric' });
        const depthWrap = field('Depth (messages from the end)', depth);
        const showDepth = () => { depthWrap.hidden = pos.value !== '1'; };
        pos.addEventListener('change', showDepth); showDepth();
        const st = statusLine();
        const builtIn = BUILT_IN_PROMPTS.has(p.identifier);
        const save = () => {
            if (!p.marker) {
                p.content = content.value;
                p.role = role.value;
                p.injection_position = Number(pos.value);
                p.injection_depth = Math.max(0, Number(depth.value) || 0);
            }
            p.name = nameIn.value.trim() || p.name || 'Untitled prompt';
            if (creating) {
                o.prompts.push(p);
                const order = promptOrder();
                const hist = order.findIndex(x => x.identifier === 'chatHistory');
                order.splice(hist >= 0 ? hist : order.length, 0, { identifier: p.identifier, enabled: true });
            }
            persistSettings();
            toast('Prompt saved. Use “Save preset” to keep it in the preset.');
            presetEditor();
        };
        openSheet(el('div', { class: 'editor' },
            el('h2', {}, creating ? 'New prompt' : (p.name || p.identifier)),
            field('Name', nameIn),
            p.marker ? el('p', { class: 'hint' }, 'This one is filled in automatically (from the character, persona, lorebook or chat), so it has no text of its own. You can still turn it off or move it.')
                : el('div', {},
                    field('Role', role),
                    el('label', { class: 'field' }, el('span', {}, 'Text'), el('div', { class: 'hint', style: 'margin:-2px 0 6px' }, '{{char}}, {{user}} and other macros work here.'), content),
                    field('Position', pos), depthWrap),
            st,
            el('div', { class: 'btn-row' },
                el('button', { class: 'btn', onclick: () => presetEditor() }, 'Cancel'),
                el('button', { class: 'btn primary', onclick: save }, 'Save')),
            !creating && !builtIn ? el('button', {
                class: 'btn danger block', style: 'margin-top:12px', onclick: (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete')) return;
                    o.prompts = o.prompts.filter(x => x.identifier !== p.identifier);
                    for (const po of o.prompt_order || []) po.order = (po.order || []).filter(x => x.identifier !== p.identifier);
                    persistSettings();
                    presetEditor();
                },
            }, 'Delete prompt') : null), { tall: true });
    }

    // ---- regex scripts -------------------------------------------------------------
    /** Where a list of scripts lives and how to save it. */
    function regexScope(kind, char) {
        const e = ext();
        const presetName = oai().preset_settings_openai;
        if (kind === 'global') {
            return {
                kind, title: 'Everywhere', note: 'Run in every chat.',
                get: () => (Array.isArray(e.regex) ? e.regex : (e.regex = [])),
                set: async (list) => { e.regex = list; persistSettings(); },
                allowed: () => true,
            };
        }
        if (kind === 'preset') {
            return {
                kind, title: `Preset: ${presetName}`, note: 'Saved inside the preset; run while it is in use.',
                get: () => { const o = oai(); o.extensions ??= {}; return Array.isArray(o.extensions.regex_scripts) ? o.extensions.regex_scripts : []; },
                set: async (list) => {
                    const o = oai();
                    o.extensions = { ...(o.extensions || {}), regex_scripts: list };
                    persistSettings();
                    const stored = S.presets.find(p => p.name === presetName);
                    if (stored) {
                        await api.savePreset(presetName, { ...stored.preset, extensions: { ...(stored.preset.extensions || {}), regex_scripts: list } });
                        await ctx.reloadPresets();
                    }
                },
                allowed: () => !!e.preset_allowed_regex?.openai?.includes(presetName),
                allow: (on) => {
                    e.preset_allowed_regex ??= {};
                    const l = new Set(e.preset_allowed_regex.openai || []);
                    if (on) l.add(presetName); else l.delete(presetName);
                    e.preset_allowed_regex.openai = [...l];
                    persistSettings();
                },
            };
        }
        return {
            kind, title: `Character: ${char.name}`, note: 'Saved inside the character card; travels with it when exported.',
            get: () => (Array.isArray(char.data?.extensions?.regex_scripts) ? char.data.extensions.regex_scripts : []),
            set: async (list) => {
                await api.updateCharacter(char.avatar, { data: { extensions: { regex_scripts: list } } });
                const fresh = await freshChar(char.avatar);
                char.data = fresh.data;
            },
            allowed: () => !!e.character_allowed_regex?.includes(char.avatar),
            allow: (on) => {
                const l = new Set(e.character_allowed_regex || []);
                if (on) l.add(char.avatar); else l.delete(char.avatar);
                e.character_allowed_regex = [...l];
                persistSettings();
            },
        };
    }

    function regexManager(char) {
        const scopes = [regexScope('global')];
        if (oai().preset_settings_openai) scopes.push(regexScope('preset'));
        if (char?.avatar) scopes.push(regexScope('char', char));
        const box = el('div', {}, el('h2', {}, 'Regex scripts'),
            el('p', { class: 'hint' }, 'Each script finds text with a pattern and replaces it, in your messages, replies, lorebook entries or the thinking. They are shared with SillyTavern’s Regex extension.'));
        for (const sc of scopes) {
            const list = sc.get();
            add(box, el('h3', {}, sc.title), el('p', { class: 'hint', style: 'margin-top:-4px' }, sc.note));
            if (sc.allow && list.length) {
                add(box, check('Allowed to run', sc.allowed(), (on) => { sc.allow(on); ctx.renderMessages?.(); }),
                    sc.allowed() ? null : el('p', { class: 'hint', style: 'margin-top:-6px' }, 'Scripts that came with a character or preset only run once you allow them.'));
            }
            list.forEach((s, i) => {
                const cb = el('input', { type: 'checkbox', 'aria-label': `Turn ${s.scriptName || 'script'} on or off` });
                cb.checked = !s.disabled;
                cb.addEventListener('change', async () => { s.disabled = !cb.checked; await sc.set([...list]); if (S.char || S.group) ctx.renderMessages(); });
                const where = (s.placement || []).map(p => PLACEMENT_LABELS.find(x => x[0] === Number(p))?.[1]).filter(Boolean).join(', ') || 'Nowhere';
                const mode = s.markdownOnly ? 'display only' : s.promptOnly ? 'prompt only' : 'changes text';
                add(box, el('div', { class: 'list-item' + (s.disabled ? ' off' : '') }, cb,
                    el('button', { class: 'li-main', style: 'border:0;background:none;text-align:left;padding:0', onclick: () => regexEditor(sc, i, char) },
                        el('b', {}, s.scriptName || '(unnamed)'), el('span', {}, `${where} · ${mode}`)), icon(ICONS.right)));
            });
            if (!list.length) add(box, el('p', { class: 'hint' }, 'None.'));
            add(box, el('div', { class: 'btn-row', style: 'margin-bottom:6px' },
                el('button', { class: 'btn small', onclick: () => regexEditor(sc, null, char) }, 'New script'),
                el('button', {
                    class: 'btn small', onclick: async () => {
                        const files = await pickFile('.json,application/json', true);
                        let added = 0;
                        const cur = [...sc.get()];
                        for (const f of files || []) {
                            try { const scripts = scriptsFromJson(await readJson(f)); cur.push(...scripts); added += scripts.length; } catch { toast(`${f.name} isn't a regex script`); }
                        }
                        if (added) { await sc.set(cur); toast(`${added} script${added === 1 ? '' : 's'} imported`); regexManager(char); }
                    },
                }, 'Import'),
                list.length ? el('button', { class: 'btn small', onclick: () => saveTextFile(`regex-${sc.kind}.json`, JSON.stringify(list, null, 2), 'application/json') }, 'Export') : null));
        }
        openSheet(box, { tall: true });
    }

    function regexEditor(scope, index, char) {
        const list = [...scope.get()];
        const creating = index === null || index === undefined;
        const s = creating ? newScript() : structuredClone(list[index]);
        let dirty = false;
        const status = statusLine();
        const markDirty = () => { dirty = true; setStatus(status, 'Unsaved changes'); test(); };
        const watch = (n) => { n.addEventListener('input', markDirty); n.addEventListener('change', markDirty); return n; };
        const nameIn = watch(input(s.scriptName, { placeholder: 'e.g. Hide status block' }));
        const find = watch(input(s.findRegex, { placeholder: '/STATUS\\[(.*?)\\]/g', autocapitalize: 'off', spellcheck: 'false', style: 'font-family:ui-monospace,monospace' }));
        const replace = watch(textArea(s.replaceString, 3, { placeholder: 'Leave empty to delete what was found. $1 = first group, {{match}} = everything found.', style: 'font-family:ui-monospace,monospace' }));
        const trims = watch(textArea((s.trimStrings || []).join('\n'), 2, { placeholder: 'One per line (optional)' }));
        const chips = el('div', { class: 'chipset' }, ...PLACEMENT_LABELS.map(([v, l]) => {
            const cb = el('input', { type: 'checkbox', value: v });
            cb.checked = (s.placement || []).map(Number).includes(v);
            cb.addEventListener('change', markDirty);
            return el('label', {}, cb, l);
        }));
        const mode = watch(select([['store', 'Change the saved text'], ['display', 'Only change how it looks'], ['prompt', 'Only change what is sent to the model']],
            s.markdownOnly ? 'display' : s.promptOnly ? 'prompt' : 'store'));
        const macros = watch(select([[SUBSTITUTE.NONE, 'Don’t replace macros'], [SUBSTITUTE.RAW, 'Replace {{char}} etc.'], [SUBSTITUTE.ESCAPED, 'Replace, escaped for regex']], s.substituteRegex ?? 0));
        const minD = watch(input(s.minDepth ?? '', { type: 'number', min: -1, inputmode: 'numeric', placeholder: 'any' }));
        const maxD = watch(input(s.maxDepth ?? '', { type: 'number', min: 0, inputmode: 'numeric', placeholder: 'any' }));
        let runOnEdit = s.runOnEdit !== false;
        const sample = textArea('', 3, { placeholder: 'Type or paste text to try the script on' });
        const out = el('div', { class: 'test-out' });
        const collect = () => ({
            ...s,
            scriptName: nameIn.value.trim(), findRegex: find.value, replaceString: replace.value,
            trimStrings: trims.value.split('\n').filter(x => x.length),
            placement: [...chips.querySelectorAll('input:checked')].map(x => Number(x.value)),
            markdownOnly: mode.value === 'display', promptOnly: mode.value === 'prompt',
            substituteRegex: Number(macros.value), runOnEdit,
            minDepth: minD.value === '' ? null : Number(minD.value), maxDepth: maxD.value === '' ? null : Number(maxD.value),
        });
        function test() {
            const cur = collect();
            if (!cur.findRegex) { out.textContent = 'Enter a pattern to find.'; return; }
            if (!regexFromString(cur.findRegex)) { out.textContent = 'That pattern is not a valid regular expression.'; return; }
            if (!sample.value) { out.textContent = 'The result shows here.'; return; }
            const mc = { ...ctx.macroCtx(char || S.char), charName: (char || S.char)?.name || '' };
            out.textContent = applyRegex(sample.value, cur.placement[0] ?? 2, [{ ...cur, disabled: false, placement: [cur.placement[0] ?? 2], markdownOnly: false, promptOnly: false, minDepth: null, maxDepth: null }],
                { sub: (t, o) => ctx.substitute(t, mc, o?.escape) });
        }
        sample.addEventListener('input', test);
        const save = async () => {
            const cur = collect();
            if (!cur.scriptName) { setStatus(status, 'Give the script a name.', 'err'); return; }
            if (!regexFromString(cur.findRegex)) { setStatus(status, 'The find pattern is not a valid regular expression.', 'err'); return; }
            if (!cur.placement.length) { setStatus(status, 'Choose at least one place it affects.', 'err'); return; }
            if (creating) list.push(cur); else list[index] = cur;
            setStatus(status, 'Saving…');
            try {
                await scope.set(list);
                dirty = false;
                if (S.char || S.group) ctx.renderMessages();
                toast('Script saved');
                regexManager(char);
            } catch (e) { setStatus(status, e.message, 'err'); }
        };
        const root = el('div', { class: 'editor' },
            el('h2', {}, creating ? 'New regex script' : (s.scriptName || 'Edit script')),
            field('Name', nameIn),
            field('Find', find, 'A regular expression, like /pattern/flags. Add g to replace every match.'),
            field('Replace with', replace),
            el('div', { class: 'field' }, el('span', {}, 'Affects'), chips),
            field('What it changes', mode),
            el('div', { class: 'field' }, el('span', {}, 'Try it'), sample),
            out,
            el('details', { style: 'margin-top:14px' }, el('summary', {}, 'More'),
                field('Remove from matches', trims, 'Text taken out of $1, $2… before they are inserted.'),
                field('Macros in the pattern', macros),
                el('div', { class: 'field-row' }, field('Only from depth', minD), field('Up to depth', maxD)),
                el('p', { class: 'hint' }, 'Depth 0 is the newest message. Leave empty for every message.'),
                check('Also run when you edit a message', runOnEdit, (v) => { runOnEdit = v; markDirty(); })),
            creating ? null : el('button', {
                class: 'btn danger block', style: 'margin:6px 0 10px', onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, 'Tap again to delete the script')) return;
                    list.splice(index, 1);
                    await scope.set(list);
                    dirty = false;
                    if (S.char || S.group) ctx.renderMessages();
                    regexManager(char);
                },
            }, 'Delete script'),
            el('div', { class: 'save-bar' }, status,
                el('button', { class: 'btn', onclick: () => { if (can()) regexManager(char); } }, 'Back'),
                el('button', { class: 'btn primary', onclick: save }, 'Save')));
        openSheet(root, { tall: true });
        const can = guard(() => dirty, status);
        test();
    }

    // ---- pictures (sprites, backgrounds, other pictures) ---------------------------
    async function picturesFor(char) {
        const box = el('div', {}, el('h2', {}, `${char.name}: pictures`), el('p', { class: 'hint' }, 'Loading…'));
        openSheet(box, { tall: true });
        const a = await VIS.loadAssets(char, S.settings, { fresh: true });
        S.assets.set(char.avatar, a);
        const refresh = async () => { VIS.forgetAssets(a.folder); await ctx.loadVisuals(true); picturesFor(char); };
        const v = ui().visuals;
        box.textContent = '';
        add(box, el('h2', {}, `${char.name}: pictures`));
        if (!v.on) {
            add(box, el('div', { class: 'prompt-card' },
                el('p', { class: 'hint', style: 'margin:0 0 8px' }, 'Character pictures are turned off, so these aren’t shown in chats yet.'),
                el('button', { class: 'btn small primary', onclick: async () => { v.on = true; persistSettings(); await ctx.loadVisuals(true); toast('Character pictures on'); picturesFor(char); } }, 'Turn on character pictures')));
        }

        // Emotion images
        const labelSel = select([...VIS.DEFAULT_EXPRESSIONS.map(x => [x, x]), ['__custom', 'Other name…']], 'joy');
        const custom = input('', { placeholder: 'Name', hidden: true, autocapitalize: 'off' });
        labelSel.addEventListener('change', () => { custom.hidden = labelSel.value !== '__custom'; });
        const spriteGrid = el('div', { class: 'sprite-grid' }, ...a.sprites.map(s => el('div', { class: 'sprite-tile' },
            el('img', { src: s.path, alt: s.label, loading: 'lazy' }), el('span', {}, s.name),
            el('button', {
                class: 'icon-btn', 'aria-label': `Delete ${s.name}`, onclick: async (ev) => {
                    if (!confirmTwice(ev.currentTarget, '✓')) return;
                    await api.deleteSprite(a.folder, s.name); refresh();
                },
            }, icon(ICONS.trash)))));
        const have = new Set(a.sprites.map(s => s.label));
        const missing = VIS.DEFAULT_EXPRESSIONS.filter(x => !have.has(x));
        add(box, el('h3', {}, `Emotion images (${a.sprites.length})`),
            el('p', { class: 'hint' }, 'One picture per feeling. With character pictures on, the one matching each reply is shown above it.'),
            a.sprites.length ? spriteGrid : el('p', { class: 'hint' }, 'None yet.'),
            el('div', { class: 'field', style: 'margin-top:12px' }, el('span', {}, 'Add an emotion image'),
                el('div', { class: 'field-row' }, labelSel, custom, el('div', { style: 'flex:0' }, el('button', {
                    class: 'btn small', onclick: async () => {
                        const label = (labelSel.value === '__custom' ? custom.value : labelSel.value).trim().toLowerCase().replace(/[^\p{L}\p{N}_ ]+/gu, '').replace(/\s+/g, '_');
                        if (!label) { custom.focus(); return; }
                        const f = await pickFile('image/*');
                        if (!f) return;
                        try { await api.uploadSprite(a.folder, label, f); toast(`Added ${label}`); refresh(); } catch (e) { toast(e.message, 4000); }
                    },
                }, 'Pick picture')))),
            el('button', {
                class: 'btn block', onclick: async () => {
                    const f = await pickFile('.zip,application/zip');
                    if (!f) return;
                    try { const r = await api.uploadSpriteZip(a.folder, f); toast(`Added ${r?.count ?? 'the'} pictures`); refresh(); } catch (e) { toast(e.message, 4000); }
                },
            }, 'Add a .zip of emotion images'),
            missing.length && a.sprites.length ? el('p', { class: 'hint', style: 'margin-top:8px' }, `No picture yet for: ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? '…' : ''}. Only emotions with a picture are chosen.`) : null);

        // Backgrounds
        add(box, el('h3', {}, `Backgrounds (${a.backgrounds.length})`),
            el('p', { class: 'hint' }, 'Shown behind this character’s chats. Pick a different one per chat from the + menu.'),
            a.backgrounds.length ? el('div', { class: 'sprite-grid' }, ...a.backgrounds.map(b => el('div', { class: 'sprite-tile' },
                el('img', { src: b.path, alt: '', loading: 'lazy', style: 'aspect-ratio:16/10;object-fit:cover' }), el('span', {}, b.name),
                el('button', { class: 'icon-btn', 'aria-label': `Delete ${b.name}`, onclick: async (ev) => { if (!confirmTwice(ev.currentTarget, '✓')) return; await api.deleteSprite(`${a.folder}/backgrounds`, b.name); refresh(); } }, icon(ICONS.trash))))) : el('p', { class: 'hint' }, 'None yet.'),
            el('button', {
                class: 'btn block', style: 'margin-top:10px', onclick: async () => {
                    const f = await pickFile('image/*');
                    if (!f) return;
                    const name = safeName(f.name.replace(/\.[^.]+$/, '')).replace(/[.\s]+/g, '_') || `bg_${Date.now()}`;
                    try { await api.uploadSprite(`${a.folder}/backgrounds`, name, f); toast('Background added'); refresh(); } catch (e) { toast(e.message, 4000); }
                },
            }, 'Add a background'));

        // Other pictures, used by name in messages
        add(box, el('h3', {}, `Pictures for messages (${a.images.length})`),
            el('p', { class: 'hint' }, 'Messages can show these by name: {{img::name}} shows the picture, {{bg::name}} makes it the background. RisuAI cards use the same tags.'),
            a.images.length ? el('div', { class: 'sprite-grid' }, ...a.images.map(im => el('div', { class: 'sprite-tile' },
                el('img', { src: im.path, alt: '', loading: 'lazy' }), el('span', {}, im.name),
                el('button', { class: 'icon-btn', 'aria-label': `Delete ${im.name}`, onclick: async (ev) => { if (!confirmTwice(ev.currentTarget, '✓')) return; await api.deleteUserImage(im.path); refresh(); } }, icon(ICONS.trash))))) : el('p', { class: 'hint' }, 'None yet.'),
            el('button', {
                class: 'btn block', style: 'margin-top:10px', onclick: async () => {
                    const f = await pickFile('image/*');
                    if (!f) return;
                    const name = safeName(f.name.replace(/\.[^.]+$/, '')).replace(/\s+/g, '_') || `img_${Date.now()}`;
                    const fmt = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
                    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
                    try { await api.uploadImage(b64, fmt, char.name, name); toast('Picture added'); refresh(); } catch (e) { toast(e.message, 4000); }
                },
            }, 'Add a picture'));
    }

    return { hub, characterEditor, editExisting, groupEditor, lorebooks, lorebookFor, lorebookEditor, presets, presetEditor, regexManager, picturesFor, bookFromCard };
}
