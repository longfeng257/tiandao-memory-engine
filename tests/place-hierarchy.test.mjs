import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlaceAtlas, formatPlaceHit, matchScenePlace, normalizePlaceNotes, PLACE_EXTRACTION_RULE, placeArchiveHints,
    placeHistory, recallPlaces } from '../place-memory.js';
import { buildSceneContext } from '../scene-memory.js';

const note = (name, region, extra = {}) => ({ name, region, kind: 'event', aliases: [], people: [], thread: '',
    evidence: `${region}${name}举办过灯会。`, visibility: 'public', ...extra });
const entry = (round, ...placeNotes) => ({ level: 0, startMessageId: round * 2 - 2, endMessageId: round * 2 - 1,
    roundRange: String(round), placeNotes });
const west = note('西厢', '南城', { parent: '春风客栈', aliases: ['老屋', '听雨轩'], kind: 'state', stateKey: '房门',
    state: '封闭', evidence: '南城春风客栈西厢又名老屋、听雨轩，房门封闭。' });
const east = note('东厢', '南城', { parent: '春风客栈' });
const north = note('西厢', '北城', { parent: '春风客栈', aliases: ['老屋'] });
const inn = note('春风客栈', '南城', { aliases: ['南客店'], kind: 'state', stateKey: '营业', state: '歇业', evidence: '南城春风客栈歇业。' });
const open = note('听雨轩', '南城', { kind: 'change', stateKey: '房门', state: '重新开放', evidence: '南城听雨轩已重新开放。' });
const archive = [entry(1, west, east, inn), entry(2, north), entry(3, open)];
const scene = (query, location = '', archivePool = archive, extra = {}) => buildSceneContext({ query, settings: { placeMemory: true },
    ledger: { characters: { 甲: { present: true, location }, 乙: { present: false, location: '北城' } } },
    generationEnd: 50, memory: { archivePool }, ...extra });

test('新字段按逐字证据校验，旧档原样往返，提示仅含既有身份与事项名', () => {
    const legacy = note('南城', '');
    assert.deepEqual(normalizePlaceNotes([legacy, west], { strict: true }), [legacy, west]);
    assert.deepEqual(normalizePlaceNotes([west, west], { sourceText: west.evidence }), [west]);
    for (const extra of [{ state: '开门' }, { stateKey: '' }, { parent: '西厢' }, { parent: '臆造地点' },
        { parent: 3 }, { state: {} }, { visibility: 'private' }]) {
        const bad = [{ ...west, ...extra }];
        assert.deepEqual(normalizePlaceNotes(bad, { sourceText: west.evidence }), []);
        assert.throws(() => normalizePlaceNotes(bad, { strict: true, sourceText: west.evidence }), /地点档案/);
    }
    const hints = placeArchiveHints([...archive, entry(1, { ...west, visibility: 'private', stateKey: '秘密' })], '西厢', 2);
    assert.match(hints, /春风客栈.*房门/);
    assert.doesNotMatch(hints, /北城|重新开放|封闭|秘密/);
});

test('同名房间、同名上级、同名别称按路径消歧，状态沿唯一别名延续', () => {
    const atlas = buildPlaceAtlas(archive);
    const room = atlas.places.find(place => place.name === '西厢' && place.region === '南城');
    assert.deepEqual(room.path, ['南城', '春风客栈', '西厢']);
    assert.equal(room.states.get('房门').note, open);
    assert.deepEqual(placeHistory(atlas, room).map(hit => [hit.note, hit.isCurrent]), [[open, true], [west, false]]);
    for (const q of ['回西厢', '回老屋', '重返春风客栈的西厢']) assert.deepEqual(recallPlaces(atlas, q), [], q);
    for (const q of ['回南城的老屋', '回南城 / 春风客栈 / 西厢', '回听雨轩', '回南客店的西厢']) {
        assert.deepEqual(recallPlaces(atlas, q).map(hit => hit.note), [west, inn, open], q);
    }
    assert.deepEqual(recallPlaces(atlas, '回北城西厢').map(hit => hit.note), [north]);
    const [old, , latest] = recallPlaces(atlas, '回听雨轩');
    assert.match(formatPlaceHit(old), /历史状态.*封闭.*房门封闭。/);
    const line = formatPlaceHit(latest, { omitEvidence: true });
    assert.match(line, /南城 \/ 春风客栈 \/ 西厢.*地点变迁.*最新记录.*房门：重新开放/);
    assert.ok(!line.includes(open.evidence));
});

