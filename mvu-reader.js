// Read one explicit message from the active chat. Never evaluate card scripts,
// copy the MVU tree into the ledger or use a chat/global fallback.
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
const fold = text => String(text).normalize('NFKC').toLowerCase().trim();
const scalar = value => typeof value === 'boolean' || Number.isFinite(value)
    || (typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?%?$/.test(value.trim()));

export function mvuRows(data) {
    const rows = [];
    const seen = new Set();
    let budget = 12000, limited = false;
    function visit(value, path) {
        if (--budget < 0 || path.length > 16) { limited = true; return; }
        if (scalar(value)) {
            rows.push({ label: path.join(' › '), value: String(value) });
            return;
        }
        if (!value || typeof value !== 'object' || seen.has(value)) return;
        // Older MVU tuples are [current value, update instructions].
        if (Array.isArray(value) && value.length === 2 && typeof value[1] === 'string' && !scalar(value[1])) {
            visit(value[0], path);
            return;
        }
        seen.add(value);
        for (const key of Object.keys(value)) {
            if (budget <= 0) { limited = true; break; }
            if (!unsafe.has(key)) visit(value[key], [...path, key]);
        }
        seen.delete(value);
    }
    visit(data, []);
    return { rows, limited };
}

function messageReader(host) {
    if (typeof host.TavernHelper?.getVariables === 'function') return host.TavernHelper.getVariables.bind(host.TavernHelper);
    if (typeof host.Mvu?.getMvuData === 'function') return host.Mvu.getMvuData.bind(host.Mvu);
    return null;
}

export function readMvuMessage(host, messageId) {
    const read = messageReader(host);
    if (!read || !Number.isSafeInteger(messageId) || messageId < 0) return null;
    const result = read({ type: 'message', message_id: messageId });
    const data = result?.stat_data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return mvuRows(data);
}

export function bindMvuReader(panel, host, getSource) {
    const filter = panel.querySelector('input');
    const output = panel.querySelector('[role="status"]');
    const list = panel.querySelector('.tiandao-char-variable-list');
    let source, snapshot;
    function clear() {
        snapshot = null;
        output.textContent = '';
        list.replaceChildren();
    }
    function show() {
        if (!snapshot) return;
        const terms = fold(filter.value).split(/\s+/);
        const matches = snapshot.rows.filter(row => terms.every(term => fold(row.label).includes(term)));
        const prefix = '第 ' + source.id + ' 楼 · ';
        output.textContent = prefix + (matches.length ? matches.length + ' 项' : filter.value ? '没有匹配的数值' : '没有可显示的数值')
            + (matches.length > 100 ? '，先显示 100 项，可输入关键词缩小范围' : '')
            + (snapshot.limited ? '。变量过多或嵌套过深，部分未显示' : '');
        const doc = panel.ownerDocument;
        list.replaceChildren(...matches.slice(0, 100).map(({ label, value }) => {
            const row = doc.createElement('div');
            row.className = 'tiandao-char-variable-row';
            const key = doc.createElement('b'), current = doc.createElement('code');
            key.textContent = label;
            current.textContent = value;
            row.append(key, current);
            return row;
        }));
    }
    function refresh(force = false) {
        const next = getSource();
        const switched = source && (source.scope !== next.scope || source.chat !== next.chat);
        if (switched) {
            filter.value = '';
            panel.open = false;
        }
        panel.hidden = !next.visible || !messageReader(host);
        const changed = switched || source?.id !== next.id || source?.message !== next.message || source?.swipe !== next.swipe;
        source = next;
        if (panel.hidden || !panel.open) { clear(); return; }
        if (!force && !changed && snapshot) return;
        clear();
        try {
            snapshot = readMvuMessage(host, next.id);
            if (snapshot) show();
            else output.textContent = next.id < 0 ? '暂无可读取的回复。' : '第 ' + next.id + ' 楼未找到 MVU 变量，可在卡片更新后刷新。';
        } catch {
            output.textContent = '读取未成功，请确认酒馆助手和变量卡已就绪后刷新。';
        }
    }
    panel.addEventListener('toggle', () => refresh(true));
    panel.querySelector('button').addEventListener('click', () => refresh(true));
    filter.addEventListener('input', () => { refresh(); show(); });
    return refresh;
}
