import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, DEFAULT_SETTINGS, buildChatMessageFingerprint, retrieveRelevantArchivedMemories, buildInjectedMemoryPrompt } from '../memory-engine.js';
import { bindCoreHistory, buildChatHistoryReplacement, buildHistoryCoverage } from '../history-builder.js';
import { applyFactChanges, getActiveFacts, editFact, deleteFact } from '../long-term-memory.js';

function fixture(count = 8) {
    const memory = createEmptyMemoryData(), fullChat = [];
    for (let round = 1; round <= count; round++) {
        const date = '2026.1.' + String(round).padStart(2, '0');
        fullChat.push({ is_user: true, name: '旅人', mes: date + ' 玩家原文' }, { is_user: false, name: '守卫', mes: date + ' 角色原文' });
        const entry = { id: 'round-' + round, level: 0, roundRange: String(round), startMessageId: round * 2 - 2, endMessageId: round * 2 - 1,
            text: date + ' 剧情摘要', keywords: ['铜钥匙'], postStateSnapshot: { time: date, characters: {}, todosAndPromises: [] } };
        memory.archivePool.push(entry);
    }
    memory.levels[0] = memory.archivePool.slice(-3);
    memory.levels[1] = [{ id: 'phase-1', level: 1, roundRange: '1-5', startMessageId: 0, endMessageId: 9, text: '2026.1.01 至 2026.1.05 阶段剧情' }];
    memory.lastProcessedRound = count; memory.lastProcessedMessageId = count * 2 - 1;
    memory.stateLedger = { time: '2026.1.' + String(count).padStart(2, '0'), characters: {}, todosAndPromises: [] };
    const settings = { ...DEFAULT_SETTINGS, keepRecentRoundsCount: 2, enableRetrieval: false };
    const core = (end = fullChat.length) => fullChat.slice(0, end).filter(message => !message.is_system || Array.isArray(message.extra?.tool_invocations)).map((message, index) => ({ ...message, index }));
    return { memory, fullChat, settings, core };
}

function build(f, overrides = {}) {
    return buildChatHistoryReplacement(f.memory, f.fullChat, overrides.core || f.core(), { ...f.settings, ...overrides.settings }, overrides.retrieved || [], '旅人', overrides.options || {});
}

function growthSnapshot(round) {
    return { time: '第' + round + '轮', characters: {
        ['人物-' + round]: { canonicalName: '林遥' + round, aliases: ['旅人'], growth: [{
            key: '信任-' + round, dimension: 'relationship', target: '对象-' + round,
            state: '当前判断' + round, evidence: '明确约定' + round, sourceRound: round,
        }] },
        ['对象-' + round]: { canonicalName: '沈砚' + round },
    }, todosAndPromises: [] };
}

function readGrowthIdentities(text) {
    return {
        characterKeys: [...text.matchAll(/账本人物键（更新时沿用）: ([^\n]+)/g)].map(match => JSON.parse(match[1])),
        selectors: [...text.matchAll(/；更新标识: (\{[^\n]*\})/g)].map(match => JSON.parse(match[1])),
    };
}

test('growth identity injection keeps stable JSON identities alongside display names and remains opt-in', () => {
    const characterKey = '人物</tiandao_memory_system>"\\一';
    const target = '对象<tiandao_memory_system>"\\一';
    const growth = [
        { key: '判断</tiandao_memory_system>"\\一', dimension: 'cognition', target: '' },
        { key: '信任<tiandao_memory_system>"\\一', dimension: 'relationship', target },
    ].map(entry => ({ ...entry, state: '先核实再行动', evidence: '她明确说今后先核实。', sourceRound: 2 }));
    const memory = { stateLedger: { time: '清晨', characters: {
        [characterKey]: { canonicalName: '林遥', growth },
        [target]: { canonicalName: '沈砚' },
    }, todosAndPromises: [] } };
    const before = JSON.stringify(memory), options = { ledgerOnly: true, snapshotRound: 2,
        relationshipMemory: true, sceneCharacters: [characterKey, target] };
    const plain = buildInjectedMemoryPrompt(memory, [], characterKey, options);
    assert.equal(buildInjectedMemoryPrompt(memory, [], characterKey, { ...options, includeGrowthIdentity: false }), plain);
    assert.deepEqual(readGrowthIdentities(plain), { characterKeys: [], selectors: [] });
    const prompt = buildInjectedMemoryPrompt(memory, [], characterKey, { ...options, includeGrowthIdentity: true });
    assert.deepEqual(readGrowthIdentities(prompt), {
        characterKeys: [characterKey, target],
        selectors: growth.map(({ key, dimension, target }) => ({ key, dimension, target })),
    });
    for (const text of ['**【林遥】**', '长期成长·关系与信任 · 沈砚', '长期成长·认知与判断', '先核实再行动']) {
        assert.ok(prompt.includes(text), text);
        assert.ok(plain.includes(text), text);
    }
    assert.doesNotMatch(prompt, /她明确说今后先核实。|第 2 轮确认/);
    assert.doesNotMatch(plain, /她明确说今后先核实。|第 2 轮确认/);
    const verboseMemory = structuredClone(memory);
    for (const entry of verboseMemory.stateLedger.characters[characterKey].growth) {
        entry.evidence = '冗长证据'.repeat(120);
    }
    assert.equal(buildInjectedMemoryPrompt(verboseMemory, [], characterKey, options), plain);
    assert.equal(buildInjectedMemoryPrompt(verboseMemory, [], characterKey, { ...options, includeGrowthIdentity: true }), prompt);
    for (const entry of verboseMemory.stateLedger.characters[characterKey].growth) entry.sourceRound = 999;
    assert.doesNotMatch(buildInjectedMemoryPrompt(verboseMemory, [], characterKey, options), /先核实再行动/);
    for (const match of prompt.matchAll(/(?:账本人物键（更新时沿用）: |；更新标识: )([^\n]+)/g)) {
        assert.doesNotMatch(match[1], /[<>]/);
    }
    assert.equal((prompt.match(/<tiandao_memory_system>/g) || []).length, 1);
    assert.equal((prompt.match(/<\/tiandao_memory_system>/g) || []).length, 1);
    assert.equal(JSON.stringify(memory), before);
});

