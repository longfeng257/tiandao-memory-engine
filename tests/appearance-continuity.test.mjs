import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeCharacterAppearance, normalizeCharacterItems, mergeStateLedger, applyStateChanges, formatWearText, formatRemovedItem,
    createEmptyMemoryData, normalizeMemoryData, recordStateLedger, getStateLedgerCursor,
    getStateLedgerAtMessage, rollbackMemoryFromMessageIndex, resolveStateLedgerAfterEntry,
    buildInjectedMemoryPrompt, buildNarrativeStoryView, summarizeSingleTurn, DEFAULT_SETTINGS,
    extractStateChanges, captureLatestL0StateStorage, stampLatestL0StateSnapshot, restoreLatestL0StateStorage,
} from '../memory-engine.js';
import { buildStateUpdateInstruction, readMainResponseState } from '../state-protocol.js';

const patch = (characters, baseRound = 0) => ({ version: 1, baseRound, changes: { characters } });
const settings = { ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test',
    enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0 };
const initial = () => mergeStateLedger({}, { characters: {
    林舟: { aliases: ['阿舟'], wear: '白衬衫、黑色长裤', bodyStatus: '手腕有勒痕；脚踝疼痛', statusAndAction: '整理信件', inventory: ['铜钥匙'] },
    许宁: { wear: '蓝外套', bodyStatus: '手背有擦伤', statusAndAction: '在院中浇花' },
} }, 1);
const appearance = info => normalizeCharacterAppearance(info);
const advance = (memory, round, characters) => recordStateLedger(memory, { endMessageId: round * 2 - 1, roundNumber: round },
    applyStateChanges(memory.stateLedger, patch(characters, getStateLedgerCursor(memory).round), round));
const reload = memory => normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
const legacyMemory = (live, withDelta) => {
    const first = { characters: { 林舟: { wear: '赤裸（手腕有勒痕）', statusAndAction: '站在门边' } } };
    const latest = withDelta ? { characters: { 林舟: { wear: '白衬衫（脚踝疼痛）', statusAndAction: '坐在桌旁' } } } : first;
    const delta = { t: 'o', v: { characters: { t: 'o', v: { 林舟: { t: 'o', v: {
        wear: { t: 'v', v: latest.characters.林舟.wear }, statusAndAction: { t: 'v', v: latest.characters.林舟.statusAndAction },
    } } } } } };
    const memory = createEmptyMemoryData();
    memory.stateLedger = structuredClone(latest);
    memory.lastProcessedRound = withDelta ? 2 : 1;
    memory.lastProcessedMessageId = memory.lastProcessedRound * 2 - 1;
    if (live) memory.stateSync = { version: 1, base: { endMessageId: 1, round: 1, ledger: first }, entries: withDelta
        ? [{ endMessageId: 3, round: 2, postStateDelta: delta }] : [], lastError: null };
    else {
        const entries = [{ id: 'legacy-1', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1,
            text: '十月十四日，林舟站在门边。', postStateSnapshot: first }];
        if (withDelta) entries.push({ id: 'legacy-2', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3,
            text: '十月十四日，林舟坐在桌旁。', postStateDelta: delta });
        memory.archivePool = entries; memory.levels[0] = entries;
    }
    return reload(memory);
};

// These tests use fictional data and stub completions; no chat or API credentials are read.
test('legacy bodily notes split from wear and action once without changing garment attributes or source data', () => {
    const source = { wear: '赤裸（手腕处有勒痕）', statusAndAction: '手腕处有勒痕；站在门边' };
    const before = JSON.stringify(source);
    const result = appearance(source);
    assert.deepEqual(result, { bodyStatus: '手腕处有勒痕', statusAndAction: '站在门边', wear: '赤裸' });
    assert.equal(JSON.stringify(source), before);
    assert.deepEqual(appearance(result), result);
    assert.deepEqual(appearance({ wear: '衬衫（编号1，红色纽扣，左袖破损，手腕有勒痕）' }), {
        bodyStatus: '手腕有勒痕', statusAndAction: '', wear: '衬衫（编号1，红色纽扣，左袖破损）',
    });
    assert.equal(appearance({ wear: '红袍（衣袖有血痕）' }).wear, '红袍（衣袖有血痕）');
    assert.deepEqual(appearance({ wear: '白衬衫；左前臂擦伤', statusAndAction: '右手腕有勒痕；站在门边' }), {
        bodyStatus: '左前臂擦伤；右手腕有勒痕', statusAndAction: '站在门边', wear: '白衬衫',
    });
});

