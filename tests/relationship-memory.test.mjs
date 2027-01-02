import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRelationshipIndex, normalizeRelationNotes, outgoingRelationships, projectRelationships, recallRelationships, relationshipHints, validAnniversaryDate } from '../relationship-memory.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, summarizeSingleTurn, rollbackMemoryFromMessageIndex } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { buildLiveArchiveSource } from '../live-archive.js';
import { bindCharacterArchive, characterRelations } from '../character-archive.js';

const note = (extra = {}) => ({ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'debt', topic: '铜印',
    status: 'active', visibility: 'public', knownBy: ['阿绫', '沈舟'], evidence: '阿绫当众向沈舟借走铜印。', ...extra });
const entry = (round, ...relationNotes) => ({ id: 'L0_' + round, level: 0, text: '人物关系变化。', roundRange: String(round),
    startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, relationNotes });
const characters = { 阿绫: { canonicalName: '阿绫', aliases: ['绫姑娘'] }, 沈舟: { canonicalName: '沈舟', aliases: ['沈先生'] } };

const friend = note({ kind: 'attitude', topic: '看待对方', knownBy: ['阿绫'], evidence: '阿绫当众称沈舟为朋友。' });
const enemy = note({ from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫', kind: 'attitude', topic: friend.topic,
    visibility: 'limited', knownBy: ['沈舟'], evidence: '沈舟心里却把阿绫当作敌人。' });
const summary = ({ evidence, ...record }, state) => ({ ...record, state });

const staff = { from: '维安诺', to: '阿斯塔', kind: 'other', topic: '晨课执杖叮嘱', status: 'active',
    state: '要求其在四刻钟晨课期间稳定把持纯银十字权杖避免失仪', visibility: 'public', knownBy: [] };
const key = { ...staff, kind: 'attitude', topic: '奖励与主导权', visibility: 'limited',
    state: '将锁具钥匙交给阿斯塔，允许并默许由阿斯塔主导今晚的行动', time: '2026.01.27', place: '寝居' };
const cast = { 维安诺: {}, 阿斯塔: {} };

test('旧档的执杖提醒和交钥匙只作经历展示，原文可定位，长期态度仍按原方向独立生效', () => {
    const trust = { ...key, state: '从此信任阿斯塔，愿意长期交由他主导' };
    const archive = [entry(1, trust, key), entry(2, staff)], before = structuredClone(archive);
    const index = buildRelationshipIndex(archive, cast);
    const [rows] = projectRelationships(index, '维安诺', { includeRecords: true });
    assert.deepEqual(rows.interaction.map(row => row.states[0].record.note), [staff, key]);
    assert.equal(rows.interaction[0].states[0].record.note, staff);
    assert.deepEqual(rows.public, []);
    assert.deepEqual(rows.private.map(r => r.states[0].text), [trust.state]);
    assert.deepEqual(projectRelationships(index, '阿斯塔'), []);
    assert.deepEqual(archive, before);
    const recall = (text, viewerIds = ['维安诺'], storyTime = '') =>
        recallRelationships(index, text, { viewerIds, storyTime }).map(hit => hit.note.state);
    assert.deepEqual(recall('阿斯塔'), [trust.state]);
    assert.deepEqual(recall('阿斯塔以前的往事', []), [staff.state]);
    assert.deepEqual(recall('阿斯塔回忆', ['阿斯塔']), []);
    assert.deepEqual(recall('两人重逢，阿斯塔', ['维安诺', '阿斯塔']), []);
    assert.deepEqual(recall('阿斯塔当时', ['维安诺'], '2026.01.26'), [staff.state]);
    assert.deepEqual(recall('阿斯塔的奖励与主导权'), [trust.state, key.state]);
    assert.equal(relationshipHints(archive, cast, '阿斯塔', 4), '');
    assert.match(relationshipHints(archive, cast, '阿斯塔记得晨课执杖叮嘱', 4), /interaction/);
});

