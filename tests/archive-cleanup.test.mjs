import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveCleanupRequest, reviewArchiveCleanup, scanArchiveCleanup } from '../archive-cleanup.js';
import { buildRelationshipIndex } from '../relationship-memory.js';
import { worldStoryRecords } from '../world-story.js';

const all = new Set(['relations', 'places', 'world']);
const relation = { from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'debt', topic: '铜印', status: 'active',
    visibility: 'public', knownBy: ['阿绫', '沈舟'], evidence: '阿绫当众向沈舟借了铜印。' };
const ended = { ...relation, status: 'ended', evidence: '阿绫当众把铜印还给沈舟。' };
const { evidence: _oldQuote, ...corrected } = ended;
const attitude = { ...corrected, kind: 'attitude', topic: '保管铜印', status: 'active', state: '信任沈舟保管铜印' };
const reverse = { ...relation, from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫', evidence: '沈舟又向阿绫借了铜印。' };
const place = { name: '北渡口', region: '', aliases: [], kind: 'event', people: ['阿绫'], thread: '',
    visibility: 'public', evidence: '阿绫在北渡口见证了新桥落成。' };
const observed = { id: 'w1', actor: '阿绫', thread: '找船', activity: '找到渡船', location: '北渡口', time: '', stage: 'resolved',
    kind: 'observed', impact: 'routine', visibility: 'observable', observable: '船靠岸了', evidence: '阿绫找到了渡船。', decision: 'accepted' };
const proposed = { ...observed, id: 'w2', kind: 'proposed', decision: 'pending', activity: '幕后推演', thread: '未采纳的猜测' };
const entry = (round, data = {}) => ({ level: 0, id: `L0_${round}`, roundRange: String(round), startMessageId: 2 * round - 2,
    endMessageId: 2 * round - 1, text: '原摘要', ...data });
const memory = (...archivePool) => ({ archivePool, levels: { 0: archivePool.slice() }, stateLedger: {
    characters: { 阿绫: { aliases: ['绫姑娘'] }, 沈舟: {}, 苏云: {} } } });
const source = [relation, place, observed, ended, reverse].map(item => item.evidence).join('');
function scan(data, scopes = all) {
    const rows = [], warnings = [];
    scanArchiveCleanup(data, scopes, rows, warnings);
    return { rows, warnings };
}
function review(data, payload, text = source, scopes = all) {
    const rows = [], warnings = [];
    reviewArchiveCleanup(data, data.archivePool.at(-1), scopes, text, payload, rows, warnings);
    return { rows, warnings };
}
function apply(data, rows) {
    const draft = structuredClone(data);
    for (const row of rows) row.apply(draft);
    return draft;
}

test('旧往来核对沿用实际分类，不扩大知情人、不反转方向、不覆盖手动指定的分类', () => {
    const old = { ...attitude, state: '将铜印交给沈舟，准许他主导当晚的行动', visibility: 'limited', knownBy: [] };
    const data = memory(entry(1, { relationNotes: [old] }));
    const proposed = { ...old, index: 0, kind: 'interaction' };
    const suggest = patch => review(data, { relationNotes: [{ ...proposed, ...patch }] }, old.state).rows;
    assert.equal(suggest({}).length, 1);
    for (const change of [{ visibility: 'public' }, { knownBy: ['苏云'] }, { from: '沈舟', to: '阿绫' }]) {
        assert.equal(suggest(change).length, 0);
    }
    old.manualKind = true;
    assert.equal(suggest({}).length, 0);
    const corrected = apply(data, suggest({ kind: 'attitude', place: '城外' })).archivePool[0].relationNotes[0];
    assert.equal(corrected.manualKind, true);
    assert.equal(corrected.place, '城外');
});

test('旧梳理协议不能去掉消息范围或将私密脉络补成公开地点', () => {
    const data = memory(entry(1, { worldNotes: [{ ...observed, knownBy: ['阿绫'], channel: '书信' }],
        narrativeNotes: [{ visibility: 'private', evidence: place.evidence }] }));
    assert.deepEqual(archiveCleanupRequest(data, data.archivePool[0], all).context.worldNotes.notes, []);
    const { rows } = review(data, { worldNotes: [{ ...observed, index: 0 }, { ...observed }], placeNotes: [place] });
    assert.equal(rows.length, 0);
});

test('完全重复仅在当前 L0 去重，保留重新成立的关系、跨轮历史与未选字段', () => {
    const data = memory(entry(1, { relationNotes: [relation, relation, relation, ended, relation], placeNotes: [place, place],
        worldNotes: [observed, observed, proposed, proposed] }), entry(2, { relationNotes: [relation] }),
    { level: 1, relationNotes: [relation, relation] });
    const before = structuredClone(data), { rows } = scan(data);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.safe && ['title', 'before', 'after', 'evidence'].every(key => typeof row[key] === 'string')));
    const draft = apply(data, rows);
    assert.deepEqual(draft.archivePool[0].relationNotes, [relation, ended, relation]);
    assert.deepEqual(draft.archivePool[0].placeNotes, [place]);
    assert.deepEqual(draft.archivePool[0].worldNotes, [observed, proposed, proposed]);
    assert.deepEqual(draft.archivePool.slice(1), data.archivePool.slice(1));
    assert.deepEqual(draft.levels, data.levels);
    assert.deepEqual(data, before);
    assert.deepEqual(apply(draft, rows), draft);
    assert.equal(scan(draft).rows.length, 0);
    assert.deepEqual(apply(data, scan(data, new Set(['places'])).rows).archivePool[0].relationNotes, data.archivePool[0].relationNotes);
});

