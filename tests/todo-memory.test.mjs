import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyTodoChanges, isTodoActive, isTodoInvolved, isTodoKnown, mergeTodoList,
    normalizeTodoList, pruneExpiredCompletedTodos, validateTodo, expireTodosByStoryTime, isTodoOverdue,
} from '../todo-memory.js';
import {
    applyStateChanges, buildChatMessageFingerprint, buildInjectedMemoryPrompt, buildNarrativeStoryView,
    createEmptyMemoryData, getStateLedgerAtMessage, getStateLedgerCursor, mergeStateLedger,
    reconcileMemoryAfterMessageDeletion, recordStateLedger,
} from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const joint = {
    id: 'gate', text: '城门会合', ownerId: '甲', participantIds: ['乙'], awareIds: ['丙'],
    counterparty: '丁', due: '明日辰时', sourceRound: 2,
};

test('旧字符串与文本别名保留原完成语义，无归属不默认分配给玩家', () => {
    const legacy = [' 归还钥匙 ', { title: '守夜' }, { content: '送信', done: true },
        { task: '会合', status: 'completed', completedBy: 'player', completedRound: 5 }];
    for (const item of legacy) assert.equal(validateTodo(item), true);
    const items = normalizeTodoList(legacy);
    assert.deepEqual(items.map(todo => todo.text), ['归还钥匙', '守夜', '送信', '会合']);
    assert.match(items[0].id, /^todo_[a-z0-9]+$/);
    assert.deepEqual(items.map(isTodoActive), [true, true, false, false]);
    assert.equal(items[3].completedBy, 'player');
    assert.ok(items.every(item => !item.ownerId && !isTodoKnown(item, '玩家') && !isTodoKnown(item, '')));
    assert.deepEqual(normalizeTodoList(JSON.parse(JSON.stringify(items))), items);
    assert.deepEqual(normalizeTodoList([null, '', {}, ...legacy], 1), items.slice(0, 1));
    assert.deepEqual(normalizeTodoList('守夜'), []);
});

test('共同约定共用一个 ID，只有明确参与者与额外知情人知道', () => {
    const [todo] = normalizeTodoList([{ ...joint, source: '旧版引文', participantIds: ['乙', ' 乙 '], awareIds: ['丙', '丙'] }]);
    assert.deepEqual(todo, { ...joint, completed: false, completedBy: '', completedRound: 0 });
    for (const id of ['甲', '乙']) {
        assert.equal(isTodoInvolved(todo, id), true);
        assert.equal(isTodoKnown(todo, id), true);
    }
    assert.equal(isTodoInvolved(todo, '丙'), false);
    assert.equal(isTodoKnown(todo, '丙'), true);
    for (const id of ['丁', '玩家', ' 甲', '甲乙', '', null, undefined]) assert.equal(isTodoKnown(todo, id), false);
    assert.equal(isTodoKnown({ awareIds: '甲乙' }, '甲'), false);
    assert.equal(isTodoKnown({ participantIds: ['甲', '乙'] }, '乙'), true);
});

test('同文多执行人的 ID 与排列顺序无关，生成的重复 ID 可稳定读档', () => {
    const pair = ['甲', '乙'].map(ownerId => ({ ownerId, text: '守夜' }));
    const both = normalizeTodoList(pair);
    assert.notEqual(both[0].id, both[1].id);
    assert.deepEqual(normalizeTodoList([...pair].reverse()).reverse(), both);
    const repeated = normalizeTodoList(pair.map(todo => ({ ...todo, id: 'x'.repeat(100) })));
    assert.equal(new Set(repeated.map(todo => todo.id)).size, 2);
    repeated.forEach(validateTodo);
    assert.deepEqual(normalizeTodoList(repeated), repeated);
    const [duplicate, saved] = normalizeTodoList([pair[0], { ...pair[1], id: both[0].id }]);
    assert.equal(saved.id, both[0].id);
    assert.notEqual(duplicate.id, saved.id);
});

