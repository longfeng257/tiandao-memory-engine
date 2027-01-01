import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneContext } from '../scene-memory.js';

const entry = (round, fields = {}) => ({ level: 0, roundRange: String(round), startMessageId: 2 * round - 2,
    endMessageId: 2 * round - 1, text: '', ...fields });
const snapshot = present => ({ characters: { 沈舟: { present: true }, 白衣客: { present } } });
const delta = present => ({ t: 'o', v: { characters: { t: 'o', v: { 白衣客: { t: 'o', v: {
    present: { t: 'v', v: present }, viewTarget: { t: 'v', v: '密信内容' },
} } } } } });
const place = (kind, evidence, overrides) => ({ name: '旧渡口', region: '', aliases: ['老渡头'], kind,
    people: ['沈舟', '阿绫'], visibility: 'public', evidence, ...overrides });
const relation = (topic, extra = {}) => ({ from: '阿绫', to: '沈舟', kind: 'promise', topic, status: 'active',
    visibility: 'public', knownBy: [], evidence: '阿绫对沈舟公开许诺' + topic, ...extra });

function fixture() {
    return {
        primaryName: '沈舟', generationEnd: 20, query: '我又见到了阿绫。', messages: [],
        settings: { scopedLedger: true, placeMemory: true, relationshipMemory: true },
        ledger: { characters: {
            沈舟: { present: true, location: '西厢' },
            白衣客: { present: false, canonicalName: '林绫', aliases: ['阿绫', '小林', '队长'], lastSeenRound: 1,
                location: '远方港口', inventory: ['铜印：私藏在袖口'], placedItems: ['青瓷杯：放在桌面'],
                viewTarget: '密信内容', growth: [{ dimension: 'relationship', state: '隐秘心意' }] },
            林峰: { present: false, aliases: ['小林', '老林'], location: '北岸' },
        }, todosAndPromises: [{ text: '私人待办', ownerId: '白衣客' }] },
        memory: { stateLedger: { characters: { 未来人: { present: true } } }, archivePool: [
            entry(1, { postStateSnapshot: snapshot(true), keywords: ['赈灾账册'],
                placeNotes: [place('event', '沈舟和阿绫一起修复石桥。')],
                relationNotes: [relation('归还玉佩'), relation('独家情报', { visibility: 'limited' })] }),
            entry(2, { postStateDelta: delta(false), placeNotes: [place('left', '阿绫离开旧渡口。', { people: ['阿绫'] })] }),
            entry(3, { postStateDelta: { t: 'o', v: {} }, relationNotes: [relation('离开后新承诺')] }),
        ] },
    };
}

test('默认使用场景词且完整显示，开启按需账本只加载在场、关联人物和主视角', () => {
    const input = fixture();
    input.settings = {};
    input.query = '继续';
    input.messages = [{ mes: '阿绫留下赈灾账册。只在原文出现的长句。' }, { mes: '继续', is_user: true }];
    const original = structuredClone(input);
    const full = buildSceneContext(input);
    assert.deepEqual(full.people, ['沈舟', '白衣客']);
    assert.deepEqual(full.loaded, ['沈舟', '白衣客', '林峰']);
    assert.deepEqual(full.places, ['西厢']);
    assert.match(full.query, /^继续/);
    assert.match(full.query, /林绫/);
    assert.match(full.query, /赈灾账册/);
    assert.doesNotMatch(JSON.stringify(full), /长句|远方港口|未来人/);
    assert.deepEqual(input, original);
    input.settings.scopedLedger = true;
    const scoped = buildSceneContext(input);
    assert.deepEqual(scoped.loaded, ['沈舟', '白衣客']);
    assert.match(scoped.reasons.沈舟, /在场/);
    assert.match(scoped.reasons.白衣客, /正文/);
    input.ledger.characters.沈舟.present = false;
    assert.match(buildSceneContext(input).reasons.沈舟, /主视角/);
});

test('同名别称、泛称、较长姓名内的短名及英文单词片段不会激活其他人', () => {
    const input = fixture();
    Object.assign(input.ledger.characters, { 林: { present: false }, Ann: { present: false }, Anna: { present: false } });
    input.query = '小林回来了。队长遇见了ＡＮＮＡ，叫来Joann。';
    const scene = buildSceneContext(input);
    assert.deepEqual(scene.loaded, ['沈舟', 'Anna']);
    assert.deepEqual(scene.reunions, []);
    input.query = '见到了林绫';
    assert.deepEqual(buildSceneContext(input).loaded, ['沈舟', '白衣客']);
});

