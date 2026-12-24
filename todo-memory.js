import { compareStoryTime } from './story-clock.js';

// 待办以账本键记录参与和知情范围。人物别名在调用方解析，正文和约定对象都不授予知情权。
const TEXT_FIELDS = ['text', 'title', 'content', 'task'];
const PEOPLE = ['participantIds', 'awareIds'];
const DETAILS = ['counterparty', 'due', 'source'];
const FIELDS = new Set(['id', ...TEXT_FIELDS, 'completed', 'done', 'completedRound', 'completedBy',
    'ownerId', ...PEOPLE, ...DETAILS, 'sourceRound', 'status']);
const CLOSED = new Set(['cancelled', 'expired']);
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

export function isTodoActive(todo) {
    return Boolean(todo) && !todo.completed && !todo.done && todo.status !== 'completed' && !CLOSED.has(todo.status);
}

export function isTodoInvolved(todo, id) {
    return person(id) && (todo?.ownerId === id || (Array.isArray(todo?.participantIds) && todo.participantIds.includes(id)));
}

export function isTodoKnown(todo, id) {
    return isTodoInvolved(todo, id) || (person(id) && Array.isArray(todo?.awareIds) && todo.awareIds.includes(id));
}

function requireValid(condition, field) {
    if (!condition) throw Error(`待办 ${field} 格式无效`);
}