test('无执行人但参与者不同的同文约定不会共享私密信息', () => {
    const pair = ['甲', '乙'].map(id => ({ text: '整理行装', participantIds: [id] }));
    for (const todos of [applyTodoChanges([], { todosAdd: pair }, 1), mergeTodoList([], pair, 1)]) {
        assert.equal(todos.length, 2);
        assert.equal(isTodoKnown(todos[0], '乙'), false);
        assert.equal(isTodoKnown(todos[1], '甲'), false);
    }
});

test('超过八项时，空全量、增量补丁和跨轮清理均保留其余人物的任务', () => {
    const additions = Array.from({ length: 32 }, (_, n) => ({ ownerId: `角色${n}`, text: '整理行装' }));
    const previous = applyTodoChanges([], { time: '晨', characters: {}, todosAdd: additions }, 3);
    assert.equal(previous.length, additions.length);
    assert.deepEqual(mergeTodoList(previous, [], 4), previous);
    assert.deepEqual(applyTodoChanges(previous, {}, 4), previous);
    assert.deepEqual(normalizeTodoList(previous, 8), previous.slice(0, 8));
    const next = mergeTodoList(previous, ['新事项'], 4);
    assert.deepEqual(next.slice(1), previous);
    assert.equal(pruneExpiredCompletedTodos(next, 5).length, 33);
});

test('原文歧义时增量与全量均不完成，指定 ID 只完成对应执行人的一项', () => {
    const todos = applyTodoChanges([], { todosAdd: [joint, { ownerId: '丁', text: joint.text }] }, 2);
    assert.equal(todos.length, 2);
    assert.deepEqual(applyTodoChanges(todos, { todosComplete: [joint.text] }, 3), todos);
    assert.deepEqual(mergeTodoList(todos, [{ text: joint.text, completed: true }], 3), todos);
    const marked = applyTodoChanges(todos, { todosComplete: [joint.id] }, 3);
    assert.deepEqual(marked[0], { ...todos[0], completed: true, completedBy: 'model', completedRound: 3 });
    assert.deepEqual(marked[1], todos[1]);
    assert.deepEqual(mergeTodoList(marked, [], 3), marked);
    assert.deepEqual(applyTodoChanges(marked, { todosComplete: [joint.id] }, 4), marked);
});

test('唯一原文完成和手动完成跨轮保留，重算不刷新玩家记录', () => {
    const previous = [joint, { id: 'manual', text: '还书', completed: true, completedBy: 'player', completedRound: 3 }];
    const done = applyTodoChanges(previous, { todosComplete: ['manual', joint.text] }, 3);
    assert.deepEqual(done.map(todo => todo.completedBy), ['model', 'player']);
    assert.deepEqual(mergeTodoList(done, [joint, '还书'], 3), done);
    assert.deepEqual(pruneExpiredCompletedTodos(done, 0), done);
    assert.deepEqual(mergeTodoList(done, [], 4), done);
    assert.deepEqual(mergeTodoList(done, done, 4), done);
    const full = mergeTodoList([joint], [{ id: joint.id, text: joint.text, completed: true }], 3);
    assert.deepEqual(full, done.slice(0, 1));
    const fresh = mergeTodoList([], [{ text: '本轮借还', completed: true }], 3);
    assert.equal(fresh[0].completedRound, 3);
    assert.deepEqual(mergeTodoList(fresh, undefined, 4), fresh);
});

test('增量兼容旧字符串及别名，按原有规则去重并记录新增轮次', () => {
    const todos = applyTodoChanges([], { todosAdd: [' 新 约定 ', '新约定', { title: '守夜' }, { task: '守夜' }] }, 6);
    assert.equal(todos.length, 2);
    assert.equal(todos[1].text, '守夜');
    assert.ok(todos.every(todo => todo.sourceRound === 6 && isTodoActive(todo)));
});

