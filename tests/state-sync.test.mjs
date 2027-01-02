import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, normalizeMemoryData, applyStateChanges, ensureLiveStateStorage,
    recordStateLedger, getStateLedgerCursor, getStateLedgerAtMessage, rollbackMemoryFromMessageIndex,
    reconcileMemoryAfterMessageDeletion, buildChatMessageFingerprint, captureLatestL0StateStorage,
    stampLatestL0StateSnapshot, restoreLatestL0StateStorage, summarizeSingleTurn, DEFAULT_SETTINGS,
    resolveStateUpdateMode, resolveStateLedgerAfterEntry, extractStateChanges, mergeStateLedger, buildInjectedMemoryPrompt } from '../memory-engine.js';
import { readMainResponseState, stripStateUpdateBlocks, parseStateUpdateJson, buildStateUpdateInstruction, stripStateUpdateMessage } from '../state-protocol.js';
import { preparePromptHistory } from '../host-prompt.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { getArchiveReadView, buildLiveArchiveSource, planArchiveExtraction, invalidateNarrativeArchiveRange } from '../live-archive.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
const SETTINGS = { ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test', enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0 };
const patch = (changes = {}, baseRound = 0) => ({ version: 1, baseRound, changes });
const block = value => '<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>' + JSON.stringify(value) + '</suwei_state></details>';
function fixture() {
    const memory = createEmptyMemoryData();
    memory.stateLedger = { time: '清晨', characters: { 甲: { location: '营地', wear: '黑外套', inventory: ['铜钥匙'], removedItemsLock: ['银戒指（已摘下）'] } }, todosAndPromises: [] };
    return memory;
}
function advance(memory, round, changes = {}) {
    const next = applyStateChanges(memory.stateLedger, patch(changes, getStateLedgerCursor(memory).round), round);
    recordStateLedger(memory, { endMessageId: round * 2 - 1, roundNumber: round }, next);
}

test('existing settings default to legacy and malformed mode values never enable paid work', () => {
    for (const value of [undefined, '', 'bad', {}, true]) assert.equal(resolveStateUpdateMode({ stateUpdateMode: value }), 'with_summary');
    assert.equal(resolveStateUpdateMode({ stateUpdateMode: 'independent' }), 'independent');
    assert.equal(resolveStateUpdateMode({ stateUpdateMode: 'main_response' }), 'main_response');
});

test('state protocol parses data without changing source and rejects incomplete or invalid data', () => {
    const value = patch({ time: '午后' }, 5), source = '甲抵达码头。' + block(value);
    assert.deepEqual(readMainResponseState(source), value);
    assert.equal(stripStateUpdateBlocks(source), '甲抵达码头。');
    assert.equal(stripStateUpdateBlocks('甲抵达。<suwei_state>{"bad":'), '甲抵达。');
    assert.throws(() => readMainResponseState('只有正文'), /未返回完整状态/);
    assert.throws(() => readMainResponseState(source + '<suwei_state>{'), /末尾状态区块不完整/);
    for (const invalid of ['null', '[]', '{}', '{"version":1,"baseRound":-1,"changes":{}}', '{"version":1,"baseRound":0,"changes":[]}']) assert.throws(() => parseStateUpdateJson(invalid));
    assert.deepEqual(readMainResponseState(block(patch({ time: '早上' })) + '继续剧情' + block(value)), value);
});

test('protocol instructions are explicit about deltas, physical identity and continuation', () => {
    const prompt = buildStateUpdateInstruction(5, true);
    for (const text of ['baseRound', '只返回变化字段', '物品不限条数', '衣物追踪', 'placedItems', 'inventoryAdd、inventoryRemove、placedItemsAdd、placedItemsRemove', '续写', 'data-suwei-state', '未被接受的邀请', '未明示留空', '过期不能推断失约或取消']) assert.ok(prompt.includes(text), text);
    assert.ok(prompt.includes('"baseRound":5'));
    assert.match(prompt, /<details hidden data-suwei-state="1">/);
});

test('generic state variables merge nested changes without replacing sibling fields', () => {
    const memory = fixture();
    memory.stateLedger.characters.甲.variables = {
        affection: 42,
        relationship: { 乙: { trust: 3, label: '谨慎' } },
        flags: ['old'],
    };
    const next = applyStateChanges(memory.stateLedger, patch({ characters: {
        甲: { variables: { relationship: { 乙: { trust: 4, score: 12 } }, energy: 99 }, variablesRemove: ['flags'] },
    } }), 2);
    assert.deepEqual(next.characters.甲.variables, {
        affection: 42,
        relationship: { 乙: { trust: 4, label: '谨慎', score: 12 } },
        energy: 99,
    });
    recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, next);
    const restored = getStateLedgerAtMessage(memory, 3).ledger;
    assert.deepEqual(restored.characters.甲.variables, next.characters.甲.variables);
    assert.match(buildStateUpdateInstruction(0), /variablesRemove/);
});

test('relationship variable targets resolve canonical names and aliases to one ledger key', () => {
    const previous = {
        time: '第1天',
        characters: {
            阿青: { present: true, variables: { relationships: { 白衣客: { 信任: 70 } } } },
            白衣客: { present: false, canonicalName: '沈舟', aliases: ['阿舟'] },
        },
        todosAndPromises: [],
    };
    const updated = applyStateChanges(previous, patch({ characters: {
        阿青: { variables: { relationships: { 沈舟: { 信任: 15 } } } },
    } }), 2);
    assert.deepEqual(updated.characters.阿青.variables.relationships, { 白衣客: { 信任: 15 } });
    const removed = applyStateChanges(updated, patch({ characters: {
        阿青: { variablesRemove: ['relationships.阿舟.信任'] },
    } }), 3);
    assert.equal(removed.characters.阿青.variables, undefined, '删除最后一个变量后应清理空的父对象');
    assert.equal(updated.characters.阿青.variables.relationships.白衣客.信任, 15);
});

test('关系数值只归并唯一目标，保留字面路径和嵌套值，回滚恢复旧称', () => {
    const memory = createEmptyMemoryData();
    const variables = { relationships: { 阿舟: { 记录: { 信任: 70, 敌对: false } } }, '普通.阿舟': null };
    memory.stateLedger.characters = { 阿青: { variables }, '白.衣客': { canonicalName: '沈舟', aliases: ['阿舟', '老友'] },
        另一人: { aliases: ['老友'] } };
    const changes = { characters: { 阿青: { variables: { relationships: { 沈舟: { 记录: { 信任: 0 } }, 老友: 3 } } } } };
    const expected = { relationships: { '白.衣客': { 记录: { 信任: 0, 敌对: false } }, 老友: 3 }, '普通.阿舟': null };
    assert.deepEqual(mergeStateLedger(memory.stateLedger, changes, 1).characters.阿青.variables, expected);
    advance(memory, 1, changes);
    assert.deepEqual(memory.stateLedger.characters.阿青.variables, expected);
    advance(memory, 2, { characters: { 阿青: { variablesRemove: ['relationships.阿舟.记录.信任', ['普通.阿舟']] } } });
    assert.deepEqual(memory.stateLedger.characters.阿青.variables, { relationships: { '白.衣客': { 记录: { 敌对: false } }, 老友: 3 } });
    assert.deepEqual(getStateLedgerAtMessage(memory, 1).ledger.characters.阿青.variables, expected);
    assert.deepEqual(getStateLedgerAtMessage(memory, -1).ledger.characters.阿青.variables, variables);
    assert.throws(() => mergeStateLedger(memory.stateLedger, { characters: {
        阿青: { variables: JSON.parse('{"relationships":{"__proto__":{}}}') },
    } }), /字段名无效/);
});

