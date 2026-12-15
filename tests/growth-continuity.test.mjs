import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatCharacterGrowth, formatGrowthRecall, formatGrowthTimeline, mergeGrowth, normalizeGrowth, rebaseGrowthStorage,
} from '../character-memory.js';
import { buildStateUpdateInstruction, readMainResponseState } from '../state-protocol.js';
import {
    applyStateChanges, createEmptyMemoryData, DEFAULT_SETTINGS, extractStateChanges, summarizeSingleTurn,
    buildInjectedMemoryPrompt, buildChatMessageFingerprint, reconcileMemoryAfterMessageDeletion,
    resolveStateLedgerAfterEntry, recordStateLedger, rollbackMemoryFromMessageIndex,
} from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const fact = (evidence, extra = {}) => ({ key: '求证', dimension: 'cognition', target: '',
    state: '先查原件', turningPoint: false, evidence, ...extra });
const original = fact('今后我都按师父的安排办', { state: '直接听从安排', turningPoint: true });
const first = fact('阿岚翻出旧档逐页核对');
const second = fact('她去书库比对了底稿');
const update = (old, next, round, sourceText = next.evidence) => mergeGrowth(old, [next], round, [], '', { sourceText });
const changes = growth => ({ characters: { 阿岚: { growth } } });
const payload = (growth, baseRound = 0) => ({ version: 1, baseRound, changes: changes(growth) });
const restore = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'growth-branch', 100)), 'growth-branch').memory;

test('逐字核验两类新命令，不拼接不同发言，不采纳机器区块、思维链或模型伪造的历史', () => {
    const old = update([], original, 1);
    for (const turningPoint of [true, false]) {
        const incoming = { ...first, turningPoint, sourceRound: 999, phase: 'stable', support: original,
            signal: second, history: [original] };
        for (const sourceText of ['', '她核对了旧档', ['阿岚翻出', '旧档逐页核对'],
            `<suwei_state>${first.evidence}</suwei_state>`, `<think>${first.evidence}</think>`]) {
            assert.deepEqual(update(old, incoming, 2, sourceText), old);
            assert.deepEqual(update([], incoming, 2, sourceText), []);
        }
        assert.deepEqual(mergeGrowth([], [incoming], 2), []);
        const [next] = update([], incoming, 2, ['别人的发言', '阿岚翻出旧档 逐页核对。']);
        assert.equal(next.phase, turningPoint ? 'stable' : 'tentative');
        assert.equal(next.sourceRound, 2);
        for (const field of ['history', 'support', 'signal']) assert.equal(next[field], undefined);
    }
    assert.throws(() => update(old, { ...first, turningPoint: 'true' }, 2), /角色成长/);
    assert.match(buildStateUpdateInstruction(1, true), /"turningPoint":false/);
});

test('同轮、重复引用、截短引用和相反状态均不能凑成两份证据，旧命令不能把暂态升为稳定', () => {
    const start = update([], first, 1);
    assert.equal(start[0].phase, 'tentative');
    assert.match(formatCharacterGrowth({ growth: start })[0].state, /暂态/);
    assert.match(formatGrowthTimeline({ growth: start })[0].state, /暂态/);
    assert.deepEqual(update(start, second, 1), start);
    for (const evidence of [first.evidence, first.evidence + '。', '翻出旧档逐页核对']) {
        assert.deepEqual(update(start, fact(evidence), 2), start);
    }
    const { turningPoint, ...legacy } = second;
    assert.deepEqual(update(start, legacy, 2), start);
    const baseline = update([], { ...legacy, state: '旧判断' }, 1, '旧协议仅提供概述');
    assert.deepEqual(baseline, [{ ...legacy, state: '旧判断', sourceRound: 1 }]);
    assert.equal(update(baseline, first, 2)[0].signal.phase, 'tentative');
    const changed = update(start, fact('她直接签了字', { state: '不再检查' }), 2);
    assert.equal(changed[0].phase, 'tentative');
    assert.equal(update(changed, second, 3)[0].phase, 'tentative');
    const [stable] = update(start, second, 3);
    assert.equal(stable.phase, 'stable');
    assert.equal(stable.sourceRound, 3);
    assert.deepEqual(stable.support, { state: first.state, evidence: first.evidence, turningPoint: false,
        sourceRound: 1, phase: 'tentative' });
});

