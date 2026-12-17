import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArchiveEventIndex, stableArchiveId } from '../archive-events.js';

const entry = (round, narrativeNotes = [], extra = {}) => ({ id: 'L0-' + round, level: 0, roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, narrativeNotes, ...extra });
const narrative = (extra = {}) => ({ kind: 'clue', name: '铜印', topic: '失窃', state: '尚未找到', status: 'active',
    people: ['沈舟'], places: ['北城'], tags: [], evidence: '沈舟发现铜印失窃。', visibility: 'public', ...extra });

test('event, matter, thread and entity IDs are deterministic and distinguish different source events', () => {
    const first = entry(1, [narrative()]);
    const second = entry(2, [narrative({ state: '铜印已找回', status: 'resolved', evidence: '沈舟找回铜印。' })]);
    const a = buildArchiveEventIndex([first, second]);
    const b = buildArchiveEventIndex([second, first]);
    assert.deepEqual(a.events.map(event => event.eventId), b.events.map(event => event.eventId));
    assert.notEqual(a.events[0].eventId, a.events[1].eventId);
    assert.equal(a.events[0].matterId, a.events[1].matterId);
    assert.equal(a.events[0].entityIds.find(id => id.startsWith('person-')), stableArchiveId('person', '沈舟'));
});

test('causal edges link only to visible, unique, strictly earlier source matters', () => {
    const prior = narrative();
    const next = narrative({ name: '铜印回收', topic: '失窃', cause: { kind: 'clue', name: '铜印', topic: '失窃' },
        evidence: '铜印失窃后，沈舟在北城找回铜印。' });
    const linked = buildArchiveEventIndex([entry(1, [prior]), entry(2, [next])]);
    assert.equal(linked.edges.filter(edge => edge.type === 'causedBy').length, 1);

    const privatePrior = { ...prior, visibility: 'private' };
    const unlinked = buildArchiveEventIndex([entry(1, [privatePrior]), entry(2, [next])]);
    assert.equal(unlinked.edges.filter(edge => edge.type === 'causedBy').length, 0);
    assert.equal(unlinked.issues[0].code, 'dangling-cause');
});

test('event indexes honor the source cutoff and preserve directed relationship endpoints', () => {
    const source = entry(1, [], { relationNotes: [{ from: '阿绫', fromKey: 'key-a', to: '沈舟', toKey: 'key-b',
        kind: 'attitude', topic: '信任', evidence: '阿绫信任沈舟。', visibility: 'public' }] });
    const all = buildArchiveEventIndex([source]);
    assert.deepEqual(all.edges[0], { type: 'directedRelation', from: stableArchiveId('person', 'key-a'),
        to: stableArchiveId('person', 'key-b'), eventId: all.events[0].eventId });
    assert.deepEqual(buildArchiveEventIndex([source], { generationEnd: 0 }).events, []);
});
