import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readCharacterStatus } from '../character-status.js';
import { applyStateChanges, mergeStateLedger, buildInjectedMemoryPrompt, extractStateChanges, summarizeSingleTurn,
    createEmptyMemoryData, DEFAULT_SETTINGS, recordStateLedger, getStateLedgerAtMessage, fillMissingPlayerScores } from '../memory-engine.js';
import { buildStateUpdateInstruction, readMainResponseState } from '../state-protocol.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const bar = '『司慕渊：❤️好感度 65｜💓心动值 0｜关系阶段：挚友』\n『周洛羽：❤️好感度 10｜💓心动值 0｜关系阶段：初识』';
const scores = {
    司慕渊: { 好感度: 65, 心动值: 0, 关系阶段: '挚友' },
    周洛羽: { 好感度: 10, 心动值: 0, 关系阶段: '初识' },
};
const initial = () => ({ characters: { 青禾: {}, 司慕渊: {}, 周洛羽: {} } });
const options = { primaryName: '青禾', relationshipMemory: true, statusText: bar };
const write = (old, characters = {}, opts = {}, round = 1, baseRound = 0) => applyStateChanges(old,
    { version: 1, baseRound, changes: { characters } }, round, undefined, { ...options, ...opts });
const relations = (ledger, name) => ledger.characters[name].variables?.relationships;

for (const full of [false, true]) test((full ? '完整整理' : '增量整理') + '多人卡逐人写入本人对本轮玩家的分值，拒绝模型抄反的同一组值', () => {
    const old = initial();
    const characters = { 青禾: { variables: { 体力: 15, relationships: scores } } };
    const before = structuredClone({ old, characters });
    const ledger = full ? mergeStateLedger(old, { characters }, 1, undefined, undefined, options) : write(old, characters);
    for (const [owner, cells] of Object.entries(scores)) {
        assert.deepEqual(relations(ledger, owner), { 青禾: cells });
        assert.deepEqual(ledger.characters[owner].statusVariablePaths,
            [['relationships', '青禾', '好感度'], ['relationships', '青禾', '心动值']]);
    }
    assert.deepEqual(ledger.characters.青禾.variables, { 体力: 15 });
    const view = name => buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '青禾',
        { roleplayNames: [name], relationshipMemory: true, ledgerOnly: true });
    assert.match(view('司慕渊'), /"青禾":\{"好感度":65,"心动值":0/);
    assert.match(view('司慕渊'), /本人 → 对象/);
    assert.doesNotMatch(view('司慕渊'), /初识/);
    assert.doesNotMatch(view('青禾'), /心动值|好感度|挚友|初识/);
    assert.deepEqual({ old, characters }, before);
});

test('回退本轮的反向抄写保留玩家旧值、来源、非同值和其他字段，兼容旧路径和别名', () => {
    const old = initial();
    old.characters.司慕渊.aliases = ['小渊'];
    old.characters.青禾 = {
        variables: { relationships: { 司慕渊: { 好感度: 20, 信任: 7, 关系阶段: '旧识' } } },
        statusVariablePaths: [['relationships', '司慕渊', '好感度']],
    };
    const ledger = write(old, { 青禾: { variables: {
        relationships: { 小渊: { 好感度: '65', 心动值: 4, 关系阶段: '挚友' } },
        relationship: { 周洛羽: { 心动值: 0, 好感度: 10, 警惕: 12 } },
    } } });
    assert.deepEqual(ledger.characters.青禾.variables, {
        relationships: { 司慕渊: { 好感度: 20, 信任: 7, 关系阶段: '旧识', 心动值: 4 } },
        relationship: { 周洛羽: { 警惕: 12 } },
    });
    assert.deepEqual(ledger.characters.青禾.statusVariablePaths, old.characters.青禾.statusVariablePaths);
    assert.deepEqual(relations(ledger, '司慕渊'), { 青禾: scores.司慕渊 });
});

test('旧对象只记录了别名时，归并姓名不会删除或覆盖原有反向值', () => {
    for (const value of [20, 65]) {
        const old = initial();
        old.characters.司慕渊.aliases = ['小渊'];
        old.characters.青禾 = { variables: { relationships: { 小渊: { 好感度: value } } },
            statusVariablePaths: [['relationships', '小渊', '好感度']] };
        const next = write(old, { 青禾: { variables: { relationships: { 司慕渊: { 好感度: 65 } } } } });
        assert.deepEqual(relations(next, '青禾'), { 司慕渊: { 好感度: value } });
        assert.deepEqual(next.characters.青禾.statusVariablePaths, [['relationships', '司慕渊', '好感度']]);
    }
});

