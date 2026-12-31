import test from 'node:test';
import assert from 'node:assert/strict';
import { renderNarrativeView } from '../narrative-view.js';
import { narrativeHints } from '../narrative-memory.js';
import { recordStateLedger } from '../memory-engine.js';

const note = extra => ({ kind: 'clue', name: '铜印', topic: '真伪', state: '来历不明', status: 'active',
    people: ['沈云'], places: ['东市'], tags: ['篆字'], evidence: '沈云拾起铜印。', visibility: 'public', ...extra });
const entry = (n, extra) => ({ level: 0, startMessageId: 2 * n - 2, endMessageId: 2 * n - 1, roundRange: String(n), ...extra });
const source = (n, ...notes) => entry(n, { narrativeNotes: notes });
const view = (archivePool, category = 'clue', query = '') => renderNarrativeView({ archivePool }, { category, query });
const compare = (memory, query = '') => renderNarrativeView(memory, { category: 'compare', query });
const ledger = (location, fields) => ({ characters: { 阿青: { location, ...fields } } });

test('独立分区按各自的 ID 翻页，单页不重复显示分类，世界脉络合并篇章与重大事件', () => {
    const archivePool = Array.from({ length: 12 }, (_, i) => source(i + 1, note({ kind: 'faction', name: '分舵' + (i + 1), topic: '驻地' })));
    archivePool.push(source(13, note({ kind: 'chapter', name: '渡口封锁', topic: '寻找出路' })), entry(14, {
        placeNotes: [{ name: '东渡口', region: '', aliases: [], kind: 'event', people: [], visibility: 'public', thread: '', event: '码头发生火灾', evidence: '码头发生火灾。' }],
    }));
    const factions = { allowedCategories: ['faction'], idPrefix: 'td-factions', category: 'faction:2' };
    const second = renderNarrativeView({ archivePool }, factions);
    assert.match(second, /id="td-factions-category"/);
    assert.match(second, /第 2\/2 页[\s\S]*分舵1 · 驻地/);
    assert.doesNotMatch(second, /分舵12|td-narrative-|自然篇章|渡口封锁/);
    const one = renderNarrativeView({ archivePool }, { ...factions, query: '分舵11' });
    assert.match(one, /1 项 · 第 1\/1 页/);
    assert.doesNotMatch(one, /<select/);
    const story = renderNarrativeView({ archivePool }, { category: 'chronicle', allowedCategories: ['focus', 'clue', 'chronicle'] });
    assert.match(story, /世界脉络[\s\S]*渡口封锁[\s\S]*码头发生火灾/);
    assert.doesNotMatch(story, /分舵|自然篇章|个人时间线|关系图/);
});

