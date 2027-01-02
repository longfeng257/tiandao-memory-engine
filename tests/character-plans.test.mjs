import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveEditFields, archiveRecordKey, changeArchiveRecord, locateArchiveRecord } from '../archive-records.js';
import { bindCharacterPlans, buildCharacterPlans } from '../character-plans.js';
import { applyTodoChanges, canCheckTodo, editTodo, expireTodosByStoryTime, isTodoActive, isTodoKnown, isTodoOverdue,
    mergeTodoList, normalizeTodoList, sameTodoPlan, setTodoCompletion, todoForViewer, todoStatus, validateTodo } from '../todo-memory.js';
import { applyStateChanges, buildInjectedMemoryPrompt, createEmptyMemoryData, getStateLedgerAtMessage,
    mergeStateLedger, recordStateLedger, rollbackLiveState, stampLatestL0StateSnapshot } from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const meeting = { id: 'meet', ownerId: '沈知微', participantIds: ['小满'], awareIds: ['阿宁'],
    kind: 'task', text: '商会普通周例会', time: '明天 09:00', routine: true };
const promise = { id: 'promise', ownerId: '小满', participantIds: ['阿宁'], kind: 'promise',
    text: '一起去游乐园', time: '2026.01.18 20:00', due: '当天闭园前' };
const characters = { 沈知微: { aliases: ['沈掌柜'] }, 小满: {}, 阿宁: {} };
const plan = (rows, name = '小满', round = 1) => buildCharacterPlans(rows, characters, name, false, round,
    { actions: (field, { note }) => '<button data-test="' + field + '-' + note.id + '">编辑</button>' });
const update = (ledger, changes, round) => applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes }, round);
function save(memory, round, changes) {
    const ledger = update(memory.stateLedger, changes, round);
    assert.ok(recordStateLedger(memory, { roundNumber: round, endMessageId: 2 * round - 1 }, ledger));
}
const reload = memory => parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'plans')), 'plans').memory;
const key = (memory, id) => archiveRecordKey('plans', 'todo', {
    note: memory.stateLedger.todosAndPromises.find(row => row.id === id) });
const edit = (memory, id, patch) => changeArchiveRecord(memory, 'plans', 'todo', key(memory, id), patch);

test('表单原样保存、改日期、修改内容、调整顺序不指定执行人，备份保留待定', () => {
    for (const patch of [{}, { time: '周五' }, { text: '签收' }, { people: '阿宁、小满' }]) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters = structuredClone(characters);
        save(memory, 1, { todosAdd: [{ id: 'group', text: '验货', participantIds: ['小满','阿宁'] }] });
        const target = locateArchiveRecord(memory, 'plans', 'todo', key(memory, 'group'), '阿宁');
        const form = Object.fromEntries(archiveEditFields(target).map(f => [f.name, f.initial]));
        edit(memory, 'group', { ...form, ...patch });
        stampLatestL0StateSnapshot(memory);
        const stored = reload(memory);
        const [row] = stored.stateLedger.todosAndPromises;
        assert.equal(row.ownerId, undefined);
        assert.deepEqual(new Set(row.participantIds), new Set(['小满','阿宁']));
        assert.match(buildInjectedMemoryPrompt(stored, [], '阿宁', { roleplayNames: ['阿宁'] }), /谁来做：未写明/);
    }
});

test('执行人可单独指定和清空，不能含多个姓名或丢掉所有人', () => {
    const assigned = editTodo(promise, { owner: '沈知微', people: '小满、沈知微、阿宁' }, 2);
    assert.equal(assigned.ownerId, '沈知微');
    assert.deepEqual(assigned.participantIds, ['小满','阿宁']);
    assert.equal(editTodo(assigned, { owner: '', people: '阿宁、小满' }, 3).ownerId, undefined);
    assert.throws(() => editTodo(assigned, { owner: '', people: '' }, 3), /至少保留/);
    assert.throws(() => editTodo(assigned, { owner: '阿宁、小满' }, 3), /一位/);
});

test('整组替换后新执行人未收到通知，主动补发可分别告知安排和结果', () => {
    const old = { ...promise, status: 'cancelled', statusAwareIds: ['小满'] };
    const next = editTodo(old, { owner: '沈知微', people: '' }, 2);
    assert.equal(todoForViewer(next, '沈知微'), null);
    assert.throws(() => editTodo(next, { noticeScope: 'plan', noticePeople: '小满' }, 3), /补通知/);
    const send = noticeScope => editTodo(next, { noticeScope, noticePeople: '沈知微' }, 3);
    assert.equal(todoStatus(todoForViewer(send('plan'), '沈知微')), 'pending');
    assert.equal(todoStatus(todoForViewer(send('result'), '沈知微')), 'cancelled');
    assert.equal(send('result').noticePeople, undefined);
    assert.equal(todoForViewer(next, '沈知微'), null);
});

test('共享结算后仅补安排，未收过安排的人看不到结果，原知情人仍保留结果', () => {
    const [pending] = applyTodoChanges([meeting], { todosAdd: [
        { id: meeting.id, participantIds: ['林舟', '小吴'], planAwareIds: ['沈知微'] },
    ] }, 2);
    for (const closed of [
        setTodoCompletion(pending, true, 3, '沈知微'),
        editTodo(pending, { status: 'cancelled', resultScope: 'all' }, 3),
        editTodo(pending, { status: 'missed', resultScope: 'all' }, 3),
    ]) {
        const status = todoStatus(closed);
        const patch = { noticeScope: 'plan', noticePeople: '林舟、沈知微、林舟' };
        const stored = reload({ ...createEmptyMemoryData(), stateLedger: {
            characters: { ...characters, 林舟: {}, 小吴: {} }, todosAndPromises: [editTodo(closed, patch, 4)],
        } });
        const [sent] = stored.stateLedger.todosAndPromises;
        assert.equal(todoForViewer(closed, '林舟'), null);
        assert.equal(todoStatus(sent), status);
        const visible = todoForViewer(sent, '林舟');
        assert.ok(sameTodoPlan(visible, closed));
        assert.equal(todoStatus(visible), 'pending');
        assert.equal(visible.completedRound, 0);
        assert.equal(visible.completedBy, '');
        assert.doesNotMatch(JSON.stringify(visible), /statusAwareIds|completedAt|viewerPlans|inferred|manual/);
        assert.equal(todoForViewer(sent, '小吴'), null);
        assert.match(reminder(stored, '林舟'), /商会普通周例会/);
        assert.equal(reminder(stored, '林舟', '小吴'), '');
        assert.equal(reminder(stored, '林舟', '沈知微'), '');
        for (const id of ['沈知微', '小满', '阿宁']) {
            assert.equal(todoStatus(todoForViewer(sent, id)), status);
            assert.ok(sameTodoPlan(todoForViewer(sent, id), todoForViewer(closed, id)));
        }
        assert.equal(plan([sent], '林舟').taskCount, 1);
        assert.doesNotMatch(plan([sent], '林舟').quickTasks, /data-todo-id=/);
        assert.throws(() => setTodoCompletion(sent, true, 4, '林舟'), /请刷新/);
        assert.deepEqual(editTodo(sent, patch, 5), sent);
        const result = editTodo(sent, { noticeScope: 'result', noticePeople: '林舟' }, 5);
        assert.equal(todoStatus(todoForViewer(result, '林舟')), status);
        assert.equal(result.completedRound, closed.completedRound);
        assert.equal(todoForViewer(result, '小吴'), null);
    }
});