// 备份和全量模型记录共用的严格入口。旧档可用别名和 completed 状态，新记录允许 id 留空。
export function validateTodo(todo) {
    const item = typeof todo === 'string' ? { text: todo } : todo;
    requireValid(record(item), 'todo');
    for (const key of Object.keys(item)) requireValid(FIELDS.has(key), key);
    requireValid(trim(textOf(item)), 'text');
    for (const key of TEXT_FIELDS) {
        if (Object.hasOwn(item, key)) requireValid(trim(item[key]) && item[key].trim().length <= 300, key);
    }
    if (Object.hasOwn(item, 'id')) requireValid(item.id === '' || validId(item.id), 'id');
    if (Object.hasOwn(item, 'ownerId')) requireValid(item.ownerId === '' || person(item.ownerId), 'ownerId');
    for (const key of PEOPLE) {
        if (!Object.hasOwn(item, key)) continue;
        requireValid(Array.isArray(item[key]), key);
        for (const id of item[key]) requireValid(person(id), key);
    }
    for (const key of DETAILS) {
        if (Object.hasOwn(item, key)) requireValid(typeof item[key] === 'string', key);
    }
    for (const key of ['sourceRound', 'completedRound']) {
        if (Object.hasOwn(item, key)) requireValid(validRound(item[key]), key);
    }
    for (const key of ['completed', 'done']) {
        if (Object.hasOwn(item, key)) requireValid(typeof item[key] === 'boolean', key);
    }
    if (Object.hasOwn(item, 'status')) requireValid(CLOSED.has(item.status) || item.status === 'completed', 'status');
    if (Object.hasOwn(item, 'completedBy')) requireValid(['', 'player', 'model'].includes(item.completedBy), 'completedBy');
    const done = item.completed || item.done || item.status === 'completed';
    if (done) requireValid(!CLOSED.has(item.status) && item.completed !== false && item.done !== false, 'completed');
    else requireValid(!item.completedRound && !item.completedBy, 'completedRound/completedBy');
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
function normalizeItem(value) {
    const item = typeof value === 'string' ? { text: value } : value;
    if (!record(item)) return null;
    const text = trim(textOf(item)).slice(0, 300);
    if (!text) return null;
    const id = trim(item.id);
    const status = trim(item.status).toLowerCase();
    const completed = !CLOSED.has(status) && (item.completed === true || item.done === true
        || trim(item.completed).toLowerCase() === 'true' || status === 'completed');
    const todo = {
        id: validId(id) ? id : '', text, completed,
        completedRound: completed ? roundOf(item.completedRound) : 0,
        completedBy: completed && ['player', 'model'].includes(item.completedBy) ? item.completedBy : '',
    };
    if (CLOSED.has(status)) todo.status = status;
    if (person(item.ownerId)) todo.ownerId = item.ownerId.trim();
    for (const key of PEOPLE) {
        if (Array.isArray(item[key])) todo[key] = [...new Set(item[key].filter(person).map(trim))];
    }
    for (const key of DETAILS) if (trim(item[key])) todo[key] = item[key].trim();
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

function retainCurrentTodos(todos, round) {
    return todos.filter(todo => !todo.completed || !round || todo.completedRound >= round);
}

export function expireTodosByStoryTime(value, storyTime) {
    const todos = normalizeTodoList(value);
    if (typeof storyTime !== 'string' || !storyTime.trim()) return todos;
    return todos.map(todo => {
        if (!isTodoActive(todo) || !todo.due) return todo;
        // Only comparable, explicitly parseable story timestamps can expire a promise.
        return compareStoryTime(storyTime, todo.due) === 'after' ? { ...todo, status: 'expired' } : todo;
    });
}

export function pruneExpiredCompletedTodos(value, roundNumber = 0) {
    return retainCurrentTodos(normalizeTodoList(value), roundOf(roundNumber));
}

function updateTodo(previous, item, round) {
    const next = { ...previous, ...item, id: previous.id };
    for (const key of PEOPLE) {
        if (previous[key] && item[key]) next[key] = [...new Set([...previous[key], ...item[key]])];
    }
    if (previous.sourceRound !== undefined) next.sourceRound = previous.sourceRound;
    if (item.completed) {
        next.completedRound = round || item.completedRound;
        next.completedBy = item.completedBy || 'model';
    }
    return next;
}

// 没有主责时，不能只凭相同文案把另一组参与人的私事合并进来。
function sameResponsibility(a, b) {
    if (a.ownerId || b.ownerId) return a.ownerId === b.ownerId;
    const left = a.participantIds || [];
    const right = b.participantIds || [];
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
        const item = normalizeItem(raw);
        if (!item) continue;
        let match = byId.get(item.id);
        if (match && !isTodoActive(match)) continue;
        if (match?.ownerId && item.ownerId && match.ownerId !== item.ownerId) {
            if (incremental) throw Error('todosAdd 的 id 与待办主责人冲突');
            // 保留冲突 ID 到下方检查，避免回退到同文并把旧参与人写到另一主责名下。
            match = undefined;
        }
        if (!match) {
            // 取消与失效只认已有 ID。显式指定的未知 ID 也不能靠原文结算。
            if (CLOSED.has(item.status) || (item.id && item.completed)) continue;
            const group = Array.from(byText.get(textKey(item.text)) || [], id => byId.get(id));
            const sameOwner = group.filter(todo => sameResponsibility(todo, item));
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
        const todo = updateTodo(match || { id }, item, round);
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
    // 先用完整旧账本匹配，再清理上轮完成项。否则照抄会令其复活，歧义原文也会误中另一人。
    const todos = normalizeTodoList(previous);
    const merged = Array.isArray(incoming) ? mergeItems(todos, incoming, round, false) : todos;
    return retainCurrentTodos(merged, round);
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
    for (const [key, status] of [['todosComplete', 'completed'], ['todosCancel', 'cancelled'], ['todosExpire', 'expired']]) {
        for (const selector of commands(patch, key)) {
            const id = trim(selector);
            requireValid(status === 'completed' ? id && id.length <= 300 : validId(id), key);
            const todo = byId.get(id) || (status === 'completed' && byText.get(id));
            if (!isTodoActive(todo)) continue;
            if (changes.has(todo.id) && changes.get(todo.id) !== status) throw Error('同一待办不能同时完成、取消或失效');
            changes.set(todo.id, status);
        }
    }
    const additions = [];
    for (let item of commands(patch, 'todosAdd')) {
        if (record(item)) {
            const existing = byId.get(item.id);
            if (existing && !TEXT_FIELDS.some(key => Object.hasOwn(item, key))) item = { ...item, text: existing.text };
            requireValid(!Object.hasOwn(item, 'status') && !item.completed && !item.done
                && !item.completedRound && !item.completedBy, 'todosAdd');
        }
        validateTodo(item);
        additions.push(item);
    }
    const result = mergeItems(todos, additions, round, true);
    // 选择器针对变更前的账本解析，不会因同轮改写文案而命中新项。
    for (const todo of result) {
        const status = changes.get(todo.id);
        if (status === 'completed') Object.assign(todo, { completed: true, completedRound: round, completedBy: 'model' });
        else if (status) todo.status = status;
    }
    return retainCurrentTodos(result, round);
}