test('legacy growth and its selector remain private to the owner and honor the relationship switch', () => {
    const ledger = growthSnapshot(1);
    const owner = ledger.characters['人物-1'], target = ledger.characters['对象-1'];
    owner.aliases.push('同名者');
    target.aliases = ['同名者'];
    const judgment = { key: '核实线索', dimension: 'cognition', target: '' };
    owner.growth.push({ ...judgment, state: '查过原件再决定', evidence: '要求查阅原件' });
    const relation = { key: '信任-1', dimension: 'relationship', target: '对象-1' };
    const memory = { stateLedger: ledger };
    const before = structuredClone(memory);
    for (const viewer of ['人物-1', '林遥1', '旅人', '沈砚1', '', '未登记者', '同名者']) {
        const self = ['人物-1', '林遥1', '旅人'].includes(viewer);
        for (const includeGrowthIdentity of [false, true]) {
            const options = { ledgerOnly: true, includeGrowthIdentity, sceneCharacters: ['对象-1'] };
            const prompt = buildInjectedMemoryPrompt(memory, [], viewer, { ...options, relationshipMemory: true });
            if (self) {
                assert.match(prompt, /长期成长·认知与判断: 查过原件再决定/);
                assert.match(prompt, /长期成长·关系与信任 · 沈砚1: 当前判断1/);
                const disabled = buildInjectedMemoryPrompt(memory, [], viewer, { ...options, relationshipMemory: false });
                assert.match(disabled, /查过原件再决定/);
                assert.doesNotMatch(disabled, /长期成长·关系与信任|当前判断1|明确约定1|信任-1/);
            } else assert.doesNotMatch(prompt, /查过原件再决定|长期成长·关系与信任|当前判断1|明确约定1|信任-1/);
            const { characterKeys, selectors } = readGrowthIdentities(prompt);
            assert.deepEqual(characterKeys.sort(), includeGrowthIdentity ? ['人物-1', '对象-1'] : []);
            assert.deepEqual(selectors, includeGrowthIdentity && self ? [relation, judgment] : []);
        }
    }
    assert.deepEqual(memory, before);
});

for (const generationType of ['normal', 'swipe', 'continue']) {
    test('growth identities follow the surviving snapshot without future identities during ' + generationType, () => {
        const f = fixture(3);
        for (const [index, entry] of f.memory.archivePool.entries()) entry.postStateSnapshot = growthSnapshot(index + 1);
        f.memory.stateLedger = structuredClone(f.memory.archivePool.at(-1).postStateSnapshot);
        if (generationType === 'normal') f.fullChat.push({ is_user: true, mes: '当前问题' });
        const before = JSON.stringify(f.memory);
        const core = f.core(f.fullChat.length - (generationType === 'swipe' ? 1 : 0));
        const plan = build(f, { core, settings: { stateUpdateMode: 'main_response', relationshipMemory: true,
            autoHideOldMessages: false }, options: { generationType } });
        const expectedRound = generationType === 'normal' ? 3 : 2;
        const ledgerIndex = plan.messages.findIndex(message => message.extra?.suwei_kind === 'ledger');
        const ledger = plan.messages[ledgerIndex];
        const protocol = plan.messages.find(message => message.extra?.suwei_kind === 'state_protocol');
        assert.equal(ledger.extra.suwei_source_round, expectedRound);
        assert.equal(protocol.extra.suwei_source_round, expectedRound);
        assert.ok(protocol.mes.includes('"baseRound":' + expectedRound));
        assert.deepEqual(readGrowthIdentities(ledger.mes), {
            characterKeys: ['人物-' + expectedRound, '对象-' + expectedRound],
            selectors: [{ key: '信任-' + expectedRound, dimension: 'relationship', target: '对象-' + expectedRound }],
        });
        for (const round of [1, 2, 3].filter(round => round !== expectedRound)) {
            for (const prefix of ['人物-', '对象-', '信任-', '林遥', '沈砚']) assert.ok(!plan.text.includes(prefix + round), prefix + round);
        }
        const sourceIndex = plan.messages.findIndex(message => message.mes === f.fullChat[expectedRound * 2 - 1].mes);
        const newerIndex = plan.messages.findIndex(message => message.mes === f.fullChat[expectedRound * 2].mes);
        assert.ok(sourceIndex >= 0 && sourceIndex < ledgerIndex);
        assert.ok(ledgerIndex < newerIndex);
        if (generationType === 'continue') {
            assert.equal(plan.messages.at(-1).mes, f.fullChat.at(-1).mes);
            assert.ok(plan.messages.indexOf(protocol) < plan.messages.length - 1);
        } else {
            assert.equal(plan.messages.at(-1), protocol);
        }
        if (generationType === 'swipe') assert.ok(!plan.messages.some(message => message.mes === f.fullChat.at(-1).mes));
        assert.equal(JSON.stringify(f.memory), before);
    });
}

