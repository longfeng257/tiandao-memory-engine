import test from 'node:test';
import assert from 'node:assert/strict';
import { renderNarrativeView } from '../narrative-view.js';
import { createEmptyMemoryData } from '../memory-engine.js';
import { archiveRecordKey, locateArchiveRecord } from '../archive-records.js';
import { applyTodoChanges } from '../todo-memory.js';

function fixture() {
    const memory = createEmptyMemoryData();
    const characters = { 阿舟: { present: true, location: '南城', addressing: '称阿青为青姐', addressingRound: 2,
        inventory: ['铜钥匙'], placedItems: ['铜钥匙'], aliases: ['船主'] }, 阿青: { present: true }, 远客: { present: false, aliases: ['船主'] } };
    const relation = { from: '阿舟', to: '阿青', fromKey: '阿舟', toKey: '阿青', kind: 'promise', topic: '同行', status: 'active',
        visibility: 'public', knownBy: ['阿舟', '阿青'], evidence: '阿舟约阿青同行。' };
    const world = { id: 'dock', actor: '阿舟', thread: '渡口', stage: 'resolved', impact: 'major', time: '第2天', activity: '复航',
        kind: 'proposed', decision: 'accepted', location: '南城', evidence: '两日后', visibility: 'observable', observable: '挂出船期。' };
    memory.stateLedger = { time: '第3天', characters, todosAndPromises: [] };
    memory.lastProcessedRound = 2;
    memory.lastProcessedMessageId = 3;
    memory.archivePool = [{ level: 0, startMessageId: 0, endMessageId: 1, roundRange: '1', relationNotes: [relation],
        postStateSnapshot: { characters: { 阿舟: { addressing: '称阿青为姑娘', addressingRound: 1 } } } },
    { level: 0, startMessageId: 2, endMessageId: 3, roundRange: '2', postStateSnapshot: memory.stateLedger,
        worldNotes: [world, { ...world, id: 'other', decision: 'rejected', thread: '废案', activity: '渡口拆迁' }] }];
    return memory;
}

test('focus, directed graph and timeline are read-only and retain evidence across a change of address', () => {
    const memory = fixture(), before = JSON.stringify(memory);
    const view = (category, person) => renderNarrativeView(memory, { category, person });
    assert.match(view('focus'), /未完成复查/);
    assert.match(view('graph', '阿青'), /聚焦阿舟[\s\S]*指向[\s\S]*聚焦阿青/);
    assert.match(view('graph', '阿青'), /value="阿青" selected/);
    assert.match(view('timeline', '阿舟'), /姑娘[\s\S]*青姐/);
    assert.doesNotMatch(view('timeline', '远客'), /阿舟约阿青同行/);
    assert.equal(JSON.stringify(memory), before);
});

test('个人时间线按知情版本显示安排与结果，编辑键始终定位原事项', () => {
    const memory = fixture();
    const initial = [{ id: 'boat', text: '南码头取船', due: '第4天', ownerId: '阿舟',
        participantIds: ['阿青'], awareIds: ['远客'] }];
    const revised = applyTodoChanges(initial, {
        todosAdd: [{ id: 'boat', text: '改去北岸', due: '第9天', planAwareIds: ['阿舟', '远客'] }],
    }, 2);
    const actions = [];
    const view = (person, query = '') => renderNarrativeView(memory, { category: 'timeline', person, query,
        actions(field, record) {
            if (field === 'todo') actions.push(record);
            return '';
        } });
    for (const closed of [false, true]) {
        memory.stateLedger.todosAndPromises = closed ? applyTodoChanges(revised, {
            todosAdd: [{ id: 'boat', status: 'cancelled', statusAwareIds: ['阿舟'] }],
        }, 3) : revised;
        const before = structuredClone(memory);
        actions.length = 0;
        const old = view('阿青'), current = view('阿舟');
        assert.match(old, /南码头取船[\s\S]*未完成 · 第4天/);
        assert.doesNotMatch(old, /改去北岸|第9天|已结束 · 第/);
        assert.match(current, closed ? /改去北岸[\s\S]*已结束 · 第9天/ : /改去北岸[\s\S]*未完成 · 第9天/);
        assert.doesNotMatch(current, /南码头取船|第4天/);
        assert.doesNotMatch(view('远客'), /南码头取船|改去北岸/);
        assert.match(view('阿青', '改去北岸'), /没有匹配的记录/);
        assert.deepEqual(actions.map(record => record.viewerId), ['阿青', '阿舟']);
        assert.deepEqual(actions.map(record => record.note.text), ['南码头取船', '改去北岸']);
        assert.doesNotMatch(JSON.stringify(actions[0].note), /改去北岸|第9天|cancelled|viewerPlans/);
        const [source] = memory.stateLedger.todosAndPromises;
        for (const action of actions) {
            const key = archiveRecordKey('plans', 'todo', action);
            assert.equal(key, archiveRecordKey('plans', 'todo', { note: source }));
            assert.deepEqual(locateArchiveRecord(memory, 'plans', 'todo', key).value, source);
        }
        assert.deepEqual(memory, before);
    }
});

test('world chronology excludes rejected outcomes and check cards cannot execute stored markup', () => {
    const memory = fixture();
    const events = renderNarrativeView(memory, { category: 'chronicle' });
    assert.match(events, /复航/);
    assert.doesNotMatch(events, /渡口拆迁/);
    memory.stateLedger.characters.阿舟.canonicalName = '<img src=x>';
    const checks = renderNarrativeView(memory, { category: 'check' });
    assert.match(checks, /物品去向/);
    assert.match(checks, /同名称谓/);
    assert.doesNotMatch(checks, /<img/);
    assert.match(checks, /&lt;img/);
});
