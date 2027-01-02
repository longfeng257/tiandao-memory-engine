import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, DEFAULT_SETTINGS, normalizeMemoryData, rollbackMemoryFromMessageIndex, summarizeSingleTurn } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { narrativeGroups, narrativeHints, normalizeNarrativeNotes, recallNarrative } from '../narrative-memory.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { getArchiveReadView } from '../live-archive.js';
import { mergeGrowth } from '../character-memory.js';

const clue = (extra = {}) => ({ kind: 'clue', name: '铜钱', topic: '纹路', state: '刻有鸟纹', status: 'active',
    people: [], places: ['白鹭渡'], tags: ['鸟纹'], evidence: '白鹭渡的铜钱上有鸟纹。', visibility: 'public', ...extra });
const entry = (r, ...narrativeNotes) => ({ id: `L0_${r}`, level: 0, startMessageId: 2*r-2, endMessageId: 2*r-1,
    roundRange: String(r), narrativeNotes, text: '阿绫继续赶路。' });
const story = n => Array.from({ length: 2*n }, (_, i) => ({ is_user: i % 2 === 0, mes: i % 2 ? '天色渐晚。' : '继续。' }));
function assemble(memory, chat, flags = {}, options = {}) {
    return buildChatHistoryReplacement(memory, chat, chat, { ...DEFAULT_SETTINGS, enableRetrieval: false,
        narrativeMemory: true, ...flags }, [], '阿绫', options);
}
const byKind = (plan, kind) => plan.injections.filter(x => x.kind === kind).map(x => x.text).join('\n');

test('脉络只用本段可核对的证据，私密、无依据和超长字段不会混入公开记录', () => {
    const raw = [clue(), clue(), clue({ state: '甲'.repeat(181) }), clue({ tags: ['王室'] }), clue({ evidence: '密室' }),
        clue({ name: '铜钱', evidence: '密室', visibility: 'private' })];
    const sourceText = clue().evidence + '<private>密室</private>';
    assert.deepEqual(normalizeNarrativeNotes(raw, { sourceText }), [clue(), raw.at(-1)]);
    assert.throws(() => normalizeNarrativeNotes(raw, { strict: true }), /无效/);
    assert.deepEqual(normalizeNarrativeNotes([clue({ kind: '__proto__' })]), []);
});

test('跨阶段追溯旧标签，已解不重复，私密覆盖及回退遵守时点', () => {
    const archive = [entry(280, clue({ tags: [], state: '与门锁吻合' })), entry(12, clue()),
        entry(460, clue({ status: 'resolved', state: '已经归还' })), entry(500, clue({ visibility: 'private', state: '私密转折' }))];
    const search = (query, generationEnd) => recallNarrative(archive, { scene: { query }, generationEnd });
    assert.equal(narrativeGroups(archive).length, 1);
    assert.match(search('鸟纹', 559)[0].text, /与门锁吻合/);
    assert.equal(search('鸟纹', 919).length, 0);
    assert.match(search('铜钱', 919)[0].text, /已解决/);
    assert.deepEqual(search('铜钱', 999), []);
    assert.equal(narrativeHints(archive, '铜钱', 1000), '');
    assert.match(narrativeHints(archive, '铜钱', 920), /resolved/);
    assert.deepEqual(search('铜钱', 22), []);
});

