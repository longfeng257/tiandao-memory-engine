import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyStateChanges, mergeStateLedger, DEFAULT_SETTINGS, createEmptyMemoryData, extractStateChanges,
    summarizeSingleTurn, backfillExistingChatHistory, cleanupPlaceholderCharacters, normalizeMemoryData,
    recordStateLedger, getStateLedgerAtMessage, rollbackMemoryFromMessageIndex, resolveStateLedgerAfterEntry,
} from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { readCharacterStatus } from '../character-status.js';

const settings = { ...DEFAULT_SETTINGS, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test',
    enableRetrieval: false, useEmbeddingApi: false, relationshipMemory: true, summaryRetryCount: 0 };
const actor = { importance: 'core', importanceReason: '共同护送船队前往北港', named: true, present: true };
const cast = { 沈舟: actor, 林岚: actor };
const bar = '沈舟：好感度 37｜体力 42\n林岚：好感度 0';
const payload = (characters, baseRound = 0) => ({ version: 1, baseRound, changes: { characters } });
const relations = (ledger, id) => ledger.characters[id].variables?.relationships;
const reply = response => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
const saved = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'chat')), 'chat').memory;
const player = { primaryName: '青禾', playerMode: 'player', relationshipMemory: true, statusText: bar };
const observer = { ...player, playerMode: 'observer' };
const note = (from, to) => ({ from, to, kind: 'attitude', topic: '航行', state: '愿意长期与对方合作', status: 'active',
    visibility: 'limited', knownBy: [from] });
const turn = (name = '青禾') => ({ userName: name, charName: '港口群像', roundNumber: 1, startMessageId: 0,
    endMessageId: 1, dialogueText: '沈舟和林岚离港。', statusText: bar, shouldCommit: () => true });

