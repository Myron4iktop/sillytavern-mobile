// Thin client for the SillyTavern server API (same origin).

let csrfToken = null;

async function token() {
    if (csrfToken) return csrfToken;
    const r = await fetch('/csrf-token');
    csrfToken = (await r.json()).token;
    return csrfToken;
}

export async function headers(json = true) {
    const h = { 'X-CSRF-Token': await token() };
    if (json) h['Content-Type'] = 'application/json';
    return h;
}

export async function post(url, body = {}, { raw = false, signal } = {}) {
    const r = await fetch(url, {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify(body),
        signal,
        cache: 'no-cache',
    });
    if (raw) return r;
    if (!r.ok) {
        let detail = '';
        try { detail = await r.text(); } catch { /* ignore */ }
        throw new Error(`${url} failed (${r.status})${detail ? ': ' + detail.slice(0, 200) : ''}`);
    }
    const text = await r.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { return text; }
}

export async function upload(url, formData) {
    const r = await fetch(url, { method: 'POST', headers: await headers(false), body: formData });
    if (!r.ok) throw new Error(`${url} failed (${r.status}): ${(await r.text()).slice(0, 200)}`);
    const t = await r.text();
    try { return JSON.parse(t); } catch { return t; }
}

// ---- Settings -------------------------------------------------------------

export async function loadSettings() {
    const data = await post('/api/settings/get');
    const settings = typeof data.settings === 'string' ? JSON.parse(data.settings) : (data.settings || {});
    const presets = (data.openai_setting_names || []).map((name, i) => {
        let preset = {};
        try { preset = JSON.parse(data.openai_settings[i]); } catch { /* ignore */ }
        return { name, preset };
    });
    return { settings, presets, worldNames: data.world_names || [] };
}

let saveChain = Promise.resolve();
export function saveSettings(settings) {
    // Serialise saves so an older snapshot never lands after a newer one.
    saveChain = saveChain.then(() => post('/api/settings/save', settings)).catch(e => console.error(e));
    return saveChain;
}

export async function savePreset(name, preset) {
    return post('/api/presets/save', { apiId: 'openai', name, preset });
}

// ---- Secrets --------------------------------------------------------------

export const SECRET = { openrouter: 'api_key_openrouter', custom: 'api_key_custom' };

export async function secretState() {
    return (await post('/api/secrets/read')) || {};
}

export async function writeSecret(key, value) {
    return post('/api/secrets/write', { key, value, label: 'Mobile' });
}

// ---- Characters -----------------------------------------------------------

export async function listCharacters() {
    const list = await post('/api/characters/all');
    return Array.isArray(list) ? list : [];
}

export async function getCharacter(avatar) {
    return post('/api/characters/get', { avatar_url: avatar });
}

export async function importCharacter(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const fd = new FormData();
    fd.append('avatar', file);
    fd.append('file_type', ext);
    const res = await upload('/api/characters/import', fd);
    if (!res || res.error) throw new Error(`Could not import ${file.name}. Supported: PNG, JSON, YAML, CHARX, BYAF cards.`);
    return res.file_name;
}

export async function deleteCharacter(avatar, deleteChats = true) {
    return post('/api/characters/delete', { avatar_url: avatar, delete_chats: deleteChats });
}

export async function setCharacterChat(avatar, chat) {
    return post('/api/characters/merge-attributes', { avatar, chat }, { raw: true });
}

/** Merges changed fields into the card (SillyTavern validates it as a V2 card). */
export async function updateCharacter(avatar, update) {
    const r = await post('/api/characters/merge-attributes', { avatar, ...update }, { raw: true });
    if (!r.ok) {
        let msg = '';
        try { msg = (await r.json()).message || ''; } catch { try { msg = await r.text(); } catch { /* ignore */ } }
        throw new Error('Saving failed' + (msg ? `: ${String(msg).slice(0, 160)}` : ''));
    }
}

export async function changeCharacterPicture(avatar, file) {
    const fd = new FormData();
    fd.append('avatar', file);
    fd.append('avatar_url', avatar);
    await upload('/api/characters/edit-avatar', fd);
}

/** Returns the card as a Blob: 'png' (picture with the card inside) or 'json'. */
export async function exportCharacter(avatar, format) {
    const r = await post('/api/characters/export', { avatar_url: avatar, format }, { raw: true });
    if (!r.ok) throw new Error(`Export failed (${r.status})`);
    return r.blob();
}

export function avatarThumb(avatar) {
    return `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}`;
}

export function avatarFull(avatar) {
    return `/characters/${encodeURIComponent(avatar)}`;
}

