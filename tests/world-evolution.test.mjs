import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas } from '../place-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, summarizeSingleTurn } from '../memory-engine.js';
import { compareTime, currentWorldThreads, normalizeWorldNotes, worldEvolutionDetails, worldExtractionRule,
    worldProgressForPrompt, worldStoryHints, worldStoryRecords } from '../world-story.js';

const goal = { target: '恢复渡运', motive: '接家人回来', resources: '一条船', obstacle: '缺木料', boundary: '不载超额乘客', status: 'blocked' };
const effects = { confirmed: '渡口停航', ongoing: '车马仍需绕行', potential: '邻镇涨价' };
const note = (id, extra = {}) => ({ id, actor: '沈舟', thread: '修船', activity: '暂停修船', time: '第2天', location: '码头',
    stage: 'active', kind: 'observed', impact: 'routine', decision: 'accepted', evidence: '渡口停航，车马仍需绕行。',
    visibility: 'observable', observable: '渡口停航', ...extra });
const archive = (...items) => items.map((item, i) => ({ level: 0, startMessageId: i * 2, endMessageId: i * 2 + 1,
    roundRange: String(i + 1), worldNotes: [item] }));
const hints = (entries, options, start = 200) => JSON.parse(worldStoryHints(entries, start, options).split('\n').at(-1));
const options = { fromModel: true, sourceText: note('a').evidence, characters: { 沈舟: { present: false } }, mode: 'review' };

test('world evolution round-trips optional fields and keeps invalid metadata out of individual L0 notes', () => {
    const [saved] = normalizeWorldNotes([note('a', { goal, effects, region: ' 南城 ' })], options);
    assert.equal(saved.region, '南城');
    assert.equal(saved.decision, 'accepted');
    assert.deepEqual(normalizeWorldNotes([saved], { strict: true }), [saved]);
    assert.deepEqual(normalizeWorldNotes([note('legacy')], { strict: true }), [note('legacy')]);
    const details = worldEvolutionDetails(saved).join(' ');
    for (const word of ['受阻', '动机', '资源', '底线', '已确认', '持续影响', '潜在影响', '尚未发生']) assert.ok(details.includes(word));
    assert.deepEqual(worldEvolutionDetails(note('legacy')), []);
    const uncertain = '渡口可能停航。';
    assert.deepEqual(normalizeWorldNotes([note('claim', { effects: { confirmed: '停航' }, evidence: uncertain })],
        { ...options, sourceText: uncertain }), []);
    for (const extra of [{ region: {} }, { goal: { ...goal, status: 'unknown' } }, { goal: { ...goal, motive: '长'.repeat(81) } },
        { goal, stage: 'resolved' }, { goal: { ...goal, status: 'failed' } }, { goal: { ...goal, resource: '<x>' } },
        { effects: [] }, { effects: { potential: ['未定'] } }, { effects: { confirmed: '无原文依据' } },
        { effects: { ongoing: '已过期' } }, { effects, kind: 'proposed' }, { effects, observable: '邻镇涨价' }, { effects, activity: '邻镇涨价' }]) {
        const invalid = note('bad', extra);
        assert.throws(() => normalizeWorldNotes([invalid], { strict: true }), /世界剧情/);
        assert.equal(normalizeWorldNotes([invalid, note('ok')], options).length, 1);
    }
});

test('accepted goal changes carry forward constraints within one thread, respecting decision and source cutoffs', () => {
    const [pause] = normalizeWorldNotes([note('b', { kind: 'proposed', goal: { target: goal.target, status: 'paused', obstacle: '河面结冰' },
        effects: { potential: '春天解冻' } })], options);
    assert.equal(pause.decision, 'pending');
    const entries = archive(note('a', { goal }), pause);
    entries[1].worldDecisions = [{ id: pause.id, decision: 'accepted', atMessageId: 5 },
        { id: pause.id, decision: 'rejected', atMessageId: 7 }];
    const at = end => currentWorldThreads(worldStoryRecords(entries, end))[0].note.goal;
    assert.deepEqual(at(4), goal);
    assert.deepEqual(at(5), { ...goal, status: 'paused', obstacle: '河面结冰' });
    assert.deepEqual(hints(entries, {}, 6).active[0].goal, at(5));
    assert.deepEqual(at(7), goal);
    assert.doesNotMatch(worldStoryHints(entries, 5), /河面结冰|春天解冻/);
    assert.doesNotMatch(worldStoryHints(entries, 8), /河面结冰|春天解冻/);
    assert.equal(entries[1].worldNotes[0].goal.motive, undefined);
    const changes = archive(note('a', { goal }), note('b'), note('c', { time: '第1天', goal: { ...goal, motive: '旧事' } }));
    assert.deepEqual(hints(changes).active[0].goal, goal);
});

test('failed, abandoned and achieved goals stay closed across speculative restarts and may reopen on evidence', () => {
    for (const status of ['failed', 'abandoned', 'achieved']) {
        const [end] = normalizeWorldNotes([note('end', { stage: 'resolved', goal: { ...goal, status } })], { strict: true });
        const retry = note('retry', { goal, time: '第4天', kind: 'proposed', visibility: 'hidden', observable: '' });
        const { active, closed } = hints(archive(end, retry));
        assert.equal(active.length, 0);
        assert.equal(closed[0].goalStatus, status);
        assert.equal(hints(archive(end, { ...retry, kind: 'observed' })).active[0].goal.status, 'blocked');
    }
});

