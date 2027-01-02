import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWorldThreads, normalizeWorldNotes, worldExtractionRule, worldProgressForPrompt,
    worldStoryHints, worldStoryRecords, WORLD_PROMPT_LIMITS, worldDeliveryOverview } from '../world-story.js';
import { buildPlaceAtlas } from '../place-memory.js';
import { cachedWorldStoryRecords } from '../archive-index-cache.js';
import { buildLiveArchiveSource, getArchiveReadView } from '../live-archive.js';
import { createEmptyMemoryData, DEFAULT_SETTINGS, recordStateLedger, rollbackLiveState, extractStateChanges,
    summarizeSingleTurn, buildChatMessageFingerprint, reconcileMemoryAfterMessageDeletion } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { renderNarrativeView } from '../narrative-view.js';
import { buildStateUpdateInstruction, readMainResponseState } from '../state-protocol.js';
import { archiveRecordKey, changeArchiveRecord, playerArchiveView } from '../archive-records.js';

const characters = { 阿青: { present: true, location: '客栈' }, 沈舟: { present: false, location: '码头' },
    阿绫: { present: true, aliases: ['小绫', '领班'] }, 阿兰: { present: true, aliases: ['领班'] }, 阿远: { present: false } };
const settings = { ...DEFAULT_SETTINGS, worldMode: 'review', narrativeMemory: true, sceneMemory: true,
    autoHideOldMessages: false, enableRetrieval: false, useEmbeddingApi: false };
const note = (id, extra = {}) => ({ id, actor: '沈舟', thread: '渡运', messageKey: '船期', channel: '驿报',
    time: '第1天', stage: 'active', kind: 'observed', impact: 'routine', decision: 'accepted',
    activity: '后台核查船期', location: '码头', visibility: 'observable', observable: '渡口停航', delivery: 'delivered',
    knownBy: ['阿绫'], evidence: '阿绫收到驿报「渡口停航」。', ...extra });
const rumor = (extra = {}) => note('rumor', { delivery: 'rumor', time: '第2天', knownAt: '第2天',
    knownBy: ['阿绫', '阿兰'], observable: '明早复航', evidence: '阿绫和阿兰收到驿报中的传言「明早复航」。', ...extra });
const correction = (extra = {}) => note('fix', { delivery: 'corrected', time: '第3天', knownAt: '第3天',
    observable: '渡口仍然封闭', evidence: '阿绫收到驿报澄清「渡口仍然封闭」。', ...extra });
const turn = n => ({ roundNumber: n, roundRange: String(n), startMessageId: 2*n-2, endMessageId: 2*n-1 });
const archive = notes => notes.map((item, i) => ({ ...turn(i+1), level: 0, id: 'L0_' + (i+1), text: '风起。',
    worldNotes: Array.isArray(item) ? item : [item] }));
const selected = (notes, present = [], places = [], storyTime = '第4天', end = Infinity) =>
    worldProgressForPrompt(worldStoryRecords(archive(notes), end), { scene: { people: Object.keys(characters),
        present, places, query: '提到所有人' }, characters, storyTime }).map(r => [r.note.id, r.note.knownBy || [], r.note.knownIn || []]);
const save = item => normalizeWorldNotes([item], { fromModel: true, mode: 'review', sourceText: item.evidence,
    characters, storyTime: '第5天', userName: '阿青' })[0];