test('发生时间决定插叙后的当前脉络，明确相反状态不会通过文字重合校验', () => {
    const dated = extra => ({ kind: 'clue', name: '铜印', topic: '下落', state: '铜印遗失', status: 'active',
        people: [], places: [], tags: [], evidence: '第2天铜印遗失。', visibility: 'public', ...extra });
    const archive = [
        entry(1, dated({ occurredAt: '第2天' })),
        entry(2, dated({ state: '铜印已找回', status: 'resolved', evidence: '第5天铜印已找回。', occurredAt: '第5天' })),
        entry(3, dated({ occurredAt: '第2天' })),
    ];
    const current = recallNarrative(archive, { generationEnd: 20, scene: { query: '铜印', storyTime: '第6天' } });
    assert.equal(current.length, 1);
    assert.match(current[0].text, /已找回/);
    assert.doesNotMatch(current[0].text, /铜印遗失/);
    const reopened = recallNarrative([...archive, entry(4, dated({ state: '铜印再次遗失', evidence: '第6天铜印再次遗失。', occurredAt: '第6天' }))],
        { generationEnd: 20, scene: { query: '铜印', storyTime: '第6天' } });
    assert.match(reopened[0].text, /再次遗失/);
    const contradiction = dated({ state: '铜印已找回', evidence: '第1天铜印尚未找回。' });
    assert.deepEqual(normalizeNarrativeNotes([contradiction], { sourceText: contradiction.evidence }), []);
    assert.deepEqual(recallNarrative([entry(1, contradiction)], { scene: { query: '铜印' } }), []);
});

test('伏笔在场条件按人物唯一身份匹配本名、账本键和别名', () => {
    const note = { kind: 'clue', name: '铜印', topic: '核验', state: '可核验', status: 'active', people: [], places: [], tags: [],
        evidence: '只有沈舟在场，才可核验铜印。', visibility: 'public', trigger: { people: ['沈舟'] } };
    const archive = [entry(1, note)];
    for (const identity of ['白衣客', '沈舟', '阿舟']) {
        const text = recallNarrative(archive, { characters: { 白衣客: { canonicalName: '沈舟', aliases: ['阿舟'] } },
            scene: { people: [identity], presentPeople: [identity], loaded: [identity], query: '铜印' } })
            .map(item => item.text).join('\n');
        assert.match(text, /伏笔/);
    }
});

test('本人知道但保密的亲历只允许唯一授权，未送达和同名歧义仍受限', () => {
    const characters = { 白衣客: { canonicalName: '沈舟', aliases: ['阿舟'] }, 阿青: {} };
    const recall = (evidence, roleplayNames, extra = {}) => {
        const note = clue({ kind: 'experience', name: '沈舟', topic: '守桥', visibility: 'private',
            perspective: 'experienced', state: '决定替老人守桥', evidence });
        return recallNarrative([entry(1, note)], { characters: { ...characters, ...extra }, roleplayNames,
            scene: { people: ['沈舟'], query: '沈舟守桥' } });
    };
    for (const marker of ['私下', '暗自']) {
        const text = '沈舟' + marker + '决定替老人守桥。';
        assert.match(recall(text, ['阿舟'])[0].text, /仅限沈舟的亲历/);
        assert.deepEqual(recall(text, ['阿青']), []);
        assert.deepEqual(recall(text, []), []);
        assert.deepEqual(recall(text, ['阿舟'], { 老友: { aliases: ['阿舟'] } }), []);
        assert.deepEqual(recall(text, ['白衣客'], { 老友: { canonicalName: '沈舟' } }), []);
    }
    for (const text of ['沈舟尚未获知有人私下决定替老人守桥。', '沈舟还未收到信，老人私下决定替老人守桥。',
        '阿青瞒着沈舟私下决定替老人守桥。', '沈舟不知道阿青暗自决定替老人守桥。']) {
        assert.deepEqual(recall(text, ['沈舟']), []);
    }
});