test('ongoing effects survive the event closing, while potential impacts never enter prompts or bypass delivery', () => {
    const event = note('a', { effects, stage: 'resolved', goal: { ...goal, status: 'failed' }, channel: '驿报', knownIn: ['南城'], knownAt: '第5天' });
    const entries = archive(event);
    assert.deepEqual(hints(entries).active[0].effects, { confirmed: effects.confirmed, ongoing: effects.ongoing });
    assert.doesNotMatch(worldStoryHints(entries, 2), /邻镇涨价/);
    const select = (place, storyTime) => worldProgressForPrompt(worldStoryRecords(entries), { scene: { places: [place] }, storyTime });
    assert.deepEqual(select('南城', '第4天'), []);
    assert.deepEqual(select('码头', '第5天'), []);
    const selected = select('南城', '第5天');
    assert.equal(selected[0].note.observable, '渡口停航');
    assert.doesNotMatch(JSON.stringify(selected), /邻镇涨价|接家人回来/);
    assert.equal(event.effects.potential, '邻镇涨价');
    const superseded = archive(event, note('resolved', { stage: 'resolved', time: '第6天', activity: '恢复通航' }));
    assert.equal(hints(superseded).active.length, 0);
});

test('long jumps use story dates or elapsed narrative time, prioritizing open goals and continuing effects under existing caps', () => {
    const entries = archive(note('a', { goal }), note('b', { thread: '封航', effects, stage: 'resolved' }),
        ...Array.from({ length: 70 }, (_, i) => note(`r${i}`, { thread: `日常${i}` })));
    for (const dialogue of ['三天后，回到南城。', '转眼半年过去了。', '数周后', '第6天', '旁白：过去了两年。']) {
        const input = { dialogue, storyTime: '第三天', activeHints: 2, closedHints: 1 };
        assert.match(worldStoryHints(entries, 200, input), /长跳复查.*人物.*世界.*支线.*消息传播/);
        const { active, closed } = hints(entries, input);
        assert.deepEqual(active.map(item => item.thread), ['封航', '修船']);
        assert.equal(closed.length, 1);
    }
    const capped = hints(entries, { dialogue: '三个月后', activeHints: 1000, closedHints: 1000 });
    assert.equal(capped.active.length, 16);
    assert.equal(capped.closed.length, 48);
    for (const dialogue of ['两天后', '约好三天后出发', '他说：“三年后再见。”', '第1天', '第5天', '第500轮', '许多轮以后', '<think>三年后</think>']) {
        assert.equal(worldStoryHints([], 1, { storyTime: '第三天', dialogue }), '');
    }
    assert.equal(worldStoryHints([], 1, { storyTime: '2026-01-31', dialogue: '2026-02-01' }), '');
    assert.match(worldStoryHints([], 1, { storyTime: '2026-01-31', dialogue: '2026-02-03' }), /长跳复查/);
    assert.equal(compareTime('2026-02-01', '2026-01-31'), 1);
    assert.equal(compareTime('2026-02-01', '第三天'), null);
    assert.match(worldExtractionRule('review'), /goal.*底线[\s\S]*confirmed.*ongoing.*potential/);
});

test('jump review shares one L0 request and never enables simulation for historical rebuilds or disabled modes', async t => {
    const requests = [];
    const characters = { 沈舟: { present: false, location: '南城', canonicalName: '沈舟' } };
    const dialogueText = '三年后，渡口依旧冷清。';
    t.mock.method(globalThis, 'fetch', async (_url, request) => {
        requests.push(JSON.parse(request.body));
        const content = JSON.stringify({ l0_summary: dialogueText, keywords: [], stateLedger: { time: '三年后', characters },
            stateUpdate: { version: 1, baseRound: 0, changes: {} }, worldNotes: [note('proposal', { evidence: dialogueText,
                kind: 'proposed', time: '三年后', goal, effects: { potential: '重建码头' } })] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    for (const [worldMode, allowWorldSimulation] of [['review', true], ['review', false], ['off', true]]) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters = structuredClone(characters);
        await summarizeSingleTurn({ ...DEFAULT_SETTINGS, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test',
            worldMode, summaryRetryCount: 0 }, memory, { dialogueText, allowWorldSimulation, startMessageId: 0, endMessageId: 1,
            roundNumber: 1, shouldCommit: () => true });
        const user = requests.at(-1).messages[1].content;
        assert.equal(user.includes('长跳复查'), worldMode !== 'off');
        const saved = memory.archivePool[0].worldNotes?.[0];
        if (allowWorldSimulation && worldMode !== 'off') {
            assert.equal(saved.decision, 'pending');
            assert.deepEqual(saved.goal, goal);
            assert.equal(saved.effects.potential, '重建码头');
        } else assert.equal(saved, undefined);
    }
    assert.equal(requests.length, 3);
});

test('local place and delivery region resolve independently, with no name fallback on a negative atlas match', () => {
    const atlas = buildPlaceAtlas([{ level: 0, startMessageId: 0, endMessageId: 1, placeNotes: ['南城', '北城'].map(region =>
        ({ name: '码头', region, kind: 'event', evidence: `${region}码头`, visibility: 'public' })) }]);
    const south = atlas.places.find(place => place.region === '南城');
    const placeContext = { atlas, confirmed: new Set([south, ...south.ancestors].map(place => place.id)) };
    const select = (extra, scene = { places: ['码头'], placeContext }) => worldProgressForPrompt(worldStoryRecords(archive(note('local', extra))), { scene }).length;
    assert.equal(select({ region: '南城' }), 1);
    assert.equal(select({ region: '北城' }), 0);
    assert.equal(select({}), 0);
    assert.equal(select({ region: '北城', channel: '驿报', knownIn: ['南城'] }), 1);
    assert.equal(select({ region: '南城', channel: '驿报', knownIn: ['北城'] }), 0);
    assert.equal(select({ region: '北城' }, { places: ['码头'] }), 1);
    assert.equal(select({ location: '新镇' }, { places: ['新镇'], placeContext }), 1);
});
