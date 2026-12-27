import test from 'node:test';
import assert from 'node:assert/strict';
import { characterTimeline } from '../character-timeline.js';
import { normalizeCharacterEvents } from '../character-events.js';
import { mergeGrowth } from '../character-memory.js';
import { normalizeNarrativeNotes } from '../narrative-memory.js';
import { normalizeWorldNotes } from '../world-story.js';

const entry = (n, extra) => ({ id: 'L0_' + n, level: 0, startMessageId: 2 * n - 2, endMessageId: 2 * n - 1,
    roundRange: String(n), ...extra });
const scene = { date: '三月廿六', time: '09:18', place: '庭院', sky: '小雨' };
const status = (round, extra) => ({ round, names: ['齐遥'], chapter: '第一回 雨庭', scene, ...extra });
const discovery = { name: '齐遥', category: '经历', title: '账册的缺页', body: '齐遥核对了两本账册',
    change: '查明缺页藏在封皮里', scope: '仅齐遥知道', evidence: '齐遥核对了两本账册，查明缺页藏在封皮里。仅齐遥知道。背页未拆。' };

function ledger(growth = [], archive = {}) {
    return { lastProcessedRound: 1, lastProcessedMessageId: 1,
        stateLedger: { characters: { 齐遥: { growth }, 黎秋: {}, 程真: {} } }, archivePool: [entry(1, archive)] };
}
const expertise = { key: '独立领航', dimension: 'cognition', before: '只能跟船', state: '能独自领航',
    evidence: '齐遥已能独自领航。', sourceRound: 1 };
const debt = { kind: 'consequence', name: '齐遥', people: ['黎秋'], places: [], tags: [], effect: 'debt',
    topic: '船款', state: '齐遥仍欠黎秋船款三十两', status: 'active', evidence: '齐遥仍欠黎秋船款三十两。', visibility: 'public' };
const verified = notes => normalizeNarrativeNotes(notes, { strict: true });

const dispatch = { id: 'dock', actor: '黎秋', thread: '渡运', messageKey: '船期', channel: '驿报',
    time: '第1天', stage: 'active', kind: 'observed', impact: 'routine', decision: 'accepted',
    activity: '后台核查船期', location: '码头', visibility: 'observable', observable: '渡口停航', delivery: 'delivered',
    knownBy: ['齐遥'], knownAt: '第2天', evidence: '齐遥收到驿报「渡口停航」。' };

test('普通卡在没有可选档案时也能展示本人事件、实际改变和知情范围，之后的琐事不取代最近经历', () => {
    const memory = ledger();
    const { characters } = memory.stateLedger;
    const characterEvents = normalizeCharacterEvents([discovery], { strict: true, fromModel: true,
        characters, rounds: [{ round: 1, sources: [discovery.evidence] }] });
    memory.archivePool[0].characterEvents = characterEvents;
    memory.archivePool[0].postStateSnapshot = { time: '初一', characters: { 齐遥: { location: '书斋' } } };
    memory.archivePool.push(entry(2));
    memory.lastProcessedRound = 2;
    memory.lastProcessedMessageId = 3;
    Object.assign(characters.齐遥, { location: '城门', addressing: '改称黎秋为小黎', variables: { 体力: 76 } });
    const before = structuredClone(memory);
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => [r.n, r.category, r.title, r.time, r.place]), [[1, '经历', discovery.title, '初一', '书斋']]);
    assert.match(rows[0].body, /齐遥核对了两本账册/);
    assert.match([rows[0].body, rows[0].meta].join(' '), /查明缺页藏在封皮里/);
    assert.match(rows[0].meta, /仅齐遥知道/);
    assert.doesNotMatch(JSON.stringify(rows), /背页未拆|城门|小黎|体力|evidence/);
    for (const name of ['黎秋', '程真', '路人', '']) assert.deepEqual(characterTimeline(memory, name), []);
    assert.deepEqual(characterTimeline(memory, '齐遥'), rows);
    assert.deepEqual(memory, before);
});

