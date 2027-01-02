import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, normalizeMemoryData, summarizeSingleTurn, extractLongTermFacts, rollbackMemoryFromMessageIndex,
    reconcileMemoryAfterMessageDeletion, buildChatMessageFingerprint, buildMemoryUpdateBaseline } from '../memory-engine.js';
import { applyFactChanges, getActiveFacts, editFact, deleteFact, mergeFactSources, revokeFactSource, normalizeLongTermFacts, MAX_FACT_REVISIONS, buildFactExtractionInstruction, stageFactCandidates, acceptFactCandidate, removeFactCandidate } from '../long-term-memory.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { createRecoveryPoint, restoreRecoveryPoint } from '../recovery-store.js';
const source = (round, kind = 'summary') => ({ kind, roundRange: String(round), startMessageId: (round - 1) * 2, endMessageId: round * 2 - 1, signature: 'source-' + round });
const addition = text => ({ op: 'add', text, subjects: ['甲'], storyTime: '十月', visibility: 'public' });
const settings = { apiUrl: 'https://example.test/v1', apiKey: 'test', model: 'fixture', longTermMemory: true, summaryRetryCount: 0, mergeChunkSize: 20 };
const turn = (round = 1) => ({ roundNumber: round, startMessageId: (round - 1) * 2, endMessageId: round * 2 - 1,
    dialogueText: '十月，甲向乙作出长期承诺。', shouldCommit: () => true });
const response = payload => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), { headers: { 'Content-Type': 'application/json' } });
const summary = factChanges => ({ l0_summary: '十月，甲答应长期守护城门。', keywords: ['城门'], stateLedger: { time: '十月', characters: {}, todosAndPromises: [] },
    stateUpdate: { version: 1, baseRound: 0, changes: {} }, factChanges });

test('fact extraction instruction is conservative about certainty and changing attitudes', () => {
    const instruction = buildFactExtractionInstruction();
    for (const phrase of ['确定无疑', '没有符合项时返回 []', '好感、厌恶、信任、敌意', '传闻', '未经证实', '证据不足', '不得把它推成永远有效的承诺']) {
        assert.ok(instruction.includes(phrase), `instruction should include: ${phrase}`);
    }
});
test('facts retain durable ids, deduplicate evidence and replay corrections/deletions at generation bounds', () => {
    const memory = createEmptyMemoryData();
    assert.deepEqual(applyFactChanges(memory, [addition('甲守护东门')], source(1)), { added: 1, updated: 0, deleted: 0, unchanged: 0 });
    const original = getActiveFacts(memory)[0];
    const snapshot = JSON.stringify(memory);
    applyFactChanges(memory, [addition('甲守护东门')], source(1));
    assert.equal(JSON.stringify(memory), snapshot);
    mergeFactSources(memory, original.id, source(2));
    assert.equal(getActiveFacts(memory).length, 1);
    assert.equal(getActiveFacts(memory)[0].sources.length, 2);
    assert.equal(getActiveFacts(memory)[0].id, original.id);
    editFact(memory, original.id, { text: '甲改为守护西门' }, source(3));
    assert.equal(getActiveFacts(memory, { generationEnd: 3 })[0].text, '甲守护东门');
    assert.equal(getActiveFacts(memory)[0].text, '甲改为守护西门');
    deleteFact(memory, original.id, source(4));
    assert.deepEqual(getActiveFacts(memory), []);
    assert.equal(getActiveFacts(memory, { generationEnd: 5 })[0].text, '甲改为守护西门');
    revokeFactSource(memory, source(4));
    assert.equal(getActiveFacts(memory)[0].text, '甲改为守护西门');
    revokeFactSource(memory, source(3));
    assert.equal(getActiveFacts(memory)[0].text, '甲守护东门');
    revokeFactSource(memory, source(1));
    assert.equal(getActiveFacts(memory)[0].sources.length, 1);
    revokeFactSource(memory, source(2));
    assert.deepEqual(getActiveFacts(memory), []);
});

test('historical changes replay before later corrections regardless of insertion order', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('旧约')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { text: '后来新约' }, source(4));
    editFact(memory, id, { text: '早期修正约定' }, source(2));
    assert.equal(getActiveFacts(memory)[0].text, '后来新约');
    assert.equal(getActiveFacts(memory, { generationEnd: 3 })[0].text, '早期修正约定');
});

test('manual correction/deletion retains full history and survives duplicate extraction', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('甲记得暗号')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { visibility: 'private' });
    assert.equal(getActiveFacts(memory)[0].visibility, 'private');
    deleteFact(memory, id);
    applyFactChanges(memory, [addition('甲记得暗号')], source(2));
    assert.deepEqual(getActiveFacts(memory), [], 'deleted fact must not be silently recreated by repeated evidence');
});

test('late corroborating evidence cannot resurrect an old value; manual correction uses the current story point', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('甲原来守护东门')], source(1));
    const original = getActiveFacts(memory)[0];
    editFact(memory, original.id, { text: '甲已改守西门' }, source(3));
    applyFactChanges(memory, [addition('甲原来守护东门')], source(5));
    assert.equal(getActiveFacts(memory)[0].text, '甲已改守西门');
    assert.equal(memory.longTermFacts.revisions[0].revisionId, original.revisionId);
    editFact(memory, original.id, { text: '人工确认甲守护北门' });
    assert.equal(getActiveFacts(memory)[0].text, '人工确认甲守护北门');
    assert.equal(getActiveFacts(memory, { generationEnd: 7 })[0].text, '甲已改守西门');
    assert.equal(getActiveFacts(memory)[0].source.endMessageId, 9);
});

test('private saved facts are excluded from both summary and historical extraction context', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [{ ...addition('保密旧事实不应发出'), visibility: 'private' }], source(1));
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        assert.doesNotMatch(options.body, /保密旧事实不应发出/);
        return response(summary([]));
    });
    await summarizeSingleTurn(settings, memory, turn(2));
    await extractLongTermFacts(settings, memory, turn(3));
    assert.equal(getActiveFacts(memory)[0].visibility, 'private');
});

