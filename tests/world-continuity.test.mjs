import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWorldThreads, normalizeWorldNotes, worldExtractionRule, worldProgressForPrompt,
    worldStoryHints, worldStoryRecords } from '../world-story.js';

const note = (id, extra = {}) => ({ id, actor: '沈舟', thread: '渡船修缮', activity: '暗中调查船主',
    location: '白鹭渡', time: '第三天', stage: 'resolved', kind: 'observed', impact: 'routine',
    visibility: 'observable', observable: '白鹭渡挂出了复航的旗子。', evidence: '沈舟挂起了复航旗。', decision: 'accepted', ...extra });
const archive = notes => notes.map((item, i) => ({ level: 0, startMessageId: i * 2, endMessageId: i * 2 + 1,
    roundRange: String(i + 1), worldNotes: [item] }));
const records = notes => worldStoryRecords(archive(notes));
const scene = { query: '重返白鹭渡', people: [], places: ['白鹭渡'] };
const select = (notes, options = {}) => worldProgressForPrompt(records(notes), { scene, storyTime: '第4天', ...options }).map(r => r.note.id);

test('a revisit retains the adopted reopening across many remote changes and never fills empty slots with them', () => {
    const notes = [note('closed', { time: '第一天', stage: 'active', observable: '渡口封航' }), note('open'),
        ...Array.from({ length: 30 }, (_, i) => note(`remote${i}`, { thread: `异地${i}`, location: '北城', stage: 'active' }))];
    assert.deepEqual(select(notes), ['open']);
    assert.deepEqual(select(notes, { scene: { ...scene, places: [] } }), ['open']);
    assert.deepEqual(select(notes, { scene: { query: '问沈舟北城的事', people: ['沈舟'], places: ['南门'] } }), []);
    assert.deepEqual(select(notes, { scene: { ...scene, query: '继续', places: [] } }), notes.slice(-12).map(n => n.id));
    assert.deepEqual(select(notes, { scene: undefined }), notes.slice(-12).map(n => n.id));
});

test('scene participants, explicit topics and open local threads outrank fresher unrelated outcomes within twelve slots', () => {
    const notes = [note('person'), note('topic', { actor: '阿绫', thread: '赎船' }),
        note('open', { actor: '船工', thread: '查验', stage: 'active' }),
        ...Array.from({ length: 20 }, (_, i) => note(`other${i}`, { actor: '路人', thread: `其他${i}` }))];
    const options = { scene: { ...scene, query: '赎船', people: ['沈舟'] } };
    const ids = select(notes, options);
    assert.equal(ids.length, 12);
    assert.deepEqual(ids.slice(0, 3), ['person', 'topic', 'open']);
    assert.equal(ids.at(-1), 'other19');
    assert.deepEqual(select(notes, { ...options, limits: { injected: 1 } }), ['person']);
});

test('newer hidden, undelivered and moved updates mask the prior public state without exposing pending suggestions', () => {
    for (const update of [{ visibility: 'hidden', observable: '', stage: 'active', kind: 'proposed' }, { location: '北城' }, { knownAt: '第五天' },
        { knownBy: ['阿绫'], channel: '私信' }, { observable: '' }]) {
        const notes = [note('old'), note('latest', update), note('pending', { decision: 'pending' }), note('no', { decision: 'rejected' })];
        assert.deepEqual(select(notes, { storyTime: '第4天' }), []);
        assert.deepEqual(worldProgressForPrompt(worldStoryRecords(archive(notes), 1), { scene, storyTime: '第4天' }).map(r => r.note.id), ['old']);
    }
});

test('later approvals, flashbacks and speculative restarts do not undo resolution, newer explicit events may reopen it', () => {
    const notes = [note('old', { kind: 'proposed', decision: 'pending', stage: 'active', time: '第1天' }), note('open'),
        note('memory', { occurredAt: '第二日', stage: 'active' }), note('repeat', { kind: 'proposed', stage: 'active', time: '第4天' })];
    const entries = archive(notes);
    entries[3].worldDecisions = [{ id: 'old', decision: 'accepted', atMessageId: 8 }];
    assert.deepEqual(currentWorldThreads(worldStoryRecords(entries)).map(r => r.note.id), ['open']);
    assert.deepEqual(select([...notes, note('new', { stage: 'active', time: '第5天' })], { storyTime: '第5天' }), ['new']);
});

test('delivery needs a concrete channel and recipient or destination, independent of mentions and actor proximity', () => {
    const news = extra => note('news', { location: '北城', channel: '驿报', knownBy: ['阿绫'], ...extra });
    const mentioned = { ...scene, people: ['阿绫'], query: '提到阿绫', present: [] };
    assert.deepEqual(select([news()], { scene: mentioned }), []);
    assert.deepEqual(select([news()], { scene: { ...scene, people: ['阿绫'] } }), []);
    assert.deepEqual(select([news()], { scene: { ...mentioned, present: ['阿绫'] } }), ['news']);
    assert.deepEqual(select([news()], { scene: { ...scene, people: ['阿绫'], reasons: { 阿绫: '用户提及' } } }), []);
    assert.deepEqual(select([news()], { primaryName: '阿绫' }), ['news']);
    assert.deepEqual(select([news({ knownIn: ['白鹭渡'] })]), ['news']);
    assert.deepEqual(select([news({ knownIn: ['白鹭渡'], channel: '未知' })]), []);
    assert.deepEqual(select([news({ knownBy: [] })]), []);
    assert.deepEqual(select([news({ knownIn: ['白鹭渡'] })], { scene: undefined }), []);
    assert.deepEqual(select([news({ location: '白鹭渡' })]), []);
});

