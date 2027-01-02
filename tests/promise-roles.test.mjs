import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCharacterPlans } from '../character-plans.js';
import { archiveEditFields, archiveRecordKey, changeArchiveRecord, locateArchiveRecord } from '../archive-records.js';
import { applyStateChanges, buildInjectedMemoryPrompt, createEmptyMemoryData, mergeStateLedger,
    recordStateLedger, rollbackLiveState } from '../memory-engine.js';
import { applyTodoChanges, describeTodo, editTodo, filterDeletedTodos, isTodoKnown, mergeTodoList, normalizeTodoList,
    rememberTodoDeletion, sameTodoPlan, setTodoCompletion, todoForViewer, todoStatus, validateTodo } from '../todo-memory.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import { buildStateUpdateInstruction, parseStateUpdateJson, TODO_RULES, PLAN_FIELDS } from '../state-protocol.js';
import { worldStoryBaseline } from '../world-story.js';
import { renderNarrativeView } from '../narrative-view.js';

const characters = { A: { aliases: ['阿甲'] }, B: { aliases: ['阿乙'] }, C: {}, D: {}, E: {} };
const dinner = { id: 'meal', kind: 'promise', text: '五点回来做饭', time: '五点',
    ownerId: 'A', promiseType: 'unilateral', counterpartyIds: ['B'], participantIds: ['B', 'E'], awareIds: ['C'] };
const plans = (todo, id) => buildCharacterPlans([todo], characters, id, false, 1);
const prompt = (todo, ...roleplayNames) => buildInjectedMemoryPrompt({
    stateLedger: { characters, todosAndPromises: [todo] },
}, [], '', { roleplayNames }).split('\n').filter(s => s.includes('📌')).join('');
const roundTrip = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'meals')), 'meals').memory;
const update = (ledger, item, round, full) => full
    ? mergeStateLedger(ledger, { todosAndPromises: [{ text: dinner.text, ...item }] }, round)
    : applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes: { todosAdd: [item] } }, round);

test('A 答应五点回来给 B 做饭，摘要和详情方向一致，B 无需做饭，E 只参与', () => {
    for (const [id, label] of [['A', '我答应 B'], ['B', 'A 答应我'], ['E', '我参与的']]) {
        const { quickTasks, tasks, taskCount } = plans(dinner, id);
        assert.equal(taskCount, 1);
        for (const html of [quickTasks, tasks]) {
            assert.ok(html.includes(label), id + ' 缺少 ' + label);
            if (id === 'E') assert.match(html, /A 答应 B/);
            assert.match(html, /五点回来做饭/);
            assert.doesNotMatch(html, /B 答应 A|B、E|C 仅知情/);
        }
        assert.match(tasks, /谁来做<\/small>A[\s\S]*答应谁<\/small>B/);
        assert.match(tasks, /参与<\/small>E/);
        assert.match(prompt(dinner, id), /A 答应 B/);
    }
    assert.match(prompt(dinner, 'A', 'B'), /A 答应 B/);
    assert.match(prompt(dinner, 'C'), /A 答应 B.*C仅知情，不参与/);
    assert.equal(prompt(dinner, 'D'), '');
    for (const id of ['C', 'D']) {
        assert.equal(plans(dinner, id).taskCount, 0);
        assert.doesNotMatch(plans(dinner, id).tasks, /做饭|答应 B/);
    }
});

test('只列对象不授予知情权，安排和结果分别通知，共用一项结算', () => {
    assert.equal(isTodoKnown({ ...dinner, participantIds: [] }, 'B'), false);
    const [meal] = applyTodoChanges([], { todosAdd: [{ ...dinner, planAwareIds: ['A'] }] }, 1);
    assert.equal(todoForViewer(meal, 'B'), null);
    assert.equal(prompt(meal, 'B'), '');
    const closed = setTodoCompletion(meal, true, 2, 'A');
    const notified = editTodo(closed, { noticeScope: 'plan', noticePeople: 'B' }, 3);
    assert.equal(todoStatus(todoForViewer(notified, 'B')), 'pending');
    assert.match(plans(notified, 'B').quickTasks, /A 答应我/);
    assert.doesNotMatch(plans(notified, 'B').tasks, /data-todo-id/);
    const done = editTodo(notified, { noticeScope: 'result', noticePeople: 'B' }, 4);
    assert.equal(todoStatus(todoForViewer(done, 'B')), 'completed');
    assert.equal(todoForViewer(done, 'E'), null);
    assert.equal(done.id, 'meal');
});

