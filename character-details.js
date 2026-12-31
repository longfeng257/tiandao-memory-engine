import { mergeStateVariables, normalizeStateVariables } from './state-variables.js';

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const clean = (value, max) => typeof value === 'string' && value.trim().length <= max
    && !/[<>\u0000-\u001f]/u.test(value) ? value.trim() : '';
const validRound = n => Number.isSafeInteger(n) && n >= 0;
const idOf = id => clean(id, 100) && !/^(?:__proto__|prototype|constructor)$/iu.test(id.trim()) ? id.trim() : '';
const signature = row => JSON.stringify([row.time, row.place, row.body]);

// The ledger owns these rows. A model supplies a local id, never a source round,
// a quotation, or a second person's account of the same incident.
export function normalizeDetails(value, { strict = false, stored = true } = {}) {
    if (value === undefined) return [];
    const invalid = () => { if (strict) throw Error('人物经历或知情范围须为含稳定 id 和内容的数组'); };
    if (!Array.isArray(value) || (!stored && value.length > 100)) { invalid(); return []; }
    const rows = new Map();
    for (const raw of value) {
        const id = idOf(raw?.id), body = clean(raw?.body, 1000);
        const time = clean(raw?.time, 100), place = clean(raw?.place, 200);
        if (!id || !body || (raw.time != null && raw.time !== '' && !time)
            || (raw.place != null && raw.place !== '' && !place)
            || (stored && raw.sourceRound !== undefined && !validRound(raw.sourceRound))) { invalid(); continue; }
        rows.set(id, { id, body, ...(time ? { time } : {}), ...(place ? { place } : {}),
            ...(stored && validRound(raw.sourceRound) ? { sourceRound: raw.sourceRound } : {}) });
    }
    return [...rows.values()];
}

function removeIds(value = []) {
    if (!Array.isArray(value) || value.length > 100 || !value.every(idOf)) throw Error('人物经历或知情删除须为稳定 id 数组');
    return new Set(value.map(idOf));
}

export function characterKnowledge(info = {}) {
    const rows = normalizeDetails(info.knowledge).filter(row => row.id !== 'viewTarget' || info.viewTargetVisible !== false);
    const body = clean(info.viewTarget, 1000);
    if (body && info.viewTargetVisible !== false && !rows.some(row => row.id === 'viewTarget' || row.body === body)) {
        rows.push({ id: 'viewTarget', body, sourceRound: validRound(info.viewSeenRound) ? info.viewSeenRound : 0 });
    }
    return rows.sort((a, b) => (a.sourceRound || 0) - (b.sourceRound || 0));
}

function mergeDetails(previous, patch, field, roundNumber) {
    const experience = field === 'experiences';
    const initial = experience ? normalizeDetails(previous.experiences) : characterKnowledge(previous);
    const rows = new Map(initial.map(row => [row.id, row]));
    const added = normalizeDetails(patch[field], { strict: true, stored: false });
    if (!experience && !added.some(row => row.id === 'viewTarget')
        && (patch.viewTarget !== undefined || patch.viewTargetVisible !== undefined)) {
        const body = clean(patch.viewTarget ?? previous.viewTarget, 1000);
        if (!body || patch.viewTargetVisible === false || added.some(row => row.body === body)) rows.delete('viewTarget');
        else if (body === previous.viewTarget && !rows.has('viewTarget') && validRound(previous.viewSeenRound)) {
            // Revealing a hidden legacy observation is not a new discovery.
            rows.set('viewTarget', { id: 'viewTarget', body, sourceRound: previous.viewSeenRound });
        } else added.push({ id: 'viewTarget', body });
    }
    for (const id of removeIds(patch[field + 'Remove'])) rows.delete(id);
    const byValue = new Map([...rows.values()].map(row => [signature(row), row.id]));
    for (const row of added) {
        const prior = rows.get(row.id);
        if (prior) {
            // A continuing event keeps its start. A correction to a belief is
            // dated when the owner learned it, not when the event happened.
            if (experience || row.body === prior.body) {
                if (prior.time && (experience || !row.time)) row.time = prior.time;
                if (prior.place && (experience || !row.place)) row.place = prior.place;
            }
            if (signature(prior) === signature(row)) continue;
            byValue.delete(signature(prior));
        }
        if (byValue.has(signature(row))) {
            // A correction can converge on an existing fact. Retain only one
            // account and never leave the corrected belief in the other row.
            if (prior) rows.delete(row.id);
            continue;
        }
        rows.set(row.id, { ...row, sourceRound: validRound(roundNumber) ? roundNumber : 0 });
        byValue.set(signature(row), row.id);
    }
    return [...rows.values()].sort((a, b) => (a.sourceRound || 0) - (b.sourceRound || 0));
}