test('同一经历收窄知情范围后不回退旧的公开版本，旧时点和此前记录仍可查', () => {
    const first = { ...key, visibility: 'public', time: '2026.01.20' };
    const index = buildRelationshipIndex([entry(1, first), entry(2, key)], cast);
    const query = '阿斯塔记得那次吗';
    assert.deepEqual(recallRelationships(index, query), []);
    assert.equal(recallRelationships(index, query, { storyTime: '2026.01.25' })[0].note.time, first.time);
    assert.equal(recallRelationships(index, query, { viewerIds: ['维安诺'] })[0].note.time, key.time);
    const [row] = projectRelationships(index, '维安诺')[0].interaction;
    assert.deepEqual(row.states.map(s => s.audience.visibility), ['public', 'limited']);
    assert.equal(row.states[0].audienceChanged, true);
});

test('同一知情范围的换序、别名和本人不增加历史，真实变化只标在旧版并保留每版称谓', () => {
    const people = { ...characters, 秦伯: { canonicalName: '秦章' }, 林舟: {} };
    const original = { ...summary(friend, '托他保管钥匙'), visibility: 'limited', knownBy: ['秦章', '林舟'] };
    const repeated = { ...original, knownBy: ['林舟', '绫姑娘', '秦伯', '阿绫'] };
    const changed = { ...original, knownBy: ['林舟'] };
    const archive = [entry(1, original), entry(2, repeated), entry(3, changed), entry(4, { ...changed, state: '仍保留一把备用钥匙' })];
    const before = structuredClone(archive);
    const rows = projectRelationships(buildRelationshipIndex(archive, people), '阿绫', { includeRecords: true });
    const { states } = rows[0].private[0];
    assert.deepEqual(states.map(state => state.record.sourceId), ['L0_2', 'L0_3', 'L0_4']);
    assert.equal(states[0].record.note, repeated);
    assert.deepEqual(states[0].audience.knownBy, repeated.knownBy);
    assert.deepEqual(states.map(state => !!state.audienceChanged), [true, false, false]);
    const { content } = characterRelations('阿绫', people, rows, [], true, () => '');
    assert.match(content, /此前记录 · 2 条[\s\S]*另有林舟、秦伯知情[\s\S]*知情范围有变/);
    assert.equal(content.match(/知情范围有变/g).length, 1);
    assert.doesNotMatch(content, /秦章|绫姑娘|刚刚得知|不再知情/);
    assert.deepEqual(archive, before);
});

test('写入排除日常提醒，保留有后果的互动，模型无法自行锁定分类', () => {
    const model = records => normalizeRelationNotes(records, { fromModel: true, characters: cast });
    const consequence = { ...staff, state: staff.state + '，因此救下同行者' };
    assert.deepEqual(model([staff, { ...staff, kind: 'interaction' }]), []);
    const live = buildLiveArchiveSource({ archive: { relationNotes: [staff] } }, { relationshipMemory: true },
        { startMessageId: 0, endMessageId: 1, roundRange: '1', sourceText: staff.state, characters: cast });
    assert.deepEqual(live.processed, ['relationNotes']);
    assert.equal(live.archiveIssues, undefined);
    assert.equal(live.relationNotes, undefined);
    const fresh = model([{ ...key, manualKind: true }, consequence, { ...key, state: '愿意今后一直让他主导' }]);
    assert.deepEqual(fresh.map(n => n.kind), ['interaction', 'interaction', 'attitude']);
    assert.ok(fresh.every(n => !Object.hasOwn(n, 'manualKind')));
    assert.deepEqual(model([{ ...key, kind: 'anniversary', time: '日后' }]), []);
    const limited = { ...entry(1, staff), visibility: 'private' };
    assert.deepEqual(recallRelationships(buildRelationshipIndex([limited], cast), '维安诺回忆晨课执杖叮嘱'), []);
});