test('正文单独明示反向同分时保留该分值，不从正文自行增加其他数值', () => {
    const source = '青禾对司慕渊的好感度是65，周洛羽对司慕渊的信任度是90。';
    const characters = { 青禾: { variables: { relationships: { 司慕渊: { 好感度: 65, 心动值: 0 } } } } };
    const ledger = applyStateChanges(initial(), { version: 1, baseRound: 0, changes: { characters } },
        1, [source], { ...options, statusText: '<content>' + source + '</content>' + bar });
    assert.deepEqual(relations(ledger, '青禾'), { 司慕渊: { 好感度: 65 } });
    assert.deepEqual(relations(ledger, '周洛羽'), { 青禾: scores.周洛羽 });
});

test('合并归档遇到早轮同值可确认来源，不回滚后轮对同一项的修改和移除', () => {
    const old = initial();
    old.characters.周洛羽.variables = { relationships: { 青禾: { 好感度: 9 } } };
    const next = write(old, {
        司慕渊: { variables: { relationships: { 青禾: { 好感度: 65, 心动值: 5 } } } },
        周洛羽: { variablesRemove: ['relationships.青禾.好感度'] },
        青禾: { variables: { relationships: { 司慕渊: { 好感度: 65 } } } },
    }, { statusRounds: [{ round: 1, statusText: bar }, { round: 2, statusText: '两人分别。' }] }, 2);
    assert.equal(relations(next, '青禾'), undefined);
    assert.deepEqual(relations(next, '司慕渊'), { 青禾: { ...scores.司慕渊, 心动值: 5 } });
    assert.deepEqual(relations(next, '周洛羽'), { 青禾: { 心动值: 0, 关系阶段: '初识' } });
    assert.deepEqual(next.characters.司慕渊.statusVariablePaths, [['relationships', '青禾', '好感度']]);
});

test('显式双方、同值双向和角色间的数值优先，不推断玩家参与', () => {
    const statusText = [
        '『司慕渊：心动值0』', '『{{user}} 对 司慕渊：心动值 0｜好感 23』',
        '周洛羽 → 司慕渊：信任度 17', '青禾 ← 周洛羽：警惕值 12', '玩家对周洛羽的好感度：9',
    ].join('\n');
    const ledger = write(initial(), { 青禾: { variables: { relationships: { 司慕渊: { 心动值: 0 } } } } }, { statusText });
    assert.deepEqual(relations(ledger, '青禾'), { 司慕渊: { 心动值: 0, 好感: 23 }, 周洛羽: { 好感度: 9 } });
    assert.deepEqual(relations(ledger, '司慕渊'), { 青禾: { 心动值: 0 } });
    assert.deepEqual(relations(ledger, '周洛羽'), { 司慕渊: { 信任度: 17 }, 青禾: { 警惕值: 12 } });
});

test('正文后的多语言状态栏保留原标签、分数和软换行，个人数值独立', () => {
    const statusText = '<content>众人道别。</content>『🍀司慕渊：Trust 0｜HP 7』\\\n『周洛羽：Affection 53/100』';
    const ledger = write(initial(), { 青禾: { variables: { relationships: {
        司慕渊: { trust: 0 }, 周洛羽: { affection: '53 / 100' },
    } } } }, { statusText });
    assert.deepEqual(ledger.characters.司慕渊.variables, { HP: 7, relationships: { 青禾: { Trust: 0 } } });
    assert.deepEqual(relations(ledger, '周洛羽'), { 青禾: { Affection: '53/100' } });
    assert.equal(relations(ledger, '青禾'), undefined);
});

