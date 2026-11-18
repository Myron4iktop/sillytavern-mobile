// Interactive messages.
//  1. Plain HTML controls (buttons, sliders, checkboxes, dropdowns, text fields) that the
//     model writes into a message become usable. Changes stay pending until confirmed;
//     confirming writes the new state into the message's own HTML so the model sees it.
//  2. Optional: ```html code blocks run as sandboxed mini-apps (scripts allowed, no network,
//     no access to the app). They talk back through st.choose() / st.save().

const CONTROL_SEL = 'button, input, select, textarea';
const CONTROL_RX = /<(button|input|select|textarea)\b[^>]*>/gi;

// ---------------------------------------------------------------- labels

function textOf(n) { return (n?.textContent || '').replace(/\s+/g, ' ').trim(); }

export function controlLabel(c) {
    const own = c.getAttribute('aria-label') || c.getAttribute('title') || c.getAttribute('name');
    if (c.id) {
        const lab = c.ownerDocument.querySelector(`label[for="${CSS.escape(c.id)}"]`);
        if (lab && textOf(lab)) return textOf(lab);
    }
    const wrapLabel = c.closest('label');
    if (wrapLabel) {
        const clone = wrapLabel.cloneNode(true);
        clone.querySelectorAll(`${CONTROL_SEL}, output, .range-val`).forEach(x => x.remove());
        if (textOf(clone)) return textOf(clone);
    }
    if (own) return own;
    // Nearest text before the control inside its parent.
    let p = c.previousSibling;
    for (let n = 0; p && n < 4; p = p.previousSibling, n++) {
        const t = textOf(p).replace(/[:：]\s*$/, '');
        if (t) return t.slice(-60);
    }
    return c.tagName === 'SELECT' ? 'Choice' : c.type === 'range' ? 'Slider' : 'Field';
}

const bare = (t) => t.replace(/^[\[(【]\s*/, '').replace(/\s*[\])】]$/, '');

function describe(c) {
    if (c.tagName === 'BUTTON' || ['button', 'submit'].includes(c.type)) return bare(textOf(c)) || c.value || 'Button';
    const label = controlLabel(c);
    if (c.type === 'range') return `${label}: ${c.value}${c.max ? ` (${c.min || 0}–${c.max})` : ''}`;
    if (c.type === 'checkbox') return `${label}: ${c.checked ? 'on' : 'off'}`;
    if (c.type === 'radio') return `${label}: ${textOf(c.closest('label')) || c.value}`;
    if (c.tagName === 'SELECT') return `${label}: ${textOf(c.selectedOptions[0]) || c.value}`;
    return `${label}: “${c.value}”`;
}

// ---------------------------------------------------------------- source rewriting