export function personaThumb(file) {
    return `/thumbnail?type=persona&file=${encodeURIComponent(file)}`;
}

// ---- Chats ----------------------------------------------------------------

export async function listChats(avatar) {
    const res = await post('/api/characters/chats', { avatar_url: avatar });
    if (!Array.isArray(res)) return [];
    return res;
}

export async function getChat(char, fileName) {
    const res = await post('/api/chats/get', {
        ch_name: char.name,
        file_name: fileName.replace(/\.jsonl$/, ''),
        avatar_url: char.avatar,
    });
    return Array.isArray(res) ? res : [];
}

export async function saveChat(char, fileName, header, messages, force = false) {
    const r = await post('/api/chats/save', {
        ch_name: char.name,
        file_name: fileName.replace(/\.jsonl$/, ''),
        chat: [header, ...messages],
        avatar_url: char.avatar,
        force,
    }, { raw: true });
    if (!r.ok) {
        let data = {};
        try { data = await r.json(); } catch { /* ignore */ }
        const err = new Error(data.error === 'integrity' ? 'integrity' : `Saving chat failed (${r.status})`);
        err.integrity = data.error === 'integrity';
        throw err;
    }
}

export async function importChat(char, userName, file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext !== 'jsonl' && ext !== 'json') throw new Error(`${file.name}: choose a .jsonl (SillyTavern) or .json chat file.`);
    const fd = new FormData();
    fd.append('avatar', file);
    fd.append('file_type', ext);
    fd.append('avatar_url', char.avatar);
    fd.append('character_name', char.name);
    fd.append('user_name', userName);
    const res = await upload('/api/chats/import', fd);
    if (!res || res.error || !Array.isArray(res.fileNames) || !res.fileNames.length) {
        throw new Error(`${file.name} isn't a chat format SillyTavern recognises.`);
    }
    return res.fileNames;
}

export async function exportChat(char, fileName, format = 'jsonl') {
    const file = fileName.endsWith('.jsonl') ? fileName : `${fileName}.jsonl`;
    const res = await post('/api/chats/export', {
        file, avatar_url: char.avatar, format, is_group: false,
        exportfilename: file.replace(/\.jsonl$/, format === 'txt' ? '.txt' : '.jsonl'),
    });
    if (typeof res?.result !== 'string') throw new Error(res?.message || 'Export failed');
    return res.result;
}

/**
 * The providers OpenRouter can route a model to, straight from OpenRouter's public model data.
 * Returns [{ tag, name, quantization, context, priceIn, priceOut, maxOut }].
 */
export async function openRouterEndpoints(modelId) {
    const [author, ...rest] = String(modelId).split('/');
    if (!author || !rest.length) throw new Error('This model ID has no provider list.');
    const slug = rest.join('/').replace(/:.*$/, '');
    const r = await fetch(`https://openrouter.ai/api/v1/models/${encodeURIComponent(author)}/${slug.split('/').map(encodeURIComponent).join('/')}/endpoints`);
    if (!r.ok) throw new Error(`OpenRouter didn't return a provider list (${r.status}).`);
    const j = await r.json();
    const list = j?.data?.endpoints || [];
    return list.map(e => ({
        tag: e.tag || e.provider_slug || String(e.provider_name || '').toLowerCase(),
        name: e.provider_name || e.tag,
        quantization: e.quantization || 'unknown',
        context: e.context_length || null,
        priceIn: e.pricing ? Number(e.pricing.prompt) * 1e6 : null,
        priceOut: e.pricing ? Number(e.pricing.completion) * 1e6 : null,
        maxOut: e.max_completion_tokens || null,
    })).filter(e => e.tag);
}

/** Saves an image into SillyTavern's user images folder; returns its server path. */
export async function uploadImage(base64, format, folder, fileName) {
    const res = await post('/api/images/upload', { image: base64, format, ch_name: folder, filename: fileName });
    if (!res?.path) throw new Error('Could not save the picture');
    return res.path;
}

export async function deleteChat(char, fileName) {
    return post('/api/chats/delete', {
        chatfile: fileName.endsWith('.jsonl') ? fileName : `${fileName}.jsonl`,
        avatar_url: char.avatar,
    }, { raw: true });
}

export async function renameChat(char, oldName, newName) {
    return post('/api/chats/rename', {
        avatar_url: char.avatar,
        original_file: oldName.endsWith('.jsonl') ? oldName : `${oldName}.jsonl`,
        renamed_file: newName.endsWith('.jsonl') ? newName : `${newName}.jsonl`,
        is_group: false,
    });
}

