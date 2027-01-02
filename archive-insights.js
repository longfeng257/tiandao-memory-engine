// Player-facing projections only. Rebuild from the supplied chat on each render.
import { characterDisplayName, GROWTH_DIMENSIONS, normalizeGrowth } from './character-memory.js';
import { applyStateDelta, getStateLedgerCursor, ledgerItemIdentity, parseRoundRange } from './memory-engine.js';
import { currentNarrativeRecord, narrativeGroups, stateHasEvidence } from './narrative-memory.js';
import { consequenceAvailable, consequenceStatus, consequenceTitle } from './story-consequences.js';
import { buildPlaceAtlas, placeEventText, PLACE_KINDS } from './place-memory.js';
import { buildRelationshipIndex, RELATION_KINDS } from './relationship-memory.js';
import { describeTodo, isTodoActive, isTodoInvolved, normalizeTodoList, todoForViewer, todoKind, TODO_KINDS } from './todo-memory.js';
import { compareTime, currentWorldThreads, worldEvolutionDetails, worldMessageVersions, worldStoryRecords, checkDelivery } from './world-story.js';
import { deliveryLabels } from './world-delivery.js';
import { compareStoryTime, parseStoryTime } from './story-clock.js';
import { buildArchiveEventIndex } from './archive-events.js';
import { growthRecord } from './archive-records.js';
import { buildSourceProvenance } from './source-provenance.js';

export const insightCategories = { focus: '剧情焦点', timeline: '个人时间线', graph: '关系图', chronicle: '世界脉络', check: '剧情矛盾核对' };
const kinds = { chapter: '篇章', faction: '势力', clue: '线索', experience: '经历', consequence: '行为后果' };
const perspectives = { experienced: '亲历', belief: '个人看法', misunderstanding: '误解', hearsay: '听闻', known: '知情', bias: '偏见', corrected: '已纠正' };
const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
const join = (...values) => values.filter(Boolean).join(' · ');
const list = values => Array.isArray(values) ? values.join('、') : '';
const field = (key, text) => text ? `${key}：${text}` : '';
const round = n => n ? `第 ${n} 轮` : '';
const editable = (field, record, row) => Object.assign(row, { field, record });
const prefix = (label, row) => editable(row.field, row.record, [label, ...row]);
const card = (badge, title, ...main) => ({ badge, title, main, history: [] });
const nameOf = (chars, id) => characterDisplayName(id, Object.hasOwn(chars, id) ? chars[id] : undefined);
const reference = ref => ref && join(kinds[ref.kind], ref.name, ref.topic);

export function status(note) {
    if (note.kind === 'consequence') return consequenceStatus(note);
    if (note.kind === 'clue') return note.status === 'resolved' ? '已解' : '未解';
    if (['resolved', 'ended'].includes(note.status)) return '已结束';
    return note.kind === 'chapter' ? '进行中' : note.kind === 'faction' ? '动态' : '';
}

export function noteRow(record) {
    const { note, note: { trigger } } = record;
    if (note.kind === 'consequence') return editable('narrativeNotes', record, [
        join(note.occurredAt || field('记录于', note.recordedAt), '当时' + status(note), note.visibility === 'public' ? '公开' : '私密'),
        note.state, field('获知', note.knownAt), field('持续至', note.until), field('地点', list(note.places)), field('标签', list(note.tags))]);
    const conditions = trigger && join(field('人物', list(trigger.people)), field('物品', list(trigger.items)),
        field('地点', list(trigger.places)), field('不早于', trigger.notBefore), field('先解决', list(trigger.resolved?.map(reference))));
    return editable('narrativeNotes', record, [join(note.occurredAt, status(note), perspectives[note.perspective],
        note.visibility === 'public' ? '公开' : '私密'), field('涉及人物', list(note.people)), note.state,
        field('获知', note.knownAt), field('知情范围', note.scope || (note.visibility === 'private' || note.kind === 'experience' ? '未明确' : '')),
        field('前因', reference(note.cause)), field('触发条件', conditions), field('遗留影响', note.impact),
        field('地点', list(note.places)), field('标签', list(note.tags))]);
}