test('growth identities and state protocol share the same mode and generation gate', () => {
    const f = fixture(3);
    for (const [index, entry] of f.memory.archivePool.entries()) entry.postStateSnapshot = growthSnapshot(index + 1);
    f.memory.stateLedger = structuredClone(f.memory.archivePool.at(-1).postStateSnapshot);
    for (const stateUpdateMode of ['main_response', 'with_summary', 'independent', undefined, 'invalid']) {
        for (const generationType of [undefined, 'normal', 'swipe', 'continue', 'regenerate', 'quiet', 'impersonate']) {
            const label = String(stateUpdateMode) + '/' + String(generationType);
            const expected = stateUpdateMode === 'main_response' && !['quiet', 'impersonate'].includes(generationType);
            const plan = build(f, { core: f.core(f.fullChat.length - (generationType === 'swipe' ? 1 : 0)),
                settings: { stateUpdateMode, relationshipMemory: true }, options: { generationType } });
            const ledger = plan.messages.find(message => message.extra?.suwei_kind === 'ledger');
            const identities = readGrowthIdentities(ledger.mes);
            assert.equal(identities.characterKeys.length > 0, expected, label);
            assert.equal(identities.selectors.length > 0, expected, label);
            assert.equal(plan.messages.some(message => message.extra?.suwei_kind === 'state_protocol'), expected, label);
            for (const message of plan.messages.filter(message => message.extra?.suwei_kind !== 'ledger')) {
                assert.deepEqual(readGrowthIdentities(message.mes), { characterKeys: [], selectors: [] }, label);
            }
        }
    }
});

test('growth context keeps eight public cleaned messages and up to 1000 characters per message', () => {
    const f = fixture(5);
    const growth = [{ key: '核验', dimension: 'cognition', state: '私下要求核实账目', evidence: '她说要查原件',
        phase: 'stable', turningPoint: true, sourceRound: 1, situation: '账簿', behavior: '逐页核对' }];
    for (const entry of f.memory.archivePool) entry.postStateSnapshot = { characters: { 旅人: {}, 阿岚: { growth } }, todosAndPromises: [] };
    f.memory.stateLedger = structuredClone(f.memory.archivePool.at(-1).postStateSnapshot);
    for (const message of f.fullChat) message.mes = '雨停了。';
    f.fullChat[2].mes = '<story>她拿出账簿。' + '说明'.repeat(300) + '</story>';
    const options = { settings: { sceneMemory: true, autoHideOldMessages: false, targetContentTags: 'story' },
        options: { roleplayNames: ['阿岚'] } };
    const ledgerText = () => build(f, options).messages.find(message => message.extra?.suwei_kind === 'ledger').mes;
    assert.match(ledgerText(), /逐页核对/);
    for (const mes of ['<private><story>账簿</story></private>雨停了。', '<story><thinking>账簿</thinking>雨停了。</story>',
        '<story><reasoning>账簿</reasoning>雨停了。</story>', '<story><suwei_state>账簿</suwei_state>雨停了。</story>',
        '<story>账簿' + '说明'.repeat(600) + '</story>']) {
        f.fullChat[2].mes = mes;
        assert.doesNotMatch(ledgerText(), /逐页核对/, mes.slice(0, 50));
    }
    f.fullChat[2].mes = '账簿'; f.fullChat[2].visibility = 'private';
    assert.doesNotMatch(ledgerText(), /逐页核对/);
    delete f.fullChat[2].visibility;
    f.fullChat[2].mes = '雨停了。'; f.fullChat[0].mes = '账簿';
    assert.doesNotMatch(ledgerText(), /逐页核对/);
});

test('growth expiry uses the current narrative round independently of the old snapshot round', () => {
    const f = fixture(35);
    f.memory.archivePool[0].postStateSnapshot = { characters: { 旅人: { growth: [{ key: '核验', dimension: 'cognition',
        state: '要求先查原件', evidence: '她说先查原件', phase: 'tentative', sourceRound: 1 }] } }, todosAndPromises: [] };
    f.memory.archivePool = f.memory.archivePool.slice(0, 1);
    f.memory.levels[0] = f.memory.archivePool;
    f.memory.stateLedger = structuredClone(f.memory.archivePool[0].postStateSnapshot);
    f.memory.lastProcessedRound = 1; f.memory.lastProcessedMessageId = 1;
    const ledger = build(f, { settings: { autoHideOldMessages: false } }).messages.find(message => message.extra?.suwei_kind === 'ledger');
    assert.equal(ledger.extra.suwei_source_round, 1);
    assert.doesNotMatch(ledger.mes, /要求先查原件/);
});

test('history forwards exact roleplay owner names to growth recall', () => {
    const f = fixture(1);
    f.memory.archivePool[0].postStateSnapshot = { characters: { 旅人: {}, 人物键: { canonicalName: '阿岚', growth: [{
        key: '信任', dimension: 'relationship', target: '旅人', state: '私下愿意托付', evidence: '仅本人知道的判断',
    }] } }, todosAndPromises: [] };
    f.memory.stateLedger = structuredClone(f.memory.archivePool[0].postStateSnapshot);
    const ledger = options => build(f, { settings: { relationshipMemory: true }, options })
        .messages.find(message => message.extra?.suwei_kind === 'ledger').mes;
    assert.doesNotMatch(ledger({}), /私下愿意托付/);
    assert.match(ledger({ roleplayNames: ['人物键'] }), /私下愿意托付/);
    assert.match(ledger({ roleplayNames: ['阿岚'] }), /私下愿意托付/);
});

test('history replaces old raw dialogue in order, without changing source messages', () => {
    const f = fixture();
    f.fullChat.push({ is_user: true, name: '旅人', mes: '2026.1.09 当前问题' });
    const before = JSON.stringify(f.fullChat), plan = build(f);
    assert.equal(plan.rawStart, 12);
    assert.equal(JSON.stringify(f.fullChat), before);
    assert.doesNotMatch(plan.text, /2026\.1\.01 玩家原文/);
    const order = ['2026.1.01 至 2026.1.05', '2026.1.06 剧情摘要', '2026.1.07 玩家原文', '2026.1.08 角色原文', '归档故事时间', '2026.1.09 当前问题'].map(text => plan.text.indexOf(text));
    assert.ok(order.every(position => position >= 0));
    assert.deepEqual(order, order.slice().sort((a, b) => a - b));
    assert.equal(plan.messages.at(-1).mes, '2026.1.09 当前问题');
    assert.equal(plan.messages[0].extra.type, 'narrator');
});