test('按稳定物品名而非描述定位人物，共有物品不猜归属', () => {
    const input = fixture();
    for (const name of ['铜印', '青瓷杯']) {
        input.query = '我拿起' + name;
        const scene = buildSceneContext(input);
        assert.match(scene.reasons.白衣客, /物品/);
        assert.deepEqual(scene.reunions, []);
        assert.doesNotMatch(JSON.stringify(scene), /私藏|桌面/);
    }
    input.ledger.characters.林峰.inventory = ['铜印：另一个'];
    input.query = '铜印被私藏在袖口';
    assert.deepEqual(buildSceneContext(input).loaded, ['沈舟']);
});

test('只读取受限最近正文，不读取署名、状态、私密标签、合成消息或截止点后的原文', () => {
    const input = fixture();
    input.query = '继续';
    input.settings.targetContentTags = 'story';
    input.messages = [{ mes: '林峰' }, ...Array.from({ length: 7 }, () => ({ mes: '雨停了' })),
        { name: '林峰', mes: '阿绫<story>空巷<private>林峰</private><think>林峰</think><suwei_state>阿绫</suwei_state></story>' },
        { mes: '阿绫', is_system: true }, { mes: '阿绫', extra: { suwei_history: true } }, { mes: '阿绫', visibility: 'private' },
        { mes: '阿绫', sourceIndex: 21 }];
    assert.deepEqual(buildSceneContext(input).loaded, ['沈舟']);
    const empty = buildSceneContext({ ...input, generationEnd: -1 });
    assert.deepEqual(empty, { query: '', people: [], places: [], loaded: [], reasons: {}, reunions: [] });
});

test('地点采用最近明确到达的地点，地点档案和公开关系话题独立受开关控制', () => {
    const input = fixture();
    input.query = '我走进老渡头，打听归还玉佩的事。';
    const scene = buildSceneContext(input);
    assert.deepEqual(scene.places, ['旧渡口']);
    assert.match(scene.reasons.白衣客, /话题/);
    assert.deepEqual(scene.reunions, []);
    input.settings = { scopedLedger: true };
    const disabled = buildSceneContext(input);
    assert.deepEqual(disabled.places, ['西厢']);
    assert.deepEqual(disabled.loaded, ['沈舟']);
    input.settings.sceneMemory = false;
    assert.equal(buildSceneContext(input).query, input.query);
});

test('NPC movement, quoted recollection and departure do not replace the player scene', () => {
    const base = {
        primaryName: '沈舟', generationEnd: 2, settings: { scopedLedger: true, sceneMemory: true },
        ledger: { characters: {
            沈舟: { present: true, location: '客栈' },
            阿绫: { present: true, location: '客栈' },
            船夫: { present: false, location: '码头' },
        }, todosAndPromises: [] }, memory: { archivePool: [] },
    };
    const build = query => buildSceneContext({ ...base, query, messages: [{ is_user: true, mes: query, sourceIndex: 2 }] });
    const npcMove = build('我留在客栈。阿绫独自走进码头。');
    assert.deepEqual(npcMove.places, ['客栈']);
    assert.deepEqual(npcMove.present, ['沈舟']);
    const quote = build('我留在客栈。阿绫说：“昨夜我走进码头。”');
    assert.deepEqual(quote.places, ['客栈']);
    assert.deepEqual(quote.present, ['沈舟', '阿绫']);
    const departure = build('我留在客栈。阿绫离开了。');
    assert.deepEqual(departure.places, ['客栈']);
    assert.deepEqual(departure.present, ['沈舟']);
    assert.deepEqual(build('我走进码头。').places, ['码头']);
    base.ledger.characters.阿舟 = { present: true, location: '客栈' };
    assert.deepEqual(build('我留在客栈，阿舟和阿绫一起走进码头。').present, ['沈舟']);
    const cut = build('镜头切到阿舟，他正站在码头。');
    assert.deepEqual(cut.places, ['码头']);
    assert.deepEqual(cut.present, ['阿舟']);
    assert.deepEqual(build('阿舟说：“他正站在码头。”').places, ['客栈']);
});