export function placeRow(record, label) {
    const { note } = record;
    return editable('placeNotes', record, [join(label, note.time || '时间不详', PLACE_KINDS[note.kind]),
        field('人物', list(note.people) || '未记名'), placeEventText(note)]);
}

export function worldRow(record) {
    const { note } = record, proposed = note.kind === 'proposed';
    const receipt = checkDelivery(note);
    return editable('worldNotes', record, [join(note.occurredAt || note.time, proposed ? '已采纳推演' : '正文支线',
        note.location, note.stage === 'resolved' ? '已完成' : '进行中', note.visibility === 'hidden' ? '幕后' : '可观察'),
        note.activity, ...worldEvolutionDetails(note, receipt), note.observable !== note.activity && field(note.messageKey ? '消息内容' : '外部迹象', note.observable),
        field('传达', join(receipt.knownAt, note.channel)), field('知情者', list(receipt.knownBy)), field('传至', list(receipt.knownIn))]);
}

function relationRow(record) {
    const { note } = record;
    const row = [join(note.status === 'ended' ? '已结束' : '有效', note.visibility === 'public' ? '公开' : '限定'),
        note.state || note.topic, field('明确知情', list(note.knownBy))];
    if (note.kind !== 'growth') return editable('relationNotes', record, row);
    const [entry] = normalizeGrowth([record.growth]);
    return entry ? editable('growth', growthRecord(note.from, entry, entry), row) : row;
}