test('已有 ID 可补全执行人、变化文案与知情范围，全量省略原字段仍保留', () => {
    const previous = normalizeTodoList([{ id: 'gate', text: '会合', participantIds: ['乙'], sourceRound: 1 }]);
    const before = structuredClone(previous);
    const added = applyTodoChanges(previous, { todosAdd: [{ id: 'gate', ownerId: '甲', awareIds: ['丙'] }] }, 3);
    const revised = applyTodoChanges(added, { todosAdd: [{ id: 'gate', text: joint.text, participantIds: ['丁'], due: '次日' }] }, 4);
    const merged = mergeTodoList(revised, [{ id: 'gate', text: joint.text, participantIds: [], awareIds: ['戊'] }], 5);
    assert.deepEqual(merged, [{ ...before[0], text: joint.text, ownerId: '甲', participantIds: ['乙', '丁'], awareIds: ['丙', '戊'], due: '次日' }]);
    assert.deepEqual(previous, before);
    assert.deepEqual(added[0].participantIds, ['乙']);
    assert.deepEqual(revised[0].awareIds, ['丙']);
});

test('未知 ID 和无执行人同文不能覆盖、完成或扩散原约定', () => {
    const previous = normalizeTodoList([joint]);
    const unknown = { ...joint, id: 'unknown', awareIds: ['玩家'] };
    assert.deepEqual(mergeTodoList(previous, [{ ...unknown, completed: true }], 4), previous);
    assert.deepEqual(applyTodoChanges(previous, { todosAdd: [unknown, { text: joint.text, awareIds: ['玩家'] }] }, 4), previous);
    assert.throws(() => applyTodoChanges(previous, { todosAdd: [{ id: 'unknown', awareIds: ['玩家'] }] }, 4));
    assert.throws(() => applyTodoChanges(previous, { todosAdd: [{ ...joint, ownerId: '丁' }] }, 4));
    assert.deepEqual(mergeTodoList(previous, [{ ...joint, ownerId: '丁', completed: true }], 4), previous);
    const separate = mergeTodoList(previous, [{ id: joint.id, text: joint.text, ownerId: '丁' }], 4);
    assert.equal(separate.length, 2);
    assert.deepEqual(separate.find(todo => todo.id === joint.id), previous[0]);
    assert.ok(separate.some(todo => todo.ownerId === '丁' && todo.id !== joint.id));
});

test('取消与失约只认 ID，保留非活动状态且不会被同文更新重新激活', () => {
    const previous = [joint, { id: 'mail', text: 'deliver' }];
    const closed = applyTodoChanges(previous, { todosCancel: ['gate'], todosExpire: ['mail'] }, 3);
    assert.deepEqual(closed.map(todo => todo.status), ['cancelled', 'missed']);
    assert.ok(closed.every(todo => !isTodoActive(todo) && !todo.completed && validateTodo(todo)));
    assert.deepEqual(mergeTodoList(closed, previous, 4), closed);
    assert.deepEqual(applyTodoChanges(closed, { todosComplete: ['gate', 'mail'] }, 4), closed);
    assert.deepEqual(applyTodoChanges(previous, { todosCancel: ['deliver'] }, 4), normalizeTodoList(previous));
});

test('严格校验兼容空的可选字段，拒绝未知字段、错型、非法角色键和矛盾状态', () => {
    assert.equal(validateTodo({ text: '守夜', id: '', ownerId: '', due: '', source: '', counterparty: '',
        participantIds: [], awareIds: [], completed: false, completedRound: 0, completedBy: '' }), true);
    for (const item of [null, 3, [], ' ', {}, { text: '' }, { title: 3 }, { text: 'x'.repeat(301) },
        ...[{ id: 'bad id' }, { foo: 1 }, { ownerId: null }, { ownerId: '__proto__' }, { participantIds: '甲' },
            { participantIds: ['甲', ' '] }, { awareIds: [1] }, { awareIds: ['constructor'] }, { due: 2 },
            { counterparty: [] }, { source: {} }, { sourceRound: -1 }, { sourceRound: 1.5 }, { completed: 'false' },
            { done: 0 }, { completedRound: -1 }, { completedBy: 'other' }, { status: 'active' },
            { completed: true, status: 'expired' }, { completed: false, completedBy: 'model' },
        ].map(fields => ({ text: '守夜', ...fields }))]) assert.throws(() => validateTodo(item), /待办/);
});