const relational = /^(?:relationships?|relations?|affection|favor(?:ability)?|trust|intimacy|attitude|rapport|好感|心动|信任|亲密|戒备|警惕|敌意|亲近|爱意|态度|关系|人物关系|人际关系)/iu;
const relationPath = path => path.some(key => relational.test(key) || /(?:好感|心动|信任|亲密|戒备|警惕|关系阶段)[值度]?$/u.test(key));
export const statusNumber = value => Number.isFinite(value) || (typeof value === 'string'
    && /^-?\d+(?:\.\d+)?(?:\/\d+|[%％]|两|枚|点|℃|°C)?$/u.test(value));
const pathValue = (values, path) => path.reduce((obj, key) => record(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined, values);

// Provenance is attached to the *current* cell, not to an earlier copy of its
// value. Segment arrays retain literal periods in names and variable labels.
export function statusPaths(paths, variables, strict = false) {
    if (paths === undefined) return [];
    const result = new Map();
    const invalid = () => { if (strict) throw Error('人物状态栏数值来源路径无效'); };
    if (!Array.isArray(paths)) { invalid(); return []; }
    for (const path of paths) {
        if (!Array.isArray(path) || ![1, 3].includes(path.length) || !path.every(idOf)
            || (path.length === 3 && !['relationships', 'relationship'].includes(path[0]))
            || !statusNumber(pathValue(variables, path))) { invalid(); continue; }
        result.set(JSON.stringify(path), [...path]);
    }
    return [...result.values()];
}

function filterVariables(values, allow, path = []) {
    const result = {};
    for (const [key, value] of Object.entries(values)) {
        const next = [...path, key];
        if (record(value)) {
            const nested = filterVariables(value, allow, next);
            if (Object.keys(nested).length || (!Object.keys(value).length && allow(next))) result[key] = nested;
        } else if (allow(next)) result[key] = Array.isArray(value) ? filterItems(value, allow, next) : value;
    }
    return result;
}

function filterItems(items, allow, path) {
    return items.map(value => record(value) ? filterVariables(value, allow, path)
        : Array.isArray(value) ? filterItems(value, allow, path) : value);
}

export function roleplayVariables(info = {}, { relationshipMemory = true, owner = true } = {}) {
    if (!owner) return {};
    const values = normalizeStateVariables(info.variables);
    if (relationshipMemory) return values;
    const allowed = new Set(statusPaths(info.statusVariablePaths, values).map(path => JSON.stringify(path)));
    return filterVariables(values, path => !relationPath(path) || allowed.has(JSON.stringify(path)));
}

export function mergeDetailsAndVariables(previous, patch, roundNumber, names, { relationshipMemory = true } = {}) {
    const result = {};
    for (const field of ['experiences', 'knowledge']) {
        const rows = mergeDetails(previous, patch, field, roundNumber);
        if (rows.length) result[field] = rows;
    }
    let update = mergeStateVariables({}, patch.variables, [], names);
    let remove = patch.variablesRemove;
    if (!relationshipMemory) {
        update = filterVariables(update, path => !relationPath(path));
        if (Array.isArray(remove) && remove.length) {
            // Validate the full command before dropping disabled relationship paths.
            mergeStateVariables({}, undefined, remove);
            remove = remove.filter(key => !relationPath(Array.isArray(key) ? key : key.split('.')));
        }
    }
    const variables = mergeStateVariables(previous.variables, update, remove, names);
    if (Object.keys(variables).length) result.variables = variables;
    const paths = statusPaths(previous.statusVariablePaths, variables)
        .filter(path => pathValue(update, path) === undefined);
    if (paths.length) result.statusVariablePaths = paths;
    return result;
}
