import { TODO_KINDS, TODO_STATES, canCheckTodo, isTodoActive, isTodoInvolved, isTodoOverdue,
    todoForViewer, todoKind, todoStatus } from './todo-memory.js';

const html = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function check(todo, busy) {
    const label = (todo.completed ? '撤销完成' : '完成') + todo.text;
    return `<input type="checkbox" class="tiandao-todo-check" data-todo-id="${html(todo.id)}"${todo.completed ? ' checked' : ''}${busy ? ' disabled' : ''} aria-label="${html(label)}">`;
}

function quick(todo, busy, icon) {
    const tag = canCheckTodo(todo) ? 'label' : 'div';
    const detail = [todo.permanent ? '永久约定' : todoKind(todo) === 'promise' ? '约定' : '', todo.time, todo.due].filter(Boolean).join(' · ');
    return `<${tag} class="sw-cast-task sw-quick${todo.completed ? ' tiandao-todo-done' : ''}" data-plan-summary="${html(todo.id)}">
        ${canCheckTodo(todo) ? check(todo, busy) : icon('link')}<span class="tiandao-todo-text">${html(todo.text)}</span>
        ${detail ? '<small>' + html(detail) + '</small>' : ''}</${tag}>`;
}

function planRow({ todo, source, viewerId }, memoryBusy, { actions, icon, display, storyTime }) {
    const people = [...new Set([todo.ownerId, ...(todo.participantIds || [])].filter(Boolean))];
    const facts = [['时间', todo.time], ['期限', todo.permanent ? '永久' : todo.due], ['人物', people.map(display).join('、')],
        ['完成时间', todo.completed && todo.completedAt]].filter(([, value]) => value);
    const note = todo.inferred ? '跳时默认完成' : isTodoOverdue(todo, storyTime) ? '已过期，结果待确认' : '';
    const title = '<strong>' + html(todo.text) + '</strong>';
    return `<article data-plan-row="${html(todo.id)}" data-ledger-task="${html(todo.id)}">
        <div class="sw-plan-title">${todo.permanent ? '<em>' + icon('link') + ' 永久约定</em>' : ''}
        ${canCheckTodo(todo) ? '<label>' + check(todo, memoryBusy) + title + '</label>' : title}</div>
        <div class="sw-plan-facts">${facts.map(([name, value]) => '<span><small>' + name + '</small>' + html(value) + '</span>').join('')}</div>
        <div class="sw-plan-actions">${note ? '<em>' + note + '</em>' : ''}${actions('todo', { note: todo, sourceNote: source, viewerId })}</div>
    </article>`;
}

// 只挂在承担者和实际参与者的卡片上。分组和摘要使用同一份可见状态，操作仍定位原记录。
export function buildCharacterPlans(todos, chars, characterName, memoryBusy, round,
    { actions = () => '', icon = () => '', display = id => chars?.[id]?.canonicalName || id, storyTime = '' } = {}) {
    const own = todos.filter(todo => isTodoInvolved(todo, characterName))
        .map(source => ({ source, todo: todoForViewer(source, characterName), viewerId: characterName }));
    const taskCount = own.filter(({ todo }) => isTodoActive(todo)).length;
    const quickTasks = own.filter(({ todo }) => isTodoActive(todo) || (todo.completed && todo.completedRound === round))
        .map(({ todo }) => quick(todo, memoryBusy, icon)).join('');
    const first = own.find(({ todo }) => isTodoActive(todo) && todoKind(todo) === 'task')
        || own.find(({ todo }) => isTodoActive(todo)) || own[0];
    const initial = first ? todoKind(first.todo) : 'task';
    const kinds = Object.entries(TODO_KINDS).map(([kind, label]) =>
        `<button type="button" data-plan-kind="${kind}" aria-pressed="${initial === kind}">${label}</button>`).join('');
    const lists = Object.entries(TODO_KINDS).map(([kind, label]) => {
        const list = own.filter(({ todo }) => todoKind(todo) === kind);
        const buttons = [], groups = [];
        for (const [state, name] of Object.entries(TODO_STATES)) {
            const rows = list.filter(({ todo }) => todoStatus(todo) === state);
            buttons.push(`<button type="button" data-plan-status="${state}" aria-pressed="${state === 'pending'}">${name}<span>${rows.length}</span></button>`);
            const content = rows.map(row => planRow(row, memoryBusy, { actions, icon, display, storyTime })).join('');
            groups.push(`<div data-plan-group="${state}"${state === 'pending' ? '' : ' hidden'}>${content || '<div class="sw-cast-empty">暂无' + name + '的' + label + '</div>'}</div>`);
        }
        return `<div data-plan-list="${kind}"${initial === kind ? '' : ' hidden'}><div class="sw-plan-states" role="group" aria-label="${label}状态">${buttons.join('')}</div>${groups.join('')}</div>`;
    }).join('');
    const tasks = `<div class="sw-plans"><div class="sw-plan-kind" role="group" aria-label="事项分类">${kinds}</div>${lists}</div>`;
    return { tasks, taskCount, quickTasks };
}