test('离场四十轮后按唯一别名更新状态，备份、增量回放及回滚保留旧值和类型', () => {
    const memory = fixture();
    ensureLiveStateStorage(memory);
    const original = { relationships: { 乙: { 信任: 70, 结盟: false } }, 能量: 0, 备注: null, '难度.上限': 6,
        标签: Array.from({ length: 140 }, (_, index) => index), 计数: Object.fromEntries(Array.from({ length: 212 }, (_, n) => ['第' + n, n])) };
    advance(memory, 1, { characters: { 甲: { variables: original, aliases: ['雪岚'] } } });
    advance(memory, 2, { characters: { 甲: { present: false } } });
    for (let n = 3; n <= 42; n++) advance(memory, n, { time: '第' + n + '天' });
    assert.deepEqual(memory.stateLedger.characters.甲.variables, original);
    assert.doesNotMatch(buildInjectedMemoryPrompt(memory, [], '', { loadedCharacters: [] }), /难度\.上限/);
    assert.doesNotMatch(buildInjectedMemoryPrompt(memory, [], '', { loadedCharacters: ['甲'] }), /"信任":70/);
    assert.match(buildInjectedMemoryPrompt(memory, [], '', { roleplayNames: ['雪岚'], loadedCharacters: [] }), /"信任":70/);
    const changes = { relationships: { 乙: { 信任: 0 } }, 标签: [false], 备注: '<status>重逢</status>' };
    advance(memory, 43, { characters: { 雪岚: { present: true, variables: changes, variablesRemove: [['难度.上限']] } } });
    const loaded = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'branch')), 'branch').memory;
    const variables = loaded.stateLedger.characters.甲.variables;
    assert.equal(loaded.stateLedger.characters.雪岚, undefined);
    assert.deepEqual(variables.relationships.乙, { 信任: 0, 结盟: false });
    assert.deepEqual(variables.标签, [false]);
    assert.equal(Object.hasOwn(variables, '难度.上限'), false);
    assert.doesNotMatch(buildInjectedMemoryPrompt(loaded, [], '甲'), /<status>/);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 1).ledger.characters.甲.variables, original);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 83).ledger.characters.甲.variables, original);
    assert.equal(rollbackMemoryFromMessageIndex(loaded, 84), true);
    assert.deepEqual(loaded.stateLedger.characters.甲.variables, original);
    assert.equal(loaded.stateLedger.characters.甲.present, false);
});

test('变量删除只执行有效的显式路径，两种合并入口均拒绝畸形路径且不改原账本', () => {
    const previous = fixture().stateLedger;
    previous.characters.甲.variables = { a: { b: 3 }, 'a.b': false, toString: 7 };
    const before = structuredClone(previous);
    for (const update of [characters => applyStateChanges(previous, patch({ characters }), 2),
        characters => mergeStateLedger(previous, { characters }, 2)]) {
        for (const variablesRemove of ['a.b', null, ['a..b'], ['a.__proto__.b'], ['constructor.x'], [['a', 3]], [[]]]) {
            assert.throws(() => update({ 甲: { variablesRemove } }), /变量|variablesRemove/);
        }
        const invalid = JSON.parse('{"__proto__":{"test":1}}');
        for (const variables of [invalid, { x: Number.NaN }, { a: new Array(257) }, { a: 'x'.repeat(4001) }, [], { x: new Date() }]) {
            assert.throws(() => update({ 甲: { variables } }), /变量/);
        }
        const next = update({ 甲: { variablesRemove: ['a.b', 'toString'] } });
        assert.deepEqual(next.characters.甲.variables, { 'a.b': false });
        assert.deepEqual(previous, before);
    }
});

test('同轮替换整批变量时删除与新增分别计数，备份回放不截断后半段', () => {
    const memory = fixture();
    const batch = prefix => Object.fromEntries(Array.from({ length: 256 }, (_, i) => [prefix + i, i]));
    const old = batch('旧'), current = batch('新');
    advance(memory, 1, { characters: { 甲: { variables: old } } });
    advance(memory, 2, { characters: { 甲: { variables: current, variablesRemove: Object.keys(old) } } });
    advance(memory, 3);
    const loaded = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'branch')), 'branch').memory;
    assert.deepEqual(getStateLedgerAtMessage(loaded, 3).ledger.characters.甲.variables, current);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 1).ledger.characters.甲.variables, old);
});

test('备份中的变量增量按变量约束校验，禁止超长列表和伪造的根值', () => {
    const memory = fixture();
    advance(memory, 1, { characters: { 甲: { variables: { 能量: 4 } } } });
    const delta = memory.stateSync.entries[0].postStateDelta.v.characters.v.甲.v;
    for (const bad of [{ t: 'v', v: 123 }, { t: 'o', v: { 标签: { t: 'v', v: new Array(257).fill(1) } } }]) {
        delta.variables = bad;
        assert.throws(() => parseMemoryBackup(JSON.stringify(memory), ''), /变量/);
    }
});

test('默认随 L0 更新与两种逐轮协议共用变量规则，整组省略旧键仍保留', async t => {
    const memory = fixture();
    memory.stateLedger.characters.甲.variables = { 体力: 0, 状态: { 寒冷: true }, 过期: 5 };
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls.push(JSON.parse(options.body).messages);
        const content = JSON.stringify({ l0_summary: '甲的寒冷状态已解除。', keywords: [], stateLedger: { characters: {
            甲: { variables: { 状态: { 寒冷: false } }, variablesRemove: ['过期'] },
        } } });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    await summarizeSingleTurn(SETTINGS, memory, { startMessageId: 0, endMessageId: 1, roundNumber: 1, shouldCommit: () => true,
        dialogueText: '甲的寒冷状态已解除。' });
    assert.equal(calls.length, 1);
    for (const prompt of [calls[0][0].content, buildStateUpdateInstruction(1, false, SETTINGS), buildStateUpdateInstruction(1, true, SETTINGS)]) {
        assert.match(prompt, /人物关系已关闭/);
        assert.match(prompt, /状态栏定向分数由插件独立读取/);
        assert.match(prompt, /variablesRemove/);
    }
    for (const prompt of [buildStateUpdateInstruction(1, false), buildStateUpdateInstruction(1, true)]) {
        assert.match(prompt, /variables\.relationships/);
        assert.match(prompt, /variablesRemove/);
        assert.match(prompt, /不因人物离场而清零/);
    }
    assert.deepEqual(memory.stateLedger.characters.甲.variables, { 体力: 0, 状态: { 寒冷: false } });
});

