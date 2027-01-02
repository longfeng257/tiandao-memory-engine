import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStateChanges, mergeStateLedger, createEmptyMemoryData, recordStateLedger, getStateLedgerAtMessage,
    rollbackLiveState, DEFAULT_SETTINGS, extractStateChanges, summarizeSingleTurn } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { buildSceneContext } from '../scene-memory.js';
import { MAX_PAST_PLACES } from '../scene-journeys.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { worldExtractionProjection } from '../extraction-context.js';

const settings = { ...DEFAULT_SETTINGS, sceneMemory: true, narrativeMemory: true, worldMode: 'review',
    scopedLedger: true, autoHideOldMessages: false, enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0 };
const start = () => ({ time: '第1天', todosAndPromises: [], characters: {
    阿青: { location: '客栈', present: true },
    阿舟: { location: '客栈', present: true, canonicalName: '沈舟', aliases: ['舟哥', '小沈'] },
    阿绫: { location: '客栈', present: true, inventory: ['铜印：随身'] },
    阿月: { location: '客栈', present: true },
    林峰: { location: '芦荻港', aliases: ['小沈'], present: false },
    老李: { location: '东城', present: false },
} });
const turn = n => ({ roundNumber: n, roundRange: String(n), startMessageId: 2*n-2, endMessageId: 2*n-1 });
const payload = (n, changes = {}) => ({ version: 1, baseRound: n-1, changes });
const split = '阿青和阿月留在客栈，阿舟和阿绫一起出发前往芦荻港。';
const scene = (ledger, query = '继续。', extra = {}) => buildSceneContext({
    ledger, primaryName: '阿青', generationEnd: 22, query, settings, ...extra,
});
function check(actual, people, places) {
    assert.deepEqual([...actual.present].sort(), [...people].sort());
    assert.deepEqual(actual.places, places);
}
const home = ['阿青', '阿月'], boat = ['阿舟', '阿绫'];
const move = (ledger, text, round = 1, changes = {}, options = {}) =>
    applyStateChanges(ledger, payload(round, changes), round, text, { primaryName: '阿青', ...options });
const news = (observable, scope) => ({ id: observable, actor: '掌柜', thread: observable, activity: observable,
    location: '客栈', time: '第1天', kind: 'observed', impact: 'routine', stage: 'active', decision: 'accepted',
    visibility: 'observable', observable, evidence: observable + '。', channel: '驿报', knownAt: '第1天', ...scope });

function fixture() {
    const memory = createEmptyMemoryData(), chat = [];
    memory.stateLedger = start();
    const write = (text, changes, options) => {
        const n = chat.length / 2 + 1;
        assert.ok(recordStateLedger(memory, turn(n), move(memory.stateLedger, text, n, changes, options)));
        chat.push({ is_user: true, mes: '继续。' }, { is_user: false, mes: text });
    };
    write('雨落下来。');
    memory.archivePool.push({ level: 0, id: 'a', ...turn(1), text: '细雨。', worldNotes: [
        news('开市消息', { knownIn: ['客栈'] }), news('停航消息', { knownIn: ['芦荻港'] }),
        news('城门消息', { knownIn: ['东城'] }), news('改道消息', { knownBy: ['阿绫'] }),
    ], narrativeNotes: [{ kind: 'clue', name: '旧匣', topic: '核验', state: '旧匣待核验', status: 'active',
        people: [], places: [], tags: [], visibility: 'public', evidence: '旧匣须带上铜印才能核验。', trigger: { items: ['铜印'] } }] });
    const plan = (query, { data = memory, type = 'normal', through = chat.length, extra, roleplayNames } = {}) => {
        const full = [...chat.slice(0, through), { mes: query, is_user: type !== 'continue' }];
        const result = buildChatHistoryReplacement(data, full, full, { ...settings, ...extra }, [], '阿青', { generationType: type, roleplayNames });
        const read = kind => result.injections.filter(item => item.kind === kind).map(item => item.text).join('\n');
        return { world: read('world'), ledger: read('ledger'), clue: read('narrative'), plan: result };
    };
    return { memory, chat, write, plan };
}

function venues() {
    const room = (region, alias) => ({ name: '西厢', parent: '春风客栈', region, aliases: [alias],
        kind: 'event', evidence: region + '春风客栈的西厢又名' + alias + '，这里举办过灯会。', visibility: 'public' });
    return { ...turn(1), level: 0, id: 'venues', text: '往年的灯会。', placeNotes: [
        room('南城', '听雨轩'), room('北城', '望雪斋'),
        { name: '渡口', region: '南城', aliases: ['西渡'], kind: 'event', evidence: '南城渡口又名西渡，曾举办灯会。', visibility: 'public' },
    ] };
}

test('仅在公开地点档案里出现过的地名和别称，切镜、入场和读档使用同一处地点', () => {
    const priorArchive = [venues()], memory = { archivePool: priorArchive };
    const opts = { priorArchive, startMessageId: 2, placeMemory: true };
    const view = (ledger, query) => scene(ledger, query, { memory, settings: { ...settings, placeMemory: true } });
    for (const [line, party] of [['镜头切到渡口。', []], ['我走进渡口。', ['阿青']],
        ['阿绫抵达西渡。镜头切到阿绫。', ['阿绫']]]) {
        const before = start(), preview = view(before, line);
        check(preview, party, ['渡口']);
        for (const next of [move(before, line, 2, {}, opts),
            mergeStateLedger(before, { characters: {} }, 2, line, undefined, { ...opts, primaryName: '阿青' })]) {
            check(view(next), party, ['渡口']);
            assert.deepEqual(view(next).currentPlaces, preview.currentPlaces);
            check(view(next, '镜头切回客栈。'), [...home, ...boat].filter(key => !party.includes(key)), ['客栈']);
        }
    }
});

test('未开启地点档案、私密、未来、当前区间和超出截止的状态不可用来确认切镜', () => {
    for (const [change, placeMemory = true] of [[{}, false], [{ visibility: 'private' }], [turn(2)],
        [turn(3)], [{ stateMessageId: 2 }], [{ level: 1 }], [{ startMessageId: -1 }]]) {
        const priorArchive = [{ ...venues(), ...change }];
        const opts = { priorArchive, startMessageId: 2, placeMemory };
        const after = move(start(), '镜头切到渡口。', 2, {}, opts);
        assert.equal(after.sceneState, undefined);
        check(scene(after), [...home, ...boat], ['客栈']);
    }
});

