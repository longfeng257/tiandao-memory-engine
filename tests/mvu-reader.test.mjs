import test from 'node:test';
import assert from 'node:assert/strict';
import { bindMvuReader, mvuRows, readMvuMessage } from '../mvu-reader.js';

test('MVU 只读取指定楼层，支持两种宿主入口、旧版元组与多层卡片，不修改卡片', () => {
    const data = { stat_data: { 角色: { 林舟: { 信任: [0, '更新条件'], 同行: false, 体力: '35%', 备注: '秘密' } },
        计数: [3, 2], 数值: -1.25 }, display_data: { 额外: 100 } };
    const before = structuredClone(data);
    const calls = [];
    const read = options => { calls.push(options); return data; };
    for (const host of [{ TavernHelper: { getVariables: read } }, { Mvu: { getMvuData: read } }]) {
        const { rows } = readMvuMessage(host, 0);
        assert.deepEqual(rows.map(row => row.value), ['0', 'false', '35%', '3', '2', '-1.25']);
        assert.equal(rows[0].label, '角色 › 林舟 › 信任');
        assert.equal(readMvuMessage(host, -1), null);
    }
    assert.deepEqual(calls, Array(2).fill({ type: 'message', message_id: 0 }));
    assert.deepEqual(data, before);
    assert.equal(readMvuMessage({}, 3), null);
    assert.equal(readMvuMessage({ TavernHelper: { getVariables: () => ({}) } }, 3), null);
});

test('不把任意描述当作变量、不遍历原型字段，大型或循环变量有界', () => {
    const card = JSON.parse('{"__proto__":{"忽略":111},"constructor":{"忽略":222},"值":4}');
    card.loop = card;
    assert.deepEqual(mvuRows(card).rows, [{ label: '值', value: '4' }]);
    assert.equal(mvuRows({ values: new Array(15000).fill(1) }).limited, true);
});

test('折叠时不读，刷新、换回复及切换聊天不会遗留旧变量或筛选', () => {
    const handlers = {};
    const element = () => ({ addEventListener(name, fn) { handlers[name] = fn; }, append(...children) { this.children = children; } });
    const filter = { ...element(), value: '' }, list = { replaceChildren(...rows) { this.rows = rows; } }, status = {};
    const panel = { ...element(), open: false, ownerDocument: { createElement: element },
        querySelector: selector => ({ input: filter, button: element(), '.tiandao-char-variable-list': list, '[role="status"]': status })[selector] };
    let calls = 0;
    const host = { TavernHelper: { getVariables() { calls++; return { stat_data: { '<img>': calls, 角色: { 信任: false } } }; } } };
    const source = { scope: '甲', chat: [], visible: true, message: {}, id: 3, swipe: 0 };
    const render = bindMvuReader(panel, host, () => ({ ...source }));
    render();
    assert.equal(calls, 0);
    panel.open = true;
    handlers.toggle();
    assert.equal(list.rows[0].children[0].textContent, '<img>');
    assert.equal(list.rows[0].children[1].textContent, '1');
    assert.equal(list.rows.length, 2);
    source.swipe++;
    render();
    assert.equal(list.rows[0].children[1].textContent, '2');
    handlers.click();
    assert.equal(list.rows[0].children[1].textContent, '3');
    filter.value = '角色 信任';
    handlers.input();
    assert.equal(list.rows.length, 1);
    assert.equal(list.rows[0].children[1].textContent, 'false');
    source.scope = '乙';
    render();
    assert.equal(calls, 3);
    assert.equal(panel.open, false);
    assert.equal(filter.value, '');
    assert.equal(list.rows.length, 0);
    panel.open = true;
    host.TavernHelper.getVariables = () => { throw Error('内部细节'); };
    handlers.toggle();
    assert.match(status.textContent, /读取未成功/);
    assert.doesNotMatch(status.textContent, /内部细节/);
    delete host.TavernHelper;
    render();
    assert.equal(panel.hidden, true);
});
