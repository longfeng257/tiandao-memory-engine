import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRelationshipIndex, normalizeRelationNotes, outgoingRelationships, projectRelationships, recallRelationships, relationshipHints } from '../relationship-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, summarizeSingleTurn, rollbackMemoryFromMessageIndex } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';

const note = (extra = {}) => ({ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'debt', topic: '铜印',
    status: 'active', visibility: 'public', knownBy: ['阿绫', '沈舟'], evidence: '阿绫当众向沈舟借走铜印。', ...extra });
const entry = (round, ...relationNotes) => ({ id: 'L0_' + round, level: 0, text: '人物关系变化。', roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, relationNotes });
const characters = { 阿绫: { canonicalName: '阿绫', aliases: ['绫姑娘'] }, 沈舟: { canonicalName: '沈舟', aliases: ['沈先生'] } };

const friend = note({ kind: 'attitude', topic: '看待对方', knownBy: ['阿绫'], evidence: '阿绫当众称沈舟为朋友。' });
const enemy = note({ from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫', kind: 'attitude', topic: friend.topic,
    visibility: 'limited', knownBy: ['沈舟'], evidence: '沈舟心里却把阿绫当作敌人。' });
const summary = ({ evidence, ...record }, state) => ({ ...record, state });

test('outgoing lookup uses stable subject keys, includes empty ledger people and never mirrors a note', () => {
    const ledger = { a: characters.阿绫, b: characters.沈舟, c: { canonicalName: '苏云', aliases: ['沈先生'] } };
    const index = buildRelationshipIndex([entry(1, friend)], ledger);
    assert.deepEqual([...index.people.keys()], ['a', 'b', 'c']);
    assert.equal(index.people.get('c').name, '苏云');
    assert.equal(index.edges.size, 1);
    const edges = outgoingRelationships(index, '绫姑娘');
    assert.deepEqual(edges.map(edge => [edge.from.id, edge.to.id]), [['a', 'b']]);
    edges.pop();
    assert.equal(outgoingRelationships(index, 'a').length, 1);
    for (const key of ['b', 'c', '未知', undefined]) assert.deepEqual(outgoingRelationships(index, key), []);
    const reverse = buildRelationshipIndex([entry(1, enemy)], ledger);
    assert.equal(outgoingRelationships(reverse, 'b').length, 1);
    assert.deepEqual(outgoingRelationships(reverse, '沈先生'), []);
});

test('opposite attitudes keep separate audiences and histories across renaming, backup and rollback', () => {
    const memory = createEmptyMemoryData();
    const ended = { ...friend, from: '绫姑娘', fromKey: '绫姑娘', status: 'ended', knownBy: [], evidence: '绫姑娘与沈舟公开绝交。' };
    memory.archivePool = [entry(1, friend, enemy), entry(2, ended)];
    memory.levels[0] = structuredClone(memory.archivePool);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'fixture')), 'fixture').memory;
    const index = buildRelationshipIndex(restored.archivePool, characters);
    assert.equal(index.edges.size, 2);
    const [forward] = outgoingRelationships(index, '阿绫'), [backward] = outgoingRelationships(index, '沈舟');
    assert.deepEqual(forward.history.map(record => record.note), [summary(friend, '朋友'), summary(ended, '绝交')]);
    assert.deepEqual(backward.history.map(record => record.note), [summary(enemy, '敌人')]);
    assert.deepEqual(recallRelationships(index, '沈先生'), []);
    assert.deepEqual(recallRelationships(index, '沈先生', { viewerIds: ['沈舟'] }).map(hit => hit.note.state), ['敌人']);
    rollbackMemoryFromMessageIndex(restored, 2);
    const earlier = buildRelationshipIndex(restored.archivePool, characters);
    assert.deepEqual(outgoingRelationships(earlier, '阿绫')[0].latest.note, summary(friend, '朋友'));
    assert.deepEqual(outgoingRelationships(earlier, '沈舟')[0].latest.note, summary(enemy, '敌人'));
});

test('model keys cannot reverse subjects and knownBy is neither mirrored nor filled in', () => {
    const records = normalizeRelationNotes([{ ...friend, fromKey: '沈舟', toKey: '阿绫' }, { ...enemy, knownBy: [] }],
        { characters, fromModel: true, sourceText: friend.evidence + enemy.evidence });
    assert.deepEqual(records, [summary(friend, '朋友'), { ...summary(enemy, '敌人'), knownBy: [] }]);
    const index = buildRelationshipIndex([entry(1, ...records), entry(2, { ...summary(enemy, '敌人'), visibility: 'public' })], characters);
    assert.deepEqual(recallRelationships(index, '沈舟和阿绫').map(hit => [hit.note.from, hit.note.to]), [['沈舟', '阿绫'], ['阿绫', '沈舟']]);
});

