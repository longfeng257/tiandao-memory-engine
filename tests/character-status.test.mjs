import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCharacterStatus } from '../character-status.js';

const names = ['沈知微', '裴行舟', '小满'];
const read = (raw, options = {}) => readCharacterStatus(raw, names, { avatar: '沈知微', ...options });
const scene = '『景和历三年三月廿六日｜15:20｜听雨书局 · 二楼｜小雨』';
const head = '</thinking>\n<chapter>第七回 · 雨落书窗</chapter>\n' + scene + '\n';
const tail = '\n<content>窗沿滴着水，桌上的旧图刚好晾干。</content>';
const single = '『裴行舟：❤️好感度 72｜💓心动值 0｜关系阶段：朋友』';
const explicit = '『裴行舟→沈知微：❤️好感度 72｜💓心动值 56｜关系阶段：单向暗恋』';
const opposite = '『沈知微→裴行舟：❤️好感度 60｜💓心动值 0｜关系阶段：朋友』';
const unknown = '『阿宁→沈知微：❤️好感度 待核｜💓心动值 0｜关系阶段：熟稔』';
const pair = (rows, a, b) => Object.fromEntries(rows.filter(x => x.from === a && x.to === b).map(r => [r.label, r.value]));

test('单焦点只读角色对化身，保留故事日期、时间、地点和天气，忽略章名', () => {
    const { rows, story } = read(head + single + tail);
    assert.equal(rows.length, 3);
    assert.deepEqual(pair(rows, '裴行舟', '沈知微'), { 好感度: '72', 心动值: '0', 关系阶段: '朋友' });
    assert.deepEqual(pair(rows, '沈知微', '裴行舟'), {});
    assert.equal(Object.hasOwn(story, 'chapter'), false);
    assert.deepEqual(story.scene, { date: '景和历三年三月廿六日', time: '15:20', place: '听雨书局 · 二楼', sky: '小雨' });
    assert.equal(story.avatar, '沈知微');
});

test('有无章节不影响普通、单焦点和多焦点状态，忽略章节里的伪造数值和场景', () => {
    const fake = '<chapter data-id="1">【单焦点互动格式】<chapter>沈知微｜体力：99</chapter>'
        + scene.replace('15:20', '00:01') + unknown + '<offstage_director></chapter><CHAPTER>另一章</CHAPTER>';
    for (const text of [scene + single, scene + explicit + opposite, scene, '<status_bar>沈知微｜体力：5</status_bar>']) {
        const without = read(text + tail);
        assert.deepEqual(read(fake + text + tail + fake), without);
        if (text.includes(scene)) {
            assert.equal(without.story.scene.time, '15:20');
            assert.equal(Object.hasOwn(without.story, 'chapter'), false);
        } else assert.equal(without.rows[0].value, '5');
    }
    assert.deepEqual(read(fake), { rows: [], story: null, notes: [] });
    assert.deepEqual(read('<chapter>' + unknown + scene).rows, []);
});

test('群像逐行区分方向，待核不等于零，显式姓名可以是新角色', () => {
    const { rows, story } = read(head + [explicit, opposite, unknown].join('\n') + tail);
    assert.equal(rows.length, 9);
    assert.deepEqual(pair(rows, '裴行舟', '沈知微'), { 好感度: '72', 心动值: '56', 关系阶段: '单向暗恋' });
    assert.deepEqual(pair(rows, '沈知微', '裴行舟'), { 好感度: '60', 心动值: '0', 关系阶段: '朋友' });
    assert.deepEqual(pair(rows, '阿宁', '沈知微'), { 好感度: '待核', 心动值: '0', 关系阶段: '熟稔' });
    assert.deepEqual(new Set(story.names), new Set(['裴行舟', '沈知微', '阿宁']));
});

test('无入戏化身、占位名、自指均不猜测对象', () => {
    for (const avatar of ['', '  ', '裴行舟', '入戏化身']) assert.deepEqual(read(head + single + tail, { avatar }).rows, []);
    assert.deepEqual(readCharacterStatus(single).rows, []);
    assert.deepEqual(read('『在场核心个体：好感度 30』').rows, []);
    assert.equal(read(explicit, { avatar: '' }).rows.length, 3);
});

test('旁观只读明确指向的关系，兼容选项和导演标签', () => {
    for (const [tag, options] of [['', { offstage: true }], ['<offstage_director>', {}]]) {
        const { story, rows } = read(tag + scene + '\n' + single + '\n' + opposite + tail, options);
        assert.equal(story.offstage, true);
        assert.equal(story.avatar, '');
        assert.equal(rows.length, 3);
        assert.equal(pair(rows, '沈知微', '裴行舟').心动值, '0');
    }
    assert.deepEqual(read('裴行舟｜心动值：30', { offstage: true }).rows, []);
});

test('独处只识别场景，不补零，不从其他回复继承关系或场景', () => {
    read(head + single + tail);
    const { story, rows } = read(head + '<content>沈知微独自坐在窗前。</content>');
    assert.deepEqual(rows, []);
    assert.deepEqual(story.names, ['沈知微']);
    assert.deepEqual(story.scene.place, '听雨书局 · 二楼');
    assert.equal(read(single).story.scene, null);
    assert.equal(read('一条无状态栏的回复。').story, null);
});