test('已结束事项全量或增量只补安排时不会带出共享结果，明确先收到的结果仍然有效', () => {
    const closed = { ...meeting, completed: true, completedRound: 2, viewerPlans: { 小满: null } };
    for (const send of [
        (todo, patch) => applyTodoChanges([todo], { todosAdd: [{ id: todo.id, ...patch }] }, 3)[0],
        (todo, patch) => mergeTodoList([todo], [{ id: todo.id, text: todo.text, ...patch }], 3)[0],
    ]) {
        for (const repeat of [{ planAwareIds: [] }, { planAwareIds: ['沈知微'] }, { statusAwareIds: ['阿宁'] }]) {
            assert.deepEqual(send(closed, repeat), normalizeTodoList([closed])[0]);
        }
        const planOnly = send(closed, { planAwareIds: ['小满'] });
        assert.ok(sameTodoPlan(todoForViewer(planOnly, '小满'), closed));
        assert.equal(todoStatus(todoForViewer(planOnly, '小满')), 'pending');
        assert.equal(todoStatus(todoForViewer(planOnly, '阿宁')), 'completed');
        const informed = send(closed, { statusAwareIds: ['小满'] });
        assert.equal(todoForViewer(informed, '小满'), null);
        assert.equal(todoStatus(todoForViewer(send(informed, { planAwareIds: ['小满'] }), '小满')), 'completed');
        const both = send(closed, { planAwareIds: ['小满'], statusAwareIds: ['小满'] });
        assert.equal(todoStatus(todoForViewer(both, '小满')), 'completed');
    }
});

test('摘要文字跳转到同一条待办，标题与共享勾选分开', () => {
    const { tasks, quickTasks } = plan([meeting]);
    assert.match(quickTasks, /data-open-plan="meet"/);
    assert.match(tasks, /勾选会同步/);
    assert.doesNotMatch(tasks + quickTasks, /<label/);
});

test('待办与约定默认收起，短条目保留方向和时间，编辑、参与人明细在展开区，勾选独立', () => {
    const meal = { ...promise, text: '回来做饭', promiseType: 'unilateral', counterpartyIds: ['阿宁'], time: '五点' };
    const { tasks } = plan([meal, meeting], '阿宁');
    const row = tasks.split('data-plan-row="promise"')[1].split('</article>')[0];
    assert.match(row, /data-todo-id="promise"[\s\S]*<details [^>]*data-fold="plan:promise">/);
    assert.doesNotMatch(row, /<details[^>]*\bopen\b/);
    const [brief, detail] = row.split('</summary>');
    assert.match(brief, /<summary[\s\S]*小满 答应我[\s\S]*回来做饭[\s\S]*五点/);
    assert.doesNotMatch(brief, /sw-plan-facts|data-test="todo-|sw-plan-actions/);
    assert.match(detail, /sw-plan-facts[\s\S]*谁来做[\s\S]*答应谁[\s\S]*data-test="todo-promise"[\s\S]*<\/details>/);
    assert.match(plan([meeting]).tasks, /data-fold="plan:meet"><summary/);
});

test('从近况打开某一项会展开目标，即使该项之前被视角筛选隐藏', () => {
    const plans = bindCharacterPlans({ addEventListener() {} });
    const fold = { open: false };
    const row = { dataset: { planRole: '答应我的' }, hidden: true,
        querySelector: name => name === 'details' ? fold : null,
        closest: selector => ({ dataset: selector === '[data-plan-list]' ? { planList: 'promise' } : { planGroup: 'pending' } }) };
    const group = { dataset: { planGroup: 'pending' }, querySelectorAll: selector => selector === '[data-plan-row]' ? [row] : [] };
    const list = { dataset: { planList: 'promise' }, querySelectorAll: selector => selector === '[data-plan-group]' ? [group] : [] };
    const panel = { querySelectorAll: selector => selector === '[data-plan-list]' ? [list] : [] };
    plans.selectRow({ dataset: { ledgerCard: '阿宁' }, querySelector: () => panel }, row);
    assert.equal(row.hidden, false);
    assert.equal(fold.open, true);
});

test('待办误填新名字需明确确认，允许唯一别名、未建档旧参与人，确认不写入存档', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = structuredClone(characters);
    save(memory, 1, { todosAdd: [promise] });
    const before = structuredClone(memory);
    assert.throws(() => edit(memory, promise.id, { people: '小满满' }), /未找到人物档案.*任何人物卡/);
    assert.throws(() => edit(memory, promise.id, { people: '小满满', confirmUnlisted: ['小满'] }), /未找到人物档案/);
    assert.deepEqual(memory, before);
    edit(memory, promise.id, { people: '沈掌柜、阿宁' });
    assert.equal(memory.stateLedger.todosAndPromises[0].ownerId, '沈知微');
    edit(memory, promise.id, { people: '沈掌柜、北港货主', confirmUnlisted: ['北港货主'] });
    edit(memory, promise.id, { people: '沈知微、北港货主', text: '核查账目' });
    const [item] = memory.stateLedger.todosAndPromises;
    assert.deepEqual(item.participantIds, ['北港货主']);
    assert.equal(item.confirmUnlisted, undefined);
});