test('an unarchived gap stays raw even if a later cursor exists', () => {
    const f = fixture();
    f.memory.archivePool = f.memory.archivePool.filter(item => item.roundRange !== '3');
    f.memory.levels[1] = []; // No valid higher-level summary covers this gap.
    const plan = build(f);
    assert.equal(plan.rawStart, 4);
    assert.match(plan.text, /2026\.1\.03 玩家原文/);
    assert.match(plan.text, /2026\.1\.08 角色原文/);
});

test('a grouped L0 is never split by the recent-raw boundary', () => {
    const f = fixture();
    const grouped = { ...f.memory.archivePool[4], id: 'group', roundRange: '5-8', startMessageId: 8, endMessageId: 15, text: '四轮合并剧情' };
    f.memory.archivePool.splice(4, 4, grouped); f.memory.levels[0] = [grouped];
    f.memory.levels[1] = [];
    const plan = build(f);
    assert.equal(plan.rawStart, 8);
    assert.match(plan.text, /2026\.1\.05 玩家原文/);
    assert.doesNotMatch(plan.text, /四轮合并剧情/);
});

test('swipe excludes the discarded reply and its future state snapshot', () => {
    const f = fixture();
    const plan = build(f, { core: f.core(f.fullChat.length - 1) });
    assert.equal(plan.messages.at(-1).is_user, true);
    assert.equal(plan.messages.at(-1).mes, '2026.1.08 玩家原文');
    assert.doesNotMatch(plan.text, /2026\.1\.08 角色原文/);
    assert.match(plan.text, /归档故事时间\*\*: 2026\.1\.07/);
});

test('continue keeps the exact processed assistant and media/tool metadata', () => {
    const f = fixture(), core = f.core();
    const last = core.at(-1);
    last.mes = '宿主正则处理后的正文';
    last.extra = { media: [{ type: 'image', url: '/image.png' }], tool_invocations: [{ id: 'call-1', name: 'lookup' }], reasoning_signature: 'signature' };
    const plan = build(f, { core, options: { generationType: "continue" } });
    assert.equal(plan.messages.at(-1), last);
    assert.equal(plan.messages.find(message => message === last), last);
    assert.deepEqual(last.extra.media, [{ type: 'image', url: '/image.png' }]);
    assert.equal(plan.messages.filter(message => message.mes === last.mes).length, 1);
});

test('native hidden messages remain excluded, while index mapping preserves the newest user', () => {
    const f = fixture();
    f.fullChat[2].is_system = true;
    f.fullChat.push({ is_user: true, mes: '当前新问题' });
    const plan = build(f);
    assert.equal(plan.messages.at(-1).mes, '当前新问题');
    assert.ok(!plan.messages.some(message => message.mes === f.fullChat[2].mes));
});

test('messages inserted by another interceptor survive without source indexes', () => {
    const f = fixture(), core = f.core();
    const synthetic = { name: '其他扩展', is_user: false, mes: '工具提供的额外上下文' };
    core.splice(13, 0, synthetic);
    const plan = build(f, { core });
    assert.ok(plan.messages.includes(synthetic));
    assert.ok(plan.messages.indexOf(synthetic) > plan.messages.findIndex(message => message.mes === f.fullChat[12].mes));
});

test('a new chat retains every original message without placeholder history', () => {
    const f = fixture(); f.memory = createEmptyMemoryData();
    const plan = build(f);
    assert.equal(plan.memoryMessages, 0);
    assert.equal(plan.messages.length, f.fullChat.length);
});

test('pinned and recalled details return to their source era exactly once', () => {
    const f = fixture();
    f.memory.archivePool[1].pinned = true;
    const recalled = f.memory.archivePool[2];
    const plan = build(f, { retrieved: [recalled, f.memory.archivePool[1]], options: { retrievalDetails: [{ id: recalled.id, reason: '关键词：铜钥匙' }] } });
    const order = ['2026.1.01 至 2026.1.05 阶段剧情', '2026.1.02 剧情摘要', '2026.1.03 剧情摘要', '2026.1.06 剧情摘要', '2026.1.07 玩家原文'].map(text => plan.text.indexOf(text));
    assert.ok(order.every(position => position >= 0));
    assert.deepEqual(order, order.slice().sort((a,b) => a-b));
    assert.equal(plan.text.split(recalled.text).length - 1, 1);
    assert.equal(plan.retrieval.find(item => item.id === recalled.id).reason, '关键词：铜钥匙');
});

test('fixed memories inside recent raw dialogue are inserted at their own round', () => {
    const f = fixture(); f.memory.archivePool[6].pinned = true;
    const plan = build(f);
    assert.ok(plan.text.indexOf('2026.1.07 角色原文') < plan.text.indexOf('2026.1.07 剧情摘要'));
    assert.ok(plan.text.indexOf('2026.1.07 剧情摘要') < plan.text.indexOf('2026.1.08 玩家原文'));
});

test('preview reports the raw/memory token split and covered rounds', () => {
    const f = fixture();
    f.fullChat.push({ is_user: true, name: '旅人', mes: '2026.1.09 当前问题' });
    const plan = build(f);
    assert.equal(plan.coveredRounds, 6);
    assert.ok(plan.rawTokens > 0);
    assert.ok(plan.memoryTokens > 0);
    assert.ok(Math.abs(plan.rawTokens + plan.memoryTokens - plan.tokens) <= 2);
});

test('long selected summaries are not cut to a fixed prompt budget', () => {
    const f = fixture();
    f.memory.levels[1][0].text = '必须完整保留的历史细节'.repeat(900) + '【末尾事实】';
    const plan = build(f);
    assert.ok(plan.tokens > 5000);
    assert.match(plan.text, /【末尾事实】/);
    assert.match(plan.text, /2026\.1\.08 角色原文/);
});

