// Parse one assistant reply. Nothing here reads a chat, runs markup, or changes a ledger.
const STATUS_LIMIT = 100_000;
const HIDDEN_SECTIONS = new Set(['thinking', 'think', 'reasoning', 'private', 'script', 'style', 'iframe',
    'template', 'code', 'pre', 'suwei_state', 'content', 'blockquote', 'chapter']);
const THINKING = new Set(['thinking', 'think', 'reasoning']);
const RELATION = /(?:好感|心动|信任|信赖|亲密|戒备|警惕|敌意|亲近|爱意|依赖|忠诚|友好|厌恶|占有欲|羁绊)[度值]?|关系阶段|关系状态|关系|affection|favor(?:ability)?|trust|intimacy|rapport/iu;
const PERSONAL = /体力值?|精力值?|体温|生命值?|健康值?|压力值?|专注度?|银两|声望|金钱|存款|金币|魔力值?|HP|MP/iu;
const STATUS_HINT = new RegExp('『|SCENE_START|' + RELATION.source + '|' + PERSONAL.source, 'iu');
const STATUS_FIELD = new RegExp('^(' + RELATION.source + '|' + PERSONAL.source + ')', 'iu');
const STAGE = /^(?:关系阶段|关系状态|关系)$/u;
const EMOJI = /^(?:\p{Extended_Pictographic}\uFE0F?\s*)+/u;
const ARROW = /^(→|->|⇒|=>|➡️?|对|←|<-|⇐)\s*/u;
const PLAYER = /^(?:\{\{\s*user\s*\}\}|user\b|玩家|用户|你)/iu;
export const OBSERVER_NAMES = ['天道', '观测者', '观察者', '旁观者', '旁白', '导演', '读者', '观众', 'observer', 'spectator', 'narrator', 'reader'];
export const isObserverName = name => OBSERVER_NAMES.includes(String(name ?? '').trim().normalize('NFKC').toLowerCase());
const AUXILIARY = /^(?:心情|情绪|外观|服装|穿着|位置|地点|天气|时间|身份|年龄|身高|职业)\s*[:：=＝]\s*[^|｜]{1,80}$/u;
const RELATION_KEY = new RegExp('^(?:' + RELATION.source + ')|(?:' + RELATION.source + ')$', 'iu');
const HEADING_SUFFIX = new RegExp('的?(?:' + RELATION.source + '|态度|评价|数值|状态)$', 'iu');
export const isRelationshipField = key => RELATION_KEY.test(key);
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
            if (tag === 'content' || tag === 'blockquote' || tag === 'private') chunks.push('\n\u0001\n');
            if (tag === 'chapter') chunks.push('\n');
            if (!m[0].endsWith('/>')) { hidden = tag; depth = 1; }
        } else if (tag === 'details') {
            const title = !close && raw.slice(cursor, cursor + 512)
                .match(/^\s*<summary\b[^>]*>([^<]*(?:状态栏|状态面板|人物状态|角色状态)[^<]*)<\/summary\s*>/i);
            if (close) chunks.push('\n【/状态栏】\n');
            else if (title) {
                chunks.push('\n【状态栏】\n');
                const heading = title[1].replace(/状态栏|状态面板|人物状态|角色状态/u, '').replace(/^[\s·:：|｜-]+|[\s·:：|｜-]+$/gu, '');
                if (statusPerspective(heading, [], '')) chunks.push(heading + '\n');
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
    const text = chunks.join('').replace(/&(?:nbsp|#160);/gi, ' ').replace(/&gt;/gi, '>').replace(/&rarr;/gi, '→').replace(/&larr;/gi, '←')
        .replace(/[\u200b\ufeff]/g, '').replace(/\\[ \t]*\n/g, '\n').replaceAll('**', '').normalize('NFC');
    return { text, offstage };
}

export function hasDirectorTag(text) {
    return typeof text === 'string' && /<offstage_director\b/i.test(text)
        && visibleStatusText(text.slice(0, STATUS_LIMIT)).offstage;
}

function parseScene(parts) {
    const [date, clock, place, sky] = parts;
    const time = clock.replace('：', ':').padStart(5, '0');
    if (!/^(?:.{1,32}年.{1,5}月.{1,5}日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})$/u.test(date)
        || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !place || !sky) return null;
    return { date, time, place, sky };
}

function sceneHeader(line) {
    if (!line.startsWith('『') || !line.endsWith('』') || line.length > 1602) return;
    const parts = line.slice(1, -1).split(/[|｜]/u).map(part => part.trim());
    if (parts.length === 4 && /^\d{1,2}[:：]\d{2}$/u.test(parts[1])) return parseScene(parts);
}

// A card's scene block is separate from the preset's 『…』 rows. Consume only
// complete, visible blocks so that an unrelated field cannot end a status run.
function cardScenes(text) {
    const scenes = [];
    if (!/===SCENE_START===/iu.test(text)) return { text, scenes };
    const lines = text.split('\n');
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line === '\u0001') start = -1;
        if (/^\\?===SCENE_START===\\?$/iu.test(line)) start = i;
        if (start < 0 || !/^\\?===SCENE_END===\\?$/iu.test(line)) continue;
        const fields = new Map();
        for (const row of lines.slice(start + 1, i)) {
            const parts = row.match(/^\s*(时间|地点|天气|阶段|倒数|倒计时|人物)\s*[:：]\s*([^<>\u0000-\u001f]{1,1600})$/u);
            if (parts) fields.set(parts[1], parts[2].trim());
        }
        const stamp = fields.get('时间')?.match(/^((?:\d{4}年)?\d{1,2}月\d{1,2}日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:(?:星期|周)[一二三四五六日天]\s*)?([01]?\d|2[0-3])[:：]([0-5]\d)$/u);
        const place = fields.get('地点'), sky = fields.get('天气');
        if (stamp && place && sky) {
            const stage = fields.get('阶段'), countdown = fields.get('倒数') || fields.get('倒计时');
            const scene = { date: stamp[1], time: stamp[2].padStart(2, '0') + ':' + stamp[3], place, sky,
                ...(stage ? { stage } : {}), ...(countdown ? { countdown } : {}) };
            const names = (fields.get('人物') || '').split(/[、，,|｜]/u).map(statusName).filter(Boolean);
            scenes.push({ scene, names });
        }
        lines.fill('', start, i + 1);
        lines[start] = '【状态栏】【/状态栏】';
        start = -1;
    }
    return { text: lines.join('\n'), scenes };
}

