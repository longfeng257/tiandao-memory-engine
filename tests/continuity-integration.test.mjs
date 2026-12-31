import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatHistoryReplacement, contextualRetrievalQuery } from '../history-builder.js';
import { DEFAULT_SETTINGS, createEmptyMemoryData, normalizeMemoryData, retrieveRelevantArchivedMemories,
    buildInjectedMemoryPrompt } from '../memory-engine.js';

const settings = { ...DEFAULT_SETTINGS, sceneMemory: true, placeMemory: true, relationshipMemory: true, worldMode: 'review' };
const promise = '阿舟在白鹭渡答应替阿青保管铜钥匙。';
const result = '阿舟在白鹭渡把铜钥匙还给了阿青。';

function journey(paid = false) {
    const memory = createEmptyMemoryData(), chat = [];
    for (let r = 1; r <= 400; r++) {
        const text = r === 1 ? promise : r === 237 && paid ? result : r === 400 ? '阿舟拿出一封有关铜钥匙的信。' : '山中暮色渐浓。';
        chat.push({ is_user: true, mes: '接着走。' }, { is_user: false, mes: text });
        const item = { id: `L0_${r}`, level: 0, roundRange: String(r), startMessageId: 2 * r - 2, endMessageId: 2 * r - 1, text };
        if (text === promise || text === result) {
            item.keywords = ['铜钥匙'];
            item.placeNotes = [{ name: '白鹭渡', region: '南州', people: ['阿舟', '阿青'], thread: '保管铜钥匙',
                kind: r === 1 ? 'promise' : 'resolved', evidence: text, visibility: 'public' }];
            item.relationNotes = [{ from: '阿舟', to: '阿青', fromKey: '阿舟', toKey: '阿青', kind: 'promise', topic: '保管铜钥匙',
                status: r === 1 ? 'active' : 'ended', visibility: 'public', knownBy: ['阿舟', '阿青'], evidence: text }];
        }
        memory.archivePool.push(item);
    }
    memory.levels[0] = memory.archivePool.slice(-6);
    memory.levels[3] = [{ id: 'L3', level: 3, roundRange: '1-394', startMessageId: 0, endMessageId: 787, text: '两人出门远游。' }];
    memory.lastProcessedRound = 400;
    memory.lastProcessedMessageId = 799;
    chat.push({ is_user: true, mes: '我接过来看了看。' });
    return { memory: normalizeMemoryData(memory), chat };
}

test('continuations use recent visible prose and preserve explicit topics, settings and state boundaries', () => {
    const messages = [{ mes: '阿舟拿出一封信。<suwei_state>隐秘口令</suwei_state>' }, { is_system: true, mes: '后台指令' },
        { extra: { tool_invocations: [] }, mes: '内部信息' }, { is_user: true, mes: '继续' }];
    for (const user of ['继续', '然后呢？', '他后来怎么样了？', '我接过来看了看。']) {
        const query = contextualRetrievalQuery(user, messages, settings);
        assert.match(query, /阿舟拿出一封信/);
        assert.doesNotMatch(query, /隐秘|指令|内部/);
    }
    for (const user of ['铜钥匙呢？', '我问阿舟', '我打开地图']) assert.equal(contextualRetrievalQuery(user, messages, settings), user);
    assert.equal(contextualRetrievalQuery('继续', messages, { sceneMemory: false }), '继续');
});

for (const paid of [false, true]) test(`400 turns: implied object reactivates original promise once, preserving outcome (${paid})`, async () => {
    const { memory, chat } = journey(paid);
    const query = contextualRetrievalQuery(chat.at(-1).mes, chat, settings);
    const retrieved = await retrieveRelevantArchivedMemories(settings, memory, query, { focusQuery: query, generationEnd: 800, rawStart: 790 });
    assert.ok(retrieved.some(item => item.id === 'L0_1'));
    const plan = buildChatHistoryReplacement(memory, chat, chat.map((message, index) => ({ ...message, index })), settings,
        retrieved, '阿青', { placeQuery: '白鹭渡', relationshipQuery: '阿舟', sceneQuery: query });
    assert.equal(plan.coveredRounds, 395);
    assert.equal(plan.text.split(promise).length - 1, 1);
    assert.equal(plan.text.split(result).length - 1, Number(paid));
    assert.match(plan.text, /地点档案/);
    // Legacy promises stay in the archive, not as a second relationship reminder.
    assert.ok(!plan.injections.some(item => item.kind === 'relationship'));
    assert.equal(memory.archivePool.filter(item => item.relationNotes?.length).at(-1).relationNotes[0].status, paid ? 'ended' : 'active');
});

test('private observations are limited to an unambiguous viewpoint, even when the entire cast is loaded', () => {
    const characters = { 阿舟: { aliases: ['船长', '掌柜'], viewTarget: '星纹密信' }, 阿青: { aliases: ['掌柜'], viewTarget: '青色密信' } };
    const render = name => buildInjectedMemoryPrompt({ stateLedger: { characters } }, [], name, { ledgerOnly: true });
    assert.match(render('船长'), /星纹密信/);
    assert.doesNotMatch(render('阿青'), /星纹密信/);
    for (const viewer of ['掌柜', '']) assert.doesNotMatch(render(viewer), /星纹密信|青色密信/);
});

test('the final prompt names actual recipients, suppresses absent recipients and does not publish hidden motivations', () => {
    const memory = createEmptyMemoryData();
    const chat = [{ is_user: true, mes: '我们稍等片刻。' }, { is_user: false, mes: '阿青和阿舟在客栈喝茶。' }, { is_user: true, mes: '阿舟，你怎么了？' }];
    const ledger = { characters: { 阿青: { present: true, location: '客栈' }, 阿舟: { present: true, location: '客栈' } }, time: '第3天', todosAndPromises: [] };
    memory.stateLedger = ledger;
    memory.lastProcessedMessageId = 1;
    memory.lastProcessedRound = 1;
    const note = { id: 'ferry', actor: '船夫', thread: '渡口停航', activity: '私下休整', location: '渡口', time: '第1天', occurredAt: '第1天',
        knownAt: '第2天', knownBy: ['阿舟'], channel: '密信', stage: 'active', kind: 'observed', impact: 'routine', visibility: 'observable',
        observable: '渡口已停航。', evidence: '渡口已停航。', decision: 'accepted', effects: { potential: '渡口可能拆除' } };
    memory.archivePool = [{ id: 'l0_1', roundRange: '1', level: 0, startMessageId: 0, endMessageId: 1,
        postStateSnapshot: ledger, text: '阿青和阿舟在客栈喝茶。', worldNotes: [note] }];
    const render = () => buildChatHistoryReplacement(memory, chat, chat.map((m, index) => ({ ...m, index })), settings, [], '阿青').text;
    assert.match(render(), /明确收件人：阿舟/);
    assert.match(render(), /渡口已停航/);
    assert.doesNotMatch(render(), /私下休整|拆除/);
    note.knownBy = ['阿远'];
    assert.doesNotMatch(render(), /渡口已停航/);
    note.knownIn = ['客栈'];
    assert.match(render(), /传至地区：客栈/);
});
