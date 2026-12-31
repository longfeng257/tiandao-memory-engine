// Archive projection with optional actions supplied by the widget. No prompt construction, DOM state or cross-chat cache.
import { paginateArchive } from './archive-view-ui.js';
import { renderFactionEmpty } from './faction-empty.js';
import { currentNarrativeRecord, narrativeGroups } from './narrative-memory.js';
import { consequenceTitle, consequenceAvailable } from './story-consequences.js';
import { compareStoryTime } from './story-clock.js';
import { characterDisplayName } from './character-memory.js';
import { archiveInsights, growthRows, insightCategories, noteRow, placeRow, status, worldRow } from './archive-insights.js';
import { formatRemovedItem, formatWearText, getStateLedgerAtMessage, getStateLedgerCursor,
    parseRoundRange, resolveStateLedgerAfterEntry } from './memory-engine.js';
import { buildPlaceAtlas } from './place-memory.js';
import { worldStoryRecords } from './world-story.js';

const categories = { ...insightCategories, consequence: '行为后果', clue: '线索', chapter: '自然篇章', faction: '势力', experience: '个人经历与知情范围', compare: '今昔对照', legacy: '旧 L0 脉络' };
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => entities[ch]);
const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
const join = (...values) => values.filter(Boolean).join(' · ');
const list = values => Array.isArray(values) ? values.join('、') : '';
const field = (label, value) => value ? `${label}：${value}` : '';

function narrativeCards(archive, kind, characters = {}, person = '', storyTime) {
    const groups = narrativeGroups(archive, Infinity, characters, { includeRecords: true }).filter(group => group.kind === kind && group.records.length);
    const owners = new Map();
    if (kind === 'experience') for (const group of groups) {
        const id = group.ownerEntityId || group.name;
        const info = Object.hasOwn(characters, id) ? characters[id] : null;
        owners.set(id, { id, name: info ? characterDisplayName(id, info) : group.name });
    }
    const active = owners.has(person) ? person : '';
    groups.sort((a, b) => kind === 'chapter' ? a.records[0].endMessageId - b.records[0].endMessageId
        : b.records.at(-1).endMessageId - a.records.at(-1).endMessageId);
    const cards = groups.filter(group => !active || (group.ownerEntityId || group.name) === active).map(({ name, topic, records, ownerEntityId }) => {
        if (kind === 'consequence') {
            const current = currentNarrativeRecord(records, Infinity, storyTime);
            const latest = current || records.at(-1);
            const { note } = latest;
            const badge = !current ? '尚未发生' : latest.uncertainTime ? '时序待核'
                : compareStoryTime(storyTime, note.until) === 'after' ? '已过持续期'
                : compareStoryTime(storyTime, note.knownAt) === 'before' ? '尚未获知'
                : !consequenceAvailable(latest, storyTime) ? '时间待核' : status(note);
            return { title: consequenceTitle(note), badge,
                keywords: join(...[note.ownerEntityId, note.targetEntityId].flatMap(id => id
                    ? [id, characters[id]?.canonicalName, list(characters[id]?.aliases)] : [])),
                main: [noteRow(latest)], history: records.filter(record => record.note !== note).reverse(),
                row: noteRow, label: '其他记录' };
        }
        const latest = currentNarrativeRecord(records);
        return { title: join(name, topic !== name && topic), badge: status(latest.note), keywords: join(ownerEntityId, owners.get(ownerEntityId)?.name),
            main: [noteRow(latest)], history: records.filter(record => record !== latest).reverse(), row: noteRow, label: '过往记录' };
    });
    return { cards, active, people: [...owners.values()] };
}

// Resolve at most one prior delta chain for the whole view, never once per character.
function previousLedger(memory, cursor) {
    if (cursor.round <= 1) return null;
    const base = memory.stateSync?.base;
    if (base && base.endMessageId < cursor.endMessageId) {
        const previous = getStateLedgerAtMessage(memory, cursor.endMessageId - 1);
        if (previous.round > 0 && previous.round < cursor.round) return previous;
    }
    let target, snapshot;
    for (const entry of memory.archivePool) {
        if (entry.level !== 0 || !(entry.postStateSnapshot || entry.postStateDelta)) continue;
        const end = entry.stateMessageId ?? entry.endMessageId;
        const n = entry.stateRound ?? parseRoundRange(entry.roundRange).end;
        if (!(n > 0 && n < cursor.round) || (cursor.endMessageId >= 0 && end >= cursor.endMessageId)) continue;
        if (!target || n > target.round) target = { entry, round: n };
        if (entry.postStateSnapshot && (!snapshot || n > snapshot.round)) snapshot = { ledger: entry.postStateSnapshot, round: n };
    }
    if (target?.entry.postStateDelta) {
        const ledger = resolveStateLedgerAfterEntry(memory, target.entry);
        if (ledger) return { ledger, round: target.round };
    }
    return snapshot;
}