const proofs = [
    ['delivered', '渡口停航', [
        [false, '如果天晴，阿绫收到驿报「渡口停航」。'],
        [false, '阿绫收到驿报「渡口停航」了吗？'],
        [false, '听说，阿绫收到驿报「渡口停航」。'],
        [false, '阿绫没有收到驿报「渡口停航」。'],
        [false, '阿绫收到的驿报并非「渡口停航」。'],
        [false, '阿绫收到的驿报不是「渡口停航」。'],
        [false, '阿绫收到的是另一封驿报而非「渡口停航」。'],
        [false, '小阿绫收到驿报「渡口停航」。'],
        [false, '阿绫姐收到驿报「渡口停航」。'],
        [false, '驿报「渡口停航」已送达阿绫姐。'],
        [false, '阿绫在南城收到驿报「渡口停航」。', ['南城']],
        [false, '驿报「渡口停航」已送达阿绫的邻居。'],
        [false, '阿绫收到驿报「渡口停航」是谣言。'],
        [false, '阿绫收到驿报「渡口停航」，后来证实并未送达。'],
        [false, '阿绫收到另一封信并提到驿报「渡口停航」。'],
        [false, '阿绫收到驿报「渡口停航」的消息并不属实。'],
        [false, '阿绫收到驿报「渡口停航」前就离开了。'],
        [true, '阿绫已收到驿报「渡口停航」。'],
        [true, '驿报「渡口停航」已送达阿绫。'],
        [true, '阿绫收到驿报：渡口停航。'],
        [true, '阿绫和阿兰收到驿报「渡口停航」。'],
        [true, '阿绫在客栈收到驿报「渡口停航」。'],
        [true, '阿绫从驿报中得知渡口停航。'],
        [true, '阿绫收到驿报，得知渡口停航。'],
        [true, '阿绫收到了驿报发来的渡口停航通知。'],
        [false, '阿绫收到驿报「渡口停航是谣言」。'],
        [true, '驿报「渡口停航」已送到阿绫手中。'],
    ]],
    ['corrected', '渡口仍停航', [
        [false, '据说阿绫收到驿报澄清「渡口仍停航」。'],
        [false, '阿绫收到驿报澄清「渡口仍停航」的说法是假的。'],
        [false, '阿绫收到一份驿报但阿兰才收到澄清「渡口仍停航」。'],
        [true, '阿绫收到驿报澄清：渡口仍停航。'],
        [true, '驿报的澄清「渡口仍停航」已传至阿绫。'],
        [true, '阿绫通过驿报得知更正消息：渡口仍停航。'],
        [true, '阿绫收到了澄清驿报「渡口仍停航」。'],
    ]],
    ['rumor', '明天复航', [
        [false, '听说阿绫收到驿报传言「明天复航」。'],
        [false, '阿绫收到驿报传言「明天复航」的说法未经证实。'],
        [true, '阿绫收到驿报传言「明天复航」。'],
        [true, '阿绫从驿报听到传言「明天复航」。'],
        [true, '阿绫收到驿报中的误传「明天复航」。'],
        [true, '阿绫听到驿报误传的消息「明天复航」。'],
    ]],
];
for (const [delivery, observable, examples] of proofs) for (const [expected, evidence, knownIn] of examples) {
    test('消息依据 · ' + evidence, () => {
        const raw = note('proof', { delivery, observable, evidence, knownIn });
        const item = save(raw);
        assert.ok(item, '保留有据的支线行动');
        assert.deepEqual(item.knownBy, knownIn || expected ? ['阿绫'] : []);
        if (knownIn) assert.deepEqual(item.knownIn, []);
        assert.equal(selected([item], [], ['南城']).length, 0);
        assert.equal(selected([item], ['阿绫']).length, knownIn || expected ? 1 : 0);
    });
}

test('相同支线先后送达两人，后一张收据不抹去前一人所知，也不带出场外收件人', () => {
    const a = note('a'), b = note('b', { time: '第2天', knownBy: ['阿兰'], evidence: '阿兰收到驿报「渡口停航」。' });
    for (const items of [[a, b], [a, b].map(({ messageKey, delivery, ...legacy }) => legacy)]) {
        assert.deepEqual(selected(items, ['阿绫']), [['a', ['阿绫'], []]]);
        assert.deepEqual(selected(items, ['阿兰']), [['b', ['阿兰'], []]]);
        assert.deepEqual(selected(items, ['阿远']), []);
    }
    const both = note('both', { knownBy: ['阿绫', '阿兰'], evidence: '阿绫、阿兰收到驿报「渡口停航」。' });
    assert.deepEqual(selected([both], ['阿兰']), [['both', ['阿兰'], []]]);
});

test('寄出、在途和截获有独立记录，不能授权收件人、截获者或事发地，补送只更新确收者', () => {
    const stages = [['sent', '沈舟给阿绫寄出驿报'], ['in_transit', '给阿绫的驿报仍在途中'], ['intercepted', '给阿绫的驿报被截获']];
    const chain = [];
    for (const [delivery, text] of stages) {
        const item = save(note(delivery, { delivery, evidence: text + '，内容是渡口停航。',
            knownAt: '第2天' }));
        assert.equal(item.delivery, delivery);
        assert.deepEqual(item.knownBy, []);
        assert.deepEqual(item.unconfirmedBy, ['阿绫']);
        assert.equal(item.knownAt, undefined);
        assert.deepEqual(normalizeWorldNotes([item], { strict: true }), [item]);
        chain.push(item);
        assert.deepEqual(selected(chain, ['阿绫', '阿兰'], ['码头']), []);
        assert.deepEqual(selected([note(delivery, { ...item, knownBy: [], unconfirmedBy: [] })], ['阿绫'], ['码头']), []);
    }
    chain.push(note('redelivery', { time: '第3天' }));
    assert.deepEqual(selected(chain, ['阿绫']), [['redelivery', ['阿绫'], []]]);
    assert.deepEqual(selected(chain, ['阿兰'], ['码头']), []);
    assert.deepEqual(selected(chain, ['阿绫'], [], '第4天', 5), []);
});