test('演绎遇到明确回忆才用经历，同主题纪念日按日期或庆祝场景选取且不重复', () => {
    const memory = createEmptyMemoryData();
    const date = { ...staff, kind: 'anniversary', time: '1月27日', state: '执杖纪念日' };
    memory.archivePool = [entry(1, staff, date)];
    const index = buildRelationshipIndex(memory.archivePool, cast);
    assert.deepEqual(recallRelationships(index, '维安诺', { storyTime: '2026-01-25' }).map(h => h.note.kind), ['anniversary']);
    assert.deepEqual(recallRelationships(index, '维安诺', { storyTime: '2026-01-20' }), []);
    const render = query => {
        const chat = [true, false, true].map(is_user => ({ is_user, mes: query }));
        return buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, relationshipMemory: true,
            autoHideOldMessages: false, sceneMemory: false }, [], '', { generationEnd: 2, relationshipQuery: query,
            relationshipLedger: { characters: cast } }).messages.filter(m => m.extra?.suwei_kind === 'relationship').map(m => m.mes);
    };
    assert.deepEqual(render('维安诺'), []);
    const past = render('维安诺记得晨课执杖叮嘱吗');
    assert.equal(past.length, 1);
    assert.match(past[0], /【相处经历[\s\S]*一次行动不代表长期身份/);
    assert.doesNotMatch(past[0], /当时成立|纪念日/);
    const celebration = render('维安诺庆祝晨课执杖叮嘱周年');
    assert.equal(celebration.length, 1);
    assert.match(celebration[0], /【纪念日[\s\S]*不默认双方已有庆祝约定/);
});

test('纪念日校验和周年触发共用日期规则，保留原写法且不提前透露首次发生时间', () => {
    const anniversary = time => ({ ...staff, kind: 'anniversary', time, state: '执杖纪念日' });
    const recall = (time, storyTime, query = '维安诺') =>
        recallRelationships(buildRelationshipIndex([entry(1, anniversary(time))], cast), query, { storyTime });
    for (const time of ['4月3号', '4 月 3 日', '４月３日', '04/03', '2026年4月3号', '2026-04-03T21:00']) {
        assert.ok(validAnniversaryDate(time), time);
        assert.equal(recall(time, '2027-04-03')[0]?.note.time, time);
        assert.equal(recall(time, '2027-03-31').length, 1, time);
        assert.deepEqual(recall(time, '2027-04-07'), [], time);
    }
    for (const time of ['2月31号', '4月333日', '13月1号', '2025年2月29号', '2026-04-03T25:00']) {
        assert.equal(validAnniversaryDate(time), false, time);
        assert.deepEqual(normalizeRelationNotes([anniversary(time)], { characters: cast, fromModel: true }), [], time);
    }
    assert.deepEqual(recall('2028 年 4 月 3 号', '2027-04-03', '维安诺庆祝周年'), []);
    for (const suffix of ['日', '号', ' 号']) {
        assert.deepEqual(recall('2028年4月3号', '2027年4月3' + suffix, '维安诺庆祝周年'), []);
        assert.equal(recall('2028年4月3号', '2029年4月3' + suffix).length, 1);
        assert.deepEqual(recall('2028年4月3日21:00', '2028年4月3' + suffix + '20:59', '维安诺庆祝周年'), []);
    }
    assert.deepEqual(recall('第3天', '第二日', '维安诺庆祝周年'), []);
    assert.equal(recall('第3天', '第三日', '维安诺庆祝周年').length, 1);
    assert.deepEqual(recall('4月3日', '教历三年4月3号'), []);
    assert.deepEqual(recall('2026-04-03T21:00', '2026-04-03 20:59', '维安诺庆祝周年'), []);
    assert.equal(recall('2月29号', '2028-02-29').length, 1);
    assert.deepEqual(recall('2月29号', '2027-02-28'), []);
    assert.equal(recall('1月1号', '2027-12-30').length, 1);
    for (const time of ['霜月二日', '教历四二七年腊月廿三日 07:00', '新历三年4月3日', '4月初三', '第3天']) {
        assert.ok(validAnniversaryDate(time), time);
        assert.deepEqual(recall(time, '2027-01-02'), []);
        assert.equal(recall(time, '2027-01-02', '维安诺庆祝周年')[0]?.note.time, time);
    }
});