test('手改结果默认沿用部分知情名单，允许显式指定或告知全部，旧视角的摘要和列表均不能勾选', () => {
    const original = { ...promise, status: 'cancelled', statusAwareIds: ['小满'] };
    const updated = editTodo(original, { text: '北港接货', time: '周五', people: '小满、阿宁、沈知微' }, 3);
    const done = editTodo(updated, { status: 'completed' }, 4);
    const old = todoForViewer(done, '阿宁');
    assert.equal(todoStatus(old), 'pending');
    assert.equal(old.time, promise.time);
    assert.equal(todoForViewer(done, '沈知微'), null);
    for (const html of Object.values(plan([done], '阿宁')).filter(v => typeof v === 'string')) {
        assert.doesNotMatch(html, /data-todo-id=|北港接货|周五/);
    }
    for (const resultPeople of ['', '不在名单', '沈知微']) {
        assert.throws(() => editTodo(done, { status: 'missed', resultScope: 'selected', resultPeople }, 5), /参与人/);
    }
    for (const options of [{ resultScope: 'selected', resultPeople: '小满、阿宁' }, { resultScope: 'all' }]) {
        const revised = normalizeTodoList([editTodo(done, { status: 'missed', ...options }, 5)])[0];
        assert.equal(todoStatus(todoForViewer(revised, '阿宁')), 'missed');
        assert.equal(todoForViewer(revised, '阿宁').time, promise.time);
        assert.equal(todoForViewer(revised, '沈知微'), null);
        assert.equal(revised.resultScope, undefined);
    }
});

test('仅有已结束的事项时首次直接显示有内容的组，分类数字标明未完', () => {
    for (const status of ['completed', 'missed', 'cancelled']) {
        const { tasks } = plan([editTodo(promise, { status }, 1)]);
        assert.match(tasks, /data-plan-kind="promise" aria-pressed="true"[^>]*>约定<span>0<\/span><small>未完/);
        assert.ok(tasks.includes(`data-plan-group="${status}"><article data-plan-row="promise"`));
        assert.ok(tasks.includes(`data-plan-status="${status}" aria-pressed="true"`));
    }
    const { tasks } = plan([editTodo(meeting, { status: 'cancelled' }, 1), editTodo(promise, { status: 'completed' }, 1)]);
    assert.match(tasks, /data-plan-list="promise">/);
});

const reminder = (memory, ...roleplayNames) => buildInjectedMemoryPrompt(memory, [], '', { roleplayNames })
    .split('\n').filter(line => line.includes('📌')).join('');

test('手改部分知情的已结束事项时名单随安排保存，新参与人须先收到安排，备份及回滚不串人', () => {
    for (const status of ['completed', 'cancelled', 'missed']) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters = { ...structuredClone(characters), 林舟: { importance: 'core' } };
        const old = { ...promise, time: '周三', text: '南门接货', due: '' };
        save(memory, 1, { todosAdd: [old] });
        save(memory, 2, { todosAdd: [{ id: old.id, status, statusAwareIds: ['小满'] }] });
        const change = { status, people: '小满、阿宁、林舟', text: '北港提货', time: '周五' };
        changeArchiveRecord(memory, 'plans', 'todo', key(memory, old.id), change, [], undefined, '小满');
        assert.ok(stampLatestL0StateSnapshot(memory));
        const stored = reload(memory);
        const [row] = stored.stateLedger.todosAndPromises;
        assert.equal(todoStatus(todoForViewer(row, '小满')), status);
        assert.deepEqual(todoForViewer(row, '小满').participantIds, ['阿宁', '林舟']);
        assert.deepEqual(todoForViewer(row, '阿宁').participantIds, ['阿宁']);
        assert.equal(isTodoKnown(row, '林舟'), false);
        assert.equal(todoForViewer(row, '林舟'), null);
        assert.equal(plan([row], '林舟').taskCount, 0);
        assert.doesNotMatch(plan([row], '林舟').tasks, /北港|南门/);
        assert.doesNotMatch(plan([row], '阿宁').tasks, /北港|周五|林舟/);
        assert.match(reminder(stored, '阿宁'), /南门接货.*阿宁.*周三/);
        assert.doesNotMatch(reminder(stored, '阿宁'), /林舟|北港|周五/);
        assert.equal(reminder(stored, '阿宁', '林舟'), '');
        assert.equal(reminder(stored, '林舟'), '');
        assert.equal(reminder(stored, '小满'), '');
        save(stored, 3, { todosAdd: [{ id: old.id, status, statusAwareIds: ['林舟'] }] });
        assert.equal(todoForViewer(stored.stateLedger.todosAndPromises[0], '林舟'), null);
        save(stored, 4, { todosAdd: [{ id: old.id, planAwareIds: ['林舟'] }] });
        const notified = todoForViewer(stored.stateLedger.todosAndPromises[0], '林舟');
        assert.equal(todoStatus(notified), status);
        assert.equal(notified.text, '北港提货');
        const again = reload(stored);
        assert.ok(rollbackLiveState(again, 4));
        assert.deepEqual(again.stateLedger.todosAndPromises, [row]);
        assert.ok(rollbackLiveState(again, 2));
        assert.match(reminder(again, '小满', '阿宁'), /南门接货/);
        assert.deepEqual(again.stateLedger.todosAndPromises[0].participantIds, ['阿宁']);
    }
});

test('只改参与人也按通知名单隔离；全量、增量、别名和单独补通知一致', () => {
    for (const full of [true, false]) {
        let ledger = { characters: structuredClone(characters), todosAndPromises: [promise] };
        function write(patch, round) {
            const item = { id: promise.id, text: promise.text, ...patch };
            ledger = full ? mergeStateLedger(ledger, { todosAndPromises: [item] }, round)
                : update(ledger, { todosAdd: [item] }, round);
            return ledger.todosAndPromises[0];
        }
        const revised = write({ participantIds: ['沈掌柜'], planAwareIds: ['小满'] }, 2);
        const old = todoForViewer(revised, '阿宁');
        assert.equal(sameTodoPlan(old, revised), false);
        assert.equal(sameTodoPlan(old, structuredClone(old)), true);
        assert.equal(todoForViewer(revised, '沈知微'), null);
        assert.throws(() => setTodoCompletion(revised, true, 2, '阿宁'), /请刷新/);
        assert.equal(reminder({ stateLedger: ledger }, '小满', '阿宁'), '');
        assert.doesNotMatch(reminder({ stateLedger: ledger }, '阿宁'), /沈知微|沈掌柜/);
        const notified = write({ planAwareIds: ['沈掌柜'] }, 3);
        assert.equal(plan([notified], '沈知微').taskCount, 1);
        assert.match(reminder({ stateLedger: ledger }, '小满', '沈掌柜'), /阿宁、沈知微/);
        assert.equal(reminder({ stateLedger: ledger }, '小满', '阿宁'), '');
        assert.equal(write({ planAwareIds: ['阿宁'] }, 4).viewerPlans, undefined);
    }
});

