import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas, recallPlaces } from '../place-memory.js';
import { narrativeGroups, recallNarrative } from '../narrative-memory.js';
import { buildRelationshipIndex, recallRelationships } from '../relationship-memory.js';
import { worldStoryRecords } from '../world-story.js';
import { buildSceneContext } from '../scene-memory.js';
import { ARCHIVE_INDEX_CACHE_LIMIT, cachedBuildPlaceAtlas, cachedNarrativeGroups, cachedRecallNarrative,
    cachedBuildRelationshipIndex, cachedWorldStoryRecords } from '../archive-index-cache.js';

// Node's deepStrictEqual does not inspect Proxy Map/Set internal slots. Compare
// detached native collections while preserving graph aliases and cycles.
function materialize(value, seen = new Map()) {
    if (!value || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    const copy = value instanceof Map ? new Map() : value instanceof Set ? new Set() : Array.isArray(value) ? [] : {};
    seen.set(value, copy);
    if (value instanceof Map) for (const [key, item] of value) copy.set(materialize(key, seen), materialize(item, seen));
    else if (value instanceof Set) for (const item of value) copy.add(materialize(item, seen));
    else for (const key of Object.keys(value)) copy[key] = materialize(value[key], seen);
    return copy;
}
const equivalent = (actual, expected) => assert.deepEqual(materialize(actual), materialize(expected));

const place = evidence => ({ name: '旧渡口', region: '南岸', aliases: ['老渡头'], people: ['沈舟'], kind: 'event',
    thread: '', evidence, visibility: 'public' });
const narrative = state => ({ kind: 'clue', name: '铜印', topic: '去向', state, status: 'active', people: ['沈舟'],
    places: ['旧渡口'], tags: [], evidence: '沈舟在旧渡口找到铜印。', visibility: 'public' });
const relation = topic => ({ from: '阿绫', to: '沈舟', kind: 'promise', topic, status: 'active', visibility: 'public',
    knownBy: [], evidence: '阿绫向沈舟许诺。' });
const world = (id, activity) => ({ id, actor: '阿绫', thread: '修桥', activity, location: '旧渡口', time: '第1天',
    stage: 'active', kind: 'proposed', impact: 'routine', visibility: 'observable', observable: activity,
    evidence: '一天过去了。', decision: 'pending', effects: { potential: '更方便通行' } });
const entry = (round, fields = {}) => ({ level: 0, roundRange: String(round), startMessageId: round * 2 - 2,
    endMessageId: round * 2 - 1, ...fields });
function fixture() {
    return [entry(1, { placeNotes: [place('沈舟在渡口看见旧船。')], narrativeNotes: [narrative('在沈舟手中')],
        relationNotes: [relation('归还玉佩')], worldNotes: [world('bridge', '工匠正在修桥。')] }),
    entry(2, { worldDecisions: [{ id: 'bridge', decision: 'accepted', atMessageId: 4 }] })];
}

const channels = [
    { name: 'place', cached: cachedBuildPlaceAtlas, direct: buildPlaceAtlas, field: 'placeNotes',
        edit: note => { note.evidence = '沈舟看见渡口的新船。'; } },
    { name: 'narrative', cached: cachedNarrativeGroups, direct: narrativeGroups, field: 'narrativeNotes',
        edit: note => { note.state = '交到阿绫手中'; } },
    { name: 'relationship', cached: (archive, end) => cachedBuildRelationshipIndex(archive, {}, { generationEnd: end }),
        direct: (archive, end) => buildRelationshipIndex(archive, {}, { generationEnd: end }), field: 'relationNotes',
        edit: note => { note.status = 'ended'; } },
    { name: 'world', cached: cachedWorldStoryRecords, direct: worldStoryRecords, field: 'worldNotes',
        edit: note => { note.activity = '工匠开始铺桥板。'; } },
];

for (const channel of channels) {
    test(`${channel.name}: repeated reads reuse a result; in-place note edits and cutoff changes match builder`, () => {
        const archive = fixture(), before = structuredClone(archive);
        const first = channel.cached(archive, 8);
        equivalent(first, channel.direct(archive, 8));
        assert.equal(channel.cached(archive, 8), first);
        equivalent(archive, before);
        channel.edit(archive[0][channel.field][0]);
        const edited = channel.cached(archive, 8);
        assert.notEqual(edited, first);
        equivalent(edited, channel.direct(archive, 8));
        assert.notDeepEqual(materialize(edited), materialize(first));
        equivalent(channel.cached(archive, 0), channel.direct(archive, 0));
        assert.equal(channel.cached(archive, 8), edited);
        archive[0].stateMessageId = 9;
        equivalent(channel.cached(archive, 8), channel.direct(archive, 8));
        archive[0].visibility = 'private';
        equivalent(channel.cached(archive, 8), channel.direct(archive, 8));
    });

    test(`${channel.name}: replacement, deletion and equal-endpoint reorder invalidate safely`, () => {
        const archive = fixture();
        archive.push(structuredClone(archive[0]));
        channel.edit(archive[2][channel.field][0]);
        const first = channel.cached(archive, 8);
        archive.reverse();
        const reordered = channel.cached(archive, 8);
        assert.notEqual(reordered, first);
        equivalent(reordered, channel.direct(archive, 8));
        archive.splice(1, 1);
        equivalent(channel.cached(archive, 8), channel.direct(archive, 8));
        const i = archive.findIndex(row => row[channel.field]);
        archive[i] = structuredClone(archive[i]);
        const replaced = channel.cached(archive, 8);
        equivalent(replaced, channel.direct(archive, 8));
        archive.length = 0;
        equivalent(channel.cached(archive, 8), channel.direct(archive, 8));
    });

    test(`${channel.name}: retains a bounded LRU per archive without changing persistent data`, () => {
        const archive = fixture(), first = channel.cached(archive, 8);
        const recent = channel.cached(archive, 9);
        assert.equal(channel.cached(archive, 8), first);
        for (let i = 0; i < ARCHIVE_INDEX_CACHE_LIMIT - 1; i++) channel.cached(archive, 10 + i);
        assert.equal(channel.cached(archive, 8), first);
        assert.notEqual(channel.cached(archive, 9), recent);
        equivalent(channel.cached(archive, 9), channel.direct(archive, 9));
        assert.notEqual(channel.cached(structuredClone(archive), 8), first);
    });
}

test('world decisions invalidate in place, remain cutoff-bound and detach nested source fields', () => {
    const archive = fixture();
    assert.equal(cachedWorldStoryRecords(archive, 3)[0].note.decision, 'pending');
    const accepted = cachedWorldStoryRecords(archive, 4);
    assert.equal(accepted[0].note.decision, 'accepted');
    archive[1].worldDecisions[0].decision = 'rejected';
    const rejected = cachedWorldStoryRecords(archive, 4);
    assert.equal(rejected[0].note.decision, 'rejected');
    assert.equal(accepted[0].note.decision, 'accepted');
    archive[1].worldDecisions[0].atMessageId = 5;
    assert.equal(cachedWorldStoryRecords(archive, 4)[0].note.decision, 'pending');
    archive[0].worldNotes[0].effects.potential = '替换潜在走向';
    assert.equal(accepted[0].note.effects.potential, '更方便通行');
});

test('relationship identities, canonical names, alias ambiguity and optional growth are relevant inputs', () => {
    const archive = fixture(), characters = { 白衣客: { canonicalName: '林绫', aliases: ['阿绫'] }, 沈舟: {} };
    const first = cachedBuildRelationshipIndex(archive, characters);
    assert.equal([...first.edges.values()][0].from.id, '白衣客');
    characters.白衣客.location = '无关新地点';
    assert.equal(cachedBuildRelationshipIndex(archive, characters), first);
    characters.白衣客.canonicalName = '林遥';
    const renamed = cachedBuildRelationshipIndex(archive, characters);
    assert.notEqual(renamed, first);
    assert.equal(renamed.people.get('白衣客').name, '林遥');
    characters.另一人 = { aliases: ['阿绫'] };
    assert.equal(cachedBuildRelationshipIndex(archive, characters).edges.size, 0);
    delete characters.另一人;
    characters.白衣客.aliases.splice(0, 1, '阿遥');
    assert.equal([...cachedBuildRelationshipIndex(archive, characters).edges.values()][0].from.id, '阿绫');
    characters.白衣客.growth = [{ dimension: 'relationship', target: '沈舟', key: '信任', state: '谨慎', evidence: '先核实', sourceRound: 1 }];
    const growth = cachedBuildRelationshipIndex(archive, characters, { includeGrowth: true });
    characters.白衣客.growth[0].state = '愿意托付';
    assert.notEqual(cachedBuildRelationshipIndex(archive, characters, { includeGrowth: true }), growth);
    equivalent(cachedBuildRelationshipIndex(archive, characters, { includeGrowth: true }),
        buildRelationshipIndex(archive, characters, { includeGrowth: true }));
});

test('relationship source visibility edits invalidate cached records without dropping latest private masks', () => {
    const archive = fixture();
    archive.push(entry(3, { relationNotes: [relation('归还玉佩')] }));
    const first = cachedBuildRelationshipIndex(archive);
    archive[2].visibility = 'private';
    const privateSource = cachedBuildRelationshipIndex(archive);
    assert.notEqual(privateSource, first);
    equivalent(privateSource, buildRelationshipIndex(archive));
    const latest = [...privateSource.edges.values()][0].latest;
    assert.equal(latest.endMessageId, 5);
    assert.equal(latest.sourceVisibility, 'private');
    archive[2].visibility = 'public';
    const publicSource = cachedBuildRelationshipIndex(archive);
    assert.notEqual(publicSource, privateSource);
    assert.equal([...publicSource.edges.values()][0].latest.sourceVisibility, 'public');
});

test('cached graphs reject object, array, Map and Set mutations without freezing original notes', () => {
    const archive = fixture(), atlas = cachedBuildPlaceAtlas(archive), original = structuredClone(archive);
    const place = atlas.places[0];
    assert.equal(atlas.terms.get('旧渡口').values().next().value, place);
    assert.equal(place.records[0].place, place);
    const fails = [() => { place.name = '投毒'; }, () => place.records.pop(), () => atlas.places.push({}),
        () => atlas.terms.clear(), () => place.aliases.add('投毒'), () => place.states.set('投毒', {}),
        () => Map.prototype.set.call(atlas.terms, '投毒', new Set()),
        () => Set.prototype.add.call(place.aliases, '投毒'),
        () => atlas.terms.forEach((_value, _key, map) => map.clear()),
        () => place.aliases.forEach((_value, _key, set) => set.clear()),
        () => Object.defineProperty(atlas.terms, 'get', { value: () => null })];
    for (const mutate of fails) assert.throws(mutate, TypeError);
    const index = cachedBuildRelationshipIndex(archive);
    assert.throws(() => index.people.values().next().value.edges.push({}), TypeError);
    assert.throws(() => { index.edges.values().next().value.latest.note.status = 'ended'; }, TypeError);
    assert.throws(() => { cachedNarrativeGroups(archive)[0].records[0].note.state = '投毒'; }, TypeError);
    assert.throws(() => { cachedWorldStoryRecords(archive)[0].note.effects.potential = '投毒'; }, TypeError);
    equivalent(archive, original);
    assert.equal(Object.isFrozen(archive[0].placeNotes[0]), false);
    equivalent(atlas, buildPlaceAtlas(archive));
    assert.ok(recallPlaces(atlas, '旧渡口').length);
    assert.ok(recallRelationships(index, '阿绫').length);
});

test('narrative recall consumes cached supplied groups and returns equivalent public hits', () => {
    const archive = fixture(), options = { scene: { query: '铜印' }, generationEnd: 8 };
    equivalent(cachedRecallNarrative(archive, options), recallNarrative(archive, options));
    assert.match(cachedRecallNarrative(archive, options)[0].text, /在沈舟手中/);
    archive[0].narrativeNotes[0].state = '已交出';
    assert.match(cachedRecallNarrative(archive, options)[0].text, /已交出/);
    const groups = cachedNarrativeGroups(archive);
    assert.doesNotThrow(() => recallNarrative(null, { ...options, groups }));
    const sourced = cachedRecallNarrative(archive, { ...options, includeSourceNote: true });
    assert.equal(sourced[0].sourceNote, cachedNarrativeGroups(archive, options.generationEnd)[0].records.at(-1).note);
});

test('signatures never read state snapshots, unrelated fields or out-of-cutoff evidence', () => {
    const archive = fixture(), fail = () => assert.fail('Unrelated archive data read');
    for (const row of archive) {
        Object.defineProperty(row, 'postStateSnapshot', { get: fail });
        Object.defineProperty(row, 'postStateDelta', { get: fail });
        Object.defineProperty(row, 'text', { get: fail });
        Object.defineProperty(row, 'toJSON', { value: fail });
    }
    for (const channel of channels) {
        const future = entry(10);
        Object.defineProperty(future, channel.field, { get: fail });
        assert.doesNotThrow(() => channel.cached([...archive, future], 8));
    }
});

test('ephemeral filtered scenes share their archive cache and preserve last-arrival scope', () => {
    const archive = fixture(), input = { memory: { archivePool: archive }, ledger: { characters: { 沈舟: { present: true } } },
        generationEnd: 8, primaryName: '沈舟', query: '我来到老渡头。', settings: { placeMemory: true } };
    const scene = buildSceneContext(input), atlas = scene.placeContext.atlas;
    assert.equal(buildSceneContext(input).placeContext.atlas, atlas);
    archive[0].placeNotes[0].aliases.push('旧船埠');
    assert.notEqual(buildSceneContext(input).placeContext.atlas, atlas);
    // A registered later arrival replaces the earlier delivery scope.
    input.query = '我来到老渡头，然后走进北城。';
    archive.push(entry(3, { placeNotes: [{ ...place('北城城门敞开。'), name: '北城', aliases: [], region: '' }] }));
    equivalent(buildSceneContext(input).currentPlaces, ['北城']);
});
