import { compareParsedStoryTime, parseStoryTime } from './story-clock.js';

// 待办以账本键记录参与和知情范围。人物别名在调用方解析，正文和约定对象都不授予知情权。
const TEXT_FIELDS = ['text', 'title', 'content', 'task'];
const PEOPLE = ['participantIds', 'awareIds', 'statusAwareIds'];
const PLAN_FIELDS = ['text', 'time', 'due', 'timeBase', 'counterparty', 'kind', 'permanent', 'routine',
    'ownerId', 'participantIds', 'promiseType', 'counterpartyIds'];
const DETAILS = ['counterparty', 'time', 'due', 'completedAt', 'timeBase'];
const FLAGS = ['routine', 'permanent', 'inferred', 'manual'];
const FIELDS = new Set(['id', ...TEXT_FIELDS, 'completed', 'done', 'completedRound', 'completedBy',
    'ownerId', ...PEOPLE, ...DETAILS, ...FLAGS, 'source', 'sourceRound', 'status', 'kind', 'planAwareIds', 'promiseType', 'counterpartyIds']);
// 旧版 expired 由期限自动生成，无法证明当事人真的失约。读档时恢复为待核实。
const CLOSED = new Set(['cancelled', 'missed']);
export const TODO_KINDS = Object.freeze({ task: '待办', promise: '约定' });
export const PROMISE_TYPES = Object.freeze({ unilateral: '一方答应', mutual: '互相答应', joint: '一起约好' });
export const TODO_STATES = Object.freeze({ pending: '未完成', completed: '已完成', missed: '失约', cancelled: '已取消' });
const PATCH_FIELDS = new Set(['time', 'characters', 'todosAdd', 'todosComplete', 'todosCancel', 'todosExpire']);
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor']);
const record = value => value !== null && typeof value === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const trim = value => typeof value === 'string' ? value.trim() : '';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(id) && !UNSAFE.has(id);
const person = id => Boolean(trim(id)) && id.trim().length <= 100 && !UNSAFE.has(id.trim());
const validRound = value => Number.isSafeInteger(value) && value >= 0;
const roundOf = value => validRound(Number(value)) ? Number(value) : 0;
const textOf = item => item.text ?? item.title ?? item.content ?? item.task;
const textKey = text => text.toLowerCase().replace(/\s+/g, '');
const sameIds = (a = [], b = []) => a.length === b.length && a.every(id => b.includes(id));

// 只存各人最后收到的一版安排，不另存结算状态、整条待办或版本历史。
const planPeople = todo => [todo.ownerId, ...(todo.participantIds || []), ...(todo.awareIds || [])].filter(Boolean);
const hasRoster = plan => Object.hasOwn(plan, 'ownerId') || Object.hasOwn(plan, 'participantIds');
function planSnapshot(todo) {
    const plan = Object.fromEntries(PLAN_FIELDS.filter(key => Object.hasOwn(todo, key)).map(key => [key, todo[key]]));
    // 显式空名单能区分当时没有参与人和旧档未记录名单。
    plan.participantIds = [...new Set(todo.participantIds || [])];
    if (todo.counterpartyIds) plan.counterpartyIds = [...new Set(todo.counterpartyIds)];
    return plan;
}

export function sameTodoPlan(a, b) {
    return Boolean(a && b && PLAN_FIELDS.every(key => key === 'participantIds' || key === 'counterpartyIds'
        ? sameIds(a[key], b[key]) : a[key] === b[key]));
}

function copyPlan(target, source) {
    for (const key of PLAN_FIELDS) {
        if (Object.hasOwn(source, key)) target[key] = Array.isArray(source[key]) ? [...source[key]] : source[key];
        else delete target[key];
    }
}

function normalizeViewerPlans(value, todo, strict = false) {
    if (!record(value)) {
        if (strict) requireValid(false, 'viewerPlans');
        return;
    }
    const plans = [];
    for (const [id, plan] of Object.entries(value)) {
        if (!person(id) || !isTodoListed(todo, id)) {
            if (strict) requireValid(false, 'viewerPlans');
            continue;
        }
        // 新列入名单但从未收到过安排。不能回退到共享版本。
        if (plan === null) {
            plans.push([id, null]);
            continue;
        }
        if (!record(plan) || Object.keys(plan).some(key => !PLAN_FIELDS.includes(key))) {
            if (strict) requireValid(false, 'viewerPlans');
            plans.push([id, null]);
            continue;
        }
        // 上面的字段白名单不允许嵌套其他视角的安排。
        try { validateTodo(plan); } catch (error) {
            if (strict) throw error;
            plans.push([id, null]);
            continue;
        }
        plans.push([id, hasRoster(plan) ? planSnapshot(plan) : { ...plan }]);
    }
    if (plans.length) return Object.fromEntries(plans);
}

export function todoStatus(todo) {
    if (CLOSED.has(todo?.status)) return todo.status;
    return todo?.completed || todo?.done || todo?.status === 'completed' ? 'completed' : 'pending';
}

// 安排与结算可以分批通知。两者都一致，才能从该人物的视角修改共享记录。
export function sameTodoView(a, b) {
    return sameTodoPlan(a, b) && todoStatus(a) === todoStatus(b);
}

export function todoKind(todo) {
    return todo.kind === 'promise' || todo.promiseType || todo.permanent || todo.due === '永久' ? 'promise' : 'task';
}