test('显式通知新增人物可以区分只通知安排和同时通知结果，不会改变其他人的视角', () => {
    const original = { ...promise, status: 'cancelled', statusAwareIds: ['小满'] };
    const patch = { people: '小满、阿宁、沈知微', text: '北港提货' };
    for (const newNotice of ['none', 'plan', 'result']) {
        const row = editTodo(original, { ...patch, newNotice }, 3);
        const visible = todoForViewer(row, '沈知微');
        if (newNotice === 'none') assert.equal(visible, null);
        else {
            assert.equal(visible.text, patch.text);
            assert.equal(todoStatus(visible), newNotice === 'result' ? 'cancelled' : 'pending');
        }
        assert.equal(row.newNotice, undefined);
        assert.deepEqual(todoForViewer(row, '阿宁').participantIds, ['阿宁']);
        assert.equal(todoForViewer(row, '阿宁').text, promise.text);
    }
});

test('旧档没有单存名单时，第一次更换执行人和参与人之前保留当时的名单', () => {
    const legacy = { ...promise, status: 'missed', statusAwareIds: ['小满'],
        viewerPlans: { 阿宁: { text: '旧约定' } } };
    const [stored] = normalizeTodoList([legacy]);
    assert.deepEqual(stored.viewerPlans, legacy.viewerPlans);
    const edited = editTodo(stored, { people: '沈知微、阿宁' }, 4);
    const view = todoForViewer(edited, '阿宁');
    assert.deepEqual([view.ownerId, view.participantIds, view.text], ['小满', ['阿宁'], '旧约定']);
    assert.equal(todoForViewer(edited, '沈知微'), null);
    assert.throws(() => validateTodo({ ...edited, viewerPlans: { 阿宁: { text: '旧约定', participantIds: [null] } } }), /participantIds/);
    assert.throws(() => validateTodo({ ...edited, viewerPlans: { 不相关的人: null } }), /viewerPlans/);
});

test('摘要和列表共享一次勾选，换人可撤销，旁听者只有知情权', () => {
    const [before] = normalizeTodoList([meeting]);
    const done = setTodoCompletion(before, true, 1);
    for (const id of ['小满', '沈知微']) {
        assert.equal(plan([before], id).taskCount, 1);
        const checked = plan([done], id);
        assert.equal(checked.taskCount, 0);
        for (const html of [checked.quickTasks, checked.tasks]) assert.match(html, /data-todo-id="meet" checked/);
        assert.equal(plan([done], id, 2).quickTasks, '');
        assert.match(plan([done], id, 2).tasks, /已完成<span>1/);
        const restored = plan([setTodoCompletion(done, false, 1)], id);
        assert.equal(restored.taskCount, 1);
        assert.doesNotMatch(restored.quickTasks, / checked/);
    }
    assert.doesNotMatch(plan([before], '阿宁').tasks, /商会/);
    assert.equal(todoForViewer(before, '阿宁').id, meeting.id);
    assert.equal(todoForViewer(before, '其他人'), null);
});

test('待办和约定单列本人已知的未完成数，忽略仅旁听和已知结束的事项', () => {
    const rows = applyTodoChanges([meeting, promise, { ...promise, id: 'reserve', permanent: true, due: '' },
        { ...meeting, id: 'other', participantIds: [], awareIds: ['小满'] }], { todosAdd: [
        { id: meeting.id, status: 'cancelled', statusAwareIds: ['沈知微'] },
    ] }, 2);
    const xiaoman = plan(rows);
    assert.equal(xiaoman.taskCount, 3);
    assert.match(xiaoman.tasks, /aria-label="待办，1 项未完成"[^>]*>待办<span>1</);
    assert.match(xiaoman.tasks, /aria-label="约定，2 项未完成"[^>]*>约定<span>2</);
    assert.doesNotMatch(xiaoman.tasks, /data-plan-row="other"/);
    const shen = plan(rows, '沈知微');
    assert.equal(shen.taskCount, 1);
    assert.match(shen.tasks, /待办<span>1</);
    assert.match(shen.tasks, /约定<span>0</);
});

test('侧栏先打开未完成事项，若只剩本轮完成的约定，跳到该约定所在组', () => {
    const listeners = {};
    bindCharacterPlans({ addEventListener(type, fn) { listeners[type] = fn; } });
    const groups = ['pending', 'completed'].map(planGroup => ({ dataset: { planGroup } }));
    const lists = ['task', 'promise'].map(planList => ({ dataset: { planList },
        querySelectorAll: selector => selector === '[data-plan-group]' ? groups : [] }));
    const panel = { querySelectorAll: selector => selector === '[data-plan-list]' ? lists : [] };
    const row = (planRow, kind, status) => ({ dataset: { planRow },
        closest: selector => selector === '[data-plan-list]' ? lists[kind] : groups[status] });
    const recent = row('promise', 1, 1), old = row('old', 0, 1);
    let pending = row('pending', 0, 0);
    const card = { dataset: { ledgerCard: '小满' }, querySelectorAll: () => [old, recent],
        querySelector: selector => ({ '.sw-plans': panel, '[data-plan-summary]': { dataset: { planSummary: 'promise' } },
            '[data-plan-group=pending] [data-plan-row]': pending })[selector] };
    const button = { dataset: { castOpen: 'tasks' }, closest: selector => selector === '[data-ledger-card]' ? card : null };
    const shortcut = () => {
        listeners.click({ target: { closest: () => button } });
        return [lists.find(item => !item.hidden).dataset.planList, groups.find(item => !item.hidden).dataset.planGroup];
    };
    assert.deepEqual(shortcut(), ['task', 'pending']);
    pending = null;
    assert.deepEqual(shortcut(), ['promise', 'completed']);
});

test('两种事项各有四组，永久约定、失约、取消只有编辑删除，永久在全部状态均不可勾选', () => {
    for (const status of ['pending', 'completed', 'cancelled', 'missed']) {
        const permanent = editTodo(promise, { permanent: 'yes', status }, 2);
        assert.equal(todoStatus(permanent), status);
        assert.equal(canCheckTodo(permanent), false);
        assert.throws(() => setTodoCompletion(permanent, true, 2), /永久约定/);
        const { quickTasks, tasks } = plan([permanent], '小满', 2);
        assert.equal((tasks.match(/data-plan-group=/g) || []).length, 8);
        assert.match(tasks, /永久约定/);
        assert.match(tasks, /data-test="todo-promise"/);
        assert.doesNotMatch(tasks + quickTasks, /checkbox|闭园/);
        if (['missed', 'cancelled'].includes(status)) {
            const closed = plan([editTodo(promise, { status }, 2)]);
            assert.doesNotMatch(closed.tasks, /checkbox/);
            assert.equal(closed.taskCount, 0);
        }
    }
});

