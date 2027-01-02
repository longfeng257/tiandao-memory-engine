import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractionContext, extractionFacts } from '../extraction-context.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, extractLongTermFacts, extractStateChanges, mergeStateLedger,
    recordStateLedger, summarizeSingleTurn } from '../memory-engine.js';
import { applyFactChanges, getActiveFacts } from '../long-term-memory.js';

const settings = { ...DEFAULT_SETTINGS, scopedLedger: true, apiUrl: 'https://fixture.invalid/v1',
    apiKey: 'fixture', model: 'test', summaryRetryCount: 0 };
const dialogue = '沈舟在西厢收好账册。';
function ledger() {
    return mergeStateLedger({}, { time: '第1天', characters: {
        沈舟: { canonicalName: '沈舟', present: true, importance: 'core', importanceReason: '旅人', location: '西厢',
            inventory: ['账册：随身携带'], statusAndAction: '清点账册' },
        白衣客: { canonicalName: '林绫', aliases: ['阿绫'], present: false, importance: 'supporting', importanceReason: '长期同伴',
            location: '远方港口', lastSeenRound: 1, wear: '墨色斗篷', inventory: ['玉佩：贴身收藏'],
            placedItems: ['旧匣：放在港口屋内'], viewTarget: '远港密信内容', bodyStatus: '左手伤痕', variables: { 港口声望: 82 },
            growth: [{ key: '谨慎', dimension: 'cognition', target: '', state: '出发前核实航线', turningPoint: true },
                { key: '去留', dimension: 'cognition', target: '', state: '准备独自离队', turningPoint: true, publicAttested: true }] },
    }, todosAndPromises: [
        { id: 'local', text: '核实账册', ownerId: '沈舟', completed: false },
        { id: 'remote', text: '远港私人约定', ownerId: '白衣客', completed: false },
        { id: 'aware', text: '同伴已告知的约定', ownerId: '白衣客', awareIds: ['沈舟'], completed: false },
    ] }, 1, '林绫公开表示，今后出发前核实航线。<private>林绫准备独自离队。</private>');
}
const fact = (id, subjects, text = '火星陨石具有黑色熔壳') => ({ id, subjects, text, visibility: 'public' });

test('extraction context scopes full character fields and known todos without mutating the complete ledger', () => {
    const source = ledger(), before = structuredClone(source);
    const context = extractionContext(settings, source, dialogue, '沈舟');
    assert.deepEqual([...context.loaded], ['沈舟']);
    assert.equal(context.ledger.characters.沈舟.inventory[0], '账册：随身携带');
    assert.deepEqual(context.ledger.characters.白衣客, { present: false, canonicalName: '林绫', aliases: ['阿绫'],
        location: '远方港口', lastSeenRound: source.characters.白衣客.lastSeenRound });
    assert.deepEqual(context.ledger.todosAndPromises.map(todo => todo.id), ['local', 'aware']);
    assert.deepEqual(source, before);
    const related = extractionContext(settings, source, '沈舟提到阿绫。', '沈舟');
    assert.ok(related.loaded.has('白衣客'));
    assert.equal(related.ledger.characters.白衣客.variables.港口声望, 82);
    assert.equal(related.ledger.characters.白衣客.viewTarget, '远港密信内容');
    assert.ok(related.ledger.todosAndPromises.some(todo => todo.id === 'remote'));
    const explicitTodo = extractionContext(settings, source, '核对远港私人约定的事项。', '沈舟');
    assert.ok(explicitTodo.ledger.todosAndPromises.some(todo => todo.id === 'remote'));
    const full = extractionContext({ ...settings, scopedLedger: false }, source, dialogue);
    assert.equal(full.ledger, source);
    assert.equal(full.loaded, null);
});

test('empty subjects and missing todo text never match every scene, while lexical facts and aliases remain recallable', () => {
    const source = ledger();
    source.todosAndPromises.push({ id: 'missing' }, { id: 'blank', text: '' });
    const context = extractionContext(settings, source, dialogue, '沈舟');
    assert.ok(!context.ledger.todosAndPromises.some(todo => ['missing', 'blank'].includes(todo.id)));
    const candidates = [fact('local', ['沈舟']), fact('remote', ['林绫']), fact('empty-array', []),
        fact('empty-string', ['']), fact('whitespace', ['   ']), fact('null-subject', [null]),
        fact('lexical', [], '沈舟在西厢清点账册')];
    const before = structuredClone(candidates);
    assert.deepEqual(extractionFacts(candidates, context).map(item => item.id), ['local', 'lexical']);
    assert.deepEqual(candidates, before);
    const related = extractionContext(settings, source, '阿绫在港口等候。', '沈舟');
    assert.deepEqual(extractionFacts([fact('canonical', ['林绫']), fact('alias', ['阿绫'])], related)
        .map(item => item.id), ['canonical', 'alias']);
    assert.equal(extractionFacts(candidates, { loaded: null }), candidates);
});

test('world simulation receives a bounded offstage projection without widening the scene ledger', async t => {
    const source = ledger();
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            version: 1, baseRound: 0, changes: {},
        }) } }] }));
    });
    await extractStateChanges({ ...settings, worldMode: 'review' }, source, {
        roundNumber: 2, startMessageId: 2, endMessageId: 3, userName: '沈舟',
        dialogueText: '三天过去了。',
    }, { baseRound: 0, allowWorldSimulation: true });
    const prompt = requests[0].messages.find(message => message.role === 'user').content;
    assert.match(prompt, /远方港口/);
    assert.match(prompt, /远港私人约定/);
    assert.match(prompt, /场外推演资料/);
    assert.match(prompt, /世界人物基准[\s\S]*出发前核实航线/);
    assert.doesNotMatch(prompt, /墨色斗篷|玉佩|旧匣|远港密信内容|左手伤痕|港口声望|准备独自离队|history|evidence/);
    assert.match(requests[0].messages[0].content, /worldNotes/);
    assert.match(requests[0].messages[0].content, /不要把其中的幕后进展当作正文事实/);
});