test('private aliases never activate public recall and private reverse evidence stays out of both prompts', () => {
    const memory = createEmptyMemoryData();
    const privateNote = { ...enemy, from: '沈舟的密名', topic: '隐秘敌意', knownBy: ['知情人'], evidence: '私密原文' };
    memory.archivePool = [entry(1, friend, privateNote)];
    const index = buildRelationshipIndex(memory.archivePool, characters);
    assert.equal(outgoingRelationships(index, privateNote.from)[0].latest.note, privateNote);
    assert.deepEqual(recallRelationships(index, privateNote.from), []);
    assert.equal(relationshipHints(memory.archivePool, characters, privateNote.from, 2), '');
    const hints = relationshipHints(memory.archivePool, characters, '沈先生', 2);
    assert.match(hints, /\["阿绫","沈舟","attitude","看待对方"\]/);
    const chat = [true, false, true].map(is_user => ({ is_user, mes: '沈先生呢？' }));
    const result = buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, relationshipMemory: true, autoHideOldMessages: false },
        [], '', { relationshipLedger: { characters }, generationEnd: 2, relationshipQuery: '沈先生' });
    assert.match(result.text, /阿绫 → 沈舟/);
    assert.match(result.text, /不推断反向关系/);
    assert.doesNotMatch(hints + JSON.stringify(result), /沈舟的密名|知情人|隐秘敌意|私密原文|沈舟 → 阿绫/);
});

test('semantic projection groups targets, separates privacy, deduplicates successive states, and excludes legacy action records', () => {
    const publicFriend = { ...friend, topic: '信任', evidence: '阿绫信任沈舟。' };
    const repeated = { ...publicFriend, evidence: '阿绫仍然信任沈舟。' };
    const privateCurrent = { ...publicFriend, visibility: 'limited', knownBy: ['阿绫'], evidence: '阿绫私下仍信任沈舟。' };
    const records = [publicFriend, repeated, privateCurrent, note({ kind: 'debt' }), note({ kind: 'promise', topic: '守约' })];
    const projection = projectRelationships(buildRelationshipIndex([entry(1, ...records)], characters), '阿绫');
    assert.equal(projection.length, 1);
    assert.equal(projection[0].target.id, '沈舟');
    assert.equal(projection[0].public.length, 1);
    assert.equal(projection[0].private.length, 1);
    assert.deepEqual(projection[0].public[0].states.map(state => state.text), ['信任']);
    assert.deepEqual(projection[0].private[0].audience, { visibility: 'limited', knownBy: ['阿绫'] });
    assert.ok(projection.flatMap(group => [...group.public, ...group.private]).every(item => !['debt', 'promise'].includes(item.kind)));
    assert.deepEqual(projectRelationships(buildRelationshipIndex([entry(1, publicFriend)], characters), '不存在'), []);
});

test('new model extraction rejects debt and promise while legacy records remain readable', () => {
    const legacy = [note(), note({ kind: 'promise', topic: '守约' })];
    assert.deepEqual(normalizeRelationNotes(legacy, { fromModel: true }), []);
    const index = buildRelationshipIndex([entry(1, ...legacy)], characters);
    assert.equal(outgoingRelationships(index, '阿绫').length, 2);
    assert.deepEqual(projectRelationships(index, '阿绫'), []);
});

test('同一私下态度与关系成长只显示一次，保留各自的来源、变化历程与知情范围', () => {
    const trust = { ...summary(friend, '准许对方保管账本'), visibility: 'limited', topic: '信任', knownBy: ['小满'],
        time: '三月十日', place: '码头' };
    const before = { state: '仍须再次核对', sourceRound: 2 };
    const growth = { dimension: 'relationship', key: trust.topic, target: '沈先生', state: trust.state,
        sourceRound: 4, history: [before, { state: '仅委托小额运费', sourceRound: 3 }], time: trust.time, place: trust.place };
    const people = { ...characters, 阿绫: { ...characters.阿绫, growth: [growth] } };
    const archive = [entry(1, { ...trust, time: '', place: '', state: '仍有戒备' }),
        entry(2, { ...trust, time: '', place: '', state: before.state }), { ...entry(5, trust), roundRange: '4-5' }];
    const index = buildRelationshipIndex(archive, people, { includeGrowth: true });
    const view = includeRecords => projectRelationships(index, '阿绫', { includeRecords })[0].private;
    const [row] = view(true);
    assert.equal(view(true).length, 1);
    assert.deepEqual(row.states.map(s => s.text), ['仍有戒备', before.state, '仅委托小额运费', trust.state]);
    assert.deepEqual(row.audience, { visibility: 'limited', knownBy: ['小满'] });
    assert.equal(row.states[1].growthRecord.point, before);
    assert.equal(row.states[2].record.point, growth.history[1]);
    assert.equal(row.states.at(-1).record.note, trust);
    assert.equal(row.states.at(-1).growthRecord.point, growth);
    assert.deepEqual(view(false)[0].states.map(s => s.text), row.states.map(s => s.text));
    assert.ok(view(false)[0].states.every(s => !s.record && !s.growthRecord));
    assert.deepEqual(outgoingRelationships(index, '阿绫').map(edge => edge.history.length), [3, 3]);
    assert.deepEqual(recallRelationships(index, '沈舟', { viewerIds: ['小满'] }).map(h => h.note.state), [trust.state]);
    assert.deepEqual(recallRelationships(index, '沈舟', { viewerIds: ['沈舟'] }), []);
});