test('state instructions require exact snapshot identities within the existing protocol schema', () => {
    for (const mainResponse of [false, true]) {
        const prompt = buildStateUpdateInstruction(5, mainResponse);
        for (const text of ['账本人物键（更新时沿用）', 'characters 使用该 JSON 人物键', 'growth/growthRemove 精确沿用标识的 key、dimension、target', '不用显示名或展示标签替代']) {
            assert.ok(prompt.includes(text), text);
        }
        const schema = JSON.parse(prompt.split('示例结构中的说明文字不是剧情事实，不得照抄：')[1].split('\n')[0]);
        assert.deepEqual(Object.keys(schema), ['version', 'baseRound', 'changes']);
        assert.equal(schema.version, 1);
        assert.equal(schema.baseRound, 5);
        assert.deepEqual(Object.keys(Object.values(schema.changes.characters)[0].growthRemove[0]), ['key', 'dimension', 'target']);
    }
});

test('a growth selector read from the injected snapshot removes only its exact stored identity', () => {
    const memory = fixture(), characterKey = '人物-7', target = '导师-1', otherTarget = '姐姐-1';
    const growth = [
        { key: '信任', dimension: 'relationship', target },
        { key: '信任', dimension: 'relationship', target: otherTarget },
        { key: '服从', dimension: 'relationship', target },
        { key: '信任', dimension: 'cognition', target: '' },
        { key: '信任', dimension: 'values', target: '' },
    ].map(entry => ({ ...entry, state: '遇事先核实再行动', evidence: '明确表示今后先核查。' }));
    advance(memory, 1, { characters: {
        [characterKey]: { present: true, canonicalName: '林遥', growth },
        [target]: { present: true, canonicalName: '沈砚', importance: 'supporting', importanceReason: '持续指导林遥学习' },
        [otherTarget]: { present: true, canonicalName: '苏晴', importance: 'supporting', importanceReason: '长期与林遥共同调查' },
    } });
    const chat = [{ is_user: true, mes: '问起往后的打算' }, { is_user: false, mes: '她决定先核查。' }, { is_user: true, mes: '继续交谈' }];
    const before = JSON.stringify(memory);
    const plan = buildChatHistoryReplacement(memory, chat, chat, { ...SETTINGS, relationshipMemory: true,
        stateUpdateMode: 'main_response' }, [], characterKey, { generationType: 'normal' });
    const snapshot = plan.messages.find(message => message.extra?.suwei_kind === 'ledger');
    const identity = snapshot.mes.match(/账本人物键（更新时沿用）: ([^\n]+)/);
    assert.ok(identity, '账本快照应提供更新用的 JSON 人物键');
    const storedKey = JSON.parse(identity[1]);
    const selectors = [...snapshot.mes.matchAll(/；更新标识: (\{[^\n]*\})/g)].map(match => JSON.parse(match[1]));
    assert.equal(storedKey, characterKey);
    assert.deepEqual(selectors, growth.map(({ key, dimension, target }) => ({ key, dimension, target })));
    assert.match(snapshot.mes, /\*\*【林遥】\*\*/);
    assert.match(snapshot.mes, /长期成长·关系与信任 · 沈砚/);
    const response = readMainResponseState('她纠正了对导师的旧判断。' + block(patch({ characters: {
        [storedKey]: { growthRemove: [selectors[0]] },
    } }, snapshot.extra.suwei_source_round)));
    const next = applyStateChanges(memory.stateLedger, response, 2);
    assert.deepEqual(next.characters[characterKey].growth, memory.stateLedger.characters[characterKey].growth.slice(1));
    assert.deepEqual(Object.keys(next.characters), Object.keys(memory.stateLedger.characters));
    for (const key of ['甲', target, otherTarget]) assert.deepEqual(next.characters[key], memory.stateLedger.characters[key]);
    assert.equal(Object.hasOwn(next.characters[characterKey], 'growthRemove'), false);
    assert.equal(JSON.stringify(memory), before);
});

test('incremental changes retain 250 items and mutate only explicitly changed physical objects', () => {
    const memory = fixture(), inventory = Array.from({ length: 250 }, (_, i) => '钥匙编号' + i);
    memory.stateLedger.characters.甲.inventory = inventory;
    const next = applyStateChanges(memory.stateLedger, patch({ characters: { 甲: {
        location: '码头', inventoryAdd: ['钥匙编号249（放于口袋）', '信件'], inventoryRemove: ['钥匙编号0'],
        removedItemsLockRemove: ['银戒指'], wear: '黑外套、银戒指',
    } } }), 1);
    assert.equal(next.characters.甲.inventory.length, 250);
    assert.ok(!next.characters.甲.inventory.includes('钥匙编号0'));
    assert.ok(next.characters.甲.inventory.includes('钥匙编号1'));
    assert.ok(next.characters.甲.inventory.includes('钥匙编号249（放于口袋）'));
    assert.deepEqual(next.characters.甲.removedItemsLock, []);
    assert.equal(next.characters.甲.location, '码头');
    assert.equal(memory.stateLedger.characters.甲.location, '营地');
});

test('an item transfer updates both holders and an unrelated character remains intact', () => {
    const memory = fixture();
    memory.stateLedger.characters.乙 = { location: '城门', inventory: ['信件'], removedItemsLock: [] };
    const next = applyStateChanges(memory.stateLedger, patch({ characters: {
        甲: { inventoryRemove: ['铜钥匙'] }, 乙: { inventoryAdd: ['铜钥匙'] },
    } }), 1);
    assert.deepEqual(next.characters.甲.inventory, []);
    assert.deepEqual(next.characters.乙.inventory, ['信件', '铜钥匙']);
    assert.equal(next.characters.乙.location, '城门');
});

test('default summaries keep the previous owner on an add-only transfer and save unrelated changes', async t => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = {
        time: '第1天',
        characters: {
            阿青: { present: true, inventory: ['铜印：随身'] },
            白衣客: { present: true, inventory: [] },
        },
        todosAndPromises: [],
    };
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        l0_summary: '阿青将铜印交给白衣客。', keywords: ['铜印'], stateLedger: {
            characters: { 白衣客: { inventory: ['铜印：随身', '书信'], variables: { 体力: 20 } } },
        },
    }) } }] })));
    const result = await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: 'with_summary' }, memory, {
        roundNumber: 1, startRound: 1, endRound: 1, startMessageId: 0, endMessageId: 1,
        userName: '阿青', dialogueText: '阿青将铜印交给白衣客。', shouldCommit: () => true,
    });
    assert.deepEqual(result.itemConflicts, ['铜印']);
    assert.equal(memory.archivePool.length, 1);
    assert.equal(memory.archivePool[0].postStateSnapshot.characters.白衣客.variables.体力, 20);
    assert.deepEqual(memory.stateLedger.characters.阿青.inventory, ['铜印：随身']);
    assert.deepEqual(memory.stateLedger.characters.白衣客.inventory, ['书信']);
});