// 只传当前视角获知的版本。对象只说明谁答应了谁，旧文字不解析为人物键。
export function describeTodo(todo, viewerId = '', display = id => id) {
    const promise = todoKind(todo) === 'promise';
    const type = Object.hasOwn(PROMISE_TYPES, todo.promiseType) ? PROMISE_TYPES[todo.promiseType] : '';
    const owner = todo.ownerId ? display(todo.ownerId) : '';
    const others = [...new Set(todo.participantIds || [])].filter(id => id !== todo.ownerId);
    const targets = [...new Set(todo.counterpartyIds || [])].filter(id => id !== todo.ownerId);
    const target = targets.map(display).join('、') || todo.counterparty || '';
    const participants = others.filter(id => !targets.includes(id)).map(display).join('、');
    const involved = isTodoInvolved(todo, viewerId);
    const mine = viewerId === todo.ownerId;
    const forMe = targets.includes(viewerId);
    let role = '', perspective = '', direction = '';
    if (todo.promiseType === 'joint') {
        const group = [owner, participants].filter(Boolean).join('、');
        direction = others.length + Number(Boolean(owner)) > 1 ? group + ' 一起约好'
            : [group, '一起约好的人还没记全'].filter(Boolean).join(' · ');
        if (involved) role = '一起约好的';
    } else if (todo.promiseType === 'mutual') {
        if (owner && target) direction = owner + ' 和 ' + target + ' 互相答应';
        if (involved && (mine || forMe) && direction) {
            role = '一起约好的';
            perspective = '彼此答应的';
        }
    } else if (todo.promiseType === 'unilateral') {
        if (owner && target) direction = owner + ' 答应 ' + target;
        if (involved && mine) {
            role = '我答应的';
            if (target) perspective = '我答应 ' + target;
        } else if (involved && forMe) {
            role = '答应我的';
            if (owner) perspective = owner + ' 答应我';
        }
    } else if (involved && mine) {
        role = '我来做';
    }
    if (involved && !role) role = promise && (!owner || !target) ? '未写明' : '我参与的';
    const facts = [(todo.promiseType === 'mutual' ? '一方：' : '谁来做：') + (owner || '未写明')];
    if (target) facts.push('约定对象：' + target);
    else if (promise) facts.push('和谁约：未写明');
    const extra = participants && todo.promiseType !== 'joint' ? '参与：' + participants : '';
    const summary = [direction || [type, ...facts].filter(Boolean).join(' · '), extra].filter(Boolean).join(' · ');
    // 单人约定在 A 和 B 的卡片上直接说“我答应 B”或“A 答应我”，其余视角列出双方。
    const direct = involved && todo.promiseType === 'unilateral' && direction && (mine || forMe) && targets.length === 1;
    return { type, role, perspective: perspective || role, direction, owner, target, participants, summary,
        caption: direct ? extra : summary, namedDirection: direct ? '' : direction };
}

export function isTodoActive(todo) {
    return Boolean(todo) && todoStatus(todo) === 'pending';
}

export function canCheckTodo(todo) {
    return Boolean(todo) && !todo.permanent && todo.due !== '永久' && !CLOSED.has(todo.status);
}

export function isTodoInvolved(todo, id) {
    return person(id) && (todo?.ownerId === id || (Array.isArray(todo?.participantIds) && todo.participantIds.includes(id)));
}

export function isTodoListed(todo, id) {
    return isTodoInvolved(todo, id) || (person(id) && Array.isArray(todo?.awareIds) && todo.awareIds.includes(id));
}

export function isTodoKnown(todo, id) {
    return isTodoListed(todo, id) && todo.viewerPlans?.[id] !== null;
}

// 共用一个事项 ID。收到结算消息前仍按原安排处理，不能从时间或推断标记猜到结果。
// 只读视图不携带真实结果或可序列化的提示，防止误将它当作原记录写回。
const readonlyViews = new WeakSet();
export function todoForViewer(todo, id) {
    if (!isTodoKnown(todo, id)) return null;
    const hiddenStatus = !isTodoActive(todo) && Array.isArray(todo.statusAwareIds) && !todo.statusAwareIds.includes(id);
    if (!hiddenStatus && !todo.viewerPlans) return todo;
    const { viewerPlans, ...visible } = todo;
    if (viewerPlans && Object.hasOwn(viewerPlans, id)) {
        const plan = viewerPlans[id];
        copyPlan(visible, hasRoster(plan) ? plan : withPreviousRoster(plan, todo));
    }
    if (hiddenStatus) {
        for (const key of ['status', 'done', 'completedAt', 'inferred', 'manual', 'statusAwareIds']) delete visible[key];
        visible.completed = false;
        visible.completedRound = 0;
        visible.completedBy = '';
    }
    readonlyViews.add(visible);
    return visible;
}

function requireValid(condition, field) {
    if (!condition) throw Error(`待办 ${field} 格式无效`);
}

