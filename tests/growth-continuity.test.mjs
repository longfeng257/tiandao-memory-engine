import "./fixtures/tavern-host.mjs";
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
import { isPublicGrowth, isStaleGrowth } from '../growth-continuity.js';

const fact = (evidence, extra = {}) => ({ key: '求证', dimension: 'cognition', target: '',
    state: '先查原件', turningPoint: false, evidence, ...extra });
const original = fact('今后我都按师父的安排办', { state: '直接听从安排', turningPoint: true });
const first = fact('阿岚翻出旧档逐页核对', { trigger: '旧档账项有误' });
const second = fact('她去书库比对了底稿', { trigger: '书库底稿存疑' });
const update = (old, next, round, sourceText = next.evidence) => mergeGrowth(old, [next], round, [], '', { sourceText });
const changes = growth => ({ characters: { 阿岚: { growth } } });
const payload = (growth, baseRound = 0) => ({ version: 1, baseRound, changes: changes(growth) });
const restore = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'growth-branch', 100)), 'growth-branch').memory;

test('旧命令附带引文时逐字核验，不拼接不同发言，不采纳机器区块、思维链或模型伪造的历史', () => {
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
        for (const field of ['history', 'support', 'signal', 'evidence']) assert.equal(next[field], undefined);
    }
    assert.throws(() => update(old, { ...first, turningPoint: 'true' }, 2), /角色成长/);
    assert.match(buildStateUpdateInstruction(1, true), /"turningPoint":false/);
});

test('同轮、重复契机、同一经历和相反状态均不能凑成两次表现，旧命令不能把暂态升为稳定', () => {
    const start = update([], first, 1);
    assert.equal(start[0].phase, 'tentative');
    assert.match(formatCharacterGrowth({ growth: start })[0].state, /暂态/);
    assert.deepEqual(formatGrowthTimeline({ growth: start }), []);
    assert.deepEqual(update(start, second, 1), start);
    for (const trigger of [first.trigger, first.trigger + '。', '账项有误']) {
        assert.deepEqual(update(start, { ...first, trigger }, 2), start);
    }
    const sameEvent = update([], { ...first, experienceId: 'books' }, 1);
    assert.deepEqual(update(sameEvent, { ...second, experienceId: 'books' }, 2), sameEvent);
    const { turningPoint, ...legacy } = second;
    assert.deepEqual(update(start, legacy, 2), start);
    const baseline = update([], { ...legacy, state: '旧判断' }, 1, '旧协议仅提供概述');
    assert.deepEqual(baseline, [{ key: '求证', dimension: 'cognition', target: '', trigger: second.trigger, state: '旧判断', sourceRound: 1 }]);
    assert.equal(update(baseline, first, 2)[0].signal.phase, 'tentative');
    const changed = update(start, fact('她直接签了字', { state: '不再检查' }), 2);
    assert.equal(changed[0].phase, 'tentative');
    assert.equal(update(changed, second, 3)[0].phase, 'tentative');
    const [stable] = update(start, second, 3);
    assert.equal(stable.phase, 'stable');
    assert.equal(stable.sourceRound, 3);
    assert.deepEqual(stable.support, { state: first.state, trigger: first.trigger, turningPoint: false,
        sourceRound: 1, phase: 'tentative' });
});

test('无引文的新命令以真实轮次和不同契机确认，不接受模型指定的轮次及公开标记', () => {
    const request = { key: '求证', dimension: 'cognition', state: first.state,
        sourceRound: 88, publicAttested: true, turningPoint: false, trigger: first.trigger };
    const one = mergeGrowth([], [request], 1);
    assert.equal(one[0].phase, 'tentative');
    assert.deepEqual(mergeGrowth(one, [request], 2), one);
    const [confirmed] = mergeGrowth(one, [{ ...request, trigger: second.trigger }], 3);
    assert.equal(confirmed.phase, 'stable');
    assert.deepEqual([confirmed.support.sourceRound, confirmed.sourceRound], [1, 3]);
    assert.equal(isPublicGrowth(confirmed), false);
    assert.doesNotMatch(JSON.stringify(confirmed), /evidence|publicAttested/);
});