test('普通行、分行小标题、HTML 和混合字段遵循相同方向，个人数值归本人', () => {
    for (const statusText of [
        '**司慕渊**：🛡️信任度 = 30%，体力 8；关系状态：同伴\n【周洛羽】依赖度 0 | 戒备值 -2',
        '<status>角色：司慕渊<br>信任度：30％｜体力 8｜关系状态：同伴<br>[周洛羽]<br>依赖度0、戒备值−2</status>',
        '<details><summary>人物状态栏</summary><div>司慕渊 | 心情：轻松 | 信任度 30% | 关系状态 同伴 | 体力:8</div><div>周洛羽：依赖度0｜戒备值-2</div></details>',
        '『司慕渊：信任度30%｜体力8｜关系状态同伴』 『周洛羽：依赖度0｜戒备值-2』',
    ]) {
        const ledger = write(initial(), {}, { statusText });
        assert.deepEqual(ledger.characters.司慕渊.variables, {
            体力: 8, relationships: { 青禾: { 信任度: '30%', 关系状态: '同伴' } },
        }, statusText);
        assert.deepEqual(relations(ledger, '周洛羽'), { 青禾: { 依赖度: 0, 戒备值: -2 } }, statusText);
        assert.equal(relations(ledger, '青禾'), undefined);
    }
});

test('按轮解析化身和唯一别名，已同步轮次与后来的姓名不影响前一轮', () => {
    const old = initial();
    old.characters.青禾.aliases = ['阿禾'];
    old.characters.陆离 = {};
    const ledger = write(old, {}, { primaryName: '陆离', statusRounds: [
        { round: 3, statusAvatar: '陆离', statusText: '司慕渊：好感度 8' },
        { round: 2, statusAvatar: '阿禾', statusText: '司慕渊：好感度 6' },
        { round: 1, statusAvatar: '陆离', statusText: '周洛羽：信任度 5' },
    ] }, 3, 1);
    assert.deepEqual(relations(ledger, '司慕渊'), { 青禾: { 好感度: 6 }, 陆离: { 好感度: 8 } });
    assert.equal(relations(ledger, '周洛羽'), undefined);
});

test('仅在有明确玩家身份时解析 user，关闭关系仍仅同步定向数字', () => {
    const old = initial();
    old.characters.User = {};
    const ledger = write(old, {}, { primaryName: 'User', relationshipMemory: false });
    assert.deepEqual(relations(ledger, '周洛羽'), { User: { 好感度: 10, 心动值: 0 } });
    assert.equal(relations(ledger, 'User'), undefined);
    const unknown = write(initial(), {}, { primaryName: 'User' });
    assert.equal(relations(unknown, '周洛羽'), undefined);
});

test('无当前玩家、旁观、身份歧义、自指、正文和冲突值都不触发反向清理', () => {
    const old = initial();
    old.characters.司慕渊.aliases = ['小司'];
    old.characters.周洛羽.aliases = ['小司'];
    const incoming = { 青禾: { variables: { relationships: { 司慕渊: { 好感度: 65 } } } } };
    for (const opts of [
        { statusAvatar: '小司' }, { primaryName: '' }, { statusText: '<offstage_director>' + bar + '</offstage_director>' },
        { statusText: '<thinking>' + bar + '</thinking><content>' + bar + '</content>' },
        { statusText: '序言\n司慕渊：好感度 65\n他说完就走。' },
        { statusText: '小司：好感度 65\n青禾：好感度 65\n司慕渊：好感度 65\n司慕渊：好感度 7' },
    ]) {
        const ledger = write(old, incoming, opts);
        assert.deepEqual(relations(ledger, '青禾'), incoming.青禾.variables.relationships);
        assert.equal(relations(ledger, '司慕渊'), undefined);
        assert.equal(relations(ledger, '周洛羽'), undefined);
    }
    const read = text => readCharacterStatus(text, Object.keys(old.characters), { avatar: '青禾' }).rows;
    assert.deepEqual(read('好感度 42\n心动值 0'), []);
    assert.deepEqual(read('<status>司慕渊<br>未知人：心动值 2<br>好感度 4</status>'), []);
});

test('标题指明玩家看各人时按标题，新的明确方向或区块不沿用旧标题', () => {
    const statusText = [
        '【玩家对各角色的好感度】', '- 司慕渊：好感度 8｜体力 26', '- 周洛羽：好感度 4',
        '司慕渊→周洛羽：戒备 7', '【各角色对玩家】', '司慕渊：好感度 18',
    ].join('\n');
    const ledger = write(initial(), {}, { statusText });
    assert.deepEqual(relations(ledger, '青禾'), { 司慕渊: { 好感度: 8 }, 周洛羽: { 好感度: 4 } });
    assert.deepEqual(relations(ledger, '司慕渊'), { 周洛羽: { 戒备: 7 }, 青禾: { 好感度: 18 } });
    assert.equal(ledger.characters.司慕渊.variables.体力, 26);
    assert.equal(relations(ledger, '周洛羽'), undefined);
});

