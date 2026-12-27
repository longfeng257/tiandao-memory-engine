import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTER_EVENT_RULE, normalizeCharacterEvents } from '../character-events.js';

const event = {
    name: '齐遥', category: '成长', title: '独立领航', body: '齐遥接过舵轮', change: '第一次独自驶过暗礁',
    evidence: '齐遥接过舵轮，第一次独自驶过暗礁。',
};
const characters = { 船长: { canonicalName: '齐遥', aliases: ['小遥', '阿遥'] }, 黎秋: { aliases: ['阿遥'] } };
const fromStory = (items, sources = [event.evidence], extra = {}) => normalizeCharacterEvents(items, {
    fromModel: true, characters, rounds: [{ round: 7, sources }], ...extra,
});
const stored = { ...event, ownerEntityId: '船长', offset: 0 };

test('人物经历要求在同一根对象按实际后果取舍，无记录可返回空数组', () => {
    for (const term of ['根 JSON', 'characterEvents', '[]', '寒暄', '称呼', '行踪', '旁观', '数值', '实际变化', '知情', '私密', '轮号', '章名']) {
        assert.ok(CHARACTER_EVENT_RULE.includes(term), term);
    }
    assert.deepEqual(normalizeCharacterEvents([], { strict: true }), []);
    assert.deepEqual(normalizeCharacterEvents(undefined), []);
});

test('主人和偏移由账本与原文决定，不采纳模型提供的身份和轮次，也不改写输入', () => {
    const items = [{ ...event, ownerEntityId: '黎秋', offset: 75, time: '第3天', place: '西湾' }];
    const rounds = [{ round: 7, sources: ['黎秋在城中。'] }, { round: 10, sources: ['第3天，在西湾，' + event.evidence] }];
    const before = structuredClone({ items, rounds, characters });
    assert.deepEqual(fromStory(items, [], { rounds }), [{ ...stored, offset: 3, time: '第3天', place: '西湾' }]);
    assert.deepEqual({ items, rounds, characters }, before);
    assert.deepEqual(fromStory([event]), [stored]);
});

test('主人可为唯一别名，重名、错人、缺主人或缺角色表都不猜', () => {
    const withName = name => ({ ...event, name, body: event.body.replace('齐遥', name), evidence: event.evidence.replace('齐遥', name) });
    const alias = withName('小遥');
    assert.deepEqual(fromStory([alias], [alias.evidence]), [{ ...alias, ownerEntityId: '船长', offset: 0 }]);
    for (const name of ['阿遥', '陆远']) {
        const note = withName(name);
        assert.deepEqual(fromStory([note], [note.evidence]), []);
    }
    assert.deepEqual(fromStory([{ ...event, name: '黎秋' }]), []);
    assert.deepEqual(fromStory([event], [event.evidence], { characters: undefined }), []);
});

test('引文不能横跨消息或从上文拼接，来源轮不唯一时仅省略偏移', () => {
    const { evidence } = event;
    const sources = [evidence.slice(0, 5), evidence.slice(5)];
    assert.deepEqual(fromStory([event], sources), []);
    assert.deepEqual(fromStory([event], []), []);
    assert.deepEqual(fromStory([event], [evidence, evidence]), [stored]);
    const rounds = [{ round: 8, sources: [evidence] }, { round: 9, sources: [evidence] }];
    assert.deepEqual(fromStory([event], [], { rounds }), [{ ...event, ownerEntityId: '船长' }]);
    assert.deepEqual(fromStory([event], [], { rounds: [{ sources: [evidence] }] }), [{ ...event, ownerEntityId: '船长' }]);
});