test('重逢取实际离场的增量时点，保留当时公开单向承诺和共同经历', () => {
    const input = fixture();
    input.memory.archivePool.reverse();
    const scene = buildSceneContext(input);
    assert.equal(scene.reunions.length, 1);
    const [hit] = scene.reunions;
    assert.equal(hit.key, '白衣客');
    assert.equal(hit.roundRange, '2');
    assert.equal(hit.endMessageId, 3);
    assert.match(hit.text, /重逢.*旧渡口/);
    assert.match(hit.text, /阿绫 → 沈舟.*归还玉佩/);
    assert.match(hit.text, /共同经历.*修复石桥/);
    assert.doesNotMatch(JSON.stringify(scene), /独家情报|密信内容|隐秘心意|私人待办|离开后新承诺|未来人/);
    input.settings.sceneMemory = false;
    assert.deepEqual(buildSceneContext(input).reunions, []);
});

test('重逢中的旧互动只作为当时的经历，不带出未触发的纪念日和限定记录', () => {
    const input = fixture();
    input.memory.archivePool[0].relationNotes = [
        relation('交钥匙', { kind: 'other', state: '将钥匙交给沈舟，允许他主导今晚的行动' }),
        relation('私下交谈', { kind: 'interaction', visibility: 'limited' }),
        relation('庆功日', { kind: 'anniversary', time: '10月1日' }),
    ];
    const text = buildSceneContext(input).reunions[0].text;
    assert.match(text, /相处经历（仅限当时）.*交钥匙/);
    assert.doesNotMatch(text, /私下交谈|庆功日|当时公开其他身份/);
    input.viewerIds = ['沈舟'];
    assert.doesNotMatch(buildSceneContext(input).reunions[0].text, /交钥匙/);
    input.memory.archivePool[0].relationNotes[0].knownBy = ['沈舟'];
    assert.match(buildSceneContext(input).reunions[0].text, /交钥匙/);
    input.ledger.time = '2026.03.01';
    input.memory.archivePool[0].relationNotes[0].time = '2026.03.10';
    assert.doesNotMatch(buildSceneContext(input).reunions[0].text, /交钥匙/);
});

test('重逢回忆引用手改后的地点事件，避免再次播报未修改的原文', () => {
    const input = fixture();
    input.memory.archivePool[0].placeNotes[0].event = '一起重修码头';
    const text = buildSceneContext(input).reunions[0].text;
    assert.match(text, /一起重修码头/);
    assert.doesNotMatch(text, /修复石桥/);
});

test('历史关系改为限定后不复述老版本，未公开地点、无关双方的经历不加入', () => {
    const input = fixture();
    input.memory.archivePool[2].relationNotes.push(relation('归还玉佩', { visibility: 'limited' }));
    input.memory.archivePool[0].placeNotes = [place('event', '秘密事件', { visibility: 'private' }),
        place('event', '其他人的经历', { people: ['阿绫', '林峰'] })];
    input.memory.archivePool[1].text = '沈舟和阿绫一起修好小舟。阿绫私下偷听消息。';
    const [hit] = buildSceneContext(input).reunions;
    assert.match(hit.text, /修好小舟/);
    assert.doesNotMatch(hit.text, /玉佩|秘密事件|其他人的经历|偷听/);
});

test('多次离场只取最近一次，短时返回不重复长篇回忆，明确时间跳跃优先', () => {
    const input = fixture();
    input.memory.archivePool.push(entry(8, { postStateSnapshot: snapshot(true) }), entry(9, { postStateDelta: delta(false) }));
    const [hit] = buildSceneContext(input).reunions;
    assert.equal(hit.endMessageId, 17);
    assert.match(hit.text, /短时/);
    assert.doesNotMatch(hit.text, /修复石桥|玉佩/);
    input.query = '三年后，我终于又见到了阿绫。';
    assert.match(buildSceneContext(input).reunions[0].text, /重逢/);
});