test('bodily actions remain actions with omitted, empty or explicit body results', () => {
    for (const statusAndAction of ['清洗手臂伤口', '检查手腕勒痕', '包扎手臂伤口', '手臂伤口正在清洗']) {
        for (const body of [{}, { bodyStatus: '' }, { bodyStatus: '手臂有伤口' }]) {
            const source = { ...body, statusAndAction, wear: '白衬衫' }, before = structuredClone(source);
            const normalized = appearance(source);
            assert.equal(normalized.statusAndAction, statusAndAction);
            assert.equal(normalized.bodyStatus, body.bodyStatus || '');
            assert.deepEqual(appearance(normalized), normalized);
            assert.deepEqual(source, before);
        }
    }
    assert.deepEqual(appearance({ statusAndAction: '手腕处有勒痕；清洗手臂伤口', wear: '白衬衫' }), {
        bodyStatus: '手腕处有勒痕', statusAndAction: '清洗手臂伤口', wear: '白衬衫',
    });
    assert.deepEqual(appearance({ statusAndAction: '站在门边（检查手腕勒痕）', wear: '赤裸（脚踝疼痛）' }), {
        bodyStatus: '脚踝疼痛', statusAndAction: '站在门边（检查手腕勒痕）', wear: '赤裸',
    });
});

test('an explicit body result overrides residual legacy notes, including an explicit empty result', () => {
    const source = { wear: '赤裸（手腕处有勒痕）', statusAndAction: '手腕处有勒痕；站在门边' };
    assert.equal(appearance({ ...source, bodyStatus: '脚踝疼痛' }).bodyStatus, '脚踝疼痛');
    const cleared = appearance({ ...source, bodyStatus: '' });
    assert.deepEqual(cleared, { bodyStatus: '', statusAndAction: '站在门边', wear: '赤裸' });
    assert.deepEqual(appearance(cleared), cleared);
});

test('current body and action clauses deduplicate exactly while uncertain or recurring injuries survive', () => {
    assert.equal(appearance({ bodyStatus: '手腕有勒痕；手腕有勒痕；脚踝疼痛', statusAndAction: '整理信件；整理信件' }).bodyStatus,
        '手腕有勒痕；脚踝疼痛');
    assert.equal(appearance({ statusAndAction: '整理信件；整理信件' }).statusAndAction, '整理信件');
    assert.equal(appearance({ bodyStatus: '手腕处的勒痕已经完全消退；脚踝疼痛' }).bodyStatus, '脚踝疼痛');
    for (const bodyStatus of ['伤口没有完全愈合', '伤口尚未完全愈合', '伤口已经愈合但又裂开', '勒痕正在逐渐消退',
        '伤口已经愈合且脚踝疼痛', '医生希望伤口完全愈合', '手腕勒痕消退后又出现红肿']) {
        assert.equal(appearance({ bodyStatus }).bodyStatus, bodyStatus);
    }
});

test('wear keeps only the latest unambiguous item state while colors, numbers and quoted punctuation stay distinct', () => {
    assert.equal(appearance({ wear: '白衬衫、白衬衫（领口解开）、黑裤、黑裤' }).wear, '白衬衫（领口解开）、黑裤');
    assert.equal(appearance({ wear: '戴着眼镜（编号1）、眼镜（编号1）、眼镜（编号10）' }).wear, '眼镜（编号1）、眼镜（编号10）');
    const distinct = '戒指（编号1，红宝石）、戒指（编号2，红宝石）、戒指（编号1，蓝宝石）';
    assert.equal(appearance({ wear: distinct }).wear, distinct);
    const quotes = '外套（印有“甲，乙”的徽记）、黑裤';
    assert.equal(appearance({ wear: quotes }).wear, quotes);
    assert.equal(appearance({ wear: '白衬衫、黑外套（已脱下放在椅背）' }).wear, '白衬衫');
    assert.equal(appearance({ wear: '白衬衫（大衣仍挂在门侧）、黑裤' }).wear, '白衬衫（大衣仍挂在门侧）、黑裤');
    assert.equal(appearance({ wear: '白衬衫仍在身上' }).wear, '白衬衫仍在身上');
});

