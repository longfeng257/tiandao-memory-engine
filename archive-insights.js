// Player-facing projections only. Rebuild from the supplied chat on each render.
import { characterDisplayName, GROWTH_DIMENSIONS, normalizeGrowth } from './character-memory.js';
import { applyStateDelta, getStateLedgerCursor, ledgerItemIdentity, parseRoundRange } from './memory-engine.js';
import { narrativeGroups } from './narrative-memory.js';
import { buildPlaceAtlas, PLACE_KINDS } from './place-memory.js';
import { buildRelationshipIndex, RELATION_KINDS } from './relationship-memory.js';
import { isTodoActive, normalizeTodoList } from './todo-memory.js';
import { compareTime, currentWorldThreads, worldEvolutionDetails, worldStoryRecords } from './world-story.js';

export const insightCategories = { focus: '剧情焦点', timeline: '个人时间线', graph: '关系图', chronicle: '世界大事年表', check: '剧情矛盾核对' };
const kinds = { chapter: '篇章', faction: '势力', clue: '线索', experience: '经历' };
const perspectives = { experienced: '亲历', belief: '个人看法', misunderstanding: '误解', hearsay: '听闻', known: '知情', bias: '偏见', corrected: '已纠正' };
const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
const join = (...values) => values.filter(Boolean).join(' · ');
const list = values => Array.isArray(values) ? values.join('、') : '';
const field = (key, text) => text ? `${key}：${text}` : '';
const round = n => n ? `第 ${n} 轮` : '';
const stamp = r => round(r.roundRange) || (r.endMessageId >= 0 ? `消息 #${r.endMessageId}` : '');
const card = (badge, title, ...main) => ({ badge, title, main, history: [] });
const nameOf = (chars, id) => characterDisplayName(id, Object.hasOwn(chars, id) ? chars[id] : undefined);
const reference = ref => ref && join(kinds[ref.kind], ref.name, ref.topic);

export function status(note) {
    if (note.kind === 'clue') return note.status === 'resolved' ? '已解' : '未解';
    if (['resolved', 'ended'].includes(note.status)) return '已结束';
    return note.kind === 'chapter' ? '进行中' : note.kind === 'faction' ? '动态' : '';
}

export function noteRow(record) {
    const { note, note: { trigger } } = record;
    const conditions = trigger && join(field('人物', list(trigger.people)), field('物品', list(trigger.items)),
        field('地点', list(trigger.places)), field('不早于', trigger.notBefore), field('先解决', list(trigger.resolved?.map(reference))));
    return [join(stamp(record), status(note), perspectives[note.perspective], note.visibility === 'public' ? '公开' : '私密'), note.state,
        field('发生', note.occurredAt), field('获知', note.knownAt), field('知情范围', note.scope || (note.visibility === 'private' || note.kind === 'experience' ? '未明确' : '')),
        field('前因', reference(note.cause)), field('触发条件', conditions), field('遗留影响', note.impact),
        field('涉及人物', list(note.people)), field('地点', list(note.places)), field('标签', list(note.tags)), field('原文依据', note.evidence)];
}

export function placeRow(record, label) {
    const { note } = record;
    return [join(label, stamp(record), PLACE_KINDS[note.kind]), note.evidence, field('当时地名', join(note.region, note.parent, note.name)),
        note.state && field(join(record.isCurrent ? '最近记录' : '当时', note.stateKey), note.state),
        field('涉及人物', list(note.people)), field('约定', note.thread)];
}

export function worldRow(record) {
    const { note } = record, proposed = note.kind === 'proposed';
    return [join(proposed ? '已采纳推演' : '支线原文', stamp(record), note.occurredAt || note.time, note.location,
        note.stage === 'resolved' ? '已结束' : '进行中', note.visibility === 'hidden' ? '幕后' : '可观察'),
    note.activity, ...worldEvolutionDetails(note), field('外部迹象', note.observable), field('传达', join(note.knownAt, note.channel)),
    field('知情者', list(note.knownBy)), field('传至', list(note.knownIn)), field(proposed ? '推演触发依据' : '原文依据', note.evidence)];
}

function relationRow(record) {
    const { note } = record;
    return [join(stamp(record), note.status === 'ended' ? '已结束' : '有效', note.visibility === 'public' ? '公开' : '限定'),
        note.state || note.evidence, field('明确知情', list(note.knownBy)), note.state && field('依据', note.evidence)];
}

function graph(index, person) {
    const people = [...index.people.values()].filter(p => p.edges.length);
    const active = index.people.get(person)?.edges.length ? person : '';
    const edges = active ? index.people.get(active).edges.slice() : [...index.edges.values()];
    edges.sort((a, b) => b.latest.endMessageId - a.latest.endMessageId);
    const cards = edges.map(({ from, to, latest, history }) => {
        const { note } = latest;
        const label = join(RELATION_KINDS[note.kind] || '关系成长', note.topic);
        return { ...card('', join(from.name, label, to.name), relationRow(latest)),
            edge: { from, to, label, active }, keywords: list([...from.names, ...to.names]),
            history: history.slice(0, -1).reverse(), row: relationRow, label: '此前关系' };
    });
    return { cards, people, active };
}