test('提取示例明确履行方向、对象和知情人，三种约定分开表达', () => {
    assert.deepEqual(PLAN_FIELDS.counterpartyIds, []);
    for (const word of ['promiseType', 'unilateral', 'mutual', 'joint', 'A', '给 B 做饭', 'participantIds', 'planAwareIds']) {
        assert.ok(TODO_RULES.includes(word), word);
    }
});

test('主模型和独立提取用同一条做饭示例，全量和增量都生成一项，双方都看得见完整原文', () => {
    for (const main of [true, false]) {
        const instructions = buildStateUpdateInstruction(0, main);
        const example = JSON.parse(instructions.match(/只记一条 (\{[^\n]+?\})。/u)[1]);
        const patch = parseStateUpdateJson(JSON.stringify({ version: 1, baseRound: 0, changes: { todosAdd: [example] } }));
        const ledger = applyStateChanges({ characters }, patch, 1);
        assert.deepEqual(ledger.todosAndPromises, mergeStateLedger({ characters }, { todosAndPromises: [example] }, 1).todosAndPromises);
        assert.equal(ledger.todosAndPromises.length, 1);
        const [meal] = ledger.todosAndPromises;
        for (const [name, label] of [['A', '我答应 B'], ['B', 'A 答应我']]) {
            const { tasks, quickTasks } = plans(meal, name);
            for (const html of [tasks, quickTasks]) {
                assert.ok(html.includes(label));
                assert.match(html, /A 五点回来给 B 做饭/);
            }
            assert.match(prompt(meal, name), /A 五点回来给 B 做饭/);
        }
    }
});

test('只改对象或类型也分开通知，重放、备份和回滚保留每人最后听到的约定', () => {
    for (const full of [false, true]) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters = structuredClone(characters);
        const save = (round, patch) => {
            const ledger = update(memory.stateLedger, { id: 'meal', ...patch }, round, full);
            assert.equal(ledger.todosAndPromises.length, 1);
            assert.ok(recordStateLedger(memory, { roundNumber: round, endMessageId: round * 2 - 1 }, ledger));
            return ledger.todosAndPromises[0];
        };
        const original = save(1, { ...dinner, ownerId: '阿甲', counterpartyIds: ['阿乙', 'B'] });
        assert.deepEqual(original.counterpartyIds, ['B']);
        const changed = save(2, { counterpartyIds: ['D'], participantIds: ['D'], planAwareIds: ['阿甲'] });
        assert.equal(todoForViewer(changed, 'D'), null);
        assert.match(plans(changed, 'A').quickTasks, /我答应 D/);
        assert.match(plans(changed, 'B').quickTasks, /A 答应我/);
        assert.doesNotMatch(plans(changed, 'B').tasks, /答应 D|<\/small>D|data-todo-id=/);
        assert.throws(() => setTodoCompletion(changed, true, 2, 'B'), /刷新/);
        assert.equal(prompt(changed, 'A', 'B'), '');
        assert.match(prompt(changed, 'B', 'C'), /A 答应 B/);
        assert.equal(prompt(changed, 'D'), '');
        const mutual = save(3, { promiseType: 'mutual', planAwareIds: ['A', 'D'] });
        assert.equal(sameTodoPlan(mutual, changed), false);
        assert.equal(sameTodoPlan(original, todoForViewer(mutual, 'B')), true);
        assert.equal(sameTodoPlan(mutual, todoForViewer(mutual, 'B')), false);
        assert.match(prompt(mutual, 'A', 'D'), /A 和 D 互相答应/);
        const replay = save(4, { promiseType: 'mutual', counterpartyIds: ['D'] });
        assert.deepEqual(replay.viewerPlans, mutual.viewerPlans);
        save(5, { planAwareIds: ['阿乙'] });
        const restored = roundTrip(memory);
        const [now] = restored.stateLedger.todosAndPromises;
        assert.match(plans(now, 'B').quickTasks, /我参与的/);
        assert.match(prompt(now, 'C'), /A 答应 B/);
        assert.ok(rollbackLiveState(restored, 8));
        assert.deepEqual(restored.stateLedger.todosAndPromises, [replay]);
        assert.ok(rollbackLiveState(restored, 2));
        assert.deepEqual(restored.stateLedger.todosAndPromises, [original]);
    }
});

