// Parse one assistant reply. Nothing here reads a chat, runs markup, or changes a ledger.
const STATUS_LIMIT = 100_000;
const HIDDEN_SECTIONS = new Set(['thinking', 'think', 'reasoning', 'script', 'style', 'iframe',
    'template', 'code', 'pre', 'suwei_state', 'content', 'blockquote', 'chapter']);
const THINKING = new Set(['thinking', 'think', 'reasoning']);
const STATUS_FIELD = /^(好感[度值]?|心动值?|信任[度值]?|亲密度?|戒备[度值]?|警惕[度值]?|关系阶段|关系|体力值?|精力值?|体温|生命值?|健康值?|压力值?|专注度?|银两|声望|金钱|存款|金币|魔力值?|HP|MP)(?:\s*[:：=]\s*|\s+)/iu;
const EMOJI = /^(?:[❤♥💗💓💖💞💕💘💟🤍💙💚💛💜🖤🤎🧡🩷🩵🩶🤝]\uFE0F?\s*)+/u;
const RELATION = /^(?:好感|心动|信任|亲密|戒备|警惕|关系)/u;
const STAGE = /^(?:关系阶段|关系)$/u;
const VALID_STAGE = /^[\p{L}\p{M}·]{1,16}$/u;
const PLACEHOLDERS = new Set(['在场核心个体', '当前阶段', '入戏化身', '角色名', '人物名', '当前角色', '对方姓名']);

function statusName(s) {
    const name = String(s ?? '').normalize('NFC').trim();
    return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _·•‧.'’\-]{0,47}$/u.test(name) && !PLACEHOLDERS.has(name) ? name : '';
}