for (const restriction of ['private', 'delete']) {
    test(`manual ${restriction} survives a real story rollback and re-extraction`, () => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('故事原文里的旧事实')], source(1));
        const id = getActiveFacts(memory)[0].id;
        const manual = source(3, 'manual');
        if (restriction === 'private') editFact(memory, id, { visibility: 'private' }, manual);
        else deleteFact(memory, id, manual);

        assert.equal(rollbackMemoryFromMessageIndex(memory, 0), true);
        const visibleAfterRollback = getActiveFacts(memory);
        assert.deepEqual(visibleAfterRollback, [], 'story evidence removed by rollback must not keep fact content active');
        assert.equal(memory.longTermFacts.controls.some(control => control.id === id
            && (restriction === 'delete' ? control.kind === 'delete' : control.visibility === 'private')), true);

        applyFactChanges(memory, [addition('故事原文里的旧事实')], source(1));
        const afterExtraction = getActiveFacts(memory);
        assert.equal(afterExtraction.length, restriction === 'private' ? 1 : 0);
        if (restriction === 'private') assert.equal(afterExtraction[0].visibility, 'private');
        if (restriction === 'private') {
            assert.equal(getActiveFacts(memory, { generationEnd: 5 })[0].visibility, 'private');
            editFact(memory, id, { visibility: 'public' }, source(4, 'manual'));
            assert.equal(getActiveFacts(memory)[0].visibility, 'public');
        }
    });

    test(`manual ${restriction} survives deletion of its original message span`, () => {
        const memory = createEmptyMemoryData();
        const chat = Array.from({ length: 6 }, (_, index) => ({ is_user: index % 2 === 0, mes: '原文' + index }));
        const previous = buildChatMessageFingerprint(chat);
        applyFactChanges(memory, [addition('待保护的旧事实')], source(1));
        const id = getActiveFacts(memory)[0].id;
        const manual = source(3, 'manual');
        if (restriction === 'private') editFact(memory, id, { visibility: 'private' }, manual);
        else deleteFact(memory, id, manual);
        chat.splice(0, 6);

        assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, previous), true);
        assert.deepEqual(getActiveFacts(memory), [], 'deleted story evidence must not leave a future fact body active');
        applyFactChanges(memory, [addition('待保护的旧事实')], source(1));
        const afterExtraction = getActiveFacts(memory);
        assert.equal(afterExtraction.length, restriction === 'private' ? 1 : 0);
        if (restriction === 'private') assert.equal(afterExtraction[0].visibility, 'private');
    });

    test(`current manual ${restriction} survives historical cutoffs, backup and recovery until revoked`, () => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('人工限制的旧事实')], source(1));
        const id = getActiveFacts(memory)[0].id;
        const manual = source(3, 'manual');
        if (restriction === 'private') editFact(memory, id, { visibility: 'private' }, manual);
        else deleteFact(memory, id, manual);
        const chat = Array.from({ length: 6 }, (_, index) => ({ is_user: index % 2 === 0, mes: '原文' + index }));
        const copies = [memory,
            parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory,
            restoreRecoveryPoint(createRecoveryPoint(memory, chat, '人工限制', 1), chat)];
        for (const copy of copies) {
            assert.deepEqual(getActiveFacts(copy, { generationEnd: 1 }), []);
            assert.deepEqual(getActiveFacts(copy, { generationEnd: 4 }), []);
            assert.equal(getActiveFacts(copy).length, restriction === 'private' ? 1 : 0);
            revokeFactSource(copy, manual);
            assert.equal(getActiveFacts(copy, { generationEnd: 1 })[0].visibility, 'public');
        }
    });

    test(`historical extraction and summary never send a later manual ${restriction} as known public context`, async t => {
        for (const pipeline of ['summary', 'history']) {
            const memory = createEmptyMemoryData();
            applyFactChanges(memory, [addition('不得发送的旧事实')], source(1));
            const id = getActiveFacts(memory)[0].id;
            if (restriction === 'private') editFact(memory, id, { visibility: 'private' }, source(3, 'manual'));
            else deleteFact(memory, id, source(3, 'manual'));
            const mock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
                assert.doesNotMatch(options.body, /不得发送的旧事实/);
                return response(summary([]));
            });
            if (pipeline === 'summary') await summarizeSingleTurn(settings, memory, turn(2));
            else await extractLongTermFacts(settings, memory, turn(2));
            assert.equal(mock.mock.callCount(), 1);
            mock.mock.restore();
        }
    });
}

test('a later manual public edit releases a historical restriction without injecting its future text', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('早期公开事实')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { visibility: 'private' }, source(3, 'manual'));
    assert.deepEqual(getActiveFacts(memory, { generationEnd: 1 }), []);
    editFact(memory, id, { text: '后来人工公开的修正', visibility: 'public' }, source(4, 'manual'));
    assert.equal(getActiveFacts(memory, { generationEnd: 1 })[0].text, '早期公开事实');
    assert.equal(getActiveFacts(memory)[0].text, '后来人工公开的修正');
});

test('strict validation rejects malformed or oversized facts atomically without truncation', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('甲'.repeat(2000))], source(1));
    const before = JSON.stringify(memory);
    for (const changes of [[addition('乙'), addition('甲'.repeat(2001))], Array(51).fill(addition('乙')),
        [{ op: 'update', id: 'missing', text: '乙' }], [{ ...addition('乙'), subjects: Array(21).fill('甲') }],
        [{ ...addition('乙'), visibility: 'everyone' }], [{ ...addition('乙'), unknown: true }]]) {
        assert.throws(() => applyFactChanges(memory, changes, source(2)), /长期事实/);
        assert.equal(JSON.stringify(memory), before);
    }
    const corrupt = structuredClone(memory);
    corrupt.longTermFacts.revisions[0].signature = 'tampered';
    assert.throws(() => normalizeMemoryData(corrupt), /signature/);
    assert.equal(corrupt.longTermFacts.revisions[0].text.length, 2000);
    assert.throws(() => normalizeLongTermFacts({ version: 2, revisions: [] }), /revisions/);
    assert.throws(() => normalizeLongTermFacts({ version: 1, revisions: Array(MAX_FACT_REVISIONS + 1) }), /revisions/);
    assert.equal(normalizeMemoryData({ levels: {}, stateLedger: {} }).longTermFacts.version, 1);
});