test('多轮摘要按确切来源倒序排列，事件时地优先，缺项只用该人物同轮场景', () => {
    const first = { ...discovery, time: '第2天', place: '南城', offset: 0 };
    const second = { name: '齐遥', category: '往来', title: '受托掌印', body: '黎秋把印信交给齐遥',
        change: '今后由齐遥签发船票', evidence: '黎秋把印信交给齐遥，今后由齐遥签发船票。', offset: 1 };
    const memory = ledger([], { roundRange: '1-3', endMessageId: 5, characterEvents: [first, second] });
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    const live = { stateLedger: { statusStory: status(3, { scene: { ...scene, place: '书斋' }, earlier: [status(1), status(2)] }) } };
    const before = structuredClone([memory, live]);
    const rows = characterTimeline(memory, '齐遥', live);
    assert.deepEqual(rows.map(r => [r.n, r.title, r.time, r.place]), [
        [2, '受托掌印', '三月廿六 09:18', '庭院'], [1, '账册的缺页', '第2天', '南城'],
    ]);
    assert.doesNotMatch(JSON.stringify(rows), /章节|第一回|雨庭|小雨|第\s*\d+\s*轮|书斋|<|>/u);
    assert.deepEqual(rows.map(row => row.title), characterTimeline(memory, '齐遥').map(row => row.title));
    assert.deepEqual([memory, live], before);
});

test('人物改名仍按账本键归属，重名旧称不跨人物，回滚之后的资料不显示', () => {
    const memory = ledger([], { characterEvents: [{ ...discovery, ownerEntityId: '船长' }] });
    memory.stateLedger.characters = { 船长: { canonicalName: '齐遥', aliases: ['阿遥'] }, 黎秋: { aliases: ['阿遥'] } };
    memory.archivePool[0].characterEvents.push({ ...discovery, name: '阿遥', title: '重名记录',
        evidence: '阿遥核对了两本账册，查明缺页藏在封皮里。仅齐遥知道。' });
    memory.archivePool.push(entry(2, { characterEvents: [{ ...discovery, ownerEntityId: '船长', title: '未来记录' }] }));
    assert.deepEqual(characterTimeline(memory, '船长').map(row => row.title), [discovery.title]);
    assert.deepEqual(characterTimeline(memory, '黎秋'), []);
});

test('地点见闻、普通待办、亲历寒暄、单次态度、暂态迹象和例行消息都留在原档案', () => {
    const evidence = '齐遥和黎秋互相问好，齐遥改口叫她小黎。';
    const growth = mergeGrowth([], [{ dimension: 'personality', key: '谈吐', state: '说话更自在',
        turningPoint: false, evidence }], 1, [], '', { sourceText: evidence });
    const base = { kind: 'event', people: ['齐遥', '黎秋'], name: '河口', time: '第2天', visibility: 'public', aliases: [] };
    const memory = ledger(growth, {
        placeNotes: [{ ...base, event: '见证新船下水', evidence: '齐遥和黎秋见证新船下水。' },
            { ...base, event: '两人的第一次约会', evidence: '齐遥和黎秋在河口第一次约会。' },
            { ...base, kind: 'seen', evidence: '齐遥和黎秋在河口。' }],
        narrativeNotes: verified([{ kind: 'experience', name: '齐遥', topic: '打招呼', state: '齐遥和黎秋互相问好',
            perspective: 'experienced', evidence, visibility: 'private', status: 'active', people: [], places: [], tags: [] }]),
        relationNotes: [{ from: '齐遥', to: '黎秋', kind: 'attitude', topic: '信任', state: '稍感亲近',
            status: 'active', visibility: 'limited', knownBy: ['齐遥'], evidence }],
        worldNotes: [dispatch, { ...dispatch, id: 'bad', decision: 'rejected', impact: 'major' }],
    });
    memory.stateLedger.todosAndPromises = [{ ownerId: '齐遥', participantIds: ['黎秋'], text: '归还雨伞', sourceRound: 1 }];
    Object.assign(memory.stateLedger.characters.齐遥, { location: '河口', addressing: '小黎', variables: { relationships: { 黎秋: { 信任: 9 } } } });
    assert.equal(growth[0].phase, 'tentative');
    const before = structuredClone(memory);
    for (const person of ['齐遥', '黎秋']) assert.deepEqual(characterTimeline(memory, person), []);
    assert.deepEqual(memory, before);
});