test('只改类型时旧安排仍只读，多人演绎和场外基准不混用两个版本', () => {
    const [meal] = applyTodoChanges([dinner], { todosAdd: [{ id: 'meal', promiseType: 'mutual', planAwareIds: ['A'] }] }, 2);
    assert.equal(sameTodoPlan(meal, todoForViewer(meal, 'B')), false);
    assert.match(plans(meal, 'B').quickTasks, /A 答应我/);
    assert.equal(prompt(meal, 'A', 'B'), '');
    const cast = { ...characters, A: { present: false }, B: { present: false } };
    const baseline = viewer => worldStoryBaseline(cast, [], { todosAndPromises: [meal], viewer, publicOnly: true, storyTime: '第3天' });
    assert.match(baseline('A'), /A 和 B 互相答应/);
    assert.doesNotMatch(baseline('B'), /互相答应|viewerPlans/);
    assert.match(baseline('C'), /A 答应 B/);
    assert.doesNotMatch(baseline('D'), /做饭/);
    const memory = { ...createEmptyMemoryData(), stateLedger: { characters, todosAndPromises: [meal] } };
    const timeline = person => renderNarrativeView(memory, { category: 'timeline', person });
    assert.match(timeline('A'), /A 和 B 互相答应/);
    assert.match(timeline('B'), /A 答应我/);
    assert.doesNotMatch(timeline('C'), /做饭/);
});

test('补齐约定类型和对象不会让未收到安排的人看到新版本，补通知仍能按人更新', () => {
    const prior = { id: dinner.id, text: '五点回来做饭', ownerId: 'A', participantIds: ['B','E'],
        viewerPlans: { B: { text: '午后准备食材', ownerId: 'A', participantIds: ['B'] }, E: null } };
    for (const full of [true, false]) {
        const revised = update({ characters, todosAndPromises: [prior] }, {
            id: 'meal', kind: 'promise', promiseType: 'unilateral', counterpartyIds: ['B'],
        }, 2, full);
        const [meal] = revised.todosAndPromises;
        assert.match(plans(meal, 'A').quickTasks, /我答应 B/);
        assert.doesNotMatch(plans(meal, 'B').quickTasks, /做饭|答应我/);
        assert.match(plans(meal, 'B').quickTasks, /午后准备食材/);
        assert.equal(todoForViewer(meal, 'E'), null);
        const [sent] = update(revised, { id: 'meal', planAwareIds: ['阿乙'] }, 3, full).todosAndPromises;
        assert.match(plans(sent, 'B').quickTasks, /A 答应我/);
        assert.equal(todoForViewer(sent, 'E'), null);
    }
});

test('互相答应与一起约好分别展示，参与人和答应的人不会混成一类', () => {
    const mutual = { ...dinner, promiseType: 'mutual', text: 'A 带米，B 带菜' };
    const group = { kind: 'promise', promiseType: 'joint', participantIds: ['A', 'B', 'E'], text: '周末一起打扫' };
    for (const id of ['A', 'B']) {
        assert.match(plans(mutual, id).tasks, /彼此答应的[\s\S]*A 和 B 互相答应/);
        assert.match(plans(group, id).quickTasks, /A、B、E 一起约好/);
        assert.doesNotMatch(plans(group, id).tasks, /谁来做|答应谁/);
    }
    assert.equal(describeTodo(mutual, 'E').role, '我参与的');
    assert.equal(describeTodo(group, 'E').role, '一起约好的');
    const reverse = { ...dinner, ownerId: 'B', participantIds: ['A'], counterpartyIds: ['A'] };
    const rows = normalizeTodoList([dinner, reverse, group, mutual]);
    const { tasks } = buildCharacterPlans(rows, characters, 'B', false, 1);
    for (const label of ['我答应的', '答应我的', '一起约好的']) assert.ok(tasks.includes('data-plan-filter="' + label + '"'));
    assert.match(tasks, /一起约好的<span>2/);
    assert.equal((tasks.match(/data-plan-row=/g) || []).length, 4);
});

