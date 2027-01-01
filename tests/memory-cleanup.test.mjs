import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, ensureLiveStateStorage, getStateLedgerCursor, recordStateLedger, rollbackLiveState } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { cleanupPages, scanMemoryCleanup, reviewMemoryCleanup, applyMemoryCleanup } from '../memory-cleanup.js';

function oldSave() {
    const memory = createEmptyMemoryData();
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    memory.stateLedger.characters.阿岚 = { inventory: ['铜印：旧', '书', '铜印：新'] };
    const turns = [1, 2, 3].map(round => ({ round, idx: round * 2 - 1, window: { startMessageId: round * 2 - 2 } }));
    memory.archivePool = turns.map(({ round, idx, window }) => ({ id: `l0-${round}`, level: 0, roundRange: String(round),
        startMessageId: window.startMessageId, endMessageId: idx, text: `手改剧情 ${round}\n第二行。`, pinned: round === 3,
        keywords: ['原有关键词'], timestamp: 100 + round, postStateSnapshot: structuredClone(memory.stateLedger) }));
    memory.levels[0] = structuredClone(memory.archivePool.slice(-1));
    for (const level of [1, 2, 3]) memory.levels[level].push({ id: `l${level}`, level, text: `手改摘要 ${level}`, roundRange: '1-2' });
    memory.farHistory = { text: '远史保持原样', earliestRound: 1, latestRound: 2, updatedAt: 0 };
    return { memory, turns };
}

const scan = (memory, turns) => scanMemoryCleanup(memory, turns, ['items']);
const readSource = ({ entry }) => ({ ...entry, roundNumber: Number(entry.roundRange), dialogueText: '阿岚取出铜印。' });

test('本地梳理只建议更正确定的一次性往来，手选后同步逐轮副本且不影响其他轮次', () => {
    const { memory, turns } = oldSave();
    const note = { from: '阿岚', to: '杨柳', kind: 'other', topic: '交接', status: 'active',
        state: '把钥匙交给杨柳，允许他主导今晚的行动', visibility: 'limited', knownBy: [] };
    const old = memory.archivePool[2];
    old.relationNotes = [note, { ...note, manualKind: true, topic: '已确认' }];
    memory.levels[0] = [structuredClone(old)];
    memory.stateSync = { archives: [1, 5].map(endMessageId => ({ startMessageId: endMessageId - 1, endMessageId,
        processed: ['relationNotes'], relationNotes: [structuredClone(note)] })) };
    const before = structuredClone(memory);
    const plan = scanMemoryCleanup(memory, turns, ['relations'], { start: 3, end: 3 });
    assert.equal(plan.rows.length, 1);
    assert.equal(plan.rows[0].safe, false);
    assert.match(plan.rows[0].title, /改为相处经历/);
    assert.equal(applyMemoryCleanup(memory, plan, []), null);
    const next = applyMemoryCleanup(memory, plan, [0]);
    assert.deepEqual(next.archivePool[2].relationNotes.map(row => row.kind), ['interaction', 'other']);
    assert.deepEqual(next.levels[0][0], next.archivePool[2]);
    assert.deepEqual(next.stateSync.archives.map(row => row.relationNotes[0].kind), ['other', 'interaction']);
    const live = scanMemoryCleanup(memory, turns, ['relations'], { start: 1, end: 1 });
    assert.match(live.rows[0].title, /逐轮往来/);
    const only = applyMemoryCleanup(memory, live, [0]);
    assert.deepEqual(only.archivePool, before.archivePool);
    assert.deepEqual(only.stateSync.archives.map(row => row.relationNotes[0].kind), ['interaction', 'other']);
    assert.equal(scanMemoryCleanup(only, turns, ['relations'], { start: 1, end: 1 }).rows.length, 0);
    assert.deepEqual(memory, before);
});

