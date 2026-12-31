import { stableArchiveId } from './archive-events.js';
import { getArchiveReadView, liveArchiveId, archiveNoteIdentity } from './live-archive.js';
import { normalizePlaceNotes, isPlaceEvent, placeEventText } from './place-memory.js';
import { worldStoryRecords, normalizeWorldNotes, filterWorldArchive, worldEvolutionDetails, involvesPlayer, worldPlayerNames } from './world-story.js';
import { normalizeNarrativeNotes } from './narrative-memory.js';
import { consequenceStatus, consequenceTitle, consequenceTypes } from './story-consequences.js';
import { normalizeRelationNotes } from './relationship-memory.js';
import { normalizeGrowth } from './character-memory.js';
import { editTodo, normalizeTodoList, rememberTodoDeletion, todoEditFields } from './todo-memory.js';
import { getStateLedgerCursor, todoViewerId } from './memory-engine.js';
import { getActiveFacts } from './long-term-memory.js';

const validators = { placeNotes: normalizePlaceNotes, worldNotes: normalizeWorldNotes,
    narrativeNotes: normalizeNarrativeNotes, relationNotes: normalizeRelationNotes };
const labels = { placeNotes: '地点', worldNotes: '支线', narrativeNotes: '脉络', relationNotes: '关系',
    growth: '成长', todo: '待办' };
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const changed = () => { throw Error('记录已变更或无法唯一定位，请刷新档案后重试'); };
const join = (...parts) => parts.filter(Boolean).join(' · ');

// No raw notes or quotes in DOM attributes. A stale button cannot edit a different chat,
// the next item at the same position, or an item changed by a concurrent state update.
export function archiveRecordKey(scope, field, { note, sourceNote = note, endMessageId, roundRange, sourceId, point }) {
    const data = field === 'worldNotes' ? { ...sourceNote, decision: undefined } : sourceNote;
    return stableArchiveId('record', [scope, field, endMessageId, roundRange, sourceId, point, canonical(data)]);
}

export function growthRecord(person, entry, point) {
    return { sourceId: person, note: entry, point: point === entry ? 'current'
        : point === entry.signal ? 'signal' : entry.history.indexOf(point) };
}

function liveSources(memory) {
    return [...(memory.stateSync?.archives || []),
        ...(memory.stateSync?.entries || []).flatMap(item => item.archiveSource ? [item.archiveSource] : [])];
}

export function locateArchiveRecord(memory, scope, field, key) {
    const matches = [];
    function visit(record, source) {
        if (archiveRecordKey(scope, field, record) !== key) return;
        const { note, point } = record;
        const value = field !== 'growth' || point === 'current' ? note
            : point === 'signal' ? note.signal : note.history[point];
        matches.push({ ...record, value, source, field, label: labels[field] });
    }
    if (field === 'todo') {
        for (const note of normalizeTodoList(memory.stateLedger.todosAndPromises)) visit({ note });
    } else if (field === 'growth') {
        for (const [person, info] of Object.entries(memory.stateLedger.characters)) {
            for (const entry of normalizeGrowth(info.growth)) {
                for (const point of [entry, ...(entry.history || []), entry.signal].filter(Boolean)) visit(growthRecord(person, entry, point));
            }
        }
    } else if (Object.hasOwn(validators, field)) {
        for (const source of getArchiveReadView(memory, Infinity, { includeLegacyNarrative: true })) {
            for (const note of source[field] || []) {
                visit({ note, endMessageId: source.endMessageId, roundRange: source.roundRange, sourceId: source.id }, source);
            }
        }
    }
    if (matches.length !== 1) changed();
    return matches[0];
}