test('关系投影不混合公开、反向、不同事件与不同内容，关系成长的保留意见仍可见', () => {
    const trust = { ...summary(friend, '愿意托付账本'), visibility: 'limited', topic: '信任', time: '三月十日', place: '码头' };
    const growth = { dimension: 'relationship', key: trust.topic, target: trust.to, state: trust.state, sourceRound: 2,
        time: trust.time, place: trust.place };
    const view = (change = {}, point = {}) => {
        const people = { ...characters, 阿绫: { ...characters.阿绫, growth: [{ ...growth, ...point }] } };
        const index = buildRelationshipIndex([entry(2, { ...trust, ...change })], people, { includeGrowth: true });
        return projectRelationships(index, '阿绫')[0];
    };
    const both = view({ visibility: 'public' });
    assert.equal(both.public.length, 1);
    assert.equal(both.private.length, 1);
    for (const change of [{ topic: '交往' }, { state: '尚不信任' }, { status: 'ended' }, { place: '仓库' },
        { time: '三月十一日' }, { kind: 'family' }]) assert.equal(view(change).private.length, 2);
    assert.equal(view({}, { sourceRound: 3 }).private.length, 2);
    assert.equal(view({}, { residue: '仍会复查' }).private.length, 2);
    assert.equal(view({}, { sourceRound: 0 }).private.length, 1);
    const reverse = view({ from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫' });
    assert.deepEqual(reverse.private.map(row => row.kind), ['growth']);
});

test('不同人物的母亲使用各自的稳定称谓，旧档中的泛称不能成为隐式匹配依据', () => {
    const family = { ...summary(friend, '母女'), kind: 'family', topic: '亲属' };
    const people = { ...characters, 母亲: {}, 阿绫的母亲: {}, 沈舟的母亲: {} };
    const notes = normalizeRelationNotes([{ ...family, to: '母亲' }, { ...family, to: '阿绫的母亲' },
        { ...family, from: '沈舟', to: '沈舟的母亲' }], { characters: people, fromModel: true });
    assert.deepEqual(notes.map(n => [n.fromKey, n.toKey]), [['阿绫', '阿绫的母亲'], ['沈舟', '沈舟的母亲']]);
    const named = { ...characters, 母亲: { canonicalName: '秦云', aliases: ['阿绫的母亲'] } };
    assert.equal(normalizeRelationNotes([{ ...family, to: '阿绫的母亲' }], { characters: named, fromModel: true })[0].toKey, '母亲');
});

test('both endpoints find directed debts with separate topics and complete change history', () => {
    const index = buildRelationshipIndex([entry(1, note(), note({ topic: '银钱' })), entry(3, note({ status: 'ended', evidence: '阿绫当众将铜印还给沈舟。' }))], characters);
    assert.equal(index.people.get('沈舟').edges.length, 2);
    const debt = index.people.get('沈舟').edges.find(edge => edge.latest.note.topic === '铜印');
    assert.equal(debt.from.id, '阿绫'); assert.equal(debt.to.id, '沈舟');
    assert.equal(debt.history.length, 2); assert.equal(debt.latest.note.status, 'ended');
    assert.deepEqual(recallRelationships(index, '问沈先生铜印的事'), []);
    assert.deepEqual(recallRelationships(index, '绫姑娘回来了吗'), []);
});

test('limited knowledge and legacy growth remain excluded from relationship recall', () => {
    const index = buildRelationshipIndex([entry(1, friend), entry(2, { ...friend, visibility: 'limited', knownBy: ['阿绫'], state: '怀疑' })],
        { ...characters, 阿绫: { ...characters.阿绫, growth: [{ dimension: 'relationship', target: '沈舟', key: '信任', state: '怀疑', evidence: '旧私密记录' }] } }, { includeGrowth: true });
    assert.equal(index.people.get('沈舟').edges.length, 2);
    assert.deepEqual(outgoingRelationships(index, '沈舟'), []);
    assert.deepEqual(outgoingRelationships(index, '阿绫').map(edge => edge.source), ['archive', 'growth']);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟').map(hit => hit.note.state), ['朋友']);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟', { viewerIds: ['沈舟'] }), []);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟', { viewerIds: ['阿绫'] }).map(hit => hit.note.state), ['怀疑', '朋友']);
    assert.equal(recallRelationships(buildRelationshipIndex([entry(1, friend), entry(2, enemy)], characters, { generationEnd: 1 }), '沈舟').length, 1);
});