test('同一消息保留不同版本，只有实际收到澄清的人更新，支线现况与个人收件分开', () => {
    const items = [rumor(), correction()];
    assert.deepEqual(currentWorldThreads(worldStoryRecords(archive(items))).map(r => r.note.id), ['fix']);
    assert.deepEqual(selected(items, ['阿兰']), [['rumor', ['阿兰'], []]]);
    assert.deepEqual(selected(items, ['阿绫']), [['fix', ['阿绫'], []]]);
    assert.deepEqual(selected(items, ['阿兰', '阿绫']), [['rumor', ['阿兰'], []], ['fix', ['阿绫'], []]]);
    assert.deepEqual(selected(items), []);
    assert.deepEqual(selected(items, ['阿绫'], [], '第2天'), [['rumor', ['阿绫'], []]]);
    assert.deepEqual(selected(items, ['阿绫'], [], '第4天', 1), [['rumor', ['阿绫'], []]]);
    assert.deepEqual(selected(items, ['阿绫'], [], '多年以后'), []);
    const newer = correction({ knownAt: '第4天 09:00' });
    assert.deepEqual(selected([rumor(), newer], ['阿绫'], [], '第4天'), [['rumor', ['阿绫'], []]]);
    assert.deepEqual(selected([rumor(), newer], ['阿绫'], [], '第4天 09:00'), [['fix', ['阿绫'], []]]);
    assert.deepEqual(selected([newer, rumor()], ['阿兰', '阿绫'], [], '第5天'), [['fix', ['阿绫'], []], ['rumor', ['阿兰'], []]]);
});

test('获知时间优先于归档顺序，其他人后来收到、更换渠道、截获副本均不抹掉已有认知', () => {
    const later = correction({ channel: '口信', time: '第1天', knownAt: '第4天', evidence: '阿绫收到口信澄清「渡口仍然封闭」。' });
    const failed = note('lost', { delivery: 'intercepted', time: '第4天', knownBy: ['阿绫'], evidence: '给阿绫的驿报「渡口停航」被截获。' });
    assert.deepEqual(selected([later, rumor(), failed], ['阿绫']), [['fix', ['阿绫'], []]]);
    for (const decision of ['pending', 'rejected']) {
        assert.deepEqual(selected([rumor(), correction({ decision })], ['阿绫']), [['rumor', ['阿绫'], []]]);
    }
});

test('地区收到只是当地可见，不能授予人物随身知情或扩散给另一地区', () => {
    const news = rumor({ knownBy: [], knownIn: ['南城', '北城'], evidence: '驿报传言「明早复航」传到南城和北城。' });
    const fix = correction({ knownBy: [], knownIn: ['南城'], evidence: '驿报澄清「渡口仍然封闭」传到南城。' });
    assert.deepEqual(selected([news, fix], ['阿兰'], ['北城']), [['rumor', [], ['北城']]]);
    assert.deepEqual(selected([news, fix], ['阿兰'], ['南城']), [['fix', [], ['南城']]]);
    assert.deepEqual(selected([news, fix], ['阿兰'], ['客栈']), []);
    assert.deepEqual(selected([news, correction()], ['阿绫'], ['北城']), [['rumor', [], ['北城']], ['fix', ['阿绫'], []]]);
});

test('消息名、支线、主体和主体类型各自隔离，同一支线仍能保留当地客观进展', () => {
    const { messageKey, delivery, knownBy, channel, ...local } = note('local', { observable: '渡口挂旗' });
    for (const extra of [{ messageKey: '货期' }, { thread: '另一个渡口' }, { actor: '船夫' }, { actorType: 'faction' }]) {
        assert.deepEqual(selected([note('a'), correction(extra)], ['阿绫']).map(row => row[0]), ['a', 'fix']);
    }
    assert.deepEqual(selected([local, rumor()], ['阿绫'], ['码头']).map(row => row[0]), ['local', 'rumor']);
});

test('误传与澄清只承认明确收到的原文版本，不能借用假设、传言中的收据或其他消息', () => {
    for (const raw of [rumor(), correction(), note('a')]) {
        const saved = save(raw);
        assert.equal(saved.delivery, raw.delivery);
        assert.equal(saved.messageKey, '船期');
        assert.deepEqual(saved.knownBy, raw.knownBy);
        assert.deepEqual(normalizeWorldNotes([saved], { strict: true }), [saved]);
    }
    for (const evidence of ['据说阿绫收到驿报澄清「渡口仍然封闭」。', '阿绫没有收到驿报澄清「渡口仍然封闭」。',
        '阿绫收到驿报澄清「渡口仍然封闭」的传言不实。', '阿绫收到驿报「渡口仍然封闭」。',
        '驿报澄清「渡口仍然封闭」，阿绫收到的是开市消息。', '驿报澄清「渡口仍然封闭」，阿绫听人提到驿报。',
        '如果阿绫收到驿报澄清「渡口仍然封闭」就好了。', '阿绫将收到驿报澄清「渡口仍然封闭」。']) {
        const raw = correction({ evidence });
        const saved = save(raw);
        assert.deepEqual(selected([rumor(), raw], ['阿绫']), [['rumor', ['阿绫'], []]], evidence);
        if (saved) assert.deepEqual(selected([saved], ['阿绫'], ['码头']), [], evidence);
    }
});

