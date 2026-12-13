import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRelationshipIndex, normalizeRelationNotes, recallRelationships } from '../relationship-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, summarizeSingleTurn, rollbackMemoryFromMessageIndex } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';

const note = (extra = {}) => ({ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'debt', topic: '铜印',
    status: 'active', visibility: 'public', knownBy: ['阿绫', '沈舟'], evidence: '阿绫当众向沈舟借走铜印。', ...extra });
const entry = (round, ...relationNotes) => ({ id: 'L0_' + round, level: 0, text: '人物关系变化。', roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, relationNotes });
const characters = { 阿绫: { canonicalName: '阿绫', aliases: ['绫姑娘'] }, 沈舟: { canonicalName: '沈舟', aliases: ['沈先生'] } };

test('both endpoints find directed debts with separate topics and complete change history', () => {
    const index = buildRelationshipIndex([entry(1, note(), note({ topic: '银钱' })), entry(3, note({ status: 'ended', evidence: '阿绫当众将铜印还给沈舟。' }))], characters);
    assert.equal(index.people.get('沈舟').edges.length, 2);
    const debt = index.people.get('沈舟').edges.find(edge => edge.latest.note.topic === '铜印');
    assert.equal(debt.from.id, '阿绫'); assert.equal(debt.to.id, '沈舟');
    assert.equal(debt.history.length, 2); assert.equal(debt.latest.note.status, 'ended');
    assert.deepEqual(recallRelationships(index, '问沈先生铜印的事').map(hit => hit.note.status), ['ended', 'active']);
    assert.equal(recallRelationships(index, '绫姑娘回来了吗').length, 2);
});

test('limited knowledge and legacy growth remain excluded from relationship recall', () => {
    const index = buildRelationshipIndex([entry(1, note()), entry(2, note({ visibility: 'limited', knownBy: ['阿绫'], evidence: '阿绫私下怀疑沈舟。' }))],
        { ...characters, 阿绫: { ...characters.阿绫, growth: [{ dimension: 'relationship', target: '沈舟', key: '信任', state: '怀疑', evidence: '旧私密记录' }] } }, { includeGrowth: true });
    assert.equal(index.people.get('沈舟').edges.length, 2);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟'), []);
    assert.equal(recallRelationships(buildRelationshipIndex([entry(1, note()), entry(2, note({ visibility: 'limited' }))], characters, { generationEnd: 1 }), '沈舟').length, 1);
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

test('relationship extraction uses the same L0 request and rejects unquoted optional records', async t => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: note().evidence, keywords: [],
            relationNotes: [note(), note({ evidence: '虚构关系' })], stateUpdate: { version: 1, baseRound: 0, changes: {} } }) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'independent', 'main_response']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...DEFAULT_SETTINGS, relationshipMemory: true, stateUpdateMode, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' }, memory,
            { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: note().evidence, shouldCommit: () => true });
        assert.deepEqual(memory.archivePool[0].relationNotes, [note()]);
    }
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => call.messages[0].content.includes('relationNotes')));
});

test('normal generation uses public relationship history within its source boundary', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = [entry(1, note()), entry(3, note({ status: 'ended', evidence: '已归还铜印' }))];
    const chat = Array.from({ length: 8 }, (_, i) => ({ is_user: i % 2 === 0, mes: '沈舟呢' }));
    const build = (end, type = 'normal') => buildChatHistoryReplacement(memory, chat, chat.slice(0, end + 1),
        { ...DEFAULT_SETTINGS, autoHideOldMessages: false, relationshipMemory: true }, [], '', { relationshipQuery: '沈舟', generationEnd: end, generationType: type });
    assert.doesNotMatch(build(4).text, /已归还/);
    assert.match(build(6).text, /已归还/);
    assert.doesNotMatch(build(5, 'continue').text, /已归还/);
    assert.equal(build(5, 'continue').messages.at(-1).mes, chat[5].mes);
});