test('adaptive budget may omit an oversized history summary only by restoring its source turns', () => {
    const f = fixture();
    f.memory.levels[1][0].text = '古早阶段事实'.repeat(900);
    const plan = build(f, { options: { contextSize: 1024 } });
    assert.equal(plan.budget.source, 'host contextSize');
    assert.ok(plan.omitted.some(item => item.kind === 'history'));
    assert.equal(plan.rawStart, 0);
    assert.equal(plan.coveredRounds, 0);
    for (const message of f.fullChat) assert.ok(plan.messages.some(item => item.mes === message.mes), message.mes);
    assert.match(plan.fallback, /预算省略历史摘要/);
});

test('budget restoration reinserts plugin-hidden source messages missing from the host core copy', () => {
    const f = fixture();
    f.memory.levels[1][0].text = '古早阶段事实'.repeat(900);
    const coverage = buildHistoryCoverage(f.memory, f.fullChat, f.settings);
    const hidden = [...coverage.hiddenIndexes];
    assert.ok(hidden.length > 0);
    const core = f.core().filter(message => message.index >= coverage.rawStart);
    const bound = bindCoreHistory(core, f.fullChat);
    const rawFallback = hidden.map(sourceIndex => ({ sourceIndex, message: { ...f.fullChat[sourceIndex],
        extra: { ...f.fullChat[sourceIndex].extra, tiandao_hidden: true } } }));
    const plan = build(f, { core, options: { contextSize: 1024, generationEnd: f.fullChat.length - 1, bound, rawFallback } });
    assert.equal(plan.rawStart, 0);
    for (const sourceIndex of hidden) {
        assert.ok(plan.restoredRawIndexes.includes(sourceIndex));
        assert.ok(plan.messages.some(message => message.mes === f.fullChat[sourceIndex].mes));
    }
});

test('disabling historical replacement keeps all raw dialogue and source-positioned ledger', () => {
    const f = fixture(); const plan = build(f, { settings: { autoHideOldMessages: false } });
    assert.equal(plan.rawStart, 0);
    assert.equal(plan.rawMessages, f.fullChat.length);
    assert.doesNotMatch(plan.text, /阶段剧情/);
    assert.ok(plan.text.indexOf('归档故事时间') > plan.text.indexOf('2026.1.08 角色原文'));
});

test('binding uses original object identity and processed-core indexes', () => {
    const f = fixture(), processed = f.core();
    processed[3].mes = '处理后文本';
    const bound = bindCoreHistory(processed, f.fullChat);
    assert.equal(bound[3].sourceIndex, 3);
    assert.equal(bindCoreHistory([f.fullChat[5]], f.fullChat)[0].sourceIndex, 5);
});

test('binding resolves unique metadata before a stale index and falls back when metadata is ambiguous', () => {
    const f = fixture(3);
    const sharedExtra = { marker: true };
    f.fullChat[0].extra = sharedExtra;
    assert.equal(bindCoreHistory([{ ...f.fullChat[0], index: 2, extra: sharedExtra }], f.fullChat)[0].sourceIndex, 0);

    f.fullChat[2].extra = sharedExtra;
    assert.equal(bindCoreHistory([{ ...f.fullChat[0], index: 2, extra: sharedExtra }], f.fullChat)[0].sourceIndex, 2);

    f.fullChat[4].send_date = '2026-01-03T00:00:00Z';
    f.fullChat[4].name = '旅人';
    assert.equal(bindCoreHistory([{ ...f.fullChat[4], index: 0, extra: undefined }], f.fullChat)[0].sourceIndex, 4);
});

test('text fallback binds repeated messages in visible order', () => {
    const fullChat = [
        { is_user: true, mes: '重复内容' },
        { is_user: false, mes: '角色回复' },
        { is_user: true, mes: '重复内容' },
    ];
    const coreChat = [{ is_user: true, mes: '重复内容' }, { is_user: true, mes: '重复内容' }];
    assert.deepEqual(bindCoreHistory(coreChat, fullChat).map(item => item.sourceIndex), [0, 2]);
});

test('cached fingerprints still detect edits beyond the first 120 characters', () => {
    const chat = [{ is_user: false, mes: 'a'.repeat(2000) + 'old' }];
    const first = buildChatMessageFingerprint(chat);
    assert.deepEqual(buildChatMessageFingerprint(chat), first);
    chat[0].mes = 'a'.repeat(2000) + 'new';
    assert.notDeepEqual(buildChatMessageFingerprint(chat), first);
    const edited = buildChatMessageFingerprint(chat); chat[0].is_system = true;
    assert.notDeepEqual(buildChatMessageFingerprint(chat), edited);
});

test('retrieval expands known character aliases and explains its matches', async () => {
    const f = fixture(); f.memory.levels[0] = [];
    f.memory.stateLedger.characters = { 林遥: { aliases: ['小林'], location: '城门' } };
    f.memory.archivePool[0].text = '林遥借走铜钥匙。'; f.memory.archivePool[0].keywords = ['林遥'];
    const details = [];
    const selected = await retrieveRelevantArchivedMemories({ enableRetrieval: true, retrievalTopK: 2 }, f.memory, '小林去哪里了？', { skipNormalize: true, focusQuery: '小林去哪里了？', details });
    assert.equal(selected[0].id, 'round-1');
    assert.match(details[0].reason, /人物别名：林遥/);
});

test('retrieval prioritizes the latest user question and removes exact duplicate text', async () => {
    const f = fixture(); f.memory.levels[0] = [];
    f.memory.archivePool[0].text = '铜钥匙藏在码头。'; f.memory.archivePool[0].keywords = ['铜钥匙'];
    f.memory.archivePool[1].text = '铜钥匙藏在码头。'; f.memory.archivePool[1].keywords = ['铜钥匙'];
    f.memory.archivePool[2].text = '月光洒在山林。'; f.memory.archivePool[2].keywords = ['月光', '山林'];
    const selected = await retrieveRelevantArchivedMemories({ enableRetrieval: true, retrievalTopK: 3 }, f.memory, '月光山林'.repeat(100), { skipNormalize: true, focusQuery: '铜钥匙呢？' });
    assert.equal(selected.filter(item => item.text === '铜钥匙藏在码头。').length, 1);
    assert.ok(!selected.some(item => item.id === 'round-3'));
});