// 备份和全量模型记录共用的严格入口。旧档可用别名和 completed 状态，新记录允许 id 留空。
export function validateTodo(todo, { fromModel = false } = {}) {
    const item = typeof todo === 'string' ? { text: todo } : todo;
    requireValid(record(item), 'todo');
    for (const key of Object.keys(item)) requireValid(FIELDS.has(key) || (!fromModel && key === 'viewerPlans'), key);
    requireValid(trim(textOf(item)), 'text');
    for (const key of TEXT_FIELDS) {
        if (Object.hasOwn(item, key)) requireValid(trim(item[key]) && item[key].trim().length <= 300, key);
    }
    if (Object.hasOwn(item, 'id')) requireValid(item.id === '' || validId(item.id), 'id');
    if (Object.hasOwn(item, 'ownerId')) requireValid(item.ownerId === '' || person(item.ownerId), 'ownerId');
    for (const key of [...PEOPLE, 'planAwareIds', 'counterpartyIds']) {
        if (!Object.hasOwn(item, key)) continue;
        requireValid(Array.isArray(item[key]), key);
        for (const id of item[key]) requireValid(person(id), key);
    }
    if (Object.hasOwn(item, 'viewerPlans')) normalizeViewerPlans(item.viewerPlans, item, true);
    for (const key of [...DETAILS, 'source']) {
        if (Object.hasOwn(item, key)) requireValid(typeof item[key] === 'string', key);
    }
    for (const key of ['sourceRound', 'completedRound']) {
        if (Object.hasOwn(item, key)) requireValid(validRound(item[key]), key);
    }
    for (const key of ['completed', 'done', ...FLAGS]) {
        if (Object.hasOwn(item, key)) requireValid(typeof item[key] === 'boolean', key);
    }
    if (Object.hasOwn(item, 'kind')) requireValid(Object.hasOwn(TODO_KINDS, item.kind), 'kind');
    if (Object.hasOwn(item, 'promiseType')) requireValid(typeof item.promiseType === 'string'
        && (item.promiseType === '' || Object.hasOwn(PROMISE_TYPES, item.promiseType)), 'promiseType');
    if (item.promiseType) requireValid(item.kind !== 'task', 'promiseType');
    if (item.counterpartyIds?.length) {
        requireValid(item.promiseType !== 'joint' && item.kind !== 'task'
            && !item.counterpartyIds.some(id => id.trim() === trim(item.ownerId)), 'counterpartyIds');
    }
    if (Object.hasOwn(item, 'status')) requireValid(item.status === 'expired' || Object.hasOwn(TODO_STATES, item.status), 'status');
    if (item.permanent || item.due === '永久') requireValid(item.kind !== 'task' && (!item.due || item.due === '永久'), 'permanent');
    if (Object.hasOwn(item, 'completedBy')) requireValid(['', 'player', 'model'].includes(item.completedBy), 'completedBy');
    const done = item.completed || item.done || item.status === 'completed';
    if (done) requireValid((!item.status || item.status === 'completed') && item.completed !== false && item.done !== false, 'completed');
    else requireValid(!item.completedRound && !item.completedBy && !item.inferred, 'completedRound/completedBy');
    return true;
}

function hashTodoText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

function promiseIdentity(todo) {
    const targets = [...(todo.counterpartyIds || [])].sort();
    const group = [...new Set([todo.ownerId, ...(todo.participantIds || [])].filter(Boolean))].sort();
    if (todo.promiseType === 'joint') return ['joint', group];
    if (todo.promiseType === 'mutual' && todo.ownerId && targets.length === 1) {
        return ['mutual', [todo.ownerId, targets[0]].sort(), group];
    }
    return [todo.promiseType || '', todo.ownerId || '', targets];
}

function uniqueId(todo, used) {
    // 旧项保持原来的散列，不同人物的约定不依赖数组顺序分配 ID。
    const key = todo.promiseType || todo.counterpartyIds?.length
        ? JSON.stringify([todo.text, ...promiseIdentity(todo)])
        : todo.ownerId ? JSON.stringify([todo.ownerId, todo.text]) : todo.text;
    const base = todo.id || `todo_${hashTodoText(key)}`;
    let id = base;
    for (let n = 2; used.has(id); n++) {
        const suffix = `_${n}`;
        id = base.slice(0, 100 - suffix.length) + suffix;
    }
    return id;
}

// 宽松读档与严格模型校验分开。匹配前保留空 id，避免把合成散列误认作显式选择器。
function normalizeItem(value, fromModel = false) {
    const item = typeof value === 'string' ? { text: value } : value;
    if (!record(item)) return null;
    const text = trim(textOf(item)).slice(0, 300);
    if (!text) return null;
    const id = trim(item.id);
    const status = trim(item.status).toLowerCase();
    const completed = status !== 'expired' && !CLOSED.has(status) && (item.completed === true || item.done === true
        || trim(item.completed).toLowerCase() === 'true' || status === 'completed');
    const todo = {
        id: validId(id) ? id : '', text, completed,
        completedRound: completed ? roundOf(item.completedRound) : 0,
        completedBy: completed && ['player', 'model'].includes(item.completedBy) ? item.completedBy : '',
    };
    if (CLOSED.has(status)) todo.status = status;
    if (Object.hasOwn(TODO_KINDS, item.kind)) todo.kind = item.kind;
    if (typeof item.routine === 'boolean') todo.routine = item.routine;
    if (item.manual === true) todo.manual = true;
    if (completed && item.inferred === true) todo.inferred = true;
    if (person(item.ownerId)) todo.ownerId = item.ownerId.trim();
    if (item.kind !== 'task') {
        if (typeof item.promiseType === 'string' && Object.hasOwn(PROMISE_TYPES, item.promiseType)) todo.promiseType = item.promiseType;
        if (todo.promiseType !== 'joint' && Array.isArray(item.counterpartyIds)) {
            const ids = [...new Set(item.counterpartyIds.filter(person).map(trim))].filter(id => id !== todo.ownerId);
            if (ids.length) todo.counterpartyIds = ids;
        }
        if (todo.promiseType || todo.counterpartyIds) todo.kind = 'promise';
    }
    for (const key of PEOPLE) {
        if (Array.isArray(item[key])) todo[key] = [...new Set(item[key].filter(person).map(trim))];
    }
    if (!fromModel && item.viewerPlans) {
        const plans = normalizeViewerPlans(item.viewerPlans, todo);
        if (plans) todo.viewerPlans = plans;
    }
    for (const key of DETAILS) if (trim(item[key])) todo[key] = item[key].trim();
    if (item.permanent === true || todo.due === '永久') {
        todo.kind = 'promise';
        todo.permanent = true;
        delete todo.due;
    }
    if (validRound(item.sourceRound)) todo.sourceRound = item.sourceRound;
    return todo;
}