test('表格按每行姓名和各列表头归属，保留零和个人状态，忽略其他列', () => {
    const table = [
        ['角色', '心情', '❤️好感度', '信任', '精力', '关系阶段'],
        ['司慕渊', '轻松', '65', '10/100', '76', '挚友'],
        ['周洛羽', '安静', '10', '0', '18', '初识'],
    ];
    const markdown = table.map(row => '| ' + row.join(' | ') + ' |');
    markdown.splice(1, 0, '|' + ' :--: |'.repeat(table[0].length));
    const html = '<table>' + table.map((row, i) => {
        const cell = i ? 'td' : 'th';
        return '<tr>' + row.map(text => '<' + cell + '>' + text + '</' + cell + '>').join('') + '</tr>';
    }).join('') + '</table>';
    for (const statusText of [markdown.join('\n'), html]) {
        const ledger = write(initial(), {}, { statusText: '众人道别。\n' + statusText });
        assert.deepEqual(ledger.characters.司慕渊.variables,
            { 精力: 76, relationships: { 青禾: { 好感度: 65, 信任: '10/100', 关系阶段: '挚友' } } });
        assert.deepEqual(ledger.characters.周洛羽.variables,
            { 精力: 18, relationships: { 青禾: { 好感度: 10, 信任: 0, 关系阶段: '初识' } } });
        assert.equal(relations(ledger, '青禾'), undefined);
    }
});

test('人名须完整匹配，未建档的同前缀人物、未知对象不借用在册人物的身份', () => {
    const statusText = [
        '『司慕渊的母亲：好感度 20｜信任度 16』', '周洛羽同学：心动值 20｜好感度 12',
        '『司慕渊对周洛羽的哥哥：好感度 7｜心动值 9』', '司慕渊：对陌生人好感度 16｜信任度 30',
    ].join('\n');
    const ledger = write(initial(), {}, { statusText });
    assert.deepEqual(Object.keys(ledger.characters).sort(), Object.keys(initial().characters).sort());
    for (const entry of Object.values(ledger.characters)) assert.equal(entry.variables, undefined);
});

test('按对象列、段内对象和列表小标题分别归属，不把未知对象指向玩家', () => {
    for (const statusText of [
        '| 角色 | 对象 | 好感度 | 信赖值 |\n| --- | --- | --- | --- |\n| 司慕渊 | 周洛羽 | 47 | 10 |\n| 周洛羽 | 青禾 | 8 | 0 |\n| 司慕渊 | 未知人物 | 25 | 6 |',
        '【司慕渊】\n心情：轻松\n对周洛羽：好感度 47 (+2) / 信赖值 10\n【周洛羽】\n好感度：8，心情：开朗，信赖值：0',
        '司慕渊：体力 56 | 对周洛羽好感度 47｜信赖值10\n周洛羽 ➡️ {{user}} | 好感度 8 | 信赖值0',
        '司慕渊对周洛羽：好感度47 | 信赖值10 | 周洛羽：好感度8 | 信赖值0',
    ]) {
        const next = write(initial(), {}, { statusText });
        assert.deepEqual(relations(next, '司慕渊'), { 周洛羽: { 好感度: 47, 信赖值: 10 } }, statusText);
        assert.deepEqual(relations(next, '周洛羽'), { 青禾: { 好感度: 8, 信赖值: 0 } }, statusText);
        assert.equal(relations(next, '青禾'), undefined);
    }
});