test('重复上报无契机的迹象不升稳，补入两个独立契机后才确认，且保留原有稳定判断', () => {
    const proposal = { key: first.key, dimension: first.dimension, state: first.state, turningPoint: false };
    for (const baseline of [[], update([], original, 1)]) {
        const initial = mergeGrowth(baseline, [proposal], 2);
        for (const trigger of [undefined, '', '  ', '……']) {
            const replay = mergeGrowth(initial, [{ ...proposal, trigger, experienceId: '另一编号' }], 3);
            assert.deepEqual(replay, initial);
        }
        const one = update(initial, first, 4);
        const signal = one[0].signal || one[0];
        assert.equal(signal.phase, 'tentative');
        assert.equal(signal.sourceRound, 4);
        assert.equal(signal.trigger, first.trigger);
        if (baseline.length) assert.equal(one[0].state, original.state);
        assert.deepEqual(mergeGrowth(one, [proposal], 5), one);
        assert.deepEqual(update(one, { ...first, experienceId: '另一编号' }, 6), one);
        const [stable] = update(one, second, 7);
        assert.equal(stable.phase, 'stable');
        assert.deepEqual([stable.support.sourceRound, stable.sourceRound], [4, 7]);
        if (baseline.length) assert.equal(stable.history[0].state, original.state);
        const [explicit] = mergeGrowth(initial, [{ ...proposal, turningPoint: true }], 3);
        assert.equal(explicit.phase, 'stable');
        assert.equal(explicit.support, undefined);
    }
});

test('旧档缺少契机的稳定成长保留双重依据，重新上报不能借用旧档的宽松规则', () => {
    const legacy = update(update([], first, 1), second, 2);
    delete legacy[0].trigger;
    delete legacy[0].support.trigger;
    const memory = createEmptyMemoryData();
    memory.stateLedger = changes(legacy);
    const loaded = restore(memory).stateLedger.characters.阿岚.growth;
    assert.deepEqual(loaded, legacy);
    assert.deepEqual(mergeGrowth(loaded, loaded, 3), legacy);
    const replay = mergeGrowth([], loaded, 3);
    assert.equal(replay[0].phase, 'tentative');
    assert.deepEqual(mergeGrowth(replay, loaded, 4), replay);
    const conflicting = structuredClone(legacy);
    conflicting[0].experienceId = conflicting[0].support.experienceId = '同一经历';
    assert.throws(() => normalizeGrowth(conflicting, { strict: true, maxEntries: Infinity }), /独立依据/);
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
                    assert.equal(list[0].signal.trigger, removed.includes(2) ? second.trigger : first.trigger);
                    assert.equal(list[0].signal.evidence, undefined);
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
        assert.equal(current.signal.trigger, second.trigger);
        assert.equal(current.signal.evidence, undefined);
        assert.equal(current.signal.sourceRound, 2);
        assert.ok(!JSON.stringify(current).includes(first.trigger));
    }
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.deepEqual(restored.stateLedger.characters.阿岚.growth, update([], original, 1));
});

test('关系按对象和不同方面共存，只有本人在相关情境收到习惯和残留顾虑', () => {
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
    assert.match(own, /只报出发时间/);
    assert.equal(visible, '');
    assert.equal(recall('阿岚', ['师父', '阿岚'], '茶价'), '');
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
    assert.equal(growth[0].behavior, '逐页核对');
    assert.equal(growth[0].publicReason, '账目有误');
    assert.doesNotMatch(visible, /逐页核对|账目有误/);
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
    assert.match(recall('阿岚'), /走前检查行囊/);
    assert.doesNotMatch(recall('旁人'), /走前检查行囊/);
});

test('可见习惯随第一份依据保留或删除，确认本身不产生新来源', () => {
    const signal = update([], { ...first, behavior: '逐页核对', situation: '账簿' }, 1);
    const ledger = changes(update(signal, second, 2));
    const recall = () => formatGrowthRecall(ledger.characters.阿岚, ledger.characters,
        { name: '阿岚', primaryKey: '阿岚', sceneCharacters: ['阿岚'], contextText: '拿出账簿' });
    assert.match(recall(), /逐页核对/);
    rebaseGrowthStorage(ledger, round => round === 1 ? null : round - 1);
    assert.equal(recall(), '');
});