// A new person is stored as a complete value even between keyframes. Index those
// first values once, without replaying every intervening ledger for every person.
function firstPortraits(memory, cursor) {
    const first = new Map();
    function collect(round, end, characters, delta = false) {
        if (!(round > 0 && round < cursor.round) || !Number.isInteger(end) || end < 0 || end >= cursor.endMessageId) return;
        for (const [id, value] of Object.entries(characters || {})) {
            const info = delta ? (value?.t === 'v' ? value.v : null) : value;
            if (!info || typeof info !== 'object' || first.get(id)?.round <= round) continue;
            first.set(id, { round, ledger: { characters: { [id]: info } } });
        }
    }
    function visit(entry, round, end) {
        if (entry.postStateSnapshot) return collect(round, end, entry.postStateSnapshot.characters);
        const delta = entry.postStateDelta;
        if (delta?.t === 'v') return collect(round, end, delta.v?.characters);
        const chars = delta?.t === 'o' && delta.v?.characters;
        if (chars?.t === 'v' || chars?.t === 'o') collect(round, end, chars.v, chars.t === 'o');
    }
    for (const entry of memory.archivePool) {
        if (entry.level !== 0 || entry.endMessageId > cursor.endMessageId) continue;
        visit(entry, entry.stateRound ?? parseRoundRange(entry.roundRange).end, entry.stateMessageId ?? entry.endMessageId);
    }
    const base = memory.stateSync?.base;
    if (base) collect(base.round, base.endMessageId, base.ledger?.characters);
    for (const entry of memory.stateSync?.entries || []) visit(entry, entry.round, entry.endMessageId);
    return first;
}

function portrait(label, source, id) {
    const chars = source?.ledger?.characters;
    const info = chars && Object.hasOwn(chars, id) ? chars[id] : null;
    const heading = join(label, source?.ledger?.time);
    if (!info) return [heading, source ? '未记录此人' : '无可用旧快照'];
    return [heading, join(characterDisplayName(id, info), info.present === false ? '暂离场' : info.present === true ? '在场' : '', info.location),
        field('别名', list(info.aliases)), field('行动', info.statusAndAction), field('身体状态', info.bodyStatus),
        field('衣着', info.wear && formatWearText(info.wear)), field('随身物品', list(info.inventory)),
        field('放置物品', list(info.placedItems)), field('已卸下', list(info.removedItemsLock?.map(formatRemovedItem))),
        field('称呼', info.addressing)];
}

function comparisonCards(memory) {
    const archive = memory.archivePool;
    const current = { ...getStateLedgerCursor(memory), ledger: memory.stateLedger };
    const previous = previousLedger(memory, current);
    const earliest = firstPortraits(memory, current);
    const chars = current.ledger?.characters || {};
    const ids = new Set([...Object.keys(chars), ...Object.keys(previous?.ledger?.characters || {})]);
    const cards = [];
    for (const id of ids) {
        const person = Object.hasOwn(chars, id) ? chars[id] : null;
        const name = characterDisplayName(id, person || previous?.ledger?.characters[id]);
        const first = earliest.get(id);
        const main = [];
        if (first && first.round !== previous?.round) main.push(portrait('最早留存', first, id));
        main.push(portrait('账本旧快照', previous, id), portrait('当前账本', current, id));
        cards.push({ title: join(name, name !== id && id), badge: '人物', main,
            history: growthRows(person, chars, id).sort((a, b) => b.n - a.n), row: point => point.row, label: '成长轨迹' });
    }
    for (const place of buildPlaceAtlas(archive).places) {
        const { records, region, name, aliases } = place;
        const main = records.length === 1 ? [placeRow(records[0], '仅一条记录')]
            : [placeRow(records[0], '最早记录'), placeRow(records.at(-1), '最近记录')];
        cards.push({ title: join(region, place.parent, name, field('别名', [...aliases].filter(alias => alias !== name).join('、'))),
            badge: '地点变迁', main, history: records.slice(1, -1).reverse(), row: placeRow, label: '期间记录' });
    }
    // Keep proposals separate from ledger and place evidence, even after approval.
    const threads = new Map();
    for (const record of worldStoryRecords(archive)) {
        const { actor, thread, decision, kind } = record.note;
        if (decision !== 'accepted') continue;
        const key = JSON.stringify([record.note.actorType ?? 'character', actor, thread, kind]);
        if (!threads.has(key)) threads.set(key, []);
        threads.get(key).push(record);
    }
    for (const records of threads.values()) {
        const latest = records.at(-1);
        const { actor, thread, kind } = latest.note;
        cards.push({ title: join(actor, thread), badge: kind === 'proposed' ? '支线推演' : '正文支线',
            main: [worldRow(latest)], history: records.slice(0, -1).reverse(), row: worldRow, label: '此前进展' });
    }
    return cards;
}