test('default summaries accept a paired transfer and keep one physical owner', () => {
    const previous = {
        time: '第1天',
        characters: {
            阿青: { present: true, inventory: ['铜印：随身'] },
            白衣客: { present: true, inventory: [] },
        },
        todosAndPromises: [],
    };
    const next = mergeStateLedger(previous, { characters: {
        阿青: { inventory: [] }, 白衣客: { inventory: ['铜印：随身'] },
    } }, 1);
    assert.deepEqual(next.characters.阿青.inventory, []);
    assert.deepEqual(next.characters.白衣客.inventory, ['铜印：随身']);
    previous.characters.阿青.inventory.push('原有书信');
    const incomplete = mergeStateLedger(previous, { characters: {
        白衣客: { inventory: ['铜印：随身'] },
    } }, 1);
    assert.deepEqual(incomplete.characters.阿青.inventory, ['铜印：随身', '原有书信']);
    assert.deepEqual(incomplete.characters.白衣客.inventory, []);
});

test('cross-character item ownership rejects add-only duplicates and incomplete transfers atomically', () => {
    for (const changes of [
        { 乙: { inventoryAdd: ['铜钥匙'] } },
        { 甲: {}, 乙: { inventoryAdd: ['铜钥匙'] } },
    ]) {
        const memory = fixture();
        memory.stateLedger.characters.乙 = { location: '城门', inventory: ['信件'], removedItemsLock: [] };
        const before = JSON.stringify(memory.stateLedger);
        assert.throws(() => applyStateChanges(memory.stateLedger, patch({ characters: changes }), 1), /转交|归属/);
        assert.equal(JSON.stringify(memory.stateLedger), before);
    }
});

test('ambiguous legacy owners cannot be transferred, while unrelated edits preserve legacy duplicates', () => {
    const memory = fixture();
    memory.stateLedger.characters.乙 = { location: '城门', inventory: ['信件'], removedItemsLock: [] };
    memory.stateLedger.characters.丙 = { location: '北城', inventory: ['铜钥匙'], removedItemsLock: [] };
    const before = JSON.stringify(memory.stateLedger);
    const unrelated = applyStateChanges(memory.stateLedger, patch({ characters: { 乙: { location: '南门' } } }), 1);
    assert.equal(unrelated.characters.乙.location, '南门');
    assert.equal(JSON.stringify(memory.stateLedger), before);
    assert.throws(() => applyStateChanges(memory.stateLedger, patch({ characters: {
        甲: { inventoryRemove: ['铜钥匙'] }, 丙: { inventoryRemove: ['铜钥匙'] }, 乙: { inventoryAdd: ['铜钥匙'] },
    } }), 1), /持有人不唯一/);
    assert.equal(JSON.stringify(memory.stateLedger), before);
});


test('placed items move atomically with carried items and survive state snapshots', () => {
    const memory = fixture();
    ensureLiveStateStorage(memory);
    advance(memory, 1, { characters: { 甲: { placedItemsAdd: ['铜钥匙：桌面'] } } });
    assert.deepEqual(memory.stateLedger.characters.甲.inventory, []);
    assert.deepEqual(memory.stateLedger.characters.甲.placedItems, ['铜钥匙：桌面']);
    advance(memory, 2, { characters: { 甲: { placedItemsAdd: ['铜钥匙：抽屉内'] } } });
    assert.deepEqual(memory.stateLedger.characters.甲.placedItems, ['铜钥匙：抽屉内']);
    advance(memory, 3, { characters: { 甲: { inventoryAdd: ['铜钥匙：手中'] } } });
    assert.deepEqual(memory.stateLedger.characters.甲.placedItems, []);
    assert.deepEqual(memory.stateLedger.characters.甲.inventory, ['铜钥匙：手中']);

    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.deepEqual(loaded.stateLedger.characters.甲.inventory, ['铜钥匙：手中']);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 1).ledger.characters.甲.placedItems, ['铜钥匙：桌面']);
    assert.deepEqual(getStateLedgerAtMessage(loaded, 5).ledger.characters.甲.placedItems, []);
    assert.equal(rollbackMemoryFromMessageIndex(loaded, 4), true);
    assert.deepEqual(loaded.stateLedger.characters.甲.placedItems, ['铜钥匙：抽屉内']);
    assert.deepEqual(loaded.stateLedger.characters.甲.inventory, []);
});

test('placed items survive keyframe snapshots and rollback', () => {
    const memory = fixture();
    ensureLiveStateStorage(memory);
    for (let round = 1; round <= 20; round++) {
        advance(memory, round, round === 20
            ? { characters: { 甲: { placedItemsAdd: ['铜钥匙：储物柜内'] } } }
            : {});
    }
    assert.deepEqual(memory.stateSync.entries[19].postStateSnapshot.characters.甲.placedItems, ['铜钥匙：储物柜内']);
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.deepEqual(getStateLedgerAtMessage(loaded, 39).ledger.characters.甲.placedItems, ['铜钥匙：储物柜内']);
    assert.equal(rollbackMemoryFromMessageIndex(loaded, 38), true);
    assert.deepEqual(loaded.stateLedger.characters.甲.placedItems, []);
    assert.deepEqual(loaded.stateLedger.characters.甲.inventory, ['铜钥匙']);
});
test('completed incremental todos retain history when new promises arrive', () => {
    const memory = fixture();
    const promises = Array.from({ length: 8 }, (_, index) => '约定' + (index + 1));
    advance(memory, 1, { todosAdd: promises });
    const firstId = memory.stateLedger.todosAndPromises[0].id;
    advance(memory, 2, { todosComplete: [firstId, promises[1]] });
    assert.deepEqual(memory.stateLedger.todosAndPromises.slice(0, 2).map(todo => todo.completedRound), [2, 2]);
    const reloaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    advance(reloaded, 3, { todosComplete: [firstId], todosAdd: ['新约定', ' 新约定 ', '另一项约定'] });
    assert.deepEqual(reloaded.stateLedger.todosAndPromises.map(todo => todo.text), [...promises, '新约定', '另一项约定']);
    assert.deepEqual(reloaded.stateLedger.todosAndPromises.filter(todo => todo.completed).map(todo => todo.completedRound), [2, 2]);
    assert.equal(getStateLedgerAtMessage(reloaded, 3).ledger.todosAndPromises[0].completedRound, 2);
});

test('state time changes keep obligations open and flag only comparable past deadlines for verification', () => {
    const memory = fixture();
    const ledger = applyStateChanges(memory.stateLedger, patch({ time: '第5天', todosAdd: [
        { id: 'past', text: '送信', ownerId: '甲', due: '第4天' },
        { id: 'unknown', text: '回信', ownerId: '甲', due: '尽快' },
    ] }), 5);
    assert.ok(ledger.todosAndPromises.every(todo => !todo.completed && !todo.status));
    const prompt = buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '甲', { roleplayNames: ['甲'], ledgerOnly: true });
    assert.match(prompt, /送信.*仅核实结果/);
    assert.match(prompt, /回信.*尽快/);
    assert.doesNotMatch(prompt, /回信.*仅核实结果/);
});