test('全角路径和大小写不同的唯一别称可以定位，位置证据仍逐字保留', () => {
    const priorArchive = [venues()];
    priorArchive[0].placeNotes[0].aliases.push('Rain Hall');
    const opts = { priorArchive, startMessageId: 2, placeMemory: true };
    for (const name of ['南城／春风客栈／西厢', 'RAIN HALL']) {
        const quote = '阿绫抵达' + name;
        const next = move(start(), quote + '。' + quote + '的消息传来。', 2, {}, opts);
        const route = next.sceneState.routes.find(item => item.key === '阿绫');
        assert.equal(next.characters.阿绫.location, route.destination);
        assert.equal(next.characters.阿绫.locationEvidence, quote);
        assert.equal(next.characters.阿绫.locationRound, 2);
    }
});

test('剧情脉络中的公开地点可在生成、续写和保存时定位，关闭或私密时不作为到场依据', () => {
    for (const [narrativeMemory, visibility] of [[true, 'public'], [true, 'private'], [false, 'public']]) {
        const { memory, write, plan, chat } = fixture();
        const archive = memory.archivePool[0];
        Object.assign(archive.narrativeNotes[0], { visibility, places: ['听雨阁'], evidence: '旧匣须带上铜印去听雨阁核验。' });
        archive.worldNotes.push(news('听雨阁灯会', { knownIn: ['听雨阁'] }));
        const line = '镜头切到听雨阁。', expected = narrativeMemory && visibility === 'public';
        const extra = { narrativeMemory };
        for (const type of ['normal', 'continue']) {
            const preview = plan(line, { type, extra });
            assert.equal(preview.world.includes('听雨阁灯会'), expected);
            assert.equal(preview.world.includes('开市消息'), !expected);
        }
        write(line, {}, { ...extra, startMessageId: chat.length, priorArchive: memory.archivePool });
        assert.equal(memory.stateLedger.sceneState?.place, expected ? '听雨阁' : undefined);
        assert.equal(plan('继续。', { extra }).world.includes('听雨阁灯会'), expected);
    }
});

test('木匣在第 5 天得玉佩后首次提示，第 8 天切回同队才重现，异地、回滚和同日续轮不多发', () => {
    const { memory, write, plan, chat } = fixture();
    const archive = memory.archivePool[0], extra = { placeMemory: true };
    archive.placeNotes = venues().placeNotes;
    Object.assign(archive.narrativeNotes[0], {
        name: '木匣', state: '木匣待核验', evidence: '木匣须到第3天，阿绫在南城带上玉佩才能核验。',
        trigger: { notBefore: '第3天', people: ['阿绫'], items: ['玉佩'], places: ['南城'] },
    });
    const save = (line, changes) => write(line, changes, { ...extra, startMessageId: chat.length, priorArchive: memory.archivePool });
    const cue = (query = '继续。', opts = {}) => plan(query, { extra, ...opts }).clue;
    save('现在是第3天。阿舟和阿绫一起出发前往西渡。镜头切到阿舟。', { time: '第3天' });
    assert.equal(cue('木匣呢？'), '');
    save('他们在渡口。');
    assert.equal(cue('木匣呢？'), '');
    save('现在是第5天。阿绫拿到玉佩。', { time: '第5天', characters: { 阿绫: { inventoryAdd: ['玉佩：随身'] } } });
    const first = cue(), fifth = chat.length;
    assert.match(first, /伏笔.*木匣/);
    assert.equal(cue('镜头切到客栈，看看木匣。'), '');
    save('现在是第7天。', { time: '第7天' });
    assert.equal(cue(), '');
    assert.equal(cue('木匣呢？'), first);
    save('镜头切回客栈。现在是第8天。', { time: '第8天' });
    const cutoff = chat.length;
    assert.equal(cue(), '');
    const cut = '镜头切回西渡。';
    assert.equal(cue(cut), first);
    assert.equal(cue(cut, { type: 'continue' }), first);
    save(cut);
    assert.equal(cue(), first);
    save('雨停了。');
    assert.equal(cue(), '');
    const copy = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'box')), 'box').memory;
    assert.equal(cue('继续。', { data: copy }), '');
    assert.equal(cue('继续。', { data: copy, through: fifth }), first);
    assert.ok(rollbackLiveState(copy, cutoff));
    assert.equal(cue('继续。', { data: copy, through: cutoff }), '');
    assert.equal(cue(cut, { data: copy, through: cutoff }), first);
});

test('同名房间分别保存完整地点，按唯一别称找回在场者，消息与伏笔在备份和删楼后仍隔离', () => {
    const { memory, write, plan, chat } = fixture();
    const archive = memory.archivePool[0];
    archive.placeNotes = venues().placeNotes;
    archive.worldNotes.push(news('南城灯会', { knownIn: ['南城'] }), news('北城雪讯', { knownIn: ['北城'] }));
    const extra = { placeMemory: true };
    const save = text => write(text, {}, { ...extra, startMessageId: chat.length, priorArchive: memory.archivePool });
    const view = (ledger, query) => scene(ledger, query, { memory, settings: { ...settings, ...extra } });
    const south = '南城春风客栈的西厢', north = '北城春风客栈的西厢';
    save('阿绫抵达' + south + '。阿舟抵达' + north + '。');
    const cutoff = chat.length;
    const cut = '镜头切到听雨轩。';
    check(view(memory.stateLedger, cut), ['阿绫'], ['西厢']);
    save(cut);
    const copy = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'rooms')), 'rooms').memory;
    for (const data of [memory, copy]) {
        const current = view(data.stateLedger);
        check(current, ['阿绫'], ['西厢']);
        assert.ok(current.currentPlaces.includes('南城'));
        assert.ok(!current.currentPlaces.includes('北城'));
        assert.equal(data.stateLedger.characters.阿绫.location, south);
        assert.equal(data.stateLedger.characters.阿绫.locationEvidence, undefined);
        check(view(data.stateLedger, '镜头切到西厢。'), ['阿绫'], ['西厢']);
        check(view(data.stateLedger, '镜头切到' + north + '。'), ['阿舟'], ['西厢']);
        const a = plan('看看旧匣。', { data, extra });
        assert.match(a.world, /南城灯会/);
        assert.match(a.world, /改道消息/);
        assert.doesNotMatch(a.world, /北城雪讯|开市消息/);
        assert.match(a.clue, /伏笔/);
        const b = plan('镜头切到望雪斋，看看旧匣。', { data, extra });
        assert.match(b.world, /北城雪讯/);
        assert.doesNotMatch(b.world, /南城灯会|改道消息|开市消息/);
        assert.doesNotMatch(b.clue, /伏笔/);
    }
    assert.ok(rollbackLiveState(copy, cutoff));
    check(view(copy.stateLedger), home, ['客栈']);
    check(view(copy.stateLedger, '镜头切到望雪斋。'), ['阿舟'], ['西厢']);
});

