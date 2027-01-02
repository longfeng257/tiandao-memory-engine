import { TODO_KINDS, TODO_STATES, canCheckTodo, describeTodo, isTodoActive, isTodoInvolved, isTodoOverdue,
    sameTodoView, todoForViewer, todoKind, todoStatus } from './todo-memory.js';

const html = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function check(todo, busy, direction) {
    const label = (todo.completed ? '撤销完成' : '完成') + [direction, todo.text, '同步给已收到安排的人'].filter(Boolean).join('，');
    return `<input type="checkbox" class="tiandao-todo-check" data-todo-id="${html(todo.id)}"${todo.completed ? ' checked' : ''}${busy ? ' disabled' : ''} aria-label="${html(label)}">`;
}

// 近况和收起的条目共用短标题。日期、原文和长人名只在样式层截短，展开后可读全。
function brief(todo, division, readonly, note = '') {
    const { perspective, direction, namedDirection, caption } = division;
    const time = todo.time && !todo.text.includes(todo.time) ? todo.time : '';
    const detail = [readonly && '此视角只读', note, todo.permanent ? '永久约定' : time,
        todo.due && todo.due !== todo.time && todo.due, direction ? namedDirection : caption].filter(Boolean).join(' · ');
    return `<span class="sw-plan-brief"><span class="sw-plan-line"><b class="sw-plan-role">${html(perspective)}</b> ${html(todo.text)}</span>
        ${detail ? '<small class="sw-plan-meta">' + html(detail) + '</small>' : ''}</span>`;
}

function quick({ todo, source, division }, busy, icon) {
    const readonly = !sameTodoView(todo, source);
    const checkable = !readonly && canCheckTodo(todo);
    return `<div class="sw-cast-task sw-quick${todo.completed ? ' tiandao-todo-done' : ''}" data-plan-summary="${html(todo.id)}">
        ${checkable ? check(todo, busy, division.direction) : icon('link')}<button type="button" class="tiandao-todo-text" data-open-plan="${html(todo.id)}">
            ${brief(todo, division, readonly)}${icon('chevron-right')}</button></div>`;
}

function planRow({ todo, source, viewerId, division }, memoryBusy, { actions, icon, storyTime }) {
    const { role, direction, namedDirection, owner, target, participants } = division;
    const promise = todoKind(todo) === 'promise';
    const shared = todo.promiseType === 'joint' || (todo.promiseType === 'mutual' && direction);
    const facts = [['时间', todo.time], ['期限', todo.permanent ? '永久' : todo.due],
        [todo.promiseType === 'mutual' ? '一方' : '谁来做', !shared && (owner || '未写明')],
        [todo.promiseType === 'unilateral' ? '答应谁' : '和谁约', !shared && (target || (promise ? '未写明' : ''))],
        ['参与', todo.promiseType !== 'joint' && participants],
        ['完成时间', todo.completed && todo.completedAt]].filter(([, value]) => value);
    const note = todo.inferred ? '跳时默认完成' : isTodoOverdue(todo, storyTime) ? '已过期，结果待确认' : '';
    const readonly = !sameTodoView(todo, source);
    const checkable = !readonly && canCheckTodo(todo);
    return `<article data-plan-row="${html(todo.id)}" data-ledger-task="${html(todo.id)}" data-plan-role="${html(role)}">
        ${checkable ? check(todo, memoryBusy, direction) : ''}
        <details class="sw-plan-entry" data-fold="plan:${html(todo.id)}"><summary>
            ${brief(todo, division, readonly, note)}${icon('chevron-down')}
        </summary>
        ${namedDirection ? '<div class="sw-plan-direction">' + html(namedDirection) + '</div>' : ''}
        <div class="sw-plan-facts">${facts.map(([name, value]) => '<span><small>' + name + '</small>' + html(value) + '</span>').join('')}</div>
        <div class="sw-plan-actions">${note ? '<em>' + note + '</em>' : ''}${actions('todo', { note: todo, sourceNote: source, viewerId })}</div>
        </details>
    </article>`;
}

function roleFilters(rows) {
    const counts = new Map();
    for (const { division: { role } } of rows) counts.set(role, (counts.get(role) || 0) + 1);
    if (counts.size < 2) return '';
    const options = [['', rows.length], ...counts];
    return '<div class="sw-plan-roles" role="group" aria-label="从我的视角筛选约定">' + options.map(([role, count]) =>
        `<button type="button" data-plan-filter="${html(role)}" aria-pressed="${!role}">${html(role || '全部')}<span>${count}</span></button>`).join('') + '</div>';
}