export function normalizeTodoList(value, limit = Infinity) {
    if (!Array.isArray(value)) return [];
    const todos = [];
    for (const item of value) {
        if (todos.length >= limit) break;
        const todo = normalizeItem(item);
        if (todo) todos.push(todo);
    }
    // 先保留原有 ID，避免前面的无 ID 记录抢占后面已有的选择器。
    const used = new Set(todos.map(todo => todo.id).filter(Boolean));
    const seen = new Set();
    for (const todo of todos) {
        if (!todo.id || seen.has(todo.id)) todo.id = uniqueId(todo, used);
        used.add(todo.id);
        seen.add(todo.id);
    }
    return todos;
}

// 只存删除时的键和轮次，重算旧段不能复活旧事项。重新约定的事项仍可在后续轮次建立。
function deletionKey(todo) {
    const fields = [textKey(todo.text), todo.time || '', todo.due || '', todoKind(todo)];
    const participants = [...(todo.participantIds || [])].sort();
    if (!todo.promiseType && !todo.counterpartyIds) return hashTodoText(JSON.stringify([todo.ownerId || '', ...fields, participants]));
    const shared = todo.promiseType === 'mutual' || todo.promiseType === 'joint';
    return hashTodoText(JSON.stringify([...fields, ...promiseIdentity(todo), ...(shared ? [] : [participants])]));
}

export function normalizeDeletedTodos(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(item => record(item) && validId(item.id) && validId(item.key) && validRound(item.round))
        .map(({ id, key, round }) => ({ id, key, round }));
}

export function rememberTodoDeletion(ledger, todo, round) {
    const marker = { id: todo.id, key: deletionKey(todo), round: roundOf(round) };
    ledger.deletedTodos = [...normalizeDeletedTodos(ledger.deletedTodos).filter(item => item.key !== marker.key), marker];
}

export function filterDeletedTodos(ledger, items, round) {
    const markers = normalizeDeletedTodos(ledger?.deletedTodos).filter(item => item.round >= roundOf(round));
    if (!markers.length || !Array.isArray(items)) return items;
    return items.filter(raw => {
        const todo = normalizeItem(raw);
        return !markers.some(item => item.id === raw?.id || (todo && item.key === deletionKey(todo)));
    });
}

function changeStatus(todo, status, round, author = 'model') {
    delete todo.status;
    delete todo.inferred;
    delete todo.done;
    todo.completed = status === 'completed';
    todo.completedRound = todo.completed ? roundOf(round) : 0;
    todo.completedBy = todo.completed ? author : '';
    if (!todo.completed) delete todo.completedAt;
    if (CLOSED.has(status)) todo.status = status;
    if (author === 'player') {
        todo.manual = true;
        delete todo.statusAwareIds;
    }
    return todo;
}

export function setTodoCompletion(todo, completed, round, viewer) {
    const visible = viewer ? todoForViewer(todo, viewer) : todo;
    if (readonlyViews.has(todo) || !sameTodoView(visible, todo) || (viewer && !isTodoInvolved(visible, viewer))) {
        throw Error('无法修改该事项，请刷新后重试');
    }
    if (!canCheckTodo(todo)) throw Error('永久约定、失约和已取消的事项请通过编辑修改状态');
    return changeStatus({ ...todo }, completed ? 'completed' : 'pending', round, 'player');
}

export function todoEditFields(todo) {
    const people = [...new Set((todo.participantIds || []).filter(id => id && id !== todo.ownerId))];
    return [
        { name: 'kind', label: '分类', choices: TODO_KINDS, initial: todoKind(todo) },
        { name: 'status', label: '状态', choices: TODO_STATES, initial: todoStatus(todo) },
        { name: 'time', label: '时间', max: 120, initial: todo.time || '' },
        { name: 'due', label: '期限', max: 120, initial: todo.permanent ? '' : todo.due || '' },
        { name: 'promiseType', label: '约定类型', choices: { '': '未明确', ...PROMISE_TYPES }, initial: todo.promiseType || '' },
        { name: 'owner', label: '谁来做（可留空）', max: 100, initial: todo.ownerId || '' },
        { name: 'counterparties', label: '和谁约的', max: 1000, initial: (todo.counterpartyIds || []).join('、') },
        ...(todo.counterparty ? [{ name: 'counterparty', label: '旧存档里的对象', max: Math.max(300, todo.counterparty.length), initial: todo.counterparty }] : []),
        { name: 'people', label: '还有谁参与', max: 1000, initial: people.join('、') },
        ...(!isTodoActive(todo) && todo.statusAwareIds ? [{
            name: 'newNotice', label: '新增人物知情范围', initial: 'none',
            choices: { none: '尚未通知', plan: '仅知道安排', result: '知道安排和结果' },
        }] : []),
        { name: 'permanent', label: '有效期', choices: { no: '限时或未定', yes: '永久' }, initial: todo.permanent ? 'yes' : 'no' },
        { name: 'text', label: '内容', max: 300, required: true, initial: todo.text },
    ];
}