test('模型补丁严格验证整个批次，非法条目或互斥操作不会部分改写旧账本', () => {
    const previous = normalizeTodoList([joint]);
    const before = structuredClone(previous);
    for (const patch of [null, [], { todosDelete: ['gate'] }, { todosAdd: {} }, { todosAdd: ['新增', null] }, { todosAdd: [{ text: 'x', status: 'expired' }] },
        { todosAdd: [{ text: 'x', completed: true }] }, { todosAdd: [{ text: 'x', injected: true }] },
        { todosComplete: 'gate' }, { todosComplete: [3] }, { todosCancel: [{}] }, { todosCancel: [joint.text] },
        { todosExpire: null }, { todosExpire: [' '] }, { todosComplete: [joint.text], todosCancel: [joint.id] },
        { todosComplete: [joint.id], todosAdd: [{ id: joint.id, awareIds: [null] }] }]) {
        assert.throws(() => applyTodoChanges(previous, patch, 3));
        assert.deepEqual(previous, before);
    }
});

test('只有可比较的明确故事时间越过期限才提示核实，旧档自动过期不等同失约', () => {
    const items = normalizeTodoList([
        { id: 'past', text: '送信', due: '第3天' },
        { id: 'same', text: '会合', due: '第4天' },
        { id: 'relative', text: '回信', due: '尽快' },
        { id: 'other-calendar', text: '取物', due: '2026-05-01' },
    ]);
    const expired = expireTodosByStoryTime(items, '第4天');
    assert.deepEqual(expired, items);
    assert.deepEqual(expired.filter(item => isTodoOverdue(item, '第4天')).map(item => item.id), ['past']);
    assert.deepEqual(normalizeTodoList([{ ...items[0], status: 'expired' }]), [items[0]]);
    assert.deepEqual(expireTodosByStoryTime(items, '未知时间'), items);
});

function change(ledger, changes, round) {
    return applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes }, round);
}

function bothUpdates(ledger, items, round) {
    return [mergeStateLedger(ledger, { todosAndPromises: items }, round), change(ledger, { todosAdd: items }, round)];
}

function roundTrip(memory) {
    const backup = createMemoryBackup(memory, 'synthetic-chat', 123);
    const restored = parseMemoryBackup(JSON.stringify(backup), 'synthetic-chat');
    assert.equal(restored.sourceVerified, true);
    return restored.memory;
}

test('引擎全量和增量按稳定人物键合并，省略与空占位保留参与和知情且不保存引文', () => {
    const ongoing = { importance: 'supporting', importanceReason: '承担后续护送委托' };
    const ledger = mergeStateLedger(createEmptyMemoryData().stateLedger, {
        characters: { 林禾: { ...ongoing, aliases: ['小禾'] }, 陆青: { ...ongoing, aliases: ['青姐'] }, 沈秋: { ...ongoing, aliases: ['阿秋'] } },
        todosAndPromises: [{ ...joint, ownerId: '小禾', participantIds: ['青姐'], awareIds: ['阿秋'], source: '旧版依据' }],
    }, 2);
    const [initial] = ledger.todosAndPromises;
    assert.deepEqual(initial, { ...joint, ownerId: '林禾', participantIds: ['陆青'], awareIds: ['沈秋'],
        completed: false, completedRound: 0, completedBy: '' });
    const empty = { ownerId: '', participantIds: [], awareIds: [], counterparty: '', due: '', source: '', sourceRound: 0 };
    for (const fields of [{}, empty]) {
        const update = { id: joint.id, text: '改到北门会合', ...fields };
        for (const next of bothUpdates(ledger, [update], 3)) {
            assert.deepEqual(next.todosAndPromises, [{ ...initial, text: update.text }]);
            const memory = { ...createEmptyMemoryData(), stateLedger: next };
            for (const name of ['林禾', '青姐', '阿秋']) assert.match(buildInjectedMemoryPrompt(memory, [], name), /改到北门会合/);
            for (const name of ['丁', '路人']) assert.doesNotMatch(buildInjectedMemoryPrompt(memory, [], name), /改到北门会合/);
        }
    }
});