test('旧档个人发现与线索需指向相同的结果，逐轮存档与旧摘要不重复展示', () => {
    const evidence = '齐遥比对印鉴，确认账册遭人调换。只有齐遥知道。';
    const base = { state: '确认账册遭人调换', evidence, visibility: 'private', status: 'active', people: ['黎秋'], places: [], tags: [] };
    const personal = { ...base, kind: 'experience', name: '齐遥', topic: '调换账册', perspective: 'experienced', scope: '只有齐遥知道' };
    const clue = { ...base, kind: 'clue', name: '印鉴', topic: '账册真伪' };
    const memory = ledger([], { narrativeNotes: verified([personal, clue, { ...personal, topic: '无关细节', state: '比对印鉴' }]) });
    memory.stateSync = { archives: [{ version: 1, startMessageId: 0, endMessageId: 1, roundRange: '1', signature: 'copy',
        processed: ['narrativeNotes'], narrativeNotes: verified([personal, clue]) }] };
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => [r.category, r.title, r.body]), [['经历', '调换账册', base.state]]);
    assert.match(rows[0].meta, /只有齐遥知道/);
    assert.deepEqual(characterTimeline(memory, '黎秋'), []);
});

test('关系转折与本人经历同一来源只记一次，保留确切的私下知情范围', () => {
    const trigger = '黎秋将印信交给齐遥，托她代签船票。';
    const scope = '私下仅黎秋、齐遥知情';
    const evidence = trigger + scope + '。';
    const growth = mergeGrowth([], [{ key: '代掌印信', dimension: 'relationship', target: '黎秋',
        state: '接受黎秋的托付', trigger, evidence, turningPoint: true }], 1, [], '初五', { sourceText: evidence });
    const memory = ledger(growth, { narrativeNotes: verified([{ kind: 'experience', name: '齐遥', topic: '受托掌印',
        state: trigger, scope, evidence, perspective: 'experienced', visibility: 'private', status: 'active',
        people: [], places: ['船舱'], tags: [] }]) });
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(row => [row.category, row.title, row.body, row.time, row.place]), [
        ['往来', '受托掌印', trigger, '初五', '船舱'],
    ]);
    assert.match(rows[0].meta, /私下仅黎秋、齐遥知情/);
    assert.deepEqual(characterTimeline(memory, '黎秋'), []);
});

test('新档人物经历与账本成长记录同一结果时保留时地和知情范围', () => {
    const event = { name: '齐遥', category: '成长', title: '独立领航', body: '齐遥接过舵轮', change: '能独自领航',
        time: '初七', place: '西湾', scope: '船员知情', evidence: '齐遥接过舵轮，从此能独自领航。船员知情。' };
    const memory = ledger([{ ...expertise, evidence: event.evidence }], { characterEvents: [event] });
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => [r.title, r.time, r.place]), [['独立领航', '初七', '西湾']]);
    assert.match(rows[0].meta, /船员知情/);
    assert.equal(rows[0].meta.match(/能独自领航/g)?.length, 1);
    assert.match(rows[0].meta, /只能跟船 → 能独自领航/);
    assert.match([rows[0].body, rows[0].meta].join(' '), /能独自领航/);
});