test('detachable garment properties are not completed removal actions', () => {
    for (const wear of ['黑色可拆卸内胆冲锋衣、长裤', '黑色可脱卸内胆冲锋衣、长裤']) {
        assert.equal(appearance({ wear }).wear, wear);
        assert.deepEqual(normalizeCharacterItems({ wear, inventory: [wear.split('、')[0], '铜钥匙'] }).inventory, ['铜钥匙']);
    }
    for (const wear of ['黑色冲锋衣已卸下、长裤', '黑色冲锋衣（已脱下）、长裤']) {
        assert.equal(appearance({ wear }).wear, '长裤');
    }
});

test('unfastened buttons and slip-on shoe names remain worn while explicit removals are cleared', () => {
    for (const wear of ['白衬衫（未系扣）、黑裤', '白衬衫（未系好纽扣）、黑裤', '黑色不系带皮鞋、黑裤']) {
        assert.equal(appearance({ wear }).wear, wear);
        assert.deepEqual(appearance(appearance({ wear })), appearance({ wear }));
    }
    for (const wear of ['黑色皮带（未系）、黑裤', '白衬衫（已脱下）、黑裤']) {
        assert.equal(appearance({ wear }).wear, '黑裤');
    }
});

for (const mode of ['full', 'incremental']) {
    const update = mode === 'full'
        ? (ledger, characters, round) => mergeStateLedger(ledger, { characters }, round)
        : (ledger, characters, round) => applyStateChanges(ledger, patch(characters), round);

    test(mode + ' current fields replace, clear and preserve omitted facts across aliases and reload', () => {
        let ledger = initial();
        const other = structuredClone(ledger.characters.许宁);
        ledger = update(ledger, { 阿舟: { bodyStatus: '脚踝疼痛', statusAndAction: '坐在桌旁', wear: '白衬衫、黑裤、白衬衫' } }, 2);
        assert.equal(ledger.characters.林舟.bodyStatus, '脚踝疼痛');
        assert.equal(ledger.characters.林舟.statusAndAction, '坐在桌旁');
        assert.equal(ledger.characters.林舟.wear, '白衬衫、黑裤');
        ledger = update(ledger, { 林舟: { location: '书房' } }, 3);
        assert.equal(ledger.characters.林舟.bodyStatus, '脚踝疼痛');
        assert.equal(ledger.characters.林舟.statusAndAction, '坐在桌旁');
        assert.deepEqual(ledger.characters.许宁, other);
        ledger = update(ledger, { 林舟: { bodyStatus: '', statusAndAction: '', wear: '' } }, 4);
        const memory = createEmptyMemoryData(); memory.stateLedger = ledger;
        const loaded = reload(memory);
        assert.deepEqual(appearance(loaded.stateLedger.characters.林舟), { bodyStatus: '', statusAndAction: '', wear: '' });
        const prompt = buildInjectedMemoryPrompt(loaded), view = buildNarrativeStoryView(loaded);
        for (const text of [prompt, view]) {
            assert.doesNotMatch(text, /勒痕|脚踝疼痛|整理信件|坐在桌旁/);
            assert.match(text, /当前行动: 无持续行动/);
            assert.match(text, /身体状态: 未记录/);
        }
    });

    test(mode + ' keeps injury care actions and detachable garments through updates and reloads', () => {
        const coat = '黑色可拆卸内胆冲锋衣';
        for (const statusAndAction of ['清洗手臂伤口', '检查手腕勒痕', '包扎手臂伤口']) {
            for (const body of [{}, { bodyStatus: '' }, { bodyStatus: '手臂有伤口' }]) {
                const ledger = update(initial(), { 林舟: { ...body, statusAndAction, wear: coat + '、白衬衫、黑色长裤' } }, 2);
                const memory = createEmptyMemoryData(); memory.stateLedger = ledger;
                const loaded = reload(reload(memory));
                const info = loaded.stateLedger.characters.林舟;
                assert.equal(info.statusAndAction, statusAndAction);
                assert.equal(info.bodyStatus, body.bodyStatus ?? initial().characters.林舟.bodyStatus);
                assert.equal(info.wear, coat + '、白衬衫、黑色长裤');
                assert.ok(buildInjectedMemoryPrompt(loaded).includes(statusAndAction));
            }
        }
        const previous = initial();
        previous.characters.林舟.removedItemsLock = [coat + '（已脱下）', '戒指（已摘下）'];
        const rewear = update(previous, { 林舟: { wear: coat + '、白衬衫、黑色长裤' } }, 2);
        assert.equal(rewear.characters.林舟.wear, coat + '、白衬衫、黑色长裤');
        assert.deepEqual(rewear.characters.林舟.removedItemsLock, ['戒指（已摘下）']);
    });

    test(mode + ' unfastened clothing reloads, deduplicates inventory and unlocks re-worn items', () => {
        for (const [item, worn] of [['白衬衫', '白衬衫（未系扣）'], ['黑色不系带皮鞋', '黑色不系带皮鞋']]) {
            const previous = mergeStateLedger({}, { characters: { 林舟: { wear: '黑色长裤',
                removedItemsLock: [item + '（已脱下）', '戒指（已摘下）'] } } }, 1);
            const ledger = update(previous, { 林舟: { wear: worn + '、黑色长裤' } }, 2);
            const memory = createEmptyMemoryData(); memory.stateLedger = ledger;
            const info = reload(reload(memory)).stateLedger.characters.林舟;
            assert.equal(info.wear, worn + '、黑色长裤');
            assert.deepEqual(info.removedItemsLock, ['戒指（已摘下）']);
            assert.deepEqual(normalizeCharacterItems({ ...info, inventory: [item, '铜钥匙'] }).inventory, ['铜钥匙']);
        }
    });

    test(mode + ' malformed current state fails atomically after an otherwise valid actor change', () => {
        const ledger = initial(), before = JSON.stringify(ledger);
        for (const field of ['bodyStatus', 'statusAndAction', 'wear']) for (const value of [null, [], 0, false, {}]) {
            assert.throws(() => update(ledger, { 许宁: { location: '门口' }, 林舟: { [field]: value } }, 2), /字段类型无效/);
            assert.equal(JSON.stringify(ledger), before);
        }
    });
}