test('a player-completed todo is not refreshed by an empty incremental update', () => {
    const memory = fixture();
    memory.stateLedger.todosAndPromises = [{ id: 'manual', text: '旧约定', completed: true, completedRound: 4, completedBy: 'player' }];
    const sameRound = applyStateChanges(memory.stateLedger, patch({ todosComplete: ['manual'] }), 4);
    assert.equal(sameRound.todosAndPromises[0].completedBy, 'player');
    const nextRound = applyStateChanges(sameRound, patch(), 5);
    assert.deepEqual(nextRound.todosAndPromises, sameRound.todosAndPromises);
    assert.equal(nextRound.todosAndPromises[0].completedRound, 4);
});

test('visibility-only state changes hide and reveal existing private observations without redating them', () => {
    const memory = fixture();
    advance(memory, 1, { characters: { 甲: { viewTarget: '密信内容', viewTargetVisible: true } } });
    advance(memory, 2, { characters: { 甲: { viewTargetVisible: false } } });
    const reloaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.equal(reloaded.stateLedger.characters.甲.viewTarget, '密信内容');
    assert.equal(reloaded.stateLedger.characters.甲.viewTargetVisible, false);
    assert.equal(reloaded.stateLedger.characters.甲.viewSeenRound, 1);
    const chat = [1, 2].flatMap(round => [{ is_user: true, mes: '问题' + round }, { is_user: false, mes: '回复' + round }]);
    const prompt = buildChatHistoryReplacement(reloaded, chat, chat, SETTINGS);
    assert.doesNotMatch(prompt.text, /密信内容/);
    advance(reloaded, 3, { characters: { 甲: { viewTargetVisible: true } } });
    assert.equal(reloaded.stateLedger.characters.甲.viewTargetVisible, true);
    assert.equal(reloaded.stateLedger.characters.甲.viewSeenRound, 1);
});

test('invalid model changes and unsafe keys fail closed without partial updates', () => {
    const memory = fixture(), before = JSON.stringify(memory);
    const changes = [
        { characters: [] }, { characters: { 甲: { present: 'true' } } },
        { characters: { 甲: { inventory: [] } } }, { characters: { 甲: { inventoryAdd: [{}] } } },
        { characters: { 甲: { placedItemsAdd: [{}] } } },
        JSON.parse('{"characters":{"__proto__":{"location":"bad"}}}'), { arbitraryPath: 'bad' },
    ];
    for (const change of changes) assert.throws(() => applyStateChanges(memory.stateLedger, patch(change), 1));
    assert.equal(JSON.stringify(memory), before);
    assert.equal({}.location, undefined);
});

test('state snapshots and deltas survive reloads independently of the L0 archive cursor', () => {
    const memory = fixture();
    memory.stateLedger.characters.甲.inventory = Array.from({ length: 250 }, (_, i) => '物品' + i);
    ensureLiveStateStorage(memory);
    for (let round = 1; round <= 25; round++) advance(memory, round, { characters: { 甲: { location: '地点' + round } } });
    assert.equal(memory.lastProcessedRound, 0);
    const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.deepEqual(getStateLedgerCursor(loaded), { endMessageId: 49, round: 25 });
    assert.equal(getStateLedgerAtMessage(loaded, 15).ledger.characters.甲.location, '地点8');
    assert.equal(getStateLedgerAtMessage(loaded, 41).ledger.characters.甲.location, '地点21');
    assert.equal(loaded.stateLedger.characters.甲.inventory.length, 250);
    assert.equal(loaded.stateSync.entries[19].postStateSnapshot.characters.甲.inventory.length, 250);
    assert.equal(loaded.stateSync.entries[20].postStateSnapshot, undefined);
});

test('both live protocols put all enabled arrays under archive, including empty results', () => {
    const settings = { placeMemory: true, relationshipMemory: true, narrativeMemory: true, worldMode: 'review' };
    for (const main of [false, true]) {
        const prompt = buildStateUpdateInstruction(14, main, settings);
        assert.match(prompt, /"archive":\{"placeNotes":\[\],"relationNotes":\[\],"narrativeNotes":\[\],"worldNotes":\[\]\}/);
        assert.match(prompt, /与 changes 同级的 archive/);
        assert.doesNotMatch(prompt, /根 JSON|无则省略/);
        assert.match(prompt, /不照搬未提及的上级/);
    }
    assert.doesNotMatch(buildStateUpdateInstruction(14, true, {}), /"archive"|placeNotes/);
});

test('local optional archive errors never repeat a paid catch-up or discard valid state', async t => {
    const settings = { ...SETTINGS, stateUpdateMode: 'independent', placeMemory: true, summaryRetryCount: 2 };
    const content = JSON.stringify({ ...patch({ time: '午后' }), archive: { placeNotes: [] } });
    const requests = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content } }] })));
    const turn = { startRound: 1, endRound: 12, roundNumber: 12, startMessageId: 0, endMessageId: 23,
        sourceFingerprint: '模拟对话'.repeat(500), dialogueText: '旅人午后出城。' };
    const run = input => extractStateChanges(settings, fixture().stateLedger, input, { includeArchive: true });
    const valid = await run(turn);
    assert.equal(valid.ledger.time, '午后');
    assert.equal(valid.archiveSource.roundRange, '1-12');
    assert.ok(valid.archiveSource.signature.length < 20);
    const bad = await run({ ...turn, startMessageId: -1 });
    assert.equal(bad.ledger.time, '午后');
    assert.equal(bad.archiveSource, null);
    assert.equal(requests.mock.callCount(), 2);
    for (const call of requests.mock.calls) assert.equal(call.arguments[0], '/api/backends/chat-completions/generate');
});

test('combined L0 uses only the missing round as archive evidence even when the whole summary is sent', async t => {
    const memory = fixture();
    const old = { name: '白鹭渡', kind: 'event', evidence: '白鹭渡停航。', visibility: 'public' };
    const fresh = { ...old, name: '东港', evidence: '东港复航。' };
    recordStateLedger(memory, { endMessageId: 1, roundNumber: 1, archiveSource: { version: 1, startMessageId: 0,
        endMessageId: 1, roundRange: '1', signature: 'one', processed: ['placeNotes'], placeNotes: [old] } }, memory.stateLedger);
    let messages;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        messages = JSON.parse(options.body).messages;
        const content = JSON.stringify({ l0_summary: '白鹭渡停航，东港复航。', keywords: [], stateUpdate: patch({}, 1),
            placeNotes: [{ ...old, evidence: '白鹭渡停航' }, fresh] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const entry = await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: 'independent', placeMemory: true }, memory, {
        startMessageId: 0, endMessageId: 3, startRound: 1, endRound: 2, roundNumber: 2, shouldCommit: () => true,
        dialogueText: old.evidence + fresh.evidence, archiveRounds: [{ round: 1, sources: [old.evidence] }, { round: 2, sources: [fresh.evidence] }],
    });
    assert.match(messages[0].content, /与 l0_summary 同级/);
    assert.doesNotMatch(messages[0].content, /与 changes 同级的 archive/);
    assert.match(messages[0].content, /placeNotes 仅提取第 2 轮/);
    assert.match(messages[1].content, /白鹭渡停航。东港复航。/);
    assert.deepEqual(entry.placeNotes.map(note => note.name), ['东港']);
    assert.deepEqual(entry.archiveIssues, ['placeNotes']);
    assert.deepEqual(getArchiveReadView(memory).flatMap(item => item.placeNotes || []).map(note => note.name), ['白鹭渡', '东港']);
});