for (const mode of ['with_summary', 'independent', 'main_response', 'summaryOnly']) {
    test(`L0 ${mode} applies optional facts within its only request`, async t => {
        const memory = createEmptyMemoryData();
        let calls = 0;
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            calls++;
            assert.match(JSON.parse(options.body).messages[0].content, /factChanges/);
            return response(summary([addition('甲长期守护城门')]));
        });
        const result = await summarizeSingleTurn({ ...settings, stateUpdateMode: mode === 'summaryOnly' ? 'with_summary' : mode }, memory,
            { ...turn(), summaryOnly: mode === 'summaryOnly' });
        assert.equal(calls, 1);
        assert.equal(result.factStatus, 'applied');
        assert.equal(getActiveFacts(memory)[0].text, '甲长期守护城门');
        assert.equal(getActiveFacts(memory)[0].source.endMessageId, 1);
    });
}

test('bad optional facts never retry or discard a valid paid summary', async t => {
    const memory = createEmptyMemoryData();
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return response(summary([addition('甲'), addition('乙'.repeat(2001))])); });
    const result = await summarizeSingleTurn(settings, memory, turn());
    assert.equal(calls, 1);
    assert.equal(result.factStatus, 'failed');
    assert.match(result.factError, /text/);
    assert.equal(memory.archivePool.length, 1);
    assert.deepEqual(getActiveFacts(memory), []);
    assert.equal(memory.archivePool[0].factError, undefined);
});

test('disabled facts accept a summary without asking for or applying factChanges', async t => {
    const memory = createEmptyMemoryData();
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        assert.doesNotMatch(JSON.parse(options.body).messages[0].content, /factChanges/);
        return response(summary([addition('不可加入')]));
    });
    const result = await summarizeSingleTurn({ ...settings, longTermMemory: false }, memory, turn());
    assert.equal(result.factStatus, 'disabled');
    assert.deepEqual(getActiveFacts(memory), []);
});

test('L0 re-summary revokes only its own evidence and retains later corrections', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('最初约定')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { text: '旧第二轮约定' }, source(2));
    editFact(memory, id, { text: '后续第四轮约定' }, source(4));
    memory.lastProcessedMessageId = 7;
    t.mock.method(globalThis, 'fetch', async () => response(summary([{ op: 'update', id, text: '重总结第二轮约定' }])));
    const result = await summarizeSingleTurn(settings, memory, turn(2));
    assert.equal(result.factStatus, 'applied');
    assert.equal(getActiveFacts(memory)[0].text, '后续第四轮约定');
    assert.equal(getActiveFacts(memory, { generationEnd: 3 })[0].text, '重总结第二轮约定');
    assert.ok(memory.longTermFacts.revisions.some(item => item.text === '旧第二轮约定' && item.sources.length === 0));
});

test('re-extracting the first evidence preserves its fact id and does not duplicate a later correction', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('第一轮最初约定')], source(1));
    const original = getActiveFacts(memory)[0];
    editFact(memory, original.id, { text: '第四轮最后约定' }, source(4));
    t.mock.method(globalThis, 'fetch', async () => response(summary([addition('第一轮最初约定')])));
    await summarizeSingleTurn(settings, memory, turn(1));
    assert.equal(getActiveFacts(memory).length, 1);
    assert.equal(getActiveFacts(memory)[0].id, original.id);
    assert.equal(getActiveFacts(memory)[0].text, '第四轮最后约定');
    assert.equal(getActiveFacts(memory, { generationEnd: 1 })[0].text, '第一轮最初约定');
    await extractLongTermFacts(settings, memory, turn(1));
    assert.equal(getActiveFacts(memory).length, 1);
    assert.equal(getActiveFacts(memory)[0].id, original.id);
});

test('rollback handles facts without L0 and restores the last surviving correction', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('先前事实')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { text: '后来事实' }, source(2));
    assert.equal(rollbackMemoryFromMessageIndex(memory, 2), true);
    assert.equal(getActiveFacts(memory)[0].text, '先前事实');
    assert.equal(rollbackMemoryFromMessageIndex(memory, 0), true);
    assert.deepEqual(getActiveFacts(memory), []);
});

test('message deletion revokes overlapping evidence and remaps surviving later sources', () => {
    const memory = createEmptyMemoryData();
    const chat = Array.from({ length: 8 }, (_, index) => ({ is_user: index % 2 === 0, mes: '唯一原文' + index }));
    const previous = buildChatMessageFingerprint(chat);
    applyFactChanges(memory, [addition('第一轮事实')], source(1));
    applyFactChanges(memory, [addition('第二轮事实')], source(2));
    applyFactChanges(memory, [addition('第四轮事实')], source(4));
    const last = getActiveFacts(memory).find(item => item.text === '第四轮事实');
    chat.splice(2, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, previous), true);
    const facts = getActiveFacts(memory);
    assert.deepEqual(facts.map(item => item.text), ['第一轮事实', '第四轮事实']);
    assert.equal(facts[1].source.roundRange, '3');
    assert.equal(facts[1].source.startMessageId, 4);
    assert.equal(facts[1].source.endMessageId, 5);
    assert.equal(facts[1].id, last.id);
    assert.equal(facts[1].revisionId, last.revisionId);
});