test('an explicit removal strips stale wear even if the model omits wear, and exact re-wear unlocks it once', () => {
    let ledger = initial();
    ledger = applyStateChanges(ledger, patch({ 林舟: { removedItemsLockAdd: ['白衬衫（已脱下放在椅背）'] } }), 2);
    assert.equal(ledger.characters.林舟.wear, '黑色长裤');
    ledger = applyStateChanges(ledger, patch({ 林舟: { removedItemsLockAdd: ['白衬衫（已脱下挂在衣架）'] } }), 3);
    assert.deepEqual(ledger.characters.林舟.removedItemsLock, ['白衬衫（已脱下挂在衣架）']);
    ledger = applyStateChanges(ledger, patch({ 林舟: { wear: '白衬衫、黑色长裤' } }), 4);
    assert.equal(ledger.characters.林舟.wear, '白衬衫、黑色长裤');
    assert.deepEqual(ledger.characters.林舟.removedItemsLock, []);
    ledger = applyStateChanges(ledger, patch({ 林舟: { inventoryAdd: ['白衬衫（穿在身上）', '铜钥匙（放在口袋）'] } }), 5);
    assert.deepEqual(ledger.characters.林舟.inventory, ['铜钥匙（放在口袋）']);
});

test('removal respects item attributes and refuses to guess an ambiguous bare name', () => {
    const wear = '戒指（编号1，红宝石）、戒指（编号2，红宝石）、戒指（编号1，蓝宝石）';
    assert.equal(appearance({ wear, removedItemsLock: ['戒指（已摘下）'] }).wear, wear);
    assert.equal(appearance({ wear, removedItemsLock: ['戒指（编号1，红宝石，已摘下）'] }).wear,
        '戒指（编号2，红宝石）、戒指（编号1，蓝宝石）');
    assert.deepEqual(normalizeCharacterItems({ wear, inventory: ['铜钥匙', '戒指（编号2，红宝石）', '戒指（编号3，红宝石）'] }).inventory,
        ['铜钥匙', '戒指（编号3，红宝石）']);
});