test('partially invalid live records retain valid notes without advancing successful coverage', () => {
    const memory = fixture();
    const note = { name: '东港', kind: 'event', evidence: '东港复航。', visibility: 'public' };
    const archiveSource = { version: 1, startMessageId: 0, endMessageId: 1, roundRange: '1', signature: 'one',
        processed: [], archiveIssues: ['placeNotes'], placeNotes: [note] };
    recordStateLedger(memory, { endMessageId: 1, roundNumber: 1, archiveSource }, memory.stateLedger);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    const [entry] = getArchiveReadView(restored);
    assert.equal(entry.placeNotes[0].name, '东港');
    assert.deepEqual(entry.archiveProcessed, []);
    assert.deepEqual(restored.stateSync.archives[0].archiveIssues, ['placeNotes']);
});

test('state-linked archive sources survive reload, merge with L0, and roll back independently', () => {
    const memory = fixture();
    const source = {
        version: 1, startMessageId: 0, endMessageId: 1, roundRange: '1', signature: 'reply-1',
        processed: ['placeNotes'], placeNotes: [{ name: '白鹭渡', region: '', aliases: [], people: ['甲'], kind: 'seen',
            thread: '', state: '', stateKey: '', evidence: '甲在白鹭渡。', visibility: 'public' }],
    };
    const ledger = applyStateChanges(memory.stateLedger, patch({ characters: { 甲: { location: '白鹭渡', locationEvidence: '甲在白鹭渡。' } } }), 1);
    recordStateLedger(memory, { endMessageId: 1, roundNumber: 1, archiveSource: source }, ledger);
    const l0 = { id: 'l0-2', level: 0, text: '第二轮摘要', roundRange: '2', startMessageId: 2, endMessageId: 3,
        placeNotes: source.placeNotes };
    memory.archivePool = [l0]; memory.levels[0] = [l0];
    const view = getArchiveReadView(memory);
    assert.equal(view.filter(item => item.placeNotes?.length).length, 2, 'same-category duplicate uses source identity and remains one per source');
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    assert.equal(getArchiveReadView(restored)[0].placeNotes[0].name, '白鹭渡');
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.equal(getArchiveReadView(restored).some(item => item.endMessageId === 1), true);
    assert.equal(getArchiveReadView(restored).some(item => item.endMessageId === 3), false);
});

test('live narrative status sources remain distinct from legacy L0 narrative history', () => {
    const memory = fixture();
    const note = { kind: 'clue', name: '铜印', topic: '失窃', state: '仍未找到', status: 'active', people: ['甲'],
        places: [], tags: [], evidence: '甲发现铜印失窃。', visibility: 'public' };
    const l0 = { id: 'legacy-l0', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '旧摘要', narrativeNotes: [note] };
    memory.archivePool = [l0]; memory.levels[0] = [l0];
    recordStateLedger(memory, { endMessageId: 1, roundNumber: 1, archiveSource: { version: 1, startMessageId: 0,
        endMessageId: 1, roundRange: '1', signature: 'state-1', processed: ['narrativeNotes'], narrativeNotes: [note] } }, memory.stateLedger);
    const view = getArchiveReadView(memory);
    assert.equal(view.flatMap(item => item.narrativeNotes || []).length, 1);
    assert.equal(getArchiveReadView(memory, Infinity, { includeLegacyNarrative: true }).filter(item => item.legacyNarrative).length, 1);
    assert.equal(view.filter(item => item.stateArchiveSource).length, 1);
});

test('rebuilding a range invalidates only overlapping live narrative sources', () => {
    const note = { kind: 'clue', name: '旧线索', topic: '旧状态', state: '已过期', status: 'active', people: [],
        places: [], tags: [], evidence: '旧线索仍在。', visibility: 'public' };
    const outsideNote = { ...note, name: '保留线索', evidence: '保留线索仍在。' };
    const overlapping = { version: 1, startMessageId: 0, endMessageId: 1, roundRange: '1', signature: 'overlap',
        processed: ['narrativeNotes', 'placeNotes'], narrativeNotes: [note], placeNotes: [] };
    const outside = { version: 1, startMessageId: 2, endMessageId: 3, roundRange: '2', signature: 'outside',
        processed: ['narrativeNotes'], narrativeNotes: [outsideNote] };
    const memory = fixture();
    memory.stateSync = { version: 1, base: { endMessageId: -1, round: 0, ledger: structuredClone(memory.stateLedger) },
        entries: [{ endMessageId: 1, round: 1, archiveSource: overlapping }], archives: [overlapping, outside], lastError: null };
    assert.equal(invalidateNarrativeArchiveRange(memory.stateSync, 0, 1), true);
    assert.deepEqual(memory.stateSync.archives[0].narrativeNotes, []);
    assert.deepEqual(memory.stateSync.archives[0].processed, ['placeNotes']);
    assert.deepEqual(memory.stateSync.archives[0].archiveIssues, ['narrativeNotes']);
    assert.deepEqual(memory.stateSync.entries[0].archiveSource.archiveIssues, ['narrativeNotes']);
    assert.deepEqual(getArchiveReadView(memory).flatMap(item => item.narrativeNotes || []).map(item => item.name), ['保留线索']);
});

test('missing narrativeNotes becomes a repairable archive issue', () => {
    const settings = { ...DEFAULT_SETTINGS, narrativeMemory: true };
    const source = buildLiveArchiveSource({ changes: {} }, settings, {
        sourceText: '甲继续前进。', publicText: '甲继续前进。', startMessageId: 0, endMessageId: 1,
        roundRange: '1', signature: 'missing-narrative', requiredFields: ['narrativeNotes'],
    });
    assert.deepEqual(source.processed, []);
    assert.deepEqual(source.archiveIssues, ['narrativeNotes']);
    const plan = planArchiveExtraction(settings, [source], 1, 1, [{ round: 1, sources: ['甲继续前进。'] }], '甲继续前进。');
    assert.deepEqual(plan.narrativeNotes.missing, [1]);
});

test('swiping a state-only round rolls state back even before the first grouped L0 exists', () => {
    const memory = fixture();
    for (let round = 1; round <= 4; round++) advance(memory, round, { characters: { 甲: { location: '地点' + round } } });
    assert.equal(rollbackMemoryFromMessageIndex(memory, 6), true);
    assert.equal(memory.lastProcessedRound, 0);
    assert.equal(getStateLedgerCursor(memory).round, 3);
    assert.equal(memory.stateLedger.characters.甲.location, '地点3');
    assert.equal(rollbackMemoryFromMessageIndex(memory, 0), true);
    assert.equal(getStateLedgerCursor(memory).round, 0);
    assert.equal(memory.stateLedger.characters.甲.location, '营地');
});

test('deleting an earlier state-only round invalidates dependent later state changes', () => {
    const memory = fixture(), chat = [];
    for (let round = 1; round <= 4; round++) {
        chat.push({ is_user: true, mes: '问题' + round }, { is_user: false, mes: '回答' + round });
        advance(memory, round, { characters: { 甲: { location: '地点' + round } } });
    }
    const previous = buildChatMessageFingerprint(chat);
    chat.splice(2, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, previous), true);
    assert.equal(getStateLedgerCursor(memory).round, 1);
    assert.equal(memory.stateLedger.characters.甲.location, '地点1');
});