for (const [label, cutoff, count] of [['first reply', 1, 1], ['first round', 0, 2]]) {
    test(`deleting the ${label} retains valid first-round and grouped fact sources`, () => {
        const memory = createEmptyMemoryData();
        const chat = Array.from({ length: 8 }, (_, index) => ({ is_user: index % 2 === 0, mes: '唯一原文' + index }));
        const previous = buildChatMessageFingerprint(chat);
        applyFactChanges(memory, [addition('第一轮被删事实')], source(1));
        applyFactChanges(memory, [addition('第二轮幸存事实')], source(2));
        const groupedSource = { ...source(2, 'history'), endMessageId: 5, roundRange: '2-3' };
        applyFactChanges(memory, [addition('两轮范围幸存事实')], groupedSource);
        const originals = new Map(getActiveFacts(memory).map(fact => [fact.text, fact]));
        chat.splice(cutoff, count);
        assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, previous), true);
        assert.doesNotThrow(() => normalizeMemoryData(memory));
        const facts = getActiveFacts(memory);
        assert.deepEqual(facts.map(fact => fact.text), ['第二轮幸存事实', '两轮范围幸存事实']);
        for (const [index, fact] of facts.entries()) {
            const original = originals.get(fact.text);
            assert.equal(fact.id, original.id);
            assert.equal(fact.revisionId, original.revisionId);
            assert.deepEqual(fact.source, { ...original.source, startMessageId: 2 - count,
                endMessageId: original.source.endMessageId - count, roundRange: index ? '1-2' : '1' });
            assert.ok(memory.longTermFacts.scannedSources.some(origin => JSON.stringify(origin) === JSON.stringify(fact.source)));
        }
        assert.equal(getActiveFacts(memory, { generationEnd: 3 - count })[0].id, facts[0].id);
        assert.deepEqual(parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory, memory);
        assert.deepEqual(restoreRecoveryPoint(createRecoveryPoint(memory, chat, '删除首轮', 1), chat), memory);
    });
}

test('summary transactions ignore and preserve concurrent fact-vector completions', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('已有事实')], source(1));
    const fact = getActiveFacts(memory)[0];
    const vector = { factId: fact.id, revisionId: fact.revisionId, sig: fact.signature, model: 'fixture', dim: 2, embedding: [0, 1] };
    const baseline = buildMemoryUpdateBaseline(memory);
    t.mock.method(globalThis, 'fetch', async () => {
        memory.factVectors = [vector];
        assert.equal(buildMemoryUpdateBaseline(memory), baseline);
        return response(summary([addition('下一轮事实')]));
    });
    const result = await summarizeSingleTurn(settings, memory, turn(2));
    assert.ok(result);
    assert.deepEqual(memory.factVectors, [vector]);
    assert.equal(getActiveFacts(memory).length, 2);
});

test('standalone historical extraction is atomic, guarded, and independent of L0 archiving', async t => {
    const memory = createEmptyMemoryData();
    t.mock.method(globalThis, 'fetch', async () => response({ factChanges: [addition('历史事实')], factCandidates: [{ text: '待确认旧址', subjects: ['甲'], visibility: 'public', evidence: '也许住过青州', reason: '语气尚不确定' }] }));
    assert.equal((await extractLongTermFacts(settings, memory, turn())).added, 1);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(getActiveFacts(memory)[0].source.kind, 'history');
    assert.equal(memory.longTermFacts.candidates.length, 1);
    const before = JSON.stringify(memory);
    let active = true;
    t.mock.method(globalThis, 'fetch', async () => { active = false; return response({ factChanges: [addition('丢弃')] }); });
    assert.equal(await extractLongTermFacts(settings, memory, turn(2), { shouldCommit: () => active }), null);
    assert.equal(JSON.stringify(memory), before);
    t.mock.method(globalThis, 'fetch', async () => response({ factChanges: [addition('乙'.repeat(2001))] }));
    await assert.rejects(() => extractLongTermFacts(settings, memory, turn(2)), /text/);
    assert.equal(JSON.stringify(memory), before);
});

test('empty successful extraction records scanned evidence atomically and rollback clears it', async t => {
    const memory = createEmptyMemoryData();
    t.mock.method(globalThis, 'fetch', async () => response(summary([])));
    await extractLongTermFacts(settings, memory, turn(1));
    await extractLongTermFacts(settings, memory, turn(2));
    assert.equal(memory.longTermFacts.scannedSources.length, 2);
    assert.equal(memory.longTermFacts.revisions.length, 0);
    assert.equal(rollbackMemoryFromMessageIndex(memory, 2), true);
    assert.equal(memory.longTermFacts.scannedSources.length, 1);
    const reloaded = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory;
    assert.deepEqual(reloaded.longTermFacts.scannedSources, memory.longTermFacts.scannedSources);
    const chat = [{ is_user: true, mes: '原文' }, { is_user: false, mes: '内容' }];
    assert.deepEqual(restoreRecoveryPoint(createRecoveryPoint(memory, chat, '扫描'), chat).longTermFacts, memory.longTermFacts);
    assert.equal(revokeFactSource(memory, memory.longTermFacts.scannedSources[0]), 1);
    assert.deepEqual(memory.longTermFacts.scannedSources, []);
    for (const scannedSources of [null, {}, [{}], Array(50001).fill(source(1))]) {
        assert.throws(() => normalizeLongTermFacts({ version: 1, revisions: [], scannedSources }), /source|scannedSources/);
    }
    assert.deepEqual(normalizeLongTermFacts({ version: 1, revisions: [] }).scannedSources, []);
});

test('failed facts never record a successful scan', async t => {
    const memory = createEmptyMemoryData();
    t.mock.method(globalThis, 'fetch', async () => response(summary([addition('甲'.repeat(2001))])));
    const result = await summarizeSingleTurn(settings, memory, turn());
    assert.equal(result.factStatus, 'failed');
    assert.deepEqual(memory.longTermFacts.scannedSources, []);
});