test('上级区域可送达，未指定区域的同名地点和同级房间不可送达，无档案时回退', () => {
    const current = scene('我走进南城春风客栈的西厢。', '北城');
    const ctx = current.placeContext;
    assert.deepEqual(current.places, ['西厢']);
    assert.ok(current.currentPlaces.includes('南城') && current.currentPlaces.includes('听雨轩'));
    for (const word of ['西厢', '春风客栈', '老屋']) {
        assert.ok(current.ambiguousPlaces.includes(word));
        assert.ok(!current.currentPlaces.includes(word));
        assert.equal(matchScenePlace(ctx, word), false);
        assert.equal(matchScenePlace(ctx, word, '南城'), true);
        assert.equal(matchScenePlace(ctx, word, '北城'), false);
    }
    for (const name of ['南城', '听雨轩', '南客店', '南城/老屋']) assert.equal(matchScenePlace(ctx, name), true, name);
    for (const name of ['东厢', '北城', '北城西厢']) assert.equal(matchScenePlace(ctx, name), false, name);
    assert.equal(matchScenePlace(ctx, '新城'), null);
    assert.equal(matchScenePlace(null, '西厢'), null);
    assert.doesNotThrow(() => JSON.stringify(current));
    assert.deepEqual(recallPlaces(ctx.atlas, '老屋', ctx).map(hit => hit.note), [west, inn, open]);
    assert.equal(matchScenePlace(scene('继续', '南城').placeContext, '西厢', '南城'), false);
    assert.equal(matchScenePlace(scene('继续', '西厢').placeContext, '南城'), false);
});

test('提及、假设、否定、计划、回忆、泛称重访只供检索，不能扩大送达范围', () => {
    for (const q of ['想起听雨轩。', '如果回到听雨轩。', '听说他回到听雨轩。', '我打算明天走进听雨轩。',
        '听雨轩的消息呢？', '我没回到听雨轩。', '我还没抵达听雨轩。', '回到听雨轩了吗？', '回客栈看看', '准备前往听雨轩。']) {
        const current = scene(q, '北城');
        assert.equal(matchScenePlace(current.placeContext, '南城'), false, q);
        assert.equal(matchScenePlace(current.placeContext, '北城'), true, q);
    }
    assert.equal(matchScenePlace(scene('我离开听雨轩。', '听雨轩').placeContext, '南城'), false);
    assert.equal(matchScenePlace(scene('回听雨轩。', '', archive, { settings: { placeMemory: false } }).placeContext, '南城'), null);
});

test('逐事项保留，回滚受来源截止点约束，普通事件不能挤走最新状态', () => {
    const owner = { ...west, stateKey: '归属', state: '官府', evidence: '听雨轩归官府。' };
    const many = [...archive, entry(4, owner), ...Array.from({ length: 12 }, (_, i) => entry(i + 5, note('听雨轩', '南城')))];
    const snapshot = structuredClone(many);
    const hits = recallPlaces(buildPlaceAtlas(many), '回听雨轩');
    assert.ok(hits.length <= 8);
    assert.deepEqual(hits.filter(hit => hit.isCurrent).map(hit => hit.note), [inn, open, owner]);
    const past = buildPlaceAtlas([...many, { ...entry(1, open), stateMessageId: 7 }, { ...entry(1, open), visibility: 'private' },
        { ...entry(1, open), level: 1 }], 1);
    assert.deepEqual(recallPlaces(past, '回西厢').filter(hit => hit.isCurrent).map(hit => hit.note), [west, inn]);
    assert.deepEqual(many, snapshot);
});

test('无独立档案的多级上级和同城不同父级也能消歧，歧义旧记录不归给任一方', () => {
    const other = note('西厢', '南城', { parent: '李府' });
    const data = [entry(1, west, other, note('西厢', '南城'), note('南城', '江州'))];
    const atlas = buildPlaceAtlas(data);
    assert.deepEqual(recallPlaces(atlas, '南城西厢'), []);
    assert.deepEqual(recallPlaces(atlas, '李府西厢').map(hit => hit.note), [other]);
    const ctx = scene('继续', '李府 / 西厢', data).placeContext;
    for (const term of ['李府', '南城', '江州']) assert.equal(matchScenePlace(ctx, term), true, term);
    assert.equal(matchScenePlace(ctx, '西厢', '南城'), false);
    assert.equal(matchScenePlace(ctx, '西厢', '李府'), true);
    assert.equal(matchScenePlace(ctx, '春风客栈'), false);
});