test('recalling one detail per old phase never explodes a 368-round history into L0', () => {
    const f = fixture(368);
    f.memory.levels[1] = [{ id: 'p251', roundRange: '251-275', text: '中期阶段' }];
    f.memory.levels[2] = [{ id: 'p301', roundRange: '301-360', text: '后期阶段' }];
    f.memory.levels[3] = [
        { id: 'p1', roundRange: '1-125', text: '最早阶段' },
        { id: 'p126', roundRange: '126-250', text: '第二阶段' },
    ];
    f.memory.levels[1].push({ id: 'p276', roundRange: '276-300', text: '衔接阶段' });
    const recalled = [f.memory.archivePool[29], f.memory.archivePool[279], f.memory.archivePool[363]];
    const plan = build(f, { retrieved: recalled });
    for (const text of ['最早阶段', '第二阶段', '中期阶段', '衔接阶段', '后期阶段']) {
        assert.equal(plan.text.split(text).length - 1, 1);
    }
    assert.equal(plan.text.split('剧情摘要').length - 1, 8); // 361-366 plus two old hits
    assert.doesNotMatch(plan.text, /第 1 轮\]|第 2 轮\]/);
    assert.match(plan.text, /第 30 轮/);
    assert.match(plan.text, /第 280 轮/);
    assert.equal(plan.rawStart, 732);
});

test('a phase cannot hide raw dialogue across a known L0 gap', () => {
    const f = fixture();
    f.memory.archivePool = f.memory.archivePool.filter(item => item.roundRange !== '3');
    const plan = build(f);
    assert.equal(plan.rawStart, 4);
    assert.doesNotMatch(plan.text, /阶段剧情/);
    assert.match(plan.text, /2026\.1\.03 玩家原文/);
    assert.match(plan.text, /2026\.1\.08 角色原文/);
});

test('overlapping fallback spans use a complete path without losing a round', () => {
    const f = fixture(); f.memory.levels[1] = [];
    const entry = (start,end) => ({ id: start+'-'+end, roundRange: start+'-'+end,
        startMessageId: start*2-2, endMessageId: end*2-1, text: '范围'+start+'至'+end });
    f.memory.archivePool = [entry(1,4), entry(1,3), entry(4,6)];
    const plan = build(f);
    assert.equal(plan.rawStart, 12);
    assert.match(plan.text, /范围1至3/); assert.match(plan.text, /范围4至6/);
    assert.doesNotMatch(plan.text, /范围1至4/);
});

test('far history retains its real starting round and does not mask a missing prefix', () => {
    const f = fixture(); f.memory.levels = {}; f.memory.archivePool = [];
    f.memory.farHistory = { earliestRound: 3, latestRound: 5, text: '只有三到五轮' };
    const plan = build(f);
    assert.equal(plan.rawStart, 0);
    assert.doesNotMatch(plan.text, /只有三到五轮/);
});

test('automatic retrieval does not add a second summary for recent raw dialogue', () => {
    const f = fixture(), recalled = f.memory.archivePool[6];
    const plan = build(f, { retrieved: [recalled] });
    assert.doesNotMatch(plan.text, /2026\.1\.07 剧情摘要/);
    assert.match(plan.text, /2026\.1\.07 角色原文/);
    assert.equal(plan.retrieval.length, 0);
});

test('far history with complete L0 sources keeps chronological order', () => {
    const f = fixture(); f.memory.levels = {};
    f.memory.farHistory = { earliestRound: 3, latestRound: 5, text: '三到五轮远史' };
    const plan = build(f);
    const positions = ['2026.1.01 剧情摘要', '2026.1.02 剧情摘要', '三到五轮远史', '2026.1.06 剧情摘要'].map(text => plan.text.indexOf(text));
    assert.ok(positions.every(position => position >= 0));
    assert.deepEqual(positions, positions.slice().sort((a,b) => a-b));
    assert.equal(plan.rawStart, 12);
});

test('history facts cache observes summary edits in both directions', () => {
    const f = fixture(), phase = f.memory.levels[1][0];
    assert.match(build(f).text, /阶段剧情/);
    phase.text = '张力升腾。';
    assert.doesNotMatch(build(f).text, /阶段剧情|轮阶段总览/);
    assert.match(build(f).text, /2026\.1\.01 剧情摘要/);
    phase.text = '守卫接过铜钥匙。';
    assert.match(build(f).text, /轮阶段总览\] 守卫接过铜钥匙/);
    assert.doesNotMatch(build(f).text, /2026\.1\.01 剧情摘要/);
});

test('overlapping phase candidates preserve each hidden round exactly once', () => {
    let seed = 391;
    const random = limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; };
    for (let sample = 0; sample < 60; sample++) {
        const f = fixture(40), before = JSON.stringify(f.fullChat);
        f.memory.levels = { 0: [], 1: [], 2: [], 3: [] };
        f.memory.archivePool = f.memory.archivePool.filter(() => random(8) !== 0);
        for (let index = 0; index < 18; index++) {
            const start = 1 + random(35), end = Math.min(40, start + random(15));
            const level = 1 + random(3);
            f.memory.levels[level].push({ id: 'candidate-'+index, level, roundRange: start+'-'+end, text: '保留的剧情事实'+index });
        }
        const plan = build(f);
        const coverage = new Map();
        for (const match of plan.text.matchAll(/• \[第 (\d+)(?:-(\d+))? 轮(?:阶段总览)?\]/g)) {
            for (let round = Number(match[1]); round <= Number(match[2] || match[1]); round++) coverage.set(round, (coverage.get(round) || 0) + 1);
        }
        const hiddenRounds = plan.rawStart / 2;
        for (let round = 1; round <= hiddenRounds; round++) assert.equal(coverage.get(round), 1, 'covered round '+round+' in sample '+sample);
        assert.equal(coverage.size, hiddenRounds);
        assert.equal(plan.rawMessages, f.fullChat.length - plan.rawStart);
        assert.equal(JSON.stringify(f.fullChat), before);
    }
});