for (const text of ['阿舟和阿绫一起出发前往芦荻港。', '沈舟与阿绫一同赶往芦荻港。', '舟哥带着阿绫启程去芦荻港。',
    '阿舟和阿绫正在去芦荻港的路上。', '阿舟和阿绫从客栈动身前往芦荻港。']) {
    test('在途只保留明确同行者，切换后不计入两地 · ' + text, () => {
        const before = start(), copy = structuredClone(before);
        check(scene(before, text), home, ['客栈']);
        const after = move(before, text);
        check(scene(after), home, ['客栈']);
        check(scene(after, '镜头转到阿舟。'), boat, []);
        check(scene(after, '视角切到阿绫。'), boat, []);
        check(scene(after, '镜头切到阿绫。镜头切回阿青。'), home, ['客栈']);
        assert.deepEqual(before, copy);
    });
}

for (const line of ['阿舟和阿绫离开客栈，赶往芦荻港。', '阿舟和阿绫离开客栈前往芦荻港。',
    '阿舟和阿绫动身去听雨阁。', '阿舟和阿绫朝芦荻港出发。']) {
    test('出发后目的地可追溯，切回后明确的复数主语才让全队到达 · ' + line, () => {
        const destination = line.includes('听雨阁') ? '听雨阁' : '芦荻港';
        const trip = move(start(), line);
        check(scene(trip), home, ['客栈']);
        const current = move(trip, '镜头切到沈舟。', 2);
        check(scene(current), boat, []);
        for (const who of boat) {
            const route = current.sceneState.routes.find(r => r.key === who);
            assert.equal(route.destination, destination);
            assert.equal(route.status, 'travel');
        }
        const after = move(current, '他们终于抵达' + destination + '。', 3);
        check(scene(after), boat, [destination]);
    });
}

test('两队各走各路，不能按同一目的地合并。单人抵达、留守、改道逐个生效', () => {
    let ledger = move(start(), split);
    ledger = move(ledger, '我和阿月一起赶往芦荻港。', 2);
    check(scene(ledger), home, []);
    check(scene(ledger, '镜头切到阿舟。'), boat, []);
    ledger = move(ledger, '镜头切到阿舟。阿绫独自改道前往东城。', 3);
    check(scene(ledger), ['阿舟'], []);
    check(scene(ledger, '镜头切到阿绫。'), ['阿绫'], []);
    ledger = move(ledger, '他终于抵达芦荻港。', 4);
    check(scene(ledger), ['阿舟'], ['芦荻港']);
    check(scene(ledger, '镜头切到阿青。'), home, []);
    ledger = move(ledger, '阿青和阿月一起抵达芦荻港。', 5);
    check(scene(ledger), [...home, '阿舟'], ['芦荻港']);
    check(scene(ledger, '镜头切到阿绫。'), ['阿绫'], []);
    ledger = move(ledger, '阿绫抵达东城。', 6);
    check(scene(ledger, '镜头切到东城。'), ['阿绫'], ['东城']);
});

test('主角没有匹配的人物卡时，指名离队、到达与返回仍同步在场名单', () => {
    for (const primaryName of ['旅人', '小沈']) {
        const opts = { primaryName };
        for (const line of ['阿绫离开客栈。', '阿绫赶往芦荻港。', '阿绫抵达芦荻港。']) {
            const initial = start(), stay = [...home, '阿舟'];
            check(scene(initial, line, opts), stay, ['客栈']);
            for (const next of [move(initial, line, 1, {}, opts),
                mergeStateLedger(initial, { characters: {} }, 1, line, undefined, opts)]) {
                assert.equal(next.characters.阿绫.present, false);
                check(scene(next, '继续。', opts), stay, ['客栈']);
                const back = move(next, '阿绫回来了。', 2, {}, opts);
                assert.equal(back.characters.阿绫.present, true);
                check(scene(back, '继续。', opts), [...home, ...boat], ['客栈']);
            }
        }
    }
});

test('没有主角卡且在场者全部离开时，仍可恢复空镜头和远处的队伍', () => {
    const opts = { primaryName: '旅人' }, initial = start();
    delete initial.characters.阿月;
    delete initial.characters.阿青;
    const line = '阿舟和阿绫一起赶往芦荻港。';
    const next = move(initial, line, 1, {}, opts);
    check(scene(initial, line, opts), [], ['客栈']);
    check(scene(next, '继续。', opts), [], ['客栈']);
    check(scene(next, '镜头切到阿舟。', opts), boat, []);
    assert.ok(!Object.values(next.characters).some(person => person.present));
    const projection = worldExtractionProjection(next, { startMessageId: 2, dialogue: '雨停了。' });
    assert.match(projection, /在途.*芦荻港/);
});

test('主角身份不明时，模型回填离场和返回标记不改变动作前的地点', () => {
    const opts = { primaryName: '旅人' };
    const leaving = '阿舟和阿绫一起赶往芦荻港。';
    const only = start();
    delete only.characters.阿月;
    delete only.characters.阿青;
    const port = move(start(), '阿绫抵达芦荻港。', 1, {}, opts);
    for (const [old, line, characters, expected] of [
        [only, leaving, { 阿舟: { present: false }, 阿绫: { present: false } }, []],
        [port, '阿绫回来了。', { 阿绫: { present: true } }, [...home, ...boat]],
    ]) {
        for (const next of [move(old, line, 2, { characters }, opts),
            mergeStateLedger(old, { characters }, 2, line, undefined, opts)]) {
            check(scene(next, '继续。', opts), expected, ['客栈']);
            check(scene(next, '镜头切到芦荻港。', opts), [], ['芦荻港']);
            check(scene(next, '镜头切回客栈。', opts), expected, ['客栈']);
        }
    }
});

test('镜头下的复数主语描述所在地时，沿用已确认的同行者，不拆队或猜测成员', () => {
    const road = move(move(start(), split), '镜头切到阿舟。', 2);
    for (const line of ['我们在芦荻港。', '他们在芦荻港。', '她们在芦荻港。']) {
        check(scene(road, line), boat, ['芦荻港']);
        const dock = move(road, line, 3);
        check(scene(dock), boat, ['芦荻港']);
        for (const key of boat) {
            assert.equal(dock.characters[key].location, '芦荻港');
            assert.equal(dock.characters[key].locationEvidence, line.slice(0, -1));
        }
        const alone = move(road, '阿绫改道前往东城。', 3);
        check(scene(alone, line), ['阿舟'], []);
        check(scene(alone, '镜头切到阿绫。'), ['阿绫'], []);
    }
    for (const line of ['听说他们在芦荻港。', '我们在芦荻港吗？', '我们在去芦荻港的路上。',
        '我们在芦荻港会合吧。', '他们在芦荻港会合的计划取消了。', '他们在芦荻港的朋友到了。', '她们在芦荻港的信还没送到。']) {
        check(scene(road, line), boat, []);
        check(scene(move(road, line, 3)), boat, []);
    }
    check(scene(road, '他们在芦荻港休息。'), boat, ['芦荻港']);
    check(scene(road, '我们在芦荻港等人。'), boat, ['芦荻港']);
});