test('旧成长仅精确去重 relationship，保留不同轮次、对象和其他成长', () => {
    const data = memory(), growth = { dimension: 'relationship', target: '沈舟', key: '信任', state: '信任', evidence: '旧私密记录', sourceRound: 2 };
    const other = { ...growth, dimension: 'values', target: '' };
    const keep = [growth, { ...growth, sourceRound: 3 }, { ...growth, target: '苏云' }, other, other];
    data.stateLedger.characters.阿绫.growth = [growth, ...keep];
    assert.equal(scan(data, new Set(['growth'])).rows.length, 0);
    const { rows } = scan(data);
    assert.equal(rows.length, 1);
    assert.deepEqual(apply(data, rows).stateLedger.characters.阿绫.growth, keep);
    const stale = structuredClone(data);
    stale.stateLedger.characters.阿绫.growth[0] = other;
    assert.throws(() => rows[0].apply(stale), /冲突/);
});

test('同向事项候选沿用首个名称，反向独立，更正后仅保留各轮状态', () => {
    const later = { ...ended, topic: '借用的铜印' };
    const data = memory(entry(2, { relationNotes: [later, reverse] }), entry(1, { relationNotes: [relation] }));
    const { rows } = scan(data);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].safe, false);
    const draft = apply(data, rows);
    assert.deepEqual(draft.archivePool[0].relationNotes, [corrected, reverse]);
    assert.equal(rows[0].evidence, '');
    const histories = [...buildRelationshipIndex(draft.archivePool).edges.values()].map(edge => edge.history.map(record => record.note));
    assert.deepEqual(histories, [[relation, corrected], [reverse]]);
    assert.deepEqual(apply(draft, rows), draft);
    assert.equal(scan(draft).rows.length, 0);
});

test('多个可能事项、隐私不同和重名人物均提示歧义', () => {
    const silver = { ...relation, topic: '银锭', evidence: '阿绫借了银锭。' };
    const data = memory(entry(1, { relationNotes: [relation, silver] }), entry(2, { relationNotes: [
        { ...ended, topic: '铜印与银锭' }, { ...ended, topic: '归还铜印', visibility: 'limited', knownBy: [] },
        { ...ended, from: '绫姑娘', fromKey: '绫姑娘' }] }));
    data.stateLedger.characters.苏云.aliases = ['绫姑娘'];
    const { rows, warnings } = scan(data);
    assert.equal(rows.length, 0);
    assert.ok(warnings.some(text => text.includes('歧义')));
});