test('唯一别名绑定账本键，重名不授予收件资格，未知传播字段不能降为当地公开', () => {
    const aliased = save(correction({ knownBy: ['小绫'], evidence: '小绫收到驿报澄清「渡口仍然封闭」。' }));
    assert.deepEqual(aliased.knownBy, ['阿绫']);
    assert.deepEqual(selected([aliased], ['阿绫']).map(row => row[0]), [aliased.id]);
    const shared = save(note('a', { knownBy: ['领班'], evidence: '领班收到驿报「渡口停航」。' }));
    assert.deepEqual(selected([shared], ['阿绫', '阿兰', '领班'], ['码头']), []);
    for (const extra of [{ messageKey: {} }, { messageKey: '<船期>' }, { messageKey: '' },
        { delivery: 'unknown' }, { channel: '' }, { delivery: undefined }]) {
        assert.throws(() => normalizeWorldNotes([note('bad', extra)], { strict: true }), /世界剧情/);
        assert.equal(save(note('bad', extra)), undefined);
    }
});

const ledger = () => ({ time: '第4天', characters: structuredClone(characters), todosAndPromises: [] });
const chat = (n, query = '继续。') => [...Array.from({ length: 2*n }, (_, index) =>
    ({ is_user: index%2 === 0, mes: (index%2 ? '风起。' : '停下。') + index, index })),
    { is_user: true, mes: query, index: 2*n }];
function generate(memory, story, type = 'normal', extra = {}) {
    const result = buildChatHistoryReplacement(memory, story, story, { ...settings, ...extra }, [], '阿青', { generationType: type });
    return { result, text: result.injections.filter(row => row.kind === 'world').map(row => row.text).join('\n') };
}
function liveMemory(items) {
    const memory = createEmptyMemoryData();
    memory.stateLedger = ledger();
    for (const [i, item] of items.entries()) {
        const archiveSource = buildLiveArchiveSource({ archive: { narrativeNotes: [], worldNotes: [item] } }, settings,
            { ...turn(i+1), sourceText: item.evidence, characters, storyTime: '第4天', userName: '阿青' });
        assert.deepEqual(archiveSource.archiveIssues || [], []);
        assert.ok(recordStateLedger(memory, { ...turn(i+1), archiveSource }, ledger()));
    }
    return memory;
}

test('真实注入按在场者分开写收到的版本，地点、提及和同场不复制知情，也不带后台活动', () => {
    const memory = liveMemory([rumor(), correction()]);
    const before = structuredClone(memory);
    for (const scopedLedger of [true, false]) {
        const read = query => generate(memory, chat(2, query), 'normal', { scopedLedger }).text;
        const together = read('继续。');
        assert.match(together, /明确收件人：阿兰\n所收内容：「明早复航」/);
        assert.match(together, /明确收件人：阿绫\n所收内容：「渡口仍然封闭」/);
        assert.match(together, /传言，真伪未定/);
        assert.match(together, /澄清仅传至所列范围/);
        assert.doesNotMatch(together, /后台核查船期|明确收件人：阿青|阿绫、阿兰/);
        assert.doesNotMatch(read('阿绫离开了。谈起阿绫。'), /渡口仍然封闭|阿绫/);
        assert.match(read('阿绫离开了。谈起阿绫。'), /明早复航/);
        assert.equal(read('我独自走进码头。'), '');
        assert.equal(read('镜头切到阿远。'), '');
        assert.match(read('镜头切到阿兰。'), /明早复航/);
        assert.doesNotMatch(read('镜头切到阿兰。'), /渡口仍然封闭/);
    }
    for (const type of ['quiet', 'impersonate']) assert.equal(generate(memory, chat(2), type).text, '');
    assert.equal(generate(memory, chat(2), 'normal', { worldMode: 'off' }).text, '');
    assert.deepEqual(memory, before);
});

