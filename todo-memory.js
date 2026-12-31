import { compareParsedStoryTime, parseStoryTime } from './story-clock.js';

// 待办以账本键记录参与和知情范围。人物别名在调用方解析，正文和约定对象都不授予知情权。
const TEXT_FIELDS = ['text', 'title', 'content', 'task'];
const PEOPLE = ['participantIds', 'awareIds', 'statusAwareIds'];
const PLAN_FIELDS = ['text', 'time', 'due', 'timeBase', 'counterparty', 'kind', 'permanent', 'routine'];
const DETAILS = ['counterparty', 'time', 'due', 'completedAt', 'timeBase'];
const FLAGS = ['routine', 'permanent', 'inferred', 'manual'];
const FIELDS = new Set(['id', ...TEXT_FIELDS, 'completed', 'done', 'completedRound', 'completedBy',
    'ownerId', ...PEOPLE, ...DETAILS, ...FLAGS, 'source', 'sourceRound', 'status', 'kind', 'planAwareIds']);
// 旧版 expired 由期限自动生成，无法证明当事人真的失约。读档时恢复为待核实。
const CLOSED = new Set(['cancelled', 'missed']);
export const TODO_KINDS = Object.freeze({ task: '待办', promise: '约定' });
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

// 只存各人最后收到的一版安排，不另存结算状态、整条待办或版本历史。
const planPeople = todo => [todo.ownerId, ...(todo.participantIds || []), ...(todo.awareIds || [])].filter(Boolean);
const planSnapshot = todo => Object.fromEntries(PLAN_FIELDS.filter(key => Object.hasOwn(todo, key)).map(key => [key, todo[key]]));

export function sameTodoPlan(a, b) {
    return Boolean(a && b && PLAN_FIELDS.every(key => a[key] === b[key]));
}

function copyPlan(target, source) {
    for (const key of PLAN_FIELDS) {
        if (Object.hasOwn(source, key)) target[key] = source[key];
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
        if (!person(id) || !isTodoKnown(todo, id) || !record(plan) || Object.keys(plan).some(key => !PLAN_FIELDS.includes(key))) {
            if (strict) requireValid(false, 'viewerPlans');
            continue;
        }
        // 上面的字段白名单不允许嵌套其他视角的安排。
        try { validateTodo(plan); } catch (error) {
            if (strict) throw error;
            continue;
        }
        plans.push([id, planSnapshot(plan)]);
    }
    if (plans.length) return Object.fromEntries(plans);
}

export function todoStatus(todo) {
    if (CLOSED.has(todo?.status)) return todo.status;
    return todo?.completed || todo?.done || todo?.status === 'completed' ? 'completed' : 'pending';
}

