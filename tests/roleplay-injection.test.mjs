import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStateChanges, buildInjectedMemoryPrompt, mergeStateLedger } from '../memory-engine.js';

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
        const block = blocks.get(person.canonical) ?? blocks.get(person.key);
        if (selected.includes(person.key)) {
            assert.ok(block, person.canonical + ' must have an owner-labeled character block');
            assert.ok(block.includes(person.state), person.canonical + ' must recall their own private growth');
            assert.ok(block.includes(person.view), person.canonical + ' must recall their own private view');
            assert.match(block, /私下所见(?: id="viewTarget")?: /);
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

test('a shared alias prevents a private viewpoint even alongside one unambiguous name', () => {
    const memory = memoryFixture();
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias] }), []);
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias, people[2].alias] }), []);
    // Selection must not depend on which matching owner was inserted first.
    memory.stateLedger.characters = Object.fromEntries(Object.entries(memory.stateLedger.characters).reverse());
    assertPrivateAccess(inject(memory, { roleplayNames: [sharedAlias] }), []);
    memory.stateLedger.characters[people[1].key].aliases.push(people[0].key);
    assertPrivateAccess(inject(memory, { roleplayNames: [people[0].key] }), []);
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

test('a shared prompt with several actors contains only their common scene information', () => {
    const memory = memoryFixture();
    for (const character of Object.values(memory.stateLedger.characters)) character.present = true;
    const selected = [people[0].key, people[1].key];
    const prompt = inject(memory, { roleplayNames: selected, sceneCharacters: people.map(person => person.key), includeGrowthIdentity: true });
    assertPrivateAccess(prompt, []);
    assert.doesNotMatch(prompt, /私下所见|长期成长|别名\/称号/);
    for (const person of people.slice(0, 2)) {
        assert.ok(characterBlocks(prompt).has(person.key));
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

test('tentative growth stays available for consolidation without being asserted as stable growth', () => {
    const memory = memoryFixture();
    const person = people[0];
    const observation = { key: '核查习惯', dimension: 'cognition', target: '', state: '私下开始怀疑交班记录',
        evidence: '林岚心中怀疑交班记录', sourceRound: 5, phase: 'tentative', turningPoint: false,
        behavior: '逐页比对', situation: '交班' };
    memory.stateLedger.characters[person.key].growth.push(observation);
    const before = structuredClone(memory);
    const options = { roleplayNames: [person.alias], sceneCharacters: [person.key], contextText: '交班 北塔密室', snapshotRound: 5 };
    for (const currentRound of [5, 35, 36]) {
        const prompt = inject(memory, { ...options, currentRound });
        assert.ok(!prompt.includes(observation.state));
        assert.ok(!prompt.includes(observation.behavior));
        assertPrivateAccess(prompt, [person.key]);
    }
    assert.deepEqual(memory, before);
});

test('扮演小满只收到本人的经历和认知，在场者的衣物可见，行动和身体里的秘密不外发', () => {
    const memory = { stateLedger: { time: '2026.01.12', characters: {
        沈知微: { present: true, wear: '月白衬衫（袖口卷起）', bodyStatus: '为假死计划服下解药',
            location: '北岸接应处', statusAndAction: '暗中送裴行舟出城', viewTarget: '裴行舟还活着',
            inventory: ['接应密信'], experiences: [{ id: 'plan', body: '两人预先合谋' }] },
        小满: { present: true, experiences: [{ id: 'witness', body: '亲眼见沈知微杀死裴行舟' }],
            knowledge: [{ id: 'death', body: '裴行舟死了' }, { id: 'rumor', body: '听说渡口有人见过他', time: '2026.01.19' },
                { id: 'reveal', body: '亲眼见他生还', sourceRound: 6 }] },
        裴行舟: { present: false, wear: '深蓝长衫', location: '渡口客栈' },
    } } };
    const before = structuredClone(memory);
    const act = (roleplayNames, extra = {}) => buildInjectedMemoryPrompt(memory, [], '沈知微', {
        ledgerOnly: true, currentRound: 5, roleplayNames, includeGrowthIdentity: true, ...extra,
    });
    for (const roleplayNames of [['小满'], [], ['未知人物'], ['沈知微', '小满']]) {
        const prompt = act(roleplayNames);
        assert.match(prompt, /月白衬衫：袖口卷起/);
        assert.doesNotMatch(prompt, /假死|合谋|出城|生还|还活着|误以为|接应|深蓝长衫|渡口/);
        const subject = characterBlocks(prompt).get('沈知微');
        assert.doesNotMatch(subject, /当前行动|身体状态|归档时地点/);
        if (roleplayNames[0] === '小满') {
            assert.match(prompt, /亲眼见沈知微杀死裴行舟/);
            assert.match(prompt, /裴行舟死了/);
        } else assert.doesNotMatch(prompt, /亲眼见|裴行舟死了/);
    }
    const owner = act(['沈知微']);
    for (const secret of ['合谋', '接应密信', '假死计划', '裴行舟还活着', '暗中送裴行舟出城']) assert.ok(owner.includes(secret));
    assert.doesNotMatch(owner, /裴行舟死了/);
    memory.stateLedger.time = '2026.01.19';
    assert.match(act(['小满']), /听说渡口有人见过他/);
    assert.doesNotMatch(act(['小满']), /亲眼见他生还/);
    assert.match(act(['小满'], { currentRound: 6 }), /亲眼见他生还/);
    memory.stateLedger.time = before.stateLedger.time;
    assert.doesNotMatch(act(['小满']), /渡口|生还/);
    assert.deepEqual(memory, before);
});

for (const full of [false, true]) test((full ? '完整整理' : '增量整理') + '关闭关系后只发送本人当前仍来自状态栏的定向数值', () => {
    const initial = { characters: { 小满: { variables: { relationships: { 沈知微: { 关系阶段: '旧交', 戒备: 95 } } } }, 沈知微: {} } };
    const write = (old, round, characters, options) => full
        ? mergeStateLedger(old, { characters }, round, undefined, undefined, options)
        : applyStateChanges(old, { version: 1, baseRound: round - 1, changes: { characters } }, round, undefined, options);
    const read = (stateLedger, name) => buildInjectedMemoryPrompt({ stateLedger }, [], '沈知微', {
        roleplayNames: [name], relationshipMemory: false, ledgerOnly: true,
    });
    const first = write(initial, 1, {}, { relationshipMemory: false, statusText: '『小满→沈知微：信任度0｜关系阶段决裂｜好感度-5%』' });
    assert.equal(first.characters.小满.variables.relationships.沈知微.关系阶段, '旧交');
    const text = read(first, '小满');
    assert.match(text, /"信任度":0/);
    assert.match(text, /"好感度":"-5%"/);
    assert.doesNotMatch(text, /旧交|决裂|戒备/);
    assert.doesNotMatch(read(first, '沈知微'), /信任度|好感度/);
    const second = write(first, 2, { 小满: { variables: { relationships: { 沈知微: { 信任度: 42, 好感度: '-5%' } } } } },
        { relationshipMemory: true });
    assert.doesNotMatch(read(second, '小满'), /信任度|好感度/);
});