test('same-response alias updates keep the final explicit re-wear and bodily result', () => {
    const ledger = applyStateChanges(initial(), patch({
        林舟: { removedItemsLockAdd: ['白衬衫（已脱下）'], bodyStatus: '脚踝疼痛' },
        阿舟: { wear: '白衬衫、黑色长裤', removedItemsLockRemove: ['白衬衫'], bodyStatus: '' },
    }), 2);
    assert.equal(ledger.characters.林舟.bodyStatus, '');
    assert.equal(ledger.characters.林舟.wear, '白衬衫、黑色长裤');
    assert.deepEqual(ledger.characters.林舟.removedItemsLock, []);
});

test('clears survive live delta and keyframe reloads, and swiping restores only the correct earlier injury', () => {
    let memory = createEmptyMemoryData(); memory.stateLedger = initial();
    for (let round = 1; round <= 22; round++) advance(memory, round, { 林舟: round === 20
        ? { bodyStatus: '手腕疼痛', statusAndAction: '清点物品' }
        : round === 21 ? { bodyStatus: '', statusAndAction: '', wear: '' } : { location: '房间' + round } });
    memory = reload(memory);
    assert.ok(memory.stateSync.entries[19].postStateSnapshot);
    assert.ok(memory.stateSync.entries[20].postStateDelta);
    assert.equal(memory.stateLedger.characters.林舟.bodyStatus, '');
    assert.equal(getStateLedgerAtMessage(memory, 39).ledger.characters.林舟.bodyStatus, '手腕疼痛');
    rollbackMemoryFromMessageIndex(memory, 40);
    assert.equal(memory.stateLedger.characters.林舟.bodyStatus, '手腕疼痛');
    advance(memory, 21, { 林舟: { bodyStatus: '脚踝疼痛', statusAndAction: '走向门口' } });
    assert.equal(reload(memory).stateLedger.characters.林舟.bodyStatus, '脚踝疼痛');
    assert.doesNotMatch(buildInjectedMemoryPrompt(memory), /清点物品|手腕疼痛/);
});

test('archived clears survive snapshot and delta round-trips while rollback restores the surviving state', async t => {
    let round = 0;
    const requests = [];
    const changes = [
        { bodyStatus: '手腕有勒痕；脚踝疼痛', statusAndAction: '整理信件', wear: '白衬衫、黑裤' },
        { bodyStatus: '脚踝疼痛', statusAndAction: '坐在桌旁' },
        { bodyStatus: '', statusAndAction: '', wear: '' },
    ];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '十月十四日，林舟完成当天的事务。', keywords: ['林舟'],
            stateLedger: { characters: { 林舟: changes[round] } },
        }) } }] }));
    });
    const memory = createEmptyMemoryData();
    for (round = 0; round < changes.length; round++) await summarizeSingleTurn(settings, memory, {
        roundNumber: round + 1, startMessageId: round * 2, endMessageId: round * 2 + 1,
        dialogueText: '虚构剧情：林舟的伤痕、行动和衣着明确变化。', shouldCommit: () => true,
    });
    const loaded = reload(memory);
    assert.ok(loaded.archivePool[0].postStateSnapshot);
    assert.ok(loaded.archivePool[2].postStateDelta);
    assert.equal(resolveStateLedgerAfterEntry(loaded, loaded.archivePool[2]).characters.林舟.bodyStatus, '');
    rollbackMemoryFromMessageIndex(loaded, 4);
    assert.equal(loaded.stateLedger.characters.林舟.bodyStatus, '脚踝疼痛');
    assert.equal(loaded.stateLedger.characters.林舟.statusAndAction, '坐在桌旁');
    assert.equal(requests.length, 3);
    for (const request of requests) assert.match(request.messages[0].content, /bodyStatus[\s\S]*全部消退时返回空字符串/);
});