test('回到揭晓之前时只召回当时的单向关系，后续变更和解除不覆盖当时的判断', () => {
    const initial = { ...summary(friend, '依然怨恨'), time: '2026.01.12' };
    const later = { ...initial, state: '开始信任', time: '2026.01.19' };
    const ended = { ...later, status: 'ended', time: '2026.01.25' };
    const index = buildRelationshipIndex([entry(1, initial), entry(2, later), entry(3, ended)], characters);
    const states = storyTime => recallRelationships(index, '沈舟', { viewerIds: ['阿绫'], storyTime }).map(hit => hit.note.state);
    assert.deepEqual(states('2026.01.11'), []);
    assert.deepEqual(states('2026.01.12'), ['依然怨恨']);
    assert.deepEqual(states('2026-01-19'), ['开始信任']);
    assert.deepEqual(states('2026.01.25'), []);
    assert.deepEqual(states('2026.01.18'), ['依然怨恨']);
});

test('unique identities match aliases while shared names and longer identities suppress false matches', () => {
    const people = { ...characters, 阿阳: { canonicalName: '阿阳', aliases: ['沈先生'] }, 沈舟远: { canonicalName: '沈舟远' } };
    const index = buildRelationshipIndex([entry(1, note())], people);
    assert.deepEqual(recallRelationships(index, '沈先生到了'), []);
    assert.deepEqual(recallRelationships(index, '沈舟远到了'), []);
    const invalid = note({ to: '沈先生', toKey: '沈舟' });
    assert.deepEqual(normalizeRelationNotes([invalid], { characters: people, fromModel: true }), []);
    const renamed = buildRelationshipIndex([entry(1, note({ from: '绫姑娘', fromKey: '绫姑娘' }))], characters);
    assert.equal(renamed.people.get('阿绫').edges.length, 1);
});

test('offstage relationships survive small ledgers and backup rollback keeps original direction', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = Array.from({ length: 70 }, (_, i) => entry(i + 1, note({ from: '朋友' + i, fromKey: '朋友' + i })));
    memory.levels[0] = memory.archivePool.slice();
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    assert.equal(buildRelationshipIndex(restored.archivePool, {}).people.get('沈舟').edges.length, 70);
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.equal(buildRelationshipIndex(restored.archivePool).people.get('沈舟').edges[0].from.id, '朋友0');
});

test('relationship extraction uses the same L0 request and drops obsolete quotes before storage', async t => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: friend.evidence, keywords: [],
            relationNotes: [friend, note(), { ...friend, evidence: '虚构关系' }], stateUpdate: { version: 1, baseRound: 0, changes: {} } }) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'independent', 'main_response']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...DEFAULT_SETTINGS, relationshipMemory: true, stateUpdateMode, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' }, memory,
            { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: friend.evidence, shouldCommit: () => true });
        assert.deepEqual(memory.archivePool[0].relationNotes, [summary(friend, '朋友')]);
    }
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => {
        const prompt = call.messages[0].content;
        return prompt.includes('relationNotes') && prompt.includes('禁止自动复制反向关系')
            && prompt.includes('本人知道且能唯一识别的称谓') && prompt.includes('不重复 relationship 成长')
            && prompt.includes('每个方向独立判断 visibility 和 knownBy');
    }));
});

test('normal generation uses public relationship history within its source boundary', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = [entry(1, summary(friend, '旧日同行')), entry(3, summary(friend, '各自为营'))];
    const chat = Array.from({ length: 8 }, (_, i) => ({ is_user: i % 2 === 0, mes: '沈舟呢' }));
    const build = (end, type = 'normal') => buildChatHistoryReplacement(memory, chat, chat.slice(0, end + 1),
        { ...DEFAULT_SETTINGS, autoHideOldMessages: false, relationshipMemory: true }, [], '', { relationshipQuery: '沈舟', generationEnd: end, generationType: type });
    assert.match(build(4).text, /旧日同行/);
    assert.doesNotMatch(build(4).text, /各自为营/);
    assert.match(build(6).text, /各自为营/);
    assert.doesNotMatch(build(6).text, /旧日同行/);
    assert.doesNotMatch(build(5, 'continue').text, /各自为营/);
    assert.equal(build(5, 'continue').messages.at(-1).mes, chat[5].mes);
});