export function editTodo(todo, patch, round, resolvePerson = id => id, storyTime = '') {
    if (readonlyViews.has(todo)) throw Error('无法修改该事项，请刷新后重试');
    const next = { ...todo };
    for (const { name, required, max, choices } of todoEditFields(todo)) {
        if (!Object.hasOwn(patch, name)) continue;
        const value = trim(patch[name]);
        if ((required && !value) || value.length > max || (choices && !Object.hasOwn(choices, value))
            || /[<>\u0000-\u001f]/u.test(value)) throw Error('请检查人物和内容、时间或状态');
        if (name === 'owner') {
            if (!value) delete next.ownerId;
            else {
                const id = resolvePerson(value);
                if (!person(id) || /[、,，;；]/u.test(value)) throw Error('这里请填一位人物的姓名或唯一别名');
                next.ownerId = id;
            }
        } else if (name === 'promiseType') {
            if (value) next.promiseType = value;
            else delete next.promiseType;
        } else if (name === 'counterparties' || name === 'people') {
            if (name === 'counterparties' && (next.kind === 'task' || next.promiseType === 'joint')) continue;
            const ids = [...new Set(value.split(/[、,，;；]/u).map(trim).filter(Boolean).map(resolvePerson))];
            if ((value && !ids.length) || !ids.every(person)) throw Error('请填写有效的人物，重名时用唯一别名');
            if (name === 'counterparties') {
                if (ids.length) next.counterpartyIds = ids;
                else delete next.counterpartyIds;
                continue;
            }
            // Legacy patches put the entire roster in people. The editor sends owner separately.
            const legacyRoster = !['owner', 'promiseType', 'counterparties'].some(key => Object.hasOwn(patch, key))
                && !todo.promiseType && !todo.counterpartyIds;
            if (legacyRoster && todo.ownerId && !ids.includes(todo.ownerId)) {
                if (!ids.length) throw Error('请填写有效的人物');
                next.ownerId = ids[0];
            }
            next.participantIds = ids.filter(id => id !== next.ownerId);
        } else if (name === 'permanent') next.permanent = value === 'yes';
        else if (name !== 'status' && name !== 'newNotice') next[name] = value;
    }
    if (Object.hasOwn(patch, 'owner') && !Object.hasOwn(patch, 'people') && next.participantIds) {
        next.participantIds = next.participantIds.filter(id => id !== next.ownerId);
    }
    if (!next.ownerId && !next.participantIds?.length && (todo.ownerId || todo.participantIds?.length)) {
        throw Error('请至少保留一位参与人');
    }
    if (next.kind === 'task') delete next.permanent;
    reconcilePromiseFields(next);
    if (next.counterpartyIds?.includes(next.ownerId)) throw Error('约定双方不能是同一人');
    if (next.permanent) delete next.due;
    else if (next.due === '永久') throw Error('请将约定的有效期选为永久');
    const statusChanged = patch.status && trim(patch.status) !== todoStatus(todo);
    if (statusChanged) {
        changeStatus(next, trim(patch.status), round, 'player');
        if (!isTodoActive(next)) {
            const prior = !isTodoActive(todo) && todo.statusAwareIds;
            const scope = patch.resultScope || (prior ? 'prior' : 'all');
            if (scope === 'prior' && prior) {
                next.statusAwareIds = prior.filter(id => isTodoListed(next, id));
            } else if (scope === 'selected') {
                const recipients = trim(patch.resultPeople).split(/[、,，;；]/u).map(trim).filter(Boolean).map(resolvePerson);
                if (!recipients.length || recipients.some(id => !isTodoInvolved(next, id) || !isTodoKnown(next, id))) {
                    throw Error('请填写已收到安排的参与人，重名时请用唯一别名');
                }
                next.statusAwareIds = [...new Set(recipients)];
            } else if (scope !== 'all') throw Error('请选择结果通知范围');
        }
    }
    if (relativeDate(next) !== relativeDate(todo)) {
        delete next.timeBase;
        if (relativeDate(next) && parseStoryTime(stamp(storyTime))) next.timeBase = storyTime;
    }
    delete next.inferred;
    next.manual = true;
    // 手改已结算事项的文案或日期不代表补发通知。已看过其他版本的人仍保留原来的安排。
    // 结算名单与改期分别处理。原来没收到安排的人不能仅凭结算推知新安排。
    if (!isTodoActive(next) && next.statusAwareIds && !sameTodoPlan(todo, normalizeItem(next))) {
        const added = planPeople(next).filter(id => !isTodoListed(todo, id));
        const notified = new Set(next.statusAwareIds.filter(id => !added.includes(id)));
        if (statusChanged && patch.resultScope === 'selected') {
            for (const id of added) if (next.statusAwareIds.includes(id)) notified.add(id);
        } else if (!statusChanged && (patch.newNotice === 'plan' || patch.newNotice === 'result')) {
            for (const id of added) notified.add(id);
            if (patch.newNotice === 'result') next.statusAwareIds = [...new Set([...next.statusAwareIds, ...added])];
        }
        next.viewerPlans = preservePreviousPlans(todo, next, notified);
    } else if (next.viewerPlans && !sameTodoPlan(todo, next)) {
        next.viewerPlans = previousViewerPlans(todo);
    }
    if (patch.noticeScope && patch.noticeScope !== 'none') {
        const recipients = [...new Set(trim(patch.noticePeople).split(/[、,，;；]/u).map(trim).filter(Boolean).map(resolvePerson))];
        if (statusChanged || !['plan', 'result'].includes(patch.noticeScope) || !recipients.length || recipients.some(id => !isTodoInvolved(next, id))) {
            throw Error('请填写需要补通知的当事人，重名时用唯一别名');
        }
        applyTodoNotice(todo, next, recipients, patch.noticeScope === 'result' ? recipients : []);
    }
    if (next.viewerPlans) {
        const plans = normalizeViewerPlans(next.viewerPlans, next);
        if (plans) next.viewerPlans = plans;
        else delete next.viewerPlans;
    }
    validateTodo(next);
    return normalizeItem(next);
}

