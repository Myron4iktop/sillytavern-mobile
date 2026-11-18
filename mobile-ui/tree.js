// Chat tree: merges every saved chat of a character (and the alternative
// versions kept as swipes) into one tree. Nothing new is stored: branches are
// ordinary SillyTavern chat files, so the classic UI keeps working with them.

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

let nextId = 1;
function makeNode(parent, msg, text) {
    return {
        id: nextId++,
        parent,
        depth: parent ? parent.depth + 1 : -1,
        isUser: !!msg?.is_user,
        name: msg?.name || '',
        text: text ?? '',
        children: new Map(),
        on: [],      // where this node is the displayed message: { file, index, last }
        swipes: [],  // where this node is an alternative (swipe) of a message: { file, index, swipeId }
    };
}

/**
 * @param {{file: string, messages: object[], mtime?: number}[]} chats
 * @returns {{ root: object, nodes: object[] }}
 */
export function buildTree(chats) {
    nextId = 1;
    const root = makeNode(null, null, '');
    const child = (parent, msg, text) => {
        const key = (msg.is_user ? 'u:' : 'c:') + norm(text);
        let n = parent.children.get(key);
        if (!n) {
            n = makeNode(parent, msg, text);
            parent.children.set(key, n);
        }
        return n;
    };
    for (const chat of chats) {
        let cur = root;
        const msgs = chat.messages;
        msgs.forEach((m, index) => {
            if (m.is_system) return;
            // Alternatives that are not shown hang off the same parent as leaves
            // (or merge with a branch that continued from them).
            if (Array.isArray(m.swipes) && m.swipes.length > 1) {
                m.swipes.forEach((sw, swipeId) => {
                    if (swipeId === (m.swipe_id ?? 0) || norm(sw) === norm(m.mes)) return;
                    child(cur, m, sw).swipes.push({ file: chat.file, index, swipeId });
                });
            }
            cur = child(cur, m, m.mes);
            cur.on.push({ file: chat.file, index, last: index === msgs.length - 1, mtime: chat.mtime || 0 });
        });
    }
    const nodes = [];
    const walk = (n) => { if (n !== root) nodes.push(n); for (const c of n.children.values()) walk(c); };
    walk(root);
    return { root, nodes };
}

/**
 * Three or more unused alternatives (swipes nobody continued from) of the same message
 * collapse into one "stack" node, so a message with ten swipes takes one slot, not ten.
 * Alternatives that belong to the current chat are never hidden.
 */
export function groupAlternatives(root, isCurrent, min = 3) {
    const stacks = [];
    const visit = (n) => {
        const kids = [...n.children.entries()];
        const alts = kids.filter(([, c]) => !c.children.size && !c.on.length && !isCurrent(c));
        if (alts.length >= min) {
            const stack = {
                id: -(stacks.length + 1), isStack: true, parent: n, depth: n.depth + 1,
                isUser: alts[0][1].isUser, members: alts.map(([, c]) => c), children: new Map(), on: [], swipes: [],
            };
            for (const [k, c] of alts) { n.children.delete(k); c.hidden = true; }
            n.children.set('stack', stack);
            stacks.push(stack);
        }
        for (const c of n.children.values()) if (!c.isStack) visit(c);
    };
    visit(root);
    return stacks;
}

/** Simple tidy layout: leaves get consecutive columns, parents sit over their children. */
export function layoutTree(root) {
    let col = 0;
    let maxDepth = 0;
    const place = (n) => {
        const kids = [...n.children.values()];
        // Keep the longest branch straight down (like the trunk on Chub).
        kids.sort((a, b) => subtreeHeight(b) - subtreeHeight(a));
        // Short branches and stacks sit right next to the main line; big sub-branches go outward.
        const rest = kids.slice(1).sort((a, b) => subtreeHeight(a) - subtreeHeight(b));
        const left = rest.filter((_, i) => i % 2 === 1).reverse();
        const right = rest.filter((_, i) => i % 2 === 0);
        const ordered = kids.length ? [...left, kids[0], ...right] : [];
        n.ordered = ordered;
        if (!ordered.length) { n.x = col++; } else {
            ordered.forEach(place);
            if (ordered.length === 1) n.x = ordered[0].x;
            else n.x = (ordered[0].x + ordered[ordered.length - 1].x) / 2;
        }
        maxDepth = Math.max(maxDepth, n.depth);
    };
    const heights = new Map();
    function subtreeHeight(n) {
        if (heights.has(n)) return heights.get(n);
        let h = 0;
        for (const c of n.children.values()) h = Math.max(h, 1 + subtreeHeight(c));
        heights.set(n, h);
        return h;
    }
    place(root);
    return { cols: Math.max(col, 1), maxDepth };
}

/** Messages for a new chat that ends at `node` (with that version selected). */
export function pathMessages(node, chatsByFile) {
    if (node.on.length) {
        const ref = [...node.on].sort((a, b) => b.mtime - a.mtime)[0];
        return chatsByFile.get(ref.file).messages.slice(0, ref.index + 1).map(m => structuredClone(m));
    }
    const ref = node.swipes[0];
    const msgs = chatsByFile.get(ref.file).messages;
    const out = msgs.slice(0, ref.index + 1).map(m => structuredClone(m));
    const last = out[out.length - 1];
    last.swipe_id = ref.swipeId;
    last.mes = last.swipes[ref.swipeId];
    const info = last.swipe_info?.[ref.swipeId];
    last.extra = { ...(last.extra || {}), reasoning: info?.extra?.reasoning || '' };
    if (info?.send_date) last.send_date = info.send_date;
    return out;
}