test('续写只按可见尾句切镜，不能提前读取本楼澄清，重生成和新分支各取自己的存档', () => {
    const memory = liveMemory([rumor(), correction()]);
    const story = chat(2).slice(0, -1);
    story.at(-1).mes = '镜头切到阿绫。<private>镜头切到阿兰。</private>';
    const { result, text } = generate(memory, story, 'continue');
    assert.match(text, /阿绫.*\n所收内容：「明早复航」/);
    assert.doesNotMatch(text, /阿兰|渡口仍然封闭/);
    assert.equal(result.messages.at(-1).mes, story.at(-1).mes);
    assert.doesNotMatch(generate(memory, chat(1), 'swipe').text, /渡口仍然封闭/);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'test')), 'test').memory;
    assert.equal(generate(restored, chat(2)).text, generate(memory, chat(2)).text);
    assert.ok(rollbackLiveState(restored, 2));
    const rewound = generate(restored, chat(1)).text;
    assert.match(rewound, /阿绫、阿兰/);
    assert.doesNotMatch(rewound, /渡口仍然封闭/);
    assert.match(generate(memory, chat(2)).text, /渡口仍然封闭/);
});

test('人物时间线保留本人听闻和澄清的历史，不复制其他收件人、场外动机和当地公告', () => {
    const regional = correction({ knownBy: [], knownIn: ['客栈'], evidence: '驿报澄清「渡口仍然封闭」传至客栈。' });
    const memory = liveMemory([rumor(), correction(), regional]);
    const read = person => renderNarrativeView({ ...memory, archivePool: playerArchiveView(memory, ['阿青']) }, { category: 'timeline', person });
    assert.match(read('阿绫'), /收到传言[\s\S]*明早复航[\s\S]*收到澄清[\s\S]*渡口仍然封闭/);
    assert.match(read('阿兰'), /收到传言[\s\S]*明早复航/);
    assert.doesNotMatch(read('阿兰'), /渡口仍然封闭|后台核查船期/);
    assert.doesNotMatch(read('阿青'), /渡口仍然封闭|明早复航|后台核查船期/);
    assert.equal((read('阿绫').match(/收到澄清/g) || []).length, 1);
});

test('后台沿用各人最后收到的版本，限制条数和篇幅，不重复已更正的旧收件人', () => {
    const rows = archive([rumor(), correction(), note('future', { time: '第5天', activity: '明天的进度' })]);
    const read = (data, start = 100) => JSON.parse(worldStoryHints(data, start, { storyTime: '第4天', characters }).split('\n').at(-1));
    const hints = read(rows);
    assert.equal(hints.active[0].messageKey, '船期');
    assert.deepEqual(hints.messages.map(m => [m.delivery, m.knownBy, m.observable]),
        [['corrected', ['阿绫'], '渡口仍然封闭'], ['rumor', ['阿兰'], '明早复航']]);
    assert.doesNotMatch(JSON.stringify(hints), /明天的进度|evidence/);
    assert.deepEqual(read(rows, 2).messages.map(m => m.knownBy), [['阿绫', '阿兰']]);
    const many = archive(Array.from({ length: 40 }, (_, i) => note('m' + i, { messageKey: '船期' + i })));
    const batch = read(many).messages;
    assert.ok(batch.length && batch.length <= WORLD_PROMPT_LIMITS.messageHints);
    assert.ok(JSON.stringify(batch).length <= WORLD_PROMPT_LIMITS.messageChars);
    assert.equal(batch[0].messageKey, '船期39');
    assert.doesNotMatch(worldExtractionRule('review'), /messageKey/);
    for (const rule of [worldExtractionRule('review', settings), buildStateUpdateInstruction(1, true, settings)]) {
        for (const key of ['messageKey', 'in_transit', 'intercepted', 'rumor', 'corrected']) assert.ok(rule.includes(key), key);
    }
});