const stamp = value => trim(value).replace(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/u, '$1-$2-$3');

const tomorrow = /^(?:明日|明天|次日|翌日)(?:\s*([01]?\d|2[0-3]):([0-5]\d))?$/u;

function relativeDate(todo) {
    const time = stamp(todo.time), due = stamp(todo.due);
    if (tomorrow.test(time)) return time;
    return tomorrow.test(due) ? due : '';
}

function planTime(value, timeBase) {
    const relative = stamp(value).match(tomorrow);
    if (!relative) return parseStoryTime(stamp(value));
    const base = parseStoryTime(stamp(timeBase));
    if (!base) return null;
    const minute = relative[1] ? Number(relative[1]) * 60 + Number(relative[2]) : null;
    return { calendar: base.calendar, day: base.day + 1, minute };
}

export function isTodoOverdue(todo, storyTime) {
    return isTodoActive(todo) && !todo.permanent
        && compareParsedStoryTime(parseStoryTime(stamp(storyTime)), planTime(todo.due || todo.time, todo.timeBase)) === 'after';
}

function skippedRoutine(todo, previousTime, storyTime, round) {
    if (!isTodoActive(todo) || todo.permanent || todo.manual || todo.viewerPlans || todo.routine === false || todoKind(todo) !== 'task') return false;
    if (!todo.routine && !/(?:例会|晨会|早会|周会|例行巡查|例行巡逻)/u.test(todo.text)) return false;
    if (/是否|决定|选择|退队|退出|签署|签约|合同|表决|投票|比赛|竞赛|承诺|取消|改期|缺席|延期|暂停/u.test(todo.text)) return false;
    if (round && todo.sourceRound === round) return false;
    const time = planTime(todo.time || todo.due, todo.timeBase);
    return compareParsedStoryTime(parseStoryTime(stamp(previousTime)), time) === 'before'
        && compareParsedStoryTime(parseStoryTime(stamp(storyTime)), time) === 'after';
}

// 保留旧的调用入口。过期绝不等于失约，只对真正跳过的日常执行时点作可撤销推断。
export function expireTodosByStoryTime(value, storyTime, previousTime = '', round = 0, previousItems) {
    const before = new Map(normalizeTodoList(previousItems).map(todo => [todo.id, todo]));
    return normalizeTodoList(value).map(todo => {
        // 改期保留原 ID 和创建轮，以改期当天为新参照日。照抄既有安排不会推迟“明日”。
        const previous = before.get(todo.id);
        const relative = relativeDate(todo);
        const moved = previous && relativeDate(previous) !== relative;
        if (relative && (!todo.timeBase || moved || (round && todo.sourceRound === round))) {
            const base = moved || (round && todo.sourceRound === round) ? storyTime
                : (!todo.sourceRound || todo.sourceRound + 1 === round) ? previousTime : '';
            if (parseStoryTime(stamp(base))) todo.timeBase = base;
        }
        return skippedRoutine(todo, previousTime, storyTime, round)
            ? { ...changeStatus(todo, 'completed', round), inferred: true } : todo;
    });
}

// 旧调用方仍使用这个名字。所有状态都跨轮保留，展示和提示分别按需筛选。
export function pruneExpiredCompletedTodos(value) {
    return normalizeTodoList(value);
}

// 只通知部分人员时，结算消息里的文案、时间和期限不能改写所有人都能看到的原安排。
function retainSharedPlan(previous, next) {
    if (!previous?.text || !next.statusAwareIds || isTodoActive(next)) return;
    if (!planPeople(next).every(id => next.statusAwareIds.includes(id))) copyPlan(next, previous);
}

// 旧档未单存名单。沿用当时账本上的人，在名单首次变化之前固定下来。
function withPreviousRoster(plan, previous) {
    return { ...plan, ...(previous.ownerId ? { ownerId: previous.ownerId } : {}),
        participantIds: [...(previous.participantIds || [])] };
}

function previousViewerPlans(previous) {
    const plans = { ...previous.viewerPlans };
    for (const [id, plan] of Object.entries(plans)) {
        if (plan && !hasRoster(plan)) plans[id] = withPreviousRoster(plan, previous);
    }
    return plans;
}

function preservePreviousPlans(previous, next, notified) {
    const plans = previousViewerPlans(previous);
    for (const id of planPeople(next)) {
        if (!notified.has(id) && !Object.hasOwn(plans, id)) {
            plans[id] = isTodoKnown(previous, id) ? planSnapshot(previous) : null;
        }
    }
    return plans;
}