for (const full of [true, false]) {
    const label = full ? '完整合并' : '增量合并';
    const write = (old, characters, options, source = '') => full
        ? mergeStateLedger(old, { characters }, 1, source, undefined, options)
        : applyStateChanges(old, payload(characters), 1, source, options);

    test(label + '入局时保留玩家，未在场、只有个人状态或误判过客都不丢档', () => {
        for (const info of [undefined, { present: false, variables: { 体力: 0 } }, { importance: 'incidental' }]) {
            const changes = { ...cast, ...(info ? { 青禾: info } : {}), 看客: { variables: { 体力: 2 } } };
            const before = structuredClone(changes);
            const next = write({}, changes, player);
            assert.equal(next.characters.青禾.importance, 'core');
            assert.equal(next.characters.青禾.present, false);
            assert.equal(next.characters.青禾.variables?.体力, info?.variables?.体力);
            assert.equal(next.characters.看客, undefined);
            assert.deepEqual(relations(next, '沈舟'), { 青禾: { 好感度: 37 } });
            assert.deepEqual(relations(next, '林岚'), { 青禾: { 好感度: 0 } });
            assert.equal(relations(next, '青禾'), undefined);
            assert.deepEqual(changes, before);
        }
    });

    test(label + '自动判断分清剧中行动、署名、状态栏、私密段和场外指令', () => {
        const auto = { ...player, playerMode: 'auto' };
        for (const text of ['【青禾】：继续。', '【青禾】：请写下一个场景。', '<private>我走进客栈。</private>',
            '『青禾：体力 12』', '沈舟说：“我走进客栈。”', '我只想看小说。']) {
            const next = write({}, cast, auto, text);
            assert.equal(next.characters.青禾, undefined, text);
            assert.equal(relations(next, '沈舟'), undefined, text);
        }
        for (const [user, reply] of [['我接过信，跟着他上船。', '沈舟点头。'], ['', '你走进了客栈。'], ['', '青禾拿起长剑。']]) {
            const next = write({}, cast, { ...auto, sceneSources: [{ user: true, text: user }, { user: false, text: reply }] });
            assert.ok(next.characters.青禾, user || reply);
            assert.deepEqual(relations(next, '林岚'), { 青禾: { 好感度: 0 } });
        }
        const next = write({}, { ...cast, 青禾: actor }, { ...auto, sceneSources: [{ user: true, text: '我只是旁观者。' }] });
        assert.equal(next.characters.青禾, undefined);
    });

    test(label + '同名天道可明确入局，旁观允许同名剧中人物，不给省略对象的分数补人', () => {
        for (const primaryName of ['天道', '观测者', '旁观者', 'Observer']) {
            const auto = write({}, { ...cast, [primaryName]: actor }, { ...player, playerMode: 'auto', primaryName });
            assert.equal(auto.characters[primaryName], undefined);
            const next = write({}, cast, { ...player, primaryName });
            assert.deepEqual(relations(next, '沈舟'), { [primaryName]: { 好感度: 37 } });
        }
        const namesake = write({}, { ...cast, 青禾: actor }, { ...observer,
            statusText: '<content>青禾走进客栈。</content>\n' + bar + '\n林岚→青禾：信任 14' });
        assert.ok(namesake.characters.青禾);
        assert.deepEqual(relations(namesake, '林岚'), { 青禾: { 信任: 14 } });
        assert.equal(relations(namesake, '沈舟'), undefined);
    });

    test(label + '入局只匹配唯一身份，禁止借共享别名、泛称和占位符新建玩家', () => {
        const chars = { ...cast, 登记人: { ...actor, canonicalName: '林青禾', aliases: ['青禾'] } };
        const ledger = write({ characters: chars }, { 青禾: { variables: { 体力: 12 } } }, player);
        assert.equal(ledger.characters.青禾, undefined);
        assert.equal(ledger.characters.登记人.variables.体力, 12);
        assert.deepEqual(relations(ledger, '沈舟'), { 登记人: { 好感度: 37 } });
        const ambiguous = { ...chars, 另一人: { ...actor, aliases: ['青禾'] } };
        assert.equal(relations(write({ characters: ambiguous }, {}, player), '沈舟'), undefined);
        for (const primaryName of ['', 'User', '{{user}}', '玩家', '你', '主角', '老师', 'constructor', '__proto__']) {
            assert.deepEqual(Object.keys(write({}, cast, { ...player, primaryName }).characters), Object.keys(cast));
        }
    });

    test(label + '旁观阻止读者档案、关系、关系成长和镜像误写，保留个人变化和双方明示的零值', () => {
        const growth = { dimension: 'cognition', key: '核实', state: '决定亲自查账', turningPoint: true };
        const changes = { 青禾: actor, User: actor, 读者代号: { ...actor, canonicalName: '青禾' }, 林岚: actor,
            沈舟: { ...actor, variables: { 气力: 0, 好感度: 37, relationships: {
                青禾: { 好感度: 37 }, 玩家: { 信任度: 9 }, 未知: { 信任度: 80 }, 林岚: { 好感度: 37 },
            } }, growth: [growth, { ...growth, dimension: 'relationship', target: '青禾' }] } };
        const next = write({}, changes, { ...observer,
            statusText: bar + '\n沈舟→青禾：戒备 2\n沈舟→林岚：信任 0\n林岚→沈舟：信任 8' });
        assert.deepEqual(Object.keys(next.characters).sort(), ['林岚', '沈舟']);
        assert.deepEqual(next.characters.沈舟.variables, { 气力: 0, 体力: 42, relationships: { 林岚: { 信任: 0 } } });
        assert.deepEqual(relations(next, '林岚'), { 沈舟: { 信任: 8 } });
        assert.deepEqual(next.characters.沈舟.growth.map(row => row.dimension), ['cognition']);
    });

    test(label + '旁观冻结旧读者档案及其旧关系，姓名别名不接受新值和删除', () => {
        const old = { characters: { ...cast, 旧称: { ...actor, aliases: ['青禾'], variables: { 体力: 91 } },
            沈舟: { ...actor, variables: { relationships: { 旧称: { 好感度: 20 } } } } } };
        const before = structuredClone(old);
        const next = write(old, { 旧称: { importance: 'incidental' }, 青禾: { variables: { 体力: 1 } },
            沈舟: { variables: { relationships: { 旧称: { 好感度: 0 } } }, variablesRemove: ['relationships.青禾'] } },
        { ...observer, statusText: bar + '\n旧称：体力 3\n沈舟→旧称：好感度 50' });
        assert.deepEqual(old, before);
        assert.equal(next.characters.旧称.variables.体力, 91);
        assert.deepEqual(relations(next, '沈舟'), { 旧称: { 好感度: 20 } });
        assert.equal(next.characters.青禾, undefined);
    });
}

test('入局只把明确指向当前玩家的 User 占位写回原人物，不保存通用别名', () => {
    for (const full of [false, true]) {
        const previous = { characters: { 旧称: { ...actor, aliases: ['青禾'] }, 沈舟: actor } };
        const characters = { User: { canonicalName: '玩家', variables: { 体力: 17 } },
            沈舟: { variables: { relationships: { 玩家: { 戒备: 9 } } } } };
        const before = structuredClone({ previous, characters });
        const next = full ? mergeStateLedger(previous, { characters }, 1, '', undefined, player)
            : applyStateChanges(previous, payload(characters), 1, '', player);
        assert.deepEqual({ previous, characters }, before);
        assert.equal(next.characters.User, undefined);
        assert.equal(next.characters.旧称.variables.体力, 17);
        assert.deepEqual(next.characters.旧称.aliases, ['青禾']);
        assert.deepEqual(relations(next, '沈舟'), { 旧称: { 戒备: 9, 好感度: 37 } });
    }
});

