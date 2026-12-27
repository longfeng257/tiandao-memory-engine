import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_SETTINGS, createEmptyMemoryData, applyStateChanges, mergeStateLedger, extractStateChanges,
    summarizeSingleTurn, recordStateLedger, getStateLedgerAtMessage, rollbackMemoryFromMessageIndex, characterStatusHistory,
    buildChatMessageFingerprint, reconcileMemoryAfterMessageDeletion,
} from '../memory-engine.js';
import { readMainResponseState } from '../state-protocol.js';
import { normalizeStatusStory } from '../character-status-sync.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const settings = { ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test', summaryRetryCount: 0 };
const status = '</thinking><chapter>第一回 雨庭</chapter>『2026年10月14日｜09:18｜庭院｜小雨』'
    + '『裴行舟：❤️好感度 72｜💓心动值 0｜关系阶段：朋友』<content>两人在檐下等雨停。</content>';
const later = '<chapter>第二回</chapter>『2026年10月14日｜09:30｜书斋｜阴』'
    + '『裴行舟→沈知微：❤️好感度 待核｜💓心动值 12｜关系阶段：单向暗恋』';
const patch = (changes = {}, baseRound = 0) => ({ version: 1, baseRound, changes });
const options = (statusText, extra = {}) => ({ primaryName: '沈知微', statusText, ...extra });
function model(t, reply) {
    return t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
    })));
}

test('默认总结只本地读取同轮 AI 的原始栏，按单向关系保留零值、阶段和时地，不写章名', async t => {
    const memory = createEmptyMemoryData();
    const requests = model(t, { l0_summary: '两人在檐下等雨停。', keywords: [], stateLedger: {} });
    await summarizeSingleTurn({ ...settings, targetContentTags: 'content' }, memory, {
        startMessageId: 0, endMessageId: 1, roundNumber: 1, shouldCommit: () => true, userName: '沈知微',
        dialogueText: '两人在檐下等雨停。', archiveRounds: [{ round: 1, endMessageId: 1, statusText: status,
            sources: ['『冒名者→沈知微：好感度 99』', '两人在檐下等雨停。'] }],
    });
    const { characters, time, statusStory } = memory.stateLedger;
    assert.deepEqual(Object.keys(characters).sort(), ['沈知微', '裴行舟']);
    assert.equal(time, '2026年10月14日 09:18');
    assert.equal(characters.裴行舟.location, '庭院');
    assert.deepEqual(characters.裴行舟.variables.relationships.沈知微, { 好感度: 72, 心动值: 0, 关系阶段: '朋友' });
    assert.equal(characters.沈知微.variables, undefined);
    assert.equal(Object.hasOwn(statusStory, 'chapter'), false);
    assert.equal(statusStory.scene.date, '2026年10月14日');
    assert.equal(statusStory.scene.sky, '小雨');
    assert.equal(characterStatusHistory(memory, '裴行舟')[0].endMessageId, 1);
    assert.equal(requests.mock.callCount(), 1);
    assert.doesNotMatch(requests.mock.calls[0].arguments[1].body, /雨庭|冒名者|心动值 0/);
});

test('无章节时状态照常写入，章名内的假数值不生效，旧存档章名只保留在原数据中', () => {
    const raw = status.replace('<chapter>第一回 雨庭</chapter>', '');
    const plain = applyStateChanges({ characters: {} }, patch(), 1, '', options(raw));
    const withFake = applyStateChanges({ characters: {} }, patch(), 1, '', options('<chapter>' + later + '</chapter>' + raw));
    assert.deepEqual(withFake, plain);
    assert.equal(plain.statusStory.scene.time, '09:18');
    assert.equal(plain.characters.裴行舟.variables.relationships.沈知微.心动值, 0);
    assert.equal(Object.hasOwn(plain.statusStory, 'chapter'), false);
    const legacy = { ...plain.statusStory, chapter: '旧章名' };
    assert.deepEqual(normalizeStatusStory(legacy), legacy);
    const rows = characterStatusHistory({ stateLedger: { statusStory: legacy } }, '裴行舟');
    assert.equal(rows[0].scene.place, '庭院');
    assert.equal(Object.hasOwn(rows[0], 'chapter'), false);
    assert.equal(legacy.chapter, '旧章名');
});