function focus(memory, scene, index, atlas, groups, world) {
    const ledger = memory.stateLedger || {}, chars = ledger.characters || {};
    const here = Object.keys(chars).filter(id => chars[id].present === true);
    const nearby = new Set(scene?.people || here);
    const places = [...new Set(scene?.places?.length ? scene.places : here.map(id => chars[id].location).filter(Boolean))];
    const active = groups.map(group => group.records.at(-1)).filter(r => !['resolved', 'ended'].includes(r.note.status))
        .sort((a, b) => b.endMessageId - a.endMessageId);
    const sceneRows = active.filter(r => r.note.kind === 'chapter').map(r => [join(r.note.name, r.note.topic), ...noteRow(r)]);
    const cards = [];
    if (ledger.time || places.length || here.length || sceneRows.length) {
        cards.push({ ...card('当前场景', join(ledger.time, list(places)) || '场景',
            [join('账本', round(getStateLedgerCursor(memory).round)), field('在场', list(here.map(id => nameOf(chars, id)))) || '未明确在场人物'],
            ...sceneRows.slice(0, 1)), history: sceneRows.slice(1), row: row => row, label: '其他篇章' });
    }
    const reviews = [];
    for (const todo of normalizeTodoList(ledger.todosAndPromises).filter(isTodoActive)) {
        const owners = [...new Set([todo.ownerId, ...(todo.participantIds || [])].filter(Boolean))];
        reviews.push([join('待办', round(todo.sourceRound), list(owners.map(id => nameOf(chars, id))), todo.counterparty),
            todo.text, field('期限', todo.due), field('依据', todo.source)]);
    }
    for (const r of active) if (r.note.kind === 'clue') reviews.push([join('未解线索', r.note.name, r.note.topic), ...noteRow(r)]);
    for (const { latest, from, to } of index.edges.values()) {
        const { kind, status, topic } = latest.note;
        if (status === 'active' && ['debt', 'promise'].includes(kind)) reviews.push([join(RELATION_KINDS[kind], `${from.name} → ${to.name}`, topic), ...relationRow(latest)]);
    }
    for (const threads of atlas.promises.values()) for (const r of threads.values()) {
        if (r.note.kind === 'promise') reviews.push(placeRow(r, '地点约定'));
    }
    for (const r of currentWorldThreads(world)) {
        if (r.note.stage === 'active') reviews.push([join('支线', r.note.actor, r.note.thread), ...worldRow(r)]);
    }
    if (reviews.length) cards.push({ ...card('未完成复查', `${reviews.length} 项`, ...reviews.slice(0, 2)),
        history: reviews.slice(2), row: row => row, label: '其余事项' });
    for (const id of new Set([...here, ...nearby])) {
        if (!Object.hasOwn(chars, id)) continue;
        const info = chars[id];
        cards.push(card(info.present === true ? '在场人物' : '关联人物', nameOf(chars, id),
            [join(info.present === false && '账本离场', info.location, scene?.reasons?.[id]), info.statusAndAction,
                field('身体', info.bodyStatus), field('称呼', info.addressing), scene?.reunions?.find(item => item.key === id)?.text]));
    }
    return cards;
}

// Project only one character through each chain. Missing frames break inheritance.
// A live frame supersedes the archive at the same round, then the current ledger wins.
function portraitHistory(memory, id) {
    const frames = new Map(), cursor = getStateLedgerCursor(memory);
    const save = (n, end, info) => {
        if (n > 0 && (!cursor.round || n <= cursor.round) && (cursor.endMessageId < 0 || end <= cursor.endMessageId)) frames.set(n, info);
    };
    function replay(entries, base) {
        let info = base?.ledger?.characters?.[id], valid = Boolean(base);
        if (base) save(base.round, base.endMessageId, info);
        for (const entry of entries) {
            const delta = entry.postStateDelta;
            if (entry.postStateSnapshot) {
                valid = true;
                info = entry.postStateSnapshot.characters?.[id];
            } else if (!delta) valid = false;
            else if (valid) {
                if (delta.t === 'v') info = delta.v?.characters?.[id];
                else if (delta.t === 'o') {
                    const patch = delta.v?.characters;
                    if (patch?.t === 'v') info = patch.v?.[id];
                    else if (patch?.t === 'd') info = undefined;
                    else if (patch?.t === 'o' && Object.hasOwn(patch.v, id)) info = applyStateDelta(info, patch.v[id]);
                }
            }
            if (valid) save(entry.stateRound ?? entry.round ?? parseRoundRange(entry.roundRange).end, entry.stateMessageId ?? entry.endMessageId, info);
        }
    }
    replay(memory.archivePool.filter(e => e?.level === 0 && (cursor.endMessageId < 0 || e.endMessageId <= cursor.endMessageId))
        .sort((a, b) => a.endMessageId - b.endMessageId));
    if (memory.stateSync?.base) replay(memory.stateSync.entries || [], memory.stateSync.base);
    const current = memory.stateLedger?.characters?.[id];
    if (current) frames.set(cursor.round || 0, current);
    return [...frames].sort(([a], [b]) => (a || Infinity) - (b || Infinity));
}