test('账本领先时跳过无效付费请求，混合范围只发送可核对的关系', async () => {
    const { memory, turns } = oldSave();
    recordStateLedger(memory, { endMessageId: 7, roundNumber: 4 }, memory.stateLedger);
    // Writing a fresh state normalizes duplicates. Simulate an older, unnormalized inventory afterward.
    memory.stateLedger.characters.阿岚.inventory.push('书');
    const local = scan(memory, turns);
    assert.equal(local.batches.length, 0);
    const latest = scanMemoryCleanup(memory, turns, ['items'], { start: 3, end: 3 });
    assert.equal(latest.batches.length, 0);
    assert.equal(latest.rows.length, 1);
    assert.equal(scanMemoryCleanup(memory, turns, ['items'], { start: 1, end: 2 }).rows.length, 0);
    const plan = scanMemoryCleanup(memory, turns, ['items', 'relations']);
    const result = await reviewMemoryCleanup(plan, readSource, messages => {
        assert.doesNotMatch(JSON.stringify(messages), /ledger|铜印：新|手改剧情|手改摘要|远史保持原样/);
        return '{}';
    }, () => {});
    assert.equal(result.calls, 3);
});

test('缺轮、来源错位时仅核对与当前账本连续的部分', () => {
    const { memory, turns } = oldSave();
    assert.equal(scan(memory, turns).batches.length, 3);
    memory.archivePool[1].stateRound = 1;
    assert.deepEqual(scan(memory, turns).batches.map(b => b.entry.id), ['l0-3']);
    memory.archivePool.splice(1, 1);
    assert.deepEqual(scan(memory, turns).batches.map(b => b.entry.id), ['l0-3']);
    memory.archivePool[1].stateMessageId = 3;
    assert.equal(scan(memory, turns).batches.length, 0);
});

test('整理后保留所有剧情和已合并分组，同步独立活动副本，备份重载不再重复', () => {
    const { memory, turns } = oldSave();
    const before = structuredClone(memory);
    const next = applyMemoryCleanup(memory, scan(memory, turns), [0]);
    assert.deepEqual(memory, before);
    const expected = structuredClone(before);
    expected.stateLedger.characters.阿岚.inventory = ['铜印：新', '书'];
    expected.archivePool.at(-1).postStateSnapshot = expected.stateLedger;
    expected.levels[0][0].postStateSnapshot = expected.stateLedger;
    assert.deepEqual(next, expected);
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(next, 'fixture')), 'fixture').memory;
    assert.equal(scan(saved, turns).rows.length, 0);
    assert.equal(saved.archivePool.at(-1).text, before.archivePool.at(-1).text);
    assert.deepEqual(saved.stateLedger.characters.阿岚.inventory, ['铜印：新', '书']);
});

test('独立账本整理仅更新领先快照，回滚仍能取回原轮状态', () => {
    const { memory, turns } = oldSave();
    ensureLiveStateStorage(memory);
    const ledger = structuredClone(memory.stateLedger);
    ledger.time = '深夜';
    recordStateLedger(memory, { endMessageId: 7, roundNumber: 4 }, ledger);
    memory.stateLedger.characters.阿岚.inventory.push('书');
    const next = applyMemoryCleanup(memory, scan(memory, turns), [0]);
    assert.deepEqual(getStateLedgerCursor(next), { round: 4, endMessageId: 7 });
    assert.deepEqual(next.stateSync.entries.at(-1).postStateSnapshot, next.stateLedger);
    assert.deepEqual(next.archivePool, memory.archivePool);
    assert.deepEqual(next.levels, memory.levels);
    assert.equal(rollbackLiveState(next, 7), true);
    assert.equal(next.stateLedger.time, memory.stateSync.base.ledger.time);
    assert.deepEqual(getStateLedgerCursor(next), { round: 3, endMessageId: 5 });
});

test('选段按完整归档翻页，起止非法或截断一组时不扫描、不请求', () => {
    const { memory, turns } = oldSave();
    memory.archivePool[0].roundRange = '1-2';
    memory.archivePool[0].endMessageId = 3;
    memory.archivePool.splice(1, 1);
    assert.deepEqual(cleanupPages(memory).current, { start: 1, end: 3 });
    for (const [start, end] of [[1, 1], [2, 3], [0, 1], [3, 2], [1, 4], [1.5, 3]]) {
        const result = scanMemoryCleanup(memory, turns, ['items', 'relations'], { start, end });
        assert.ok(result.error);
        assert.equal(result.rows.length + result.batches.length, 0);
    }
    const result = scanMemoryCleanup(memory, turns, ['relations'], { start: 1, end: 2 });
    assert.deepEqual(result.batches.map(b => b.turns.map(t => t.round)), [[1, 2]]);
});