// Limit both the number of cards and the history of a single long-running thread.
// Search all sources before pagination, retaining the latest context for old hits.
const segmentSize = 12;
function segmentsFor(cards, query, kind) {
    const segments = [];
    let count = 0;
    for (const card of cards) {
        const statusOnly = kind === 'clue' && ['已解', '未解'].includes(query);
        if (statusOnly && card.badge !== query) continue;
        const searchHistory = query && !statusOnly && !fold(join(card.title, card.badge, card.keywords, ...card.main.flat())).includes(query);
        const history = searchHistory ? card.history.filter(item => fold(join(...card.row(item))).includes(query)) : card.history;
        if (searchHistory && !history.length) continue;
        count++;
        const total = Math.max(1, Math.ceil(history.length / segmentSize));
        for (let i = 0; i < total; i++) {
            segments.push({ card, history, start: i * segmentSize, open: Boolean(searchHistory),
                part: total > 1 ? `第 ${i + 1}/${total} 段` : '' });
        }
    }
    return { count, segments };
}

function renderRow(row, actions) {
    const [meta, ...fields] = typeof row === 'string' ? [row] : row;
    const controls = row.field && actions ? actions(row.field, row.record) : '';
    return `<div class="sw-narrative-row"><div class="sw-narrative-meta">${escape(meta)}</div>
        ${fields.filter(Boolean).map(value => `<div>${escape(value)}</div>`).join('')}${controls}</div>`;
}

function edgeHeading({ from, to, label, active }) {
    const node = ({ id, name }) => `<button type="button" data-narrative-person="${escape(id)}" aria-pressed="${active === id}" aria-label="聚焦${escape(name)}">${escape(name)}</button>`;
    return `<h4 class="sw-relation-edge">${node(from)}<span>${escape(label)}<span class="sw-relation-arrow" role="img" aria-label="指向">→</span></span>${node(to)}</h4>`;
}

function personSelect({ people, active }, kind, personId = 'td-narrative-person') {
    if (!people?.length) return '';
    const options = people.map(({ id, name }) => `<option value="${escape(id)}"${active === id ? ' selected' : ''}>${escape(join(name, id !== name && id))}</option>`);
    if (kind === 'graph' || kind === 'experience') options.unshift(`<option value=""${active ? '' : ' selected'}>全部人物</option>`);
    return `<div class="sw-narrative-tools"><label for="${escape(personId)}">人物</label>
        <select class="tiandao-select" id="${escape(personId)}">${options.join('')}</select></div>`;
}

function renderCard({ card, history, start, open, part }, actions) {
    const rows = history.slice(start, start + segmentSize);
    const heading = card.edge ? edgeHeading(card.edge) : `<h4>${card.badge ? `<span class="sw-narrative-badge">${escape(card.badge)}</span>` : ''}${escape(card.title)}</h4>`;
    return `<article class="tiandao-card-panel">${heading}
        <div class="sw-narrative-main">${card.main.map(row => renderRow(row, actions)).join('')}</div>
        ${rows.length ? `<details${open ? ' open' : ''}><summary>${join(open ? '匹配的' + card.label : card.label, `${history.length} 条`, part)}</summary>
            ${rows.map(item => renderRow(card.row(item), actions)).join('')}</details>` : ''}</article>`;
}