function graph(index, person) {
    const people = [...index.people.values()].filter(p => p.edges.length);
    const active = index.people.get(person)?.edges.length ? person : '';
    const edges = active ? index.people.get(active).edges.slice() : [...index.edges.values()];
    edges.sort((a, b) => b.latest.endMessageId - a.latest.endMessageId);
    const cards = edges.map(({ from, to, latest, history, kind }) => {
        const { note } = latest;
        const label = join(RELATION_KINDS[kind] || '关系成长', note.topic);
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
    const active = groups.map(group => currentNarrativeRecord(group.records, Infinity, ledger.time))
        .filter(r => r && !['resolved', 'ended'].includes(r.note.status))
        .sort((a, b) => b.endMessageId - a.endMessageId);
    const sceneRows = active.filter(r => r.note.kind === 'chapter').map(r => prefix(join(r.note.name, r.note.topic), noteRow(r)));
    const cards = [];
    if (ledger.time || places.length || here.length || sceneRows.length) {
        cards.push({ ...card('当前场景', join(ledger.time, list(places)) || '场景',
            ['账本', field('在场', list(here.map(id => nameOf(chars, id)))) || '未明确在场人物'],
            ...sceneRows.slice(0, 1)), history: sceneRows.slice(1), row: row => row, label: '其他篇章' });
    }
    const reviews = [];
    for (const todo of normalizeTodoList(ledger.todosAndPromises).filter(isTodoActive)) {
        reviews.push(editable('todo', { note: todo }, [join(TODO_KINDS[todoKind(todo)], describeTodo(todo).summary),
            todo.text, field('期限', todo.due)]));
    }
    for (const r of active) if (r.note.kind === 'clue') reviews.push(prefix(join('未解线索', r.note.name, r.note.topic), noteRow(r)));
    for (const r of active) if (r.note.kind === 'consequence' && consequenceAvailable(r, ledger.time)) {
        reviews.push(prefix(join('行为后果', consequenceTitle(r.note)), noteRow(r)));
    }
    for (const { latest, from, to } of index.edges.values()) {
        const { kind, status, topic } = latest.note;
        if (status === 'active' && ['debt', 'promise'].includes(kind)) reviews.push(prefix(join(RELATION_KINDS[kind], `${from.name} → ${to.name}`, topic), relationRow(latest)));
    }
    for (const threads of atlas.promises.values()) for (const r of threads.values()) {
        if (r.note.kind === 'promise') reviews.push(placeRow(r, '地点约定'));
    }
    for (const r of currentWorldThreads(world, { includeRecords: true })) {
        if (r.note.stage === 'active') reviews.push(prefix(join('支线', r.note.actor, r.note.thread), worldRow(r)));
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
export function portraitHistory(memory, id) {
    const frames = new Map(), cursor = getStateLedgerCursor(memory);
    const save = (n, end, info, time) => {
        if (n > 0 && (!cursor.round || n <= cursor.round) && (cursor.endMessageId < 0 || end <= cursor.endMessageId)) frames.set(n, { info, time });
    };
    function replay(entries, base) {
        let info = base?.ledger?.characters?.[id], time = base?.ledger?.time, valid = Boolean(base);
        if (base) save(base.round, base.endMessageId, info, time);
        for (const entry of entries) {
            const delta = entry.postStateDelta;
            const snapshot = entry.postStateSnapshot || (delta?.t === 'v' && delta.v);
            if (snapshot) {
                valid = true;
                info = snapshot.characters?.[id];
                time = snapshot.time;
            } else if (!delta || delta.t === 'd') valid = false;
            else if (valid) {
                if (delta.t === 'o') {
                    if (delta.v?.time) time = applyStateDelta(time, delta.v.time);
                    const patch = delta.v?.characters;
                    if (patch?.t === 'v') info = patch.v?.[id];
                    else if (patch?.t === 'd') info = undefined;
                    else if (patch?.t === 'o' && Object.hasOwn(patch.v, id)) info = applyStateDelta(info, patch.v[id]);
                }
            }
            if (valid) save(entry.stateRound ?? entry.round ?? parseRoundRange(entry.roundRange).end, entry.stateMessageId ?? entry.endMessageId, info, time);
        }
    }
    replay(memory.archivePool.filter(e => e?.level === 0 && !e.stateArchiveSource && (cursor.endMessageId < 0 || e.endMessageId <= cursor.endMessageId))
        .sort((a, b) => a.endMessageId - b.endMessageId));
    if (memory.stateSync?.base) replay(memory.stateSync.entries || [], memory.stateSync.base);
    const current = memory.stateLedger?.characters?.[id];
    if (current) frames.set(cursor.round || 0, { info: current, time: memory.stateLedger.time });
    return new Map([...frames].sort(([a], [b]) => (a || Infinity) - (b || Infinity)));
}

export function growthRows(info, chars, person) {
    const rows = [];
    for (const entry of normalizeGrowth(info?.growth)) {
        const label = join(GROWTH_DIMENSIONS[entry.dimension], entry.key !== entry.dimension && entry.key, nameOf(chars, entry.target));
        for (const point of [...(entry.history || []), entry, entry.signal].filter(Boolean)) {
            const phase = point === entry.signal ? '新迹象' : point.phase === 'tentative' ? '待观察' : point.phase === 'stable' ? '已稳定' : '';
            const row = [join('成长', phase, label, point.time),
                point.before ? `${point.before} → ${point.state}` : point.state, field('契机', point.trigger), field('情境', point.situation),
                field('习惯', point.behavior), field('公开原因', point.publicReason), field('残留影响', point.residue)];
            rows.push({ n: point.sourceRound, label, row: editable('growth', growthRecord(person, entry, point), row) });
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
        add(group.ownerEntityId || owner(group.name), r, '个人经历', group.topic, noteRow(r));
    }
    for (const group of groups) if (group.kind === 'consequence') for (const r of group.records) {
        const { note } = r;
        const parties = new Set([owner(note.ownerEntityId || note.name), owner(note.targetEntityId || note.people[0])]);
        for (const id of parties) add(id, r, '行为后果', consequenceTitle(note), noteRow(r));
    }
    for (const r of world) if (r.note.actorType !== 'faction') {
        add(owner(r.note.actor), r, '个人支线', r.note.thread, worldRow(r));
    }
    for (const r of worldMessageVersions(world, { storyTime: memory.stateLedger?.time, characters: chars, history: true })) {
        const { note } = r;
        for (const name of note.knownBy) {
            add(owner(name), r, deliveryLabels[note.delivery] || '收到消息', note.messageKey || note.thread,
                editable('worldNotes', r, [join(note.knownAt, note.channel, round(r.roundRange)), note.observable]));
        }
    }
    for (const place of atlas.places) for (const r of place.records) for (const name of r.note.people) {
        add(owner(name), r, '地点', join(place.region, r.note.parent, place.name), placeRow(r));
    }
    const active = people.has(person) ? person : people.keys().next().value;
    const cards = events.filter(e => e.id === active);
    for (const edge of index.people.get(active)?.edges || []) {
        if (edge.source !== 'archive') continue;
        for (const r of edge.history) cards.push({ n: parseRoundRange(r.roundRange).end,
            ...card(RELATION_KINDS[edge.kind], join(`${edge.from.name} → ${edge.to.name}`, r.note.topic), relationRow(r)) });
    }
    if (active) {
        let previous;
        for (const [n, { info }] of portraitHistory(memory, active)) {
            if (!info) { previous = undefined; continue; }
            for (const [key, badge] of [['addressing', '称呼演变'], ['location', '行踪']]) {
                const value = info[key];
                if (!value || value === previous?.[key]) continue;
                const source = info[key + 'Round'] || n;
                cards.push({ n: source, ...card(badge, previous?.[key] ? `${previous[key]} → ${value}` : value,
                    ['账本']) });
            }
            previous = info;
        }
        for (const { n, label, row } of growthRows(chars[active], chars, active)) cards.push({ n, ...card('成长与习惯', label, row) });
        for (const sourceNote of normalizeTodoList(memory.stateLedger?.todosAndPromises)) {
            const note = todoForViewer(sourceNote, active);
            if (!isTodoInvolved(note, active)) continue;
            const { perspective, caption } = describeTodo(note, active);
            const row = editable('todo', { note, sourceNote, viewerId: active },
                [join(isTodoActive(note) ? '未完成' : '已结束', note.due, note.time), join(perspective, caption)]);
            cards.push({ n: note.sourceRound, ...card(TODO_KINDS[todoKind(note)], note.text, row) });
        }
    }
    cards.sort((a, b) => (a.n || Infinity) - (b.n || Infinity));
    for (const item of cards) item.keywords = list([active, people.get(active)?.name, ...(people.get(active)?.names || [])]);
    return { cards, active, people: [...people.values()] };
}

function chronicle(groups, world, atlas) {
    const entries = [];
    const add = (r, badge, title, row) => entries.push({ end: r.endMessageId, time: r.note.occurredAt || r.note.time, ...card(badge, title, row) });
    for (const group of groups) if (group.kind === 'chapter') {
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

function checks(memory, index, atlas, world, groups) {
    const cards = [], chars = memory.stateLedger?.characters || {}, cursor = getStateLedgerCursor(memory);
    const ledger = join('当前账本', round(cursor.round));
    const archive = Array.isArray(memory.archivePool) ? memory.archivePool : [];
    const generationEnd = cursor.endMessageId >= 0 ? cursor.endMessageId : Infinity;
    const sourceRanges = archive.filter(entry => entry?.level === 0 && entry.endMessageId <= generationEnd)
        .map(entry => parseRoundRange(entry.roundRange)).filter(range => range.start > 0);
    const hasGrowthSource = sourceRound => sourceRanges.some(range => sourceRound >= range.start && sourceRound <= range.end);

    for (const [alias, owners] of index.owners) if (owners.size > 1) {
        const ids = [...owners].filter(id => Object.hasOwn(chars, id));
        if (ids.length > 1) cards.push(card('同名称谓', alias, ...ids.map(id => [ledger, join(id, nameOf(chars, id), list(chars[id].aliases))])));
    }

    const itemOwners = new Map();
    for (const [id, info] of Object.entries(chars)) {
        const name = nameOf(chars, id), carried = new Map((info.inventory || []).map(item => [ledgerItemIdentity(item), item]));
        for (const [label, items] of [['已放置', info.placedItems], ['已卸下', info.removedItemsLock]]) {
            for (const item of items || []) {
                const match = carried.get(ledgerItemIdentity(item));
                if (match) cards.push(card('物品去向', name, [join(ledger, '随身'), match], [join(ledger, label), item]));
            }
        }
        for (const [label, items] of [['随身', info.inventory], ['放置', info.placedItems]]) {
            for (const item of items || []) {
                const identity = ledgerItemIdentity(item);
                if (!identity) continue;
                if (!itemOwners.has(identity)) itemOwners.set(identity, []);
                itemOwners.get(identity).push({ id, name, label, item });
            }
        }
        const growth = normalizeGrowth(info.growth);
        const inspectGrowth = (point, aspect) => {
            if (point?.sourceRound > 0 && !hasGrowthSource(point.sourceRound)) {
                cards.push(card('成长依据轮次待核', name, [aspect, point.state]));
            }
            for (const previous of point?.history || []) inspectGrowth(previous, aspect);
            if (point?.support) inspectGrowth(point.support, aspect + ' · 独立依据');
            if (point?.signal) inspectGrowth(point.signal, aspect + ' · 新迹象');
        };
        for (const point of growth) inspectGrowth(point, join(GROWTH_DIMENSIONS[point.dimension], point.key));

        if (!info.location || !info.locationEvidence) continue;
        const exits = [...index.people.get(id).names].filter(alias => index.owners.get(fold(alias))?.size === 1)
            .map(alias => atlas.whereabouts.get(fold(alias))?.get('seen')).filter(Boolean).sort((a, b) => b.order - a.order);
        const last = exits[0];
        if (last?.note.kind === 'left' && last.endMessageId <= cursor.endMessageId && info.locationRound > 0
            && parseRoundRange(last.roundRange).start > info.locationRound && [...last.place.aliases].some(alias => fold(alias) === fold(info.location))) {
            cards.push(card('离开后位置待核', name, [join('账本位置', round(info.locationRound), info.location)], placeRow(last)));
        }
        for (const r of world) {
            const note = r.note;
            if (note.actorType === 'faction' || note.kind !== 'observed' || !note.location || !note.evidence || note.actor !== id
                || !/\d{1,2}:\d{2}/.test(note.occurredAt || note.time) || compareTime(memory.stateLedger.time, note.occurredAt || note.time) !== 0
                || fold(note.location) === fold(info.location)) continue;
            const aliases = atlas.places.some(p => [info.location, note.location].every(loc => [...p.aliases].some(a => fold(a) === fold(loc))));
            if (!aliases) cards.push(card('同一时刻地点不同', name,
                [join(ledger, memory.stateLedger.time, info.location)], worldRow(r)));
        }
    }

    for (const owners of itemOwners.values()) {
        if (new Set(owners.map(owner => owner.id)).size < 2) continue;
        cards.push(card('跨人物物品归属待核', owners[0].item,
            ...owners.map(owner => [join(ledger, owner.name, owner.label), owner.item])));
    }

    const worldIds = new Map();
    for (const record of worldStoryRecords(archive, generationEnd)) {
        const id = record.note.id;
        if (typeof id !== 'string' || !id) continue;
        if (!worldIds.has(id)) worldIds.set(id, []);
        worldIds.get(id).push(record);
    }
    for (const [id, records] of worldIds) if (records.length > 1) {
        cards.push(card('支线记录ID重复', id, ...records.slice(0, 6).map(record => [round(record.roundRange),
            join(record.note.actor, record.note.thread, record.note.activity)])));
    }

    const eventIndex = buildArchiveEventIndex(archive, { generationEnd });
    for (const issue of eventIndex.issues.slice(0, 30)) {
        const event = eventIndex.eventsById.get(issue.eventId);
        const title = issue.code === 'dangling-cause' ? '前因引用待核' : '前置条件引用待核';
        const main = [issue.detail];
        cards.push(card(title, join(event?.name, event?.topic, issue.roundRange), ...main));
    }
    if (eventIndex.issues.length > 30) cards.push(card('因果引用待核', `${eventIndex.issues.length - 30} 项未展开`));

    for (const group of groups) for (const record of group.records) {
        const note = record.note;
        if (note.visibility === 'public' && !stateHasEvidence(note.state, note.evidence, note.name)) {
            cards.push(card('公开结论待核', join(kinds[note.kind], note.name, note.topic, round(record.roundRange)),
                note.state));
        }
    }
    for (const record of world) {
        const note = record.note, noteTime = note.occurredAt || note.time;
        if (note.kind === 'observed' && note.visibility === 'observable' && note.observable
            && !note.evidence.includes(note.observable)) {
            cards.push(card('公开迹象待核', join(note.actor, note.thread, round(record.roundRange)),
                note.observable));
        }
        if (noteTime && parseStoryTime(noteTime) && compareStoryTime(noteTime, memory.stateLedger?.time) === 'incomparable') {
            cards.push(card('世界时间无法比较', join(note.actor, note.thread, round(record.roundRange)),
                [field('记录时间', noteTime), field('账本时间', memory.stateLedger?.time)],
                '核对是否使用同一历法与精度；插件不会据此推定事件顺序或消息送达。'));
        }
    }

    for (let level = 1; level <= 3; level++) {
        const stale = [], unverifiable = [];
        for (const item of memory.levels?.[level] || []) {
            if (!item.sourceSignature && !item.sourceIds?.length) {
                unverifiable.push(item);
                continue;
            }
            const current = buildSourceProvenance(archive, item.roundRange);
            if (!current || current.sourceSignature !== item.sourceSignature
                || (item.sourceIds && JSON.stringify(current.sourceIds) !== JSON.stringify(item.sourceIds))) stale.push(item);
        }
        if (stale.length) cards.push(card('高层摘要来源失效', `L${level} · ${stale.length} 条`,
            ...stale.slice(0, 6).map(item => [join(round(item.roundRange), item.id), '来源缺失、断档或已修改'])));
        if (unverifiable.length) cards.push(card('高层摘要来源未签名', `L${level} · ${unverifiable.length} 条旧摘要无法核验`,
            ...unverifiable.slice(0, 6).map(item => [round(item.roundRange), '建议从可信 L0 重建该层摘要'])));
    }

    for (const todo of normalizeTodoList(memory.stateLedger?.todosAndPromises).filter(isTodoActive)) {
        if (todo.sourceRound > 0 && cursor.round - todo.sourceRound >= 30) {
            cards.push(card('长期未推进待办', join(round(todo.sourceRound), describeTodo(todo).summary),
                todo.text, field('期限', todo.due)));
        }
    }
    return cards;
}

export function archiveInsights(memory, kind, { person = '', scene } = {}) {
    const archive = memory.archivePool, chars = memory.stateLedger?.characters || {};
    const cursor = getStateLedgerCursor(memory), generationEnd = cursor.endMessageId >= 0 ? cursor.endMessageId : Infinity;
    const index = kind !== 'chronicle' && buildRelationshipIndex(archive, chars, {
        generationEnd, includeGrowth: kind === 'graph',
    });
    if (kind === 'graph') return graph(index, person);
    const atlas = buildPlaceAtlas(archive, generationEnd);
    const world = worldStoryRecords(archive, generationEnd).filter(r => r.note.decision === 'accepted');
    const groups = narrativeGroups(archive, generationEnd, chars, { includeRecords: true });
    if (kind === 'check') return { cards: checks(memory, index, atlas, world, groups) };
    if (kind === 'timeline') return timeline(memory, person, index, atlas, groups, world);
    if (kind === 'chronicle') return { cards: chronicle(groups, world, atlas) };
    return { cards: focus(memory, scene, index, atlas, groups, world) };
}