test('共用编辑器能改参与者、类别、期限、状态，复用唯一人物键，取消不改账本', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = structuredClone(characters);
    save(memory, 1, { todosAdd: [meeting, promise] });
    const old = key(memory, promise.id);
    const before = structuredClone(memory);
    const fields = archiveEditFields(locateArchiveRecord(memory, 'plans', 'todo', old));
    assert.deepEqual(fields.map(field => field.name), ['kind', 'status', 'time', 'due', 'promiseType', 'owner', 'counterparties', 'people', 'permanent', 'text']);
    assert.throws(() => edit(memory, promise.id, { people: '、' }), /有效的人物/);
    assert.throws(() => edit(memory, promise.id, { due: '永久', permanent: 'no' }), /永久/);
    assert.deepEqual(memory, before);
    edit(memory, promise.id, { people: '沈掌柜、沈知微、阿宁', kind: 'task', permanent: 'no', status: 'missed',
        time: '第9天', due: '第10天', text: '出席商会年会' });
    const updated = memory.stateLedger.todosAndPromises[1];
    assert.deepEqual([updated.ownerId, updated.participantIds, updated.kind, updated.time, updated.due, updated.status],
        ['沈知微', ['阿宁'], 'task', '第9天', '第10天', 'missed']);
    assert.doesNotMatch(plan([updated]).tasks, /商会年会/);
    assert.match(plan([updated], '阿宁').tasks, /商会年会/);
    assert.throws(() => changeArchiveRecord(memory, 'plans', 'todo', old, null), /已变更/);
    edit(memory, promise.id, { status: 'completed' });
    assert.equal(memory.stateLedger.todosAndPromises[1].completedRound, 1);
    assert.equal(memory.stateLedger.todosAndPromises[1].completedBy, 'player');
});

test('删除标记随快照和备份回滚，重整旧轮不复活，后来另约仍可收录', () => {
    const memory = createEmptyMemoryData();
    save(memory, 1, { todosAdd: [meeting, promise] });
    save(memory, 2, {});
    edit(memory, promise.id, null);
    assert.ok(stampLatestL0StateSnapshot(memory));
    const restored = reload(memory);
    const current = getStateLedgerAtMessage(restored, 3).ledger;
    assert.equal(current.deletedTodos.length, 1);
    assert.doesNotMatch(JSON.stringify(current.deletedTodos), /游乐园|小满/);
    for (const replay of [promise, { ...promise, id: '' }]) {
        const full = mergeStateLedger(current, { todosAndPromises: [replay] }, 2);
        const delta = update(current, { todosAdd: [replay] }, 2);
        for (const ledger of [full, delta]) assert.deepEqual(ledger.todosAndPromises.map(row => row.id), [meeting.id]);
    }
    const fresh = update(current, { todosAdd: [{ ...promise, id: '', time: '2026.01.25' }] }, 3);
    assert.equal(fresh.todosAndPromises.length, 2);
    assert.ok(rollbackLiveState(restored, 2));
    assert.equal(restored.stateLedger.todosAndPromises.length, 2);
    assert.equal(restored.stateLedger.deletedTodos, undefined);
});

test('同一天聊多轮再跳一周，例会原条完成，选择、模糊日期、手动更正及永久承诺保留', () => {
    const memory = createEmptyMemoryData();
    const choices = [{ ...meeting, id: 'choice', text: '会上决定是否签署合伙协议' },
        { ...meeting, id: 'unknown', text: '参加晨会', time: '下个月' },
        { ...promise, id: 'lifelong', text: '永久保密', permanent: true, due: '' }];
    save(memory, 1, { time: '2026.01.12', todosAdd: [meeting, ...choices] });
    save(memory, 2, {});
    save(memory, 3, { time: '2026.01.19' });
    const rows = memory.stateLedger.todosAndPromises;
    assert.deepEqual(rows.map(todoStatus), ['completed', 'pending', 'pending', 'pending']);
    assert.equal(rows[0].inferred, true);
    assert.equal(rows[0].completedAt, undefined);
    assert.equal(rows[0].completedRound, 3);
    assert.ok(isTodoOverdue(rows[1], memory.stateLedger.time));
    assert.match(plan(rows).tasks, /跳时默认完成/);
    const undone = setTodoCompletion(rows[0], false, 3);
    assert.ok(isTodoActive(expireTodosByStoryTime([undone], '2026.01.19', '2026.01.12', 4)[0]));
    save(memory, 4, { todosCancel: [meeting.id] });
    const restored = reload(memory);
    assert.equal(restored.stateLedger.todosAndPromises.length, 4);
    const corrected = restored.stateLedger.todosAndPromises[0];
    assert.equal(todoStatus(corrected), 'cancelled');
    assert.equal(corrected.inferred, undefined);
    assert.ok(rollbackLiveState(restored, 6));
    assert.deepEqual(restored.stateLedger.todosAndPromises, rows);
    assert.ok(rollbackLiveState(restored, 4));
    assert.ok(restored.stateLedger.todosAndPromises.every(isTodoActive));
});

test('真实取消只通知已知者，查档和演绎一致，后续通知与重复整理都不复制原条', () => {
    const ledger = { time: '第1天', characters, todosAndPromises: [meeting] };
    for (const full of [false, true]) {
        const close = (base, who, round) => {
            const item = { id: meeting.id, status: 'cancelled', statusAwareIds: [who] };
            return full ? mergeStateLedger(base, { todosAndPromises: [{ text: meeting.text, ...item }] }, round)
                : update(base, { todosAdd: [item] }, round);
        };
        const first = close(ledger, '沈知微', 2);
        const rows = first.todosAndPromises;
        assert.equal(plan(rows, '沈知微').taskCount, 0);
        assert.equal(plan(rows, '小满').taskCount, 1);
        const prompt = name => buildInjectedMemoryPrompt({ stateLedger: first }, [], '沈知微', { roleplayNames: [name] });
        assert.doesNotMatch(prompt('沈知微'), /商会普通周例会/);
        assert.match(prompt('小满'), /商会普通周例会/);
        assert.doesNotMatch(prompt('小满'), /已取消/);
        const notified = close(close(first, '小满', 3), '小满', 3).todosAndPromises;
        assert.equal(notified.length, 1);
        assert.deepEqual(notified[0].statusAwareIds, ['沈知微', '小满']);
        assert.equal(plan(notified, '小满').taskCount, 0);
        assert.equal(todoStatus(todoForViewer(notified[0], '阿宁')), 'pending');
    }
});

