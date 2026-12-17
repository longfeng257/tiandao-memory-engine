import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveInsights } from '../archive-insights.js';
import { createEmptyMemoryData } from '../memory-engine.js';

const narrative = (extra = {}) => ({ kind: 'clue', name: '铜印', topic: '失窃', state: '玄铁长剑完整无缺',
    status: 'active', people: ['沈舟'], places: ['北城'], tags: [], evidence: '沈舟发现铜印失窃。', visibility: 'public', ...extra });
const l0 = (round, extra = {}) => ({ id: `l0-${round}`, level: 0, roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, text: `第${round}轮剧情`, ...extra });

test('read-only archive checks report broken causes, unsupported claims, stale provenance, time and ownership issues', () => {
    const memory = createEmptyMemoryData();
    memory.lastProcessedRound = 40;
    memory.lastProcessedMessageId = 79;
    memory.stateLedger = { time: '2026-01-01', characters: {
        沈舟: { inventory: ['铜钥匙'], growth: [{ key: 'trust', dimension: 'values', state: '信任守卫',
            evidence: '沈舟信任守卫。', sourceRound: 9 }] },
        阿青: { inventory: ['铜钥匙'] },
    }, todosAndPromises: [] };
    memory.archivePool = [
        l0(1, { narrativeNotes: [narrative()] }),
        l0(2, { narrativeNotes: [narrative({ name: '后续调查', topic: '失窃', state: '继续寻找铜印',
            cause: { kind: 'clue', name: '失踪密信', topic: '前置线索' },
            evidence: '因为失踪密信，沈舟继续调查铜印。' })],
        worldNotes: [{ id: 'event-2', actor: '沈舟', thread: '封锁北门', activity: '北门封锁', location: '北城',
            time: '第4天', stage: 'active', kind: 'observed', impact: 'major', visibility: 'observable',
            observable: '北门挂出禁行牌', evidence: '沈舟宣布北门封锁。', decision: 'accepted' }] }),
        l0(3, { worldNotes: [{ id: 'event-2', actor: '阿青', thread: '药材采购', activity: '采购药材', location: '南城',
            time: '第5天', stage: 'active', kind: 'proposed', impact: 'routine', visibility: 'hidden',
            observable: '', evidence: '阿青出发采购药材。', decision: 'pending' }] }),
    ];
    memory.levels[1] = [{ id: 'l1-stale', level: 1, roundRange: '1-2', text: '旧的高层摘要',
        sourceIds: ['l0-1', 'l0-2'], sourceSignature: 'l0-v1:0000000000000000' }];
    memory.levels[2] = [{ id: 'l2-legacy', level: 2, roundRange: '1-2', text: '未签名旧摘要' }];
    const before = JSON.stringify(memory);
    const badges = archiveInsights(memory, 'check').cards.map(item => item.badge);
    assert.ok(badges.includes('前因引用待核'));
    assert.ok(badges.includes('公开结论待核'));
    assert.ok(badges.includes('公开迹象待核'));
    assert.ok(badges.includes('世界时间无法比较'));
    assert.ok(badges.includes('跨人物物品归属待核'));
    assert.ok(badges.includes('成长依据轮次待核'));
    assert.ok(badges.includes('高层摘要来源失效'));
    assert.ok(badges.includes('高层摘要来源未签名'));
    assert.ok(badges.includes('支线记录ID重复'));
    assert.equal(JSON.stringify(memory), before);
});