test('旁观同名角色可跨轮继续成长，模型不能靠伪造本地身份标记把读者变成角色', () => {
    const memory = { ...createEmptyMemoryData(), playerMode: 'observer' };
    const first = applyStateChanges(memory.stateLedger, payload({ ...cast, 青禾: actor }), 1, '', {
        ...observer, statusText: '<content>青禾走进客栈。</content>\n' + bar });
    recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, first);
    const restored = saved(memory);
    const next = applyStateChanges(restored.stateLedger, payload({ 青禾: { variables: { 金币: 7 } } }, 1),
        2, '她拿到了报酬。', observer);
    assert.equal(next.characters.青禾.variables.金币, 7);
    assert.equal(relations(next, '沈舟'), undefined);
    const forged = mergeStateLedger({}, { characters: { 青禾: { ...actor, storyNamesake: true } } }, 1, '', undefined, observer);
    assert.equal(forged.characters.青禾, undefined);
});

test('同区间重总结缺少账本或漏掉玩家时，保留当前轮而非上一轮的档案', async t => {
    let response;
    t.mock.method(globalThis, 'fetch', async () => reply(response));
    for (const stateLedger of [undefined, { characters: cast }]) {
        const memory = { ...createEmptyMemoryData(), playerMode: 'player' };
        for (let index = 0; index < 2; index++) {
            response = { l0_summary: '沈舟陪青禾上船。', keywords: [], stateLedger: {
                characters: { ...cast, 青禾: { variables: { 体力: index + 5 } } } } };
            await summarizeSingleTurn(settings, memory, { ...turn(), roundNumber: index + 1, startMessageId: index * 2, endMessageId: index * 2 + 1 });
            memory.lastProcessedRound = index + 1;
            memory.lastProcessedMessageId = index * 2 + 1;
        }
        response = { l0_summary: '二人已经上船。', keywords: [], stateLedger };
        await summarizeSingleTurn(settings, memory, { ...turn(), statusText: '', roundNumber: 2, startMessageId: 2, endMessageId: 3 });
        assert.equal(memory.stateLedger.characters.青禾.variables.体力, 6);
        assert.equal(resolveStateLedgerAfterEntry(memory, memory.archivePool[0]).characters.青禾.variables.体力, 5);
        const restored = saved(memory);
        assert.equal(resolveStateLedgerAfterEntry(restored, restored.archivePool[1]).characters.青禾.variables.体力, 6);
    }
});

test('混合历史按轮处理天道旁观、真实玩家入局和已有基准，不误写旧轮数据', () => {
    const options = { playerMode: 'auto', primaryName: '后来人', statusRounds: [
        { round: 1, statusAvatar: '前任', userText: '我走进去。', statusText: '沈舟：好感度 99' },
        { round: 2, statusAvatar: '天道', userText: '继续。', statusText: '沈舟：好感度 88\n沈舟→林岚：信任 3' },
        { round: 3, statusAvatar: '青禾', userText: '我走进去。', statusText: '沈舟：好感度 6' },
    ] };
    const next = applyStateChanges({}, payload({ ...cast, 天道: actor }, 1), 3, '', options);
    assert.deepEqual(Object.keys(next.characters).sort(), ['林岚', '沈舟', '青禾']);
    assert.deepEqual(relations(next, '沈舟'), { 林岚: { 信任: 3 }, 青禾: { 好感度: 6 } });
});

test('真实独立提取、增量合并总结和普通总结都拒绝模型误建读者及往来', async t => {
    const messages = [];
    const characters = { ...cast, 青禾: actor };
    const relationNotes = [note('沈舟', '青禾'), note('林岚', '沈舟')];
    const update = { ...payload(characters), archive: { relationNotes } };
    t.mock.method(globalThis, 'fetch', async (_url, request) => {
        messages.push(JSON.parse(request.body).messages);
        return reply(messages.length === 1 ? update : { l0_summary: '两人离港。', keywords: [], relationNotes,
            stateUpdate: update, stateLedger: { characters } });
    });
    const old = { characters: { 青禾: { ...actor, bodyStatus: '私密旧档' } }, todosAndPromises: [] };
    const result = await extractStateChanges(settings, old, { ...turn(), playerMode: 'observer' }, { includeArchive: true });
    assert.equal(result.ledger.characters.青禾.bodyStatus, '私密旧档');
    assert.deepEqual(result.archiveSource.relationNotes.map(row => row.to), ['沈舟']);
    for (const stateUpdateMode of ['independent', 'with_summary']) {
        const memory = { ...createEmptyMemoryData(), playerMode: 'observer' };
        const item = await summarizeSingleTurn({ ...settings, stateUpdateMode }, memory, turn());
        assert.equal(memory.stateLedger.characters.青禾, undefined);
        assert.deepEqual(item.relationNotes.map(row => row.to), ['沈舟']);
        assert.equal(memory.stateLedger.characters.沈舟.variables.体力, 42);
    }
    assert.equal(messages.length, 3);
    for (const [system, user] of messages) {
        assert.match(system.content, /旁观小说/);
        assert.doesNotMatch(system.content, /默认角色 → 该轮玩家/);
        assert.doesNotMatch(user.content, /私密旧档/);
    }
});