test('稳定判断和动摇并存，恢复原判断清除迹象，反复保留真实历史及来源', () => {
    const initial = update([], original, 1);
    const wavering = update(initial, first, 2);
    assert.equal(wavering[0].state, original.state);
    assert.equal(wavering[0].signal.state, first.state);
    assert.match(formatCharacterGrowth({ growth: wavering })[0].state, /直接听从安排.*暂态.*先查原件/);
    assert.deepEqual(update(wavering, fact('她又听从了指示', { state: original.state }), 3), initial);
    const confirmed = update(wavering, second, 3);
    assert.equal(confirmed[0].signal, undefined);
    assert.equal(confirmed[0].before, original.state);
    assert.equal(confirmed[0].support.sourceRound, 2);
    const reversed = update(confirmed, { ...original, evidence: '我决定恢复旧规矩' }, 4);
    assert.deepEqual(formatGrowthTimeline({ growth: reversed }).map(row => [row.sourceRound, row.state]),
        [[4, original.state], [3, first.state], [1, original.state]]);
    assert.deepEqual(normalizeGrowth(reversed, { strict: true, maxEntries: Infinity }), reversed);
});

test('备份恢复保留稳定、动摇和双重依据，拒绝损坏或嵌套的来源记录', () => {
    const memory = createEmptyMemoryData();
    const wavering = update(update([], original, 1), first, 2);
    const confirmed = update(wavering, second, 3);
    for (const growth of [wavering, confirmed]) {
        memory.stateLedger = changes(growth);
        assert.deepEqual(restore(memory).stateLedger.characters.阿岚.growth, growth);
        const field = growth[0].signal ? 'signal' : 'support';
        for (const extra of [{ sourceRound: -1 }, { history: [] }, { phase: 'stable' }, { evidence: '' }]) {
            const invalid = structuredClone(memory);
            Object.assign(invalid.stateLedger.characters.阿岚.growth[0][field], extra);
            assert.throws(() => parseMemoryBackup(JSON.stringify(invalid), ''), /角色成长/);
        }
    }
});

for (const dimension of ['cognition', 'relationship']) test(`${dimension} 单独快照与差量删除任一来源后，撤销稳定并重排轮次`, () => {
    const asType = point => ({ ...point, dimension, target: dimension === 'relationship' ? '先生' : '' });
    const all = [original, first, second].reduce((prev, point, i) => update(prev, asType(point), i + 1), []);
    for (const removed of [[1], [2], [3], [2, 3], [1, 2, 3]]) {
        for (const delta of [false, true]) {
            const copy = structuredClone(all);
            const storage = delta ? { t: 'v', v: copy } : changes(copy);
            rebaseGrowthStorage(storage, round => removed.includes(round) ? null : round - removed.filter(n => n < round).length,
                new Map(), delta ? ['characters', '阿岚', 'growth'] : []);
            const list = delta ? storage.v : storage.characters.阿岚.growth || [];
            assert.deepEqual(normalizeGrowth(list, { strict: true, maxEntries: Infinity }), list);
            if (removed.length === 3) assert.deepEqual(list, []);
            else if (removed.includes(1)) {
                assert.equal(list[0].phase, 'stable');
                assert.equal(list[0].support.sourceRound, 1);
                assert.equal(list[0].sourceRound, 2);
                assert.equal(list[0].before, undefined);
            } else {
                assert.equal(list[0].state, original.state);
                assert.equal(list[0].support, undefined);
                if (removed.length === 2) assert.equal(list[0].signal, undefined);
                else {
                    assert.equal(list[0].signal.sourceRound, 2);
                    assert.equal(list[0].signal.evidence, removed.includes(2) ? second.evidence : first.evidence);
                }
            }
        }
    }
});