function mergeScene(a, b) {
    if (!a) return b;
    const dateKey = date => date.replace(/[年/.]/gu, '-').replace('月', '-').replace(/日$/u, '').replace(/(^|-)0(?=\d)/gu, '$1');
    const left = dateKey(a.date), right = dateKey(b.date);
    const compatible = left === right || (/^\d{1,2}-\d{1,2}$/u.test(left) && right.endsWith('-' + left))
        || (/^\d{1,2}-\d{1,2}$/u.test(right) && left.endsWith('-' + right));
    if (!compatible || a.time !== b.time || a.place !== b.place || a.sky !== b.sky) return null;
    return { ...a, ...b, date: left.length > right.length ? a.date : b.date };
}

// A plain row requires a roster match. The delimited preset may supply a
// literal name. Synchronization still resolves both people by stable ID.
function readPerson(text, roster, avatar, preset) {
    const player = text.match(PLAYER)?.[0];
    const name = roster.find(n => text.startsWith(n));
    const token = player && (!name || player.length >= name.length) ? player : name;
    if (token) {
        // A known name can be the prefix of an untracked person (甲的母亲).
        const rest = text.slice(token.length);
        if (!rest || /^[\s:：|｜·]/u.test(rest) || ARROW.test(rest) || EMOJI.test(rest)
            || STATUS_FIELD.test(rest.replace(/^的\s*/u, ''))) {
            return { name: token === player ? avatar : name, length: token.length };
        }
        return null;
    }
    if (preset) {
        const literal = text.split(/[:：|｜]|→|->|⇒|=>|➡️?|对|←|<-|⇐/u, 1)[0].trimEnd();
        if (statusName(literal) && !STATUS_FIELD.test(literal)) return { name: literal, length: literal.length };
    }
    return null;
}

