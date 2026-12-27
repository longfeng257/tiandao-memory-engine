import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_SETTINGS, createEmptyMemoryData, summarizeSingleTurn, recordStateLedger,
    buildInjectedMemoryPrompt, buildNarrativeStoryView, rollbackMemoryFromMessageIndex,
} from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { CHARACTER_EVENT_RULE } from '../character-events.js';

const settings = {
    ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test', model: 'test', summaryRetryCount: 2,
    stateUpdateMode: 'with_summary', enableRetrieval: false, narrativeMemory: false, relationshipMemory: false,
    longTermMemory: false, placeMemory: false, worldMode: 'off', sceneMemory: false,
};
const publicSummary = '商队清点物资，按原定路线继续航行。';
const discovery = {
    name: '秦帆', category: '经历', title: '账上的缺口', body: '秦帆核对账册', change: '查明钱款被挪用',
    evidence: '秦帆核对账册，查明钱款被挪用。仅秦帆知晓。', scope: '仅秦帆知晓',
};
const response = { l0_summary: publicSummary, keywords: ['商队'], stateLedger: {
    time: '第2天', characters: { 秦帆: { present: true, location: '甲板', locationEvidence: '秦帆站在甲板上。' } },
} };
const source = '秦帆站在甲板上。' + publicSummary + '<private>' + discovery.evidence + '</private>';
const saved = { ...discovery, ownerEntityId: '秦帆', offset: 0 };

function turn(lines = [source], startRound = 1) {
    const archiveRounds = lines.map((text, index) => {
        const round = startRound + index;
        return { round, startMessageId: round * 2 - 2, endMessageId: round * 2 - 1, sources: ['继续。', text] };
    });
    return { startMessageId: archiveRounds[0].startMessageId, endMessageId: archiveRounds.at(-1).endMessageId,
        startRound, roundNumber: archiveRounds.at(-1).round, endRound: archiveRounds.at(-1).round,
        shouldCommit: () => true, userName: '秦帆', charName: '何掌柜', dialogueText: lines.join('\n'), archiveRounds };
}

function model(t, ...answers) {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, request) => {
        const reply = answers[calls.length] || answers.at(-1);
        calls.push(JSON.parse(request.body).messages);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
    });
    return calls;
}

test('普通人物卡关闭可选档案后，一次 L0 请求同时建立人物并写入本人经历', async t => {
    const memory = createEmptyMemoryData();
    const calls = model(t, { ...response, characterEvents: [discovery] });
    const result = await summarizeSingleTurn(settings, memory, turn());
    assert.equal(calls.length, 1);
    assert.ok(calls[0][0].content.includes(CHARACTER_EVENT_RULE));
    assert.equal(result.text, publicSummary);
    assert.deepEqual(memory.archivePool[0].characterEvents, [saved]);
    assert.deepEqual(memory.levels[0][0].characterEvents, [saved]);
    assert.equal(memory.stateLedger.characters.秦帆.location, '甲板');
    assert.doesNotMatch(JSON.stringify(memory.stateLedger), /characterEvents|挪用/);
});

test('缺失、空值、格式错误和不实引文均不重试可用摘要，坏记录不影响同批其他记录', async t => {
    const bad = { ...discovery, evidence: discovery.evidence + '这句不在原文。' };
    const cases = [{}, { characterEvents: null }, { characterEvents: '无' }, { characterEvents: [bad] },
        { characterEvents: [{ ...discovery, change: '' }] }, { characterEvents: [bad, discovery] }];
    const calls = model(t, ...cases.map(fields => ({ ...response, ...fields })));
    for (const [i] of cases.entries()) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn(settings, memory, turn());
        assert.equal(calls.length, i + 1);
        assert.equal(memory.archivePool[0].text, publicSummary);
        assert.deepEqual(memory.archivePool[0].characterEvents ?? [], i === cases.length - 1 ? [saved] : []);
    }
});

test('连续多轮按原始消息核对偏移，跨消息拼接与状态块均不能成为证据', async t => {
    const memory = createEmptyMemoryData();
    const invented = { ...discovery, body: '秦帆推开暗门', change: '找到了失踪的客商', evidence: '秦帆推开暗门，找到了失踪的客商。' };
    const inputs = turn(['秦帆推开暗门，', '找到了失踪的客商。<suwei_state>' + invented.evidence + '</suwei_state>', source]);
    const calls = model(t, { ...response, characterEvents: [invented, { ...discovery, offset: 0, ownerEntityId: '何掌柜' }] });
    await summarizeSingleTurn(settings, memory, inputs);
    assert.equal(calls.length, 1);
    assert.equal(memory.archivePool[0].roundRange, '1-3');
    assert.deepEqual(memory.archivePool[0].characterEvents, [{ ...saved, offset: 2 }]);
});