test('旧版只写约定对象或参与名单，不从文字和顺序猜谁做饭，备份和编辑不改变原意', () => {
    const rows = normalizeTodoList(['五点回来做饭',
        { id: 'old', text: dinner.text, kind: 'promise', participantIds: ['B','A'], counterparty: '隔壁的朋友' },
        { id: 'old2', text: dinner.text, kind: 'promise', ownerId: 'A', participantIds: ['B','E'] },
        { ...dinner, viewerPlans: { B: { text: '旧安排', counterparty: '以前的约定对象' } } }]);
    const stored = roundTrip({ ...createEmptyMemoryData(), stateLedger: { characters, todosAndPromises: rows } });
    assert.deepEqual(stored.stateLedger.todosAndPromises, rows);
    assert.equal(plans(rows[0], 'A').taskCount, 0);
    for (const id of ['A', 'B']) {
        const { tasks, quickTasks } = plans(rows[1], id);
        for (const html of [tasks, quickTasks]) {
            assert.match(html, /隔壁的朋友/);
            assert.doesNotMatch(html, /我答应|答应我|一起约好的/);
        }
        assert.doesNotMatch(plans(rows[2], id).quickTasks, /我答应|答应我/);
    }
    const legacyView = todoForViewer(rows[3], 'B');
    assert.equal(legacyView.promiseType, undefined);
    assert.equal(legacyView.counterpartyIds, undefined);
    assert.equal(legacyView.counterparty, '以前的约定对象');
    const key = archiveRecordKey('meals', 'todo', { note: rows[1] });
    const form = archiveEditFields(locateArchiveRecord(stored, 'meals', 'todo', key));
    changeArchiveRecord(stored, 'meals', 'todo', key, Object.fromEntries(form.map(f => [f.name, f.initial])));
    const old = roundTrip(stored).stateLedger.todosAndPromises[1];
    assert.equal(old.counterparty, '隔壁的朋友');
    assert.equal(old.ownerId, undefined);
    assert.equal(old.promiseType, undefined);
    assert.equal(old.counterpartyIds, undefined);
});

test('同文同人答应不同对象不会串项、误结算或误删除，旧格式重放不会产生第三条', () => {
    const pair = ['B','D'].map(id => ({ ...dinner, id: '', counterpartyIds: [id], participantIds: ['B','D'] }));
    const ledger = {};
    for (const write of [
        (previous, todosAdd) => applyTodoChanges(previous, { todosAdd }, 1),
        (previous, todosAdd) => mergeTodoList(previous, todosAdd, 1),
    ]) {
        const rows = write([], pair);
        assert.equal(rows.length, 2);
        assert.deepEqual(write([], pair.toReversed()).toReversed(), rows);
        const complete = id => applyTodoChanges(rows, { todosComplete: [id] }, 2);
        assert.deepEqual(complete(dinner.text), rows);
        assert.deepEqual(complete(rows[1].id).map(todoStatus), ['pending','completed']);
        rememberTodoDeletion(ledger, rows[0], 2);
        assert.deepEqual(filterDeletedTodos(ledger, pair, 1), [pair[1]]);
        for (const subset of [rows, rows.slice(0, 1)]) {
            const replay = { text: dinner.text, ownerId: 'A', kind: 'promise', awareIds: ['旁人'] };
            assert.deepEqual(write(subset, [replay]), subset);
            const older = normalizeTodoList([replay]);
            assert.deepEqual(write(older, [pair[0]]), older);
        }
    }
});

test('匿名重放同一份双方约定，调换互相答应的两方不会变成两份，反向单独承诺仍分开', () => {
    const forward = { ...dinner, id: '', participantIds: ['B'] };
    const reverse = { ...forward, ownerId: 'B', participantIds: ['A'], counterpartyIds: ['A'] };
    for (const promiseType of ['unilateral', 'mutual']) {
        const rows = applyTodoChanges([], { todosAdd: [forward, reverse].map(row => ({ ...row, promiseType })) }, 1);
        assert.equal(rows.length, promiseType === 'mutual' ? 1 : 2);
        assert.equal(rows[0].ownerId, 'A');
    }
});