function categorySelect(kind, page, pages, allowed, id) {
    if (allowed.length === 1 && pages === 1) return '';
    const options = allowed.map(value => {
        const selected = value === kind && !page;
        return `<option value="${value}"${selected ? ' selected' : ''}>${categories[value]}${value === kind && pages > 1 ? ' · 第 1 页' : ''}</option>`;
    });
    if (pages > 1) {
        const extra = [];
        for (let i = 2; i <= pages; i++) {
            extra.push(`<option value="${kind}:${i}"${page === i - 1 ? ' selected' : ''}>${categories[kind]} · 第 ${i} 页</option>`);
        }
        options.push(`<optgroup label="翻页">${extra.join('')}</optgroup>`);
    }
    return `<label for="${escape(id)}">${allowed.length === 1 ? '翻页' : pages > 1 ? '分类与翻页' : '分类'}</label>
        <select class="tiandao-select" id="${escape(id)}">${options.join('')}</select>`;
}

const hints = {
    legacy: '旧 L0 留存记录，仅供查阅，不作为当前状态或剧情召回。',
    graph: '箭头从主体指向对象。点人物聚焦。', chronicle: '按故事时间排列，时间不明时保留归档顺序。',
    check: '仅提示疑点，请对照两侧记录。不会自动修改。',
    compare: '仅对照留存记录。支线推演单列，不能据此认定人物知情或地点现状。',
    clue: '按可比较的发生时间标注状态，插叙保留在历史中。搜索“未解”或“已解”可筛选线索。',
    consequence: '箭头从欠款人、赔偿人或持有态度的人指向对方。各项分别更新，约定到期不会自动结清欠款。私密记录仅供查阅。',
    experience: '涉及人物不一定知情。个人看法、误解和听闻均按原记录展示。',
};
const emptyStates = {
    focus: '暂无场景或未完成事项。', timeline: '暂无个人记录。', graph: '暂无人物关系记录。',
    chronicle: '暂无篇章或重大事件。', check: '现有记录中未发现可核对的疑点。',
    compare: '暂无可对照的账本、地点或已采纳支线记录。',
};

export function renderNarrativeView(memory, { query = '', category = 'clue', enabled = false, person = '', scene, actions,
    allowedCategories = Object.keys(categories), idPrefix = 'td-narrative', theme = 'rose' } = {}) {
    const [key, pageNumber] = String(category).split(':');
    const archivePool = Array.isArray(memory?.archivePool) ? memory.archivePool : [];
    const legacy = archivePool.filter(entry => !entry.stateArchiveSource && entry.narrativeNotes?.length);
    const allowed = allowedCategories.filter(value => Object.hasOwn(categories, value) && (value !== 'legacy' || legacy.length));
    const kind = allowed.includes(key) ? key : allowed.includes('clue') ? 'clue' : allowed[0] || 'clue';
    const current = archivePool.map(entry => {
        if (!entry.legacyNarrative || !entry.narrativeNotes) return entry;
        const { narrativeNotes, ...rest } = entry;
        return rest;
    });
    const data = { ...memory, archivePool: current };
    const projection = Object.hasOwn(insightCategories, kind) ? archiveInsights(data, kind, { person, scene })
        : kind === 'compare' ? { cards: comparisonCards(data) }
        : kind === 'legacy' ? { cards: ['clue', 'chapter', 'faction', 'experience', 'consequence'].flatMap(key => narrativeCards(legacy, key).cards) }
        : narrativeCards(current, kind, data.stateLedger?.characters, person, data.stateLedger?.time);
    const search = fold(query);
    // 只替换独立势力页的初始状态。搜索无结果和多分类视图仍需保留工具栏。
    if (kind === 'faction' && allowed.length === 1 && !search && !projection.cards.length) {
        return renderFactionEmpty(theme, enabled);
    }
    const { count, segments } = segmentsFor(projection.cards, search, kind);
    const { items, page, pages } = paginateArchive(segments, Number(pageNumber) - 1);
    const hint = hints[kind];
    const empty = search ? '没有匹配的记录。请更换关键词或分类。' : emptyStates[kind]
        || `暂无${categories[kind]}记录。${enabled ? '有新进展时会显示在这里。' : '开启脉络记录后，从新归档开始收录。'}`;
    return `<section class="sw-narrative" data-view="${kind}" aria-label="${categories[kind]}">
        <div class="sw-narrative-tools">${categorySelect(kind, page, pages, allowed, idPrefix + '-category')}
            <span role="status">${count} 项 · 第 ${page + 1}/${pages} 页</span></div>
        ${personSelect(projection, kind, idPrefix + '-person')}
        ${hint ? `<div class="sw-narrative-meta">${hint}</div>` : ''}
        ${items.length ? items.map(item => renderCard(item, actions)).join('') : `<div class="tiandao-empty-hint">${empty}</div>`}</section>`;
}