test('仅提及、转述、假设和已离开的角色不触发重逢，续写时保留原时序', () => {
    const input = fixture();
    for (const query of ['还记得阿绫吗？', '听说阿绫回来了。', '如果见到阿绫就好了。', '我没能见到阿绫', '阿绫的信到了。', '阿绫离开了']) {
        assert.deepEqual(buildSceneContext({ ...input, query }).reunions, [], query);
    }
    input.messages = [{ is_user: true, mes: input.query }, { mes: '阿绫离开了。' }];
    assert.deepEqual(buildSceneContext(input).reunions, []);
    input.messages = [{ mes: '阿绫推门进来。', sourceIndex: 1 }];
    input.query = '继续';
    assert.deepEqual(buildSceneContext(input).reunions, []);
});

test('代写和续写截止点排除未来归档、未来状态、无边界及高层条目', () => {
    const input = fixture();
    input.generationEnd = 10;
    const hidden = { postStateSnapshot: snapshot(false), relationNotes: [relation('未来承诺')],
        placeNotes: [place('event', '未来经历')], keywords: ['未来话题'] };
    input.memory.archivePool.push(entry(6, hidden), entry(5, { ...hidden, stateMessageId: 11 }),
        entry(4, { ...hidden, endMessageId: null }), entry(4, { ...hidden, level: 1 }));
    input.messages = [{ mes: '未来话题', sourceIndex: 11 }];
    const result = buildSceneContext(input);
    assert.equal(result.reunions[0].endMessageId, 3);
    assert.doesNotMatch(JSON.stringify(result), /未来/);
    input.generationEnd = 2;
    assert.deepEqual(buildSceneContext(input).reunions, []);
});

test('缺少人物账本时承接上条正文的主语，公开地点和关系人名也可成为查询词', () => {
    const input = { generationEnd: 9, messages: [{ mes: '沈舟推门而入。' }, { mes: '我看着他', is_user: true }], query: '我看着他' };
    const scene = buildSceneContext(input);
    assert.match(scene.query, /沈舟/);
    assert.doesNotMatch(scene.query, /推门而入/);
    assert.deepEqual(scene.people, []);
    assert.deepEqual(scene.loaded, []);
    input.messages = [{ mes: '窗边的人名叫沈舟。' }];
    input.memory = fixture().memory;
    for (const settings of [{ relationshipMemory: true }, { placeMemory: true }]) {
        assert.match(buildSceneContext({ ...input, settings }).query, /沈舟/);
    }
    assert.doesNotMatch(buildSceneContext(input).query, /沈舟/);
});

test('过长的共同经历和约定整条略过，不引用半句', () => {
    const input = fixture();
    const long = '沈舟和阿绫共同修复' + '长桥'.repeat(45);
    input.memory.archivePool[0].placeNotes = [place('event', long), place('promise', long, { thread: '修桥' })];
    input.memory.archivePool[1].text = long;
    assert.doesNotMatch(buildSceneContext(input).reunions[0].text, /长桥|共同经历|当时约定记录/);
});

test('无关场景无需复制历史账本、读取证据或构建关系索引', () => {
    const input = fixture();
    input.query = '继续';
    const fail = () => assert.fail('无关归档内容被读取');
    const first = input.memory.archivePool[0];
    Object.defineProperty(first, 'postStateSnapshot', { get: fail });
    Object.defineProperty(first.placeNotes[0], 'evidence', { get: fail });
    Object.defineProperty(first.relationNotes[0], 'fromKey', { get: fail });
    assert.deepEqual(buildSceneContext(input).loaded, ['沈舟']);
});

test('刚归档的再次入场能承接代词，后续轮次不重复提示', () => {
    const input = fixture();
    input.ledger.characters.白衣客.present = true;
    input.query = '我看着她。';
    input.memory.archivePool.push(entry(10, { postStateDelta: delta(true) }));
    assert.equal(buildSceneContext(input).reunions[0].endMessageId, 3);
    input.generationEnd = 22;
    assert.deepEqual(buildSceneContext(input).reunions, []);
});

test('无历史出入证据的场外角色、已在场多轮的角色都不虚构再见', () => {
    const input = fixture();
    input.query = '林峰回来了。';
    assert.deepEqual(buildSceneContext(input).reunions, []);
    input.query = '阿绫又回来了。';
    input.memory.archivePool.push(entry(4, { postStateSnapshot: snapshot(true) }));
    input.ledger.characters.白衣客.present = true;
    assert.deepEqual(buildSceneContext(input).reunions, []);
});
