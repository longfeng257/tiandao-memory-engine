import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStateChanges, mergeStateLedger, createEmptyMemoryData, recordStateLedger, getStateLedgerAtMessage,
    rollbackLiveState, DEFAULT_SETTINGS, extractStateChanges, summarizeSingleTurn } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { buildSceneContext } from '../scene-memory.js';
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
    const write = (text, changes) => {
        const n = chat.length / 2 + 1;
        assert.ok(recordStateLedger(memory, turn(n), move(memory.stateLedger, text, n, changes)));
        chat.push({ is_user: true, mes: '继续。' }, { is_user: false, mes: text });
    };
    write('雨落下来。');
    memory.archivePool.push({ level: 0, id: 'a', ...turn(1), text: '细雨。', worldNotes: [
        news('开市消息', { knownIn: ['客栈'] }), news('停航消息', { knownIn: ['芦荻港'] }),
        news('城门消息', { knownIn: ['东城'] }), news('改道消息', { knownBy: ['阿绫'] }),
    ], narrativeNotes: [{ kind: 'clue', name: '旧匣', topic: '核验', state: '旧匣待核验', status: 'active',
        people: [], places: [], tags: [], visibility: 'public', evidence: '旧匣须带上铜印才能核验。', trigger: { items: ['铜印'] } }] });
    const plan = (query, { data = memory, type = 'normal', through = chat.length, extra } = {}) => {
        const full = [...chat.slice(0, through), { mes: query, is_user: type !== 'continue' }];
        const result = buildChatHistoryReplacement(data, full, full, { ...settings, ...extra }, [], '阿青', { generationType: type });
        const read = kind => result.injections.filter(item => item.kind === kind).map(item => item.text).join('\n');
        return { world: read('world'), ledger: read('ledger'), clue: read('narrative'), plan: result };
    };
    return { memory, chat, write, plan };
}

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

test('当前镜头超出近期窗口后延续，各队所知、道具和地域不会串入，续写尾句只临时移动', () => {
    const { memory, write, plan } = fixture();
    write(split); write('镜头切到沈舟。');
    for (let i = 0; i < 12; i++) write('风雨未歇。');
    const before = structuredClone(memory);
    for (const scopedLedger of [true, false]) {
        const active = plan('查看旧匣。', { extra: { scopedLedger } });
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
    const dock = plan('继续。');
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
});

test('镜头切换不等于重逢，路上说话不丢失目的地，未到的人不会被旧在场标记带入', () => {
    const { memory, write, plan } = fixture();
    write(split); write('镜头切到阿舟。');
    assert.ok(!plan('继续。').plan.injections.some(item => item.kind === 'reunion'));
    write('阿绫对我点点头。');
    check(scene(memory.stateLedger), boat, []);
    assert.match(plan('继续。').ledger, /在途.*芦荻港/);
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
    write('镜头切到阿舟。');
    broken(copy => { copy.stateLedger.sceneState.occupants = ['阿舟']; });
    broken(copy => { copy.stateLedger.sceneState.occupants = ['林峰', '林峰']; });
    broken(copy => { copy.stateLedger.sceneState.occupants = ['陌生人']; });
    broken(copy => { copy.stateSync.entries.at(-1).postStateDelta.v.sceneState.v.occupants = '阿舟'; });
});