test('已有同分别名未参与本轮写入时原样保留，隐藏文本和占位说明不能决定方向', () => {
    const old = initial();
    old.characters.周洛羽.aliases = ['小羽'];
    old.characters.青禾.variables = { relationships: { 小羽: { 好感度: 10 } } };
    const ledger = write(old, {}, { statusText: '<private>『青禾对周洛羽：好感度 32』</private>' + bar });
    assert.deepEqual(relations(ledger, '青禾'), old.characters.青禾.variables.relationships);
    const names = Object.keys(old.characters);
    for (const text of ['<think>' + bar + '</think>', '<pre>' + bar + '</pre>', '<private>' + bar + '</private>',
        '<details data-suwei-state="1">' + bar + '</details>', '【单焦点互动格式】' + bar, 'x'.repeat(100_001) + bar]) {
        assert.deepEqual(readCharacterStatus(text, names, { avatar: '青禾' }).rows, []);
    }
});

test('有明确镜头标题时换方向，旁观只收录指明双方的分数，关系开关对新增指标生效', () => {
    const ledger = write(initial(), { 青禾: { variables: { 依赖度: 50, 体力: 13 } } }, { relationshipMemory: false, statusText:
        '<details><summary>状态栏 · 玩家对各角色的信任度</summary>司慕渊：信任度 21｜关系阶段：旧识</details>'
        + '<status>周洛羽：依赖度 0｜关系阶段：初识</status>' });
    assert.deepEqual(ledger.characters.青禾.variables, { 体力: 13, relationships: { 司慕渊: { 信任度: 21 } } });
    assert.deepEqual(relations(ledger, '周洛羽'), { 青禾: { 依赖度: 0 } });
    assert.equal(relations(ledger, '司慕渊'), undefined);
    const offstage = write(initial(), {}, { statusText: '<offstage_director>' + bar
        + '\n司慕渊→周洛羽：警惕度 1</offstage_director>' });
    assert.deepEqual(relations(offstage, '司慕渊'), { 周洛羽: { 警惕度: 1 } });
    assert.equal(relations(offstage, '周洛羽'), undefined);
});

test('天道或观测者旁观时不接收无对象的关系分，仍保留个人数值与剧中双方的关系', () => {
    for (const name of ['天道', '观测者', '旁观者', 'Observer', '青禾']) {
        const old = initial();
        old.characters[name] = {};
        const next = write(old, {}, { primaryName: name, offstage: name === '青禾',
            statusText: bar + '\n司慕渊：体力 42\n周洛羽对司慕渊：信任度 0｜关系阶段：旧识' });
        assert.deepEqual(next.characters.司慕渊.variables, { 体力: 42 });
        assert.deepEqual(relations(next, '周洛羽'), { 司慕渊: { 信任度: 0, 关系阶段: '旧识' } });
        assert.equal(next.characters[name].variables, undefined);
    }
});

test('三条状态写入路径使用同向规则，纠正模型反向数据后备份与增量回放仍按本人分开', async t => {
    const settings = { ...DEFAULT_SETTINGS, relationshipMemory: true, apiUrl: 'https://example.invalid/v1',
        apiKey: 'fixture', model: 'test', enableRetrieval: false, useEmbeddingApi: false, summaryRetryCount: 0 };
    const characters = { 青禾: { variables: { relationships: scores } } };
    const payload = { version: 1, baseRound: 0, changes: { characters }, archive: { relationNotes: [] } };
    const turn = { roundNumber: 1, startMessageId: 0, endMessageId: 1, userName: '青禾', shouldCommit: () => true,
        dialogueText: '众人道别。', archiveRounds: [{ round: 1, endMessageId: 1, statusAvatar: '青禾',
            sources: ['众人道别。'], statusText: '<content>众人道别。</content>' + bar }] };
    const systems = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        systems.push(JSON.parse(options.body).messages[0].content);
        const response = systems.length === 1 ? payload
            : { l0_summary: turn.dialogueText, keywords: [], stateLedger: { characters }, relationNotes: [] };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }));
    });
    const independent = await extractStateChanges(settings, initial(), turn, { baseRound: 0 });
    const memory = createEmptyMemoryData();
    memory.stateLedger = initial();
    await summarizeSingleTurn(settings, memory, turn);
    assert.equal(systems.length, 2);
    for (const system of [...systems, buildStateUpdateInstruction(0, true, settings)]) {
        assert.match(system, /角色 → 该轮玩家/);
        assert.match(system, /明确的箭头、对象或视角优先/);
        assert.match(system, /characters\[甲\]\.variables\.relationships\[乙\]/);
    }
    const text = bar + '<details data-suwei-state="1"><summary>溯微状态</summary><suwei_state>'
        + JSON.stringify(payload) + '</suwei_state></details>';
    const main = applyStateChanges(initial(), readMainResponseState(text), 1, undefined, { ...options, statusText: text });
    for (const ledger of [independent, memory.stateLedger, main]) {
        assert.deepEqual(relations(ledger, '司慕渊'), { 青禾: scores.司慕渊 });
        assert.deepEqual(relations(ledger, '周洛羽'), { 青禾: scores.周洛羽 });
        assert.equal(ledger.characters.青禾.variables, undefined);
    }
    const live = createEmptyMemoryData();
    live.stateLedger = initial();
    recordStateLedger(live, { endMessageId: 1, roundNumber: 1 }, main);
    const next = write(main, {}, { statusText: '玩家→周洛羽：好感度 3' }, 2, 1);
    recordStateLedger(live, { endMessageId: 3, roundNumber: 2 }, next);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(live, 'fixture')), 'fixture').memory;
    assert.equal(relations(getStateLedgerAtMessage(restored, 1).ledger, '青禾'), undefined);
    assert.deepEqual(relations(getStateLedgerAtMessage(restored, 3).ledger, '青禾'), { 周洛羽: { 好感度: 3 } });
    assert.deepEqual(relations(getStateLedgerAtMessage(restored, 3).ledger, '周洛羽'), { 青禾: scores.周洛羽 });
});