test('当前线索的依赖、获知截止与插叙不会复活过时公开信息', () => {
    const found = clue({ status: 'resolved', state: '铜钱已找回', evidence: '第5天铜钱已找回。', occurredAt: '第5天' });
    const earlier = clue({ evidence: '第2天铜钱遗失。', occurredAt: '第2天' });
    const trigger = clue({ name: '旧信', topic: '开启', evidence: '只有铜钱找回才可开启旧信。',
        trigger: { resolved: [{ kind: 'clue', name: '铜钱', topic: '纹路' }] } });
    const recall = (later, query = '铜钱和旧信') => recallNarrative([entry(1, earlier), entry(2, later),
        entry(3, earlier), entry(4, trigger)], { scene: { query, storyTime: '第6天' } });
    assert.equal(recall(found).length, 2);
    assert.deepEqual(recall({ ...found, visibility: 'private' }), []);
    assert.deepEqual(recall({ ...found, evidence: '第5天铜钱已找回，第7天消息送达。', knownAt: '第7天' }), []);
    const verify = evidence => normalizeNarrativeNotes([{ ...found, places: [], tags: [], evidence }], { sourceText: evidence });
    assert.equal(verify('第5天铜钱已找回，但旧信尚未送达。').length, 1);
    assert.deepEqual(verify('第5天铜钱尚未被找回，旧信已找回。'), []);
});

test('本人对旧事的认知按获知时间纠正，其他人物和早期楼层不会提前获知', () => {
    const belief = clue({ kind: 'experience', name: '沈舟', topic: '真相', state: '误以为遗失', perspective: 'misunderstanding',
        evidence: '第3天沈舟误以为第2天遗失。', occurredAt: '第2天', knownAt: '第3天' });
    const correction = { ...belief, state: '得知从未遗失', perspective: 'corrected', occurredAt: '第1天', knownAt: '第5天',
        evidence: '第5天沈舟才得知第1天从未遗失。' };
    const recall = (generationEnd, name = '沈舟') => recallNarrative([entry(1, belief), entry(2, correction)], {
        generationEnd, roleplayNames: [name], characters: { 沈舟: {}, 阿青: {} }, scene: { query: '沈舟真相', storyTime: '第6天' },
    });
    assert.match(recall(1)[0].text, /误以为遗失/);
    assert.match(recall(3)[0].text, /得知从未遗失/);
    assert.deepEqual(recall(3, '阿青'), []);
});

test('同名线索不能混淆，已结束篇章可保留影响，经历区分听闻与客观事实', () => {
    const archive = [entry(1, clue(), clue({ topic: '来源', places: ['北城'], tags: [] }),
        clue({ kind: 'chapter', name: '流亡', topic: '离城', status: 'resolved', impact: '旧宅查封' }),
        clue({ kind: 'experience', name: '沈舟', perspective: 'hearsay', evidence: '沈舟听说旧宅查封。', visibility: 'private' }))];
    const recall = (scene, roleplayNames = []) => recallNarrative(archive, { scene, roleplayNames,
        characters: { 沈舟: { canonicalName: '沈舟' } } }).map(x => x.text).join('\n');
    assert.equal(recall({ query: '铜钱' }), '');
    assert.match(recall({ query: '北城的铜钱' }), /来源/);
    assert.doesNotMatch(recall({ places: ['白鹭渡'], loaded: ['沈舟'] }), /听闻/);
    assert.match(recall({ places: ['白鹭渡'] }), /遗留影响：旧宅查封/);
    assert.doesNotMatch(recall({ people: ['沈舟'], loaded: ['沈舟'] }), /听闻/);
    assert.match(recall({ people: ['沈舟'] }, ['沈舟']), /仅限沈舟的听闻/);
});