test('删楼经归档差量回放和备份后不复活已删证据，回滚恢复旧状态', () => {
    const memory = createEmptyMemoryData(), chat = [];
    for (const [i, point] of [original, first, second].entries()) {
        const round = i + 1;
        chat.push({ is_user: true, mes: '第' + round + '天' }, { is_user: false, mes: point.evidence });
        const ledger = applyStateChanges(memory.stateLedger, payload([point], i), round, [point.evidence]);
        recordStateLedger(memory, { endMessageId: i * 2 + 1, roundNumber: round }, ledger);
        const entry = { id: 'growth-' + round, level: 0, roundRange: String(round), text: point.evidence,
            startMessageId: i * 2, endMessageId: i * 2 + 1,
            ...(i ? { postStateDelta: structuredClone(memory.stateSync.entries.at(-1).postStateDelta) }
                : { postStateSnapshot: structuredClone(ledger) }) };
        memory.archivePool.push(entry); memory.levels[0].push(entry);
        memory.lastProcessedMessageId = entry.endMessageId; memory.lastProcessedRound = round;
    }
    assert.equal(restore(memory).stateLedger.characters.阿岚.growth[0].phase, 'stable');
    memory.stateSync = null;
    const fingerprint = buildChatMessageFingerprint(chat);
    chat.splice(2, 2);
    reconcileMemoryAfterMessageDeletion(memory, chat, fingerprint, buildChatMessageFingerprint(chat));
    const restored = restore(memory);
    const archived = resolveStateLedgerAfterEntry(restored, restored.archivePool.at(-1));
    for (const { characters } of [restored.stateLedger, archived]) {
        const [current] = characters.阿岚.growth;
        assert.equal(current.state, original.state);
        assert.equal(current.signal.evidence, second.evidence);
        assert.equal(current.signal.sourceRound, 2);
        assert.ok(!JSON.stringify(current).includes(first.evidence));
    }
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.deepEqual(restored.stateLedger.characters.阿岚.growth, update([], original, 1));
});

test('关系按对象和不同方面共存，残留仅本人知道，外显行为仅双方在场且情境相关时召回', () => {
    const trust = fact('她决定再给他一次机会', { dimension: 'relationship', key: '信任', target: '师父',
        state: '暂时愿意合作', residue: '仍怀疑账外有钱', turningPoint: true, situation: '行程',
        publicReason: '道路已经封闭', behavior: '只报出发时间' });
    const sourceText = '她决定再给他一次机会。道路已经封闭。她只报出发时间。';
    const growth = mergeGrowth([], [trust, { ...trust, key: '边界', state: '不谈家事', behavior: '' },
        { ...trust, target: '师姐', state: '仍旧疏远', behavior: '拒绝见面' }], 1, [], '', { sourceText });
    assert.equal(growth.length, 3);
    const chars = { 阿岚: { growth }, 师父: {}, 师姐: {} };
    const recall = (primaryKey, sceneCharacters, contextText = '今天的行程') => formatGrowthRecall(chars.阿岚, chars,
        { name: '阿岚', primaryKey, sceneCharacters, contextText, includeGrowthIdentity: true });
    const own = recall('阿岚', ['师父', '阿岚']);
    assert.match(own, /仍怀疑账外有钱/);
    assert.match(own, /不谈家事/);
    assert.doesNotMatch(own, /仍旧疏远|再给他一次机会/);
    const visible = recall('师父', new Set(['师父', '阿岚']));
    assert.match(visible, /只报出发时间/);
    assert.match(visible, /道路已经封闭/);
    assert.doesNotMatch(visible, /账外有钱|暂时愿意合作|不谈家事|再给他一次机会|更新标识|信任|边界/);
    assert.equal(recall('师父', ['阿岚']), '');
    assert.equal(recall('师父', ['师父', '阿岚'], '茶价'), '');
});