for (const completed of [6, 7, 8, 9]) {
    test('round-' + completed + ' dialogue overrides an explicitly dated round-5 ledger snapshot', () => {
        const f = fixture(completed);
        f.memory.archivePool = f.memory.archivePool.filter(item => Number(item.roundRange) <= 5);
        f.memory.levels[0] = f.memory.archivePool;
        f.memory.lastProcessedRound = 5;
        f.memory.lastProcessedMessageId = 9;
        f.memory.stateLedger = { time: '第5轮清晨', characters: { 旅人: {
            location: '旧营地', wear: '黑外套', inventory: ['铜钥匙'], removedItemsLock: ['银戒指（已摘下）'],
        } }, todosAndPromises: [] };
        f.fullChat[10].mes = '我脱下黑外套，交出铜钥匙，离开旧营地。';
        f.fullChat[11].mes = '旅人已到新码头，重新戴上银戒指。';
        const before = JSON.stringify(f.memory), plan = build(f, { settings: { l0RoundsPerSummary: 5 } });
        const ledgerIndex = plan.messages.findIndex(message => message.extra?.suwei_kind === 'ledger');
        assert.ok(ledgerIndex >= 0);
        const ledger = plan.messages[ledgerIndex];
        assert.equal(ledger.extra.suwei_source_round, 5);
        assert.match(ledger.mes, /状态同步截至\*\*: 第 5 轮结束/);
        assert.match(ledger.mes, /后文明确重戴即可解除/);
        assert.doesNotMatch(ledger.mes, /最高事实基准|当前地点|当前穿戴/);
        for (const fact of ['我脱下黑外套，交出铜钥匙，离开旧营地。', '旅人已到新码头，重新戴上银戒指。']) {
            assert.ok(plan.messages.findIndex(message => message.mes === fact) > ledgerIndex, fact);
        }
        assert.equal(plan.messages.at(-1).mes, f.fullChat.at(-1).mes);
        assert.equal(JSON.stringify(f.memory), before);
    });
}

for (const defect of ['none', 'gap', 'endpoint', 'swipe']) {
    test('301–325 L1 source validation: ' + defect, () => {
        const f = fixture(328);
        f.settings.keepRecentRoundsCount = 3;
        f.memory.levels[1] = [{ id: 'L1-301', level: 1, roundRange: '301-325', startMessageId: 600, endMessageId: 649, text: '已验证的301至325阶段' }];
        if (defect === 'gap') f.memory.archivePool = f.memory.archivePool.filter(item => item.roundRange !== '310');
        if (defect === 'endpoint') f.memory.levels[1][0].endMessageId = 651;
        const plan = build(f, defect === 'swipe' ? { core: f.core(649) } : {});
        if (defect === 'none') {
            assert.match(plan.text, /已验证的301至325阶段/);
            assert.equal(plan.text.split('已验证的301至325阶段').length - 1, 1);
            assert.equal(plan.rawStart, 650);
        } else {
            assert.doesNotMatch(plan.text, /已验证的301至325阶段/);
            if (defect === 'gap') assert.equal(plan.rawStart, 618);
        }
    });
}

test('empty and entirely foreign core histories cannot inject discarded future facts', () => {
    const f = fixture();
    f.memory.levels[1][0].text = '未来不可用阶段';
    for (const core of [[], [{ is_user: false, mes: '其他扩展消息' }]]) {
        const plan = build(f, { core });
        assert.equal(plan.generationEnd, -1);
        assert.equal(plan.coveredRounds, 0);
        assert.doesNotMatch(plan.text, /未来不可用阶段|2026\.1\.08/);
    }
});

test('long-term facts inject independently of summaries, raw retrieval and auto-hide', () => {
    const f = fixture(2); f.memory = createEmptyMemoryData();
    applyFactChanges(f.memory, [{ op: 'add', text: '守卫把铜钥匙交给旅人。', subjects: ['守卫'], storyTime: '第一日' }],
        { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'source-1' });
    const facts = getActiveFacts(f.memory);
    for (const autoHideOldMessages of [false, true]) {
        const before = JSON.stringify(f.memory);
        const plan = build(f, { settings: { longTermMemory: true, enableRetrieval: false, vectorRawMemory: false, autoHideOldMessages }, options: { facts: [...facts, ...facts] } });
        assert.equal(plan.coveredRounds, 0);
        assert.equal(plan.rawMessages, 4);
        assert.equal(plan.injections.filter(item => item.kind === 'facts').length, 1);
        assert.ok(plan.retrieval.some(item => item.reason.startsWith('长期事实')));
        assert.equal(plan.text.split('守卫把铜钥匙交给旅人。').length - 1, 1);
        assert.match(plan.text, /第一日/);
        assert.equal(plan.messages.at(-1).mes, f.fullChat.at(-1).mes);
        assert.equal(JSON.stringify(f.memory), before);
    }
    assert.ok(!build(f, { options: { facts } }).injections.some(item => item.kind === 'facts'));
});

test('fact injection rejects private, stale and discarded-future revisions', () => {
    const f = fixture(2), source = { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'one' };
    applyFactChanges(f.memory, [{ op: 'add', text: '旧钥匙在城门。' }, { op: 'add', text: '秘密口令', visibility: 'private' }], source);
    const old = getActiveFacts(f.memory), id = old[0].id;
    applyFactChanges(f.memory, [{ op: 'update', id, text: '钥匙已移到码头。' }], { ...source, roundRange: '2', startMessageId: 2, endMessageId: 3, signature: 'two' });
    const current = getActiveFacts(f.memory);
    const settings = { longTermMemory: true, autoHideOldMessages: false };
    const latest = build(f, { settings, options: { facts: [...old, ...current] } });
    assert.match(latest.text, /钥匙已移到码头。/);
    assert.doesNotMatch(latest.text, /旧钥匙在城门。|秘密口令/);
    const swipe = build(f, { settings, core: f.core(3), options: { facts: [...old, ...current] } });
    assert.match(swipe.text, /旧钥匙在城门。/);
    assert.doesNotMatch(swipe.text, /钥匙已移到码头。|秘密口令/);
});