test('同名不同时间或参与人不串单，同一 ID 改期只改原条', () => {
    const seed = [meeting, { ...meeting, id: '', time: '第9天' }, { ...meeting, id: '', participantIds: ['阿宁'] }];
    const moved = { ...meeting, time: '第5天' };
    for (const apply of [(rows, items) => applyTodoChanges(rows, { todosAdd: items }, 1),
        (rows, items) => mergeTodoList(rows, items, 1)]) {
        const rows = apply([], seed);
        assert.equal(rows.length, 3);
        assert.deepEqual(apply(rows, seed), rows);
        const revised = apply(rows, [moved]);
        assert.equal(revised.length, 3);
        assert.equal(revised[0].time, moved.time);
        assert.deepEqual(revised.slice(1), rows.slice(1));
        revised.forEach(validateTodo);
    }
});

test('跨轮改到明日以改期当天为准，重整不推迟，跳时后按新日期结算', () => {
    for (const full of [false, true]) {
        const advance = (ledger, round, time, ...items) => full
            ? mergeStateLedger(ledger, { time, todosAndPromises: items }, round)
            : update(ledger, { time, todosAdd: items }, round);
        let ledger = advance({ characters }, 1, '2026.01.12', { ...meeting, time: '2026.01.21 09:00' });
        ledger = advance(ledger, 2, '2026.01.13');
        const moved = { id: meeting.id, text: meeting.text, time: '明日 11:00' };
        ledger = advance(ledger, 3, '2026.01.14', moved);
        assert.equal(ledger.todosAndPromises[0].timeBase, '2026.01.14');
        assert.equal(ledger.todosAndPromises[0].sourceRound, 1);
        ledger = advance(ledger, 4, '2026.01.15 10:00', moved);
        assert.equal(ledger.todosAndPromises[0].timeBase, '2026.01.14');
        assert.equal(todoStatus(ledger.todosAndPromises[0]), 'pending');
        ledger = advance(ledger, 5, '2026.01.22');
        assert.equal(ledger.todosAndPromises.length, 1);
        assert.equal(ledger.todosAndPromises[0].inferred, true);
    }
});

test('未获知结算时只读原安排，勾选不能覆盖另一人已知的结果', () => {
    for (const status of ['cancelled', 'missed', 'completed']) {
        const [record] = applyTodoChanges([meeting], { todosAdd: [
            { id: meeting.id, status, statusAwareIds: ['沈知微'] },
        ] }, 2);
        const prior = structuredClone(record);
        const visible = todoForViewer(record, '小满');
        assert.equal(todoStatus(visible), 'pending');
        assert.equal(canCheckTodo(visible), true);
        assert.throws(() => setTodoCompletion(record, true, 3, '小满'), /请刷新/);
        assert.throws(() => setTodoCompletion(visible, true, 3), /请刷新/);
        assert.deepEqual(record, prior);
        assert.equal(todoStatus(todoForViewer(record, '沈知微')), status);
    }
});

test('打开档案编辑器和最终写入都校验待办结算视角，未获知者不能修改或删除共享记录', () => {
    for (const status of ['cancelled', 'missed', 'completed']) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.todosAndPromises = applyTodoChanges([meeting], { todosAdd: [
            { id: meeting.id, status, statusAwareIds: ['沈知微'] },
        ] }, 2);
        const recordKey = key(memory, meeting.id), before = structuredClone(memory.stateLedger);
        const write = (viewer, patch) => changeArchiveRecord(memory, 'plans', 'todo', recordKey, patch, [], undefined, viewer);
        for (const viewer of ['小满', '陌生人']) {
            assert.throws(() => locateArchiveRecord(memory, 'plans', 'todo', recordKey, viewer), /无法从当前视角修改/);
            for (const patch of [null, { text: '取消商会' }, { status: 'pending' }]) {
                assert.throws(() => write(viewer, patch), /无法从当前视角修改/);
            }
        }
        assert.deepEqual(memory.stateLedger, before);
        write('沈知微', { text: '商会会议', status });
        const [current] = memory.stateLedger.todosAndPromises;
        assert.equal(current.text, '商会会议');
        assert.equal(todoStatus(current), status);
        assert.equal(todoStatus(todoForViewer(current, '小满')), 'pending');
    }
});

test('部分人获知取消时，返回的结算文案和日期不能替换共享的原安排', () => {
    const original = { ...meeting, time: '第5天', due: '第6天' };
    const before = { time: '第1天', characters, todosAndPromises: [original] };
    const item = { id: meeting.id, text: '已取消商会例会', time: '第2天', due: '取消通知已发', statusAwareIds: ['沈知微'] };
    const closed = { ...item, status: 'cancelled' };
    for (const ledger of [
        update(before, { todosAdd: [closed] }, 2),
        update(before, { todosAdd: [item], todosCancel: [item.id] }, 2),
        mergeStateLedger(before, { todosAndPromises: [closed] }, 2),
    ]) {
        const rows = ledger.todosAndPromises;
        assert.equal(todoStatus(todoForViewer(rows[0], '沈知微')), 'cancelled');
        assert.equal(plan(rows, '小满').taskCount, 1);
        const prompt = buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '沈知微', { roleplayNames: ['小满'] });
        for (const text of [plan(rows, '小满').quickTasks, prompt]) {
            assert.match(text, /商会普通周例会/);
            assert.match(text, /第5天/);
            assert.match(text, /第6天/);
            assert.doesNotMatch(text, /取消|第2天/);
        }
    }
});

test('全量与增量按唯一别名投递改期通知，重放和补通知不改变相对日期的起点', () => {
    for (const full of [true, false]) {
        const write = (ledger, item, round) => full
            ? mergeStateLedger(ledger, { time: '第' + round + '天', todosAndPromises: [item] }, round)
            : update(ledger, { time: '第' + round + '天', todosAdd: [item] }, round);
        const first = write({ characters }, meeting, 1);
        const movement = { id: meeting.id, text: meeting.text, time: '明天 16:00', planAwareIds: ['沈掌柜'] };
        const second = write(first, movement, 2);
        const repeat = write(second, movement, 3);
        const [item] = repeat.todosAndPromises;
        assert.equal(item.planAwareIds, undefined);
        assert.equal(todoForViewer(item, '沈知微').time, movement.time);
        assert.equal(todoForViewer(item, '沈知微').timeBase, '第2天');
        assert.equal(todoForViewer(item, '小满').timeBase, '第1天');
        const [last] = write(repeat, { id: meeting.id, text: meeting.text, planAwareIds: ['小满'] }, 4).todosAndPromises;
        assert.equal(todoForViewer(last, '小满').timeBase, '第2天');
        assert.equal(todoForViewer(last, '阿宁').timeBase, '第1天');
    }
});