test('新目的地从明确出发处开始生效，同段抵达、切镜和分轮描写一致', () => {
    const go = '阿舟和阿绫一起前往听雨阁。';
    for (const [next, party, at] of [
        ['镜头切到听雨阁。', [], ['听雨阁']],
        ['镜头切到阿舟。他们抵达听雨阁。', boat, ['听雨阁']],
        ['阿绫抵达听雨阁。镜头切到听雨阁。', ['阿绫'], ['听雨阁']],
        ['阿绫抵达听雨阁的消息传来。镜头切到阿舟。', boat, []],
        ['阿绫改道前往落梅亭。阿绫抵达落梅亭。镜头切到落梅亭。', ['阿绫'], ['落梅亭']],
    ]) {
        const text = go + next;
        check(scene(start(), text), party, at);
        check(scene(move(start(), text)), party, at);
        check(scene(move(move(start(), go), next, 2)), party, at);
        const batch = move(start(), '', 2, {}, { sceneSources: [{ text: go, round: 1 }, { text: next, round: 2 }] });
        check(scene(batch), party, at);
    }
    const sameLine = '阿青前往听雨阁，阿青抵达听雨阁。';
    const ledger = move(start(), sameLine);
    check(scene(ledger), ['阿青'], ['听雨阁']);
    assert.equal(ledger.characters.阿青.locationEvidence, '阿青抵达听雨阁');
});

test('计划、传闻和未来才会出现的地名不能提前启用镜头', () => {
    for (const line of ['阿舟计划前往听雨阁。镜头切到听雨阁。', '听说阿舟前往听雨阁。镜头切到听雨阁。',
        '镜头切到听雨阁。阿舟前往听雨阁。']) {
        const now = scene(start(), line);
        assert.deepEqual(now.places, ['客栈']);
        assert.equal(now.viewpoint, undefined);
        assert.equal(move(start(), line).sceneState?.viewpoint, undefined);
    }
});

test('当前镜头超出近期窗口后延续，各队所知、道具和地域不会串入，续写尾句只临时移动', () => {
    const { memory, write, plan } = fixture();
    write(split); write('镜头切到沈舟。');
    for (let i = 0; i < 12; i++) write('风雨未歇。');
    const before = structuredClone(memory);
    for (const scopedLedger of [true, false]) {
        const active = plan('查看旧匣。', { extra: { scopedLedger }, roleplayNames: ['沈舟'] });
        assert.doesNotMatch(plan('查看旧匣。', { extra: { scopedLedger }, roleplayNames: ['阿青'] }).ledger, /在途.*芦荻港/);
        assert.match(active.ledger, /在途.*芦荻港/);
        assert.match(active.ledger, /同行.*阿绫/);
        assert.match(active.world, /改道消息/);
        assert.doesNotMatch(active.world, /停航消息|开市消息|城门消息/);
        assert.match(active.clue, /伏笔.*旧匣/);
        const back = plan('镜头切回阿青，看看旧匣。', { extra: { scopedLedger } });
        assert.match(back.world, /开市消息/);
        assert.doesNotMatch(back.world, /停航消息|改道消息/);
        assert.doesNotMatch(back.clue, /旧匣/);
    }
    const arrival = '阿舟和阿绫一同抵达芦荻港。';
    for (const type of ['continue', 'normal']) {
        const now = plan(arrival, { type });
        assert.match(now.world, /停航消息/);
        assert.match(now.world, /改道消息/);
        assert.doesNotMatch(now.world, /开市消息/);
    }
    assert.deepEqual(memory, before);
    write(arrival);
    const dock = plan('继续。', { roleplayNames: ['沈舟'] });
    assert.match(dock.world, /停航消息/);
    assert.doesNotMatch(dock.ledger, /在途.*芦荻港/);
    assert.doesNotMatch(plan('镜头切到阿月。').world, /改道消息|停航消息/);
});

test('不同时间、备份、删楼和还原分支不会提前到达或沿用错误的同行者', () => {
    const { memory, write, plan } = fixture();
    write(split); write('镜头切到阿舟。'); write('已过多日。', { time: '第30天' });
    assert.doesNotMatch(plan('继续。').world, /开市消息|停航消息/);
    write('阿舟和阿绫一起抵达芦荻港。');
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'parallel')), 'parallel').memory;
    assert.match(plan('继续。', { data: restored }).world, /停航消息/);
    assert.doesNotMatch(plan('继续。', { data: restored, through: 8 }).world, /停航消息/);
    check(scene(getStateLedgerAtMessage(restored, 7).ledger), boat, []);
    assert.ok(rollbackLiveState(restored, 8));
    check(scene(restored.stateLedger), boat, []);
    const branch = move(restored.stateLedger, '阿舟独自改道前往东城。', 5);
    check(scene(branch), ['阿舟'], []);
    check(scene(branch, '镜头切到阿绫。'), ['阿绫'], []);
});

for (const text of ['阿舟打算前往芦荻港。', '如果阿舟前往芦荻港呢？', '阿舟还没有前往芦荻港。', '听说阿舟已赶往芦荻港。',
    '阿舟想起昨天赶往芦荻港的事。', '“阿舟启程前往芦荻港。”', '<private>阿舟和阿绫赶往芦荻港。</private>',
    '<suwei_state>阿舟赶往芦荻港。</suwei_state>', '小沈赶往芦荻港。', '阿舟寄出的信正在前往芦荻港。', '阿舟让人赶往芦荻港。']) {
    test('不把提及当作真实出发 · ' + text, () => {
        const next = move(start(), text);
        assert.equal(next.sceneState, undefined);
        check(scene(start(), text), [...home, ...boat], ['客栈']);
    });
}

test('缺席的人物不会在时间跳跃或凭一个地点字段自动到达，明确抵达优先', () => {
    const previous = move(start(), split);
    const evidence = '阿舟和阿绫还没有抵达芦荻港。';
    const next = move(previous, evidence, 2, { characters: { 阿舟: { location: '芦荻港', locationEvidence: evidence, present: true } } });
    check(scene(next, '镜头切到阿舟。'), boat, []);
    check(scene(next), home, ['客栈']);
    const dock = move(next, '阿舟独自抵达芦荻港。', 3);
    check(scene(dock, '镜头切到阿舟。'), ['阿舟'], ['芦荻港']);
    check(scene(dock, '镜头切到阿绫。'), ['阿绫'], []);
});

test('旧存档兼容，全量与增量只按公开行动保存，模型不能直接编造行程', () => {
    const original = start(), a = move(original, split);
    const b = mergeStateLedger(original, { characters: {}, sceneState: { routes: [] } }, 1, split);
    assert.ok(a.sceneState?.routes?.length);
    assert.deepEqual(b.sceneState, a.sceneState);
    const c = mergeStateLedger(b, { time: '第3天' }, 2, '现在是第3天。');
    assert.deepEqual(c.sceneState, a.sceneState);
    assert.throws(() => move(original, split, 1, { sceneState: a.sceneState }), /未知字段/);
    const disabled = move(original, split, 1, {}, { sceneMemory: false });
    assert.equal(disabled.sceneState, undefined);
    assert.equal(original.sceneState, undefined);
});