test('非关系习惯按情境提示，丢弃虚构或私密原因及行为，隐藏 NPC 的证据、内心和选择器', () => {
    const proposal = { ...first, state: '开始怀疑同事', behavior: '逐页核对', situation: '账簿', publicReason: '账目有误' };
    const source = first.evidence + '。账目有误。<private>私密凭据已送达</private>她心中决定离开。';
    const growth = update([], proposal, 1, source);
    const show = (list, contextText) => buildInjectedMemoryPrompt({ stateLedger: { characters: { 阿岚: { growth: list }, 师父: {} } } },
        [], '师父', { sceneCharacters: ['阿岚', '师父'], contextText, includeGrowthIdentity: true });
    const visible = show(growth, '拿出账簿');
    assert.match(visible, /逐页核对/);
    assert.match(visible, /账目有误/);
    assert.doesNotMatch(visible, /开始怀疑同事|阿岚翻出旧档|更新标识: \{|求证/);
    assert.doesNotMatch(show(growth, '看天气'), /逐页核对|账目有误/);
    for (const cue of ['虚构行为', '凭据已送达', '决定离开', first.evidence, proposal.state]) {
        const [entry] = update([], { ...proposal, behavior: cue, publicReason: cue }, 1, source);
        assert.equal(entry.behavior, undefined);
        assert.equal(entry.publicReason, undefined);
    }
});

test('旧档明确私密的非关系状态仅由本人召回，普通旧判断仍可用', () => {
    const info = { growth: [
        { key: '观察', dimension: 'cognition', state: '私下决定退出', evidence: '她在心里做出决定' },
        { key: '出行', dimension: 'personality', state: '走前检查行囊', evidence: '她又检查了一次行囊' },
    ] };
    const recall = primaryKey => formatGrowthRecall(info, { 阿岚: info }, { name: '阿岚', primaryKey, includeGrowthIdentity: true });
    assert.match(recall('阿岚'), /私下决定退出/);
    assert.doesNotMatch(recall('旁人'), /私下决定退出|观察|心里/);
    assert.match(recall('旁人'), /走前检查行囊/);
});

test('可见习惯随第一份依据保留或删除，确认本身不产生新来源', () => {
    const signal = update([], { ...first, behavior: '逐页核对', situation: '账簿' }, 1);
    const ledger = changes(update(signal, second, 2));
    const recall = () => formatGrowthRecall(ledger.characters.阿岚, ledger.characters,
        { name: '阿岚', primaryKey: '旁人', sceneCharacters: ['阿岚'], contextText: '拿出账簿' });
    assert.match(recall(), /逐页核对/);
    rebaseGrowthStorage(ledger, round => round === 1 ? null : round - 1);
    assert.equal(recall(), '');
});

for (const mode of ['main_response', 'standalone', 'independent', 'with_summary']) test(`${mode} 仅使用本轮原文核验，跨路径延续迹象，无额外请求`, async t => {
    const memory = createEmptyMemoryData();
    const initialLedger = applyStateChanges({}, payload([first]), 1, [first.evidence]);
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, initialLedger);
    const forged = fact('只在机器指令中出现', { key: '伪造', turningPoint: true });
    const incoming = [second, forged];
    const updatePayload = payload(incoming, 1);
    const reply = `${second.evidence}<suwei_state>${JSON.stringify(updatePayload)}</suwei_state>`;
    const turn = { roundNumber: 2, startMessageId: 2, endMessageId: 3, dialogueText: reply,
        evidenceTexts: ['随后呢', reply], shouldCommit: () => true };
    const settings = { ...DEFAULT_SETTINGS, stateUpdateMode: mode, apiUrl: 'https://example.invalid/v1',
        apiKey: 'test', model: 'test', enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0 };
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls++;
        assert.match(JSON.parse(options.body).messages[0].content, /turningPoint/);
        const result = mode === 'standalone' ? updatePayload : { l0_summary: '阿岚比对底稿。', keywords: ['底稿'],
            ...(mode === 'independent' ? { stateUpdate: updatePayload } : { stateLedger: changes(incoming) }) };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
    });
    let ledger;
    if (mode === 'main_response') ledger = applyStateChanges(memory.stateLedger, readMainResponseState(reply), 2, [second.evidence]);
    else if (mode === 'standalone') ledger = await extractStateChanges(settings, memory.stateLedger, turn, { baseRound: 1 });
    else {
        await summarizeSingleTurn(settings, memory, turn);
        ledger = memory.stateLedger;
    }
    assert.equal(calls, mode === 'main_response' ? 0 : 1);
    assert.deepEqual(ledger.characters.阿岚.growth, update(update([], first, 1), second, 2));
});