test('独有别名的无区域记录仍归原主，冲突的循环上级不扩散消息', () => {
    const update = { ...open, region: '' };
    const atlas = buildPlaceAtlas([entry(1, west, north), entry(2, update)]);
    assert.deepEqual(recallPlaces(atlas, '听雨轩').map(hit => hit.note), [west, update]);
    assert.deepEqual(recallPlaces(atlas, '北城西厢').map(hit => hit.note), [north]);
    const cycle = [entry(1, note('外院', '', { parent: '内院' }), note('内院', '', { parent: '外院' }))];
    const ctx = scene('继续', '外院', cycle).placeContext;
    assert.equal(matchScenePlace(ctx, '外院'), true);
    assert.equal(matchScenePlace(ctx, '内院'), false);
});

test('泛称重访涵盖新增场所类型且保留正则空白匹配与歧义限制', () => {
    for (const [type, name] of [['茶馆', '听雨茶楼'], ['教堂', '中央修道院'], ['府邸', '沈府'],
        ['港口', '白鹭港'], ['医院', '济世医馆'], ['实验室', '炼金工坊'], ['公寓', '南城宿舍'],
        ['广场', '钟楼广场'], ['城门', '南城门'], ['书房', '西书房']]) {
        const saved = note(name, '南城');
        const atlas = buildPlaceAtlas([entry(1, saved)]);
        for (const query of [`回${type}`, `回到上次的 ${type}`, `重返那个\t${type}`, `再去那座　${type}`]) {
            assert.deepEqual(recallPlaces(atlas, query).map(hit => hit.note), [saved], query);
        }
        const ambiguous = buildPlaceAtlas([entry(1, saved, note(`北${name}`, '北城'))]);
        assert.deepEqual(recallPlaces(ambiguous, `返回 ${type}`), [], type);
    }
});

test('ancestor relevance is opt-in and cannot resolve an ambiguous location or conflicting region', () => {
    const atlas = buildPlaceAtlas(archive);
    const room = atlas.places.find(place => place.name === '西厢' && place.region === '南城');
    const region = room.ancestors.find(place => place.name === '南城');
    const ctx = { atlas, confirmed: new Set([region.id]) };
    assert.equal(matchScenePlace(ctx, '西厢', '南城'), false);
    assert.equal(matchScenePlace(ctx, '西厢', '南城', { includeAncestors: true }), true);
    assert.equal(matchScenePlace(ctx, '西厢', '北城', { includeAncestors: true }), false);
    assert.equal(matchScenePlace(ctx, '西厢', '', { includeAncestors: true }), false);
    assert.equal(matchScenePlace(ctx, '新地点', '', { includeAncestors: true }), null);
});

test('以斜杠或中点拼接已知上级的地名会归并到统一层级路径，外文人名中点不被拆开', () => {
    const structured = note('专属告解室', '', { parent: '中央大教堂', kind: 'change', stateKey: '香炉状态',
        state: '香炉翻倒', evidence: '中央大教堂专属告解室里香炉翻倒。' });
    const dotted = note('中央大教堂·专属告解室', '', { kind: 'event', people: ['阿斯塔'],
        evidence: '告解室里响起脚步声。' });
    const slashed = note('圣伊莱尔大修道院 / 圣殿顶层 / 高阶神职人员私人寝殿', '', { kind: 'event',
        evidence: '寝殿灯火未熄。' });
    const foreign = note('圣·保罗教堂', '', { kind: 'event', evidence: '圣·保罗教堂钟声响起。' });
    const atlas = buildPlaceAtlas([entry(1, structured, dotted, slashed, foreign)]);
    const chapel = atlas.places.filter(place => place.name === '专属告解室');
    assert.equal(chapel.length, 1);
    assert.deepEqual(chapel[0].path, ['中央大教堂', '专属告解室']);
    assert.equal(chapel[0].records.length, 2);
    const slashOnly = buildPlaceAtlas([entry(1, note('中央大教堂 / 专属告解室', ''), dotted)]);
    assert.equal(slashOnly.places.length, 1);
    assert.deepEqual(slashOnly.places[0].path, ['中央大教堂', '专属告解室']);
    const hall = atlas.places.find(place => place.name === '高阶神职人员私人寝殿');
    assert.deepEqual(hall.path, ['圣伊莱尔大修道院', '圣殿顶层', '高阶神职人员私人寝殿']);
    assert.ok(atlas.places.some(place => place.name === '圣·保罗教堂' && place.path.length === 1));
    assert.match(PLACE_EXTRACTION_RULE, /禁止把“上级·子地点”/);
    assert.match(PLACE_EXTRACTION_RULE, /再次触碰记作 state\/change/);
});