test('改期仅对已通知者可见，连续改期分别保留每人最后获知版本', () => {
    const original = { ...promise, ownerId: '小满', participantIds: ['阿宁'], awareIds: ['沈知微'],
        time: '第5天 20:00', due: '第5天闭园前' };
    let rows = applyTodoChanges([], { todosAdd: [original] }, 1);
    rows = applyTodoChanges(rows, { todosAdd: [{ id: original.id, time: '第6天 20:00', due: '第6天闭园前',
        planAwareIds: ['小满'] }] }, 2);
    assert.deepEqual(['小满', '阿宁', '沈知微'].map(id => todoForViewer(rows[0], id).time),
        ['第6天 20:00', '第5天 20:00', '第5天 20:00']);

    rows = applyTodoChanges(rows, { todosAdd: [{ id: original.id, time: '第7天 20:00', due: '第7天闭园前',
        planAwareIds: ['阿宁'] }] }, 3);
    assert.deepEqual(['小满', '阿宁', '沈知微'].map(id => todoForViewer(rows[0], id).time),
        ['第6天 20:00', '第7天 20:00', '第5天 20:00']);
    assert.equal(rows[0].time, '第7天 20:00');
    assert.deepEqual(todoForViewer(rows[0], '沈知微').due, '第5天闭园前');
});

test('补通知清除对应人物的旧安排快照，其他人物仍只见旧版本且归档 UI 使用个人版本', () => {
    const original = { ...promise, ownerId: '小满', participantIds: ['阿宁'] };
    let [row] = applyTodoChanges([], { todosAdd: [original] }, 1);
    [row] = applyTodoChanges([row], { todosAdd: [{ id: row.id, time: '第6天 20:00', planAwareIds: ['小满'] }] }, 2);
    [row] = applyTodoChanges([row], { todosAdd: [{ id: row.id, planAwareIds: ['阿宁'] }] }, 3);
    assert.equal(todoForViewer(row, '小满').time, '第6天 20:00');
    assert.equal(todoForViewer(row, '阿宁').time, '第6天 20:00');
    assert.equal(row.time, '第6天 20:00');

    [row] = applyTodoChanges([row], { todosAdd: [{ id: row.id, time: '第8天 20:00', planAwareIds: ['小满'] }] }, 4);
    const shown = buildCharacterPlans([row], characters, '阿宁', false, 4, {
        actions(field, record) {
            assert.equal(record.viewerId, '阿宁');
            assert.equal(archiveRecordKey('plans', field, record), archiveRecordKey('plans', field, { note: row }));
            return '<button>编辑' + record.note.time + '</button>';
        },
    });
    assert.match(shown.tasks, /第6天 20:00/);
    assert.match(shown.tasks, /编辑第6天 20:00/);
    assert.doesNotMatch(shown.tasks, /第8天 20:00/);
    assert.equal(todoForViewer(row, '小满').time, '第8天 20:00');
    assert.equal(todoForViewer(row, '阿宁').time, '第6天 20:00');
});

test('部分改期后部分获知结算不泄露新日程，重复结算与备份往返保留各自版本', () => {
    const original = { ...promise, ownerId: '小满', participantIds: ['阿宁'], awareIds: ['沈知微'],
        time: '第5天 20:00', due: '第5天闭园前' };
    let ledger = update({ characters }, { todosAdd: [original] }, 1);
    ledger = update(ledger, { todosAdd: [{ id: original.id, time: '第6天 20:00', due: '第6天闭园前',
        planAwareIds: ['小满'] }] }, 2);
    ledger = update(ledger, { todosAdd: [{ id: original.id, status: 'cancelled', statusAwareIds: ['小满'] }] }, 3);
    assert.deepEqual(['小满', '阿宁', '沈知微'].map(id => todoForViewer(ledger.todosAndPromises[0], id).time),
        ['第6天 20:00', '第5天 20:00', '第5天 20:00']);
    assert.deepEqual(['小满', '阿宁', '沈知微'].map(id => todoStatus(todoForViewer(ledger.todosAndPromises[0], id))),
        ['cancelled', 'pending', 'pending']);
    const repeated = update(ledger, { todosAdd: [{ id: original.id, status: 'cancelled', statusAwareIds: ['小满'] }] }, 4);
    assert.deepEqual(repeated.todosAndPromises[0].viewerPlans, ledger.todosAndPromises[0].viewerPlans);
    const restored = reload({ ...createEmptyMemoryData(), stateLedger: repeated });
    assert.deepEqual(['小满', '阿宁', '沈知微'].map(id => todoForViewer(restored.stateLedger.todosAndPromises[0], id).time),
        ['第6天 20:00', '第5天 20:00', '第5天 20:00']);
});

test('同轮改期和结算各用自己的通知名单，全员获知结算也不能透出新约定', () => {
    const initial = { characters, todosAndPromises: [meeting] };
    const revised = { id: meeting.id, text: '北门集合', time: '第6天 10:00', planAwareIds: ['沈知微'] };
    for (const everyone of [false, true]) {
        const item = everyone ? revised : { ...revised, statusAwareIds: ['小满'] };
        const closed = { ...item, status: 'cancelled' };
        for (const ledger of [
            update(initial, { todosAdd: [closed] }, 2),
            update(initial, { todosAdd: [item], todosCancel: [item.id] }, 2),
            mergeStateLedger(initial, { todosAndPromises: [closed] }, 2),
        ]) {
            const [row] = ledger.todosAndPromises;
            const versions = ['沈知微', '小满', '阿宁'].map(id => todoForViewer(row, id));
            assert.deepEqual(versions.map(todo => todo.text), [revised.text, meeting.text, meeting.text]);
            assert.deepEqual(versions.map(todo => todo.time), [revised.time, meeting.time, meeting.time]);
            assert.deepEqual(versions.map(todoStatus), everyone
                ? ['cancelled', 'cancelled', 'cancelled'] : ['pending', 'cancelled', 'pending']);
        }
    }
});