test('同文不同执行人的指定 ID 不可串改，跨轮保留已完成项时也不把歧义原文转给另一人', () => {
    const other = { id: 'other', ownerId: '丁', text: joint.text, awareIds: ['戊'] };
    const ledger = change(createEmptyMemoryData().stateLedger, { todosAdd: [joint, other] }, 2);
    const collision = { ...joint, ownerId: other.ownerId };
    assert.deepEqual(mergeStateLedger(ledger, { todosAndPromises: [collision] }, 3).todosAndPromises, ledger.todosAndPromises);
    const marked = change(ledger, { todosComplete: [joint.id] }, 3);
    assert.deepEqual(marked.todosAndPromises[1], ledger.todosAndPromises[1]);
    for (const next of [change(marked, { todosComplete: [joint.text] }, 4),
        mergeStateLedger(marked, { todosAndPromises: [{ text: joint.text, completed: true }] }, 4)]) {
        assert.deepEqual(next.todosAndPromises, marked.todosAndPromises);
    }
});

test('次轮重放已完成事项时，原 ID、缺 ID、换 ID、旧字符串都不会重新激活', () => {
    const ledger = change(createEmptyMemoryData().stateLedger, { todosAdd: [joint] }, 2);
    const marked = change(ledger, { todosComplete: [joint.id] }, 3);
    for (const echo of [joint, { ...joint, id: '' }, { ...joint, id: 'different' }, joint.text]) {
        for (const next of bothUpdates(marked, [echo], 4)) assert.deepEqual(next.todosAndPromises, marked.todosAndPromises);
    }
    assert.deepEqual(mergeStateLedger(marked, { todosAndPromises: [{ text: joint.text, done: true }] }, 4).todosAndPromises, marked.todosAndPromises);
});

test('取消与失约只允许指定已有 ID，换 ID 或省略归属的旧文案不会回显', () => {
    const ledger = change(createEmptyMemoryData().stateLedger, { todosAdd: [joint] }, 2);
    for (const status of ['cancelled', 'missed']) {
        const closed = mergeStateLedger(ledger, { todosAndPromises: [{ id: joint.id, text: joint.text, status }] }, 3);
        assert.deepEqual(closed.todosAndPromises, [{ ...ledger.todosAndPromises[0], status }]);
        for (const echo of [joint.text, { ...joint, id: 'wrong' }, { ...joint, id: '', ownerId: '' }]) {
            for (const next of bothUpdates(closed, [echo], 4)) {
                assert.deepEqual(next.todosAndPromises, closed.todosAndPromises);
                const memory = { ...createEmptyMemoryData(), stateLedger: next };
                assert.doesNotMatch(buildInjectedMemoryPrompt(memory, [], '甲'), /城门会合/);
                assert.doesNotMatch(buildNarrativeStoryView(memory), /城门会合/);
            }
        }
        const separate = change(closed, { todosAdd: [{ text: joint.text, ownerId: '丁' }] }, 4);
        assert.deepEqual(separate.todosAndPromises.filter(isTodoActive).map(item => item.ownerId), ['丁']);
        assert.deepEqual(mergeStateLedger(ledger, { todosAndPromises: [{ text: joint.text, status }] }, 3).todosAndPromises, ledger.todosAndPromises);
    }
});