for (const live of [false, true]) test('legacy ' + (live ? 'live' : 'archive') + ' deltas split each historical bodily result after replay, not before', () => {
    const memory = createEmptyMemoryData();
    const first = { characters: { 林舟: { wear: '赤裸（手腕有勒痕）', statusAndAction: '站在门边' } } };
    const second = { t: 'o', v: { characters: { t: 'o', v: { 林舟: { t: 'o', v: {
        wear: { t: 'v', v: '白衬衫（脚踝疼痛）' }, statusAndAction: { t: 'v', v: '坐在桌旁' },
    } } } } } };
    if (live) {
        memory.stateLedger = { characters: { 林舟: { wear: '白衬衫（脚踝疼痛）', statusAndAction: '坐在桌旁' } } };
        memory.stateSync = { version: 1, base: { endMessageId: 1, round: 1, ledger: first }, entries: [
            { endMessageId: 3, round: 2, postStateDelta: second },
            { endMessageId: 5, round: 3, postStateDelta: { t: 'o', v: {} } },
        ], lastError: null };
    } else {
        const entries = [
            { id: 'a1', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '虚构事件一', postStateSnapshot: first },
            { id: 'a2', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '虚构事件二', postStateDelta: second },
        ];
        memory.archivePool = entries; memory.levels[0] = entries;
        memory.lastProcessedRound = 2; memory.lastProcessedMessageId = 3;
    }
    const loaded = reload(reload(memory));
    const earlier = live ? getStateLedgerAtMessage(loaded, 1).ledger : resolveStateLedgerAfterEntry(loaded, loaded.archivePool[0]);
    const later = live ? getStateLedgerAtMessage(loaded, 3).ledger : resolveStateLedgerAfterEntry(loaded, loaded.archivePool[1]);
    assert.deepEqual(appearance(earlier.characters.林舟), { bodyStatus: '手腕有勒痕', statusAndAction: '站在门边', wear: '赤裸' });
    assert.deepEqual(appearance(later.characters.林舟), { bodyStatus: '脚踝疼痛', statusAndAction: '坐在桌旁', wear: '白衬衫' });
});