for (const mode of ['disabled', 'missing', 'invalid-shape', 'invalid-id', 'empty']) {
    test(`re-summary ${mode} commits optional fact replacement only on success`, async t => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('原事实')], source(1));
        const before = structuredClone(memory.longTermFacts);
        // Exercise the historical rollback path as well as optional-fact replacement.
        memory.lastProcessedMessageId = 1;
        memory.lastProcessedRound = 1;
        const changes = mode === 'missing' ? undefined : mode === 'invalid-shape'
            ? [addition('新事实'), addition('乙'.repeat(2001))] : mode === 'invalid-id'
                ? [addition('新事实'), { op: 'update', id: 'missing-id', text: '无效更正' }] : [];
        let calls = 0;
        t.mock.method(globalThis, 'fetch', async () => { calls++; return response(summary(changes)); });
        const result = await summarizeSingleTurn({ ...settings, longTermMemory: mode !== 'disabled', summaryRetryCount: 2 }, memory, turn());
        assert.equal(calls, 1);
        assert.equal(memory.archivePool.length, 1, 'valid paid summary must survive optional fact failures');
        assert.equal(result.factStatus, mode === 'empty' ? 'applied' : mode === 'disabled'
            ? 'disabled' : mode.startsWith('invalid') ? 'failed' : 'unchanged');
        if (mode === 'empty') {
            assert.deepEqual(getActiveFacts(memory), []);
            assert.equal(memory.longTermFacts.revisions[0].id, before.revisions[0].id);
            assert.deepEqual(memory.longTermFacts.revisions[0].sources, []);
            assert.equal(memory.longTermFacts.scannedSources.length, 1);
        } else {
            assert.deepEqual(memory.longTermFacts, before, 'missing/failed/disabled extraction must preserve the entire old fact store');
        }
    });
}

for (const pipeline of ['summary', 'history']) {
    test(`${pipeline} partial replacement preserves wider evidence and independent sources`, async t => {
        const memory = createEmptyMemoryData();
        const wide = { ...source(1), roundRange: '1-2', endMessageId: 3 };
        applyFactChanges(memory, [addition('第一轮事实'), addition('第二轮事实')], wide);
        applyFactChanges(memory, [addition('仅窄范围事实')], source(1));
        applyFactChanges(memory, [addition('多来源事实')], source(1));
        applyFactChanges(memory, [addition('多来源事实')], source(3));
        const originalIds = new Map(getActiveFacts(memory).map(fact => [fact.text, fact.id]));
        t.mock.method(globalThis, 'fetch', async () => response(summary([])));
        if (pipeline === 'summary') await summarizeSingleTurn(settings, memory, turn(1));
        else await extractLongTermFacts(settings, memory, turn(1));
        const facts = new Map(getActiveFacts(memory).map(fact => [fact.text, fact]));
        assert.deepEqual([...facts.keys()].sort(), ['第一轮事实', '第二轮事实', '多来源事实'].sort());
        for (const fact of facts.values()) assert.equal(fact.id, originalIds.get(fact.text));
        assert.deepEqual(facts.get('第一轮事实').sources, [wide]);
        assert.deepEqual(facts.get('第二轮事实').sources, [wide]);
        assert.deepEqual(facts.get('多来源事实').sources, [source(3)]);
        assert.ok(memory.longTermFacts.scannedSources.some(origin => origin.roundRange === '1-2'));
    });

    test(`${pipeline} full-range empty extraction replaces covered wider evidence`, async t => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('整段事实')], { ...source(1), roundRange: '1-2', endMessageId: 3 });
        t.mock.method(globalThis, 'fetch', async () => response(summary([])));
        const input = { ...turn(1), startRound: 1, endRound: 2, endMessageId: 3 };
        if (pipeline === 'summary') await summarizeSingleTurn(settings, memory, input);
        else await extractLongTermFacts(settings, memory, input);
        assert.deepEqual(getActiveFacts(memory), []);
        assert.deepEqual(memory.longTermFacts.revisions[0].sources, []);
        assert.equal(memory.longTermFacts.scannedSources.length, 1);
        assert.equal(memory.longTermFacts.scannedSources[0].roundRange, '1-2');
    });
}

test('earlier same-content history evidence advances visibility without changing ids or later corrections', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('原约定')], source(3));
    const original = getActiveFacts(memory)[0];
    editFact(memory, original.id, { text: '第四轮新约定' }, source(4));
    t.mock.method(globalThis, 'fetch', async () => response({ factChanges: [addition('原约定')] }));
    await extractLongTermFacts(settings, memory, turn(1));
    const early = getActiveFacts(memory, { generationEnd: 1 })[0];
    assert.equal(early.text, '原约定');
    assert.equal(early.id, original.id);
    assert.equal(early.revisionId, original.revisionId);
    assert.equal(early.effectiveMessageId, 1);
    assert.equal(getActiveFacts(memory)[0].text, '第四轮新约定');
    assert.equal(getActiveFacts(memory)[0].id, original.id);
    assert.equal(memory.longTermFacts.revisions.length, 2);
});

for (const override of ['delete', 'private', 'correction']) {
    test(`source-less history preserves manual ${override} across backup/recovery and re-extraction`, async t => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('旧内容关联')], source(1));
        const original = getActiveFacts(memory)[0];
        if (override === 'delete') deleteFact(memory, original.id);
        else editFact(memory, original.id, override === 'private' ? { visibility: 'private' } : { text: '人工确认内容' });
        t.mock.method(globalThis, 'fetch', async () => response(summary([])));
        await summarizeSingleTurn(settings, memory, turn(1));
        const historical = memory.longTermFacts.revisions.find(revision => revision.revisionId === original.revisionId);
        assert.deepEqual(historical.sources, []);
        assert.equal(historical.text, original.text);
        const chat = [{ is_user: true, mes: '原文' }, { is_user: false, mes: '正文' }];
        const restored = [
            parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory,
            restoreRecoveryPoint(JSON.parse(JSON.stringify(createRecoveryPoint(memory, chat, '人工覆盖', 1))), chat),
        ];
        t.mock.method(globalThis, 'fetch', async () => response({ factChanges: [addition('旧内容关联')] }));
        for (const copy of restored) {
            assert.deepEqual(copy.longTermFacts, memory.longTermFacts);
            await extractLongTermFacts(settings, copy, turn(2));
            const active = getActiveFacts(copy);
            if (override === 'delete') assert.deepEqual(active, []);
            else {
                assert.equal(active.length, 1);
                assert.equal(active[0].id, original.id);
                assert.equal(active[0].text, override === 'private' ? original.text : '人工确认内容');
                assert.equal(active[0].visibility, override === 'private' ? 'private' : 'public');
            }
            assert.equal(new Set(copy.longTermFacts.revisions.map(revision => revision.id)).size, 1);
        }
    });
}