test('没有状态栏，人物经历仍按当时账本的时地呈现，缺帧和离场不借用今日位置', () => {
    const memory = { lastProcessedRound: 6, lastProcessedMessageId: 11,
        stateLedger: { time: '初六', characters: { 齐遥: { location: '渡口' } } },
        archivePool: [
            entry(1, { postStateSnapshot: { time: '初一清晨', characters: { 齐遥: { location: '茶馆' } } } }),
            entry(2, { postStateDelta: { t: 'o', v: { time: { t: 'v', v: '初二午后' } } } }),
            entry(3, {}),
            entry(4, { postStateDelta: { t: 'o', v: { time: { t: 'v', v: '初四' } } } }),
            entry(5, { postStateSnapshot: { time: '初五', characters: { 齐遥: { location: '茶馆', present: false } } } }),
            entry(6, {}),
        ] };
    for (const item of memory.archivePool) item.characterEvents = [{ ...discovery, title: '核对账册' + item.roundRange }];
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(row => [row.time, row.place]), [
        ['初六', '渡口'], ['', ''], ['', ''], ['', ''],
        ['初二午后', '茶馆'], ['初一清晨', '茶馆'],
    ]);
    assert.doesNotMatch(JSON.stringify(rows), /章[节回]|第[0-9]+轮/);
});

test('空档、无效人物和只有旧章名的档案都不补写经历', () => {
    assert.deepEqual(characterTimeline(null, '齐遥'), []);
    const memory = ledger();
    memory.stateLedger.statusStory = { round: 1, chapter: '第一回', names: ['齐遥'], scene: { date: '初八', time: '00:20', place: '驿站', sky: '雨' } };
    for (const name of ['齐遥', '', '无名']) assert.deepEqual(characterTimeline(memory, name), []);
});

test('未开启可选档案时，账本有明确成长即可展示', () => {
    const growth = mergeGrowth([], [{ ...expertise, turningPoint: true }], 1, [], '初七', { sourceText: expertise.evidence });
    const memory = ledger(growth);
    memory.archivePool = [];
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => [r.title, r.category, r.time]), [['独立领航', '成长', '初七']]);
    assert.match(rows[0].meta, /只能跟船.*能独自领航/);
});

test('旧档有前后变化可读，只有静态特征的旧档不作为转折', () => {
    const memory = ledger([expertise, { dimension: 'personality', key: '谈吐', state: '寡言', evidence: '齐遥向来寡言。', sourceRound: 1 }]);
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => r.title), ['独立领航']);
    assert.match(rows[0].meta, /只能跟船.*能独自领航/);
});

test('缺时地时不取同轮另一人、场外或回滚之后的状态栏', () => {
    const memory = ledger([expertise]);
    const live = { stateLedger: { statusStory: { round: 1, names: ['黎秋'], scene: { date: '初八', time: '00:20', place: '驿站', sky: '雨' } } } };
    const [row] = characterTimeline(memory, '齐遥', live);
    assert.equal(row.time, '');
    assert.equal(row.place, '');
    live.stateLedger.statusStory.names = ['齐遥'];
    const [own] = characterTimeline(memory, '齐遥', live);
    assert.equal(own.time, '初八 00:20');
    assert.equal(own.place, '驿站');
    for (const extra of [{ offstage: true }, { endMessageId: 3 }]) {
        live.stateLedger.statusStory = status(1, extra);
        const [event] = characterTimeline(memory, '齐遥', live);
        assert.equal(event.time, '');
        assert.equal(event.place, '');
    }
});

test('同一段证据中的两个独立转折都保留', () => {
    const evidence = '齐遥已能独自领航，当天也决定将家事托付给黎秋。';
    const memory = ledger([{ ...expertise, evidence }, { key: '家事', dimension: 'relationship', target: '黎秋',
        before: '独自处理', state: '托付给黎秋', sourceRound: 1, evidence }]);
    const rows = characterTimeline(memory, '齐遥');
    assert.equal(rows.length, 2);
    assert.deepEqual(new Set(rows.map(r => r.category)), new Set(['成长', '往来']));
    assert.deepEqual(characterTimeline(memory, '黎秋'), []);
});

test('同一个契机产生两种已确认的改变，不把契机当作结果去重', () => {
    const point = {...expertise, trigger:'独自完成航程', evidence:'齐遥独自完成航程，学会了领航，也拿到了领航执照。'};
    const memory = ledger([point, {...point, key:'领航资质', dimension:'lifeStage', before:'见习', state:'持证领航员'}]);
    assert.equal(characterTimeline(memory, '齐遥').length, 2);
});