const multiRoster = ['青禾', '沈舟', '林岚', '陆离', '陈桥'];
const multiTop = "\\===SCENE_START===\\\n时间：9月5日 星期六 12:20\\\n地点：北港·渡口茶舍\\\n天气：晴，微风\\\n阶段：行程首日（准备出发）\\\n倒数：距渡轮启航还有1天\\\n人物：青禾、沈舟、林岚、陆离、陈桥\\\n\\===SCENE_END===\\\n\\\n\\<chapter>第02节 · 渡口\\</chapter>\\\n『2026年9月5日｜12:20｜北港·渡口茶舍｜晴，微风』\\\n『沈舟：❤️好感度 65｜💓心动值 0｜关系阶段：挚友』\\\n『林岚：❤️好感度 10｜💓心动值 0｜关系阶段：初识』\\\n『陆离：❤️好感度 10｜💓心动值 0｜关系阶段：初识』\\\n『陈桥：❤️好感度 0｜💓心动值 0｜关系阶段：初识』";
const multiLedger = () => ({ time: '未知时间', characters: Object.fromEntries(multiRoster.map(name => [name, {}])) });
const multiOptions = { statusAvatar: '青禾', primaryName: '后来人', playerMode: 'auto', relationshipMemory: true };

test('卡内场景、预设关系栏和独立底栏逐栏读取，时间有无年份均不挡住四位角色', () => {
    for (const top of [multiTop, multiTop.replaceAll('\\', ''), multiTop.replaceAll('\\\n', '\r\n')]) {
        for (const bottom of ['<status>陈桥：体力 0</status>', '陈桥：体力 0', '『陈桥：体力 0』']) {
            const statusText = top + '\n<content>众人在茶舍里落座。</content>\n' + bottom;
            const next = write(multiLedger(), {}, { ...multiOptions, statusText });
            assert.deepEqual(next.statusStory.scene, {
                date: '2026年9月5日', time: '12:20', place: '北港·渡口茶舍', sky: '晴，微风',
                stage: '行程首日（准备出发）', countdown: '距渡轮启航还有1天',
            });
            assert.equal(next.time, '2026年9月5日 12:20');
            assert.deepEqual(new Set(next.statusStory.names), new Set(multiRoster));
            assert.equal(next.statusStory.focused, false);
            assert.equal(next.statusStory.avatar, '青禾');
            for (const [i, name] of multiRoster.slice(1).entries()) {
                assert.deepEqual(relations(next, name), {
                    青禾: { 好感度: [65, 10, 10, 0][i], 心动值: 0, 关系阶段: i ? '初识' : '挚友' },
                });
            }
            assert.equal(next.characters.陈桥.variables.体力, 0);
            assert.equal(next.characters.青禾.variables, undefined);
            assert.equal(next.characters.后来人, undefined);
        }
    }
});