// 只挂在当事人的卡片上。分组和摘要使用同一份可见状态，操作仍定位原记录。
export function buildCharacterPlans(todos, chars, characterName, memoryBusy, round,
    { actions = () => '', icon = () => '', display = id => chars?.[id]?.canonicalName || id, storyTime = '' } = {}) {
    const own = todos.flatMap(source => {
        const todo = todoForViewer(source, characterName);
        return isTodoInvolved(todo, characterName)
            ? [{ source, todo, viewerId: characterName, division: describeTodo(todo, characterName, display) }] : [];
    });
    const pending = own.filter(({ todo }) => isTodoActive(todo));
    const quickTasks = own.filter(({ todo }) => isTodoActive(todo) || (todo.completed && todo.completedRound === round))
        .map(row => quick(row, memoryBusy, icon)).join('');
    const recent = own.find(({ todo }) => todo.completed && todo.completedRound === round);
    const first = pending.find(({ todo }) => todoKind(todo) === 'task') || pending[0] || recent || own[0];
    const initial = first ? todoKind(first.todo) : 'task';
    const kinds = Object.entries(TODO_KINDS).map(([kind, label]) => {
        const count = pending.filter(({ todo }) => todoKind(todo) === kind).length;
        const hint = `${label}，${count} 项未完成`;
        return `<button type="button" data-plan-kind="${kind}" aria-pressed="${initial === kind}" aria-label="${hint}" title="${hint}">${label}<span>${count}</span><small>未完</small></button>`;
    }).join('');
    const lists = Object.entries(TODO_KINDS).map(([kind, label]) => {
        const list = own.filter(({ todo }) => todoKind(todo) === kind);
        const initialState = Object.keys(TODO_STATES).find(state => list.some(({ todo }) => todoStatus(todo) === state)) || 'pending';
        const buttons = [], groups = [];
        for (const [state, name] of Object.entries(TODO_STATES)) {
            const rows = list.filter(({ todo }) => todoStatus(todo) === state);
            buttons.push(`<button type="button" data-plan-status="${state}" aria-pressed="${state === initialState}">${name}<span>${rows.length}</span></button>`);
            const content = (kind === 'promise' ? roleFilters(rows) : '')
                + rows.map(row => planRow(row, memoryBusy, { actions, icon, storyTime })).join('');
            groups.push(`<div data-plan-group="${state}"${state === initialState ? '' : ' hidden'}>${content || '<div class="sw-cast-empty">暂无' + name + '的' + label + '</div>'}</div>`);
        }
        return `<div data-plan-list="${kind}"${initial === kind ? '' : ' hidden'}><div class="sw-plan-states" role="group" aria-label="${label}状态">${buttons.join('')}</div>${groups.join('')}</div>`;
    }).join('');
    const help = own.some(({ todo, source }) => canCheckTodo(todo) && sameTodoView(todo, source))
        ? '<small class="sw-plan-hint">勾选会同步给已收到安排的人。点开可编辑。</small>' : '';
    const tasks = `<div class="sw-plans"><div class="sw-plan-kind" role="group" aria-label="事项分类">${kinds}</div>${help}${lists}</div>`;
    return { tasks, taskCount: pending.length, quickTasks };
}

export function updatePlanEditor(editor) {
    if (!editor) return;
    const input = name => editor.querySelector('[data-archive-input="' + name + '"]');
    const kind = input('kind'), validity = input('permanent'), due = input('due');
    if (!kind || !validity || !due) return;
    const type = input('promiseType'), targets = input('counterparties');
    if (type && targets) {
        type.parentElement.hidden = kind.value !== 'promise';
        targets.parentElement.hidden = type.parentElement.hidden || type.value === 'joint';
        const mode = type.parentElement.hidden ? '' : type.value;
        const label = (name, text) => {
            const node = editor.querySelector('[data-plan-label="' + name + '"]');
            if (node) node.textContent = text;
        };
        label('owner', ({ unilateral: '谁答应的', mutual: '约定的一方', joint: '其中一人（可留空）' })[mode] || '谁来做（可留空）');
        label('counterparties', mode === 'unilateral' ? '答应了谁' : mode === 'mutual' ? '另一方' : '和谁约的');
        label('people', mode === 'joint' ? '一起约好的人' : mode ? '参与人（含知情的对方）' : '还有谁参与');
        const legacy = input('counterparty');
        if (legacy) legacy.parentElement.hidden = !type.parentElement.hidden && (type.value === 'joint' || Boolean(targets.value.trim()));
        const help = editor.querySelector('[data-promise-help]');
        if (help) {
            help.hidden = type.parentElement.hidden;
            help.textContent = type.value === 'joint' ? '列出一起约好的人，用顿号分隔。旁听的人不用填。'
                : '只填约定对象不会通知对方。对方已知道这件事时，也要把名字填进参与人。多人用顿号分隔。';
        }
    }
    validity.disabled = kind.value === 'task';
    if (validity.disabled) validity.value = 'no';
    due.disabled = validity.value === 'yes';
    due.placeholder = due.disabled ? '永久' : '';
    if (due.disabled) due.value = '';
    const status = input('status'), scope = input('resultScope'), recipients = input('resultPeople');
    const changedStatus = status && !status.selectedOptions[0]?.defaultSelected;
    const followup = input('noticeScope'), notifyPeople = input('noticePeople');
    if (followup && notifyPeople) {
        followup.parentElement.hidden = changedStatus;
        if (changedStatus) followup.value = 'none';
        notifyPeople.parentElement.hidden = followup.value === 'none';
    }
    if (scope && recipients) {
        scope.parentElement.hidden = !changedStatus || status.value === 'pending';
        recipients.parentElement.hidden = scope.parentElement.hidden || scope.value !== 'selected';
    }
    const notice = input('newNotice');
    if (notice) {
        const people = input('people');
        const split = value => value.split(/[、,，;；]/u).map(id => id.trim()).filter(Boolean);
        const owner = input('owner');
        const previous = new Set([...split(people.defaultValue), ...split(owner?.defaultValue || '')]);
        const adding = [...split(people.value), ...split(owner?.value || '')].some(id => !previous.has(id));
        notice.parentElement.hidden = !adding || changedStatus;
        if (notice.parentElement.hidden) notice.value = 'none';
    }
}