for (const live of [false, true]) for (const withDelta of [false, true]) {
    test((live ? 'live' : 'archive') + ' new writes preserve migrated body state after legacy ' + (withDelta ? 'deltas' : 'keyframes'), async t => {
        let memory = legacyMemory(live, withDelta);
        const startRound = withDelta ? 2 : 1;
        const expected = withDelta ? '脚踝疼痛' : '手腕有勒痕';
        const legacy = live ? memory.stateSync.base.ledger : memory.archivePool[0].postStateSnapshot;
        assert.equal(Object.hasOwn(legacy.characters.林舟, 'bodyStatus'), false);
        const requests = [];
        let nextChange;
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            requests.push(JSON.parse(options.body));
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
                l0_summary: '十月十四日，林舟完成了当天的整理。', keywords: ['林舟'],
                stateLedger: { characters: { 林舟: nextChange } },
            }) } }] }));
        });
        const write = async (round, change) => {
            if (live) advance(memory, round, { 林舟: change });
            else {
                nextChange = change;
                await summarizeSingleTurn({ ...settings, mergeChunkSize: 20 }, memory, {
                    roundNumber: round, startMessageId: round * 2 - 2, endMessageId: round * 2 - 1,
                    dialogueText: '虚构剧情：林舟更新了当前衣着或身体状态。', shouldCommit: () => true,
                });
            }
        };
        const stateAt = (value, round) => live ? getStateLedgerAtMessage(value, round * 2 - 1).ledger
            : resolveStateLedgerAfterEntry(value, value.archivePool.find(item => item.roundRange === String(round)));
        const writeRound = startRound + 1;
        await write(writeRound, { wear: '蓝外套、黑裤' });
        const written = live ? memory.stateSync.entries.at(-1) : memory.archivePool.at(-1);
        assert.deepEqual(written.postStateDelta.v.characters.v.林舟.v.bodyStatus, { t: 'v', v: expected });
        assert.equal(memory.stateLedger.characters.林舟.bodyStatus, expected);
        await write(writeRound + 1, { location: '院子', locationEvidence: '林舟走进院子。' });
        memory = reload(reload(memory));
        assert.equal(stateAt(memory, 1).characters.林舟.bodyStatus, '手腕有勒痕');
        if (withDelta) assert.equal(stateAt(memory, 2).characters.林舟.bodyStatus, '脚踝疼痛');
        assert.equal(stateAt(memory, writeRound).characters.林舟.bodyStatus, expected);
        assert.equal(stateAt(memory, writeRound).characters.林舟.wear, '蓝外套、黑裤');
        const back = reload(memory);
        rollbackMemoryFromMessageIndex(back, (writeRound + 1) * 2 - 2);
        assert.equal(back.stateLedger.characters.林舟.bodyStatus, expected);
        assert.equal(back.stateLedger.characters.林舟.wear, '蓝外套、黑裤');
        rollbackMemoryFromMessageIndex(back, writeRound * 2 - 2);
        assert.equal(back.stateLedger.characters.林舟.bodyStatus, expected);
        assert.equal(back.stateLedger.characters.林舟.wear, withDelta ? '白衬衫' : '赤裸');
        await write(writeRound + 2, { bodyStatus: '' });
        const cleared = live ? memory.stateSync.entries.at(-1) : memory.archivePool.at(-1);
        assert.deepEqual(cleared.postStateDelta.v.characters.v.林舟.v.bodyStatus, { t: 'v', v: '' });
        await write(writeRound + 3, { statusAndAction: '检查手腕勒痕' });
        memory = reload(reload(memory));
        assert.equal(memory.stateLedger.characters.林舟.bodyStatus, '');
        assert.equal(stateAt(memory, writeRound + 2).characters.林舟.bodyStatus, '');
        rollbackMemoryFromMessageIndex(memory, (writeRound + 3) * 2 - 2);
        assert.equal(memory.stateLedger.characters.林舟.bodyStatus, '');
        if (!live) assert.equal(requests.length, 4);
    });
}

test('a failed manual save restores the previous storage chain after a current-state clear', () => {
    const memory = createEmptyMemoryData(); memory.stateLedger = initial();
    advance(memory, 1, { 林舟: { bodyStatus: '手腕疼痛' } });
    const capture = captureLatestL0StateStorage(memory), old = structuredClone(memory.stateLedger);
    memory.stateLedger = applyStateChanges(old, patch({ 林舟: { bodyStatus: '' } }), 1);
    stampLatestL0StateSnapshot(memory);
    assert.equal(getStateLedgerAtMessage(memory, 1).ledger.characters.林舟.bodyStatus, '');
    memory.stateLedger = old; restoreLatestL0StateStorage(capture);
    assert.equal(getStateLedgerAtMessage(reload(memory), 1).ledger.characters.林舟.bodyStatus, '手腕疼痛');
});