export function growthRows(info, chars) {
    const rows = [];
    for (const entry of normalizeGrowth(info?.growth)) {
        const label = join(GROWTH_DIMENSIONS[entry.dimension], entry.key !== entry.dimension && entry.key, nameOf(chars, entry.target));
        for (const point of [...(entry.history || []), entry, entry.signal].filter(Boolean)) {
            const phase = point === entry.signal ? '新迹象' : point.phase === 'tentative' ? '待观察' : point.phase === 'stable' ? '已稳定' : '';
            rows.push({ n: point.sourceRound, label, row: [join('成长', phase, label, round(point.sourceRound), point.time),
                point.before ? `${point.before} → ${point.state}` : point.state, field('契机', point.trigger), field('情境', point.situation),
                field('习惯', point.behavior), field('公开原因', point.publicReason), field('残留影响', point.residue),
                field('依据', point.evidence), field('此前依据', point.support?.evidence)] });
        }
    }
    return rows;
}

function timeline(memory, person, index, atlas, groups, world) {
    const chars = memory.stateLedger?.characters || {}, people = new Map(index.people);
    // Only unique historical names can attach to a ledger identity. A mention is not an experience.
    function owner(name) {
        const ids = index.owners.get(fold(name));
        if (ids?.size > 1) return null;
        const id = ids?.values().next().value ?? name;
        if (id && !people.has(id)) people.set(id, { id, name });
        return id;
    }
    const events = [];
    const add = (id, r, badge, title, row) => {
        if (id) events.push({ id, n: parseRoundRange(r.roundRange).end, ...card(badge, title, row) });
    };
    for (const group of groups) if (group.kind === 'experience') for (const r of group.records) {
        add(owner(group.name), r, '个人经历', group.topic, noteRow(r));
    }
    for (const r of world) if (r.note.actorType !== 'faction') {
        add(owner(r.note.actor), r, '个人支线', r.note.thread, worldRow(r));
    }
    for (const place of atlas.places) for (const r of place.records) for (const name of r.note.people) {
        add(owner(name), r, '地点', join(place.region, r.note.parent, place.name), placeRow(r));
    }
    const active = people.has(person) ? person : people.keys().next().value;
    const cards = events.filter(e => e.id === active);
    for (const edge of index.people.get(active)?.edges || []) {
        if (edge.source !== 'archive') continue;
        for (const r of edge.history) cards.push({ n: parseRoundRange(r.roundRange).end,
            ...card(RELATION_KINDS[r.note.kind], join(`${edge.from.name} → ${edge.to.name}`, r.note.topic), relationRow(r)) });
    }
    if (active) {
        let previous;
        for (const [n, info] of portraitHistory(memory, active)) {
            if (!info) { previous = undefined; continue; }
            for (const [key, badge] of [['addressing', '称呼演变'], ['location', '行踪']]) {
                const value = info[key];
                if (!value || value === previous?.[key]) continue;
                const source = info[key + 'Round'] || n;
                cards.push({ n: source, ...card(badge, previous?.[key] ? `${previous[key]} → ${value}` : value,
                    [join(round(source), '账本'), field('依据', info[key + 'Evidence'])]) });
            }
            previous = info;
        }
        for (const { n, label, row } of growthRows(chars[active], chars)) cards.push({ n, ...card('成长与习惯', label, row) });
        for (const todo of normalizeTodoList(memory.stateLedger?.todosAndPromises)) {
            if (todo.ownerId !== active && !todo.participantIds?.includes(active)) continue;
            cards.push({ n: todo.sourceRound, ...card('约定', todo.text, [join(round(todo.sourceRound), isTodoActive(todo) ? '未完成' : '已结束', todo.due), todo.source]) });
        }
    }
    cards.sort((a, b) => (a.n || Infinity) - (b.n || Infinity));
    for (const item of cards) item.keywords = list([active, people.get(active)?.name, ...(people.get(active)?.names || [])]);
    return { cards, active, people: [...people.values()] };
}