test('纪念日只链接同方向唯一可见的相处经历，不跨人物、反向、已结束的记录或归档边界', () => {
    const anniversary = { ...staff, kind: 'anniversary', topic: '初遇Ａ', time: '4月3号', state: '初遇纪念日' };
    const meeting = { ...staff, kind: 'interaction', topic: '初遇a', state: '在南门相识' };
    const source = entry(1, anniversary, { ...meeting, to: '苏晚' }, { ...meeting, from: staff.to, to: staff.from });
    const project = (note, generationEnd = 3) => projectRelationships(buildRelationshipIndex([source, entry(2, note)], cast,
        { generationEnd }), staff.from, { includeRecords: true });
    const render = rows => characterRelations(staff.from, cast, rows, [], true, () => '').content;
    const rows = project(meeting);
    const content = render(rows);
    assert.equal(content.match(/data-contact-interaction=/g).length, 1);
    assert.match(content, /data-interaction-id="1" tabindex="-1"[\s\S]*在南门相识/);
    assert.match(content, /data-contact-interaction="1">查看相处经历/);
    for (const absent of [project(meeting, 1), project({ ...meeting, status: 'ended' }), project({ ...meeting, state: '原文：不应展示' })]) {
        assert.doesNotMatch(render(absent), /data-contact-interaction|data-interaction-id|不应展示/);
    }
    rows[0].interaction.push({ ...rows[0].interaction[0] });
    assert.doesNotMatch(render(rows), /data-contact-interaction|data-interaction-id/);
});

test('纪念日跳转仅在本对象内展开相处经历并定位到对应事项', () => {
    const clicks = [], group = { open: false }, actions = [];
    const target = { dataset: { interactionId: '2' }, closest: () => group,
        focus: () => actions.push('focus'), scrollIntoView: () => actions.push('scroll') };
    const edge = { querySelectorAll: () => [{ dataset: { interactionId: '1' } }, target] };
    const picker = { addEventListener() {}, querySelector: () => picker };
    const root = { closest: () => picker, addEventListener(type, fn) { if (type === 'click') clicks.push(fn); } };
    bindCharacterArchive(root);
    const button = { dataset: { contactInteraction: '2' }, closest: selector => {
        if (selector === '[data-ledger-card]') return {};
        return selector === '[data-towards]' ? edge : null;
    } };
    for (const fn of clicks) fn({ target: { closest: () => button } });
    assert.ok(group.open);
    assert.deepEqual(actions, ['focus', 'scroll']);
});

test('outgoing lookup uses stable subject keys, includes empty ledger people and never mirrors a note', () => {
    const ledger = { a: characters.阿绫, b: characters.沈舟, c: { canonicalName: '苏云', aliases: ['沈先生'] } };
    const index = buildRelationshipIndex([entry(1, friend)], ledger);
    assert.deepEqual([...index.people.keys()], ['a', 'b', 'c']);
    assert.equal(index.people.get('c').name, '苏云');
    assert.equal(index.edges.size, 1);
    const edges = outgoingRelationships(index, '绫姑娘');
    assert.deepEqual(edges.map(edge => [edge.from.id, edge.to.id]), [['a', 'b']]);
    edges.pop();
    assert.equal(outgoingRelationships(index, 'a').length, 1);
    for (const key of ['b', 'c', '未知', undefined]) assert.deepEqual(outgoingRelationships(index, key), []);
    const reverse = buildRelationshipIndex([entry(1, enemy)], ledger);
    assert.equal(outgoingRelationships(reverse, 'b').length, 1);
    assert.deepEqual(outgoingRelationships(reverse, '沈先生'), []);
});