test('公开标记来自原文且随备份保存，成长只在相关情境发给扮演者', () => {
    const declared = fact('阿岚公开说今后出门前检查行囊', { key: '行囊', dimension: 'personality',
        state: '出门前检查行囊', turningPoint: true, situation: '远行', behavior: '清点绳索' });
    const growth = update([], declared, 1, declared.evidence + '。她清点绳索。');
    assert.equal(growth[0].publicAttested, true);
    const memory = createEmptyMemoryData();
    memory.stateLedger = changes(growth);
    const restored = restore(memory).stateLedger.characters.阿岚;
    assert.deepEqual(restored.growth, growth);
    const recall = (contextText, primaryKey = '阿岚') => formatGrowthRecall(restored, {}, { name: '阿岚', primaryKey,
        sceneCharacters: ['阿岚'], contextText, currentRound: 90 });
    assert.match(recall('远行'), /长期成长·性格与应对: 出门前检查行囊/);
    assert.equal(recall('茶馆闲谈'), '');
    assert.equal(recall('远行', '旁人'), '');
    assert.match(recall('远行'), /清点绳索/);
});

test('删去内心措辞的概括、私密标签和混合依据均不能变成公开稳定状态', () => {
    const state = '决定离开队伍';
    const proposal = fact('阿岚决定离开队伍', { state, turningPoint: true, publicAttested: true });
    for (const source of [
        '她心中想着阿岚决定离开队伍。',
        '<private>阿岚决定离开队伍</private>',
        '<private>阿岚决定离开队伍</private>阿岚决定离开队伍。',
    ]) {
        const growth = update([], proposal, 1, source);
        assert.equal(growth[0].phase, 'stable');
        assert.notEqual(growth[0].publicAttested, true);
        assert.equal(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '旁人', includeGrowthIdentity: true }), '');
        assert.match(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '阿岚' }), /决定离开队伍/);
    }
    const growth = update([], proposal, 1, proposal.evidence);
    growth[0].evidence = '她心中决定离开队伍';
    assert.equal(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '旁人' }), '');
    assert.equal(formatGrowthRecall({ growth: [{ ...growth[0], phase: undefined }] }, {},
        { name: '阿岚', primaryKey: '旁人' }), '');
});

test('公开行为不为推断出的稳定内心状态背书，双重依据中任一私密都阻止公开', () => {
    const inferred = update([], { ...first, turningPoint: true, publicAttested: true }, 1);
    assert.equal(formatGrowthRecall({ growth: inferred }, {}, { name: '阿岚', primaryKey: '旁人' }), '');
    const state = '先查原件';
    const publicPoint = fact('阿岚说今后先查原件', { trigger: '受托核对运费' });
    const privatePoint = fact('她心中决定先查原件', { trigger: '发现收据涂改' });
    for (const points of [[privatePoint, publicPoint], [publicPoint, privatePoint]]) {
        const growth = points.reduce((old, point, index) => update(old, point, index + 1), []);
        assert.equal(growth[0].phase, 'stable');
        assert.equal(isPublicGrowth(growth[0]), false);
        assert.equal(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '旁人' }), '');
        assert.match(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '阿岚' }), new RegExp(state));
    }
    const points = [publicPoint, fact('她再次公开承诺先查原件', { trigger: '复审商会年账' })];
    const growth = points.reduce((old, point, index) => update(old, point, index + 1), []);
    assert.equal(isPublicGrowth(growth[0]), true);
    assert.equal(formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '旁人', contextText: '闲谈' }), '');
    const memory = createEmptyMemoryData();
    memory.stateLedger = changes(growth);
    assert.deepEqual(restore(memory).stateLedger.characters.阿岚.growth, growth);
});