for (const restriction of ['private', 'delete']) {
    test(`historical injection rejects cached public facts after a later manual ${restriction}`, () => {
        const f = fixture(3);
        f.memory = createEmptyMemoryData();
        applyFactChanges(f.memory, [{ op: 'add', text: '禁止历史注入的旧口令' }],
            { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'original' });
        const cached = getActiveFacts(f.memory);
        f.memory.lastProcessedMessageId = 5;
        f.memory.lastProcessedRound = 3;
        if (restriction === 'private') editFact(f.memory, cached[0].id, { visibility: 'private' });
        else deleteFact(f.memory, cached[0].id);
        const plan = build(f, { settings: { longTermMemory: true }, core: f.core(5),
            options: { facts: cached, generationType: 'swipe' } });
        assert.equal(plan.generationEnd, 4);
        assert.doesNotMatch(plan.text, /禁止历史注入的旧口令/);
        assert.ok(!plan.injections.some(item => item.kind === 'facts'));
    });
}

test('far-history segments are selected independently and only selected segment text is rendered', () => {
    const f = fixture(); f.memory.levels = {};
    f.memory.farHistory = { text: '过期兼容文本', earliestRound: 1, latestRound: 999, segments: [
        { earliestRound: 1, latestRound: 2, text: '第一段：旅人取得旧钥匙。' },
        { earliestRound: 3, latestRound: 5, text: '第二段：旅人来到新城。' },
        { earliestRound: 6, latestRound: 8, text: '跨入原文的第三段。' },
    ] };
    const before = structuredClone(f.memory), plan = build(f);
    assert.match(plan.text, /第一段：旅人取得旧钥匙。/);
    assert.match(plan.text, /第二段：旅人来到新城。/);
    assert.doesNotMatch(plan.text, /过期兼容文本|跨入原文的第三段/);
    assert.match(plan.text, /2026\.1\.06 剧情摘要/);
    assert.equal(plan.rawStart, 12);
    assert.deepEqual(f.memory, before);
});

test('a source gap invalidates only its whole far segment and preserves raw dialogue at the first uncovered round', () => {
    const f = fixture(); f.memory.levels = {};
    f.memory.farHistory = { segments: [
        { earliestRound: 1, latestRound: 2, text: '有效前段：旅人拿到钥匙。' },
        { earliestRound: 3, latestRound: 5, text: '缺档段绝不可见。' },
        { earliestRound: 6, latestRound: 6, text: '后段不能跨越缺档。' },
    ] };
    f.memory.archivePool = f.memory.archivePool.filter(item => item.roundRange !== '4');
    const plan = build(f);
    assert.match(plan.text, /有效前段/);
    assert.doesNotMatch(plan.text, /缺档段绝不可见|后段不能跨越/);
    assert.equal(plan.rawStart, 6);
    assert.match(plan.text, /2026\.1\.04 玩家原文/);
});

test('noncontiguous far segments keep chronological fallback summaries between them', () => {
    const f = fixture(); f.memory.levels = {};
    f.memory.farHistory = { segments: [
        { earliestRound: 1, latestRound: 2, text: '前段确认事实。' },
        { earliestRound: 5, latestRound: 6, text: '后段确认事实。' },
    ] };
    const plan = build(f);
    const positions = ['前段确认事实。', '2026.1.03 剧情摘要', '2026.1.04 剧情摘要', '后段确认事实。']
        .map(text => plan.text.indexOf(text));
    assert.ok(positions.every(position => position >= 0));
    assert.deepEqual(positions, positions.slice().sort((a, b) => a - b));
    assert.equal(plan.rawStart, 12);
});

test('far segment endpoint mismatch and rollback do not render rejected or future segments', () => {
    for (const defect of ['endpoint', 'rollback']) {
        const f = fixture(); f.memory.levels = {};
        f.memory.farHistory = { segments: [
            { earliestRound: 1, latestRound: 2, text: '有效首段：旅人取得船票。' },
            { earliestRound: 3, latestRound: 5, text: '不可用后段：旅人登船。' },
        ] };
        if (defect === 'endpoint') f.memory.archivePool[3].startMessageId = 5;
        const plan = build(f, defect === 'rollback' ? { core: f.core(8) } : {});
        assert.match(plan.text, /有效首段/);
        assert.doesNotMatch(plan.text, /不可用后段/);
    }
});

test('malformed far segments fail closed without rendering stale compatibility text', () => {
    const f = fixture(); f.memory.levels = {};
    f.memory.farHistory = { text: '不可信兼容缓存', earliestRound: 1, latestRound: 6,
        segments: [{ earliestRound: 1, latestRound: 2, text: '片段事实' }, { earliestRound: 2, latestRound: 6, text: '重叠片段' }] };
    const plan = build(f);
    assert.doesNotMatch(plan.text, /不可信兼容缓存|片段事实|重叠片段/);
    assert.match(plan.text, /2026\.1\.01 剧情摘要/);
});

test('a grouped L0 validated against full turns is still never cropped into the raw window', () => {
    const f = fixture();
    f.memory.archivePool.splice(4, 4, { id: 'g', level: 0, roundRange: '5-8', startMessageId: 8, endMessageId: 15, text: '完整分组不能裁切' });
    f.memory.levels[1] = [];
    const plan = build(f);
    assert.equal(plan.rawStart, 8);
    assert.doesNotMatch(plan.text, /完整分组不能裁切/);
    assert.equal(plan.retainedRounds, 4);
    assert.match(plan.fallback, /分组/);
});