test('opposite attitudes keep separate audiences and histories across renaming, backup and rollback', () => {
    const memory = createEmptyMemoryData();
    const ended = { ...friend, from: '绫姑娘', fromKey: '绫姑娘', status: 'ended', knownBy: [], evidence: '绫姑娘与沈舟公开绝交。' };
    memory.archivePool = [entry(1, friend, enemy), entry(2, ended)];
    memory.levels[0] = structuredClone(memory.archivePool);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'fixture')), 'fixture').memory;
    const index = buildRelationshipIndex(restored.archivePool, characters);
    assert.equal(index.edges.size, 2);
    const [forward] = outgoingRelationships(index, '阿绫'), [backward] = outgoingRelationships(index, '沈舟');
    assert.deepEqual(forward.history.map(record => record.note), [summary(friend, '朋友'), summary(ended, '绝交')]);
    assert.deepEqual(backward.history.map(record => record.note), [summary(enemy, '敌人')]);
    assert.deepEqual(recallRelationships(index, '沈先生'), []);
    assert.deepEqual(recallRelationships(index, '沈先生', { viewerIds: ['沈舟'] }).map(hit => hit.note.state), ['敌人']);
    rollbackMemoryFromMessageIndex(restored, 2);
    const earlier = buildRelationshipIndex(restored.archivePool, characters);
    assert.deepEqual(outgoingRelationships(earlier, '阿绫')[0].latest.note, summary(friend, '朋友'));
    assert.deepEqual(outgoingRelationships(earlier, '沈舟')[0].latest.note, summary(enemy, '敌人'));
});

test('model keys cannot reverse subjects and knownBy is neither mirrored nor filled in', () => {
    const records = normalizeRelationNotes([{ ...friend, fromKey: '沈舟', toKey: '阿绫' }, { ...enemy, knownBy: [] }],
        { characters, fromModel: true, sourceText: friend.evidence + enemy.evidence });
    assert.deepEqual(records, [summary(friend, '朋友'), { ...summary(enemy, '敌人'), knownBy: [] }]);
    const index = buildRelationshipIndex([entry(1, ...records), entry(2, { ...summary(enemy, '敌人'), visibility: 'public' })], characters);
    assert.deepEqual(recallRelationships(index, '沈舟和阿绫').map(hit => [hit.note.from, hit.note.to]), [['沈舟', '阿绫'], ['阿绫', '沈舟']]);
});

test('private aliases never activate public recall and private reverse evidence stays out of both prompts', () => {
    const memory = createEmptyMemoryData();
    const privateNote = { ...enemy, from: '沈舟的密名', topic: '隐秘敌意', knownBy: ['知情人'], evidence: '私密原文' };
    memory.archivePool = [entry(1, friend, privateNote)];
    const index = buildRelationshipIndex(memory.archivePool, characters);
    assert.equal(outgoingRelationships(index, privateNote.from)[0].latest.note, privateNote);
    assert.deepEqual(recallRelationships(index, privateNote.from), []);
    assert.equal(relationshipHints(memory.archivePool, characters, privateNote.from, 2), '');
    const hints = relationshipHints(memory.archivePool, characters, '沈先生', 2);
    assert.match(hints, /\["阿绫","沈舟","attitude","看待对方"\]/);
    const chat = [true, false, true].map(is_user => ({ is_user, mes: '沈先生呢？' }));
    const result = buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, relationshipMemory: true, autoHideOldMessages: false },
        [], '', { relationshipLedger: { characters }, generationEnd: 2, relationshipQuery: '沈先生' });
    assert.match(result.text, /阿绫 → 沈舟/);
    assert.match(result.text, /不推断反向关系/);
    assert.doesNotMatch(hints + JSON.stringify(result), /沈舟的密名|知情人|隐秘敌意|私密原文|沈舟 → 阿绫/);
});

test('semantic projection groups targets, separates privacy, deduplicates successive states, and excludes legacy action records', () => {
    const publicFriend = { ...friend, topic: '信任', evidence: '阿绫信任沈舟。' };
    const repeated = { ...publicFriend, evidence: '阿绫仍然信任沈舟。' };
    const privateCurrent = { ...publicFriend, visibility: 'limited', knownBy: ['阿绫'], evidence: '阿绫私下仍信任沈舟。' };
    const records = [publicFriend, repeated, privateCurrent, note({ kind: 'debt' }), note({ kind: 'promise', topic: '守约' })];
    const projection = projectRelationships(buildRelationshipIndex([entry(1, ...records)], characters), '阿绫');
    assert.equal(projection.length, 1);
    assert.equal(projection[0].target.id, '沈舟');
    assert.equal(projection[0].public.length, 1);
    assert.equal(projection[0].private.length, 1);
    assert.deepEqual(projection[0].public[0].states.map(state => state.text), ['信任']);
    assert.deepEqual(projection[0].private[0].audience, { visibility: 'limited', knownBy: ['阿绫'] });
    assert.ok(projection.flatMap(group => [...group.public, ...group.private]).every(item => !['debt', 'promise'].includes(item.kind)));
    assert.deepEqual(projectRelationships(buildRelationshipIndex([entry(1, publicFriend)], characters), '不存在'), []);
});