test('正文状态块、逐轮独立请求和 L0 总结共用证据规则，不另发传播请求', async t => {
    const item = correction(), memory = createEmptyMemoryData();
    memory.stateLedger = ledger();
    memory.archivePool = archive([rumor()]);
    const payload = { version: 1, baseRound: 1, changes: {}, archive: { narrativeNotes: [], worldNotes: [item] } };
    const input = { ...turn(2), userName: '阿青', dialogueText: item.evidence, allowWorldSimulation: true, shouldCommit: () => true };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages.map(m => m.content).join('\n'));
        const content = JSON.stringify(requests.length === 1 ? payload : { l0_summary: '风起。', keywords: [],
            stateLedger: ledger(), narrativeNotes: [], worldNotes: [item] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const config = { ...settings, apiKey: 'fixture', model: 'fixture', apiUrl: 'https://fixture.invalid/v1', summaryRetryCount: 0 };
    const independent = await extractStateChanges({ ...config, stateUpdateMode: 'independent' }, memory.stateLedger, input,
        { baseRound: 1, includeArchive: true, allowWorldSimulation: true, priorArchive: memory.archivePool });
    const summary = await summarizeSingleTurn({ ...config, stateUpdateMode: 'with_summary' }, memory, input);
    const response = readMainResponseState(item.evidence + '\n<suwei_state>' + JSON.stringify(payload) + '</suwei_state>');
    const main = buildLiveArchiveSource(response, settings, { ...turn(2), characters, sourceText: item.evidence, storyTime: '第4天' });
    assert.equal(requests.length, 2);
    for (const prompt of requests) assert.match(prompt, /messageKey[\s\S]*明早复航/);
    for (const source of [independent.archiveSource, summary, main]) {
        assert.equal(source.worldNotes[0].delivery, 'corrected');
        assert.deepEqual(source.worldNotes[0].knownBy, ['阿绫']);
    }
    const invalid = buildLiveArchiveSource(payload, settings, { ...turn(2), characters, sourceText: '<private>' + item.evidence + '</private>' });
    assert.ok(invalid.archiveIssues.includes('worldNotes'));
    assert.equal(invalid.worldNotes, undefined);
});

test('相同引文的不同收件人不会在逐轮记录和 L0 重合时被去重，编辑删除仅针对选定记录', () => {
    const a = rumor({ knownBy: ['阿绫'] }), b = rumor({ knownBy: ['阿兰'] });
    const memory = liveMemory([b]);
    // The text names both recipients. Both the group receipt and a one-person
    // extraction must bind to the same shared predicate.
    assert.deepEqual(getArchiveReadView(memory)[0].worldNotes[0].knownBy, ['阿兰']);
    memory.archivePool = archive([a]);
    memory.levels[0] = structuredClone(memory.archivePool);
    const records = () => worldStoryRecords(getArchiveReadView(memory));
    assert.equal(records().length, 2);
    const key = archiveRecordKey('test', 'worldNotes', records()[0]);
    changeArchiveRecord(memory, 'test', 'worldNotes', key, null, ['阿青']);
    assert.equal(records().length, 1);
    assert.deepEqual(records()[0].note.knownBy, ['阿兰']);
});

test('删除澄清的出处后，早先的各方版本随存档恢复，重复预览不写回', () => {
    const memory = createEmptyMemoryData(), story = chat(2).slice(0, -1);
    memory.stateLedger = ledger();
    memory.archivePool = archive([rumor(), correction()]).map(entry => ({ ...entry, postStateSnapshot: ledger() }));
    memory.levels[0] = memory.archivePool.slice();
    const before = structuredClone(memory);
    assert.match(generate(memory, chat(2)).text, /渡口仍然封闭/);
    assert.deepEqual(memory, before);
    reconcileMemoryAfterMessageDeletion(memory, story.slice(0, 2), buildChatMessageFingerprint(story));
    assert.match(generate(memory, chat(1)).text, /阿绫、阿兰/);
    assert.doesNotMatch(generate(memory, chat(1)).text, /渡口仍然封闭/);
});

test('各份驿报分收件人追踪，补送前保留旧说法，补送后只清除对应待收记录', () => {
    const send = (delivery, targets, evidence, time) => save(note('pending', { time, delivery, evidence,
        knownBy: [], unconfirmedBy: targets, visibility: 'hidden', observable: '', activity: '发送新的驿报' }));
    const items = [rumor(),
        send('sent', ['阿绫', '阿兰'], '沈舟给阿绫、阿兰寄出驿报。', '第2天'),
        send('in_transit', ['阿兰'], '给阿兰的驿报仍在途中。', '第3天'),
        send('intercepted', ['阿绫'], '给阿绫的驿报被截获。', '第3天')];
    const data = archive(items);
    const read = rows => JSON.parse(worldStoryHints(rows, 99, { storyTime: '第4天', characters }).split('\n').at(-1)).messages;
    const display = rows => {
        const records = worldStoryRecords(rows);
        return [...worldDeliveryOverview(records, currentWorldThreads(records), ledger()).values()].flat().join('\n');
    };
    assert.deepEqual(read(data).map(m => [m.delivery, m.knownBy || m.unconfirmedBy]),
        [['intercepted', ['阿绫']], ['in_transit', ['阿兰']], ['rumor', ['阿绫', '阿兰']]]);
    assert.match(display(data), /阿绫 · 已截获/);
    assert.match(display(data), /阿兰 · 在途/);
    assert.deepEqual(selected(items, ['阿兰', '阿绫'], ['码头']), [['rumor', ['阿绫', '阿兰'], []]]);
    items.push(correction({ knownAt: '第4天' }));
    const next = archive(items);
    assert.deepEqual(read(next).map(m => [m.delivery, m.knownBy || m.unconfirmedBy]),
        [['corrected', ['阿绫']], ['in_transit', ['阿兰']], ['rumor', ['阿兰']]]);
    assert.doesNotMatch(display(next), /已截获/);
    assert.match(display(next), /阿兰 · 在途/);
    assert.deepEqual(selected(items, ['阿兰', '阿绫']), [['rumor', ['阿兰'], []], ['fix', ['阿绫'], []]]);
});

test('两地同名时只更新同一地点的唯一别称，另一地继续保留当地消息', () => {
    const placeNotes = ['南城', '北城'].map(region => ({ name: '码头', region, aliases: [region + '渡口'],
        kind: 'event', evidence: region + '码头开门。', visibility: 'public' }));
    const atlas = buildPlaceAtlas([{ level: 0, startMessageId: 0, endMessageId: 1, placeNotes }]);
    const news = rumor({ knownBy: [], knownIn: ['南城渡口', '北城渡口'], evidence: '驿报传言「明早复航」传到南城渡口和北城渡口。' });
    const fix = correction({ knownBy: [], knownIn: ['南城码头'], evidence: '驿报澄清「渡口仍然封闭」传到南城码头。' });
    const read = (region, notice) => {
        const place = atlas.places.find(p => p.region === region);
        const scene = { places: ['码头'], present: [], placeContext: { atlas, confirmed: new Set([place.id]) } };
        return worldProgressForPrompt(worldStoryRecords(archive([news, notice])), { scene, storyTime: '第4天' }).map(r => r.note.id);
    };
    assert.deepEqual(read('南城', fix), ['fix']);
    assert.deepEqual(read('北城', fix), ['rumor']);
    assert.deepEqual(read('北城', correction({ knownBy: [], knownIn: ['码头'], evidence: '驿报澄清「渡口仍然封闭」传到码头。' })), ['rumor']);
});

test('同日精度冲突只影响该收件人，明确更晚的新证据可以恢复，后台不预告未来收件', () => {
    const fix = correction({ time: '第1天', knownAt: '第2天 09:00' });
    assert.deepEqual(selected([rumor(), fix], ['阿绫', '阿兰']), [['rumor', ['阿兰'], []]]);
    assert.deepEqual(selected([fix, rumor()], ['阿绫', '阿兰']), [['rumor', ['阿兰'], []]]);
    assert.deepEqual(selected([fix, rumor(), correction({ id: 'latest' })], ['阿绫']), [['latest', ['阿绫'], []]]);
    const hints = worldStoryHints(archive([rumor(), correction({ knownAt: '第5天', activity: '未来收到的澄清' })]), 9, { storyTime: '第4天' });
    assert.doesNotMatch(hints, /未来收到的澄清|渡口仍然封闭/);
    assert.match(hints, /明早复航/);
});

test('存档重读和人物改名后仍按确收时的账本键匹配，清除或编辑源记录会重算，不重复读取', () => {
    const original = correction({ knownBy: ['小绫'], evidence: '小绫收到驿报澄清「渡口仍然封闭」。' });
    const memory = liveMemory([rumor(), original]);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'test')), 'test').memory;
    const record = worldStoryRecords(getArchiveReadView(restored)).at(-1);
    assert.deepEqual(record.note.knownBy, ['阿绫']);
    assert.deepEqual(record.note.receivedAs, ['小绫']);
    const renamed = structuredClone(characters);
    renamed.阿绫.aliases = [];
    renamed.阿兰.aliases = ['小绫'];
    const select = name => worldProgressForPrompt(worldStoryRecords(getArchiveReadView(restored)), {
        characters: renamed, scene: { present: [name] }, storyTime: '第4天' }).map(r => r.note.delivery);
    assert.deepEqual(select('阿绫'), ['corrected']);
    assert.deepEqual(select('阿兰'), ['rumor']);
    changeArchiveRecord(restored, 'test', 'worldNotes', archiveRecordKey('test', 'worldNotes', record),
        { observable: '手动填写的无据结论' }, ['阿青']);
    assert.deepEqual(select('阿绫'), ['rumor']);
    assert.doesNotMatch(generate(restored, chat(2)).text, /手动填写的无据结论|渡口仍然封闭/);
});