test('请求仅选当前字段和先前公开事项，不带推演、未来、旧证据、决定和账本', () => {
    const prior = entry(1, { relationNotes: [relation, { ...reverse, visibility: 'limited', topic: '私密旧事' }], placeNotes: [place], worldNotes: [observed] });
    const current = entry(2, { worldNotes: [proposed, observed], relationNotes: [ended], worldDecisions: [{ id: 'w2', decision: 'rejected' }] });
    const data = memory(prior, current, entry(3, { relationNotes: [{ ...relation, topic: '未来' }] }));
    const request = archiveCleanupRequest(data, current, new Set(['relations']));
    assert.deepEqual(Object.keys(request.context), ['relationNotes']);
    assert.deepEqual(request.context.relationNotes.hints, [{ from: '阿绫', to: '沈舟', kind: 'debt', topic: '铜印' }]);
    assert.doesNotMatch(JSON.stringify(request), /私密旧事|未来|当众向沈舟借了|placeNotes|worldNotes|北渡口|苏云/);
    const world = archiveCleanupRequest(data, current, new Set(['world'])).context;
    assert.equal(world.worldNotes.notes[0].index, 1);
    assert.doesNotMatch(JSON.stringify(world), /幕后推演|未采纳|pending|rejected|w2|decision/);
    assert.deepEqual(world.worldNotes.hints, [{ actor: '阿绫', thread: '找船' }]);
});

test('模拟 archive 补旧档，关系无引文且保留提交顺序，插件生成稳定身份，重复建议幂等', () => {
    const data = memory(entry(1)), before = structuredClone(data);
    const withdrawn = { ...attitude, state: '开始保留意见', status: 'ended' };
    const payload = { relationNotes: [{ ...attitude, fromKey: '沈舟' }, attitude, withdrawn], placeNotes: [place], worldNotes: [observed] };
    const { rows, warnings } = review(data, payload);
    assert.deepEqual(warnings, []);
    assert.equal(rows.length, 4);
    assert.ok(rows.every(row => !row.safe));
    const one = apply(data, [rows[0]]);
    assert.deepEqual(one.archivePool[0].relationNotes, [attitude]);
    assert.equal(one.archivePool[0].worldNotes, undefined);
    const draft = apply(data, rows), current = draft.archivePool[0];
    assert.deepEqual(current.relationNotes, [attitude, withdrawn]);
    assert.deepEqual(current.placeNotes, [place]);
    assert.notEqual(current.worldNotes[0].id, observed.id);
    assert.deepEqual(current.worldNotes[0], { ...observed, id: current.worldNotes[0].id });
    assert.deepEqual(apply(data, review(data, payload).rows), draft);
    assert.deepEqual(apply(draft, rows), draft);
    assert.equal(review(draft, payload).rows.length, 0);
    assert.deepEqual(data, before);
});

test('纠错和本地去重可并存，保留推演、正文支线 ID 和采纳历史', () => {
    const changes = [{ id: 'w2', decision: 'rejected', atMessageId: 1 }];
    const data = memory(entry(1, { relationNotes: [relation, relation, { ...ended, topic: '旧债' }], placeNotes: [{ ...place, kind: 'home' }],
        worldNotes: [proposed, { ...observed, stage: 'active' }], worldDecisions: changes }));
    const { rows, warnings } = scan(data);
    const payload = { relationNotes: [{ ...ended, index: 2 }], placeNotes: [{ ...place, index: 0 }],
        worldNotes: [{ ...observed, index: 1, id: 'w2', decision: 'pending' }] };
    reviewArchiveCleanup(data, data.archivePool[0], all, source, payload, rows, warnings);
    assert.equal(rows.length, 4);
    const draft = apply(data, rows), current = draft.archivePool[0];
    assert.deepEqual(current.relationNotes, [relation, corrected]);
    assert.deepEqual(current.placeNotes, [place]);
    assert.deepEqual(current.worldNotes, [proposed, observed]);
    assert.deepEqual(current.worldDecisions, changes);
    assert.deepEqual(worldStoryRecords(draft.archivePool).map(record => record.note.decision), ['rejected', 'accepted']);
    assert.deepEqual(apply(draft, rows), draft);
});