test('new model extraction rejects debt and promise while legacy records remain readable', () => {
    const legacy = [note(), note({ kind: 'promise', topic: '守约' })];
    assert.deepEqual(normalizeRelationNotes(legacy, { fromModel: true }), []);
    const index = buildRelationshipIndex([entry(1, ...legacy)], characters);
    assert.equal(outgoingRelationships(index, '阿绫').length, 2);
    assert.deepEqual(projectRelationships(index, '阿绫'), []);
});

test('同一私下态度与关系成长只显示一次，保留各自的来源、变化历程与知情范围', () => {
    const trust = { ...summary(friend, '准许对方保管账本'), visibility: 'limited', topic: '信任', knownBy: ['小满'],
        time: '三月十日', place: '码头' };
    const before = { state: '仍须再次核对', sourceRound: 2 };
    const growth = { dimension: 'relationship', key: trust.topic, target: '沈先生', state: trust.state,
        sourceRound: 4, history: [before, { state: '仅委托小额运费', sourceRound: 3 }], time: trust.time, place: trust.place };
    const people = { ...characters, 阿绫: { ...characters.阿绫, growth: [growth] } };
    const archive = [entry(1, { ...trust, time: '', place: '', state: '仍有戒备' }),
        entry(2, { ...trust, time: '', place: '', state: before.state }), { ...entry(5, trust), roundRange: '4-5' }];
    const index = buildRelationshipIndex(archive, people, { includeGrowth: true });
    const view = includeRecords => projectRelationships(index, '阿绫', { includeRecords })[0].private;
    const [row] = view(true);
    assert.equal(view(true).length, 1);
    assert.deepEqual(row.states.map(s => s.text), ['仍有戒备', before.state, '仅委托小额运费', trust.state]);
    assert.deepEqual(row.audience, { visibility: 'limited', knownBy: ['小满'] });
    assert.equal(row.states[1].growthRecord.point, before);
    assert.equal(row.states[2].record.point, growth.history[1]);
    assert.equal(row.states.at(-1).record.note, trust);
    assert.equal(row.states.at(-1).growthRecord.point, growth);
    assert.deepEqual(view(false)[0].states.map(s => s.text), row.states.map(s => s.text));
    assert.ok(view(false)[0].states.every(s => !s.record && !s.growthRecord));
    assert.deepEqual(outgoingRelationships(index, '阿绫').map(edge => edge.history.length), [3, 3]);
    assert.deepEqual(recallRelationships(index, '沈舟', { viewerIds: ['小满'] }).map(h => h.note.state), [trust.state]);
    assert.deepEqual(recallRelationships(index, '沈舟', { viewerIds: ['沈舟'] }), []);
});