test('多栏夹着陌生字段、分隔线或其他场景时仍处理独立关系，冲突只限同一字段', () => {
    const other = '『2026年9月5日｜12:40｜校门口｜晴』';
    const extra = '【天气栏】\n自定义标题\n---\n' + multiTop + '\n正文第一句。\n林岚：信任度 98\n正文第二句。';
    const statusText = extra + '\n' + other + '\n『沈舟：好感度 67｜心动值 0』\n『陈桥→林岚：信任 9』';
    const next = write(multiLedger(), {}, { ...multiOptions, statusText });
    assert.equal(next.statusStory, undefined);
    assert.equal(next.time, '未知时间');
    assert.deepEqual(relations(next, '沈舟'), { 青禾: { 心动值: 0, 关系阶段: '挚友' } });
    assert.deepEqual(relations(next, '林岚'), { 青禾: { 好感度: 10, 心动值: 0, 关系阶段: '初识' } });
    assert.equal(relations(next, '陈桥').林岚.信任, 9);
    assert.equal(relations(next, '陈桥').青禾.好感度, 0);
    const disabled = write(multiLedger(), {}, { ...multiOptions, statusText: extra, relationshipMemory: false });
    assert.deepEqual(relations(disabled, '沈舟'), { 青禾: { 好感度: 65, 心动值: 0 } });
});

test('卡内单栏可保留局部日期和在册人物，不凭名单建档、授予视角或猜年份', () => {
    const statusText = multiTop.split('<chapter>')[0].replace('陈桥', '陈桥、其他人');
    const next = write(multiLedger(), {}, { ...multiOptions, statusText });
    assert.equal(next.time, '未知时间');
    assert.equal(next.statusStory.scene.date, '9月5日');
    assert.deepEqual(new Set(next.statusStory.names), new Set(multiRoster));
    assert.equal(next.characters.其他人, undefined);
    assert.equal(next.statusStory.focused, false);
    assert.equal(next.characters.沈舟.variables, undefined);
    for (const tag of ['think', 'private', 'script', 'content', 'pre', 'suwei_state', 'blockquote']) {
        const result = readCharacterStatus('<' + tag + '>' + multiTop + '</' + tag + '>', multiRoster, { avatar: '青禾' });
        assert.deepEqual(result.rows, []);
        assert.equal(result.story, null);
    }
    const observed = write(multiLedger(), {}, { ...multiOptions, statusText: multiTop, playerMode: 'observer' });
    assert.equal(observed.characters.沈舟.variables, undefined);
});

test('本地补录按当轮玩家填空，保留旧值、个人变量、反向关系、场景与时间，不向旁观者写入', () => {
    const ledger = multiLedger();
    ledger.characters.青禾.aliases = ['阿禾'];
    ledger.characters.青禾.variables = { relationships: { 沈舟: { 好感度: 65 } } };
    ledger.characters.沈舟.variables = { 体力: 88, relationship: { 阿禾: { 好感: 91 } } };
    ledger.characters.林岚.variables = { relationships: { 青禾: { 好感度: 0 } } };
    ledger.statusStory = { round: 1, scene: { time: '08:00' } };
    const before = structuredClone(ledger);
    const turn = { round: 1, statusAvatar: '阿禾', statusText: multiTop + '\n<status>沈舟：体力 4\n沈舟→陈桥：信任 2</status>' };
    const next = fillMissingPlayerScores(ledger, turn, multiOptions);
    assert.deepEqual(ledger, before);
    assert.deepEqual(next.statusStory, before.statusStory);
    assert.equal(next.time, '未知时间');
    assert.deepEqual(next.characters.青禾, before.characters.青禾);
    assert.deepEqual(next.characters.沈舟.variables, { 体力: 88, relationship: { 阿禾: { 好感: 91 } },
        relationships: { 青禾: { 心动值: 0, 关系阶段: '挚友' } } });
    assert.equal(relations(next, '林岚').青禾.好感度, 0);
    assert.equal(relations(next, '陈桥').青禾.好感度, 0);
    assert.equal(fillMissingPlayerScores(next, turn, multiOptions), null);
    assert.equal(fillMissingPlayerScores(ledger, turn, { ...multiOptions, playerMode: 'observer' }), null);
    assert.equal(fillMissingPlayerScores(ledger, { ...turn, statusAvatar: '其他人' }, multiOptions), null);
});