test('inactive history is strictly validated, excluded from active facts, and can regain evidence with the same id', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('待复核内容')], source(1));
    const original = getActiveFacts(memory)[0];
    revokeFactSource(memory, source(1));
    assert.deepEqual(getActiveFacts(memory), []);
    assert.deepEqual(getActiveFacts(memory, { generationEnd: 1 }), []);
    assert.equal(memory.longTermFacts.revisions.length, 1);
    assert.deepEqual(normalizeLongTermFacts(memory.longTermFacts), memory.longTermFacts);
    for (const patch of [{ effectiveMessageId: undefined }, { effectiveMessageId: -2 }, { sources: null }, { signature: 'tampered' }]) {
        const corrupt = structuredClone(memory);
        Object.assign(corrupt.longTermFacts.revisions[0], patch);
        assert.throws(() => parseMemoryBackup(JSON.stringify(corrupt), 'chat'), /长期事实/);
        assert.throws(() => createRecoveryPoint(corrupt, [], '损坏'), /长期事实/);
    }
    applyFactChanges(memory, [addition('待复核内容')], source(2));
    assert.equal(getActiveFacts(memory)[0].id, original.id);
    assert.equal(getActiveFacts(memory)[0].revisionId, original.revisionId);
    assert.deepEqual(getActiveFacts(memory, { generationEnd: 1 }), [], 'inactive content history alone must not become historical evidence');
});

test('message deletion retains inactive content association protecting a surviving manual private override', () => {
    const memory = createEmptyMemoryData();
    const chat = Array.from({ length: 6 }, (_, index) => ({ is_user: index % 2 === 0, mes: '唯一原文' + index }));
    const previous = buildChatMessageFingerprint(chat);
    applyFactChanges(memory, [addition('需要保密的内容')], source(1));
    const id = getActiveFacts(memory)[0].id;
    memory.lastProcessedMessageId = 5;
    memory.lastProcessedRound = 3;
    editFact(memory, id, { visibility: 'private' });
    chat.splice(0, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, previous), true);
    assert.deepEqual(memory.longTermFacts.revisions[0].sources, []);
    applyFactChanges(memory, [addition('需要保密的内容')], source(3));
    assert.equal(getActiveFacts(memory).length, 1);
    assert.equal(getActiveFacts(memory)[0].id, id);
    assert.equal(getActiveFacts(memory)[0].visibility, 'private');
});

for (const mode of ['missing', 'invalid', 'empty']) {
    test(`historical ${mode} replacement preserves facts unless the response succeeds`, async t => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('旧历史事实')], source(1, 'history'));
        const before = structuredClone(memory.longTermFacts);
        const changes = mode === 'missing' ? undefined : mode === 'invalid'
            ? [addition('可用新事实'), { op: 'update', id: 'missing', text: '无效更正' }] : [];
        t.mock.method(globalThis, 'fetch', async () => response({ factChanges: changes }));
        if (mode === 'empty') {
            await extractLongTermFacts(settings, memory, turn(1));
            assert.deepEqual(getActiveFacts(memory), []);
            assert.deepEqual(memory.longTermFacts.revisions[0].sources, []);
            assert.equal(memory.longTermFacts.scannedSources.length, 1);
        } else {
            await assert.rejects(() => extractLongTermFacts(settings, memory, turn(1)), /factChanges|fact id/);
            assert.deepEqual(memory.longTermFacts, before);
        }
    });
}

test('disabling facts during a pending historical request discards its response', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('保存事实')], source(1));
    const before = structuredClone(memory);
    const mutableSettings = { ...settings };
    t.mock.method(globalThis, 'fetch', async () => {
        mutableSettings.longTermMemory = false;
        return response({ factChanges: [addition('应丢弃的新事实')] });
    });
    assert.equal(await extractLongTermFacts(mutableSettings, memory, turn(1)), null);
    assert.deepEqual(memory, before);
});

test('disabled standalone extraction never calls the model or changes existing facts', async t => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('保存事实')], source(1));
    const before = structuredClone(memory);
    t.mock.method(globalThis, 'fetch', async () => { assert.fail('disabled facts must not call the model'); });
    assert.equal(await extractLongTermFacts({ ...settings, longTermMemory: false }, memory, turn(1)), null);
    assert.deepEqual(memory, before);
});