test('同一总结请求提取脉络与独立势力，存储、备份、召回和删楼形成闭环', async t => {
    const requests = [];
    const evidence = '漕帮在白鹭渡设立会馆。';
    const faction = clue({ kind: 'faction', name: '漕帮', topic: '驻地', tags: [], state: '会馆迁至白鹭渡', evidence });
    const notes = [clue(), faction, clue({ evidence: '不在原文' })];
    const payload = { l0_summary: evidence, keywords: [], narrativeNotes: [clue({ state: '不应存入根字段' })],
        worldNotes: [{ actorType: 'faction', actor: '漕帮', thread: '设馆', activity: '会馆开门', location: '白鹭渡', time: '第一天',
            stage: 'resolved', kind: 'observed', impact: 'routine', visibility: 'observable', observable: evidence, evidence }],
        stateLedger: { time: '第一天', characters: {}, archive: { narrativeNotes: notes } },
        stateUpdate: { version: 1, baseRound: 0, changes: {}, archive: { narrativeNotes: notes } } };
    t.mock.method(globalThis, 'fetch', async (_, options) => {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    for (const stateUpdateMode of ['with_summary', 'main_response', 'independent']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...DEFAULT_SETTINGS, stateUpdateMode, narrativeMemory: true, worldMode: 'routine',
            apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test', summaryRetryCount: 0 }, memory,
        { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: clue().evidence + evidence, shouldCommit: () => true });
        const prompt = requests.at(-1).messages[0].content;
        const saved = normalizeMemoryData(memory).archivePool[0];
        assert.equal(saved.narrativeNotes, undefined);
        if (stateUpdateMode === 'main_response') {
            assert.doesNotMatch(prompt, /narrativeNotes/);
            assert.equal(memory.stateSync, null);
            continue;
        }
        assert.match(prompt, stateUpdateMode === 'independent' ? /stateUpdate.archive/ : /stateLedger.archive/);
        assert.deepEqual(getArchiveReadView(memory).flatMap(item => item.narrativeNotes || []), [clue(), faction]);
        assert.equal(saved.worldNotes[0].actorType, 'faction');
        const backup = JSON.stringify(createMemoryBackup(memory, 'fixture', 123));
        const restored = parseMemoryBackup(backup, 'fixture').memory;
        assert.deepEqual(getArchiveReadView(restored).flatMap(item => item.narrativeNotes || []), [clue(), faction]);
        const chat = [...story(1), { is_user: true, mes: '去白鹭渡看看。' }];
        assert.match(byKind(assemble(restored, chat), 'narrative'), /漕帮/);
        assert.equal(byKind(assemble(restored, chat, { narrativeMemory: false }), 'narrative'), '');
        assert.equal(byKind(assemble(restored, chat.slice(0, 2), {}, { generationType: 'continue' }), 'narrative'), '');
        rollbackMemoryFromMessageIndex(restored, 1);
        assert.equal(narrativeGroups(getArchiveReadView(restored)).length, 0);
    }
    assert.equal(requests.length, 3);
});

test('300 轮后重访白鹭渡，24 条异地支线不会挤走已采纳的复航告示', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.time = '第300天';
    memory.archivePool = Array.from({ length: 300 }, (_, i) => entry(i+1));
    memory.archivePool[0].placeNotes = [{ name: '白鹭渡', region: '', aliases: ['旧渡口'], people: [], kind: 'event', evidence: '白鹭渡停航待修。', visibility: 'public' }];
    for (let i = 1; i <= 25; i++) memory.archivePool[i].worldNotes = [{ id: 'ship' + i, actor: '船工' + i, thread: '修船', activity: '完工',
        location: i === 1 ? '白鹭渡' : '外港' + i, time: '第2天', stage: 'resolved', kind: 'proposed', impact: 'routine', visibility: 'observable',
        observable: i === 1 ? '复航告示' : '异地消息', evidence: '又过了一天。', decision: 'accepted' }];
    for (const mes of ['回白鹭渡看看。', '回旧渡口看看。']) {
        const plan = assemble(memory, [...story(300), { is_user: true, mes }], { placeMemory: true, worldMode: 'routine' });
        assert.match(byKind(plan, 'place'), /停航待修/);
        assert.match(byKind(plan, 'world'), /复航告示/);
        assert.doesNotMatch(byKind(plan, 'world'), /异地消息/);
    }
});