test('story clocks bound events and arrival separately and leave unanchored deliveries unavailable', () => {
    const news = note('news', { occurredAt: '第十一天', knownAt: '第12天 09:00', channel: '公告', knownIn: ['白鹭渡'] });
    for (const storyTime of ['第10天', '第12天 08:59', '第12天', '多年后', '', undefined]) {
        assert.deepEqual(select([news], { storyTime, round: 500 }), []);
    }
    assert.deepEqual(select([news], { storyTime: '第十二日09:00' }), ['news']);
    assert.deepEqual(select([note('future', { time: '第十天' })], { storyTime: '第九天' }), []);
    assert.deepEqual(select([note('local', { time: '数日后' })], { storyTime: '清晨' }), []);
    const dated = note('date', { occurredAt: '2026-05-01', knownAt: '2026年5月2日 09:15' });
    assert.deepEqual(select([dated], { storyTime: '2026-05-02T09:14' }), []);
    assert.deepEqual(select([dated], { storyTime: '2026/5/2 10:00' }), ['date']);
    assert.deepEqual(select([dated], { storyTime: '第30天' }), []);
});

test('optional scope and clocks survive strict reload and hints, malformed restrictions never become public', () => {
    const evidence = '阿绫在白鹭渡收到驿报。';
    const raw = note('x', { evidence, observable: evidence, stage: 'active', occurredAt: '第三天', knownAt: '第4天', channel: '驿报',
        knownBy: ['阿绫', '阿绫'], knownIn: ['白鹭渡'] });
    const options = { fromModel: true, sourceText: evidence, storyTime: '第3天', characters: { 沈舟: {}, 绫: { canonicalName: '阿绫' } } };
    const [saved] = normalizeWorldNotes([raw], options);
    assert.deepEqual(saved.knownBy, ['绫']);
    assert.deepEqual(normalizeWorldNotes([saved], { strict: true }), [saved]);
    assert.match(worldStoryHints(archive([saved]), 3), /"knownIn":\["白鹭渡"\]/);
    for (const extra of [{ knownBy: '阿绫' }, { knownIn: ['<未知>'] }, { channel: 1 }, { occurredAt: '第5天' }, { knownAt: '第2天' },
        { knownBy: ['陌生人'] }, { knownIn: ['南城'] }, { channel: '密函' }]) {
        assert.deepEqual(normalizeWorldNotes([{ ...raw, ...extra }], options), []);
    }
    assert.deepEqual(normalizeWorldNotes([note('future', { time: '第5天' })], { ...options, sourceText: note('x').evidence }), []);
    assert.throws(() => normalizeWorldNotes([{ ...raw, knownIn: '南城' }], { strict: true }), /剧情记录/);
    assert.deepEqual(normalizeWorldNotes([note('legacy')], { strict: true }), [note('legacy')]);
});

test('faction actors require the enabled registry and a quote naming them, independent from character ledger resolution', () => {
    const evidence = '白鹭商会挂出了复航旗。';
    const raw = note('f', { actorType: 'faction', actor: '白鹭商会', evidence, observable: evidence, kind: 'proposed' });
    const options = { fromModel: true, mode: 'review', factions: ['白鹭商会'], sourceText: evidence + '三天过去了。' };
    const [saved] = normalizeWorldNotes([raw], options);
    assert.equal(saved.decision, 'pending');
    assert.equal(saved.actorType, 'faction');
    assert.deepEqual(normalizeWorldNotes([saved], { strict: true }), [saved]);
    for (const overrides of [{ factions: [] }, { sourceText: undefined }, { sourceText: '白鹭商会仍在封航。' }]) {
        assert.deepEqual(normalizeWorldNotes([raw], { ...options, ...overrides }), []);
    }
    for (const extra of [{ actor: '陌生人' }, { actorType: 'character' }, { actorType: undefined }, { actorType: 'guild' },
        { evidence: '三天过去了。' }, { evidence: '白鹭商会' }]) {
        assert.deepEqual(normalizeWorldNotes([{ ...raw, ...extra }], options), []);
    }
    const [observed] = normalizeWorldNotes([{ ...raw, kind: 'observed' }], options);
    assert.equal(observed.decision, 'accepted');
    assert.deepEqual(select([observed, note('same', { actor: raw.actor })]), [observed.id, 'same']);
    assert.match(worldStoryHints(archive([observed]), 3), /"actorType":"faction"/);
    assert.doesNotMatch(worldExtractionRule('routine'), /actorType|knownIn|occurredAt/);
    const rule = worldExtractionRule('routine', { narrativeMemory: true });
    for (const key of ['actorType', 'faction', 'occurredAt', 'knownAt', 'channel', 'knownBy', 'knownIn']) assert.ok(rule.includes(key));
});