test('正文选择先排除思考、章名、状态数据和标记中的伪造证据，保留正常正文', () => {
    const settings = { targetContentTags: 'story', customStripTags: 'draft' };
    const quote = '<story>' + event.evidence + '</story>';
    for (const tag of ['think', 'thinking', 'reasoning', 'chapter', 'suwei_state', 'status', 'statusbar', 'script']) {
        assert.deepEqual(fromStory([event], ['<' + tag + '>' + quote + '</' + tag + '>'], { settings }), [], tag);
        assert.deepEqual(fromStory([event], ['<' + tag + '>' + quote], { settings }), [], tag);
    }
    for (const source of [
        '<think><think>推理</think>' + quote + '</think>', quote + '</reasoning>正文',
        '<details data-suwei-state="1">' + quote + '</details>', '<details><summary>人物状态</summary>' + quote + '</details>',
        '【状态栏】' + quote + '【/状态栏】', '<!--' + quote + '-->', '<draft>' + event.evidence + '</draft>',
        event.evidence.replace('接过', '接<chapter>标题</chapter>过'), event.evidence + '<story>只保留这段正文</story>',
        event.evidence.replace('接过', '接<draft>草稿</draft>过'), '<span title="' + event.evidence + '">正文</span>',
    ]) assert.deepEqual(fromStory([event], [source], { settings }), [], source);
    assert.deepEqual(fromStory([event], ['<chapter>标题</chapter>' + quote + '<suwei_state>状态</suwei_state>'], { settings }), [stored]);
});

test('正文、改变和知情范围须有引文依据，不能把动作重复一次当成后果', () => {
    const bad = [
        { ...event, change: '' }, { ...event, change: '掌管了整个船队' }, { ...event, body: '齐遥买下庄园' },
        { ...event, body: event.change + '。' }, { ...event, scope: '所有人都知道' }, { ...event, name: '齐遥', change: '齐遥' },
    ];
    for (const item of bad) assert.deepEqual(fromStory([item]), [], JSON.stringify(item));
    const contrary = { ...event, change: '完成任务', evidence: '齐遥接过舵轮，却未完成任务。' };
    assert.deepEqual(fromStory([contrary], [contrary.evidence]), []);
    assert.deepEqual(fromStory([{ ...event, time: '初二', place: '城内' }], ['初二在城内。', event.evidence]), [stored]);
});

test('只取本人有依据的范围，私人经历不会自动转成公开消息', () => {
    const note = { ...event, scope: '仅齐遥知晓', evidence: event.evidence + '仅齐遥知晓。' };
    const secret = text => '<private>' + text + '</private>';
    assert.deepEqual(fromStory([note], [secret(note.evidence)]), [{ ...note, ownerEntityId: '船长', offset: 0 }]);
    const restricted = { ...event, evidence: event.evidence + '这件事尚未公开。', scope: '公开' };
    const [item] = fromStory([restricted], [secret(restricted.evidence)]);
    assert.equal(item?.scope, undefined);
    assert.deepEqual(fromStory([event], [secret(event.evidence)]), [stored]);
});

test('相同事件多次返回只记一次，同一引文中独立成立的另一个结果仍保留', () => {
    const evidence = event.evidence + '黎秋从此把船队交给齐遥。';
    const first = { ...event, evidence };
    const other = { ...first, category: '往来', title: '受托领队', body: '齐遥接过舵轮', change: '黎秋从此把船队交给齐遥' };
    const result = fromStory([first, { ...first, title: '领航', category: '经历' }, other], [evidence]);
    assert.deepEqual(result.map(item => item.change), [event.change, other.change]);
});

test('人物经历备份校验不需要角色表，宽松读取逐项跳过，严格导入报告不合规字段', () => {
    const strict = { strict: true };
    assert.deepEqual(normalizeCharacterEvents([stored], strict), [stored]);
    assert.deepEqual(normalizeCharacterEvents([event], strict), [event]);
    const malformed = [null, [], {}, { ...stored, offset: -1 }, { ...stored, offset: 0.1 }, { ...stored, ownerEntityId: '__proto__' },
        { ...stored, body: 3 }, { ...stored, category: '日常' }, { ...stored, evidence: '<chapter>第三章</chapter>' },
        { ...stored, title: '第七回 旧事' }, { ...stored, title: '第 23 轮' }, { ...stored, place: 'R17' },
        { ...stored, title: '字'.repeat(61) }, { ...stored, injected: '不要保留' }];
    for (const bad of malformed) {
        assert.throws(() => normalizeCharacterEvents([bad], strict), /characterEvents/);
        assert.deepEqual(normalizeCharacterEvents([bad, stored]), [stored]);
    }
    for (const value of [null, {}, Array(13).fill(stored)]) assert.throws(() => normalizeCharacterEvents(value, strict), /characterEvents/);
});