export function updatePlanEditor(editor) {
    if (!editor) return;
    const input = name => editor.querySelector('[data-archive-input="' + name + '"]');
    const kind = input('kind'), validity = input('permanent'), due = input('due');
    if (!kind || !validity || !due) return;
    validity.disabled = kind.value === 'task';
    if (validity.disabled) validity.value = 'no';
    due.disabled = validity.value === 'yes';
    due.placeholder = due.disabled ? '永久' : '';
    if (due.disabled) due.value = '';
}

export function bindCharacterPlans(root) {
    const filters = new Map();
    let scope, edited;
    function select(card, kind, status) {
        const panel = card.querySelector('.sw-plans');
        if (!panel) return;
        filters.set(card.dataset.ledgerCard, { kind, status });
        for (const button of panel.querySelectorAll('[data-plan-kind]')) button.setAttribute('aria-pressed', String(button.dataset.planKind === kind));
        for (const list of panel.querySelectorAll('[data-plan-list]')) {
            list.hidden = list.dataset.planList !== kind;
            for (const button of list.querySelectorAll('[data-plan-status]')) button.setAttribute('aria-pressed', String(button.dataset.planStatus === status));
            for (const group of list.querySelectorAll('[data-plan-group]')) group.hidden = group.dataset.planGroup !== status;
        }
    }
    root.addEventListener('click', event => {
        const button = event.target.closest('button');
        const card = button?.closest('[data-ledger-card]');
        if (!card) return;
        const { planKind, planStatus, castOpen, archiveAction } = button.dataset;
        if (planKind) select(card, planKind, 'pending');
        else if (planStatus) select(card, button.closest('[data-plan-list]').dataset.planList, planStatus);
        else if (castOpen === 'tasks') {
            const first = card.querySelector('[data-plan-list] [data-plan-group=pending] [data-plan-row]');
            select(card, first?.closest('[data-plan-list]').dataset.planList || 'task', 'pending');
        }
        const row = button.closest('[data-plan-row]');
        if (!row) return;
        if (archiveAction === 'save') edited = { id: row.dataset.planRow, person: card.dataset.ledgerCard };
        if (archiveAction === 'cancel') edited = null;
    });
    root.addEventListener('change', event => {
        if (event.target.closest('[data-plan-row]')) updatePlanEditor(event.target.closest('.sw-record-fields'));
    });
    root.addEventListener('keydown', event => {
        const row = event.target.closest('[data-plan-row] .sw-record-fields');
        if (!row || event.key !== 'Escape' || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        row.querySelector('[data-archive-action=cancel]')?.click();
    });
    return { mount(chat) {
        if (scope !== chat) { scope = chat; filters.clear(); edited = null; }
        for (const card of root.querySelectorAll('[data-ledger-card]')) {
            const person = card.dataset.ledgerCard;
            const row = edited?.person === person && [...card.querySelectorAll('[data-plan-row]')].find(item => item.dataset.planRow === edited.id);
            const saved = filters.get(person);
            if (row) select(card, row.closest('[data-plan-list]').dataset.planList, row.closest('[data-plan-group]').dataset.planGroup);
            else if (saved) select(card, saved.kind, saved.status);
        }
        edited = null;
    } };
}