for (const text of ['阿舟的信抵达芦荻港。', '阿舟让人先抵达芦荻港。', '阿舟尚未抵达芦荻港。',
    '阿舟说他已经抵达芦荻港。', '阿舟几天后才会抵达芦荻港。', '阿舟即将抵达芦荻港。',
    '阿舟站在前往芦荻港的船上。', '阿舟回忆自己当初抵达芦荻港。', '阿舟快要抵达芦荻港了。',
    '如果阿舟抵达芦荻港，记得告诉我。', '传闻阿舟独自抵达芦荻港。', '阿舟要是已经抵达芦荻港就好了。',
    '阿舟尚在赶往芦荻港的路上。', '阿舟距离抵达芦荻港还有两天。']) {
    test('传达、转述和仍在路上不等于本人抵达 · ' + text, () => {
        const old = move(start(), split);
        const ledger = move(old, text, 2);
        check(scene(ledger, '镜头切到阿舟。'), boat, []);
        check(scene(old, text + '镜头切到阿舟。'), boat, []);
    });
}

test('在途者在后台世界基准中也没有提前进城或仍在客栈', () => {
    const ledger = move(start(), split);
    const hints = worldExtractionProjection(ledger, { startMessageId: 2, dialogue: '风雨。' });
    assert.match(hints, /在途.*芦荻港/);
    assert.doesNotMatch(hints, /阿舟[^{}]*客栈/);
});

for (const text of ['阿绫抵达芦荻港的消息传来。', '阿绫回到客栈的传闻又传开了。', '阿绫离开了客栈的消息传来。',
    '未等阿绫抵达芦荻港，天就黑了。', '阿绫抵达芦荻港之前，先寄封信。', '阿绫抵达芦荻港后再发消息。',
    '等阿绫抵达芦荻港，再出发。', '阿绫改道前往听雨阁的传言传开了。', '阿绫抵达芦荻港了吗']) {
    test('转述和未发生的动作不能召回在途者、拆散同行或改写目的地 · ' + text, () => {
        const { memory, write, plan } = fixture();
        write(split);
        const routes = structuredClone(memory.stateLedger.sceneState.routes);
        const preview = plan(text + '查看旧匣。');
        assert.doesNotMatch(preview.world, /停航消息|改道消息/);
        assert.doesNotMatch(preview.clue, /伏笔/);
        check(scene(memory.stateLedger, text + '镜头切到阿绫。'), boat, []);
        write(text);
        assert.deepEqual(memory.stateLedger.sceneState.routes, routes);
        check(scene(memory.stateLedger), home, ['客栈']);
        check(scene(memory.stateLedger, '镜头切到阿舟。'), boat, []);
    });
}

test('抵达后得知别的消息仍算本人抵达，先前的转述不遮住后续明确行动', () => {
    const road = move(start(), split);
    for (const text of ['阿绫抵达芦荻港后听到了停航的消息。', '阿绫回到客栈的传闻又传开了。阿绫抵达芦荻港。']) {
        const dock = move(road, text, 2);
        check(scene(dock, '镜头切到阿绫。'), ['阿绫'], ['芦荻港']);
        check(scene(dock, '镜头切到阿舟。'), ['阿舟'], []);
    }
});

test('位置依据只引用实际抵达句，后面的同地点转述和询问不能替换引文', () => {
    const road = move(start(), split);
    for (const suffix of ['的消息传来。', '之前，雨还没停。', '了吗？']) {
        const dock = move(road, '阿绫抵达芦荻港。阿绫抵达芦荻港' + suffix, 2);
        assert.equal(dock.characters.阿绫.locationEvidence, '阿绫抵达芦荻港');
        assert.equal(dock.characters.阿绫.locationRound, 2);
    }
});

test('带来消息的人确实回到当前地点，不与传闻中的返回混淆', () => {
    const road = move(start(), split);
    for (const text of ['阿绫回来了并带回停航的消息。', '阿绫推门而入带来船期的消息。']) {
        check(scene(road, text), [...home, '阿绫'], ['客栈']);
        const back = move(road, text, 2);
        check(scene(back), [...home, '阿绫'], ['客栈']);
        check(scene(back, '镜头切到阿舟。'), ['阿舟'], []);
    }
});

test('镜头跟随主角离开，去向未知时预览、归档和回切的人员与地点一致', () => {
    for (const text of ['阿青离开客栈。', '阿青走了。', '阿青独自离开客栈。', '阿青告别客栈。']) {
        const before = start(), after = move(before, text);
        check(scene(before, text), ['阿青'], []);
        check(scene(after), ['阿青'], []);
        check(scene(after, '镜头切到客栈。'), ['阿月', ...boat], ['客栈']);
        assert.equal(after.characters.阿青.present, true);
        assert.equal(after.characters.阿绫.present, false);
    }
});

test('伏笔地点按在途和到达快照回放，不沿用出发前的旧位置', () => {
    const { memory, write, plan } = fixture();
    memory.archivePool[0].narrativeNotes[0].trigger = { places: ['芦荻港'] };
    memory.archivePool[0].narrativeNotes[0].evidence = '旧匣须到芦荻港才能核验。';
    write(split); write('镜头切到阿舟。');
    assert.equal(plan('继续。').clue, '');
    write('阿舟和阿绫一同抵达芦荻港。');
    assert.match(plan('继续。').clue, /伏笔/);
    write('夜色深了。');
    assert.equal(plan('继续。').clue, '');
    assert.match(plan('旧匣呢？').clue, /伏笔/);
});