test('手改能换人、清空方向和类型，重名须用唯一别名，旁听者不能勾选或修改，未建档的对象不自动知情', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger = { characters: { ...characters, B: { canonicalName: '林辰', aliases: ['东岸小林'] },
        D: { canonicalName: '林辰', aliases: ['西岸小林'] } }, todosAndPromises: normalizeTodoList([dinner]) };
    const current = () => memory.stateLedger.todosAndPromises[0];
    const edit = (patch, viewer = 'A') => changeArchiveRecord(memory, 'meals', 'todo',
        archiveRecordKey('meals', 'todo', { note: current() }), patch, [], undefined, viewer);
    const before = structuredClone(current());
    assert.throws(() => edit({ counterparties: '林辰' }), /唯一别名/);
    assert.throws(() => edit({ counterparties: '阿甲' }), /同一人/);
    assert.throws(() => edit({ counterparties: '外乡人' }), /未找到人物/);
    assert.throws(() => edit(null, 'C'), /无法从当前视角/);
    assert.throws(() => setTodoCompletion(current(), true, 2, 'C'), /刷新/);
    assert.deepEqual(current(), before);
    edit({ counterparties: '西岸小林、西岸小林' });
    assert.deepEqual(current().counterpartyIds, ['D']);
    assert.equal(todoForViewer(current(), 'D'), null);
    assert.doesNotMatch(plans(current(), 'B').quickTasks, /A 答应我/);
    edit({ counterparties: '外乡人', confirmUnlisted: ['外乡人'] });
    assert.deepEqual(current().counterpartyIds, ['外乡人']);
    assert.equal(todoForViewer(current(), '外乡人'), null);
    edit({ counterparties: '东岸小林', promiseType: 'mutual' });
    assert.equal(plans(current(), 'B').taskCount, 1);
    edit({ promiseType: 'joint' });
    assert.equal(current().counterpartyIds, undefined);
    assert.deepEqual(current().participantIds, ['B','E']);
    edit({ counterparty: '旧字段', promiseType: '', owner: '' });
    assert.equal(current().ownerId, undefined);
    assert.equal(current().promiseType, undefined);
    edit({ kind: 'task' }, 'B');
    assert.equal(current().kind, 'task');
    assert.equal(current().promiseType, undefined);
    assert.equal(current().counterpartyIds, undefined);
    assert.deepEqual(roundTrip(memory).stateLedger.todosAndPromises, [current()]);
});

test('坏类型、无效人物键和矛盾方向不会入库，损坏的旧视角不会暴露当前安排', () => {
    for (const invalid of [{ promiseType: 'unknown' }, { promiseType: ['mutual'] }, { promiseType: 'joint' },
        { counterpartyIds: 'B' }, { counterpartyIds: [null] }, { counterpartyIds: ['constructor'] },
        { counterpartyIds: ['A'] }, { kind: 'task' }]) {
        assert.throws(() => validateTodo({ ...dinner, ...invalid }), /待办/);
        assert.throws(() => applyTodoChanges([], { todosAdd: [{ ...dinner, ...invalid }] }, 1), /待办/);
        const { id, awareIds, ...snapshot } = dinner;
        const bad = { ...dinner, viewerPlans: { B: { ...snapshot, ...invalid } } };
        assert.throws(() => validateTodo(bad), /待办/);
        assert.throws(() => roundTrip({ ...createEmptyMemoryData(), stateLedger: { characters, todosAndPromises: [bad] } }), /todosAndPromises/);
        assert.equal(todoForViewer(normalizeTodoList([bad])[0], 'B'), null);
    }
    assert.throws(() => applyTodoChanges([dinner], { todosAdd: [{ id: 'meal', counterpartyIds: ['A'] }] }, 2), /counterpartyIds/);
    assert.equal(sameTodoPlan(dinner, { ...dinner, counterpartyIds: ['D'] }), false);
    assert.equal(sameTodoPlan({ ...dinner, counterpartyIds: ['B','D'] }, { ...dinner, counterpartyIds: ['D','B'] }), true);
});