export function bindCharacterPlans(root) {
    const filters = new Map();
    let scope, edited;
    function select(card, kind, status, filter) {
        const panel = card.querySelector('.sw-plans');
        if (!panel) return;
        const person = card.dataset.ledgerCard;
        const saved = filters.get(person) || { states: {}, roles: {} };
        saved.kind = kind;
        if (status) saved.states[kind] = status;
        if (filter !== undefined) saved.roles[status] = filter;
        filters.set(person, saved);
        for (const button of panel.querySelectorAll('[data-plan-kind]')) button.setAttribute('aria-pressed', String(button.dataset.planKind === kind));
        for (const list of panel.querySelectorAll('[data-plan-list]')) {
            list.hidden = list.dataset.planList !== kind;
            const state = saved.states[list.dataset.planList];
            if (!state) continue;
            for (const button of list.querySelectorAll('[data-plan-status]')) button.setAttribute('aria-pressed', String(button.dataset.planStatus === state));
            for (const group of list.querySelectorAll('[data-plan-group]')) {
                group.hidden = group.dataset.planGroup !== state;
                if (group.hidden || list.dataset.planList !== 'promise' || !group.querySelectorAll) continue;
                const choices = [...group.querySelectorAll('[data-plan-filter]')];
                const role = saved.roles[state];
                if (!choices.some(button => button.dataset.planFilter === role)) delete saved.roles[state];
                const active = saved.roles[state] || '';
                for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.planFilter === active));
                for (const row of group.querySelectorAll('[data-plan-row]')) row.hidden = Boolean(active && row.dataset.planRole !== active);
            }
        }
    }
    function selectRow(card, row, reveal = true) {
        const state = row.closest('[data-plan-group]').dataset.planGroup;
        const filter = filters.get(card.dataset.ledgerCard)?.roles[state];
        const kind = row.closest('[data-plan-list]').dataset.planList;
        select(card, kind, state, kind === 'promise' && filter !== row.dataset.planRole ? '' : undefined);
        if (reveal) row.querySelector('details').open = true;
    }
    root.addEventListener('click', event => {
        const button = event.target.closest('button');
        const card = button?.closest('[data-ledger-card]');
        if (!card) return;
        const { planKind, planStatus, planFilter, castOpen, archiveAction } = button.dataset;
        if (planKind) select(card, planKind);
        else if (planStatus) select(card, button.closest('[data-plan-list]').dataset.planList, planStatus);
        else if (planFilter !== undefined) select(card, 'promise', button.closest('[data-plan-group]').dataset.planGroup, planFilter);
        else if (castOpen === 'tasks') {
            // 本轮刚完成的事项也会留在侧栏，按摘要 ID 找回它所属的分类与状态。
            const summary = card.querySelector('[data-plan-summary]');
            const first = card.querySelector('[data-plan-group=pending] [data-plan-row]')
                || [...card.querySelectorAll('[data-plan-row]')].find(item => item.dataset.planRow === summary?.dataset.planSummary);
            if (first) selectRow(card, first, false);
        }
        const row = button.closest('[data-plan-row]');
        if (!row) return;
        if (archiveAction === 'save') edited = { id: row.dataset.planRow, person: card.dataset.ledgerCard };
        if (archiveAction === 'cancel') edited = null;
    });
    return { selectRow, mount(chat) {
        if (scope !== chat) { scope = chat; filters.clear(); edited = null; }
        for (const card of root.querySelectorAll('[data-ledger-card]')) {
            const person = card.dataset.ledgerCard;
            const row = edited?.person === person && [...card.querySelectorAll('[data-plan-row]')].find(item => item.dataset.planRow === edited.id);
            const saved = filters.get(person);
            if (row) selectRow(card, row);
            else if (saved) select(card, saved.kind);
        }
        edited = null;
    } };
}
