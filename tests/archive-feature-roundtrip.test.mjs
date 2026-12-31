import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, normalizeMemoryData } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { worldStoryRecords } from '../world-story.js';
import { DEFAULT_SETTINGS } from '../memory-engine.js';

const chat = [
    { is_user: true, mes: '去白鹭渡找阿绫。' },
    { is_user: false, mes: '阿绫把铜印交给沈舟。' },
    { is_user: true, mes: '之后呢？' },
    { is_user: false, mes: '二人启程。' },
];

test('place, relationship and world archive records survive normalization, backup round-trip and prompt assembly', () => {
    const memory = createEmptyMemoryData();
    const entry = {
        id: 'L0_1', level: 0, text: '阿绫在白鹭渡将铜印交还沈舟。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        placeNotes: [{ name: '白鹭渡', region: '南港', aliases: ['旧渡口'], people: ['阿绫', '沈舟'], kind: 'seen',
            evidence: '阿绫在白鹭渡将铜印交还沈舟。', visibility: 'public' }],
        relationNotes: [{ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'debt', topic: '铜印', status: 'ended',
            visibility: 'public', knownBy: ['阿绫', '沈舟'], evidence: '阿绫在白鹭渡将铜印交还沈舟。' },
            { from: '阿绫', to: '沈舟', kind: 'attitude', topic: '合作', status: 'active', state: '愿意继续同行',
                visibility: 'public', knownBy: ['沈舟'] }],
        worldNotes: [{ id: 'harbor-repair', actor: '沈舟', thread: '渡船维修', activity: '船匠完成渡船维修', location: '南港', time: '次日',
            stage: 'resolved', kind: 'observed', impact: 'routine', visibility: 'observable', observable: '船匠告知渡船已修好',
            evidence: '次日，船匠告知渡船已修好。', decision: 'accepted' }],
        worldDecisions: [{ id: 'harbor-repair', decision: 'accepted', atMessageId: 1 }],
    };
    memory.levels[0].push(entry);
    memory.archivePool.push(structuredClone(entry));
    normalizeMemoryData(memory);

    const text = JSON.stringify(createMemoryBackup(memory, 'archive-fixture', 123));
    const restored = parseMemoryBackup(text, 'archive-fixture').memory;
    assert.deepEqual(restored.archivePool[0].placeNotes, memory.archivePool[0].placeNotes);
    assert.deepEqual(restored.archivePool[0].relationNotes, memory.archivePool[0].relationNotes);
    assert.deepEqual(restored.archivePool[0].worldNotes, memory.archivePool[0].worldNotes);
    assert.deepEqual(restored.archivePool[0].worldDecisions, memory.archivePool[0].worldDecisions);
    assert.equal(worldStoryRecords(restored.archivePool)[0].note.id, 'harbor-repair');

    const assembled = buildChatHistoryReplacement(restored, chat, chat, {
        ...DEFAULT_SETTINGS, autoHideOldMessages: false, enableRetrieval: false, placeMemory: true, relationshipMemory: true, worldMode: 'off',
    }, [], '沈舟', { generationEnd: 3, placeQuery: '旧渡口', relationshipQuery: '阿绫借铜印' });
    assert.ok(assembled.messages.some(message => message.extra?.suwei_kind === 'place' && message.mes.includes('白鹭渡')));
    const relations = assembled.messages.filter(message => message.extra?.suwei_kind === 'relationship');
    assert.equal(relations.length, 1);
    assert.match(relations[0].mes, /愿意继续同行/);
    assert.doesNotMatch(relations[0].mes, /已结束|铜印/);
});