export function todoKind(todo) {
    return todo.kind === 'promise' || todo.permanent || todo.due === '永久' ? 'promise' : 'task';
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

export function isTodoKnown(todo, id) {
    return isTodoInvolved(todo, id) || (person(id) && Array.isArray(todo?.awareIds) && todo.awareIds.includes(id));
}

// 共用一个事项 ID。收到结算消息前仍按原安排处理，不能从时间或推断标记猜到结果。
// 只读视图不携带真实结果或可序列化的提示，防止误将它当作原记录写回。
const readonlyViews = new WeakSet();
export function todoForViewer(todo, id) {
    if (!isTodoKnown(todo, id)) return null;
    const hiddenStatus = !isTodoActive(todo) && Array.isArray(todo.statusAwareIds) && !todo.statusAwareIds.includes(id);
    if (!hiddenStatus && !todo.viewerPlans) return todo;
    const { viewerPlans, ...visible } = todo;
    if (viewerPlans && Object.hasOwn(viewerPlans, id)) copyPlan(visible, viewerPlans[id]);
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
    for (const key of [...PEOPLE, 'planAwareIds']) {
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

function uniqueId(todo, used) {
    // 无归属旧项保持原来的散列，主责不同的新项不依赖数组顺序分配 ID。
    const base = todo.id || `todo_${hashTodoText(todo.ownerId ? JSON.stringify([todo.ownerId, todo.text]) : todo.text)}`;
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
    return hashTodoText(JSON.stringify([todo.ownerId || '', textKey(todo.text), todo.time || '', todo.due || '',
        todoKind(todo), [...(todo.participantIds || [])].sort()]));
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
    if (readonlyViews.has(todo) || !sameTodoPlan(visible, todo) || todoStatus(visible) !== todoStatus(todo)) {
        throw Error('无法修改该事项，请刷新后重试');
    }
    if (!canCheckTodo(todo)) throw Error('永久约定、失约和已取消的事项请通过编辑修改状态');
    return changeStatus({ ...todo }, completed ? 'completed' : 'pending', round, 'player');
}

export function todoEditFields(todo) {
    const people = [...new Set([todo.ownerId, ...(todo.participantIds || [])].filter(Boolean))];
    return [
        { name: 'kind', label: '分类', choices: TODO_KINDS, initial: todoKind(todo) },
        { name: 'status', label: '状态', choices: TODO_STATES, initial: todoStatus(todo) },
        { name: 'time', label: '时间', max: 120, initial: todo.time || '' },
        { name: 'due', label: '期限', max: 120, initial: todo.permanent ? '' : todo.due || '' },
        { name: 'people', label: '人物（用顿号分隔）', max: 1000, required: true, initial: people.join('、') },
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
        if (name === 'people') {
            const ids = [...new Set(value.split(/[、,，;；]/u).map(trim).filter(Boolean).map(resolvePerson))];
            if (!ids.length || !ids.every(person)) throw Error('请填写有效的人物');
            next.ownerId = ids.includes(todo.ownerId) ? todo.ownerId : ids[0];
            next.participantIds = ids.filter(id => id !== next.ownerId);
        } else if (name === 'permanent') next.permanent = value === 'yes';
        else if (name !== 'status') next[name] = value;
    }
    if (next.kind === 'task') delete next.permanent;
    if (next.permanent) delete next.due;
    else if (next.due === '永久') throw Error('请将约定的有效期选为永久');
    if (patch.status && trim(patch.status) !== todoStatus(todo)) changeStatus(next, trim(patch.status), round, 'player');
    if (relativeDate(next) !== relativeDate(todo)) {
        delete next.timeBase;
        if (relativeDate(next) && parseStoryTime(stamp(storyTime))) next.timeBase = storyTime;
    }
    delete next.inferred;
    next.manual = true;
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

// 改期与结算分开授权。相同安排的重复提取不视作全员收到通知。
function updateViewerPlans(previous, next, informed) {
    if (!previous.text) return;
    const changed = (isTodoActive(next) || Array.isArray(informed)) && !sameTodoPlan(previous, next);
    if (!Array.isArray(informed)) {
        if (changed) delete next.viewerPlans;
        return;
    }
    const notified = new Set(informed.filter(person).map(trim));
    const plans = { ...previous.viewerPlans };
    if (changed) {
        for (const id of planPeople(previous)) {
            if (!notified.has(id) && !Object.hasOwn(plans, id)) plans[id] = planSnapshot(previous);
        }
    }
    for (const id of notified) delete plans[id];
    if (Object.keys(plans).length) next.viewerPlans = plans;
    else delete next.viewerPlans;
}

function updateTodo(previous, item, round, raw) {
    const next = { ...previous, ...item, id: previous.id };
    for (const key of ['participantIds', 'awareIds']) {
        if (previous[key] && item[key]) next[key] = [...new Set([...previous[key], ...item[key]])];
    }
    if (previous.sourceRound !== undefined) next.sourceRound = previous.sourceRound;
    if (!item.statusAwareIds || isTodoActive(item)) delete next.statusAwareIds;
    if (raw.permanent === false || item.kind === 'task' || item.due) delete next.permanent;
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

// 没有主责时，不能只凭相同文案把另一组参与人的私事合并进来。
function sameResponsibility(a, b) {
    const left = a.participantIds || [];
    const right = b.participantIds || [];
    if (a.ownerId !== b.ownerId) return false;
    if (a.ownerId && (!left.length || !right.length)) return true;
    return left.length === right.length && left.every(id => right.includes(id));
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
        if (match && !isTodoActive(match)) {
            const rescheduled = (item.time && item.time !== match.time) || (item.due && item.due !== match.due);
            const correction = match.inferred && (item.completed || item.status || raw.status === 'pending' || rescheduled);
            if (!correction) {
                // 通知其余当事人不等于重新结算。复制旧快照也不能刷新手动完成的轮次。
                if (item.ownerId && item.ownerId !== match.ownerId) continue;
                if (match.statusAwareIds && item.statusAwareIds && (!raw.status || todoStatus(match) === raw.status)) {
                    match.statusAwareIds = [...new Set([...match.statusAwareIds, ...item.statusAwareIds])];
                }
                updateViewerPlans(match, match, raw.planAwareIds);
                continue;
            }
        }
        if (match?.ownerId && item.ownerId && match.ownerId !== item.ownerId) {
            if (incremental) throw Error('todosAdd 的 id 与待办主责人冲突');
            // 保留冲突 ID 到下方检查，避免回退到同文并把旧参与人写到另一主责名下。
            match = undefined;
        }
        if (!match) {
            // 取消与失约只认已有 ID。显式指定的未知 ID 也不能靠原文结算。
            if (CLOSED.has(item.status) || (item.id && item.completed)) continue;
            const group = Array.from(byText.get(textKey(item.text)) || [], id => byId.get(id));
            // 改期用原 ID。没有 ID 的同名例会若执行时间不同，必须分别维护和结算。
            const sameOwner = group.filter(todo => sameResponsibility(todo, item)
                && (!item.kind || !todo.kind || item.kind === todo.kind)
                && (!item.time || !todo.time || todo.time === item.time));
            if (item.id && sameOwner.length) continue;
            if (item.completed && !item.ownerId && group.length) {
                if (group.length !== 1 || group[0].text !== item.text) continue;
                match = group[0];
            } else if (sameOwner.length) {
                if (sameOwner.length !== 1) continue;
                match = sameOwner[0];
            } else if (group.length && !item.ownerId) {
                // 同文省略主责时不另建副本。仅无主责的不同参与组可以各自建档。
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