// 改期与结算分开授权。相同安排的重复提取不视作全员收到通知。
function updateViewerPlans(previous, next, informed) {
    if (!Array.isArray(informed)) {
        if (!isTodoActive(next) || !previous.viewerPlans || sameTodoPlan(previous, next)) return;
        // 仅补上约定双方或分类不能顺带透露此前未送达的内容。补通知须明确列人。
        const correction = previous.text === next.text && previous.time === next.time && previous.due === next.due
            && previous.permanent === next.permanent && previous.timeBase === next.timeBase;
        if (correction) next.viewerPlans = previousViewerPlans(previous);
        else delete next.viewerPlans;
        return;
    }
    const notified = new Set(informed.filter(person).map(trim));
    const changed = !sameTodoPlan(previous, next) || planPeople(next).some(id => !isTodoListed(previous, id));
    const plans = changed ? preservePreviousPlans(previous, next, notified) : { ...previous.viewerPlans };
    for (const id of notified) delete plans[id];
    if (Object.keys(plans).length) next.viewerPlans = plans;
    else delete next.viewerPlans;
}

function applyTodoNotice(previous, next, planIds, resultIds = []) {
    const recipients = Array.isArray(planIds) ? planIds.filter(person).map(trim) : [];
    if (!isTodoActive(next)) {
        // 省略结果名单只覆盖当时已收到安排的人。首次补发前固定原范围，空通知和重复通知不改档。
        if (!next.statusAwareIds && [...recipients, ...resultIds].some(id => isTodoListed(next, id) && !isTodoKnown(previous, id))) {
            next.statusAwareIds = [...new Set(planPeople(next))].filter(id => isTodoKnown(previous, id));
        }
        if (next.statusAwareIds && resultIds.length) next.statusAwareIds = [...new Set([...next.statusAwareIds, ...resultIds])];
    }
    if (recipients.length) updateViewerPlans(next, next, recipients);
}

function reconcilePromiseFields(next) {
    if (next.kind === 'task') {
        delete next.promiseType;
        delete next.counterpartyIds;
    }
    if (next.promiseType === 'joint') delete next.counterpartyIds;
    if (next.counterpartyIds || next.promiseType === 'joint') delete next.counterparty;
}

function updateTodo(previous, item, round, raw) {
    const next = { ...previous, ...item, id: previous.id };
    for (const key of ['participantIds', 'awareIds']) {
        if (previous[key] && item[key]) next[key] = [...new Set([...previous[key], ...item[key]])];
    }
    if (previous.sourceRound !== undefined) next.sourceRound = previous.sourceRound;
    if (!item.statusAwareIds || isTodoActive(item)) delete next.statusAwareIds;
    if (raw.permanent === false || item.kind === 'task' || item.due) delete next.permanent;
    reconcilePromiseFields(next);
    requireValid(!next.counterpartyIds?.includes(next.ownerId), 'counterpartyIds');
    if (next.permanent) delete next.due;
    if (relativeDate(next) !== relativeDate(previous)) delete next.timeBase;
    if (raw.status === 'pending' || item.completed || item.status || previous.inferred) {
        changeStatus(next, todoStatus(item), round || item.completedRound, item.completedBy || 'model');
        // 有明确改期通知时，同轮结算也只按改期名单更新各人所见。
        if (!Array.isArray(raw.planAwareIds)) retainSharedPlan(previous, next);
    }
    // 旧协议把仅部分获知的改期也写在 statusAwareIds，不能挪用到下次结算。
    updateViewerPlans(previous, next, raw.planAwareIds ?? (isTodoActive(next) ? item.statusAwareIds : undefined));
    return next;
}

// 不知道谁来做时，不能只凭相同文案把另一组参与人的私事合并进来。
function sameRoster(a, b) {
    const left = a.participantIds || [];
    const right = b.participantIds || [];
    if (a.ownerId !== b.ownerId) return false;
    if (a.ownerId && (!left.length || !right.length)) return true;
    return sameIds(left, right);
}

// 互相答应或大家一起约好时，姓名先后没有方向。沿用原记录的写法，避免换序触发通知。
function reversedAgreement(a, b) {
    if (!a || a.ownerId === b.ownerId || a.promiseType !== b.promiseType) return false;
    if (a.promiseType !== 'joint' && a.promiseType !== 'mutual') return false;
    return JSON.stringify(promiseIdentity(a)) === JSON.stringify(promiseIdentity(b));
}