test('manual corrections stamp live state without rewriting an older L0 state', () => {
    const memory = fixture();
    const first = { id: 'first', level: 0, text: '第一轮', roundRange: '1', startMessageId: 0, endMessageId: 1, postStateSnapshot: structuredClone(memory.stateLedger) };
    memory.archivePool = [first]; memory.levels[0] = [first]; memory.lastProcessedMessageId = 1; memory.lastProcessedRound = 1;
    advance(memory, 2);
    const captured = captureLatestL0StateStorage(memory);
    memory.stateLedger.characters.甲.inventory = [];
    stampLatestL0StateSnapshot(memory);
    assert.deepEqual(getStateLedgerAtMessage(memory, 3).ledger.characters.甲.inventory, []);
    assert.deepEqual(first.postStateSnapshot.characters.甲.inventory, ['铜钥匙']);
    restoreLatestL0StateStorage(captured);
    rollbackMemoryFromMessageIndex(memory, 4);
    assert.deepEqual(memory.stateSync.entries.at(-1).postStateSnapshot, undefined);
});

test('grouped summary-only calls keep newer live state and save a historically accurate archive snapshot', async t => {
    const memory = fixture();
    for (let round = 1; round <= 8; round++) advance(memory, round, { characters: { 甲: { location: '地点' + round } } });
    let request;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        request = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: '甲走过营地与码头。', keywords: [], stateLedger: { characters: { 甲: { location: '错误旧地点' } } } }) } }] }));
    });
    await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: 'main_response', narrativeMemory: true }, memory, {
        startRound: 1, endRound: 5, roundNumber: 5, startMessageId: 0, endMessageId: 9,
        dialogueText: '甲完成前五轮旅程。', shouldCommit: () => true,
    });
    assert.match(request.messages[0].content, /不要返回或更新人物状态账本/);
    assert.doesNotMatch(request.messages[0].content, /narrativeNotes/);
    assert.doesNotMatch(request.messages[1].content, /地点8|上一段实体状态账本/);
    assert.equal(memory.stateLedger.characters.甲.location, '地点8');
    const entry = memory.archivePool[0];
    assert.equal(entry.stateRound, 5);
    assert.equal(resolveStateLedgerAfterEntry(memory, entry).characters.甲.location, '地点5');
    assert.equal(getStateLedgerCursor(memory).round, 8);
});

test('source replies retain machine metadata while outgoing copies and summaries omit it', () => {
    const source = [{ is_user: true, mes: '我走到码头。' }, { is_user: false, mes: '守卫递来钥匙。' + block(patch({ time: '午后' })) }];
    const original = JSON.stringify(source), core = preparePromptHistory(source, text => text);
    assert.equal(core[1].mes, '守卫递来钥匙。');
    const memory = fixture();
    const plan = buildChatHistoryReplacement(memory, source, source.map((item, index) => ({ ...item, index })), SETTINGS);
    assert.doesNotMatch(plan.text, /suwei_state|inventoryAdd|data-suwei-state/);
    assert.equal(JSON.stringify(source), original);
});

test('partial item changes preserve an absent character and other scalar fields', () => {
    const memory = fixture();
    memory.stateLedger.characters.甲.present = false;
    memory.stateLedger.characters.甲.viewTarget = '尚未公开的密信';
    memory.stateLedger.characters.甲.viewTargetVisible = true;
    const next = applyStateChanges(memory.stateLedger, patch({ characters: { 甲: { inventoryAdd: ['信封'] } } }), 1);
    assert.equal(next.characters.甲.present, false);
    assert.equal(next.characters.甲.viewTarget, '尚未公开的密信');
    assert.equal(next.characters.甲.location, '营地');
});

for (const type of ['normal', 'swipe', 'continue']) {
    test('main-model protocol uses the surviving state source and preserves the ' + type + ' tail', () => {
        const memory = fixture(), chat = [];
        for (let round = 1; round <= 2; round++) {
            chat.push({ is_user: true, mes: '问题' + round }, { is_user: false, mes: '回答' + round });
            advance(memory, round, { characters: { 甲: { location: '地点' + round } } });
        }
        if (type === 'normal') chat.push({ is_user: true, mes: '新问题' });
        const core = preparePromptHistory(chat, text => text, type);
        const plan = buildChatHistoryReplacement(memory, chat, core, { ...SETTINGS, stateUpdateMode: 'main_response' }, [], '', { generationType: type });
        const protocol = plan.messages.find(message => message.extra?.suwei_kind === 'state_protocol');
        const expected = type === 'normal' ? 2 : 1;
        assert.equal(protocol.extra.suwei_source_round, expected);
        assert.ok(protocol.mes.includes('"baseRound":' + expected));
        if (type === 'swipe') assert.doesNotMatch(plan.text, /回答2|地点2/);
        if (type === 'continue') {
            assert.equal(plan.messages.at(-1).mes, '回答2');
            assert.ok(plan.messages.indexOf(protocol) < plan.messages.length - 1);
        }
    });
}

test('invalid live-state storage cannot manufacture an advanced cursor', () => {
    const memory = fixture();
    memory.stateSync = { version: 1, base: { endMessageId: 9, round: 5 } };
    normalizeMemoryData(memory);
    assert.equal(memory.stateSync, null);
    assert.equal(getStateLedgerCursor(memory).round, 0);
});

test('combined L0/state calls output item deltas and retain a large inventory', async t => {
    const memory = fixture();
    memory.stateLedger.characters.甲.inventory = Array.from({ length: 250 }, (_, i) => '物品' + i);
    for (let round = 1; round <= 4; round++) advance(memory, round);
    let request;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        request = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '甲抵达码头。', keywords: [], stateUpdate: patch({ characters: { 甲: { location: '码头', inventoryAdd: ['信件'] } } }, 4),
        }) } }] }));
    });
    await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: 'independent' }, memory, {
        startRound: 1, endRound: 5, roundNumber: 5, startMessageId: 0, endMessageId: 9,
        dialogueText: '甲在第五轮抵达码头并收到信件。', shouldCommit: () => true,
    });
    assert.match(request.messages[0].content, /不要返回完整 stateLedger 或完整物品清单/);
    assert.match(request.messages[0].content, /基准第 4 轮之后/);
    assert.equal(memory.stateLedger.characters.甲.inventory.length, 251);
    assert.equal(getStateLedgerCursor(memory).round, 5);
    assert.equal(resolveStateLedgerAfterEntry(memory, memory.archivePool[0]).characters.甲.inventory.length, 251);
});