test('支持多语言姓名、尾部状态栏以及 HTML 的字符实体', () => {
    const { rows } = read(tail + "\n『Élise O’Neil→宮崎 さくら：❤️好感度 18｜💓心动值 33｜关系阶段：相识』\n『Мария-&gt;김하늘：信任度 20｜关系阶段：朋友』");
    assert.equal(pair(rows, 'Élise O’Neil', '宮崎 さくら').心动值, '33');
    assert.equal(pair(rows, 'Мария', '김하늘').信任度, '20');
});

test('预设说明、思考、正文引用、隐藏机器状态和脚本均不更新面板', () => {
    for (const text of [
        '<thinking>' + single + '</thinking>' + tail, '<content>' + single + '</content>',
        '<content>沈知微 → 裴行舟｜信任度：60</content>', '<content>【状态栏】裴行舟 信任度：20【/状态栏】</content>',
        '开篇。\n' + explicit + '\n结尾。', '<think>' + single, '<reasoning>' + opposite + '</reasoning>' + tail,
        '<!--' + single + '-->', '<script>沈知微 信任度：65</script>', '<style>' + single + '</style>',
        '<suwei_state>' + single + '</suwei_state>', '<details data-suwei-state="1">' + single + '</details>',
        '# Status Block Sync Rules\n' + single, '【单焦点互动格式】\n' + single,
    ]) assert.deepEqual(read(text).rows, [], text);
    const { rows } = read('<thinking>【单焦点互动格式】' + explicit + '</thinking>\n' + single + '<content>' + opposite + '</content>');
    assert.equal(rows.length, 3);
    assert.equal(pair(rows, '裴行舟', '沈知微').心动值, '0');
});

test('普通状态栏首尾识别，方向独立，保留分数与文字关系', () => {
    const bar = '【状态栏】\n沈知微｜体力：82/100｜银两：12\n沈知微 → 裴行舟｜信任度：60｜关系：朋友\n裴行舟对沈知微｜信任度：20｜关系：敌人\n【/状态栏】';
    for (const raw of [bar + '\n窗外落雨。', '窗外落雨。\n' + bar, bar]) {
        const { rows, story } = read(raw);
        assert.equal(story, null);
        assert.equal(rows.length, 6);
        assert.deepEqual(pair(rows, '沈知微', ''), { 体力: '82/100', 银两: '12' });
        assert.deepEqual(pair(rows, '沈知微', '裴行舟'), { 信任度: '60', 关系: '朋友' });
        assert.deepEqual(pair(rows, '裴行舟', '沈知微'), { 信任度: '20', 关系: '敌人' });
    }
    assert.deepEqual(read('开头\n' + bar + '\n结尾').rows, []);
});

test('普通 HTML 状态块支持姓名跨行、重复项去重与百分数', () => {
    const bar = '<details open><summary>状态栏</summary><div>沈知微对裴行舟</div><b>好感度：</b>72<br/>心动值:85％</details>';
    for (const raw of [bar + '正文', '正文' + bar, '<status_bar>沈知微 → 裴行舟｜好感度：72</status_bar>正文' + bar]) {
        assert.deepEqual(pair(read(raw).rows, '沈知微', '裴行舟'), { 好感度: '72', 心动值: '85%' });
    }
});

test('已标明边界的状态栏允许附带其他元数据，不沿用上一位姓名', () => {
    const bar = '<status>时间：辰时<br>沈知微｜体力：45<br>陌生人<br>体力：20<br>地点：南街</status>';
    for (const raw of [bar + '正文。', '正文。' + bar]) {
        assert.deepEqual(read(raw).rows, [{ from: '沈知微', to: '', label: '体力', value: '45' }]);
    }
    assert.deepEqual(read('开头。' + bar + '结尾。').rows, []);
});

test('普通格式不猜无归属数据，不将描述、增量、未知人名和旧值当作现值', () => {
    const { rows } = read('沈知微｜好感度：45\n正文。\n小满 → 沈知微 信任度 60\n正文。\n裴行舟对沈知微的信任度：20');
    assert.deepEqual(rows.map(r => [r.from, r.to, r.value]), [['沈知微', '', '45'], ['裴行舟', '沈知微', '20']]);
    for (const s of ['体力：60\n沈知微｜关系：敌人', '沈知微对裴行舟的信任度从20上升到60。', '沈知微 信任度：+2',
        '沈知微 信任度：20→60', '沈知微 信任度：60（+2）', '沈知微 → 无名人：关系：朋友', '小满与沈知微信任度：60',
    ]) assert.deepEqual(read(s).rows, [], s);
});

test('同一指标冲突不覆盖，多个场景不能拼接为一次记录', () => {
    const { rows, notes } = read(single + '\n' + single.replace('72', '60') + '\n' + single);
    assert.equal(rows.length, 2);
    assert.ok(!rows.some(row => row.label === '好感度'));
    assert.match(notes.join(''), /不同值/);
    assert.equal(read(head + single + '\n' + scene.replace('15:20', '15:40')).story, null);
    assert.equal(read(scene.replace('15:20', '27:70')).story.scene, null);
});

test('限制超长输入，并可处理大量空标记和不完整的隐藏状态', () => {
    assert.deepEqual(read(single + '文'.repeat(100001)).rows, []);
    assert.deepEqual(read('<think>'.repeat(12000) + single).rows, []);
    assert.deepEqual(read('<!--'.repeat(23000) + single).rows, []);
});
