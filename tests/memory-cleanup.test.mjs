import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, ensureLiveStateStorage, getStateLedgerCursor, recordStateLedger, rollbackLiveState } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { scanMemoryCleanup, reviewMemoryCleanup, applyMemoryCleanup } from '../memory-cleanup.js';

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
    memory.farHistory.text = '远史保持原样';
    return { memory, turns };
}

const scan = (memory, turns) => scanMemoryCleanup(memory, turns, ['items']);
const readSource = ({ entry }) => ({ ...entry, roundNumber: Number(entry.roundRange), dialogueText: '阿岚取出铜印。' });

test('账本领先时跳过无效付费请求，混合范围只发送可核对的关系', async () => {
    const { memory, turns } = oldSave();
    recordStateLedger(memory, { endMessageId: 7, roundNumber: 4 }, memory.stateLedger);
    const local = scan(memory, turns);
    assert.equal(local.batches.length, 0);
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