test('invalid state data in a combined response cannot partially commit the narrative or state', async t => {
    const memory = fixture();
    for (let round = 1; round <= 4; round++) advance(memory, round);
    normalizeMemoryData(memory);
    const before = JSON.stringify(memory);
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        l0_summary: '甲抵达码头。', keywords: [], stateUpdate: patch({ characters: { 甲: { inventoryAdd: [{}] } } }, 4),
    }) } }] })));
    await assert.rejects(summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: 'independent' }, memory, {
        startRound: 1, endRound: 5, roundNumber: 5, startMessageId: 0, endMessageId: 9,
        dialogueText: '甲抵达码头。', shouldCommit: () => true,
    }), /inventoryAdd/);
    assert.equal(JSON.stringify(memory), before);
});

for (const code of ['REQUEST_TIMEOUT', 'RESPONSE_TIMEOUT']) {
    test('state extraction never automatically duplicates a potentially billable ' + code, async t => {
        const memory = fixture();
        const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Object.assign(Error('渠道超时'), { code }); });
        await assert.rejects(extractStateChanges({ ...SETTINGS, summaryRetryCount: 2 }, memory.stateLedger, { dialogueText: '甲抵达码头。', roundNumber: 1 }), /不会自动重试/);
        assert.equal(fetch.mock.callCount(), 1);
    });
}

test('a continuation with an unfinished state wrapper never reuses the previous block', () => {
    const old = block(patch({ time: '午后' }));
    for (const tail of [
        '<details data-suwei-state="1">',
        '<details data-suwei-state',
        '<details hidden data-suwei-state="1"',
        '<details data-suwei-state="1"><summary>溯微状态</summary>',
        '<suwei_state',
    ]) {
        assert.throws(() => readMainResponseState(old + '继续剧情。' + tail), /末尾状态区块不完整/, tail);
    }
    assert.deepEqual(readMainResponseState(old + '继续剧情。<details><summary>信件</summary>正文</details>' + block(patch({ time: '夜晚' }))), patch({ time: '夜晚' }));
});

test('canonical and alias patches in one response compose without losing items or unlocking twice', () => {
    const memory = fixture(), before = JSON.stringify(memory);
    memory.stateLedger.characters.甲.aliases = ['小甲'];
    const next = applyStateChanges(memory.stateLedger, patch({ characters: {
        甲: { inventoryAdd: ['信封'], removedItemsLockRemove: ['银戒指'], wear: '黑外套、银戒指' },
        小甲: { location: '码头', inventoryAdd: ['通行证'] },
    } }), 1);
    assert.deepEqual(Object.keys(next.characters), ['甲']);
    assert.deepEqual(next.characters.甲.inventory, ['铜钥匙', '信封', '通行证']);
    assert.deepEqual(next.characters.甲.removedItemsLock, []);
    assert.equal(next.characters.甲.wear, '黑外套、银戒指');
    assert.equal(next.characters.甲.location, '码头');
    assert.deepEqual(memory.stateLedger.characters.甲.inventory, ['铜钥匙']);
    assert.equal(memory.stateLedger.characters.甲.location, JSON.parse(before).stateLedger.characters.甲.location);
});

test('newly introduced aliases in one patch refer to the same character', () => {
    const memory = fixture();
    const next = applyStateChanges(memory.stateLedger, patch({ characters: {
        乙: { aliases: ['小乙'], inventoryAdd: ['地图'], importance: 'supporting', importanceReason: '持续负责带队寻路' },
        小乙: { inventoryAdd: ['罗盘'] },
    } }), 1);
    assert.deepEqual(Object.keys(next.characters), ['甲', '乙']);
    assert.deepEqual(next.characters.乙.inventory, ['地图', '罗盘']);
    assert.equal(next.characters.甲.lastSeenRound, 0);
});

test('actual history removes state JSON flattened by host regex without rebuilding source prose', () => {
    const memory = fixture();
    const source = [{ is_user: true, mes: '去哪里' }, { is_user: false,
        mes: '守卫递来钥匙。<options>绝不发出的选项</options>' + block(patch({ characters: { 甲: { statusAndAction: '检查刻着 } 和 \" 的铜牌' } } })) }];
    const original = JSON.stringify(source);
    const core = source.map((message, index) => ({ ...message, index,
        mes: message.mes.replace(/<options>[\s\S]*?<\/options>/g, '').replace(/<[^>]*>/g, '').replace('递来', '交出').replace('铜牌', '银牌') }));
    const plan = buildChatHistoryReplacement(memory, source, core, { ...SETTINGS, autoHideOldMessages: false });
    assert.equal(plan.messages.find(message => message.index === 1).mes, '守卫交出钥匙。');
    assert.doesNotMatch(plan.text, /baseRound|changes|溯微状态|绝不发出的选项/);
    assert.equal(JSON.stringify(source), original);
});


test('state filtering leaves user quotations and unbound story JSON untouched', () => {
    const source = { is_user: false, mes: '正文' + block(patch()) };
    const ordinary = { is_user: false, mes: '  正文原样保留  ', extra: { media: ['fixture'] } };
    assert.equal(stripStateUpdateMessage(ordinary, source), ordinary);
    const json = { is_user: false, mes: JSON.stringify(patch()) };
    assert.equal(stripStateUpdateMessage(json), json);
    const quoted = { ...source, is_user: true };
    assert.equal(stripStateUpdateMessage(quoted), quoted);
});

test('flattened malformed or incomplete source blocks are removed without parsing them as state', () => {
    for (const payload of ['{"version":1,"baseRound":0,"changes":', 'not-json', '{"version":1,"changes":{}}']) {
        const source = { is_user: false, mes: '正文。<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>' + payload };
        const processed = { ...source, mes: source.mes.replace(/<[^>]*>/g, '') };
        assert.equal(stripStateUpdateMessage(processed, source).mes, '正文。');
        assert.throws(() => readMainResponseState(source.mes));
    }
});

test('full ledger updates combine canonical and alias scalar fields without duplicating the character', () => {
    const memory = fixture();
    memory.stateLedger.characters.甲.aliases = ['小甲'];
    const next = mergeStateLedger(memory.stateLedger, { characters: {
        甲: { inventory: ['铜钥匙', '信封'], wear: '新外套' }, 小甲: { location: '码头' },
    } }, 1);
    assert.deepEqual(Object.keys(next.characters), ['甲']);
    assert.deepEqual(next.characters.甲.inventory, ['铜钥匙', '信封']);
    assert.equal(next.characters.甲.wear, '新外套');
    assert.equal(next.characters.甲.location, '码头');
});


test('filtering multiple flattened continuation blocks preserves the story between and after them', () => {
    const source = { is_user: false, mes: '前段剧情。' + block(patch({ time: '状态值一' }))
        + '中段剧情。' + block(patch({ time: '状态值二' })) + '后段剧情。' };
    const processed = { ...source, mes: source.mes.replace(/<[^>]*>/g, '').replaceAll('状态值', '改写值') };
    assert.equal(stripStateUpdateMessage(processed, source).mes, '前段剧情。中段剧情。后段剧情。');
});

test('an invalid machine payload cannot delete matching ordinary words from the story', () => {
    const source = { is_user: false, mes: 'not-json 是守卫读到的原文。<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>not-json</suwei_state></details>' };
    const processed = { ...source, mes: source.mes.replace(/<[^>]*>/g, '') };
    assert.equal(stripStateUpdateMessage(processed, source).mes, 'not-json 是守卫读到的原文。');
});
