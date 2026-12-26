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

test('审阅只确认支线进展，不能把被截获的旧档消息变成已经送达', () => {
    const saved = note('mail', { channel: '驿报', knownBy: ['阿绫'], kind: 'proposed', decision: 'pending',
        evidence: '发往阿绫的驿报被截获。', observable: '复航消息' });
    const data = archive([saved]);
    data[0].worldDecisions = [{ id: 'mail', decision: 'accepted', atMessageId: 3 }];
    const before = structuredClone(data);
    const check = end => worldProgressForPrompt(worldStoryRecords(data, end), { scene, primaryName: '阿绫', storyTime: '第4天' });
    assert.deepEqual(check(1), []);
    assert.deepEqual(check(3), []);
    assert.equal(worldStoryRecords(data, 3)[0].note.decision, 'accepted');
    assert.deepEqual(data, before);
});

test('送达按同一件驿报核实，别名确认后沿用稳定人物键，不能借另一条消息的收据', () => {
    const save = (evidence, other = '') => normalizeWorldNotes([note('x', { evidence, thread: '停航消息', channel: '驿报',
        knownBy: ['阿绫'], observable: '停航消息' })], { fromModel: true, sourceText: evidence + other,
        characters: { 沈舟: { present: false }, 绫: { canonicalName: '阿绫' } } })[0];
    const received = save('沈舟发出驿报，阿绫收到停航消息。');
    assert.deepEqual(select([received], { primaryName: '绫' }), [received.id]);
    const unsent = save('沈舟发出停航消息的驿报。', '阿绫收到的是另一条开市消息。');
    assert.deepEqual(unsent.unconfirmedBy, ['绫']);
    assert.deepEqual(select([unsent], { primaryName: '绫' }), []);
});

test('送达证据须对应当事人和同一消息，不能从上下句或旧档的否定语句反推', () => {
    for (const [evidence, expected] of [
        ['沈舟寄出停航消息的驿报，阿绫没有收到。', []],
        ['沈舟给阿绫寄出停航消息的驿报，仍在途中。', []],
        ['沈舟发出驿报，阿绫、阿兰都已收到停航消息。', ['阿绫', '阿兰']],
        ['沈舟发出驿报，阿绫已收到停航消息，但阿兰没有收到。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，阿绫没收到，阿兰已经收到了。', ['阿兰']],
        ['沈舟用驿报寄出停航消息，阿绫已收到开市消息。', []],
        ['沈舟用驿报寄出停航消息，阿绫收到的不是停航消息。', []],
        ['沈舟用驿报寄出停航消息，如果天晴，停航消息会送达阿绫。', []],
        ['沈舟用驿报寄出停航消息，阿绫收到停航消息的传言不实。', []],
        ['沈舟用驿报寄出停航消息，阿绫已收到，驿报却仍在途中。', []],
        ['沈舟用驿报寄出停航消息，驿报仍在途中。次日阿绫已收到停航消息。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，阿绫却已收到停航消息。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，开市消息已送达阿绫。', []],
        ['沈舟用驿报寄出停航消息，阿绫已收到而阿兰尚未收到。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，驿报已送达阿绫和阿兰。', ['阿绫', '阿兰']],
        ['沈舟用驿报寄出停航消息，驿报尚未送达阿绫和阿兰。', []],
        ['沈舟用驿报寄出停航消息，阿绫已收到，阿兰收到的是开市消息。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，阿绫没有收到开市消息，但阿绫收到停航消息。', ['阿绫']],
        ['沈舟用驿报寄出停航消息，阿绫明日将收到。', []],
    ]) {
        const knownBy = ['阿绫', '阿兰'].filter(name => evidence.includes(name));
        const raw = note('letter', { thread: '停航消息', observable: '停航消息', channel: '驿报', knownBy, evidence });
        const [saved] = normalizeWorldNotes([raw], { fromModel: true, sourceText: evidence, characters: { 沈舟: { present: false } } });
        assert.deepEqual(saved.knownBy, expected, evidence);
        for (const source of [raw, saved]) for (const name of knownBy) {
            assert.deepEqual(select([source], { primaryName: name }), expected.includes(name) ? [source.id] : [], evidence + name);
        }
    }
});

test('旧档保留缺少原句的既有范围，明示其他消息、未证实或将来送达时不能追认', () => {
    const original = evidence => note('legacy', { thread: '停航消息', observable: '停航消息', evidence, channel: '驿报', knownBy: ['阿绫'] });
    const show = evidence => select([original(evidence)], { primaryName: '阿绫' });
    assert.deepEqual(show('港口已经停航。'), ['legacy']);
    assert.deepEqual(show('停航消息已送达阿绫。'), ['legacy']);
    for (const text of ['开市消息已送达阿绫。', '据说停航消息已送达阿绫。', '停航消息会送达阿绫。', '阿绫收到停航消息的传言不实。']) {
        assert.deepEqual(show(text), [], text);
    }
});

test('与本条无关的区域送达与收件人不能为尚未送达的驿报作证', () => {
    const evidence = '沈舟用驿报寄出停航消息，停航消息仍在途中，开市消息传到白鹭渡，开市消息已送达阿绫。';
    const raw = note('mixed', { evidence, thread: '停航消息', observable: '停航消息', channel: '驿报',
        knownBy: ['阿绫'], knownIn: ['白鹭渡'], knownAt: '第4天' });
    const [saved] = normalizeWorldNotes([raw], { fromModel: true, sourceText: evidence, characters: { 沈舟: { present: false } } });
    assert.deepEqual(saved.unconfirmedBy, ['阿绫']);
    assert.deepEqual(saved.unconfirmedIn, ['白鹭渡']);
    assert.equal(saved.knownAt, undefined);
    for (const source of [raw, saved]) {
        assert.deepEqual(select([source], { primaryName: '阿绫' }), []);
        assert.deepEqual(select([source]), []);
    }
});