test('未知 ID 的结算不生成幽灵记录，也不通过原文完成其他待办', () => {
    const ledger = change(createEmptyMemoryData().stateLedger, { todosAdd: [joint] }, 2);
    for (const fields of [{ status: 'expired' }, { status: 'cancelled' }, { completed: true }]) {
        for (const text of [joint.text, '未曾建档']) {
            const unknown = { id: 'missing', text, ...fields };
            assert.deepEqual(mergeStateLedger(ledger, { todosAndPromises: [unknown] }, 3).todosAndPromises, ledger.todosAndPromises);
        }
    }
    const next = change(ledger, { todosCancel: ['missing'], todosExpire: ['missing'], todosComplete: ['missing'] }, 3);
    assert.deepEqual(next.todosAndPromises, ledger.todosAndPromises);
});

test('合成三轮状态备份往返，逐次删尾轮恢复完成、取消、失约和知情范围', () => {
    const memory = createEmptyMemoryData(), chat = [], states = [];
    const changes = [
        { todosAdd: [joint, { id: 'boat', text: '明日摆渡', ownerId: '乙' }, { id: 'letter', text: '送信', ownerId: '丙' }] },
        { todosComplete: [joint.id], todosCancel: ['boat'], todosExpire: ['letter'], todosAdd: [{ id: joint.id, awareIds: ['戊'] }] },
        { todosAdd: [{ id: 'return', text: '归还雨伞', ownerId: '丁' }] },
    ];
    for (const [index, patch] of changes.entries()) {
        const round = index + 1;
        chat.push({ is_user: true, mes: '模拟提问' + round }, { is_user: false, mes: '模拟回答' + round });
        const ledger = change(memory.stateLedger, patch, round);
        assert.equal(recordStateLedger(memory, { roundNumber: round, endMessageId: chat.length - 1 }, ledger), true);
        states.push(structuredClone(ledger.todosAndPromises));
    }
    assert.deepEqual(states[1].map(todo => todo.status || todo.completedBy), ['model', 'cancelled', 'missed']);
    assert.deepEqual(states[1][0].awareIds, ['丙', '戊']);
    assert.deepEqual(states[2].map(todo => todo.id), ['gate', 'boat', 'letter', 'return']);
    const restored = roundTrip(memory);
    for (let round = 3; round >= 1; round--) {
        assert.deepEqual(restored.stateLedger.todosAndPromises, states[round - 1]);
        assert.deepEqual(getStateLedgerAtMessage(restored, chat.length - 3).ledger.todosAndPromises, states[round - 2] || []);
        const before = buildChatMessageFingerprint(chat);
        chat.splice(-2);
        assert.equal(reconcileMemoryAfterMessageDeletion(restored, chat, before), true);
        assert.deepEqual(getStateLedgerCursor(restored), { round: round - 1, endMessageId: chat.length - 1 });
        assert.deepEqual(restored.stateLedger.todosAndPromises, states[round - 2] || []);
    }
});

test('备份中当前账本、快照、差异的待办统一校验，不能把列表当对象补丁', () => {
    for (const value of ['长'.repeat(301), { ...joint, awareIds: '丙' }]) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.todosAndPromises = [value];
        assert.throws(() => roundTrip(memory), /todosAndPromises/);
        memory.stateLedger.todosAndPromises = [];
        const entry = { level: 0, text: '合成摘要', roundRange: '1', postStateSnapshot: { todosAndPromises: [value] } };
        memory.archivePool.push(entry);
        assert.throws(() => roundTrip(memory), /todosAndPromises/);
        delete entry.postStateSnapshot;
        entry.postStateDelta = { t: 'o', v: { todosAndPromises: { t: 'v', v: [value] } } };
        assert.throws(() => roundTrip(memory), /todosAndPromises/);
        entry.postStateDelta.v.todosAndPromises = { t: 'o', v: { 0: { t: 'v', v: value } } };
        assert.throws(() => roundTrip(memory), /todosAndPromises/);
    }
});