function setAttr(tag, name, value) {
    // Remove any existing occurrence, then add the new one before the closing ">".
    const rx = new RegExp(`\\s${name}(\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]*))?`, 'gi');
    let t = tag.replace(rx, '');
    if (value === null || value === false) return t;
    const attr = value === true ? ` ${name}` : ` ${name}="${String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
    return t.replace(/\s*\/?>$/, (end) => attr + end);
}

/**
 * Writes the current state of the rendered controls back into the message source.
 * Controls are matched by order: the n-th control in the page is the n-th control tag
 * in the source (Markdown never creates controls, so the order is the same).
 */
export function writeStateToSource(source, controls) {
    const tags = [...source.matchAll(CONTROL_RX)];
    if (tags.length !== controls.length) return null;
    let out = '';
    let pos = 0;
    tags.forEach((m, k) => {
        const c = controls[k];
        let tag = m[0];
        let start = m.index;
        let end = m.index + tag.length;
        if (c.tagName === 'BUTTON' || c.type === 'button' || c.type === 'submit') {
            const chosen = c.dataset.chosen === 'true';
            tag = setAttr(setAttr(tag, 'data-chosen', chosen ? 'true' : null), 'aria-pressed', chosen ? 'true' : null);
        } else if (c.type === 'checkbox' || c.type === 'radio') {
            tag = setAttr(tag, 'checked', c.checked);
        } else if (c.tagName === 'INPUT') {
            tag = setAttr(tag, 'value', c.value);
        }
        out += source.slice(pos, start) + tag;
        pos = end;
        if (c.tagName === 'SELECT') {
            const close = source.toLowerCase().indexOf('</select>', end);
            if (close > 0) {
                let n = -1;
                const inner = source.slice(end, close).replace(/<option\b[^>]*>/gi, (o) => {
                    n++;
                    return setAttr(o, 'selected', n === c.selectedIndex);
                });
                out += inner;
                pos = close;
            }
        } else if (c.tagName === 'TEXTAREA') {
            const close = source.toLowerCase().indexOf('</textarea>', end);
            if (close > 0) {
                out += c.value.replace(/</g, '&lt;');
                pos = close;
            }
        }
    });
    return out + source.slice(pos);
}

// ---------------------------------------------------------------- wiring

/**
 * Makes controls inside a rendered message usable.
 * @param {HTMLElement} body rendered message body
 * @param {object} hooks { onChange(changes: string[]), isBusy() }
 */
export function wireControls(body, hooks) {
    const controls = [...body.querySelectorAll(CONTROL_SEL)];
    if (!controls.length) return null;
    body.classList.add('interactive');
    const initial = new Map(controls.map(c => [c, snapshot(c)]));
    const changed = () => controls.filter(c => snapshot(c) !== initial.get(c)).map(describe);
    const notify = () => hooks.onChange(changed());

    for (const c of controls) {
        c.removeAttribute('disabled');
        if (c.tagName === 'BUTTON' || c.type === 'button' || c.type === 'submit') {
            c.type = 'button';
            c.addEventListener('click', (e) => {
                e.preventDefault(); e.stopPropagation();
                if (hooks.isBusy()) return;
                const on = c.dataset.chosen !== 'true';
                // Buttons that share a parent behave as one group: one choice at a time.
                for (const sib of controls) {
                    if (sib !== c && sib.tagName === 'BUTTON' && sib.parentElement === c.parentElement) delete sib.dataset.chosen;
                }
                if (on) c.dataset.chosen = 'true'; else delete c.dataset.chosen;
                notify();
            });
        } else {
            const ev = (c.type === 'range' || c.tagName === 'TEXTAREA' || ['text', 'number', 'password', 'search', 'email', 'tel'].includes(c.type)) ? 'input' : 'change';
            c.addEventListener(ev, () => { showValue(c); notify(); });
            c.addEventListener('click', (e) => e.stopPropagation());
            if (c.type === 'range') showValue(c);
        }
    }
    return { controls };
}

function snapshot(c) {
    if (c.tagName === 'BUTTON' || c.type === 'button' || c.type === 'submit') return String(c.dataset.chosen === 'true');
    if (c.type === 'checkbox' || c.type === 'radio') return String(c.checked);
    if (c.tagName === 'SELECT') return String(c.selectedIndex);
    return c.value;
}

/** Sliders get a live number next to them unless the model already shows one. */
function showValue(c) {
    if (c.type !== 'range') return;
    let out = c.nextElementSibling?.classList?.contains('range-val') ? c.nextElementSibling : null;
    if (!out) {
        out = document.createElement('output');
        out.className = 'range-val';
        c.after(out);
    }
    out.textContent = c.value;
    // Keep model-written <output for="id"> or [data-for] displays in sync too.
    if (c.id) c.closest('.msg-body')?.querySelectorAll(`output[for="${CSS.escape(c.id)}"], [data-for="${CSS.escape(c.id)}"]`).forEach(o => { o.textContent = c.value; });
}

// ---------------------------------------------------------------- compact form for older messages

/** Turns a message's HTML into short text: labels, values and choices only. */
export function compactHtml(source) {
    if (!/<[a-z][\s\S]*>/i.test(source)) return source;
    const tpl = document.createElement('template');
    tpl.innerHTML = source;
    const root = tpl.content;
    root.querySelectorAll('style, script').forEach(n => n.remove());
    root.querySelectorAll(CONTROL_SEL).forEach((c) => {
        let t;
        if (c.tagName === 'BUTTON' || c.type === 'button' || c.type === 'submit') {
            t = `[button: ${bare(textOf(c)) || c.value}${c.getAttribute('data-chosen') === 'true' ? ' (chosen)' : ''}]`;
        } else if (c.type === 'range') {
            t = `[slider ${controlLabel(c)}: ${c.getAttribute('value') ?? '?'}${c.max ? `/${c.max}` : ''}]`;
        } else if (c.type === 'checkbox' || c.type === 'radio') {
            t = `[${c.type} ${controlLabel(c)}: ${c.hasAttribute('checked') ? 'on' : 'off'}]`;
        } else if (c.tagName === 'SELECT') {
            const sel = [...c.querySelectorAll('option')].find(o => o.hasAttribute('selected')) || c.querySelector('option');
            t = `[choice ${controlLabel(c)}: ${textOf(sel)}]`;
        } else {
            t = `[field ${controlLabel(c)}: ${c.getAttribute('value') || textOf(c)}]`;
        }
        // A label that only wraps this control is replaced as a whole, so its text isn't repeated.
        const lab = c.closest('label');
        const target = lab && lab.querySelectorAll(CONTROL_SEL).length === 1 ? lab : c;
        target.replaceWith(document.createTextNode(` ${t} `));
    });
    const blockTags = 'div,p,li,tr,h1,h2,h3,h4,h5,h6,section,article,header,footer,br,hr,table,ul,ol';
    root.querySelectorAll(blockTags).forEach(n => n.append(document.createTextNode('\n')));
    return textOf2(root);
}

function textOf2(root) {
    return (root.textContent || '')
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// ---------------------------------------------------------------- sandboxed apps

const FENCE_RX = /```html[^\n]*\n([\s\S]*?)```/gi;
const STATE_RX = /\n?<script type="application\/json" id="st-state">[\s\S]*?<\/script>\n?/i;

/** Sandboxed iframe documents can't reach the network or the app. */
function appDocument(code) {
    const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";
    const bridge = `<script>(function(){
  var el=document.getElementById('st-state');var s=null;try{s=el?JSON.parse(el.textContent):null}catch(e){}
  window.st={state:s,
    choose:function(text){parent.postMessage({stm:'choose',text:String(text)},'*')},
    save:function(state){window.st.state=state;parent.postMessage({stm:'save',state:state},'*')}};
  function h(){var b=document.body;if(!b)return;parent.postMessage({stm:'height',h:Math.ceil(b.getBoundingClientRect().height)},'*')}
  addEventListener('load',function(){h();new ResizeObserver(h).observe(document.body)});
  addEventListener('error',function(e){parent.postMessage({stm:'error',text:String(e.message)},'*')});
})();<\/script>`;
    const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{color-scheme:dark}html,body{margin:0;background:transparent;color:#ede9f3;font:15px system-ui,sans-serif;overflow:hidden;height:auto}body{display:flow-root}</style>`;
    // Put the state element and bridge in front of the model's code so st.state is ready.
    const stateEl = (code.match(STATE_RX) || [''])[0];
    const body = code.replace(STATE_RX, '');
    return `<!doctype html><html><head>${head}${stateEl}${bridge}</head><body>${body}</body></html>`;
}