for (const pipeline of ['summary', 'history']) {
    test(`${pipeline} early corroboration preserves the intervening value and later correction after source replacement`, async t => {
        const memory = createEmptyMemoryData();
        applyFactChanges(memory, [addition('甲驻守东门')], source(3));
        const id = getActiveFacts(memory)[0].id;
        editFact(memory, id, { text: '甲驻守西门' }, source(4));
        const correction = getActiveFacts(memory)[0];
        let changes = [addition('甲驻守西门')];
        const mock = t.mock.method(globalThis, 'fetch', async () => response(summary(changes)));
        const extract = () => pipeline === 'summary' ? summarizeSingleTurn(settings, memory, turn(1))
            : extractLongTermFacts(settings, memory, turn(1));
        await extract();
        assert.equal(memory.longTermFacts.revisions.length, 2);
        for (const [end, text] of [[1, '甲驻守西门'], [5, '甲驻守东门'], [7, '甲驻守西门']]) {
            const fact = getActiveFacts(memory, { generationEnd: end })[0];
            assert.equal(fact.id, id);
            assert.equal(fact.text, text);
        }
        const earlyCorrection = getActiveFacts(memory)[0];
        assert.equal(earlyCorrection.revisionId, correction.revisionId);
        assert.equal(earlyCorrection.revisionMessageId, 7);
        assert.equal(earlyCorrection.effectiveMessageId, 1);
        const chat = Array.from({ length: 8 }, (_, index) => ({ is_user: index % 2 === 0, mes: '虚构剧情' + index }));
        for (const copy of [
            parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory,
            restoreRecoveryPoint(createRecoveryPoint(memory, chat, '独立修订时点', 1), chat),
        ]) {
            const evidence = copy.longTermFacts.revisions.find(revision => revision.revisionId === correction.revisionId).sources;
            const removeEarly = structuredClone(copy);
            revokeFactSource(removeEarly, evidence.find(origin => origin.endMessageId === 1));
            assert.equal(getActiveFacts(removeEarly)[0].text, '甲驻守西门');
            assert.equal(getActiveFacts(removeEarly)[0].effectiveMessageId, 7);
            assert.deepEqual(getActiveFacts(removeEarly, { generationEnd: 1 }), []);
            revokeFactSource(copy, source(4));
            assert.equal(getActiveFacts(copy)[0].text, '甲驻守东门');
            assert.equal(getActiveFacts(copy, { generationEnd: 1 })[0].text, '甲驻守西门');
        }
        changes = [];
        await extract();
        assert.equal(mock.mock.callCount(), 2);
        assert.equal(getActiveFacts(memory)[0].text, '甲驻守西门');
        assert.equal(getActiveFacts(memory)[0].effectiveMessageId, 7);
        assert.equal(getActiveFacts(memory)[0].revisionMessageId, 7);
    });
}

test('late corroboration cannot revive an old value when its original source is revoked', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('最初约定')], source(1));
    const original = getActiveFacts(memory)[0];
    editFact(memory, original.id, { text: '第三轮更正约定' }, source(3));
    applyFactChanges(memory, [addition('最初约定')], source(5));
    revokeFactSource(memory, source(1));
    const historical = memory.longTermFacts.revisions.find(revision => revision.revisionId === original.revisionId);
    assert.equal(historical.effectiveMessageId, 9);
    assert.equal(historical.revisionMessageId, 1);
    assert.deepEqual(getActiveFacts(memory, { generationEnd: 1 }), []);
    assert.equal(getActiveFacts(memory, { generationEnd: 5 })[0].text, '第三轮更正约定');
    assert.equal(getActiveFacts(memory)[0].text, '第三轮更正约定');
    const legacy = structuredClone(memory);
    for (const revision of legacy.longTermFacts.revisions) delete revision.revisionMessageId;
    legacy.longTermFacts.revisions[0].effectiveMessageId = 1; // Old stores retained a withdrawn original time.
    assert.equal(getActiveFacts(legacy)[0].text, '第三轮更正约定');
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat', 1)), 'chat').memory;
    assert.equal(getActiveFacts(restored)[0].text, '第三轮更正约定');
    revokeFactSource(restored, source(3));
    assert.equal(getActiveFacts(restored)[0].text, '最初约定');
    assert.equal(getActiveFacts(restored)[0].effectiveMessageId, 9);
    assert.deepEqual(getActiveFacts(restored, { generationEnd: 7 }), []);
});

test('later insertion of an intervening correction preserves both same-content source times and legacy imports', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('第一轮及第三轮约定')], source(3));
    const id = getActiveFacts(memory)[0].id;
    applyFactChanges(memory, [addition('第一轮及第三轮约定')], source(1));
    editFact(memory, id, { text: '第二轮临时约定' }, source(2));
    const legacy = structuredClone(memory);
    for (const revision of legacy.longTermFacts.revisions) delete revision.revisionMessageId;
    for (const copy of [memory, legacy]) {
        for (const [end, text] of [[1, '第一轮及第三轮约定'], [3, '第二轮临时约定'], [5, '第一轮及第三轮约定']]) {
            assert.equal(getActiveFacts(copy, { generationEnd: end })[0].text, text);
        }
        revokeFactSource(copy, source(3));
        assert.equal(getActiveFacts(copy)[0].text, '第二轮临时约定');
        assert.equal(copy.longTermFacts.revisions[0].effectiveMessageId, 1);
        assert.equal(copy.longTermFacts.revisions[0].revisionMessageId, 5);
    }
    const corrupt = structuredClone(memory);
    corrupt.longTermFacts.revisions[0].revisionMessageId = -2;
    assert.throws(() => normalizeLongTermFacts(corrupt.longTermFacts), /revisionMessageId/);
});

test('deleting early corroboration remaps the surviving correction anchor and evidence together', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('甲驻守东门')], source(3));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { text: '甲驻守西门' }, source(4));
    const revisionId = getActiveFacts(memory)[0].revisionId;
    applyFactChanges(memory, [addition('甲驻守西门')], source(1));
    const chat = Array.from({ length: 8 }, (_, index) => ({ is_user: index % 2 === 0, mes: '虚构剧情' + index }));
    const before = buildChatMessageFingerprint(chat);
    chat.splice(0, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, before), true);
    assert.equal(getActiveFacts(memory, { generationEnd: 3 })[0].text, '甲驻守东门');
    const current = getActiveFacts(memory)[0];
    assert.equal(current.text, '甲驻守西门');
    assert.equal(current.id, id);
    assert.equal(current.revisionId, revisionId);
    assert.equal(current.revisionMessageId, 5);
    assert.equal(current.effectiveMessageId, 5);
    assert.equal(current.source.endMessageId, 5);
});

test('message deletion persists remapped inactive anchors even when all surviving evidence precedes it', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('幸存的原始约定')], source(1));
    const id = getActiveFacts(memory)[0].id;
    editFact(memory, id, { text: '已撤销的后续更正' }, source(4));
    revokeFactSource(memory, source(4));
    const chat = Array.from({ length: 8 }, (_, index) => ({ is_user: index % 2 === 0, mes: '虚构剧情' + index }));
    const before = buildChatMessageFingerprint(chat);
    chat.splice(2, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, before), true);
    const inactive = memory.longTermFacts.revisions.find(revision => !revision.sources.length);
    assert.equal(inactive.revisionMessageId, 5);
    assert.equal(inactive.effectiveMessageId, 5);
    assert.equal(getActiveFacts(memory)[0].text, '幸存的原始约定');
});