export function archiveEditFields({ field, value }) {
    const input = (name, label, max, required = false, initial = value[name], choices) => ({
        name, label, max, required, initial: Array.isArray(initial) ? initial.join('、') : initial || '', choices });
    if (field === 'placeNotes') return [
        input('time', '时间', 100), input('people', '人物（用顿号分隔）', 487),
        input('event', '事件', 120, true, value.event || placeEventText(value)),
        ...(value.stateKey ? [input('stateKey', '变迁事项', 60, true), input('state', '持续状态', 120, true)] : []),
    ];
    if (field === 'relationNotes' && ['interaction', 'anniversary'].includes(value.kind)) {
        const anniversary = value.kind === 'anniversary';
        return [input('time', anniversary ? '日期' : '时间', 100, anniversary), input('place', '地点', 200),
            input('state', anniversary ? '纪念事项' : '内容', 300, true)];
    }
    if (field === 'relationNotes') return [
        input('topic', '关系面向', 80, true), input('state', '关系状态', 300, true, value.state || value.topic),
        input('status', '进展', 0, true, value.status, { active: '有效', ended: '已结束' }),
    ];
    if (field === 'narrativeNotes' && value.kind === 'consequence') return [
        input('topic', '事项原名', 80, true), input('effect', '影响', 0, true, value.effect, consequenceTypes),
        input('state', '含双方和结果的原文分句', 180, true),
        input('status', '进展', 0, true, value.status, { active: '持续中', resolved: '已解除' }),
        ...(value.visibility === 'public' ? [input('visibility', '范围', 0, true, value.visibility, { public: '公开', private: '私密' })] : []),
    ];
    if (field === 'narrativeNotes') return [
        input('topic', '事项', 80, true), input('people', '涉及人物（用顿号分隔）', 605),
        input('state', '事件', 180, true),
        input('status', '进展', 0, true, value.status, { active: '进行中', resolved: '已结束',
            ...(['open', 'ended'].includes(value.status) ? { [value.status]: value.status === 'open' ? '未解' : '已结束' } : {}) }),
    ];
    if (field === 'worldNotes') return [
        input(value.occurredAt ? 'occurredAt' : 'time', '时间', 200), input('location', '地点', 200),
        input('thread', '支线名称', 100, true), input('activity', '事件', 500, true),
        ...(value.messageKey ? [input('messageKey', '同一消息名称', 80, true)] : []),
        ...(value.visibility === 'observable' ? [value.messageKey
            ? input('observable', '消息内容（须与原文一致）', 120, true) : input('observable', '可感知进展', 500)] : []),
        input('stage', '进展', 0, true, value.stage, { active: '进行中', resolved: '已完成' }),
    ];
    if (field === 'growth') return [input('time', '时间', 300), input('state', '变化', 300, true), input('trigger', '契机', 300)];
    if (field === 'todo') return todoEditFields(value);
    return [];
}

function editedValue(target, patch) {
    const { field, value } = target;
    const next = { ...value };
    for (const { name, label, required, max, choices } of archiveEditFields(target)) {
        if (!Object.hasOwn(patch, name)) continue;
        const text = String(patch[name]).trim();
        if ((required && !text) || (max && text.length > max) || /[<>\u0000-\u001f]/u.test(text)
            || (choices && !Object.hasOwn(choices, text))) throw Error(label + '格式无效，请检查内容或长度');
        next[name] = name === 'people' ? [...new Set(text.split(/[、,，]/).map(s => s.trim()).filter(Boolean))] : text;
    }
    if (field === 'placeNotes' && next.state !== value.state) next.manualState = true;
    if (field === 'placeNotes' && next.event && next.event !== value.event) next.manualEvent = true;
    if (field === 'narrativeNotes' && ['resolved', 'ended'].includes(next.status)) delete next.trigger;
    if (field === 'worldNotes') {
        if (value.occurredAt && next.occurredAt !== value.occurredAt) next.time = next.occurredAt;
        if (next.goal && next.stage !== value.stage) next.goal = { ...next.goal, status: next.stage === 'resolved' ? 'achieved' : 'active' };
    }
    if (!Object.hasOwn(validators, field)) return next;
    const [result] = validators[field]([next], { strict: true });
    return result;
}