test('个人成长按情境只给本人当前和原有判断，轮次和佐证保留在档案内', () => {
    const growth = [{ key: '求证', dimension: 'cognition', target: '', state: '先查原件',
        evidence: '阿岚公开承诺今后先查原件。', sourceRound: 3, phase: 'stable', turningPoint: false,
        trigger: '账目出现矛盾', situation: '核对账目', time: '第3天', publicAttested: true,
        history: [{ state: '直接听从安排', evidence: '阿岚过去听从师父安排。', sourceRound: 1 }],
        support: { state: '先查原件', evidence: '阿岚再次核对底稿。', sourceRound: 2, phase: 'tentative', turningPoint: false, publicAttested: true } }];
    const owner = formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '阿岚', contextText: '一起核对账目' });
    assert.match(owner, /先查原件.*原：直接听从安排/);
    assert.match(owner, /适用情境：核对账目/);
    assert.doesNotMatch(owner, /阿岚公开承诺今后先查原件|再次核对底稿|第 [23] 轮/);
    const [stored] = normalizeGrowth(growth);
    assert.equal(stored.trigger, '账目出现矛盾');
    assert.deepEqual([stored.sourceRound, stored.support.sourceRound], [3, 2]);
    const observer = formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey: '旁人', contextText: '核对账目', sceneCharacters: ['阿岚'] });
    assert.equal(observer, '');
});


test('残留顾虑及其片段不通过第三方可见行为、公开原因或支持来源泄露', () => {
    const proposal = fact('她说愿意重新合作', { key: '信任', dimension: 'relationship', target: '师父',
        state: '愿意重新合作', turningPoint: true, residue: '仍怀疑账外有钱', behavior: '账外有钱', publicReason: '账外有钱' });
    const growth = update([], proposal, 1, proposal.evidence + '。账外有钱。');
    assert.equal(growth[0].behavior, undefined);
    assert.equal(growth[0].publicReason, undefined);
    const options = { name: '阿岚', primaryKey: '师父', sceneCharacters: ['阿岚', '师父'] };
    assert.equal(formatGrowthRecall({ growth }, {}, options), '');
    assert.match(formatGrowthRecall({ growth }, {}, { ...options, primaryKey: '阿岚' }), /仍怀疑账外有钱/);
    const observed = update([], { ...proposal, trigger: '商谈合作', turningPoint: false, residue: undefined, behavior: '账外有钱' }, 1,
        proposal.evidence + '。账外有钱。');
    const confirmed = update(observed, { ...proposal, evidence: '次日她再次同意同行', turningPoint: false,
        trigger: '受邀一同出发', behavior: undefined, publicReason: undefined }, 2);
    assert.equal(confirmed[0].phase, 'stable');
    assert.equal(formatGrowthRecall({ growth: confirmed }, {}, options), '');
});

test('前态只给本人，公开核验标记不能使本人以外的角色读到其他判断', () => {
    const publicPoint = fact('阿岚公开说今后先查原件', { turningPoint: true });
    const privateBefore = fact('她心中决定暂缓签字', { state: '暂缓签字', turningPoint: true });
    const publicBefore = fact('阿岚公开宣布暂缓签字', { state: '暂缓签字', turningPoint: true });
    const recall = (growth, primaryKey = '旁人') => formatGrowthRecall({ growth }, {}, { name: '阿岚', primaryKey });
    const privateChain = update(update([], privateBefore, 1), publicPoint, 2);
    assert.equal(isPublicGrowth(privateChain[0]), true);
    assert.equal(isPublicGrowth(privateChain[0].history[0]), false);
    assert.equal(recall(privateChain), '');
    assert.doesNotMatch(recall(privateChain), /暂缓签字|原：/);
    assert.match(recall(privateChain, '阿岚'), /原：暂缓签字/);
    const publicChain = update(update([], publicBefore, 1), publicPoint, 2);
    assert.equal(isPublicGrowth(publicChain[0].history[0]), true);
    assert.match(recall(publicChain, '阿岚'), /原：暂缓签字/);
    assert.equal(recall(publicChain), '');
    const unsupportedBefore = update([], { ...publicPoint, before: '打算销毁账簿' }, 3);
    assert.doesNotMatch(recall(unsupportedBefore), /打算销毁账簿|原：/);
    assert.match(recall(unsupportedBefore, '阿岚'), /原：打算销毁账簿/);
});