test('关系投影不混合公开、反向、不同事件与不同内容，关系成长的保留意见仍可见', () => {
    const trust = { ...summary(friend, '愿意托付账本'), visibility: 'limited', topic: '信任', time: '三月十日', place: '码头' };
    const growth = { dimension: 'relationship', key: trust.topic, target: trust.to, state: trust.state, sourceRound: 2,
        time: trust.time, place: trust.place };
    const view = (change = {}, point = {}) => {
        const people = { ...characters, 阿绫: { ...characters.阿绫, growth: [{ ...growth, ...point }] } };
        const index = buildRelationshipIndex([entry(2, { ...trust, ...change })], people, { includeGrowth: true });
        return projectRelationships(index, '阿绫')[0];
    };
    const both = view({ visibility: 'public' });
    assert.equal(both.public.length, 1);
    assert.equal(both.private.length, 1);
    for (const change of [{ topic: '交往' }, { state: '尚不信任' }, { status: 'ended' }, { place: '仓库' },
        { time: '三月十一日' }, { kind: 'family' }]) assert.equal(view(change).private.length, 2);
    assert.equal(view({}, { sourceRound: 3 }).private.length, 2);
    assert.equal(view({}, { residue: '仍会复查' }).private.length, 2);
    assert.equal(view({}, { sourceRound: 0 }).private.length, 1);
    const reverse = view({ from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫' });
    assert.deepEqual(reverse.private.map(row => row.kind), ['growth']);
});

test('不同人物的母亲使用各自的稳定称谓，旧档中的泛称不能成为隐式匹配依据', () => {
    const family = { ...summary(friend, '母女'), kind: 'family', topic: '亲属' };
    const people = { ...characters, 母亲: {}, 阿绫的母亲: {}, 沈舟的母亲: {} };
    const notes = normalizeRelationNotes([{ ...family, to: '母亲' }, { ...family, to: '阿绫的母亲' },
        { ...family, from: '沈舟', to: '沈舟的母亲' }], { characters: people, fromModel: true });
    assert.deepEqual(notes.map(n => [n.fromKey, n.toKey]), [['阿绫', '阿绫的母亲'], ['沈舟', '沈舟的母亲']]);
    const named = { ...characters, 母亲: { canonicalName: '秦云', aliases: ['阿绫的母亲'] } };
    assert.equal(normalizeRelationNotes([{ ...family, to: '阿绫的母亲' }], { characters: named, fromModel: true })[0].toKey, '母亲');
});

test('both endpoints find directed debts with separate topics and complete change history', () => {
    const index = buildRelationshipIndex([entry(1, note(), note({ topic: '银钱' })), entry(3, note({ status: 'ended', evidence: '阿绫当众将铜印还给沈舟。' }))], characters);
    assert.equal(index.people.get('沈舟').edges.length, 2);
    const debt = index.people.get('沈舟').edges.find(edge => edge.latest.note.topic === '铜印');
    assert.equal(debt.from.id, '阿绫'); assert.equal(debt.to.id, '沈舟');
    assert.equal(debt.history.length, 2); assert.equal(debt.latest.note.status, 'ended');
    assert.deepEqual(recallRelationships(index, '问沈先生铜印的事'), []);
    assert.deepEqual(recallRelationships(index, '绫姑娘回来了吗'), []);
});

test('limited knowledge and legacy growth remain excluded from relationship recall', () => {
    const index = buildRelationshipIndex([entry(1, friend), entry(2, { ...friend, visibility: 'limited', knownBy: ['阿绫'], state: '怀疑' })],
        { ...characters, 阿绫: { ...characters.阿绫, growth: [{ dimension: 'relationship', target: '沈舟', key: '信任', state: '怀疑', evidence: '旧私密记录' }] } }, { includeGrowth: true });
    assert.equal(index.people.get('沈舟').edges.length, 2);
    assert.deepEqual(outgoingRelationships(index, '沈舟'), []);
    assert.deepEqual(outgoingRelationships(index, '阿绫').map(edge => edge.source), ['archive', 'growth']);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟').map(hit => hit.note.state), ['朋友']);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟', { viewerIds: ['沈舟'] }), []);
    assert.deepEqual(recallRelationships(index, '阿绫和沈舟', { viewerIds: ['阿绫'] }).map(hit => hit.note.state), ['怀疑', '朋友']);
    assert.equal(recallRelationships(buildRelationshipIndex([entry(1, friend), entry(2, enemy)], characters, { generationEnd: 1 }), '沈舟').length, 1);
});