function updateGrowth(memory, target, next) {
    const info = memory.stateLedger.characters[target.sourceId];
    const growth = normalizeGrowth(info.growth);
    const index = growth.findIndex(entry => canonical(entry) === canonical(target.note));
    if (index < 0) changed();
    const entry = growth[index];
    if (target.point === 'signal') {
        if (next) entry.signal = next;
        else delete entry.signal;
    } else {
        const { dimension, key, target: other, history = [], signal, ...current } = entry;
        const points = [...history, current];
        const pos = target.point === 'current' ? history.length : target.point;
        if (next) {
            const { history: oldHistory, signal: oldSignal, ...point } = next;
            // A confirmed pattern stores the same state on both observations.
            // Editing its wording must preserve the two original source rounds.
            if (point.support && point.state !== target.value.state) point.support = { ...point.support, state: point.state };
            points[pos] = point;
        } else points.splice(pos, 1);
        const successor = points[pos + Number(Boolean(next))];
        if (successor && successor.before === target.value.state) {
            const before = next?.state || points[pos - 1]?.state || target.value.before;
            if (before) successor.before = before;
            else delete successor.before;
        }
        if (!points.length && signal) points.push(signal);
        if (!points.length) growth.splice(index, 1);
        else {
            const latest = points.pop();
            growth[index] = { dimension, key, target: other, ...latest,
                ...(points.length ? { history: points } : {}), ...(signal && latest !== signal ? { signal } : {}) };
        }
    }
    info.growth = normalizeGrowth(growth, { strict: true, maxEntries: Infinity });
}

// Mutate a disposable draft only. Keep both L0 representations and any overlapping
// live copy in sync, without changing summary text, coverage, or the state cursor.
export function changeArchiveRecord(memory, scope, field, key, patch, playerNames) {
    const target = locateArchiveRecord(memory, scope, field, key);
    if (field === 'todo') {
        const ledger = memory.stateLedger;
        const { round } = getStateLedgerCursor(memory);
        const todos = normalizeTodoList(ledger.todosAndPromises);
        const index = todos.findIndex(todo => todo.id === target.note.id);
        if (patch === null) {
            rememberTodoDeletion(ledger, target.note, round);
            todos.splice(index, 1);
        } else {
            todos[index] = editTodo(target.note, patch, round, name => todoViewerId(ledger.characters || {}, name), ledger.time);
        }
        ledger.todosAndPromises = todos;
        return;
    }
    const next = patch === null ? null : editedValue(target, patch);
    if (next && field === 'worldNotes' && involvesPlayer(next, worldPlayerNames(memory.stateLedger?.characters, playerNames))) {
        throw Error('支线只记录玩家未参与的场外事件，请检查人物和事件内容');
    }
    if (field === 'growth') return updateGrowth(memory, target, next);
    const { source, note } = target;
    const live = liveSources(memory);
    const owners = new Set(source.stateArchiveSource
        ? live.filter(item => liveArchiveId(item) === source.id)
        : [...memory.archivePool, ...(memory.levels?.[0] || [])].filter(item => item.level === 0 && item.id === source.id
            && item.startMessageId === source.startMessageId && item.endMessageId === source.endMessageId));
    if (!owners.size) changed();
    const identity = archiveNoteIdentity(field, note);
    const deletedIds = new Set();
    function update(item, isShadow) {
        const updated = [];
        let hits = 0;
        for (const row of item[field] || []) {
            if (isShadow ? archiveNoteIdentity(field, row) !== identity : canonical(row) !== canonical(note)) {
                updated.push(row);
                continue;
            }
            hits++;
            // A shadow can have its own world ID, visibility, evidence metadata or decision.
            if (next) updated.push(isShadow ? editedValue({ field, value: row }, patch) : next);
            else if (field === 'worldNotes') deletedIds.add(row.id);
        }
        if (!isShadow && hits !== 1) changed();
        if (!hits) return;
        if (updated.length) item[field] = updated;
        else delete item[field];
    }
    for (const item of owners) update(item, false);
    if (!source.stateArchiveSource) {
        for (const item of new Set(live)) {
            if (item.startMessageId >= source.startMessageId && item.endMessageId <= source.endMessageId) update(item, true);
        }
    } else if (field === 'narrativeNotes') {
        const legacy = [...(memory.archivePool || []), ...(memory.levels?.[0] || [])]
            .filter(item => item.level === 0 && item.startMessageId <= source.startMessageId
                && item.endMessageId >= source.endMessageId);
        for (const item of new Set(legacy)) update(item, true);
    }
    // Legacy approvals may live on a later L0. Never reassign one after an ID collision.
    if (deletedIds.size) {
        const sources = new Set([...memory.archivePool, ...(memory.levels?.[0] || []), ...live]);
        const remainingIds = new Set([...sources].flatMap(item => (item.worldNotes || []).map(row => row.id)));
        for (const item of sources) {
            if (item.worldDecisions) item.worldDecisions = item.worldDecisions.filter(change =>
                !deletedIds.has(change.id) || remainingIds.has(change.id));
        }
    }
}

