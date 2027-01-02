import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas } from '../place-memory.js';
import { applyTodoChanges } from '../todo-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, recordStateLedger, summarizeSingleTurn } from '../memory-engine.js';
import { compareTime, currentWorldThreads, normalizeWorldNotes, worldEvolutionDetails, worldExtractionRule,
    worldProgressForPrompt, worldStoryBaseline, worldStoryHints, worldStoryRecords } from '../world-story.js';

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
    assert.equal(compareTime('2026-02-01', '2026-01-31'), 1);
    assert.equal(compareTime('2026-02-01', '第三天'), null);
    assert.match(worldExtractionRule('review'), /goal.*底线[\s\S]*confirmed.*ongoing.*potential/);
});

test('world events and NPC goals are not treated as current when story clocks are missing or incomparable', () => {
    const event = note('future', { time: '第8天', occurredAt: '第8天', goal });
    const records = worldStoryRecords(archive(event));
    const select = storyTime => worldProgressForPrompt(records, { scene: { places: ['码头'], people: ['沈舟'], present: ['沈舟'] }, storyTime });
    assert.deepEqual(select(undefined), []);
    assert.deepEqual(select('公历第二年'), []);
    assert.deepEqual(select('第7天'), []);
    assert.equal(select('第8天').length, 1);
    const baseline = worldStoryBaseline({ 沈舟: { present: false } }, [], { records, storyTime: '公历第二年' });
    assert.doesNotMatch(baseline, /恢复渡运/);

    const mismatch = note('delivery', { time: '2026-01-01', occurredAt: '2026-01-01', knownAt: '第2天',
        evidence: '2026-01-01发生，直到第2天才送达。' });
    assert.deepEqual(normalizeWorldNotes([mismatch], { fromModel: true, mode: 'review', storyTime: '第2天',
        sourceText: mismatch.evidence, characters: { 沈舟: { present: false } } }), []);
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

test('offstage baselines bound actionable goals and owned todos, and expose only public stable personality', () => {
    const growth = (key, extra = {}) => ({ key, dimension: 'personality', state: '遇事先核实再行动',
        evidence: '遇事先核实再行动', phase: 'stable', turningPoint: true, publicAttested: true, ...extra });
    const characters = { 舟: { canonicalName: '沈舟', present: false, growth: [growth('谨慎'),
        growth('私事', { evidence: '他内心仍然害怕。' }), growth('未证实', { publicAttested: false }),
        growth('暂态', { phase: 'tentative', turningPoint: false }),
        growth('关系', { dimension: 'relationship', target: '阿绫' }),
        growth('旧性格', { phase: undefined, state: '守信', evidence: '守信' })] }, 阿绫: { present: true } };
    const todosAndPromises = [
        ...Array.from({ length: 5 }, (_, i) => ({ id: `own${i}`, text: `修船${i}`, ownerId: '舟', due: '第8天', source: '冗长依据' })),
        { text: '私信已读但并不参与', awareIds: ['舟'], ownerId: '阿绫' },
        { text: '已办完', ownerId: '舟', completed: true }, { text: '已取消', ownerId: '舟', status: 'cancelled' },
        '仅在正文提到舟的无归属事项',
    ];
    const entries = archive(...Array.from({ length: 4 }, (_, i) => note(`g${i}`, { thread: `目标${i}`, goal })),
        note('closed', { thread: '已达成', stage: 'resolved', goal: { ...goal, status: 'achieved' } }),
        note('pending', { thread: '未采用', decision: 'pending', goal }),
        note('future', { thread: '未来', time: '第9天', goal }));
    const opts = { todosAndPromises, records: worldStoryRecords(entries), includePersonality: true, storyTime: '第3天' };
    const before = structuredClone({ characters, todosAndPromises, entries });
    const baseline = worldStoryBaseline(characters, ['白鹭商会', ' 白鹭商会 ', ''], opts);
    const payload = JSON.parse(baseline.split('\n').at(-1));
    assert.deepEqual(payload.factions, ['白鹭商会']);
    assert.deepEqual(payload.characters, [{ name: '阿绫' }]);
    assert.deepEqual(payload.offstage[0].goals.map(item => item.thread), ['目标2', '目标3']);
    assert.deepEqual(payload.offstage[0].todos, [0, 1, 2].map(i => ({ text: `修船${i}`, due: '第8天' })));
    assert.deepEqual(payload.offstage[0].personality, [
        { dimension: 'personality', state: '遇事先核实再行动' }, { dimension: 'personality', state: '守信' },
    ]);
    assert.doesNotMatch(baseline, /未采用|未来|已达成|私信|无归属|冗长依据|evidence|history|未证实|暂态|内心/);
    assert.doesNotMatch(worldStoryBaseline(characters, [], { ...opts, includePersonality: false }), /personality/);
    assert.deepEqual({ characters, todosAndPromises, entries }, before);
});

test('支线按当事人所知筛选和排序，公开基准仅采用读者与当事人都收到的同版安排', () => {
    const characters = { 舟: { present: false }, 绫: { present: false },
        青: { present: true, canonicalName: '阿青' }, 岚: { present: true }, 客: { present: true } };
    const initial = [{ id: 'boat', ownerId: '舟', participantIds: ['绫'], awareIds: ['青', '岚'],
        text: '南码头取船', due: '第4天' },
    ...[5, 6, 7].map(day => ({ text: '日常' + day, ownerId: '绫', due: '第' + day + '天' }))];
    const revised = applyTodoChanges(initial, {
        todosAdd: [{ id: 'boat', text: '改去北岸', due: '第9天', planAwareIds: ['舟', '岚'] }],
    }, 2);
    const plans = (todosAndPromises, viewer) => {
        const baseline = worldStoryBaseline(characters, [], { todosAndPromises, storyTime: '第3天',
            viewer, publicOnly: viewer !== undefined });
        assert.doesNotMatch(baseline, /viewerPlans|statusAwareIds|planAwareIds/);
        return Object.fromEntries(JSON.parse(baseline.split('\n').at(-1)).offstage.map(({ name, todos }) => [name, todos]));
    };
    const old = { text: '南码头取船', due: '第4天' }, current = { text: '改去北岸', due: '第9天' };
    const expected = [old, { text: '日常5', due: '第5天' }, { text: '日常6', due: '第6天' }];
    const before = structuredClone(revised);
    assert.deepEqual(plans(revised), { 绫: expected, 舟: [current] });
    assert.deepEqual(plans(revised, '阿青'), { 绫: [old] });
    assert.deepEqual(plans(revised, '岚'), { 舟: [current] });
    for (const viewer of ['客', '', '未知']) assert.deepEqual(plans(revised, viewer), {});
    const cancelled = applyTodoChanges(revised, {
        todosAdd: [{ id: 'boat', status: 'cancelled', statusAwareIds: ['舟'] }],
    }, 3);
    assert.deepEqual(plans(cancelled), { 舟: undefined, 绫: expected });
    assert.deepEqual(plans(cancelled, '阿青'), { 绫: [old] });
    assert.deepEqual(plans(cancelled, '岚'), {});
    const notified = applyTodoChanges(cancelled, { todosAdd: [{ id: 'boat', planAwareIds: ['绫'] }] }, 4);
    assert.deepEqual(plans(notified, '岚'), { 绫: [current] });
    assert.deepEqual(plans(notified, '阿青'), {});
    assert.deepEqual(revised, before);
});

test('a near deadline on the last card outranks distant tasks across bounded offstage rosters', () => {
    const names = Array.from({ length: 100 }, (_, i) => '远客' + i);
    const characters = Object.fromEntries(names.map(name => [name, { location: '异地', present: false, statusAndAction: '等待出发' }]));
    characters.阿青 = { present: true };
    const todosAndPromises = names.map((ownerId, i) => ({ ownerId, text: '名下事项' + i,
        due: i === 99 ? '第4天' : '第10天', awareIds: ['阿青'] }));
    for (const publicOnly of [true, false]) {
        const prompt = worldStoryBaseline(characters, [], { publicOnly, includePresent: false,
            viewer: '阿青', todosAndPromises, storyTime: '第3天' });
        const { offstage } = JSON.parse(prompt.split('\n').at(-1));
        assert.equal(offstage[0].name, '远客99');
        assert.ok(offstage.length < names.length);
        assert.ok(JSON.stringify(offstage).length <= (publicOnly ? 2402 : 8002));
    }
    assert.equal(todosAndPromises[0].ownerId, '远客0');
});

test('summary requests wire world baseline goals, todos and public personality from the interval start, never the future ledger', async t => {
    const memory = createEmptyMemoryData();
    const original = { time: '第2天', characters: {
        沈舟: { present: false, canonicalName: '沈舟', importance: 'core', importanceReason: '船工', location: '旧码头',
            growth: [{ key: '核实', dimension: 'cognition', target: '', state: '公开核实后再动工', evidence: '公开核实后再动工',
                phase: 'stable', turningPoint: true, publicAttested: true }],
        }, 阿绫: { present: true, canonicalName: '阿绫', importance: 'core', importanceReason: '同伴' },
    }, todosAndPromises: [{ id: 'repair', text: '清点旧船木料', ownerId: '沈舟', due: '第4天', completed: false }] };
    memory.stateLedger = structuredClone(original);
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, original);
    const future = structuredClone(original);
    future.time = '第8天';
    future.characters.沈舟.location = '未来船厂';
    future.characters.沈舟.growth[0].state = '未来才有的新判断';
    future.todosAndPromises[0].text = '未来才有的新任务';
    recordStateLedger(memory, { roundNumber: 3, endMessageId: 5 }, future);
    const faction = { kind: 'faction', name: '白鹭商会', topic: '船务', state: '公开经营船务', status: 'active',
        people: [], places: [], tags: [], evidence: '白鹭商会公开经营船务。', visibility: 'public' };
    const prior = note('prior', { goal });
    memory.archivePool = archive(prior, note('future-goal', { goal: { target: '未来目标', status: 'active' }, time: '第8天' }));
    memory.archivePool[0].narrativeNotes = [faction];
    memory.archivePool[1].startMessageId = 4;
    memory.archivePool[1].endMessageId = 5;
    const before = structuredClone(memory.stateLedger), requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '第三天，阿绫核对旧船账目。', keywords: ['账目'],
        }) } }] }));
    });
    await summarizeSingleTurn({ ...DEFAULT_SETTINGS, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test',
        worldMode: 'review', narrativeMemory: true, stateUpdateMode: 'main_response', summaryRetryCount: 0 }, memory, {
        roundNumber: 2, startMessageId: 2, endMessageId: 3, dialogueText: '第三天，阿绫核对旧船账目。',
        allowWorldSimulation: true, shouldCommit: () => true,
    });
    assert.equal(requests.length, 1);
    const prompt = requests[0].messages.find(message => message.role === 'user').content;
    const payload = JSON.parse(prompt.split('【世界人物基准】\n')[1].split('\n')[0]);
    assert.equal(payload.factions, undefined); // An old L0 does not register a current faction.
    assert.deepEqual(payload.offstage[0].goals, [{ thread: '修船', ...goal }]);
    assert.deepEqual(payload.offstage[0].todos, [{ text: '清点旧船木料', due: '第4天' }]);
    assert.deepEqual(payload.offstage[0].personality, [{ dimension: 'cognition', state: '公开核实后再动工' }]);
    assert.equal(payload.offstage[0].location, '旧码头');
    assert.doesNotMatch(JSON.stringify(payload), /未来/);
    assert.deepEqual(memory.stateLedger, before);
});