test('随总结、独立逐轮与正文状态变更从同样的证据得到同一行程', async t => {
    const data = { ...settings, worldMode: 'off', narrativeMemory: false, apiUrl: 'https://example.invalid', model: 'mock' };
    data.apiKey = 'mock';
    const original = start(), memory = createEmptyMemoryData();
    memory.stateLedger = structuredClone(original);
    const turnInfo = { ...turn(1), userName: '阿青', charName: '舟子', dialogueText: split, shouldCommit: () => true,
        sceneSources: [{ text: split, round: 1 }] };
    const expected = move(original, split).sceneState;
    const responses = [payload(1), { l0_summary: split, keywords: [], stateLedger: { characters: {} } }];
    const calls = t.mock.method(globalThis, 'fetch', async () => {
        const output = responses.shift();
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
    });
    const independent = await extractStateChanges({ ...data, stateUpdateMode: 'independent' }, original, turnInfo);
    assert.deepEqual(independent.sceneState, expected);
    await summarizeSingleTurn({ ...data, stateUpdateMode: 'with_summary' }, memory, turnInfo);
    assert.deepEqual(memory.stateLedger.sceneState, expected);
    assert.equal(calls.mock.callCount(), 2);

    const line = '镜头切到渡口。', priorArchive = [venues()];
    const input = { ...turnInfo, ...turn(2), dialogueText: line, sceneSources: [{ text: line, round: 2 }] };
    const second = createEmptyMemoryData();
    second.stateLedger = start();
    responses.push(payload(2), { l0_summary: line, keywords: [], placeNotes: [], stateLedger: { characters: {} } });
    const independentCut = await extractStateChanges({ ...data, placeMemory: true, stateUpdateMode: 'independent' },
        start(), input, { priorArchive, baseRound: 1 });
    await summarizeSingleTurn({ ...data, placeMemory: true, stateUpdateMode: 'with_summary' }, second,
        { ...input, placeArchive: priorArchive });
    for (const after of [independentCut, second.stateLedger]) check(scene(after), [], ['渡口']);
    assert.equal(calls.mock.callCount(), 4);
});

test('镜头切换不等于重逢，路上说话不丢失目的地，未到的人不会被旧在场标记带入', () => {
    const { memory, write, plan } = fixture();
    write(split); write('镜头切到阿舟。');
    assert.ok(!plan('继续。').plan.injections.some(item => item.kind === 'reunion'));
    write('阿绫对我点点头。');
    check(scene(memory.stateLedger), boat, []);
    assert.match(plan('继续。', { roleplayNames: ['阿舟'] }).ledger, /在途.*芦荻港/);
    write('镜头切回阿青。');
    const back = plan('继续。');
    check(scene(memory.stateLedger), home, ['客栈']);
    assert.ok(!back.plan.injections.some(item => item.kind === 'reunion'));
    assert.doesNotMatch(back.world, /改道消息/);
});

test('首次切镜保留旧档同地在场者，不按相同的旧地点召回已离场的人', () => {
    const before = start(), everyone = [...home, ...boat];
    before.characters.老李.location = '客栈';
    const copy = structuredClone(before);
    for (const text of ['镜头切到客栈。', '镜头切到沈舟。镜头切回客栈。', '镜头切到林峰。镜头切回客栈。']) {
        check(scene(before, text), everyone, ['客栈']);
        const ledger = move(before, text);
        check(scene(ledger), everyone, ['客栈']);
        assert.deepEqual(ledger.sceneState.routes, []);
        assert.equal(ledger.characters.老李.present, false);
    }
    assert.deepEqual(before, copy);
});

test('同址旧档切到个人仍只给本人消息，切回地点后恢复在场人员，明确离开后不再按旧地址带回', () => {
    const { memory, write, plan } = fixture();
    const personalView = result => {
        assert.match(result.world, /开市消息/);
        assert.doesNotMatch(result.world, /改道消息/);
        assert.doesNotMatch(result.clue, /伏笔/);
    };
    personalView(plan('镜头切到沈舟，查看旧匣。'));
    write('镜头切到沈舟。');
    check(scene(memory.stateLedger), ['阿舟'], ['客栈']);
    personalView(plan('查看旧匣。'));
    assert.match(plan('镜头切到阿绫。').world, /改道消息/);
    assert.match(plan('镜头切回客栈。').world, /改道消息/);
    write('阿绫独自赶往芦荻港。');
    check(scene(memory.stateLedger, '镜头切回客栈。'), [...home, '阿舟'], ['客栈']);
    assert.doesNotMatch(plan('镜头切回客栈，查看旧匣。').world, /改道消息/);
});

test('未出发就切镜也能恢复原场景的消息、随身物和伏笔，预览与回滚只取截止状态', () => {
    const { memory, chat, write, plan } = fixture();
    write('镜头切到林峰。');
    // An assistant continuation is not a new player request. The first day's
    // eligible slot is still in the archive, so the same day stays quiet.
    const sameDay = plan('镜头切回客栈，查看旧匣。', { type: 'continue' });
    assert.match(sameDay.world, /改道消息/);
    assert.doesNotMatch(sameDay.clue, /伏笔/);
    write('第4天，港口下起了雨。', { time: '第4天' });
    for (let i = 0; i < 10; i++) write('雨下得更大了。');
    const away = plan('查看旧匣。');
    assert.match(away.world, /停航消息/);
    assert.doesNotMatch(away.world, /开市消息|改道消息/);
    assert.doesNotMatch(away.clue, /伏笔/);
    const before = structuredClone(memory);
    const homeView = result => {
        assert.match(result.world, /开市消息/);
        assert.match(result.world, /改道消息/);
        assert.doesNotMatch(result.world, /停航消息/);
        assert.match(result.clue, /伏笔.*旧匣/);
        assert.ok(!result.plan.injections.some(item => item.kind === 'reunion'));
    };
    homeView(plan('镜头切回客栈，查看旧匣。'));
    homeView(plan('镜头切回客栈。', { type: 'continue' }));
    assert.deepEqual(memory, before);
    const cutoff = chat.length;
    write('镜头切回客栈。');
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'cut')), 'cut').memory;
    homeView(plan('继续。', { data: restored }));
    write('雨停了。');
    assert.doesNotMatch(plan('继续。').clue, /伏笔/);
    assert.ok(rollbackLiveState(restored, cutoff));
    check(scene(restored.stateLedger), ['林峰'], ['芦荻港']);
    check(scene(restored.stateLedger, '镜头切回客栈。'), [...home, ...boat], ['客栈']);
});

test('模型随切镜更新在场标记时，仍保留切镜之前已确认的位置和人物', () => {
    const characters = Object.fromEntries([...home, ...boat].map(key => [key, { present: false }]));
    characters.林峰 = { present: true };
    const text = '镜头切到林峰。';
    const pending = move(start(), text, 1, { characters });
    const summary = mergeStateLedger(start(), { characters }, 1, text, undefined, { primaryName: '阿青' });
    for (const ledger of [pending, summary]) {
        check(scene(ledger), ['林峰'], ['芦荻港']);
        check(scene(ledger, '镜头切回客栈。'), [...home, ...boat], ['客栈']);
    }
});