test('完整和增量兼容旧版改期知情字段，文本、相对日期和期限按各人所知显示', () => {
    const changed = { id: meeting.id, text: '港口茶舍例会', time: '明天 14:00', due: '第6天', status: 'pending',
        statusAwareIds: ['沈知微'] };
    for (const full of [false, true]) {
        const advance = (before, round, time, item) => full
            ? mergeStateLedger(before, { time, todosAndPromises: [item] }, round)
            : update(before, { time, todosAdd: [item] }, round);
        const first = advance({ characters }, 1, '第1天', meeting);
        const revised = advance(first, 2, '第2天', changed);
        const [record] = revised.todosAndPromises;
        const old = todoForViewer(record, '小满');
        const current = todoForViewer(record, '沈知微');
        assert.ok(sameTodoPlan(old, first.todosAndPromises[0]));
        assert.ok(sameTodoPlan(current, record));
        assert.equal(current.timeBase, '第2天');
        assert.equal(old.timeBase, '第1天');
        assert.equal(record.statusAwareIds, undefined);
        assert.equal(record.planAwareIds, undefined);
        assert.doesNotMatch(JSON.stringify([old, current]), /viewerPlans/);
        assert.throws(() => setTodoCompletion(record, true, 3, '小满'), /请刷新/);
        assert.ok(setTodoCompletion(record, true, 3, '沈知微').completed);
        assert.throws(() => editTodo(old, { text: '覆盖' }, 3), /请刷新/);
        const prompt = name => buildInjectedMemoryPrompt({ stateLedger: revised }, [], '沈知微', { roleplayNames: [name] });
        for (const content of [prompt('小满'), prompt('阿宁'), plan([record]).quickTasks, plan([record]).tasks]) {
            assert.match(content, /商会普通周例会/);
            assert.match(content, /09:00/);
            assert.doesNotMatch(content, /港口|14:00|第6天/);
        }
        assert.match(prompt('沈知微'), /港口茶舍例会/);
        const together = (...roleplayNames) => buildInjectedMemoryPrompt({ stateLedger: revised }, [], '沈知微', { roleplayNames });
        assert.match(together('小满', '阿宁'), /商会普通周例会/);
        assert.doesNotMatch(together('小满', '沈知微'), /商会普通周例会|港口茶舍例会/);
        assert.deepEqual(advance(revised, 3, '第3天', changed).todosAndPromises, revised.todosAndPromises);
        const replay = { ...changed };
        delete replay.statusAwareIds;
        assert.deepEqual(advance(revised, 3, '第3天', replay).todosAndPromises, revised.todosAndPromises);
        const [all] = advance(revised, 4, '第3天', { ...replay, text: '全员改在北门集合', time: '第9天' }).todosAndPromises;
        assert.equal(all.viewerPlans, undefined);
        assert.equal(todoForViewer(all, '小满').text, '全员改在北门集合');
    }
});

test('获知安排和收到结算独立，重复通知不会恢复已结算项，回滚保留各人的版本', () => {
    for (const status of ['completed', 'cancelled', 'missed']) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters = structuredClone(characters);
        save(memory, 1, { todosAdd: [meeting] });
        save(memory, 2, { todosAdd: [{ id: meeting.id, text: '码头见面', planAwareIds: ['沈知微'] }] });
        const notify = { id: meeting.id, status, statusAwareIds: ['小满'] };
        save(memory, 3, { todosAdd: [notify] });
        const stored = reload(memory);
        const [closed] = stored.stateLedger.todosAndPromises;
        assert.equal(todoStatus(todoForViewer(closed, '沈知微')), 'pending');
        assert.equal(todoStatus(todoForViewer(closed, '小满')), status);
        assert.equal(todoForViewer(closed, '小满').text, meeting.text);
        assert.equal(todoForViewer(closed, '沈知微').text, '码头见面');
        const followUp = { id: meeting.id, planAwareIds: ['小满'] };
        save(stored, 4, { todosAdd: [followUp, notify, followUp] });
        const [notified] = stored.stateLedger.todosAndPromises;
        assert.equal(todoStatus(notified), status);
        assert.equal(notified.completedRound, closed.completedRound);
        assert.equal(todoForViewer(notified, '小满').text, '码头见面');
        assert.equal(todoForViewer(notified, '阿宁').text, meeting.text);
        assert.equal(todoStatus(todoForViewer(notified, '阿宁')), 'pending');
        const restored = reload(stored);
        assert.ok(rollbackLiveState(restored, 6));
        assert.deepEqual(restored.stateLedger.todosAndPromises, [closed]);
        assert.ok(rollbackLiveState(restored, 4));
        const [pending] = restored.stateLedger.todosAndPromises;
        assert.equal(todoStatus(pending), 'pending');
        assert.equal(todoForViewer(pending, '小满').text, meeting.text);
        assert.equal(todoForViewer(pending, '沈知微').text, '码头见面');
    }
});

test('个人旧安排仅从存档读取，模型不能伪造，旧版本也不能嵌套状态或其他人的安排', () => {
    const fake = { ...meeting, viewerPlans: { 小满: { text: '伪造的旧版本' } } };
    assert.throws(() => applyTodoChanges([meeting], { todosAdd: [fake] }, 2), /viewerPlans/);
    assert.throws(() => validateTodo(fake, { fromModel: true }), /viewerPlans/);
    assert.equal(mergeTodoList([meeting], [fake], 2)[0].viewerPlans, undefined);
    for (const invalid of [{ 小满: { text: '旧版本', completed: true } }, { 小满: fake },
        { 丁: { text: '旧版本' } }, { 小满: { text: '旧版本', time: 123 } }]) {
        assert.throws(() => validateTodo({ ...meeting, viewerPlans: invalid }), /待办/);
    }
    for (const invalid of ['小满', ['__proto__'], [null]]) {
        assert.throws(() => applyTodoChanges([meeting], { todosAdd: [{ id: meeting.id, planAwareIds: invalid }] }, 2), /planAwareIds/);
    }
});

test('只改内容并提交空期限，仍保留原有相对日期的参照日', () => {
    const [original] = expireTodosByStoryTime([{ ...meeting, sourceRound: 1 }], '第1天', '', 1);
    const next = editTodo(original, { text: '商会财务例会', time: original.time, due: '' }, 4, undefined, '第5天');
    assert.equal(next.timeBase, '第1天');
    assert.ok(isTodoOverdue(next, '第5天'));
});

test('相对日期和点分日期过期后，关键决定保留未完成，人物页与演绎都提示核实', () => {
    for (const time of ['明天 09:00', '2026.01.13 09:00']) {
        const planItem = { ...meeting, time, text: '在周例会上决定是否退出车队', routine: false };
        const before = update({ characters }, { time: '2026.01.12', todosAdd: [planItem] }, 1);
        const after = update(before, { time: '2026.01.19' }, 2);
        const prompt = ledger => buildInjectedMemoryPrompt({ stateLedger: ledger }, [], '沈知微', { roleplayNames: ['小满'] });
        assert.doesNotMatch(prompt(before), /仅核实结果/);
        assert.equal(todoStatus(after.todosAndPromises[0]), 'pending');
        assert.match(planForTime(after), /结果待确认/);
        assert.match(prompt(after), /仅核实结果/);
    }
    function planForTime(ledger) {
        return buildCharacterPlans(ledger.todosAndPromises, characters, '小满', false, 2, { storyTime: ledger.time }).tasks;
    }
});