test('只读取选段原文和档案，不外发上下段提示，应用不偏移归档索引', async () => {
    const { memory, turns } = oldSave();
    for (const [i, entry] of memory.archivePool.entries()) {
        const note = { from: '甲', to: '乙', kind: 'debt', topic: ['前段私物','本段物品','后段私物'][i],
            evidence: '甲欠乙一件东西。', status: 'active', visibility: 'public', knownBy: [] };
        entry.relationNotes = [note, structuredClone(note)];
    }
    const plan = scanMemoryCleanup(memory, turns, ['relations'], { start: 2, end: 2 });
    assert.equal(plan.rows.length, 1);
    const reviewed = await reviewMemoryCleanup(plan, batch => {
        assert.equal(batch.entry.id, 'l0-2');
        return readSource(batch);
    }, messages => {
        assert.match(JSON.stringify(messages), /本段物品/);
        assert.doesNotMatch(JSON.stringify(messages), /前段私物|后段私物/);
        return '{}';
    }, () => {});
    assert.equal(reviewed.calls, 1);
    const next = applyMemoryCleanup(memory, reviewed, [0]);
    assert.deepEqual(next.archivePool.map(e => e.relationNotes.length), [2, 1, 2]);
    assert.deepEqual(next.levels, memory.levels);
    const apply = draft => draft.archivePool[0].relationNotes.pop();
    assert.throws(() => applyMemoryCleanup(memory, { ...plan, rows: [{ apply }] }, [0]), /不能改/);
});

test('早期物品核对只发段末状态，后续改变又恢复及缺快照时不采纳', async () => {
    const { memory, turns } = oldSave();
    const range = { start: 1, end: 1 };
    memory.stateLedger.characters.乙 = { inventory: ['后段秘密'] };
    const review = async () => reviewMemoryCleanup(scanMemoryCleanup(memory, turns, ['items'], range),
        batch => ({ ...readSource(batch), dialogueText: '阿岚收下罗盘。' }), messages => {
            assert.doesNotMatch(JSON.stringify(messages), /后段秘密/);
            return JSON.stringify({ ledger: { edits: [{ evidence: '阿岚收下罗盘。', changes: { characters: { 阿岚: { inventoryAdd: ['罗盘'] } } } }] } });
        }, () => {});
    const ok = await review();
    assert.equal(ok.calls, 1);
    assert.equal(ok.rows.length, 1, ok.warnings.join(' / '));
    assert.equal(ok.rows[0].safe, false);
    const next = applyMemoryCleanup(memory, ok, [0]);
    assert.ok(next.stateLedger.characters.阿岚.inventory.includes('罗盘'));
    assert.deepEqual(next.archivePool[0], memory.archivePool[0]);
    delete memory.archivePool[1].postStateSnapshot;
    memory.archivePool[1].postStateDelta = { t: 'o', v: { characters: { t: 'o', v: { 阿岚: { t: 'v', v: { inventory: ['罗盘'] } } } } } };
    assert.equal((await review()).rows.length, 0);
    delete memory.archivePool[1].postStateDelta;
    assert.equal((await review()).calls, 0);
});

test('应用阶段拒绝越界更改剧情或未选字段', () => {
    const { memory, turns } = oldSave();
    const plan = scan(memory, turns);
    const before = structuredClone(memory);
    for (const apply of [draft => draft.archivePool[0].text = '覆盖', draft => draft.stateLedger.time = '明天',
        draft => draft.archivePool[0].relationNotes = [], draft => draft.stateLedger.characters.阿岚.location = '门口']) {
        assert.throws(() => applyMemoryCleanup(memory, { ...plan, rows: [{ apply }] }, [0]), /不能改/);
        assert.deepEqual(memory, before);
    }
});