/**
 * Replaces rendered ```html code blocks with sandboxed apps.
 * @param {HTMLElement} body rendered message body
 * @param {string} source message source
 * @param {object} hooks { onChoose(text, index), onSave(state, index), onError(text) }
 */
export function mountApps(body, source, hooks) {
    const blocks = [...source.matchAll(FENCE_RX)].map(m => m[1]);
    const rendered = [...body.querySelectorAll('pre > code')].filter(c => /(^|\s)(language-)?html(\s|$)/.test(c.className));
    if (!blocks.length || blocks.length !== rendered.length) return [];
    return rendered.map((codeEl, k) => {
        const frame = document.createElement('iframe');
        frame.className = 'st-app';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.setAttribute('title', 'Interactive message');
        frame.srcdoc = appDocument(blocks[k]);
        const onMsg = (e) => {
            if (e.source !== frame.contentWindow || !e.data || typeof e.data !== 'object') return;
            const d = e.data;
            if (d.stm === 'height') frame.style.height = Math.min(Math.max(Number(d.h) || 0, 40), 2400) + 'px';
            else if (d.stm === 'choose') hooks.onChoose(String(d.text).slice(0, 500), k);
            else if (d.stm === 'save') hooks.onSave(d.state, k);
            else if (d.stm === 'error') hooks.onError(d.text);
        };
        window.addEventListener('message', onMsg);
        frame.addEventListener('stm-dispose', () => window.removeEventListener('message', onMsg));
        codeEl.parentElement.replaceWith(frame);
        return frame;
    });
}

/** Stores an app's saved state inside its own code block, so the model sees it too. */
export function writeAppState(source, index, state) {
    let k = -1;
    return source.replace(FENCE_RX, (whole, code) => {
        k++;
        if (k !== index) return whole;
        const json = JSON.stringify(state ?? null).replace(/</g, '\\u003c');
        const next = code.replace(STATE_RX, '\n').replace(/\s*$/, '') + `\n<script type="application/json" id="st-state">${json}</script>\n`;
        return whole.replace(code, () => next);
    });
}

export function hasApps(source) {
    return /```html[^\n]*\n[\s\S]*?```/i.test(source || '');
}