test('没有触发依据的传播阶段、私密证据和采纳后的猜测不能伪造确收', () => {
    for (const [delivery, evidence] of [['sent', '沈舟计划给阿绫寄出驿报。'], ['intercepted', '阿绫的驿报没有被截获。'],
        ['in_transit', '如果给阿绫的驿报还在途中怎么办？']]) {
        assert.equal(save(note('x', { delivery, evidence, observable: '', visibility: 'hidden' })), undefined);
    }
    assert.equal(save(correction({ kind: 'proposed' })), undefined);
    const unknown = correction({ knownBy: [], knownIn: [], location: '客栈' });
    assert.deepEqual(selected([unknown], ['阿绫'], ['客栈']), []);
    const hidden = { ...correction(), evidence: '<think>阿绫收到驿报澄清「渡口仍然封闭」。</think>' };
    assert.equal(save(hidden), undefined);
});

test('从假设、传闻或否定中裁出的收件短句不能授权，旁观别人收信或提到邻居也不能', () => {
    const evidence = '阿绫收到驿报「渡口停航」';
    for (const sourceText of ['如果' + evidence + '就好了。', '听说' + evidence + '。', '据说' + evidence + '。',
        evidence + '的传言不实。', evidence + '，但阿绫并没有收到。']) {
        const [saved] = normalizeWorldNotes([note('a', { evidence })], { fromModel: true, sourceText, characters });
        assert.deepEqual(saved.knownBy, [], sourceText);
        assert.deepEqual(saved.unconfirmedBy, ['阿绫']);
        assert.deepEqual(selected([saved], ['阿绫'], ['码头']), []);
    }
    for (const text of ['阿绫在场时阿兰收到驿报「渡口停航」。', '阿绫在南城亲眼看阿兰收到驿报「渡口停航」。',
        '驿报「渡口停航」送达阿绫与阿兰的邻居。', evidence + '。驿报仍在途中。']) {
        assert.deepEqual(save(note('a', { evidence: text })).knownBy, [], text);
    }
    for (const text of [evidence + '，阿兰没有收到。', '近日' + evidence + '。', '阿绫终于在老城的客栈里收到了驿报「渡口停航」。',
        '阿绫和同伴阿兰都已收到驿报「渡口停航」。', evidence + '。阿兰收到驿报「开市」。']) {
        assert.deepEqual(save(note('a', { evidence: text })).knownBy, ['阿绫'], text);
    }
});