// A separator prevents deleting the story from joining two unrelated status fragments.
// Truncated hidden sections also stay hidden. No DOM or external HTML parser is required.
function visibleStatusText(raw) {
    const chunks = [];
    const tags = /<!--|<\/?([a-z][\w:-]*)\b[^<>]{0,2048}>/gi;
    let cursor = 0, hidden = '', depth = 0, offstage = false;
    for (let m; (m = tags.exec(raw));) {
        if (!hidden) chunks.push(raw.slice(cursor, m.index));
        if (m[0] === '<!--') {
            const end = raw.indexOf('-->', tags.lastIndex);
            tags.lastIndex = cursor = end < 0 ? raw.length : end + 3;
            continue;
        }
        cursor = tags.lastIndex;
        const tag = m[1].toLowerCase();
        const close = m[0][1] === '/';
        if (hidden) {
            if (tag === hidden) {
                if (close && --depth === 0) hidden = '';
                else if (!close && !m[0].endsWith('/>')) depth++;
            }
            continue;
        }
        if (close && THINKING.has(tag)) {
            // Some hosts omit the opening thought tag.
            chunks.length = 0;
            offstage = false;
        } else if (!close && (HIDDEN_SECTIONS.has(tag) || (tag === 'details' && /\bdata-suwei-state\b/i.test(m[0])))) {
            if (tag === 'content' || tag === 'blockquote') chunks.push('\n\u0001\n');
            if (tag === 'chapter') chunks.push('\n');
            if (!m[0].endsWith('/>')) { hidden = tag; depth = 1; }
        } else if (tag === 'details') {
            const title = !close && raw.slice(cursor, cursor + 512)
                .match(/^\s*<summary\b[^>]*>[^<]*(?:状态栏|状态面板|人物状态|角色状态)[^<]*<\/summary\s*>/i);
            if (close) chunks.push('\n【/状态栏】\n');
            else if (title) {
                chunks.push('\n【状态栏】\n');
                cursor += title[0].length;
                tags.lastIndex = cursor;
            } else if (!m[0].endsWith('/>')) { hidden = tag; depth = 1; }
        } else if (tag === 'offstage_director') {
            if (!close) offstage = true;
        } else if (/^status(?:[_-]?bar)?$/u.test(tag)) {
            chunks.push(close ? '\n【/状态栏】\n' : '\n【状态栏】\n');
        } else if (tag === 'br' || /^(?:div|p|li|tr|h[1-6])$/u.test(tag)) {
            chunks.push('\n');
        } else if (close && (tag === 'th' || tag === 'td')) chunks.push('｜');
    }
    if (!hidden) chunks.push(raw.slice(cursor));
    const text = chunks.join('').replace(/&(?:nbsp|#160);/gi, ' ').replace(/&gt;/gi, '>').replace(/&rarr;/gi, '→')
        .replace(/[\u200b\ufeff]/g, '').replaceAll('**', '').normalize('NFC');
    return { text, offstage };
}

function parseScene(parts) {
    const [date, clock, place, sky] = parts;
    const time = clock.replace('：', ':').padStart(5, '0');
    if (!/^(?:.{1,32}年.{1,5}月.{1,5}日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})$/u.test(date)
        || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !place || !sky) return null;
    return { date, time, place, sky };
}

function parsePresetRow(parts, avatar, offstage, notes, focus) {
    const lead = parts[0].match(/^([^:：]{1,110})[:：](.+)$/u);
    if (!lead) { notes.add('关系行缺少人物或冒号，已跳过。'); return []; }
    const pair = lead[1].split(/→|->|⇒/u).map(statusName);
    if (pair.length > 2 || pair.includes('')) { notes.add('关系行中的姓名不明确，已跳过。'); return []; }
    const [from, to = avatar] = pair;
    const rows = [];
    parts[0] = lead[2].trim();
    for (const part of parts) {
        const field = part.replace(EMOJI, '').match(/^(好感[度值]?|心动值?|信任[度值]?|戒备[度值]?|警惕[度值]?|亲密度?|关系阶段|关系)\s*[:：=]?\s*(.+)$/u);
        if (!field) {
            const personal = parseOrdinaryLine(part, [from, ''], []);
            if (personal?.rows.length && personal.rows.every(row => !RELATION.test(row.label))) rows.push(...personal.rows);
            else notes.add('有无法识别的状态字段，已略过。');
            continue;
        }
        if (!to) {
            notes.add(offstage ? '旁观模式只读指明双方的关系。' : '未指定入戏化身，已跳过省略对象的关系。');
            continue;
        }
        if (from === to) { notes.add('已跳过指向自己的关系。'); continue; }
        const label = field[1] === '关系' ? '关系阶段' : field[1];
        const value = field[2].trim().replace('％', '%').replace('−', '-');
        const valid = label === '关系阶段' ? VALID_STAGE.test(value) && !PLACEHOLDERS.has(value)
            : /^(?:待核|-?\d{1,10}(?:\.\d{1,5})?(?:%|点|\s*\/\s*\d{1,10})?)$/u.test(value);
        if (!valid) { notes.add('有数值或关系阶段格式不明确，已跳过。'); continue; }
        rows.push({ from, to, label, value: value.replace(/\s/g, '') });
    }
    if (rows.some(row => row.to) && pair.length === 1) {
        focus.add(from);
        notes.add(`没有箭头的关系按「角色 → ${avatar}」读取。`);
    }
    return rows;
}

// Generic bars require a roster match. A name on its own may label the next line,
// but a bare metric never implies the direction of a relationship.
function parseOrdinaryLine(line, scope, roster) {
    if (!line || line.length > 1600) return null;
    let s = line.replace(/^[|｜•·]+/u, '').trim().replace(/^(?:状态栏[:：]|\[状态栏\])\s*/u, '')
        .replace(/^(?:角色|人物|姓名|名字|角色名|人物名)\s*[:：]\s*/u, '').replace(/^[【\[]([^\]】]+)[】\]]/u, '$1 ');
    let [from, to] = scope || ['', ''];
    const name = roster.find(n => s.startsWith(n));
    if (name) {
        from = name;
        to = '';
        s = s.slice(name.length).trimStart();
        const arrow = s.match(/^(?:→|->|⇒|对)\s*/u);
        if (arrow) {
            s = s.slice(arrow[0].length);
            to = roster.find(n => s.startsWith(n));
            if (!to || to === from) return null;
            s = s.slice(to.length).trimStart().replace(/^的\s*/u, '');
        }
        s = s.replace(/^[:：|｜·]\s*/u, '');
    }
    const rows = [];
    while (s) {
        s = s.replace(EMOJI, '');
        const field = s.match(STATUS_FIELD);
        if (!field) return null;
        const label = field[1];
        s = s.slice(field[0].length);
        const val = s.match(STAGE.test(label) ? /^[\p{L}\p{M}·]{1,16}/u
            : /^(?:待核|[-−]?\d{1,10}(?:\.\d{1,5})?(?:\s*(?:\/\s*\d{1,10}|[%％]|两|枚|点|℃|°C))?)/u);
        if (!val || PLACEHOLDERS.has(val[0])) return null;
        s = s.slice(val[0].length);
        if (s && !/^[\s|｜,，、;；·。]/u.test(s)) return null;
        s = s.replace(/^[\s|｜,，、;；·。]+/u, '');
        rows.push({ from, to: RELATION.test(label) ? to : '', label: label === '关系' ? '关系阶段' : label,
            value: val[0].replace(/\s/g, '').replace('％', '%').replace('−', '-') });
    }
    return name || rows.length ? { scope: [from, to], rows } : null;
}