test('roleplayKeys 只给明确选择的角色私密成长访问权，不因在场自动授权', () => {
    const growth = update([], fact('她心中决定暂缓签字', { state: '暂缓签字', turningPoint: true }), 1);
    const base = { name: '阿岚', primaryKey: '用户', sceneCharacters: ['阿岚'], includeGrowthIdentity: true };
    assert.equal(formatGrowthRecall({ growth }, {}, base), '');
    for (const roleplayKeys of [['阿岚'], new Set(['阿岚'])]) {
        assert.match(formatGrowthRecall({ growth }, {}, { ...base, roleplayKeys }), /暂缓签字.*更新标识/);
    }
    assert.equal(formatGrowthRecall({ growth }, {}, { ...base, roleplayKeys: ['其他人'] }), '');
});

test('暂态的确认期限可配置，尚未稳定时不写入演绎和时间线，档案和备份保留', () => {
    const tentative = update([], { ...first, behavior: '逐页核对' }, 1);
    const wavering = update(update([], original, 1), { ...first, behavior: '逐页核对' }, 2);
    for (const growth of [tentative, wavering]) {
        const before = structuredClone(growth);
        const sourceRound = growth[0].signal?.sourceRound || growth[0].sourceRound;
        const options = { name: '阿岚', primaryKey: '阿岚', sceneCharacters: ['阿岚'], currentRound: sourceRound + 30 };
        const signal = growth[0].signal || growth[0];
        assert.equal(isStaleGrowth(signal, sourceRound + 30), false);
        assert.equal(isStaleGrowth(signal, sourceRound + 31), true);
        assert.doesNotMatch(formatGrowthRecall({ growth }, {}, options), /先查原件|逐页核对/);
        const expired = formatGrowthRecall({ growth }, {}, { ...options, currentRound: sourceRound + 31 });
        assert.doesNotMatch(expired, /先查原件|逐页核对/);
        if (growth[0].signal) assert.match(expired, /直接听从安排/);
        else assert.equal(expired, '');
        assert.equal(isStaleGrowth(signal, sourceRound + 31, 0), false);
        assert.equal(isStaleGrowth(signal, sourceRound + 2, 1), true);
        assert.match(formatCharacterGrowth({ growth })[0].state, /暂态/);
        assert.deepEqual(formatGrowthTimeline({ growth }).map(row => row.state), growth[0].signal ? [original.state] : []);
        assert.deepEqual(growth, before);
        const memory = createEmptyMemoryData();
        memory.stateLedger = changes(growth);
        assert.deepEqual(restore(memory).stateLedger.characters.阿岚.growth, before);
    }
});

test('过期迹象不能充当独立佐证，新的迹象仍可继续建立稳定状态', () => {
    for (const baseline of [[], update([], original, 1)]) {
        const firstRound = baseline.length ? 2 : 1;
        const initial = update(baseline, first, firstRound);
        assert.equal(update(initial, second, firstRound + 30)[0].phase, 'stable');
        const lateRound = firstRound + 31;
        const renewed = update(initial, second, lateRound);
        const signal = renewed[0].signal || renewed[0];
        assert.equal(signal.phase, 'tentative');
        assert.equal(signal.sourceRound, lateRound);
        assert.equal(signal.trigger, second.trigger);
        assert.equal(signal.evidence, undefined);
        assert.equal(renewed[0].support, undefined);
        if (baseline.length) assert.equal(renewed[0].state, original.state);
        const confirmed = update(renewed, fact('她专程向档案员索取原始凭据', { trigger: '核实档案记录' }), lateRound + 1);
        assert.equal(confirmed[0].phase, 'stable');
        assert.equal(confirmed[0].support.sourceRound, lateRound);
        assert.deepEqual(initial, update(baseline, first, firstRound));
    }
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