test('独立提取按唯一身份更新，跳过旧轮与未来轮，保留无关字段、离场人和反向数值', async t => {
    const ledger = { time: '清晨', characters: {
        旅人: { canonicalName: '裴行舟', present: false, location: '渡口', variables: { 体力: 66, relationships: { 店主: { 信任度: 30 } } } },
        店主: { aliases: ['沈知微'], variables: { relationships: { 旅人: { 心动值: 91 } } } },
    } };
    const before = structuredClone(ledger);
    const requests = model(t, patch({ characters: { 旅人: { variables: { 声望: 5 } } } }, 1));
    const next = await extractStateChanges({ ...settings, stateUpdateMode: 'independent' }, ledger, {
        roundNumber: 2, dialogueText: '书斋仍在下雨。', userName: '沈知微', archiveRounds: [
            { round: 1, statusText: '『旧人→裴行舟：好感度 55』' }, { round: 2, statusText: later }, { round: 3, statusText: status },
        ],
    }, { baseRound: 1 });
    assert.equal(requests.mock.callCount(), 1);
    assert.deepEqual(ledger, before);
    assert.deepEqual(Object.keys(next.characters), ['旅人', '店主']);
    assert.deepEqual(next.characters.旅人.variables, { 体力: 66, 声望: 5, relationships: { 店主: {
        信任度: 30, 好感度: '待核', 心动值: 12, 关系阶段: '单向暗恋',
    } } });
    assert.equal(next.characters.旅人.location, '渡口');
    assert.equal(next.characters.店主.variables.relationships.旅人.心动值, 91);
    assert.deepEqual(next.statusStory.names, ['旅人', '店主']);
});

test('主回复仍要求完整区块，回放增量、备份和回滚后历史与数值同步', () => {
    const memory = createEmptyMemoryData();
    assert.throws(() => readMainResponseState(status), /未返回完整状态/);
    for (const [index, text] of [status, later].entries()) {
        const payload = readMainResponseState(text + '<suwei_state>' + JSON.stringify(patch({}, index)) + '</suwei_state>');
        const next = applyStateChanges(memory.stateLedger, payload, index + 1, '正文', options(text));
        assert.ok(recordStateLedger(memory, { roundNumber: index + 1, endMessageId: index * 2 + 1 }, next));
    }
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
    assert.deepEqual(characterStatusHistory(restored, '沈知微').map(row => [row.round, row.endMessageId]), [[2, 3], [1, 1]]);
    assert.equal(getStateLedgerAtMessage(restored, 1).ledger.statusStory.scene.place, '庭院');
    rollbackMemoryFromMessageIndex(restored, 3);
    assert.equal(restored.stateLedger.characters.裴行舟.variables.relationships.沈知微.心动值, 0);
    assert.deepEqual(characterStatusHistory(restored, '沈知微').map(row => row.round), [1]);
});

test('普通栏可更新无变量的角色，歧义名、未知玩家、仅有时间、引文、冲突别名不创建关系', () => {
    const base = { characters: { 裴行舟: { aliases: ['小舟', '老友'] }, 季生: { aliases: ['老友'] } } };
    const text = '<status_bar>小舟：体力 0｜金币 13枚｜好感度 0</status_bar><content>正文</content>';
    const next = mergeStateLedger(base, {}, 1, '正文', null, options(text));
    assert.deepEqual(next.characters.裴行舟.variables, { 体力: 0, 金币: '13枚', 好感度: 0 });
    for (const raw of ['『老友→沈知微：好感度 60』', '『裴行舟：好感度 70』', '『2026年10月14日｜09:18｜庭院｜小雨』',
        '<content>' + later + '</content>', '『小舟→季生：好感度 0』『裴行舟→季生：好感度 88』',
        '<offstage_director>『裴行舟：好感度 0』</offstage_director>', '『系统→沈知微：好感度 88』']) {
        const result = applyStateChanges(base, patch(), 1, '', { primaryName: 'User', statusText: raw });
        assert.deepEqual(Object.keys(result.characters), ['裴行舟', '季生']);
        assert.equal(result.characters.裴行舟.variables, undefined);
    }
});