function readFields(s, owner, target, preset, perspective) {
    const rows = [];
    const reverse = !target && perspective.reverse;
    const from = reverse ? perspective.person : owner;
    const to = reverse ? owner : target || perspective.person;
    while (s) {
        s = s.replace(EMOJI, '');
        const field = s.match(STATUS_FIELD);
        if (!field) return null;
        const label = field[1];
        s = s.slice(label.length);
        const separator = s.match(/^(?:\s*[:：=＝]\s*|\s+)/u);
        if (separator) s = s.slice(separator[0].length);
        else if (!preset && STAGE.test(label)) return null;
        const val = s.match(STAGE.test(label) ? /^[\p{L}\p{M}·]{1,16}/u
            : /^(?:待核|[-−]?\d{1,10}(?:\.\d{1,5})?(?:\s*(?:\/\s*\d{1,10}|[%％]|两|枚|点|℃|°C))?)/u);
        if (!val || PLACEHOLDERS.has(val[0])) return null;
        s = s.slice(val[0].length).replace(/^\s*[（(]\s*[+\-−]\d{1,10}(?:\.\d{1,5})?[%％]?\s*[）)]/u, '');
        if (s && !/^[\s,，、;；·。]/u.test(s)) return null;
        s = s.replace(/^[\s,，、;；·。]+/u, '');
        const relation = RELATION.test(label);
        rows.push({ from: relation ? from : owner, to: relation ? to : '', label: label === '关系' ? '关系阶段' : label,
            value: val[0].replace(/\s/g, '').replace('％', '%').replace('−', '-') });
    }
    return rows;
}