test('a fifty-change batch sees its own additions, corrections, tombstones and historical updates', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [{ ...addition('原始约定'), id: 'fixture-existing' }], source(1));
    editFact(memory, 'fixture-existing', { text: '第四轮最新约定' }, source(4));
    const sequential = structuredClone(memory);
    const changes = [
        { ...addition('批内新增约定'), id: 'fixture-batch' }, addition('批内新增约定'),
        { op: 'update', id: 'fixture-batch', text: '批内更正约定' }, { op: 'delete', id: 'fixture-batch' },
        addition('批内更正约定'), { op: 'update', id: 'fixture-batch', text: '批内恢复约定', visibility: 'private' },
        { op: 'update', id: 'fixture-existing', text: '第二轮历史约定' },
        { op: 'update', id: 'fixture-existing', storyTime: '十一月' }, { op: 'update', id: 'fixture-existing' },
    ];
    while (changes.length < 50) changes.push({ ...addition('独立虚构事实' + changes.length), id: 'fixture-' + changes.length });
    const total = { added: 0, updated: 0, deleted: 0, unchanged: 0 };
    for (const change of changes) {
        const result = applyFactChanges(sequential, [change], source(2));
        for (const key of Object.keys(total)) total[key] += result[key];
    }
    assert.deepEqual(applyFactChanges(memory, changes, source(2)), total);
    const history = copy => copy.longTermFacts.revisions.map(({ revisionId, at, ...revision }) => revision);
    assert.deepEqual(history(memory), history(sequential));
    assert.equal(getActiveFacts(memory).find(fact => fact.id === 'fixture-existing').text, '第四轮最新约定');
    const early = getActiveFacts(memory, { generationEnd: 3 }).find(fact => fact.id === 'fixture-existing');
    assert.equal(early.text, '第二轮历史约定');
    assert.equal(early.storyTime, '十一月');
    assert.equal(getActiveFacts(memory).find(fact => fact.id === 'fixture-batch').visibility, 'private');
    assert.equal(memory.longTermFacts.revisions.filter(revision => revision.id === 'fixture-batch').length, 4);
});

test('a late invalid id leaves preceding indexed evidence changes and new revisions entirely uncommitted', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('已有约定')], source(1));
    const before = structuredClone(memory.longTermFacts);
    const freeze = value => {
        if (!value || typeof value !== 'object') return;
        Object.freeze(value);
        for (const child of Object.values(value)) freeze(child);
    };
    freeze(memory.longTermFacts);
    assert.throws(() => applyFactChanges(memory, [addition('已有约定'),
        { ...addition('批内新事实'), id: 'fixture-new' }, { op: 'update', id: 'fixture-new', text: '批内修正' },
        { op: 'update', id: 'missing', text: '最后一条无效' }], source(2)), /fact id/);
    assert.deepEqual(memory.longTermFacts, before);
});

test('backup/recovery preserve complete revision history and validate fact cache fields strictly', () => {
    const memory = createEmptyMemoryData();
    applyFactChanges(memory, [addition('旧事实')], source(1));
    const fact = getActiveFacts(memory)[0];
    editFact(memory, fact.id, { text: '新事实', visibility: 'private' }, source(2));
    const active = getActiveFacts(memory)[0];
    memory.factVectors = [{ factId: active.id, revisionId: active.revisionId, sig: active.signature, model: 'fixture', dim: 2, embedding: [0, 1] }];
    const envelope = createMemoryBackup(memory, 'chat', 1);
    assert.deepEqual(parseMemoryBackup(JSON.stringify(envelope), 'chat').memory, memory);
    const chat = [{ is_user: true, mes: '剧情' }, { is_user: false, mes: '正文' }];
    const point = createRecoveryPoint(memory, chat, '事实编辑', 1);
    assert.deepEqual(restoreRecoveryPoint(point, chat), memory);
    for (const patch of [{ dim: 3 }, { embedding: ['bad', 1] }, { model: '' }, { factId: 1 }, { extra: true }]) {
        const corrupt = structuredClone(memory);
        Object.assign(corrupt.factVectors[0], patch);
        assert.throws(() => parseMemoryBackup(JSON.stringify(corrupt), 'chat'), /factVectors/);
        assert.throws(() => createRecoveryPoint(corrupt, chat, '损坏'), /factVectors/);
    }
    const corrupt = structuredClone(memory);
    corrupt.longTermFacts.revisions[0].text = '甲'.repeat(2001);
    assert.throws(() => parseMemoryBackup(JSON.stringify(corrupt), 'chat'), /text/);
});

test('fact candidates remain outside active memory until explicitly accepted', () => {
    const memory = createEmptyMemoryData();
    const candidate = { text: '甲的出生地可能是青州', subjects: ['甲'], storyTime: '', visibility: 'public', evidence: '卷宗里写着甲或许来自青州', reason: '原文仍是推测' };
    const staged = stageFactCandidates(memory, [candidate], source(8));
    assert.equal(staged.added, 1);
    assert.equal(getActiveFacts(memory).length, 0);
    assert.equal(normalizeLongTermFacts(JSON.parse(JSON.stringify(memory.longTermFacts))).candidates.length, 1);
    const fact = acceptFactCandidate(memory, staged.candidates[0].id);
    assert.equal(fact.added, 1);
    assert.equal(getActiveFacts(memory)[0].text, candidate.text);
    const ignored = stageFactCandidates(memory, [{ ...candidate, text: '甲的旧居可能在青州' }], source(9)).candidates[0];
    assert.equal(removeFactCandidate(memory, ignored.id), true);
    assert.equal(normalizeLongTermFacts(memory.longTermFacts).candidates.length, 0);
});