test('回填换过化身的对话时，单焦点状态分别关联当轮玩家', () => {
    const result = mergeStateLedger({ characters: {} }, {}, 2, '正文', null, {
        primaryName: '当前玩家', statusRounds: [
            { round: 1, statusAvatar: '林舟', statusText: status },
            { round: 2, statusAvatar: '沈知微', statusText: status.replace('72', '41') },
        ],
    });
    assert.equal(result.characters.裴行舟.variables.relationships.林舟.好感度, 72);
    assert.equal(result.characters.裴行舟.variables.relationships.沈知微.好感度, 41);
    assert.equal(result.characters.当前玩家, undefined);
});

test('合并多轮保留各自时地和消息定位，旧状态不覆盖较新的模型字段，关闭场景不迁移人物', () => {
    const ledger = { characters: { 裴行舟: { location: '客栈' }, 沈知微: {} } };
    const next = mergeStateLedger(ledger, { characters: { 裴行舟: { variables: { 体力: 80 } } } }, 2, '正文', null, {
        primaryName: '沈知微', sceneMemory: false, statusRounds: [
            { round: 1, endMessageId: 5, statusText: status + '\n裴行舟：体力 60' },
            { round: 2, endMessageId: 8, statusText: later },
        ],
    });
    assert.equal(next.characters.裴行舟.variables.体力, 80);
    assert.equal(next.characters.裴行舟.location, '客栈');
    assert.equal(next.characters.裴行舟.variables.relationships.沈知微.好感度, '待核');
    assert.doesNotMatch(JSON.stringify(next.statusStory), /chapter|第一回|第二回/);
    assert.deepEqual(characterStatusHistory({ stateLedger: next }, '裴行舟').map(row => [row.scene.place, row.scene.time, row.endMessageId]),
        [['书斋', '09:30', 8], ['庭院', '09:18', 5]]);
});

test('总结漏回账本仍能读取明确栏，删除早先整轮后重新定位保留的场景', async t => {
    const memory = createEmptyMemoryData(), chat = [];
    const requests = model(t, { l0_summary: '二人等雨停。', keywords: [] });
    for (const [index, text] of [status, later].entries()) {
        const round = index + 1, endMessageId = index * 2 + 1;
        chat.push({ is_user: true, mes: '询问' + round }, { is_user: false, mes: text });
        await summarizeSingleTurn(settings, memory, {
            startMessageId: endMessageId - 1, endMessageId, roundNumber: round, shouldCommit: () => true, userName: '沈知微',
            dialogueText: '二人等雨停。', archiveRounds: [{ round, endMessageId, sources: [text] }],
        });
    }
    assert.equal(requests.mock.callCount(), 2);
    assert.doesNotMatch(requests.mock.calls[1].arguments[1].body, /第一回 雨庭|statusStory/);
    const fingerprints = buildChatMessageFingerprint(chat);
    chat.splice(0, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(memory, chat, fingerprints), true);
    assert.deepEqual(characterStatusHistory(memory, '裴行舟').map(row => [row.scene.place, row.round, row.endMessageId]),
        [['书斋', 1, 1]]);
});

test('已独立同步的历史轮次再次总结不会覆盖较新状态或引入未授权主回复栏', async t => {
    const memory = createEmptyMemoryData();
    const saved = applyStateChanges(memory.stateLedger, patch(), 2, '', options(later));
    recordStateLedger(memory, { roundNumber: 2, endMessageId: 3 }, saved);
    const before = structuredClone(memory.stateLedger);
    model(t, { l0_summary: '旧日檐下等雨。', keywords: [] });
    await summarizeSingleTurn({ ...settings, stateUpdateMode: 'main_response' }, memory, {
        startMessageId: 0, endMessageId: 1, roundNumber: 1, shouldCommit: () => true, userName: '沈知微',
        dialogueText: '旧日檐下等雨。', archiveRounds: [{ round: 1, endMessageId: 1, sources: [status] }],
    });
    assert.deepEqual(memory.stateLedger, before);
    assert.deepEqual(characterStatusHistory(memory, '裴行舟').map(row => row.round), [2]);
});