test('同日缺时刻的冲突不能被另一条同日收据抹平，跨天的新版本可以消解', () => {
    const early = correction({ id: 'early', time: '第1天', knownAt: '第2天 08:00' });
    const later = correction({ id: 'later', time: '第1天', knownAt: '第2天 10:00' });
    for (const items of [[rumor(), early, later], [early, rumor(), later], [early, later, rumor()]]) {
        assert.deepEqual(selected(items, ['阿绫']), []);
        assert.deepEqual(selected([...items, correction()], ['阿绫']), [['fix', ['阿绫'], []]]);
    }
});

test('私密或使用未来快照的来源不能覆盖已有版本，原地改变截止点会使缓存失效', () => {
    const data = archive([rumor(), correction()]);
    const ids = () => cachedWorldStoryRecords(data, 3).map(r => r.note.id);
    assert.deepEqual(ids(), ['rumor', 'fix']);
    data[1].stateMessageId = 5;
    assert.deepEqual(ids(), ['rumor']);
    assert.deepEqual(worldStoryRecords(data, 3).map(r => r.note.id), ['rumor']);
    data[1].stateMessageId = 3;
    assert.deepEqual(ids(), ['rumor', 'fix']);
    data[1].visibility = 'private';
    assert.deepEqual(ids(), ['rumor']);
    assert.deepEqual(worldStoryRecords(data, 3).map(r => r.note.id), ['rumor']);
    assert.doesNotMatch(worldStoryHints(data, 4, { storyTime: '第4天' }), /渡口仍然封闭/);
});

test('同消息不同版本在主提示中共用临时序号，另一消息单列，不公开内部标题或后台活动', () => {
    const extra = note('other', { messageKey: '后台另一个标题', observable: '货物已到', evidence: '阿绫收到驿报「货物已到」。' });
    const memory = liveMemory([rumor(), correction(), extra]);
    const { text } = generate(memory, chat(3));
    const ids = [...text.matchAll(/【消息 (\d+) ·/gu)].map(match => match[1]);
    assert.equal(ids.length, 3);
    assert.equal(ids[0], ids[1]);
    assert.notEqual(ids[0], ids[2]);
    assert.doesNotMatch(text, /后台另一个标题|后台核查船期|船期/);
});

test('旧档缺少受众时，寄送中的信件不在寄出地点公开，原有当地告示仍可见', () => {
    const { messageKey, delivery, knownBy, ...legacy } = note('legacy');
    for (const evidence of ['寄出驿报「渡口停航」。', '驿报「渡口停航」在途中。', '驿报「渡口停航」被截获。', '阿绫收到驿报「渡口停航」。']) {
        assert.deepEqual(selected([{ ...legacy, evidence }], ['阿绫'], ['码头']), []);
    }
    const publicNotice = { ...legacy, channel: '公告', evidence: '码头贴出公告「渡口停航」。' };
    assert.deepEqual(selected([publicNotice], [], ['码头']), [['legacy', [], []]]);
    const [clipped] = normalizeWorldNotes([{ ...legacy, knownBy: ['阿绫'] }], {
        fromModel: true, characters, sourceText: '据说' + legacy.evidence });
    assert.deepEqual(clipped.knownBy, []);
    assert.deepEqual(clipped.unconfirmedBy, ['阿绫']);
});