// The archive belongs to the source that *ends* at this snapshot. An L0 may cover
// several rounds while the status log contains an independent record for each one.
export function roundArchiveChanges(memory, cursor, names, view = playerArchiveView(memory, names)) {
    const { endMessageId, round } = cursor;
    const rows = [];
    if (!round || endMessageId < 0) return rows;
    const add = (category, title, text, detail) => rows.push({ category, title, text, detail });
    const relevant = view.filter(source => source.endMessageId === endMessageId
        || source.worldDecisions?.some(change => change.atMessageId === endMessageId));
    for (const entry of relevant) {
        if (entry.endMessageId !== endMessageId) continue;
        for (const note of entry.placeNotes || []) {
            add('地点', join(note.name, note.people?.join('、')), placeEventText(note),
                join(note.time, note.kind === 'resolved' && '约定结束'));
        }
        for (const note of entry.relationNotes || []) {
            add('关系', join(note.from + ' → ' + note.to, note.topic), note.state || note.topic,
                join(note.status === 'ended' && '已结束', note.visibility === 'limited' && '私下关系'));
        }
        for (const note of entry.narrativeNotes || []) {
            if (note.kind === 'consequence') {
                add('行为后果', consequenceTitle(note), note.state, join(note.occurredAt, consequenceStatus(note),
                    note.until && '持续至' + note.until, note.visibility === 'private' && '私密'));
                continue;
            }
            const category = { clue: '线索', faction: '势力', chapter: '篇章', experience: '个人经历' }[note.kind];
            add(category, join(note.name, note.topic !== note.name && note.topic), note.state,
                join(note.occurredAt, note.visibility === 'private' && '私密',
                    ['resolved', 'ended'].includes(note.status) && '已结束', note.impact, note.scope,
                    note.people?.join('、'), note.places?.join('、')));
        }
    }
    if (relevant.some(item => item.worldNotes?.length || item.worldDecisions?.length)) {
        for (const { note, endMessageId: at, decisionEndMessageId } of worldStoryRecords(view, endMessageId)) {
            if (at !== endMessageId && decisionEndMessageId !== endMessageId) continue;
            const status = note.decision === 'pending' ? '待审阅' : note.decision === 'rejected' ? '已否决'
                : note.stage === 'resolved' ? '已完成' : note.kind === 'proposed' ? '已采用' : '进行中';
            add('支线', join(note.actor, note.thread), note.activity, join(status, note.time, note.location,
                note.observable !== note.activity && note.observable, ...worldEvolutionDetails(note)));
        }
    }
    const revisions = memory.longTermFacts?.revisions || [];
    if (revisions.some(item => (item.revisionMessageId ?? item.sources?.[0]?.endMessageId) === endMessageId)) {
        const current = new Map(getActiveFacts(memory, { generationEnd: endMessageId }).map(fact => [fact.id, fact]));
        const changes = new Map();
        for (const item of revisions) {
            if ((item.revisionMessageId ?? item.sources?.[0]?.endMessageId) !== endMessageId || !item.sources.length) continue;
            changes.set(item.id, item);
        }
        for (const item of changes.values()) {
            if (item.op === 'delete') {
                add('事实', '已删除', item.subjects.join('、') || '一条长期事实');
                continue;
            }
            const fact = current.get(item.id);
            if (fact?.revisionId !== item.revisionId) continue;
            add('事实', join(item.op === 'add' ? '新增' : '修订', fact.subjects.join('、')), fact.text,
                join(fact.storyTime, fact.visibility === 'private' && '私密'));
        }
    }
    for (const candidate of memory.longTermFacts?.candidates || []) {
        if (candidate.source?.endMessageId === endMessageId) {
            add('候选事实', join('待确认', candidate.subjects.join('、')), candidate.text,
                candidate.visibility === 'private' ? '私密' : '');
        }
    }
    return rows;
}

export function playerArchiveView(memory, names, options = {}) {
    const archive = options.archive || getArchiveReadView(memory, Infinity, options);
    const view = filterWorldArchive(archive, memory.stateLedger?.characters, names);
    return view.map(entry => {
        const places = entry.placeNotes?.filter(isPlaceEvent);
        return places?.length === entry.placeNotes?.length ? entry : { ...entry, placeNotes: places };
    });
}