test('private ongoing effects are rejected on extraction and omitted from legacy prompt projections', () => {
    const secret = '秘密资助仍在继续';
    for (const extra of [
        { evidence: secret, effects: { ongoing: secret } },
        { evidence: '他在内心盘算，资助仍在继续。', effects: { ongoing: '资助仍在继续' } },
        { visibility: 'hidden', observable: '', effects: { ongoing: effects.ongoing } },
    ]) {
        const unsafe = note('unsafe', extra);
        assert.throws(() => normalizeWorldNotes([unsafe], { strict: true }), /世界剧情/);
        const output = worldProgressForPrompt(worldStoryRecords(archive(unsafe)), { scene: { places: ['码头'] }, storyTime: '第3天' });
        assert.ok(output.every(record => !record.note.effects));
        assert.doesNotMatch(worldStoryHints(archive(unsafe), 10), /"ongoing"/);
    }
    const publicNote = note('public', { effects, stage: 'resolved' });
    const output = worldProgressForPrompt(worldStoryRecords(archive(publicNote)), { scene: { places: ['码头'] }, storyTime: '第3天' });
    assert.deepEqual(output[0].note.effects, { ongoing: effects.ongoing });
});

test('public ongoing effects recall at established ancestors or regions without loosening delivery scope or clocks', () => {
    const places = ['南城', '北城'].map(region => ({ name: '码头', region, parent: '港区', kind: 'event',
        evidence: `${region}港区码头`, visibility: 'public' }));
    const atlas = buildPlaceAtlas([{ level: 0, startMessageId: 0, endMessageId: 1, placeNotes: places }]);
    const south = atlas.places.find(place => place.region === '南城');
    const parent = south.ancestors.find(place => place.name === '港区');
    const region = south.ancestors.find(place => place.name === '南城');
    const select = (extra = {}, confirmed = [parent.id, region.id], storyTime = '第5天 10:00') =>
        worldProgressForPrompt(worldStoryRecords(archive(note('ongoing', { effects, region: '南城', ...extra }))), {
            scene: { places: ['港区'], placeContext: { atlas, confirmed: new Set(confirmed) } }, storyTime,
        });
    assert.equal(select().length, 1);
    assert.equal(select({}, [region.id]).length, 1);
    assert.deepEqual(select({ effects: undefined }), []);
    assert.deepEqual(select({ region: '北城' }), []);
    assert.deepEqual(select({ region: '' }), []);
    assert.deepEqual(select({ knownBy: ['阿绫'], channel: '私信' }), []);
    assert.deepEqual(select({ knownIn: ['北城'], channel: '公告' }), []);
    assert.deepEqual(select({ knownIn: ['南城'], channel: '未知' }), []);
    assert.equal(select({ knownIn: ['南城'], channel: '公告', knownAt: '第5天 09:00' }).length, 1);
    for (const storyTime of [undefined, '', '第5天', '第5天 08:59', '多年后', '2026-05-05 10:00']) {
        // Pass undefined explicitly without invoking the helper's default clock.
        const records = worldStoryRecords(archive(note('news', { effects, region: '南城', knownAt: '第5天 09:00',
            knownIn: ['南城'], channel: '公告' })));
        assert.deepEqual(worldProgressForPrompt(records, { scene: { places: ['港区'],
            placeContext: { atlas, confirmed: new Set([parent.id, region.id]) } }, storyTime }), []);
    }
    const rule = worldExtractionRule('review', { narrativeMemory: true });
    assert.match(rule, /同一历法与精度/);
    assert.match(rule, /只知同一天而不知时刻/);
});

test('local place and delivery region resolve independently, with no name fallback on a negative atlas match', () => {
    const atlas = buildPlaceAtlas([{ level: 0, startMessageId: 0, endMessageId: 1, placeNotes: ['南城', '北城'].map(region =>
        ({ name: '码头', region, kind: 'event', evidence: `${region}码头`, visibility: 'public' })) }]);
    const south = atlas.places.find(place => place.region === '南城');
    const placeContext = { atlas, confirmed: new Set([south, ...south.ancestors].map(place => place.id)) };
    const select = (extra, scene = { places: ['码头'], placeContext }) => worldProgressForPrompt(worldStoryRecords(archive(note('local', extra))), { scene, storyTime: '第3天' }).length;
    assert.equal(select({ region: '南城' }), 1);
    assert.equal(select({ region: '北城' }), 0);
    assert.equal(select({}), 0);
    assert.equal(select({ region: '北城', channel: '驿报', knownIn: ['南城'] }), 1);
    assert.equal(select({ region: '南城', channel: '驿报', knownIn: ['北城'] }), 0);
    assert.equal(select({ region: '北城' }, { places: ['码头'] }), 1);
    assert.equal(select({ location: '新镇' }, { places: ['新镇'], placeContext }), 1);
});