test('renamed experience owners keep a stable key and require explicit host authorization', () => {
    const characters = { 'char-7': { canonicalName: '沈舟', aliases: ['林舟'] }, 阿绫: { canonicalName: '阿绫', aliases: [] } };
    const earlier = { ...clue({ kind: 'experience', name: '林舟', topic: '旧约', state: '林舟记得旧约内容', perspective: 'experienced',
        evidence: '林舟答应替阿绫保管旧信。', visibility: 'private' }) };
    const later = { ...clue({ kind: 'experience', name: '沈舟', topic: '旧约', state: '沈舟仍记得旧信', perspective: 'experienced',
        evidence: '沈舟仍记得替阿绫保管旧信。', visibility: 'private' }) };
    const archive = [entry(1, earlier), entry(2, later)];
    const [normalized] = normalizeNarrativeNotes([earlier], { characters, fromModel: true });
    assert.equal(normalized.ownerEntityId, 'char-7');
    const groups = narrativeGroups(archive, Infinity, characters);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].ownerEntityId, 'char-7');
    const recall = roleplayNames => recallNarrative(archive, { groups, characters, roleplayNames,
        scene: { people: ['沈舟'], loaded: ['char-7'], query: '沈舟旧约' } }).map(item => item.text).join('\n');
    assert.doesNotMatch(recall([]), /仍记得旧信/);
    assert.match(recall(['沈舟']), /仅限沈舟的亲历/);
    assert.match(recall(['林舟']), /仍记得旧信/);
    const ambiguous = { ...characters, 另一个人: { canonicalName: '另一个人', aliases: ['林舟'] } };
    assert.doesNotMatch(recallNarrative(archive, { characters: ambiguous, roleplayNames: ['林舟'],
        scene: { people: ['林舟'], loaded: ['char-7'], query: '林舟旧约' } }).map(item => item.text).join('\n'), /旧信/);
});


test('代词重逢取回本人知晓的关系，旧借债和他人私下习惯不外泄，200 人账本不会被裁掉', () => {
    const m = createEmptyMemoryData();
    const growth = mergeGrowth([], [{ dimension: 'relationship', key: '信任', target: '阿绫', state: '私下决定疏远',
        evidence: '不让阿绫知道那封信。', behavior: '谈行程时只报出发时间' }], 1);
    const chars = m.stateLedger.characters;
    chars.阿绫 = { present: true, importance: 'core' };
    chars.沈舟 = { present: false, importance: 'core', growth, lastSeenRound: 1 };
    for (let i = 0; i < 198; i++) chars['商人' + i] = { present: false, importance: 'supporting', inventory: ['水壶', '路引'], location: '北城' };
    m.archivePool = [{ ...entry(1), postStateSnapshot: { characters: { 沈舟: { present: true } } },
        relationNotes: [{ from: '沈舟', to: '阿绫', fromKey: '沈舟', toKey: '阿绫', kind: 'debt', topic: '借款', status: 'active', visibility: 'public', knownBy: [], evidence: '借走三十两。' },
            { from: '沈舟', to: '阿绫', kind: 'other', topic: '借贷关系', state: '仍是阿绫的债务人', status: 'active', visibility: 'public', knownBy: ['阿绫'] }] },
        { ...entry(2), postStateSnapshot: { characters: { 沈舟: { present: false } } } }];
    const chat = [...story(300), { is_user: false, mes: '多年后，沈舟推门而入。' }, { is_user: true, mes: '我看着他。' }];
    const scoped = assemble(m, chat, { scopedLedger: true, relationshipMemory: true });
    assert.match(byKind(scoped, 'relationship'), /仍是阿绫的债务人/);
    assert.match(byKind(scoped, 'reunion'), /第 2 轮/);
    assert.doesNotMatch(scoped.text, /借走三十两|只报出发时间|私下决定疏远|不让阿绫知道|商人197/);
    assert.match(scoped.sceneSummary, /1\/200 人（阿绫/);
    const full = assemble(m, chat, { scopedLedger: false });
    assert.doesNotMatch(full.text, /商人197|水壶|路引|私下决定疏远/);
    const self = assemble(m, chat, { scopedLedger: false, relationshipMemory: true }, { roleplayNames: ['沈舟'] });
    assert.match(byKind(self, 'ledger'), /私下决定疏远/);
    assert.equal(Object.keys(chars).length, 200);
    assert.deepEqual(chars.商人197.inventory, ['水壶', '路引']);
});