// ---- Personas -------------------------------------------------------------

export async function listPersonaAvatars() {
    const res = await post('/api/avatars/get');
    return Array.isArray(res) ? res : [];
}

export async function uploadPersonaAvatar(fileOrBlob, overwriteName) {
    const fd = new FormData();
    fd.append('avatar', fileOrBlob, 'avatar.png');
    if (overwriteName) fd.append('overwrite_name', overwriteName);
    const res = await upload('/api/avatars/upload', fd);
    return res.path;
}

// ---- World info -----------------------------------------------------------

export async function getWorld(name) {
    try { return await post('/api/worldinfo/get', { name }); } catch { return null; }
}

export async function listWorlds() {
    const res = await post('/api/worldinfo/list');
    return Array.isArray(res) ? res : [];
}

export async function saveWorld(name, data) {
    return post('/api/worldinfo/edit', { name, data });
}

export async function deleteWorld(name) {
    return post('/api/worldinfo/delete', { name });
}

/** Imports a lorebook file; `converted` (optional) is ready-made SillyTavern JSON. Returns its name. */
export async function importWorld(file, converted) {
    const fd = new FormData();
    fd.append('avatar', file);
    if (converted) fd.append('convertedData', JSON.stringify(converted));
    const res = await upload('/api/worldinfo/import', fd);
    if (!res?.name) throw new Error(`${file.name} isn't a lorebook SillyTavern recognises.`);
    return res.name;
}

// ---- Presets --------------------------------------------------------------

export async function deletePreset(name) {
    return post('/api/presets/delete', { apiId: 'openai', name });
}

// ---- New characters -------------------------------------------------------

/** Creates a character from editor fields; returns its avatar file name (e.g. "Name.png"). */
export async function createCharacter(fields, picture) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) {
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) v.forEach(x => fd.append(k, x));
        else fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    if (picture) fd.append('avatar', picture);
    const r = await fetch('/api/characters/create', { method: 'POST', headers: await headers(false), body: fd });
    if (!r.ok) throw new Error(`Could not create the character (${r.status})`);
    return (await r.text()).trim();
}

// ---- Sprites and pictures -------------------------------------------------

export async function uploadSprite(folder, label, file, spriteName) {
    const fd = new FormData();
    fd.append('name', folder);
    fd.append('label', label);
    if (spriteName) fd.append('spriteName', spriteName);
    fd.append('avatar', file);
    return upload('/api/sprites/upload', fd);
}

export async function uploadSpriteZip(folder, file) {
    const fd = new FormData();
    fd.append('name', folder);
    fd.append('avatar', file);
    return upload('/api/sprites/upload-zip', fd);
}

export async function deleteSprite(folder, spriteName) {
    return post('/api/sprites/delete', { name: folder, label: spriteName, spriteName });
}

