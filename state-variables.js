// Generic character state variables. The engine does not assume a fixed set of
// relationship or status-bar keys. Values remain JSON data so numeric counters,
// booleans, lists, nested MVU-style objects and one-off fields can share one
// durable path through snapshots and deltas.

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_DEPTH = 8;
export const MAX_VARIABLE_KEYS = 256;
// A delta can delete every old key and add a disjoint set in the same round.
export const MAX_VARIABLE_OPERATIONS = 2 * MAX_VARIABLE_KEYS;
const MAX_ARRAY = 256;
const MAX_STRING = 4000;

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.prototype.toString.call(value) === '[object Object]';
const validKey = key => typeof key === 'string' && key.trim().length > 0 && key.length <= 100 && !UNSAFE_KEYS.has(key);

function invalid(strict, message) {
    if (strict) throw Error(message);
    return undefined;
}

function normalize(value, depth, strict, seen) {
    if (depth > MAX_DEPTH) return invalid(strict, '状态变量嵌套过深');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (Number.isFinite(value)) return value;
        return invalid(strict, '状态变量包含无效数字');
    }
    if (typeof value === 'string') return value.length <= MAX_STRING
        ? value
        : invalid(strict, '状态变量文本过长');
    if (!Array.isArray(value) && !record(value)) return invalid(strict, '状态变量必须是 JSON 值');
    if (Array.isArray(value) && value.length > MAX_ARRAY) return invalid(strict, '状态变量数组过长');
    if (seen.has(value)) return invalid(strict, '状态变量不能包含循环引用');
    seen.add(value);
    if (Array.isArray(value)) {
        const result = [];
        for (const item of value) {
            const next = normalize(item, depth + 1, strict, seen);
            if (next !== undefined) result.push(next);
        }
        seen.delete(value);
        return result;
    }
    const keys = Object.keys(value);
    if (keys.length > MAX_VARIABLE_KEYS) {
        seen.delete(value);
        return invalid(strict, '状态变量字段过多');
    }
    const result = {};
    for (const key of keys) {
        if (!validKey(key)) {
            if (strict) throw Error('状态变量字段名无效');
            continue;
        }
        const next = normalize(value[key], depth + 1, strict, seen);
        if (next !== undefined) result[key] = next;
    }
    seen.delete(value);
    return result;
}

// A replacement delta may start at any depth inside variables. Use the same
// limits as a full snapshot, including the path already consumed by the delta.
export function normalizeVariableAtPath(value, path, { strict = false } = {}) {
    if (!path.every(validKey)) return invalid(strict, '状态变量字段名无效');
    if (!path.length && !record(value)) return invalid(strict, '状态变量必须是对象');
    return normalize(value, path.length, strict, new Set());
}

export function normalizeStateVariables(value, options) {
    return value === undefined ? {} : normalizeVariableAtPath(value, [], options) || {};
}

// Both inputs are detached by normalizeStateVariables. Null is data and never
// deletes a key. Only explicit removal paths can remove an existing value.
function merge(result, patch) {
    for (const [key, value] of Object.entries(patch)) {
        if (record(value) && Object.hasOwn(result, key) && record(result[key])) merge(result[key], value);
        else result[key] = value;
    }
}

export function mergeStateVariables(previous, patch, remove = [], names) {
    if (!Array.isArray(remove) || remove.length > MAX_VARIABLE_KEYS) throw Error('variablesRemove 必须为变量路径数组');
    const targetKey = name => {
        const key = names?.get(name.trim().normalize('NFKC').toLowerCase());
        return validKey(key) ? key : name;
    };
    function resolveTargets(values) {
        if (names && record(values.relationships)) {
            const targets = {};
            for (const [name, data] of Object.entries(values.relationships)) {
                merge(targets, { [targetKey(name)]: data });
            }
            values.relationships = targets;
        }
        return values;
    }
    const result = resolveTargets(normalizeStateVariables(previous));
    if (patch !== undefined) merge(result, resolveTargets(normalizeStateVariables(patch, { strict: true })));
    for (const key of remove) {
        const parts = typeof key === 'string' ? key.split('.') : Array.isArray(key) ? [...key] : key;
        if (!Array.isArray(parts) || !parts.length || parts.length > MAX_DEPTH || !parts.every(validKey)) {
            throw Error('状态变量删除路径无效');
        }
        // Resolve after parsing. A ledger key may itself contain a literal dot.
        if (parts.length > 1 && parts[0] === 'relationships') parts[1] = targetKey(parts[1]);
        let target = result;
        const parents = [];
        for (const part of parts.slice(0, -1)) {
            if (!Object.hasOwn(target, part) || !record(target[part])) { target = null; break; }
            parents.push([target, part]);
            target = target[part];
        }
        if (!target || !Object.hasOwn(target, parts.at(-1))) continue;
        delete target[parts.at(-1)];
        for (const [parent, part] of parents.reverse()) {
            if (Object.keys(parent[part]).length) break;
            delete parent[part];
        }
    }
    return normalizeStateVariables(result, { strict: true });
}

// Keep the path as separate keys so a literal "a.b" cannot collide with a.b.
export function stateVariableRows(variables) {
    const rows = new Map();
    function visit(path, current) {
        if (record(current) && Object.keys(current).length) {
            for (const [key, child] of Object.entries(current)) visit([...path, key], child);
        } else {
            rows.set(JSON.stringify(path), { path, label: path.join(' › '), value: JSON.stringify(current) });
        }
    }
    for (const [key, current] of Object.entries(normalizeStateVariables(variables))) visit([key], current);
    return rows;
}