// Only continuous status lines along the outside edges are eligible. If explicit
// <content> tags exist, their entire contents are represented by the same boundary.
function edgeLines(text, roster) {
    const lines = text.replace(/(【\/?状态栏】|『[^『』\u0001]{1,1600}』)/gu, '\n$1\n').split('\n').map(s => s.trim()).filter(Boolean);
    // A labelled bar can contain other fields (time, location, mood). Keep its
    // boundaries intact, but still parse each line against the known field list.
    let open = -1;
    const bar = new Map();
    for (let i = 0; i < lines.length; i++) {
        if (lines[i] === '【状态栏】') open = i;
        else if (lines[i] === '\u0001') open = -1;
        else if (open >= 0 && lines[i] === '【/状态栏】') {
            bar.set(open, i);
            bar.set(i, open);
            open = -1;
        }
    }
    const isStatus = line => /^『[^『』]{1,1600}』$/u.test(line) || parseOrdinaryLine(line, null, roster);
    let start = 0, end = lines.length;
    while (start < end && (bar.has(start) || isStatus(lines[start]))) start = (bar.get(start) ?? start) + 1;
    while (end > start && (bar.has(end - 1) || isStatus(lines[end - 1]))) end = bar.get(end - 1) ?? end - 1;
    return [lines.slice(0, start), lines.slice(end)];
}

/** Read a single reply, preserving numeric strings (including "0") and explicit unknowns. */
export function readCharacterStatus(text, names = [], { avatar = '', offstage = false } = {}) {
    const empty = note => ({ rows: [], notes: note ? [note] : [], story: null });
    if (typeof text !== 'string' || !text) return empty();
    if (text.length > STATUS_LIMIT) return empty('正文过长，已跳过状态栏读取。');
    if (!/『|好感|心动|信任|关系|亲密|戒备|警惕|体力|体温|精力|生命|健康|压力|专注|银两|声望|金钱|存款|金币|魔力|HP|MP/i.test(text)) return empty();
    const source = visibleStatusText(text.replace(/\r\n?/g, '\n').replaceAll('\u0001', ''));
    if (/#\s*Status Block Sync Rules|【单焦点互动格式】|【多焦点\/群像\/配角旁观格式】/iu.test(source.text)) return empty('已忽略预设说明。');
    offstage = Boolean(offstage || source.offstage);
    avatar = offstage ? '' : statusName(avatar);
    const roster = [...new Set((Array.isArray(names) ? names : []).map(statusName).filter(Boolean))].sort((a, b) => b.length - a.length);
    const notes = new Set(), people = new Set(), records = new Map(), conflicts = new Set(), focus = new Set();
    let scene = null, preset = false;
    for (const lines of edgeLines(source.text, roster)) {
        let scope = null;
        for (const line of lines) {
            if (line.startsWith('『') && line.endsWith('』') && line.length <= 1602) {
                scope = null;
                const parts = line.slice(1, -1).split(/[|｜]/u).map(part => part.trim());
                if (parts.length === 4 && /^\d{1,2}[:：]\d{2}$/u.test(parts[1])) {
                    preset = true;
                    const next = parseScene(parts);
                    if (!next) { notes.add('场景日期、时间、地点或天气不完整。'); continue; }
                    if (scene && JSON.stringify(scene) !== JSON.stringify(next)) return empty('多个场景混在同一条回复中，已跳过。');
                    scene = next;
                } else if (/好感|心动|信任|戒备|警惕|亲密|关系阶段|关系[:：]/u.test(line)
                    || STATUS_FIELD.test(parts[0].replace(/^[^:：]+[:：]\s*/u, ''))) {
                    preset = true;
                    for (const row of parsePresetRow(parts, avatar, offstage, notes, focus)) store(row);
                }
            } else {
                const item = parseOrdinaryLine(line, scope, roster);
                scope = item?.scope || null;
                for (const row of item?.rows || []) store(row);
            }
        }
    }
    function store(row) {
        const { from, to, label, value } = row;
        if (!from || (!to && RELATION.test(label))) {
            notes.add('已跳过归属不明或缺少对象的关系。');
            return;
        }
        const key = JSON.stringify([from, to, label]);
        if (conflicts.has(key)) return;
        if (records.has(key) && records.get(key).value !== value) {
            records.delete(key);
            conflicts.add(key);
            notes.add('同一项有多个不同值，已跳过冲突项。');
        } else records.set(key, row);
    }
    const rows = [...records.values()];
    if (preset) {
        for (const { from, to } of rows) { people.add(from); if (to) people.add(to); }
        if (!people.size && scene && avatar && !notes.size) people.add(avatar);
        if (!rows.length) notes.add('本条没有可用的关系数值，不推断反向关系。');
    }
    // Explicit relationship arrows can span different scenes. Only a solo header
    // or a single focused interaction identifies the people the header describes.
    const focused = people.has(avatar) && (!rows.length || (people.size === 2 && focus.size === 1
        && rows.every(row => focus.has(row.from) && row.to === avatar)));
    const story = preset ? { scene, names: [...people], avatar: people.has(avatar) ? avatar : '', offstage, focused } : null;
    return { rows, story, notes: [...notes] };
}