test('world projection is absent when the current request cannot simulate offstage life', async t => {
    const source = ledger();
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            version: 1, baseRound: 0, changes: {},
        }) } }] }));
    });
    await extractStateChanges({ ...settings, worldMode: 'review' }, source, {
        roundNumber: 2, startMessageId: 2, endMessageId: 3, userName: '沈舟',
        dialogueText: '继续。',
    }, { baseRound: 0, allowWorldSimulation: false });
    const prompt = requests[0].messages.find(message => message.role === 'user').content;
    assert.doesNotMatch(prompt, /场外推演资料|远港私人约定/);
});

test('scoped fact selection is capped and preserves original source order without trimming stored facts', () => {
    const context = extractionContext(settings, ledger(), dialogue, '沈舟');
    const candidates = Array.from({ length: 60 }, (_, i) => fact(`f${i}`, ['沈舟']));
    const result = extractionFacts(candidates, context);
    assert.deepEqual(result.map(item => item.id), candidates.slice(0, 48).map(item => item.id));
    assert.equal(candidates.length, 60);
});

test('standalone extractLongTermFacts scopes known facts at the historical ledger cutoff and preserves omitted facts', async t => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = ledger();
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, memory.stateLedger);
    const future = structuredClone(memory.stateLedger);
    future.characters.沈舟.present = false;
    future.characters.白衣客.present = true;
    recordStateLedger(memory, { roundNumber: 3, endMessageId: 5 }, future);
    const source = (round, signature) => ({ kind: 'summary', roundRange: String(round),
        startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, signature });
    const add = (text, subjects, visibility = 'public') => ({ op: 'add', text, subjects, visibility });
    applyFactChanges(memory, [add('沈舟惯用铜制算盘', ['沈舟']), add('远港仓库租约仍有效', ['林绫']),
        add('暗门口令为青雀', ['沈舟'], 'private')], source(1, 'old'));
    applyFactChanges(memory, [add('未来才公开的收藏目录', ['沈舟'])], source(4, 'future'));
    const beforeFacts = getActiveFacts(memory), beforeLedger = structuredClone(memory.stateLedger);
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            factChanges: [add('沈舟答应每月核对账目', ['沈舟'])],
        }) } }] }));
    });
    const result = await extractLongTermFacts({ ...settings, longTermMemory: true }, memory, {
        roundNumber: 2, startMessageId: 2, endMessageId: 3, userName: '',
        dialogueText: '雨停了，继续。<suwei_state>远港仓库租约仍有效</suwei_state>', shouldCommit: () => true,
    });
    assert.equal(requests.length, 1);
    const prompt = requests[0].messages.find(message => message.role === 'user').content;
    assert.match(prompt, /沈舟惯用铜制算盘/);
    assert.doesNotMatch(prompt, /远港仓库租约|暗门口令|未来才公开|suwei_state/);
    assert.equal(result.added, 1);
    const afterFacts = getActiveFacts(memory);
    for (const previous of beforeFacts) assert.ok(afterFacts.some(item => item.id === previous.id && item.text === previous.text));
    assert.deepEqual(memory.stateLedger, beforeLedger);
});

for (const mode of ['standalone', 'independent', 'with_summary']) {
    test(`${mode} sends a scoped ledger but applies model changes to the complete ledger`, async t => {
        const memory = createEmptyMemoryData();
        memory.stateLedger = ledger();
        const before = structuredClone(memory.stateLedger);
        const patch = { version: 1, baseRound: 0, changes: { characters: { 沈舟: { statusAndAction: '核对账册' } } } };
        const response = mode === 'standalone' ? patch : { l0_summary: dialogue, keywords: ['账册'],
            ...(mode === 'independent' ? { stateUpdate: patch } : { stateLedger: {
                time: '第1天', characters: { 沈舟: { statusAndAction: '核对账册' } }, todosAndPromises: [],
            } }) };
        const requests = [];
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            requests.push(JSON.parse(options.body));
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
        });
        const turn = { roundNumber: 2, startMessageId: 2, endMessageId: 3, userName: '沈舟',
            dialogueText: dialogue, shouldCommit: () => true };
        let output;
        if (mode === 'standalone') {
            output = await extractStateChanges(settings, memory.stateLedger, turn, { baseRound: 0 });
            assert.deepEqual(memory.stateLedger, before);
        } else {
            await summarizeSingleTurn({ ...settings, stateUpdateMode: mode }, memory, turn);
            output = memory.stateLedger;
        }
        assert.equal(requests.length, 1);
        const prompt = requests[0].messages.find(message => message.role === 'user').content;
        assert.match(requests[0].messages[0].content, /按需账本/);
        assert.match(prompt, /远方港口/);
        assert.match(prompt, /林绫/);
        assert.match(prompt, /核实账册/);
        assert.doesNotMatch(prompt, /墨色斗篷|玉佩|旧匣|远港密信内容|左手伤痕|出发前核实航线|远港私人约定/);
        assert.equal(output.characters.沈舟.statusAndAction, '核对账册');
        assert.deepEqual(output.characters.白衣客, before.characters.白衣客);
        assert.deepEqual(output.todosAndPromises, before.todosAndPromises);
    });
}