test('同一事件由支线和账本成长同时记录时，保留一条及已知时地和实际变化', () => {
    const activity = '齐遥已能独自领航';
    const worldNotes = normalizeWorldNotes([{
        id: 'actual', actor: '齐遥', thread: '领航', time: '第2天', location: '河口', stage: 'resolved',
        kind: 'observed', impact: 'major', visibility: 'observable', observable: activity, decision: 'accepted',
        activity, evidence: expertise.evidence,
    }], { strict: true });
    const memory = ledger([{ ...expertise, key: '领航', state: activity }], { worldNotes });
    const rows = characterTimeline(memory, '齐遥');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].time, '第2天');
    assert.equal(rows[0].place, '河口');
    assert.match(rows[0].body, /已能独自领航/);
    assert.match(rows[0].meta, /只能跟船/);
});

test('行为后果按公开范围和当事人呈现，不把私下后果推给对方', () => {
    for (const visibility of ['public', 'private']) {
        const memory = ledger([], { narrativeNotes: verified([{ ...debt, visibility }]) });
        const rows = characterTimeline(memory, '齐遥');
        assert.deepEqual(rows.map(r => [r.category, r.body]), [['剧情', debt.state]]);
        assert.equal(characterTimeline(memory, '黎秋').length, visibility === 'public' ? 1 : 0);
        assert.deepEqual(characterTimeline(memory, '程真'), []);
    }
});

test('支线只呈现已发生的事件及确认结果，不展开潜在后果、幕后目标、普通活动或已采纳的推演', () => {
    const base = { actor: '齐遥', thread: '修堤', time: '第2天', location: '河口', stage: 'active', kind: 'observed',
        impact: 'routine', visibility: 'observable', observable: '修好河堤', decision: 'accepted', evidence: '齐遥修好河堤，渡船恢复通行。' };
    const worldNotes = normalizeWorldNotes([
        { ...base, id: 'real', activity: '修好河堤', goal: { target: '承包码头', status: 'active' },
            effects: { confirmed: '渡船恢复通行', potential: '商行或将获利' } },
        { ...base, id: 'other', activity: '例行巡视', thread: '巡河' },
        { ...base, id: 'guess', kind: 'proposed', impact: 'major', activity: '推演远航', thread: '远航' },
        { ...base, id: 'pending', kind: 'proposed', decision: 'pending', impact: 'major', activity: '待审', thread: '候选' },
    ], { strict: true });
    const memory = ledger([], { worldNotes });
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(r => [r.category, r.title, r.place, r.time]), [['剧情', '修堤', '河口', '第2天']]);
    assert.match(rows[0].body, /修好河堤.*渡船恢复通行/);
    assert.doesNotMatch(JSON.stringify(rows), /承包码头|商行|巡视|远航|待审|候选/);
    assert.deepEqual(characterTimeline(memory, '程真'), []);
});

test('同一组内来源明确的发现与整组旧档合并，来源不明的另一事件不借末轮场景', () => {
    const base = { state: discovery.change, evidence: discovery.evidence, visibility: 'private', status: 'active', people: [], places: [], tags: [] };
    const memory = ledger([], { roundRange: '1-3', endMessageId: 5,
        characterEvents: [{ ...discovery, offset: 0 }, { ...discovery, title: '另一项发现', change: '背页未拆' }],
        narrativeNotes: verified([{ ...base, kind: 'experience', name: '齐遥', topic: '缺页', perspective: 'experienced' },
            { ...base, kind: 'clue', name: '账本', topic: '去向' }]),
    });
    memory.lastProcessedRound = 3;
    memory.lastProcessedMessageId = 5;
    memory.stateLedger.statusStory = status(3);
    const rows = characterTimeline(memory, '齐遥');
    assert.deepEqual(rows.map(row => [row.title, row.time, row.place]), [['另一项发现', '', ''], [discovery.title, '', '']]);
});