// 全量账本按输入顺序排列，增量保持原顺序。两种路径都不能因省略、空数组或展示上限丢失旧项。
function mergeItems(previous, incoming, round, incremental) {
    const byId = new Map(previous.map(todo => [todo.id, todo]));
    const byText = new Map();
    const order = new Set();
    function index(todo) {
        const key = textKey(todo.text);
        if (!byText.has(key)) byText.set(key, new Set());
        byText.get(key).add(todo.id);
    }
    for (const todo of previous) index(todo);
    for (const raw of incoming) {
        const item = normalizeItem(raw, true);
        if (!item || raw.status === 'expired') continue;
        let match = byId.get(item.id);
        if (reversedAgreement(match, item)) {
            for (const field of ['ownerId', 'participantIds', 'counterpartyIds']) {
                if (match[field]) item[field] = match[field];
                else delete item[field];
            }
        }
        if (match && !isTodoActive(match)) {
            const rescheduled = (item.time && item.time !== match.time) || (item.due && item.due !== match.due);
            const correction = match.inferred && (item.completed || item.status || raw.status === 'pending' || rescheduled);
            if (!correction) {
                // 通知其余当事人不等于重新结算。复制旧快照也不能刷新手动完成的轮次。
                if (item.ownerId && item.ownerId !== match.ownerId) continue;
                const resultIds = !raw.status || todoStatus(match) === raw.status ? item.statusAwareIds : undefined;
                applyTodoNotice(match, match, raw.planAwareIds, resultIds);
                continue;
            }
        }
        if (match?.ownerId && item.ownerId && match.ownerId !== item.ownerId) {
            if (incremental) throw Error('todosAdd 的 id 指向了另一个人的安排');
            // 保留冲突 ID 到下方检查，避免回退到同文并把旧参与人写到另一人名下。
            match = undefined;
        }
        if (!match) {
            // 取消与失约只认已有 ID。显式指定的未知 ID 也不能靠原文结算。
            if (CLOSED.has(item.status) || (item.id && item.completed)) continue;
            const group = Array.from(byText.get(textKey(item.text)) || [], id => byId.get(id));
            // 改期用原 ID。没有 ID 的同名例会若执行时间不同，必须分别维护和结算。
            const candidates = group.filter(todo => (!item.kind || !todo.kind || item.kind === todo.kind)
                && (!item.time || !todo.time || todo.time === item.time));
            if (candidates.some(todo => reversedAgreement(todo, item))) continue;
            const samePeople = candidates.filter(todo => sameRoster(todo, item));
            const matches = samePeople.filter(todo => todo.promiseType === item.promiseType
                && sameIds(todo.counterpartyIds, item.counterpartyIds));
            // 新旧格式只有一边写了方向时，需要原 ID 才能补齐，避免同文重复或扩散知情范围。
            if (!matches.length && samePeople.some(todo => (!item.promiseType || !todo.promiseType || item.promiseType === todo.promiseType)
                && (!item.counterpartyIds || !todo.counterpartyIds || sameIds(item.counterpartyIds, todo.counterpartyIds)))) continue;
            if (item.id && matches.length) continue;
            if (item.completed && !item.ownerId && group.length) {
                if (group.length !== 1 || group[0].text !== item.text) continue;
                if (item.counterpartyIds && !sameIds(item.counterpartyIds, group[0].counterpartyIds)) continue;
                match = group[0];
            } else if (matches.length) {
                if (matches.length !== 1) continue;
                match = matches[0];
            } else if (group.length && !item.ownerId) {
                // 同文省略执行人时不另建副本。没有指定执行人的不同参与组可以各自建档。
                if (!item.participantIds?.length || group.some(todo => todo.ownerId)) continue;
            }
            if (match && !isTodoActive(match)) continue;
            if (!match && item.id && byId.has(item.id)) item.id = '';
        }
        if (match) byText.get(textKey(match.text)).delete(match.id);
        const id = match?.id || uniqueId(item, byId);
        const todo = updateTodo(match || { id }, item, round, raw);
        if (!match && round) todo.sourceRound = round;
        byId.set(id, todo);
        index(todo);
        order.add(id);
    }
    if (incremental) return [...byId.values()];
    for (const id of byId.keys()) order.add(id);
    return Array.from(order, id => byId.get(id));
}

export function mergeTodoList(previous, incoming, roundNumber = 0) {
    const round = roundOf(roundNumber);
    const todos = normalizeTodoList(previous);
    return Array.isArray(incoming) ? mergeItems(todos, incoming, round, false) : todos;
}

function commands(patch, key) {
    if (patch[key] === undefined) return [];
    requireValid(Array.isArray(patch[key]), key);
    return patch[key];
}

export function applyTodoChanges(previous, patch, roundNumber = 0) {
    requireValid(record(patch) && Object.keys(patch).every(key => PATCH_FIELDS.has(key)), 'changes');
    const round = roundOf(roundNumber);
    const todos = normalizeTodoList(previous);
    const byId = new Map(todos.map(todo => [todo.id, todo]));
    const byText = new Map();
    for (const todo of todos) byText.set(todo.text, byText.has(todo.text) ? null : todo);
    const changes = new Map();
    for (const [key, status] of [['todosComplete', 'completed'], ['todosCancel', 'cancelled'], ['todosExpire', 'missed']]) {
        for (const selector of commands(patch, key)) {
            const id = trim(selector);
            requireValid(status === 'completed' ? id && id.length <= 300 : validId(id), key);
            const todo = byId.get(id) || (status === 'completed' && byText.get(id));
            if (!isTodoActive(todo) && !todo?.inferred) continue;
            if (changes.has(todo.id) && changes.get(todo.id) !== status) throw Error('同一待办不能同时完成、取消或失约');
            changes.set(todo.id, status);
        }
    }
    const additions = [];
    for (let item of commands(patch, 'todosAdd')) {
        if (record(item)) {
            const existing = byId.get(item.id);
            if (existing && !TEXT_FIELDS.some(key => Object.hasOwn(item, key))) item = { ...item, text: existing.text };
            requireValid((!Object.hasOwn(item, 'status') || ((item.status === 'pending' || (existing && Object.hasOwn(TODO_STATES, item.status)))
                && (!changes.has(item.id) || changes.get(item.id) === item.status)))
                && !item.completed && !item.done && !item.completedRound && !item.completedBy && !item.inferred && !item.manual, 'todosAdd');
        }
        validateTodo(item, { fromModel: true });
        // 合并前先区分结算和普通改期，避免把同轮结算的知情人当作改期通知。
        if (changes.has(item.id)) item = { ...item, status: changes.get(item.id) };
        additions.push(item);
    }
    const result = mergeItems(todos, additions, round, true);
    // 选择器针对变更前的账本解析，不会因同轮改写文案而命中新项。
    for (const todo of result) {
        const status = changes.get(todo.id);
        if (status && (isTodoActive(todo) || todo.inferred)) {
            changeStatus(todo, status, round);
            retainSharedPlan(byId.get(todo.id), todo);
        }
    }
    return result;
}