test('历史扫描分轮识别化身，忽略当前新署名，快照、备份与回滚不串档', async t => {
    const memory = { ...createEmptyMemoryData(), playerMode: 'player' };
    const chat = ['林青禾', '陆离'].flatMap((name, index) => [{ is_user: true, name, mes: '我推开门。' },
        { is_user: false, name: '北港大世界', mes: '沈舟向来客招手。\n沈舟：好感度 ' + (index * 8) }]);
    t.mock.method(globalThis, 'fetch', async () => reply({ l0_summary: '沈舟迎客。', keywords: [], stateLedger: { characters: cast } }));
    const result = await backfillExistingChatHistory({ ...settings, l0RoundsPerSummary: 1 }, memory, chat, '后来人', '北港大世界');
    assert.equal(result.processedCount, 2);
    const restored = saved(memory);
    assert.equal(restored.playerMode, 'player');
    assert.equal(restored.stateLedger.characters.后来人, undefined);
    assert.equal(restored.stateLedger.characters.北港大世界, undefined);
    assert.deepEqual(relations(restored.stateLedger, '沈舟'), { 林青禾: { 好感度: 0 }, 陆离: { 好感度: 8 } });
    assert.equal(resolveStateLedgerAfterEntry(restored, restored.archivePool[0]).characters.陆离, undefined);
    rollbackMemoryFromMessageIndex(restored, 2);
    assert.equal(restored.playerMode, 'player');
    assert.deepEqual(relations(restored.stateLedger, '沈舟'), { 林青禾: { 好感度: 0 } });
});

test('自动旁观和指定旁观不改旧 User 占位档案，独立状态回放不凭空多出读者', () => {
    for (const [playerMode, name] of [['auto', '天道'], ['observer', '青禾']]) {
        const memory = { ...createEmptyMemoryData(), playerMode };
        memory.stateLedger.characters = { User: actor, ...cast };
        normalizeMemoryData(memory);
        assert.equal(cleanupPlaceholderCharacters(memory, name), false);
        for (let round = 1; round <= 2; round++) {
            const next = applyStateChanges(memory.stateLedger, payload({ [name]: actor }, round - 1), round, '', {
                playerMode, primaryName: name, statusText: bar + '\n沈舟→林岚：信任 ' + round });
            recordStateLedger(memory, { roundNumber: round, endMessageId: round * 2 - 1 }, next);
        }
        const restored = saved(memory);
        const first = getStateLedgerAtMessage(restored, 1).ledger;
        assert.equal(first.characters[name], undefined);
        assert.ok(first.characters.User);
        assert.deepEqual(relations(first, '沈舟'), { 林岚: { 信任: 1 } });
        assert.deepEqual(relations(restored.stateLedger, '沈舟'), { 林岚: { 信任: 2 } });
    }
});

test('正文协议和角色视角各自生效，旁观者没有私人视角，指定角色仍只读取自己的知情', () => {
    const memory = { ...createEmptyMemoryData(), playerMode: 'observer' };
    memory.stateLedger.characters = { 青禾: { ...actor, viewTarget: '读者私密', viewTargetVisible: true },
        沈舟: { ...actor, viewTarget: '沈舟私密', viewTargetVisible: true },
        林岚: { ...actor, viewTarget: '林岚私密', viewTargetVisible: true } };
    const chat = [{ is_user: true, name: '青禾', mes: '继续。' }];
    const build = (roleplayNames, generationType = 'normal') => buildChatHistoryReplacement(memory, chat, chat,
        { ...settings, stateUpdateMode: 'main_response' }, [], '青禾', { roleplayNames, generationType }).text;
    assert.match(build([]), /旁观小说/);
    assert.doesNotMatch(build([]), /读者私密|沈舟私密|林岚私密/);
    assert.match(build(['沈舟']), /沈舟私密/);
    assert.doesNotMatch(build(['沈舟']), /读者私密|林岚私密/);
    assert.doesNotMatch(build(['青禾'], 'impersonate'), /读者私密|沈舟私密|林岚私密/);
    assert.equal(memory.stateLedger.characters.青禾.viewTarget, '读者私密');
    memory.playerMode = 'player';
    assert.match(build([]), /玩家入局/);
    assert.deepEqual(readCharacterStatus(bar, ['沈舟', '林岚'], { avatar: '天道', playerMode: 'player' })
        .rows.filter(row => row.to).map(row => row.to), ['天道', '天道']);
});