test('只生成摘要时仍记录本人经历，保留已经独立同步的账本', async t => {
    const memory = createEmptyMemoryData();
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, {
        ...memory.stateLedger, time: '第1天', characters: { 秦帆: { present: true, location: '船舱' } },
    });
    const before = structuredClone(memory.stateLedger);
    const calls = model(t, { l0_summary: publicSummary, keywords: [], characterEvents: [discovery] });
    await summarizeSingleTurn(settings, memory, { ...turn(), summaryOnly: true });
    assert.equal(calls.length, 1);
    assert.ok(calls[0][0].content.includes(CHARACTER_EVENT_RULE));
    assert.deepEqual(memory.archivePool[0].characterEvents, [saved]);
    assert.deepEqual(memory.stateLedger, before);
});

for (const stateUpdateMode of ['independent', 'main_response']) {
    test(stateUpdateMode + ' 模式只在原有摘要请求中提取人物经历', async t => {
        const memory = createEmptyMemoryData();
        const ledger = { ...memory.stateLedger, characters: { 秦帆: { present: true } } };
        const answer = { l0_summary: publicSummary, keywords: [], characterEvents: [discovery] };
        if (stateUpdateMode === 'main_response') {
            recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, ledger);
        } else {
            memory.stateLedger = ledger;
            answer.stateUpdate = { version: 1, baseRound: 0, changes: {} };
        }
        const calls = model(t, answer);
        await summarizeSingleTurn({ ...settings, stateUpdateMode }, memory, turn());
        assert.equal(calls.length, 1);
        assert.ok(calls[0][0].content.includes(CHARACTER_EVENT_RULE));
        assert.deepEqual(memory.archivePool[0].characterEvents, [saved]);
    });
}

test('经历经备份导入后仍随来源回滚，拒绝无效的经历字段', async t => {
    const memory = createEmptyMemoryData();
    model(t, response, { ...response, characterEvents: [discovery] });
    await summarizeSingleTurn(settings, memory, turn(['商队装船。']));
    await summarizeSingleTurn(settings, memory, turn([source], 2));
    const json = JSON.stringify(createMemoryBackup(memory, 'voyage', 123));
    const restored = parseMemoryBackup(json, 'voyage').memory;
    assert.equal(restored.archivePool.length, 2);
    assert.deepEqual(restored.archivePool[1].characterEvents, [saved]);
    const invalid = JSON.parse(json);
    invalid.memory.archivePool[1].characterEvents[0].offset = 1;
    assert.throws(() => parseMemoryBackup(JSON.stringify(invalid), 'voyage'), /characterEvents/);
    invalid.memory.archivePool[1].characterEvents[0].offset = -1;
    assert.throws(() => parseMemoryBackup(JSON.stringify(invalid), 'voyage'), /characterEvents|人物经历/);
    assert.equal(rollbackMemoryFromMessageIndex(restored, 2), true);
    assert.equal(restored.archivePool.length, 1);
    assert.equal(restored.levels[0].length, 1);
    assert.doesNotMatch(JSON.stringify(restored), /挪用|仅秦帆知晓/);
});

test('仅人物层的私密引文不进公开记忆注入、剧情总览或下一次摘要上下文', async t => {
    const memory = createEmptyMemoryData();
    const calls = model(t, { ...response, characterEvents: [discovery] }, response);
    await summarizeSingleTurn(settings, memory, turn());
    assert.deepEqual(memory.archivePool[0].characterEvents, [saved]);
    const privateWords = /账上的缺口|核对账册|挪用|仅秦帆知晓/;
    for (const prompt of [buildInjectedMemoryPrompt(memory, [], '何掌柜'), buildNarrativeStoryView(memory)]) {
        assert.match(prompt, /商队/);
        assert.doesNotMatch(prompt, privateWords);
    }
    await summarizeSingleTurn(settings, memory, turn(['商队已经靠岸。'], 2));
    assert.equal(calls.length, 2);
    assert.doesNotMatch(JSON.stringify(calls[1]), privateWords);
});

test('重整原区间省略字段时重新验证旧经历，原句移除或明确返回空数组后不再保留', async t => {
    const calls = model(t, { ...response, characterEvents: [discovery] }, response, response, { ...response, characterEvents: [] });
    const memory = createEmptyMemoryData();
    await summarizeSingleTurn(settings, memory, turn());
    const previousL0 = structuredClone(memory.archivePool[0]);
    await summarizeSingleTurn(settings, memory, turn());
    assert.deepEqual(memory.archivePool[0].characterEvents, [saved]);
    for (const text of [publicSummary, source]) {
        const replacement = await summarizeSingleTurn(settings, createEmptyMemoryData(), { ...turn([text]), previousL0 });
        assert.equal(replacement.characterEvents, undefined);
    }
    assert.equal(calls.length, 4);
});

test('组内首轮无可用原文时，偏移仍从存档起点计算', async t => {
    const memory = createEmptyMemoryData();
    const input = turn(['', source]);
    input.archiveRounds.shift();
    model(t, { ...response, characterEvents: [discovery] });
    await summarizeSingleTurn(settings, memory, input);
    assert.deepEqual(memory.archivePool[0].characterEvents, [{ ...saved, offset: 1 }]);
});