test('无建议、原文不符、机器状态、越权字段、伪造人物和推演都不能改旧档', () => {
    const data = memory(entry(1, { relationNotes: [relation], placeNotes: [place], worldNotes: [proposed, observed] }));
    for (const payload of [{}, { relationNotes: [], placeNotes: [], worldNotes: [] }, { relationNotes: null }, null]) {
        assert.equal(review(data, payload).rows.length, 0);
    }
    const payload = { relationNotes: [{ ...reverse, index: 0 }, { ...relation, index: -1 }, { ...relation, evidence: '机器私密' }],
        placeNotes: [{ ...place, name: '南渡口' }], worldNotes: [proposed, { ...observed, actor: '未知' }, { ...observed, index: 0 }] };
    const result = review(data, payload, source + '<suwei_state>机器私密</suwei_state>');
    assert.equal(result.rows.length, 0);
    assert.ok(result.warnings.length >= 6);
    assert.equal(review(data, { relationNotes: [ended] }, source, new Set(['places'])).rows.length, 0);
});

test('禁止公开私密证据、扩充知情者或把隐藏支线改为可见', () => {
    const privateNote = { ...relation, visibility: 'limited', knownBy: ['阿绫'] };
    const data = memory(entry(1, { relationNotes: [privateNote], worldNotes: [{ ...observed, visibility: 'hidden', observable: '' }] }));
    const result = review(data, { relationNotes: [{ ...relation, index: 0 }, { ...privateNote, index: 0, knownBy: ['沈舟'] }, relation],
        placeNotes: [{ ...place, evidence: relation.evidence }], worldNotes: [{ ...observed, index: 0 }] });
    assert.equal(result.rows.length, 0);
    assert.equal(result.warnings.length, 5);
});

test('本地与模型对同一事项给出相同建议时只呈现一次', () => {
    const data = memory(entry(1, { relationNotes: [relation] }), entry(2, { relationNotes: [{ ...ended, topic: '铜印借还' }] }));
    const { rows, warnings } = scan(data);
    for (let i = 0; i < 2; i++) reviewArchiveCleanup(data, data.archivePool[1], all, source,
        { relationNotes: [{ ...ended, index: 0 }] }, rows, warnings);
    assert.equal(rows.length, 1);
    assert.deepEqual(apply(data, rows).archivePool[1].relationNotes, [corrected]);
});

test('同批补录不得将限定证据转写成公开地点', () => {
    const data = memory(entry(1));
    const privateNote = { ...attitude, visibility: 'limited', knownBy: [] };
    const { rows, warnings } = review(data, { relationNotes: [{ ...privateNote, evidence: relation.evidence }],
        placeNotes: [{ ...place, evidence: relation.evidence }] });
    assert.equal(rows.length, 1);
    assert.match(warnings[0], /隐私/);
    assert.deepEqual(apply(data, rows).archivePool[0], entry(1, { relationNotes: [privateNote] }));
});

test('关系补录拒绝引文越界、未登记人物及旧版债务或承诺，普通现行记录无需引文', () => {
    const data = memory(entry(1, { narrativeNotes: [{ visibility: 'private', evidence: relation.evidence }] }));
    for (const note of [relation, { ...relation, kind: 'promise' }, { ...attitude, to: '未知来客' },
        { ...attitude, evidence: '并未发生' }, { ...attitude, evidence: relation.evidence }]) {
        assert.equal(review(data, { relationNotes: [note] }).rows.length, 0);
    }
    assert.equal(review(data, { relationNotes: [attitude] }).rows.length, 1);
});

test('冲突建议、过期记录和错位 L0 不得误改', () => {
    const data = memory(entry(1, { relationNotes: [relation] }));
    const patch = { ...relation, index: 0, topic: '借印' };
    const ambiguous = review(data, { relationNotes: [patch, { ...patch, topic: '借物' }] });
    assert.equal(ambiguous.rows.length, 0);
    assert.match(ambiguous.warnings[0], /冲突/);
    const [row] = review(data, { relationNotes: [patch] }).rows;
    const stale = structuredClone(data);
    stale.archivePool[0].relationNotes[0].topic = '金印';
    assert.throws(() => row.apply(stale), /冲突/);
    assert.throws(() => row.apply(memory(entry(2, { relationNotes: [relation] }))), /冲突/);
});