for (const [action, location] of [['离开客栈', undefined], ['出发前往芦荻港', undefined], ['抵达芦荻港', '芦荻港']]) {
    test('模型同步更新位置或在场标记时，从出发前的现场确定留守者 · ' + action, () => {
        const before = start();
        before.characters.老李.location = '客栈';
        for (const group of [['阿青'], home]) {
            const line = group.join('和') + action + '。';
            const staying = [...home, ...boat].filter(key => !group.includes(key));
            const expected = move(before, line);
            for (const present of [true, false]) {
                const characters = Object.fromEntries(staying.map(key => [key, { present }]));
                for (const key of group) characters[key] = { present: true, ...(location && { location, locationEvidence: line }) };
                const patch = move(before, line, 1, { characters });
                const summary = mergeStateLedger(before, { characters }, 1, line, undefined, { primaryName: '阿青' });
                for (const ledger of [expected, patch, summary]) {
                    check(scene(ledger), group, location ? [location] : []);
                    check(scene(ledger, '镜头切回客栈。'), staying, ['客栈']);
                    assert.ok(!ledger.sceneState.routes.some(route => route.key === '老李'));
                    for (const key of group) assert.equal(ledger.sceneState.routes.find(route => route.key === key).origin, '客栈');
                }
            }
        }
    });
}

test('全员离开后能切回空客栈，保留地点本身且不带走远的收件人或随身物', () => {
    const { memory, write, plan } = fixture();
    write('阿青和阿月一起抵达芦荻港。');
    write('阿舟和阿绫一起抵达东城。');
    assert.ok(Object.values(memory.stateLedger.characters).every(item => item.location !== '客栈'));
    const view = plan('镜头切回客栈，看看旧匣。');
    assert.match(view.world, /开市消息/);
    assert.doesNotMatch(view.world, /改道消息|停航消息|城门消息/);
    assert.doesNotMatch(view.clue, /伏笔/);
    write('镜头切回客栈。');
    check(scene(memory.stateLedger), [], ['客栈']);
    check(scene(memory.stateLedger, '镜头切到阿绫。'), boat, ['东城']);
});

test('同一镜头内由同行者明确到达，地点不沿用起点', () => {
    const road = move(start(), split);
    const dock = move(road, '阿舟和阿绫一同抵达芦荻港。', 2);
    assert.equal(dock.characters.阿舟.location, '芦荻港');
    assert.equal(dock.characters.阿绫.location, '芦荻港');
    assert.equal(dock.characters.阿绫.locationRound, 2);
    check(scene(dock, '镜头切到阿舟。'), boat, ['芦荻港']);
    assert.equal(road.characters.阿舟.location, '客栈');
});

test('同地先后独自抵达，读档和下一轮不把场外收件人及其物品重新带入镜头', () => {
    const { memory, chat, write, plan } = fixture();
    write(split);
    write('镜头切到阿舟。');
    write('阿绫先抵达芦荻港。', { time: '第4天' });
    const arrival = '阿舟独自抵达芦荻港。';
    const alone = result => {
        assert.match(result.world, /停航消息/);
        assert.doesNotMatch(result.world, /开市消息|改道消息/);
        assert.doesNotMatch(result.clue, /伏笔/);
        assert.ok(!result.plan.injections.some(item => item.kind === 'reunion'));
    };
    for (const type of ['normal', 'continue']) alone(plan(arrival, { type }));
    const cutoff = chat.length;
    write(arrival);
    const saved = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'alone')), 'alone').memory;
    for (const data of [memory, saved]) {
        check(scene(data.stateLedger), ['阿舟'], ['芦荻港']);
        alone(plan('查看旧匣。', { data }));
        const dock = plan('镜头切到芦荻港。', { data });
        assert.match(dock.world, /改道消息/);
        assert.match(dock.clue, /伏笔.*旧匣/);
    }
    write('风停了。');
    alone(plan('查看旧匣。'));
    assert.equal(memory.stateLedger.characters.阿绫.present, false);
    write('镜头切到芦荻港。');
    check(scene(memory.stateLedger), boat, ['芦荻港']);
    assert.match(plan('继续。').clue, /伏笔.*旧匣/);
    assert.ok(rollbackLiveState(saved, cutoff));
    check(scene(saved.stateLedger), ['阿舟'], []);
    check(scene(saved.stateLedger, '阿舟抵达芦荻港。'), boat, ['芦荻港']);
});

test('默认主视角独自进入已有其他人的地点，合并、分轮和继续预览保持同一现场', () => {
    const first = '阿绫抵达芦荻港。', last = '阿青独自抵达芦荻港。', tail = '港口下起了雨。';
    const dock = move(start(), first);
    const separate = move(dock, last, 2);
    const combined = move(start(), first + last + tail);
    const summary = mergeStateLedger(separate, { characters: {} }, 3, tail, undefined, { primaryName: '阿青' });
    for (const ledger of [separate, combined, move(separate, tail, 3), summary]) {
        check(scene(ledger), ['阿青'], ['芦荻港']);
        check(scene(ledger, '镜头切到芦荻港。'), ['阿青', '阿绫'], ['芦荻港']);
        check(scene(ledger, '阿绫推门而入。'), ['阿青', '阿绫'], ['芦荻港']);
    }
});

test('去向未明时遇见的人在恢复后仍在场，不会把任何人送回旧地址或编造目的地', () => {
    for (const cut of ['', '镜头切到阿青。']) {
        const empty = move(start(), cut + '阿青离开客栈。');
        const meet = '阿绫迎面走来。';
        check(scene(empty, meet), ['阿青', '阿绫'], []);
        const together = move(empty, meet, 2);
        for (const ledger of [together, move(together, '雨还在下。', 3), move(start(), cut + '阿青离开客栈。' + meet)]) {
            check(scene(ledger), ['阿青', '阿绫'], []);
            check(scene(ledger, '镜头切回客栈。'), ['阿舟', '阿月'], ['客栈']);
            check(scene(ledger, '阿青抵达东城。'), ['阿青'], ['东城']);
        }
    }
});

test('没有地点的互动不抹去离开依据，原地交谈也不拆散已到达的同行者', () => {
    const away = move(start(), '阿青离开客栈。');
    for (const text of ['阿青对我点头。', '阿青走来。']) {
        const next = move(away, text, 2);
        assert.deepEqual(next.sceneState.routes, away.sceneState.routes);
        check(scene(next), ['阿青'], []);
    }
    const together = move(start(), '阿青和阿月一起抵达东城。');
    const talk = move(together, '阿月对我点头。', 2);
    assert.deepEqual(talk.sceneState.routes, together.sceneState.routes);
    check(scene(talk, '我们一起赶往芦荻港。'), home, []);
});

test('地点镜头中的第一人称与现场主角同名行动等价，镜头仍留在该地点', () => {
    const inn = move(start(), '镜头切回客栈。');
    for (const action of ['独自离开客栈。', '独自前往芦荻港。', '独自抵达东城。']) {
        const byName = move(inn, '阿青' + action, 2), firstPerson = move(inn, '我' + action, 2);
        assert.deepEqual(firstPerson.sceneState, byName.sceneState);
        check(scene(inn, '我' + action), ['阿月', ...boat], ['客栈']);
        check(scene(firstPerson), ['阿月', ...boat], ['客栈']);
        check(scene(firstPerson, '镜头切到阿青。'), ['阿青'], action.includes('抵达') ? ['东城'] : []);
    }
});