test('回到揭晓之前时只召回当时的单向关系，后续变更和解除不覆盖当时的判断', () => {
    const initial = { ...summary(friend, '依然怨恨'), time: '2026.01.12' };
    const later = { ...initial, state: '开始信任', time: '2026.01.19' };
    const ended = { ...later, status: 'ended', time: '2026.01.25' };
    const index = buildRelationshipIndex([entry(1, initial), entry(2, later), entry(3, ended)], characters);
    const states = storyTime => recallRelationships(index, '沈舟', { viewerIds: ['阿绫'], storyTime }).map(hit => hit.note.state);
    assert.deepEqual(states('2026.01.11'), []);
    assert.deepEqual(states('2026.01.12'), ['依然怨恨']);
    assert.deepEqual(states('2026-01-19'), ['开始信任']);
    assert.deepEqual(states('2026.01.25'), []);
    assert.deepEqual(states('2026.01.18'), ['依然怨恨']);
});

test('unique identities match aliases while shared names and longer identities suppress false matches', () => {
    const people = { ...characters, 阿阳: { canonicalName: '阿阳', aliases: ['沈先生'] }, 沈舟远: { canonicalName: '沈舟远' } };
    const index = buildRelationshipIndex([entry(1, note())], people);
    assert.deepEqual(recallRelationships(index, '沈先生到了'), []);
    assert.deepEqual(recallRelationships(index, '沈舟远到了'), []);
    const invalid = note({ to: '沈先生', toKey: '沈舟' });
    assert.deepEqual(normalizeRelationNotes([invalid], { characters: people, fromModel: true }), []);
    const renamed = buildRelationshipIndex([entry(1, note({ from: '绫姑娘', fromKey: '绫姑娘' }))], characters);
    assert.equal(renamed.people.get('阿绫').edges.length, 1);
});

test('offstage relationships survive small ledgers and backup rollback keeps original direction', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = Array.from({ length: 70 }, (_, i) => entry(i + 1, note({ from: '朋友' + i, fromKey: '朋友' + i })));
    memory.levels[0] = memory.archivePool.slice();
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    assert.equal(buildRelationshipIndex(restored.archivePool, {}).people.get('沈舟').edges.length, 70);
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.equal(buildRelationshipIndex(restored.archivePool).people.get('沈舟').edges[0].from.id, '朋友0');
});

test('relationship extraction uses the same L0 request and drops obsolete quotes before storage', async t => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        calls.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: friend.evidence, keywords: [],
            relationNotes: [friend, note(), { ...friend, evidence: '虚构关系' }], stateUpdate: { version: 1, baseRound: 0, changes: {} } }) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'independent', 'main_response']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...DEFAULT_SETTINGS, relationshipMemory: true, stateUpdateMode, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' }, memory,
            { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: friend.evidence, shouldCommit: () => true });
        assert.deepEqual(memory.archivePool[0].relationNotes, [summary(friend, '朋友')]);
    }
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => {
        const prompt = call.messages[0].content;
        return prompt.includes('relationNotes') && prompt.includes('禁止自动复制反向关系')
            && prompt.includes('本人知道且能唯一识别的称谓') && prompt.includes('不重复 relationship 成长')
            && prompt.includes('每个方向独立判断 visibility 和 knownBy');
    }));
});

test('normal generation uses public relationship history within its source boundary', () => {
    const memory = createEmptyMemoryData();
    memory.archivePool = [entry(1, summary(friend, '旧日同行')), entry(3, summary(friend, '各自为营'))];
    const chat = Array.from({ length: 8 }, (_, i) => ({ is_user: i % 2 === 0, mes: '沈舟呢' }));
    const build = (end, type = 'normal') => buildChatHistoryReplacement(memory, chat, chat.slice(0, end + 1),
        { ...DEFAULT_SETTINGS, autoHideOldMessages: false, relationshipMemory: true }, [], '', { relationshipQuery: '沈舟', generationEnd: end, generationType: type });
    assert.match(build(4).text, /旧日同行/);
    assert.doesNotMatch(build(4).text, /各自为营/);
    assert.match(build(6).text, /各自为营/);
    assert.doesNotMatch(build(6).text, /旧日同行/);
    assert.doesNotMatch(build(5, 'continue').text, /各自为营/);
    assert.equal(build(5, 'continue').messages.at(-1).mes, chat[5].mes);
});
