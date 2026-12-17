import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInjectedMemoryPrompt } from '../memory-engine.js';

const people = [
    { key: 'lan-record', canonical: '林岚', alias: '青鹭', state: '私下决定留在北境', view: '北塔密室藏有蓝色印章' },
    { key: 'zhou-record', canonical: '沈舟', alias: '归帆', state: '私下决定调查旧港', view: '西港暗格藏有红色账册' },
    { key: 'yu-record', canonical: '顾雨', alias: '听雨', state: '私下决定返回山城', view: '山城地窖藏有白色信笺' },
];
const sharedAlias = '共用署名';

function memoryFixture() {
    return { stateLedger: { characters: Object.fromEntries(people.map(person => [person.key, {
        canonicalName: person.canonical,
        aliases: [person.alias, sharedAlias],
        importance: 'core', importanceReason: '持续参与主线的独立角色',
        present: false,
        viewTarget: person.view, viewTargetVisible: true, viewSeenRound: 5,
        growth: [{ key: '去留判断', dimension: 'cognition', target: '', state: person.state,
            evidence: person.canonical + '心中作出了决定', sourceRound: 5, phase: 'stable', turningPoint: true }],
    }])) } };
}

function inject(memory, options = {}) {
    return buildInjectedMemoryPrompt(memory, [], '', { ledgerOnly: true, currentRound: 5, ...options });
}

// Assert ownership within rendered character blocks, not merely somewhere in the prompt.
function characterBlocks(prompt) {
    return new Map([...prompt.matchAll(/^- \*\*【([^】]+)】\*\*([\s\S]*?)(?=^- \*\*【|^- \*\*未完成约定|<\/tiandao_memory_system>)/gm)]
        .map(([, name, body]) => [name, body]));
}

function assertPrivateAccess(prompt, selected) {
    const blocks = characterBlocks(prompt);
    for (const person of people) {
        const block = blocks.get(person.canonical);
        if (selected.includes(person.key)) {
            assert.ok(block, person.canonical + ' must have an owner-labeled character block');
            assert.ok(block.includes(person.state), person.canonical + ' must recall their own private growth');
            assert.ok(block.includes(person.view), person.canonical + ' must recall their own private view');
            assert.match(block, /私下所见（第 5 轮，仅此角色知晓，严禁外传）/);
        } else {
            assert.ok(!prompt.includes(person.state), person.canonical + ' private growth must remain hidden');
            assert.ok(!prompt.includes(person.view), person.canonical + ' private view must remain hidden');
        }
        if (block) for (const other of people.filter(other => other.key !== person.key)) {
            assert.ok(!block.includes(other.state), person.canonical + ' block must not contain ' + other.canonical + ' private growth');
            assert.ok(!block.includes(other.view), person.canonical + ' block must not contain ' + other.canonical + ' private view');
        }
    }
}

for (const field of ['key', 'canonical', 'alias']) test(`roleplayNames exact unique ${field} resolves to its ledger owner, even when offstage and not loaded`, () => {
    for (const person of people) {
        const memory = memoryFixture();
        const before = structuredClone(memory);
        const prompt = inject(memory, { roleplayNames: [person[field]], loadedCharacters: [] });
        assertPrivateAccess(prompt, [person.key]);
        assert.deepEqual(memory, before);
    }
});

test('shared alias ambiguity cannot unlock either owner or hide an independently selected unique owner', () => {
    const memory = memoryFixture();
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias] }), []);
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias, people[2].alias] }), [people[2].key]);
    // Selection must not depend on which matching owner was inserted first.
    memory.stateLedger.characters = Object.fromEntries(Object.entries(memory.stateLedger.characters).reverse());
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias] }), []);
});

test('duplicate canonical names and partial or unknown names cannot authorize a private viewpoint', () => {
    const memory = memoryFixture();
    for (const name of ['林', '岚', '青', '鹭', '林岚的同伴', '青鹭来访', '不存在的角色']) {
        assertPrivateAccess(inject(memory, { roleplayNames: [name] }), []);
    }
    memory.stateLedger.characters[people[1].key].canonicalName = people[0].canonical;
    const ambiguous = inject(memory, { roleplayNames: [people[0].canonical] });
    for (const person of people) {
        assert.ok(!ambiguous.includes(person.state));
        assert.ok(!ambiguous.includes(person.view));
    }
});

test('viewTargetVisible=false hides the selected owner view without hiding their private growth', () => {
    for (const field of ['key', 'canonical', 'alias']) {
        const memory = memoryFixture();
        const person = people[0];
        memory.stateLedger.characters[person.key].viewTargetVisible = false;
        const prompt = inject(memory, { roleplayNames: [person[field]] });
        const block = characterBlocks(prompt).get(person.canonical);
        assert.ok(block?.includes(person.state));
        assert.ok(!prompt.includes(person.view));
        assert.doesNotMatch(block, /私下所见/);
        for (const other of people.slice(1)) {
            assert.ok(!prompt.includes(other.state));
            assert.ok(!prompt.includes(other.view));
        }
    }
});

test('multiple explicit ledger keys expose only their own labeled growth and private views', () => {
    const memory = memoryFixture();
    for (const character of Object.values(memory.stateLedger.characters)) character.present = true;
    const selected = [people[0].key, people[1].key];
    const prompt = inject(memory, { roleplayNames: selected, sceneCharacters: people.map(person => person.key), includeGrowthIdentity: true });
    assertPrivateAccess(prompt, selected);
    assert.equal((prompt.match(/私下所见（/g) || []).length, selected.length);
    for (const person of people.slice(0, 2)) {
        assert.equal((prompt.match(new RegExp(`^- \\*\\*【${person.canonical}】\\*\\*`, 'gm')) || []).length, 1);
    }
});

test('being present, in scene or loaded does not authorize private growth or views', () => {
    const memory = memoryFixture();
    const keys = people.map(person => person.key);
    for (const character of Object.values(memory.stateLedger.characters)) character.present = true;
    const prompt = inject(memory, { sceneCharacters: keys, loadedCharacters: keys, includeGrowthIdentity: true });
    assert.equal(characterBlocks(prompt).size, people.length);
    assertPrivateAccess(prompt, []);
    assertPrivateAccess(inject(memory, { roleplayNames: [people[0].alias], sceneCharacters: keys, loadedCharacters: keys }), [people[0].key]);
});

test('currentRound expires owner tentative growth through engine injection without removing stored observations', () => {
    const memory = memoryFixture();
    const person = people[0];
    const observation = { key: '核查习惯', dimension: 'cognition', target: '', state: '私下开始怀疑交班记录',
        evidence: '林岚心中怀疑交班记录', sourceRound: 5, phase: 'tentative', turningPoint: false,
        behavior: '逐页比对', situation: '交班' };
    memory.stateLedger.characters[person.key].growth.push(observation);
    const before = structuredClone(memory);
    const options = { roleplayNames: [person.alias], sceneCharacters: [person.key], contextText: '交班', snapshotRound: 5 };
    const atBoundary = inject(memory, { ...options, currentRound: 35 });
    assert.ok(atBoundary.includes(observation.state));
    assert.ok(atBoundary.includes(observation.behavior));
    const expired = inject(memory, { ...options, currentRound: 36 });
    assert.ok(!expired.includes(observation.state));
    assert.ok(!expired.includes(observation.behavior));
    assertPrivateAccess(expired, [person.key]);
    assert.deepEqual(memory, before);
});