function chronicle(groups, world, atlas) {
    const entries = [];
    const add = (r, badge, title, row) => entries.push({ end: r.endMessageId, time: r.note.occurredAt || r.note.time, ...card(badge, title, row) });
    for (const group of groups) if (['chapter', 'faction'].includes(group.kind)) {
        for (const r of group.records) add(r, kinds[group.kind], join(group.name, group.topic), noteRow(r));
    }
    for (const r of world) if (r.note.impact === 'major' || r.note.actorType === 'faction' || r.note.effects?.confirmed) {
        add(r, r.note.kind === 'proposed' ? '已采纳推演' : '世界事件', join(r.note.actor, r.note.thread), worldRow(r));
    }
    for (const place of atlas.places) for (const r of place.records) if (['change', 'event'].includes(r.note.kind)) {
        add(r, '地方大事', join(place.region, r.note.parent, place.name, r.note.stateKey), placeRow(r));
    }
    // Preserve source slots for undated events and separate incompatible story clocks.
    entries.sort((a, b) => a.end - b.end);
    const clocks = new Map();
    entries.forEach((entry, i) => {
        if (compareTime(entry.time, entry.time) !== 0) return;
        const type = /^第/u.test(fold(entry.time)) ? 'day' : 'calendar';
        if (!clocks.has(type)) clocks.set(type, []);
        clocks.get(type).push(i);
    });
    for (const slots of clocks.values()) {
        const ordered = slots.map(i => entries[i]).sort((a, b) => compareTime(a.time, b.time) ?? 0);
        slots.forEach((i, k) => { entries[i] = ordered[k]; });
    }
    return entries;
}

function checks(memory, index, atlas, world) {
    const cards = [], chars = memory.stateLedger?.characters || {}, cursor = getStateLedgerCursor(memory);
    const ledger = join('当前账本', round(cursor.round));
    for (const [alias, owners] of index.owners) if (owners.size > 1) {
        const ids = [...owners].filter(id => Object.hasOwn(chars, id));
        if (ids.length > 1) cards.push(card('同名称谓', alias, ...ids.map(id => [ledger, join(id, nameOf(chars, id), list(chars[id].aliases))])));
    }
    for (const [id, info] of Object.entries(chars)) {
        const name = nameOf(chars, id), carried = new Map((info.inventory || []).map(item => [ledgerItemIdentity(item), item]));
        for (const [label, items] of [['已放置', info.placedItems], ['已卸下', info.removedItemsLock]]) {
            for (const item of items || []) {
                const match = carried.get(ledgerItemIdentity(item));
                if (match) cards.push(card('物品去向', name, [join(ledger, '随身'), match], [join(ledger, label), item]));
            }
        }
        if (!info.location || !info.locationEvidence) continue;
        const exits = [...index.people.get(id).names].filter(alias => index.owners.get(fold(alias))?.size === 1)
            .map(alias => atlas.whereabouts.get(fold(alias))?.get('seen')).filter(Boolean).sort((a, b) => b.order - a.order);
        const last = exits[0];
        if (last?.note.kind === 'left' && last.endMessageId <= cursor.endMessageId && info.locationRound > 0
            && parseRoundRange(last.roundRange).start > info.locationRound && [...last.place.aliases].some(alias => fold(alias) === fold(info.location))) {
            cards.push(card('离开后位置待核', name, [join('账本位置', round(info.locationRound), info.location), info.locationEvidence], placeRow(last)));
        }
        for (const r of world) {
            const note = r.note;
            if (note.actorType === 'faction' || note.kind !== 'observed' || !note.location || !note.evidence || note.actor !== id
                || !/\d{1,2}:\d{2}/.test(note.occurredAt || note.time) || compareTime(memory.stateLedger.time, note.occurredAt || note.time) !== 0
                || fold(note.location) === fold(info.location)) continue;
            const aliases = atlas.places.some(p => [info.location, note.location].every(loc => [...p.aliases].some(a => fold(a) === fold(loc))));
            if (!aliases) cards.push(card('同一时刻地点不同', name,
                [join(ledger, memory.stateLedger.time, info.location), info.locationEvidence], worldRow(r)));
        }
    }
    return cards;
}

export function archiveInsights(memory, kind, { person = '', scene } = {}) {
    const archive = memory.archivePool, chars = memory.stateLedger?.characters || {};
    const index = kind !== 'chronicle' && buildRelationshipIndex(archive, chars, { includeGrowth: kind === 'graph' });
    if (kind === 'graph') return graph(index, person);
    const atlas = buildPlaceAtlas(archive);
    const world = worldStoryRecords(archive).filter(r => r.note.decision === 'accepted');
    if (kind === 'check') return { cards: checks(memory, index, atlas, world) };
    const groups = narrativeGroups(archive);
    if (kind === 'timeline') return timeline(memory, person, index, atlas, groups, world);
    if (kind === 'chronicle') return { cards: chronicle(groups, world, atlas) };
    return { cards: focus(memory, scene, index, atlas, groups, world) };
}