// The named person owns the row. Only relationship fields inherit the
// current player as an omitted target. A written direction always wins.
function parseStatusLine(line, scope, roster, avatar, preset = false, perspective = { person: avatar }) {
    if (!line || line.length > 1600) return null;
    let s = line.replace(/^(?:[|｜•·]+|[-*+]\s+|#{1,6}\s+)/u, '').trim().replace(/^(?:状态栏[:：]|\[状态栏\])\s*/u, '')
        .replace(/^(?:角色|人物|姓名|名字|角色名|人物名)\s*[:：]\s*/u, '').replace(/^[【\[]([^\]】]+)[】\]]/u, '$1 ').trim();
    if (!ARROW.test(s)) s = s.replace(EMOJI, '');
    let [from, to] = scope || ['', ''];
    const owner = readPerson(s, roster, avatar, preset);
    if (owner) {
        if (!owner.name) return null;
        from = owner.name;
        to = '';
        s = s.slice(owner.length).trimStart();
        s = s.replace(/^[:：|｜·]\s*/u, '');
        if (s.startsWith('的') && STATUS_FIELD.test(s.slice(1))) s = s.slice(1);
    }
    const rows = [];
    const parts = s.split(/[|｜,，、;；]|[\/／](?!\s*\d)/u);
    for (let part of parts) {
        part = part.trim();
        if (!ARROW.test(part)) part = part.replace(EMOJI, '');
        if (!part || AUXILIARY.test(part)) continue;
        // A compact bar can start another person's row after a separator.
        if (rows.length && !STATUS_FIELD.test(part)) {
            const next = readPerson(part, roster, avatar, false);
            if (next && /^\s*[:：]/u.test(part.slice(next.length))) {
                if (!next.name) return null;
                from = next.name;
                to = '';
                part = part.slice(next.length).replace(/^\s*[:：]\s*/u, '');
            }
        }
        const arrow = part.match(ARROW);
        if (arrow) {
            if (!from) return null;
            part = part.slice(arrow[0].length);
            const other = readPerson(part, roster, avatar, preset);
            if (!other?.name || other.name === from) return null;
            to = other.name;
            if (['←', '<-', '⇐'].includes(arrow[1])) [from, to] = [to, from];
            part = part.slice(other.length).trimStart().replace(/^的\s*/u, '').replace(/^[:：·]\s*/u, '');
            if (!part) continue;
        }
        const fields = readFields(part, from, to, preset, perspective);
        if (fields) rows.push(...fields);
        else if (!preset && (!owner || !/^\S{1,16}\s*[:：=＝]/u.test(part))) return null;
    }
    return rows.length || (owner && (!s || to) && !preset) ? { scope: [from, to], rows } : null;
}

// A heading can make the named people in the following rows the targets.
// Unresolved perspectives deliberately disable the implicit player fallback.
function statusPerspective(line, roster, avatar) {
    if (line.length > 160 || !/(?:对|→|->)/u.test(line)) return null;
    const title = line.replace(/^(?:#{1,6}\s*|【|\[)/u, '').replace(/\s*[】\]:：]$/u, '').trim();
    const match = title.replace(HEADING_SUFFIX, '').trim().match(/^(.{1,48}?)\s*(?:对|→|->)\s*(.{1,48})$/u);
    if (!match) return null;
    const group = /^(?:各(?:个|位)?|所有|全体|其他|以下|众|每位)?(?:角色|人物|成员|NPC|人|他们|她们)$/iu;
    const reverse = group.test(match[2]);
    if (!reverse && !group.test(match[1])) return null;
    const ref = reverse ? match[1] : match[2];
    const who = readPerson(ref, roster, avatar, false);
    return { reverse, person: who?.length === ref.length ? who.name : '' };
}

// Expand only tables with a named-person column and recognized field headers.
// The resulting rows still pass the same edge, identity and value checks.
function statusTableRows(lines, roster, avatar) {
    const result = [];
    let headers, target;
    for (const line of lines) {
        if (line.length > 1600 || !/[|｜]/u.test(line)) {
            headers = undefined;
            result.push(line);
            continue;
        }
        const cells = line.replace(/^[|｜]|[|｜]$/gu, '').split(/[|｜]/u).map(cell => cell.trim());
        if (cells.length > 1 && /^(?:姓名|角色|人物|角色名|人物名|名字|NPC)$/iu.test(cells[0])) {
            target = cells.findIndex(cell => /^(?:对象|关系对象|目标|指向|对谁|to)$/iu.test(cell));
            headers = cells.slice(1).map(name => name.replace(EMOJI, '')).map(name =>
                name && name.match(STATUS_FIELD)?.[0] === name ? name : '');
            if (headers.some(Boolean)) continue;
        } else if (headers && cells.length === headers.length + 1) {
            if (cells.every(text => /^:?-{2,}:?$/u.test(text))) continue;
            if (cells[0]) {
                const parts = headers.flatMap((key, i) => key && cells[i + 1] ? [key + '：' + cells[i + 1]] : []);
                if (parts.length) {
                    const pair = target < 0 ? cells[0] : cells[0] + '→' + cells[target];
                    const entry = pair + '：' + parts.join('｜');
                    if (parseStatusLine(entry, null, roster, avatar)) result.push(entry);
                    continue;
                }
            }
        }
        headers = undefined;
        result.push(line);
    }
    return result;
}

// Plain fields must touch an outside edge. A second panel may be separated from
// that edge by an unrelated widget. Only reopen an explicitly delimited panel
// there, never free text or a name/field pair taken from the middle of the story.
function edgeLines(text, roster, avatar) {
    const lines = statusTableRows(text.replace(/(【\/?状态栏】|『[^『』\u0001]{1,1600}』)/gu, '\n$1\n')
        .split('\n').map(s => s.trim()).filter(Boolean), roster, avatar);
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
    const isStatus = line => /^『[^『』]{1,1600}』$/u.test(line) || AUXILIARY.test(line)
        || statusPerspective(line, roster, avatar) || parseStatusLine(line, null, roster, avatar)
        || (ARROW.test(line) && parseStatusLine(line, ['?', ''], roster, avatar));
    let start = 0, end = lines.length;
    while (start < end && (bar.has(start) || isStatus(lines[start]))) start = (bar.get(start) ?? start) + 1;
    while (end > start && (bar.has(end - 1) || isStatus(lines[end - 1]))) end = bar.get(end - 1) ?? end - 1;
    const panels = [lines.slice(0, start)];
    for (let i = start; i < end; i++) {
        if (lines[i] === '【状态栏】' && bar.has(i)) {
            panels.push(lines.slice(i, bar.get(i) + 1));
            i = bar.get(i);
        } else if (sceneHeader(lines[i])) {
            const first = i;
            while (i + 1 < end && /^『[^『』]{1,1600}』$/u.test(lines[i + 1])) i++;
            const heading = statusPerspective(lines[first - 1] || '', roster, avatar);
            panels.push(lines.slice(heading ? first - 1 : first, i + 1));
        }
    }
    panels.push(lines.slice(end));
    return panels;
}

/** Read a single reply, preserving numeric strings (including "0") and explicit unknowns. */
export function readCharacterStatus(text, names = [], { avatar = '', offstage = false, playerMode, onUnassigned } = {}) {
    const empty = note => ({ rows: [], notes: note ? [note] : [], story: null });
    if (typeof text !== 'string' || !text) return empty();
    if (text.length > STATUS_LIMIT) return empty('正文过长，已跳过状态栏读取。');
    if (!STATUS_HINT.test(text)) return empty();
    const source = visibleStatusText(text.replace(/\r\n?/g, '\n').replaceAll('\u0001', ''));
    if (/#\s*Status Block Sync Rules|【单焦点互动格式】|【多焦点\/群像\/配角旁观格式】/iu.test(source.text)) return empty('已忽略预设说明。');
    // A spectator's signature is not an implied target for the cast's scores.
    // Explicit in-story pairs and personal attributes are still readable.
    offstage = Boolean(offstage || playerMode === 'observer'
        || (playerMode !== 'player' && (source.offstage || isObserverName(avatar))));
    avatar = offstage ? '' : statusName(avatar);
    const roster = [...new Set([...(Array.isArray(names) ? names : []), avatar].map(statusName).filter(Boolean))].sort((a, b) => b.length - a.length);
    const notes = new Set(), people = new Set(), records = new Map(), conflicts = new Set(), focus = new Set();
    let scene = null, multipleScenes = false, preset = false;
    function addScene(next) {
        preset = true;
        if (!next) { notes.add('场景日期、时间、地点或天气不完整。'); return; }
        if (multipleScenes) return;
        scene = mergeScene(scene, next);
        if (!scene) {
            multipleScenes = true;
            notes.add('本条有多个场景，仅核对人物数值，不更新场景时间和地点。');
        }
    }
    const panels = cardScenes(source.text);
    for (const card of panels.scenes) {
        addScene(card.scene);
        for (const name of card.names) if (roster.includes(name)) people.add(name);
    }
    for (const lines of edgeLines(panels.text, roster, avatar)) {
        let scope = null, perspective;
        for (const line of lines) {
            if (AUXILIARY.test(line)) continue;
            const title = statusPerspective(line, roster, avatar);
            if (title || line === '【状态栏】' || line === '【/状态栏】') {
                perspective = title || undefined;
                scope = null;
                continue;
            }
            if (line.startsWith('『') && line.endsWith('』') && line.length <= 1602) {
                scope = null;
                const next = sceneHeader(line);
                if (next !== undefined) {
                    addScene(next);
                } else {
                    const item = parseStatusLine(line.slice(1, -1), null, roster, avatar, true, perspective);
                    if (!item) continue;
                    preset = true;
                    for (const row of item.rows) store(row);
                    if (!perspective && !item.scope[1] && item.rows.some(row => row.to && row.to !== row.from)) {
                        focus.add(item.scope[0]);
                        notes.add('没有箭头的关系按「角色 → ' + avatar + '」读取。');
                    }
                }
            } else {
                const item = parseStatusLine(line, scope, roster, avatar, false, perspective);
                scope = item?.scope || null;
                for (const row of item?.rows || []) store(row);
            }
        }
    }
    function store(row) {
        const { from, to, label, value } = row;
        if (!from || from === to || (!to && RELATION.test(label))) {
            if (from && !to && RELATION.test(label)) onUnassigned?.(row);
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
    const focused = people.has(avatar) && ((!rows.length && people.size === 1) || (people.size === 2 && focus.size === 1
        && rows.every(row => focus.has(row.from) && row.to === avatar)));
    const story = preset && !multipleScenes ? { scene, names: [...people], avatar: people.has(avatar) ? avatar : '', offstage, focused } : null;
    return { rows, story, notes: [...notes] };
}