export async function deleteUserImage(path) {
    return post('/api/images/delete', { path: String(path).replace(/^\//, '').split('/').map(decodeURIComponent).join('/') });
}

// ---- Groups ---------------------------------------------------------------

export async function listGroups() {
    const res = await post('/api/groups/all');
    return Array.isArray(res) ? res : [];
}

export async function createGroup(group) {
    return post('/api/groups/create', group);
}

export async function saveGroup(group) {
    const { date_added, create_date, date_last_chat, chat_size, ...clean } = group;
    return post('/api/groups/edit', clean);
}

export async function deleteGroup(id) {
    return post('/api/groups/delete', { id });
}

export async function getGroupChat(id) {
    const res = await post('/api/chats/group/get', { id });
    return Array.isArray(res) ? res : [];
}

export async function saveGroupChat(id, header, messages, force = false) {
    const r = await post('/api/chats/group/save', { id, chat: [header, ...messages], force }, { raw: true });
    if (!r.ok) {
        let data = {};
        try { data = await r.json(); } catch { /* ignore */ }
        const err = new Error(data.error === 'integrity' ? 'integrity' : `Saving chat failed (${r.status})`);
        err.integrity = data.error === 'integrity';
        throw err;
    }
}

export async function deleteGroupChat(id) {
    return post('/api/chats/group/delete', { id }, { raw: true });
}

export async function groupChatInfo(id) {
    try { return await post('/api/chats/group/info', { id }); } catch { return null; }
}

export async function renameGroupChat(oldName, newName) {
    return post('/api/chats/rename', {
        original_file: oldName.endsWith('.jsonl') ? oldName : `${oldName}.jsonl`,
        renamed_file: newName.endsWith('.jsonl') ? newName : `${newName}.jsonl`,
        is_group: true,
    });
}

export async function exportGroupChat(fileName, format = 'jsonl') {
    const file = fileName.endsWith('.jsonl') ? fileName : `${fileName}.jsonl`;
    const res = await post('/api/chats/export', {
        file, format, is_group: true,
        exportfilename: file.replace(/\.jsonl$/, format === 'txt' ? '.txt' : '.jsonl'),
    });
    if (typeof res?.result !== 'string') throw new Error(res?.message || 'Export failed');
    return res.result;
}

// ---- Backup ---------------------------------------------------------------

/** Downloads SillyTavern's own full-data backup (a .zip of the user folder, without API keys). */
export async function downloadBackup() {
    const me = await fetch('/api/users/me', { headers: await headers() }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const handle = me?.handle || 'default-user';
    const r = await post('/api/users/backup', { handle }, { raw: true });
    if (!r.ok) throw new Error(`Backup failed (${r.status})`);
    return r.blob();
}

// ---- Models / generation --------------------------------------------------

export async function listModels(conn) {
    const body = {
        chat_completion_source: conn.source,
        custom_url: conn.customUrl,
    };
    const res = await post('/api/backends/chat-completions/status', body);
    if (res?.error) throw new Error(res.error?.message || 'Could not reach the provider. Check the URL and key.');
    const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
    return list.map(m => ({
        id: m.id,
        name: m.name || m.id,
        context: m.context_length || null,
        price: m.pricing ? Number(m.pricing.prompt) * 1e6 : null,
        // true / false when the provider says, null when it doesn't (most OpenAI-compatible APIs).
        vision: Array.isArray(m.architecture?.input_modalities) ? m.architecture.input_modalities.includes('image')
            : Array.isArray(m.input_modalities) ? m.input_modalities.includes('image')
                : Array.isArray(m.capabilities) ? m.capabilities.includes('vision')
                    : (typeof m.capabilities?.vision === 'boolean' ? m.capabilities.vision : null),
    })).filter(m => m.id);
}

/**
 * Streams (or not) a chat completion. Calls onDelta({text, reasoning}) as tokens arrive.
 * Resolves to {text, reasoning}.
 */
export async function generate(body, { signal, onDelta } = {}) {
    const r = await fetch('/api/backends/chat-completions/generate', {
        method: 'POST',
        headers: await headers(),
        body: JSON.stringify(body),
        signal,
    });
    if (!body.stream) {
        const json = await r.json();
        if (json?.error) throw new Error(describeError(json));
        const choice = json?.choices?.[0];
        const text = choice?.message?.content ?? choice?.text ?? '';
        const reasoning = choice?.message?.reasoning ?? choice?.message?.reasoning_content ?? '';
        if (!text && !reasoning) throw new Error('The model returned an empty reply.');
        return { text, reasoning };
    }
    if (!r.ok || !r.body) {
        let t = '';
        try { t = await r.text(); } catch { /* ignore */ }
        let parsed = null;
        try { parsed = JSON.parse(t); } catch { /* ignore */ }
        throw new Error(parsed ? describeError(parsed) : `Generation failed (${r.status}) ${t.slice(0, 200)}`);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let text = '';
    let reasoning = '';
    let firstChunk = true;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        if (firstChunk && !buf.trimStart().startsWith('data:') && !buf.trimStart().startsWith(':') && buf.trim().startsWith('{')) {
            // Upstream returned a plain JSON error instead of a stream.
            firstChunk = false;
        }
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
            const l = line.trim();
            if (!l.startsWith('data:')) continue;
            const data = l.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let j;
            try { j = JSON.parse(data); } catch { continue; }
            if (j.error) throw new Error(describeError(j));
            const delta = j.choices?.[0]?.delta || {};
            const t = delta.content ?? j.choices?.[0]?.text ?? '';
            const rs = delta.reasoning ?? delta.reasoning_content ?? '';
            if (t) text += t;
            if (rs) reasoning += rs;
            if (t || rs) onDelta?.({ text, reasoning });
        }
    }
    const tail = buf.trim();
    if (!text && !reasoning && tail.startsWith('{')) {
        try { throw new Error(describeError(JSON.parse(tail))); } catch (e) { if (e instanceof Error && e.message) throw e; }
    }
    return { text, reasoning };
}

function describeError(j) {
    const e = j?.error;
    if (typeof e === 'string') return e;
    const msg = e?.message || j?.message || 'Unknown error';
    if (j?.quota_error) return 'Your API quota is used up: ' + msg;
    return `The provider returned an error: ${msg}`;
}