test('所有人途经第二站后仍能切回空起点，分轮、同轮、备份与回滚得到同一现场', () => {
    const { memory, chat, write, plan } = fixture();
    write('阿青和阿月抵达芦荻港。');
    write('阿舟和阿绫抵达芦荻港。');
    write('阿青和阿月抵达东城。');
    const fromPort = '阿舟和阿绫离开芦荻港，赶往东城。', cut = '镜头切回客栈。';
    check(scene(memory.stateLedger, fromPort + cut), [], ['客栈']);
    const cutoff = chat.length;
    write(fromPort);
    const copy = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'multi')), 'multi').memory;
    for (const data of [memory, copy]) {
        check(scene(data.stateLedger), home, ['东城']);
        check(scene(data.stateLedger, cut), [], ['客栈']);
        const empty = plan(cut + '看看旧匣。', { data });
        assert.match(empty.world, /开市消息/);
        assert.doesNotMatch(empty.world, /城门消息|改道消息|停航消息/);
        assert.doesNotMatch(empty.clue, /伏笔/);
    }
    write(cut);
    check(scene(memory.stateLedger), [], ['客栈']);
    check(scene(memory.stateLedger, '镜头切到阿绫。'), boat, []);
    check(scene(memory.stateLedger, '镜头切到阿青。镜头切回客栈。'), [], ['客栈']);
    assert.ok(rollbackLiveState(copy, cutoff));
    check(scene(copy.stateLedger, '镜头切回芦荻港。'), boat, ['芦荻港']);
    check(scene(copy.stateLedger, '镜头切回从未见过的药铺。'), home, ['东城']);
});

test('异地抵达只结算一次，不把另一队的所在地写成出发地', () => {
    const road = move(move(start(), split), '阿青和阿月抵达东城。', 2);
    for (const verb of ['抵达', '终于来到', '走进了', '返回', '回到']) {
        const dock = move(road, '阿舟和阿绫' + verb + '芦荻港。', 3);
        check(scene(dock), home, ['东城']);
        for (const key of boat) {
            const route = dock.sceneState.routes.find(item => item.key === key);
            assert.equal(route.origin, '客栈');
            assert.equal(route.destination, '芦荻港');
        }
        const next = move(dock, '阿绫抵达东城。', 4);
        assert.equal(next.sceneState.routes.find(item => item.key === '阿绫').origin, '芦荻港');
    }
});

test('抵达前的条件不会改动行程、在场名单或收件范围', () => {
    const { memory, write, plan } = fixture();
    write(split);
    const prior = structuredClone(memory.stateLedger.sceneState);
    for (const line of ['阿绫在抵达芦荻港前就打消了这个念头。', '阿绫抵达芦荻港前，先通知我。', '阿绫离开客栈前，先通知我。']) {
        assert.doesNotMatch(plan(line).world, /改道消息|停航消息/);
        write(line);
        assert.deepEqual(memory.stateLedger.sceneState, prior);
    }
});

for (const text of ['阿绫站在我面前。', '阿绫走进来。', '阿绫走了进来。']) {
    test('明确出现在眼前的人留在现场，不被当成未发生的动作或离开 · ' + text, () => {
        const road = move(start(), split);
        check(scene(road, text), [...home, '阿绫'], ['客栈']);
        const back = move(road, text, 2);
        check(scene(back), [...home, '阿绫'], ['客栈']);
        check(scene(back, '镜头切到阿舟。'), ['阿舟'], []);
    });
}

test('旧起点只保留有限地名，不保留沿途收件人，也不记录未抵达的改道目标', () => {
    let ledger = start();
    for (let i = 1; i <= MAX_PAST_PLACES + 3; i++) {
        ledger = move(ledger, '阿青出发前往驿站' + i + '。', i * 2 - 1);
        ledger = move(ledger, '阿青抵达驿站' + i + '。', i * 2);
    }
    const old = ledger.sceneState.pastPlaces;
    assert.equal(old.length, MAX_PAST_PLACES);
    assert.equal(new Set(old).size, MAX_PAST_PLACES);
    assert.ok(!old.includes('驿站1'));
    check(scene(ledger, '镜头切回驿站3。'), [], ['驿站3']);
    const detour = move(move(ledger, '阿青前往西渡口。', 80), '阿青改道前往东城。', 81);
    assert.ok(!detour.sceneState.pastPlaces.includes('西渡口'));
    check(scene(detour, '镜头切到西渡口。'), ['阿青'], []);
});

test('手动更改无关字段和关闭场景保留旧行程，切回另一方不会将出发地点视为当前所在', () => {
    const previous = move(start(), split);
    const manual = applyStateChanges(previous, payload(2, { characters: { 阿舟: { bodyStatus: '指尖擦伤' } } }), 2);
    assert.deepEqual(manual.sceneState, previous.sceneState);
    const disabled = move(previous, '阿舟抵达芦荻港。', 2, {}, { sceneMemory: false });
    assert.deepEqual(disabled.sceneState, previous.sceneState);
    check(scene(manual, '镜头切到阿绫。'), boat, []);
});

test('篡改的行程、非对称同行记录和非法增量不能通过备份恢复', () => {
    const { memory, write } = fixture();
    write(split);
    const broken = edit => {
        const copy = structuredClone(memory);
        edit(copy);
        assert.throws(() => parseMemoryBackup(JSON.stringify(createMemoryBackup(copy, 'trips')), 'trips'));
    };
    broken(copy => { copy.stateLedger.sceneState.routes[0].status = 'arrived_maybe'; });
    broken(copy => { copy.stateLedger.sceneState.routes[0].companions = ['阿舟']; });
    broken(copy => { copy.stateSync.entries.at(-1).postStateDelta.v.sceneState.v.routes[0].destination = '<private>'; });
    broken(copy => { copy.stateSync.entries.at(-1).postStateDelta.v.sceneState = { t: 'o', v: {} }; });
    broken(copy => { copy.stateLedger.sceneState.pastPlaces = ['客栈', '客栈']; });
    broken(copy => { copy.stateLedger.sceneState.pastPlaces = Array.from({ length: MAX_PAST_PLACES + 1 }, (_, i) => '驿站' + i); });
    broken(copy => { copy.stateSync.entries.at(-1).postStateDelta.v.sceneState.v.pastPlaces = ['<private>']; });
    write('镜头切到阿舟。');
    broken(copy => { copy.stateLedger.sceneState.occupants = ['阿舟']; });
    broken(copy => { copy.stateLedger.sceneState.occupants = ['林峰', '林峰']; });
    broken(copy => { copy.stateLedger.sceneState.occupants = ['陌生人']; });
    broken(copy => { copy.stateSync.entries.at(-1).postStateDelta.v.sceneState.v.occupants = '阿舟'; });
});