test('legacy clothing uses colon labels only at presentation boundaries', async t => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = initial();
    const person = memory.stateLedger.characters.林舟;
    person.wear = '白衬衫（袖口卷起，领口敞开）、黑裤(裤脚沾泥)';
    person.removedItemsLock = ['外套（毛呢）（已脱下）', '眼镜(放在桌上)(已摘下)', '围巾：交给许宁（已脱下/摘下）'];
    const before = structuredClone(memory.stateLedger);
    const wear = '白衬衫：袖口卷起，领口敞开、黑裤：裤脚沾泥';
    assert.equal(formatWearText(person.wear), wear);
    assert.equal(formatWearText(wear), wear);
    assert.equal(formatRemovedItem('戒指（已摘下）'), '戒指：已摘下');
    assert.equal(formatRemovedItem('围巾'), '围巾');
    assert.equal(formatRemovedItem('“甲：乙”徽章（编号1）：由许宁保管'), '“甲：乙”徽章：编号1，由许宁保管');
    const outputs = [buildInjectedMemoryPrompt(memory), buildNarrativeStoryView(memory)];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const [system, user] = JSON.parse(options.body).messages;
        assert.match(system.content, /衣服名：介绍/);
        outputs.push(user.content);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(patch({}, 1)) } }] }));
    });
    await extractStateChanges(settings, memory.stateLedger, { roundNumber: 2, dialogueText: '林舟等候。' }, { baseRound: 1 });
    assert.equal(outputs.length, 3);
    for (const output of outputs) {
        for (const label of [wear, '外套：毛呢', '眼镜：放在桌上', '围巾：交给许宁']) assert.ok(output.includes(label), label);
        assert.doesNotMatch(output, /（已脱下|\(已摘下|外套（毛呢）/);
    }
    assert.match(buildStateUpdateInstruction(1, true), /衣服名：介绍/);
    assert.deepEqual(memory.stateLedger, before);
});

test('a colon description can re-wear the exact legacy garment without unlocking a different material', () => {
    const ledger = initial();
    ledger.characters.林舟.removedItemsLock = ['围巾（羊绒）（已脱下）', '围巾（真丝）（已脱下）'];
    const next = applyStateChanges(ledger, patch({ 林舟: { wear: '白衬衫、黑色长裤、围巾：羊绒' } }), 2);
    assert.deepEqual(next.characters.林舟.removedItemsLock, ['围巾（真丝）（已脱下）']);
    assert.equal(next.characters.林舟.wear, '白衬衫、黑色长裤、围巾：羊绒');
});

test('colon descriptions never unlock a mentioned accessory or leave detached fragments after removal', () => {
    const ledger = initial();
    const locks = ['徽章编号1：放在盒里', '红色戒指：已摘下', '眼镜（编号1，已摘下）', '眼镜（编号10，已摘下）'];
    ledger.characters.林舟.removedItemsLock = locks;
    const wear = '白衬衫：印有红色戒指，袖口卷起、黑色长裤、徽章编号10：别在胸前、深红色戒指：戴在指尖、眼镜：编号10，戴在鼻梁上';
    const next = applyStateChanges(ledger, patch({ 林舟: { wear } }), 2);
    assert.deepEqual(next.characters.林舟.removedItemsLock, locks.slice(0, 3));
    assert.equal(next.characters.林舟.wear, wear);
    const removed = applyStateChanges(next, patch({ 林舟: { removedItemsLockAdd: ['白衬衫：搭在椅背'] } }), 3);
    assert.equal(removed.characters.林舟.wear, wear.slice(wear.indexOf('、') + 1));
    const updated = applyStateChanges(removed, patch({ 林舟: { removedItemsLockAdd: ['白衬衫：由许宁保管'] } }), 4);
    assert.deepEqual(updated.characters.林舟.removedItemsLock, [...locks.slice(0, 3), '白衬衫：由许宁保管']);
});

test('independent and embedded state updates share body/action/wear clearing rules', async t => {
    const payload = patch({ 林舟: { bodyStatus: '', statusAndAction: '', wear: '赤裸' } }, 1);
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests++;
        const prompt = JSON.parse(options.body).messages[0].content;
        for (const text of ['bodyStatus', '空字符串', '同一状态或同件衣物只写一次', '不要因暂时没提及']) assert.ok(prompt.includes(text));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    const independent = await extractStateChanges(settings, initial(), { roundNumber: 2, dialogueText: '伤痕完全消退。' }, { baseRound: 1 });
    const embedded = applyStateChanges(initial(), readMainResponseState('虚构正文<suwei_state>' + JSON.stringify(payload) + '</suwei_state>'), 2);
    assert.deepEqual(independent, embedded);
    assert.equal(independent.characters.林舟.bodyStatus, '');
    assert.equal(independent.characters.林舟.wear, '赤裸');
    assert.equal(requests, 1);
    assert.match(buildStateUpdateInstruction(1, true), /bodyStatus[\s\S]*growthRemove/);
});