test('独立势力空页切换八套主题，图案自包含，收录说明跟随脉络开关', () => {
    const options = { category: 'faction', allowedCategories: ['faction'], idPrefix: 'td-factions', enabled: true };
    const render = theme => renderNarrativeView({}, { ...options, theme });
    const themes = ['rose', 'moonveil', 'emerald', 'threadbook', 'starglass', 'washipaper', 'pudding', 'grimoire'];
    const pages = themes.map(render);
    assert.equal(new Set(pages).size, themes.length);
    assert.equal(render('__proto__'), pages[0]);
    for (const html of pages) {
        assert.match(html, /尚未收录势力[\s\S]*随着剧情推进，这里会记录[\s\S]*势力的成员、驻地与关系变化。/);
        assert.match(html, /aria-controls="sw-flag-guide"[\s\S]*势力如何收录[\s\S]*<dialog id="sw-flag-guide"[\s\S]*只提到了势力的名字/);
        assert.doesNotMatch(html, /sw-narrative-tools|0 项|已关闭|<select/);
        const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
        assert.equal(new Set(ids).size, ids.length);
        for (const [, ref] of html.matchAll(/(?:href="|url\()#([\w-]+)/g)) assert.ok(ids.includes(ref), ref);
    }
    const off = renderNarrativeView({}, { ...options, theme: 'rose', enabled: false });
    assert.match(off, /在「设置 → 运行」中开启剧情脉络后，[\s\S]*「剧情脉络」已关闭。/);
    assert.doesNotMatch(off, /随着剧情推进/);
});

test('势力空页不替换分类视图、搜索结果或已有记录，旧版留存不计入当前记录', () => {
    const record = source(1, note({ kind: 'faction', name: '青衣社', topic: '驻地' }));
    const render = (archivePool, query = '', enabled = true) =>
        renderNarrativeView({ archivePool }, { category: 'faction', allowedCategories: ['faction'], query, enabled });
    assert.match(render([{ ...record, legacyNarrative: true }]), /sw-flag-empty/);
    assert.doesNotMatch(view([], 'faction'), /sw-flag-empty/);
    for (const pool of [[], [record]]) {
        const search = render(pool, '北盟');
        assert.match(search, /sw-narrative-tools[\s\S]*没有匹配的记录/);
        assert.doesNotMatch(search, /sw-flag-empty/);
    }
    for (const enabled of [true, false]) {
        const populated = render([record], '', enabled);
        assert.match(populated, /1 项[\s\S]*青衣社 · 驻地/);
        assert.doesNotMatch(populated, /sw-flag-empty|sw-flag-guide/);
    }
});

test('个人经历按主人唯一别名筛选，旁观者与同场者不继承他人认知', () => {
    const personal = (name, state) => note({ kind: 'experience', name, state, evidence: name + state, people: ['小青', '阮红'], visibility: 'private' });
    const memory = { stateLedger: ledger('东市', { aliases: ['小青'] }),
        archivePool: [source(1, personal('小青', '只见封皮')), source(2, personal('阮红', '见过正文'))] };
    const options = { category: 'experience', allowedCategories: ['experience'], idPrefix: 'td-character-narrative', person: '阿青' };
    const html = renderNarrativeView(memory, options);
    assert.match(html, /id="td-character-narrative-person"[\s\S]*value="阿青" selected/);
    assert.match(html, /只见封皮/);
    assert.doesNotMatch(html, /见过正文|td-narrative-category/);
    assert.match(renderNarrativeView(memory, { ...options, person: '' }), /2 项/);
});

test('native category selector, accessible counts and distinct empty states', () => {
    const html = renderNarrativeView(null);
    assert.match(html, /<label for="td-narrative-category">/);
    assert.match(html, /<select [^>]*id="td-narrative-category"/);
    assert.match(html, /role="status">0 项/);
    for (const key of ['clue', 'chapter', 'faction', 'experience', 'compare']) {
        assert.ok(view([], key).includes(`value="${key}" selected`));
    }
    assert.match(html, /开启脉络/);
    assert.doesNotMatch(renderNarrativeView({}, { enabled: true }), /开启脉络/);
    assert.match(view([], 'clue', '甲'), /没有匹配/);
    assert.equal(view([], '__proto__'), html);
});

test('clue status follows the last source, while earlier tags, people and locations stay searchable without quotes', () => {
    const archive = [source(5, note({ status: 'resolved', state: '确认为真品' })),
        source(1, note({ tags: ['ABC'], places: ['西湖'], people: ['阮红'], evidence: '早年的纸条' })),
        source(3, note({ name: '封条', evidence: '封条仍在。' })), { ...source(6, note({ state: '越级数据' })), level: 1 }];
    const before = structuredClone(archive);
    assert.doesNotMatch(view(archive, 'clue', '未解'), /铜印|确认为真品/);
    assert.doesNotMatch(view(archive, 'clue', '已解'), /封条/);
    for (const query of ['  ａｂｃ ', '阮红', '西湖']) {
        const html = view(archive, 'clue', query);
        assert.match(html, /已解[\s\S]*确认为真品[\s\S]*<details open>[\s\S]*西湖/);
        assert.doesNotMatch(html, /早年的纸条|第 1 轮/);
        assert.doesNotMatch(html, /越级数据|封条/);
    }
    assert.deepEqual(archive, before);
});

test('chapter impacts, chronological order and separate faction topics survive grouping', () => {
    const archive = [source(9, note({ kind: 'chapter', name: '返乡' })),
        source(2, note({ kind: 'chapter', name: '远行', impact: '渡口封锁', status: 'resolved' })),
        source(3, ...['成员沈云', '驻地东市', '关系北盟'].map(topic => note({ kind: 'faction', name: '青衣社', topic })))];
    assert.match(view(archive, 'chapter'), /远行[\s\S]*遗留影响：渡口封锁[\s\S]*返乡/);
    assert.doesNotMatch(view(archive, 'chapter', '封锁'), /返乡|青衣社/);
    assert.match(view(archive, 'faction'), /3 项/);
    assert.doesNotMatch(view(archive, 'faction', '北盟'), /成员沈云|驻地东市/);
});

test('private perspectives remain player-readable without converting participants to witnesses or changing hints', () => {
    for (const [perspective, label] of Object.entries({ experienced: '亲历', belief: '看法', misunderstanding: '误解', hearsay: '听闻', known: '知情' })) {
        const archive = [source(1, note({ kind: 'experience', name: '沈云', topic: '密函', evidence: '沈云只见封皮。',
            people: ['阮红'], visibility: 'private', perspective, scope: '只见封皮' }))];
        const html = view(archive, 'experience', label);
        assert.match(html, /私密[\s\S]*涉及人物：阮红[\s\S]*知情范围：只见封皮/);
        assert.doesNotMatch(html, /知情人：阮红/);
        assert.equal(narrativeHints(archive, '沈云密函', 4), '');
    }
});

test('escapes source text and metadata and never interpolates arbitrary search or category input', () => {
    const archive = [{ ...source(1, note({ name: 'A & B', evidence: `"甲"和'乙'` })), roundRange: '<svg onload=alert()>' }];
    const html = view(archive, '"><script>');
    assert.match(html, /A &amp; B/);
    assert.doesNotMatch(html, /&quot;甲|乙|&lt;svg|原文依据/);
    assert.doesNotMatch(html + view(archive, 'clue', '<script>'), /<svg|<script>/);
    assert.match(compare({ stateLedger: ledger('</div><img src=x>') }), /&lt;\/div&gt;&lt;img src=x&gt;/);
});

test('uses the preceding live snapshot and separates growth history, without redisplaying old evidence', () => {
    const memory = { stateLedger: ledger('初始'), lastProcessedRound: 1, lastProcessedMessageId: 1, archivePool: [] };
    recordStateLedger(memory, { roundNumber: 2, endMessageId: 3 }, ledger('北城'));
    recordStateLedger(memory, { roundNumber: 3, endMessageId: 5 }, ledger('南城', { canonicalName: '顾青', growth: [
        { dimension: 'cognition', key: '行路', state: '敢走夜路', sourceRound: 3, trigger: '得了灯笼', evidence: '她夜行十里',
            history: [{ state: '畏黑', sourceRound: 1, evidence: '日落便停' }] },
    ] }));
    const before = structuredClone(memory);
    const html = compare(memory);
    assert.match(html, /顾青[\s\S]*账本旧快照[\s\S]*北城[\s\S]*当前账本[\s\S]*南城/);
    assert.match(html, /最早留存[\s\S]*初始/);
    assert.match(html, /畏黑 → 敢走夜路[\s\S]*契机：得了灯笼/);
    assert.doesNotMatch(html, /日落便停|第 \d+ 轮/);
    assert.match(compare(memory, '畏黑'), /<details open>[\s\S]*畏黑/);
    assert.deepEqual(memory, before);
});

test('replays archived deltas at the actual ledger round, ignores future snapshots and handles missing history', () => {
    const memory = { lastProcessedRound: 5, lastProcessedMessageId: 9, stateLedger: ledger('今址'), archivePool: [
        entry(2, { postStateSnapshot: ledger('老城') }), entry(4, { stateRound: 3, stateMessageId: 5,
            postStateDelta: { t: 'o', v: { characters: { t: 'v', v: ledger('旧址').characters } } } }),
        entry(6, { postStateSnapshot: ledger('未来地点') }),
    ] };
    const html = compare(memory, '旧址');
    assert.match(html, /账本旧快照[\s\S]*旧址[\s\S]*今址/);
    assert.match(html, /最早留存[\s\S]*老城/);
    assert.doesNotMatch(html, /未来地点/);
    assert.match(compare({ ...memory, archivePool: [] }), /无可用旧快照/);
});

test('place comparison keeps aliases, regions, plans and intervening evidence separate', () => {
    const place = (evidence, extra) => ({ name: '渡口', aliases: ['老渡'], region: '北城', people: ['沈云'],
        kind: 'event', evidence, thread: '', visibility: 'public', ...extra });
    const archive = [entry(1, { placeNotes: [place('刚通航')] }), entry(2, { placeNotes: [place('栈桥修缮')] }),
        entry(3, { placeNotes: [place('约好明天再去', { kind: 'destination' }), place('南岸旧事', { region: '南城' })] })];
    const html = view(archive, 'compare', '北城');
    assert.match(html, /老渡[\s\S]*最早记录[\s\S]*刚通航[\s\S]*最近记录[\s\S]*行程计划[\s\S]*约好明天再去/);
    assert.doesNotMatch(html, /南岸旧事/);
    assert.match(view(archive, 'compare', '栈桥'), /<details open>[\s\S]*栈桥修缮/);
});

test('honors branch decisions, labels adopted proposals and never mixes them into observed evidence', () => {
    const world = (id, decision, kind = 'proposed') => ({ id, actor: '沈云', thread: '找船', activity: id, location: '江滩',
        visibility: 'hidden', stage: 'active', evidence: '雨停了', kind, decision });
    const archive = [entry(1, { worldNotes: [world('待审项', 'pending'), world('否决项', 'accepted'),
        world('借小船', 'pending'), world('归还船只', 'accepted', 'observed')] }), entry(2, { worldDecisions: [
        { id: '借小船', decision: 'accepted', atMessageId: 3 }, { id: '否决项', decision: 'rejected', atMessageId: 3 },
    ] })];
    const html = view(archive, 'compare');
    assert.match(html, /已采纳推演[\s\S]*幕后[\s\S]*借小船/);
    assert.doesNotMatch(html, /雨停了|触发依据/);
    assert.match(html, /正文支线[\s\S]*归还船只/);
    assert.doesNotMatch(html, /待审项|否决项/);
    assert.doesNotMatch(view(archive.slice(0, 1), 'compare'), /借小船/);
});

test('large archives paginate without hiding older matches, even within a single thread', () => {
    const many = Array.from({ length: 201 }, (_, i) => source(i + 1, note({ name: `物证【${i}】` })));
    assert.equal(view(many).match(/<article/g).length, 8);
    assert.match(view(many, 'clue:2'), /value="clue:2" selected/);
    assert.match(view(many, 'clue:9999'), /物证【0】/);
    assert.match(view(many, 'clue', '物证【0】'), /1 项 · 第 1\/1 页/);
    const history = many.map((_, i) => source(i + 1, note({ state: `线索【${i}】` })));
    assert.doesNotMatch(view(history), /线索【0】/);
    assert.match(view(history, 'clue:3'), /线索【0】/);
    assert.match(view(history, 'clue', '线索【0】'), /<details open>[\s\S]*线索【0】/);
});
