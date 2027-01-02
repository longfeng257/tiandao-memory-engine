import {
    applyStateChanges, deepClone, getStateLedgerCursor, isTodoActive, ledgerItemIdentity,
    formatRemovedItem, formatWearText, normalizeCharacterItems, parseRoundRange, resolveStateLedgerAfterEntry,
} from './memory-engine.js';
import { normalizeGrowth, normalizeGrowthRemovals } from './character-memory.js';
import { containsEvidence } from './evidence-view.js';
import { describeTodo, filterDeletedTodos, isTodoListed, TODO_KINDS, TODO_STATES, todoKind, todoStatus, validateTodo } from './todo-memory.js';
import { PROMISE_RULE } from './state-protocol.js';

const lists = ['inventory', 'placedItems'];
const commands = lists.flatMap(field => [field + 'Add', field + 'Remove']);
const statusFields = ['location', 'addressing', 'bodyStatus', 'statusAndAction', 'wear', 'present', 'viewTarget', 'viewTargetVisible'];
const todoCommands = ['todosAdd', 'todosComplete', 'todosCancel', 'todosExpire'];
const todoFields = ['id', 'kind', 'text', 'ownerId', 'participantIds', 'awareIds', 'counterparty', 'promiseType', 'counterpartyIds',
    'time', 'due', 'permanent', 'routine'];
const awaitingPlan = todo => Object.keys(todo?.viewerPlans || {});
const labels = { inventory: '随身', placedItems: '放置', location: '地点', addressing: '称呼', bodyStatus: '身体状态',
    statusAndAction: '行动', wear: '穿戴', present: '在场', viewTarget: '视线', viewTargetVisible: '视线可见' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(obj, k)).map(k => [k, obj[k]]));
const text = value => typeof value === 'string' && value.trim();
const record = value => value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value));
const character = (ledger, name) => Object.hasOwn(ledger.characters, name) && !['__proto__', 'constructor', 'prototype'].includes(name)
    && record(ledger.characters[name]) ? ledger.characters[name] : null;
function check(ok, message) { if (!ok) throw Error(message); }
function only(value, fields) {
    check(record(value) && Object.keys(value).every(k => fields.includes(k)), '含未选择、未知或受保护的字段');
}

// Extra guard for old descriptions where distinguishing details follow a colon.
function itemInfo(value) {
    const id = ledgerItemIdentity(value);
    const base = id.replace(/\([^()]*\)/g, '');
    const raw = value.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    const numbers = raw.match(/(?:编号|序号|型号|no\.?|#)[:：-]?[a-z0-9一二三四五六七八九十零-]+|[a-z]*\d+[a-z]*|[一二三四五六七八九十]+号/g) || [];
    const colors = raw.match(/[深浅暗淡亮鲜浓墨绛橘粉玫天湖宝藏酒米]?[红橙黄绿青蓝紫黑白灰棕褐金银粉]/g) || [];
    const owners = [...raw.matchAll(/(?:所有[者人]|持有[者人]|主人|归属|属于|物主)[:：为是]?([^(),;。:]+)|(?:^|[(,;:])([^(),;:]+?)(?:的|专用|所有)/g)]
        .map(m => m[1] || m[2]);
    const marks = [numbers, colors, owners].map(values => [...new Set(values)].sort().join('|'));
    const stem = base.replace(/手机|移动电话|智能电话/g, '手机').replace(/钥匙串|锁匙/g, '钥匙')
        .replace(/项坠|吊坠/g, '挂坠').replace(/指环/g, '戒指').replace(/手提包|挎包/g, '包')
        .replace(/衬衣/g, '衬衫').replace(/色|的/g, '');
    return { value, id, base, marks, stem };
}
function compatible(a, b) {
    return a.marks.every((mark, i) => !mark || !b.marks[i] || mark === b.marks[i]);
}
function resembles(a, b) {
    if (a.id === b.id || a.base === b.base || a.stem === b.stem) return true;
    const [short, long] = a.stem.length <= b.stem.length ? [a.stem, b.stem] : [b.stem, a.stem];
    return short.length >= 2 && (long.includes(short) || long.endsWith(short.slice(-2)));
}
function locked(info, item) {
    return (info.removedItemsLock || []).some(raw => {
        const lock = itemInfo(raw);
        return lock.id === item.id || (resembles(lock, item) && compatible(lock, item));
    });
}
function occurrences(info) {
    return lists.flatMap(field => (info[field] || []).filter(text).map(value => ({ ...itemInfo(value), field })));
}
function itemText(entry) { return `${labels[entry.field]}·${entry.value}`; }

export function scanLedgerCleanup(memory, scopes, rows, warnings) {
    if (!scopes.has('items')) return;
    const owners = new Map();
    for (const [name, info] of Object.entries(memory.stateLedger.characters)) {
        const groups = new Map();
        for (const item of occurrences(info)) {
            if (!item.id) { warnings.push(`${name} 的物品缺少稳定名称：${item.value}`); continue; }
            if (!groups.has(item.id)) groups.set(item.id, []);
            groups.get(item.id).push(item);
        }
        const candidates = [];
        for (const [id, group] of groups) {
            const keep = group.at(-1);
            if (owners.has(id)) warnings.push(`${owners.get(id)} 与 ${name} 都有「${keep.value}」，请核对归属，不跨人合并。`);
            else owners.set(id, name);
            if (locked(info, keep)) { warnings.push(`${name} 的「${keep.value}」涉及卸装锁，已保留。`); continue; }
            if (group.length === 1) { candidates.push(keep); continue; }
            if (!group.every(item => same(item.marks, keep.marks))) {
                warnings.push(`${name} 的「${keep.base}」编号、颜色或所有者有歧义，已保留。`);
                continue;
            }
            const safe = group.every(item => item.field === keep.field);
            if (!safe) warnings.push(`${name} 的「${keep.value}」同时出现在随身与放置清单，请确认去向。`);
            suggest(group, keep, safe);
        }
        const ambiguous = new Set();
        for (const a of candidates) {
            if (a.id !== a.base) continue;
            const similar = candidates.filter(b => b !== a && resembles(a, b) && compatible(a, b));
            if (similar.length > 1) {
                ambiguous.add(a);
                warnings.push(`${name} 的「${a.value}」对应多个相似物品，无法凭裸名判断保留项。`);
            }
        }
        for (const [i, a] of candidates.entries()) {
            for (const b of candidates.slice(i + 1)) {
                if (!resembles(a, b) || ambiguous.has(a) || ambiguous.has(b)) continue;
                if (!compatible(a, b) || (a.base === b.base && a.id !== a.base && b.id !== b.base)) {
                    warnings.push(`${name} 的「${a.value}」与「${b.value}」特征不同，请勿用裸名合并。`);
                    continue;
                }
                const keep = a.id.length > b.id.length ? a : b;
                const other = keep === a ? b : a;
                if (other.marks.some((mark, j) => mark && !keep.marks[j])) continue;
                suggest([a, b], keep, false);
            }
        }
        function suggest(group, keep, safe) {
            const ids = new Set(group.map(item => item.id));
            const read = current => occurrences(current).filter(item => ids.has(item.id));
            const expected = read(info);
            const title = `${name} · ${safe ? '物品去重' : '疑似同物，确认保留项'}`;
            rows.push({ title, before: group.map(itemText).join('、'), after: itemText(keep), safe,
                evidence: safe ? '同一人物、同一清单、相同物品标识，保留最后一次记录。' : '名称相近或所在清单不同，仅在确认是同一实物后勾选。',
                apply(draft) {
                    const current = character(draft.stateLedger, name);
                    check(current && same(read(current), expected) && !group.some(item => locked(current, item)), `${title}冲突：物品或卸装锁已变化`);
                    for (const field of new Set(group.map(item => item.field))) {
                        const list = current[field];
                        const index = keep.field !== field ? -1 : field === 'placedItems' || !safe
                            ? list.lastIndexOf(keep.value) : list.findIndex(v => ids.has(ledgerItemIdentity(v)));
                        current[field] = list.flatMap((v, i) => i === index ? [keep.value] : ids.has(ledgerItemIdentity(v)) ? [] : [v]);
                    }
                } });
        }
    }
}

export function ledgerCleanupRequest(memory, scopes) {
    const context = {};
    const rules = [
        '返回 {"edits":[{"changes":{}}]}，无修正返回 {"edits":[]}。每组只处理一件事，不能漏掉关联方。',
        '按时间顺序逐人核对同一事项，采用本段末次明确结果。只报明确的遗漏、矛盾或重复，不改写同义描述。按本人当时所知简述，不附引文或对话。计划、猜测、回忆均不算已经发生。',
        '参考是当前账本。只根据本段明确事实校正仍有效的当前记录，不重放早期过程，不因未提及而删除。人物仅用已有账本键，禁止修改身份、时间、轮次或未列字段。',
    ];
    if (['characters', 'items', 'growth', 'todos'].some(k => scopes.has(k))) {
        const fields = ['canonicalName', 'aliases'];
        if (scopes.has('items')) fields.push(...lists, 'removedItemsLock');
        if (scopes.has('characters')) fields.push(...statusFields);
        context.characters = Object.fromEntries(Object.entries(memory.stateLedger.characters).map(([name, info]) => {
            const current = pick(info, fields);
            if (typeof current.wear === 'string') current.wear = formatWearText(current.wear);
            if (Array.isArray(current.removedItemsLock)) current.removedItemsLock = current.removedItemsLock.map(formatRemovedItem);
            if (scopes.has('growth')) current.growth = (info.growth || []).filter(g => g.dimension !== 'relationship')
                .map(g => pick(g, ['dimension', 'key', 'state', 'time', 'trigger']));
            return [name, current];
        }));
    }
    if (scopes.has('characters')) rules.push(`changes.characters[人物键] 可写 ${statusFields.join('、')}，present 和 viewTargetVisible 为布尔，其余为当前完整文本，地点和称呼必须有原文依据。present 按段末实际在场判断，转述和远程联络不算到场。addressing 写明谁如何称呼谁，保留其余有效称呼，仅全部失效时用空字符串。wear 每件用“衣服名：介绍”，按顿号分隔，保留名称中的颜色、编号、所有者，只写实际穿戴，不追加括号标签。不得解除卸装锁。`);
    if (scopes.has('items')) rules.push(`changes.characters[人物键] 仅用 ${commands.join('、')} 字符串数组操作物品，每组一件。沿用含颜色、编号、所有者的稳定名称，冒号后写现状。转交、放下、取回须同组写出来源 Remove 与目标 Add。同物异名须有明确同一实物证据，Remove 旧名并 Add 保留项。穿戴中或已脱下的衣物不得新增到随身或放置物品。不得操作卸装锁。`);
    if (scopes.has('growth')) rules.push('changes.characters[人物键].growth 用 [{dimension,key,state}]，可附 trigger、time。growthRemove 用 [{dimension,key}] 精确删除。dimension 仅 lifeStage、nature、cognition、personality、values，前两者以维度名为 key。只记有明确依据的变化，trigger 写具体契机。回忆或重复总结同一件事不算新依据。不要返回历史或关系。');
    if (scopes.has('todos')) {
        context.todosAndPromises = (memory.stateLedger.todosAndPromises || []).filter(t => isTodoActive(t) || t.inferred || awaitingPlan(t).length)
            .map(t => typeof t === 'string' ? { text: t } : pick(t, [...todoFields, 'statusAwareIds', 'status', 'completed', 'completedAt', 'inferred']));
        rules.push(`changes.todosAdd 使用 [{${todoFields.join(',')},planAwareIds}]，只收明确要跨轮跟进的事项。新增省略 id，改期沿用唯一原 id。kind 用 task 记工作事件，promise 记已说定的生活约定。time 是执行时间，due 是最后期限。仅永久约定设 permanent=true，只有无决策的例行安排设 routine=true。参与者和知情者为人物键数组，旁听者只列 awareIds。`,
            PROMISE_RULE,
            '私下变更用 planAwareIds 列出实际获知新安排的人物键，包括知道变更的当事人，其余人各自沿用旧安排。全员已知新安排才省略。补通知只写 {id,planAwareIds}，仅列新获知安排的人，不代表得知结算结果。',
            '明确完成用 todosComplete，明确取消用 todosCancel，明确失约用 todosExpire，只用已有事项的 id 数组。不得在 todosAdd 中填写结算字段。可纠正 inferred 跳时推断，逾期不得自动判失约。已确认结算的事项只允许补通知原有安排。');
    }
    return { instruction: rules.join('\n'), context: deepClone(context) };
}

// An edit is a transaction. Each part observes and writes only the selected slot.
// Re-check every observation before touching the draft, including both sides of transfers.
function statusPart(ledger, name, key, value, round, visible) {
    const info = character(ledger, name);
    const fields = [key];
    const patch = { [key]: value };
    let stamp;
    if (key === 'location' || key === 'addressing') {
        stamp = key + 'Round';
        fields.push(stamp);
    } else if (key === 'viewTarget' || key === 'viewTargetVisible') {
        stamp = 'viewSeenRound';
        if (visible !== undefined) patch.viewTargetVisible = visible;
        fields.splice(0, 1, 'viewTarget', 'viewTargetVisible', stamp);
    } else if (key === 'present') {
        stamp = 'lastSeenRound';
        fields.push(stamp);
    } else if (key === 'statusAndAction') {
        stamp = 'actionRound';
        fields.push(stamp);
        check(!(info.lastSeenRound > round), `${name} 的行动有更新记录`);
    }
    check(!(info[stamp] > round || (!stamp && info.lastSeenRound > round)), `${name} 的${labels[key]}有更新记录`);
    const next = changeCharacter(name, info, patch, round);
    if (key === 'wear') {
        check(same(next.removedItemsLock, info.removedItemsLock || []) && same(next.inventory, normalizeCharacterItems(info).inventory)
            && !(info.removedItemsLock || []).some(v => value.includes(itemInfo(v).base)), '穿戴修正涉及卸装锁或随身物品');
    }
    const read = state => {
        const person = character(state, name);
        return person && pick(person, key === 'wear' ? [...fields, 'inventory', 'removedItemsLock'] : fields);
    };
    const view = key === 'viewTarget' && visible !== undefined;
    const show = person => key === 'wear' ? formatWearText(person.wear) : view ? `${person[key]}（${person.viewTargetVisible ? '可见' : '不可见'}）` : person[key];
    return { slots: [[name, fields[0]]], read, label: `${name} · ${labels[key]}`, before: show(info), after: show(next),
        write(state) {
            const person = state.characters[name];
            Object.assign(person, pick(next, fields));
            if (key === 'location' || key === 'addressing') delete person[key + 'Evidence'];
        } };
}

function changeCharacter(name, info, patch, round) {
    const result = applyStateChanges({ characters: { [name]: info } }, {
        version: 1, baseRound: round, changes: { characters: { [name]: patch } },
    }, round);
    const next = character(result, name);
    check(next, '人物无法准确定位');
    return next;
}

function growthPart(ledger, name, op, raw, round) {
    const remove = op === 'growthRemove';
    only(raw, ['dimension', 'key', 'target', ...(remove ? [] : ['state', 'before', 'trigger', 'time', 'evidence'])]);
    check(raw.dimension !== 'relationship' && !raw.target, '不允许变更关系成长');
    const [entry] = remove ? normalizeGrowthRemovals([raw], { strict: true }) : normalizeGrowth([raw], { strict: true });
    check(entry.key === raw.key, '成长键不准确');
    const matches = g => g.dimension === entry.dimension && g.key === entry.key;
    const read = state => (character(state, name)?.growth || []).filter(matches);
    const old = read(ledger);
    check(old.length <= 1 && (!remove || old.length) && !(old[0]?.sourceRound > round), '成长项不存在、有歧义或已有后续变化');
    const next = changeCharacter(name, { ...character(ledger, name), growth: old }, { [op]: [entry] }, round);
    const updated = next.growth?.find(matches);
    return { slots: [[name, 'growth', entry.dimension, entry.key]], read, label: `${name} · 成长「${entry.key}」`,
        before: old[0]?.state, after: updated?.state,
        write(state) {
            const person = state.characters[name];
            const list = person.growth || [];
            const index = list.findIndex(matches);
            if (index < 0) list.push(deepClone(updated));
            else list.splice(index, 1, ...(updated ? [deepClone(updated)] : []));
            if (list.length) person.growth = list;
            else delete person.growth;
        } };
}

function todoPart(ledger, op, raw, round) {
    const list = ledger.todosAndPromises || [];
    const add = op === 'todosAdd';
    const id = add ? raw?.id : raw;
    if (add) only(raw, [...todoFields, 'planAwareIds']);
    else check(text(id), '待办结算需要原 ID');
    const byId = list.filter(t => t.id === id && id);
    const old = byId[0];
    const notice = add && awaitingPlan(old).length && Object.hasOwn(raw, 'planAwareIds')
        && Object.keys(raw).every(key => key === 'id' || key === 'planAwareIds');
    check(!id || (byId.length === 1 && (isTodoActive(old) || old.inferred || notice)
        && !(old.sourceRound > round || old.completedRound > round)), '待办 ID 不唯一、不存在、已结算或已有后续变化');
    const key = value => String(value || '').replace(/\s/g, '').toLowerCase();
    const matchesText = t => key(t.text ?? t) === key(raw.text);
    if (add) {
        validateTodo({ text: old?.text, ...raw }, { fromModel: true });
        const people = [raw.ownerId, ...(raw.participantIds || []), ...(raw.awareIds || [])].filter(Boolean);
        for (const name of [...people, ...(raw.counterpartyIds || []), ...(raw.planAwareIds || [])]) {
            check(character(ledger, name), '待办人员须为已有人物键');
        }
        if (raw.planAwareIds) {
            check(old && raw.planAwareIds.every(name => isTodoListed(old, name) || isTodoListed(raw, name)),
                '改期通知须沿用原 ID，且仅限该事项的当事人或知情者');
            check(people.every(name => isTodoListed(old, name) || raw.planAwareIds.includes(name)), '新增人员须明确获知本次安排');
        }
        check(old || raw.ownerId || raw.participantIds?.length, '新增待办需要明确的参与人');
        check(filterDeletedTodos(ledger, [raw], round).length, '已手动删除的事项不重复补录');
        check(!raw.text || !list.some(t => t !== old && matchesText(t)), '同文待办可能共享其他 ID，请核对归属');
    }
    // 只给引擎传本条，确保更改不会连带重新计算其他事项。
    const result = applyStateChanges({ characters: ledger.characters, todosAndPromises: old ? [old] : [] }, {
        version: 1, baseRound: round, changes: { [op]: [raw] },
    }, round).todosAndPromises;
    const next = result[0];
    check(result.length === 1 && (old ? next.id === id : !list.some(t => t.id === next.id)), '待办共享 ID 冲突');
    const read = state => (state.todosAndPromises || []).filter(t => t.id === next.id || (add && raw.text && matchesText(t)));
    const show = t => t && [TODO_KINDS[todoKind(t)], t.text, TODO_STATES[todoStatus(t)], t.inferred && '跳时推断',
        describeTodo(t).summary, t.awareIds?.length && `知情 ${t.awareIds.join('、')}`, t.time, t.permanent ? '永久' : t.due,
        t.routine && '例行安排', awaitingPlan(t).length && `仍按旧安排 ${awaitingPlan(t).join('、')}`,
        t.completedAt, t.statusAwareIds && `知晓结果 ${t.statusAwareIds.join('、') || '暂无'}`].filter(Boolean).join(' · ');
    return { slots: [['todo', next.id]], read, label: `待办 · ${next.id}`,
        before: show(old), after: show(next),
        write(state) {
            const todos = state.todosAndPromises ??= [];
            if (old) todos[todos.findIndex(t => t.id === id)] = deepClone(next);
            else todos.push(deepClone(next));
        } };
}

function itemPart(ledger, ops, round) {
    const adds = ops.filter(o => o.add), removes = ops.filter(o => !o.add);
    check(adds.length <= 1 && removes.length <= 1, '每组只能修正一件物品');
    const add = adds[0], remove = removes[0];
    const items = ops.map(op => {
        const info = character(ledger, op.name);
        const existing = occurrences(info);
        const matches = existing.filter(item => item.id === op.id);
        const related = existing.filter(item => item.base === op.base);
        check(op.id && matches.length <= 1 && !(op.id === op.base && related.some(item => item.id !== op.id)), '物品裸名有歧义或重复');
        check(!locked(info, op), '物品受卸装锁保护');
        if (!op.add) check(matches.length && matches[0].field === op.field, '原持有人或物品位置不符，无法安全移除');
        const item = matches[0];
        check(!item || (compatible(item, op) && (!op.add || item.marks.every((mark, j) => !mark || op.marks[j]))), '物品编号、颜色或所有者冲突');
        return { ...op, old: item };
    });
    const prior = items.find(o => !o.add)?.old;
    if (add && remove) {
        check(compatible(prior, add) && prior.marks.every((mark, j) => !mark || add.marks[j]), '物品编号、颜色或所有者不一致');
        check(prior.id === add.id || prior.base !== add.base || prior.id === prior.base, '不能合并同名不同特征的物品');
    }
    const ids = new Set(ops.map(o => o.id));
    const names = new Set(ops.map(o => o.name));
    const read = state => Object.entries(state.characters).flatMap(([name, info]) => {
        const found = occurrences(info).filter(item => ids.has(item.id)).map(item => [item.field, item.value]);
        if (!names.has(name) && !found.length) return [];
        return [[name, found, info.removedItemsLock || [], info.wear || '日常衣着']];
    });
    const before = read(ledger);
    if (add) check(!before.some(([name, found]) => name !== add.name && name !== remove?.name && found.some(([, v]) => ledgerItemIdentity(v) === add.id)), '物品已有其他持有人，转交须同时更新双方');
    const changes = [];
    for (const name of names) {
        const info = character(ledger, name);
        const patch = Object.fromEntries(ops.filter(o => o.name === name).map(o => [o.command, [o.value]]));
        // Restrict engine normalization to this object. Unrelated duplicates are separate suggestions.
        const selected = Object.fromEntries(lists.map(k => [k, (info[k] || []).filter(v => ids.has(ledgerItemIdentity(v)))]));
        const next = changeCharacter(name, { ...info, ...selected }, patch, round);
        if (add?.name === name) check(next[add.field].includes(add.value), '目标物品与穿戴或卸装锁冲突');
        for (const field of lists) {
            if (same(selected[field], next[field])) continue;
            changes.push({ name, field, values: next[field] });
        }
    }
    const show = records => records.flatMap(([name, found]) => found.map(([field, value]) => `${name}·${labels[field]}·${value}`)).join('、');
    return { slots: [...ids].map(id => ['物品', id]), read, label: names.size > 1 ? '物品转交' : '物品校正',
        before: show(before), after: show(before.map(([name, found]) => [name, [...found.filter(([field]) => !changes.some(c => c.name === name && c.field === field)),
            ...changes.filter(c => c.name === name).flatMap(c => c.values.map(value => [c.field, value]))]])),
        write(state) {
            for (const { name, field, values } of changes) {
                const person = state.characters[name];
                person[field] = [...(person[field] || []).filter(v => !ids.has(ledgerItemIdentity(v))), ...values];
            }
        } };
}

function compileEdit(ledger, scopes, source, edit) {
    only(edit, ['evidence', 'changes']);
    const { changes } = edit;
    const { round, sourceText } = source;
    // Current summaries need no quote. Reject a spurious legacy quotation
    // before the edit can claim a slot or overwrite a valid earlier change.
    const validateQuote = quote => {
        if (quote !== undefined) check(text(quote) && quote.length <= 500 && containsEvidence(sourceText, quote), '旧版引文未在该段原文中找到');
    };
    validateQuote(edit.evidence);
    only(changes, ['characters', ...(scopes.has('todos') ? todoCommands : [])]);
    const allowed = [...(scopes.has('characters') ? statusFields : []), ...(scopes.has('items') ? commands : []),
        ...(scopes.has('growth') ? ['growth', 'growthRemove'] : [])];
    const parts = [], items = [];
    check(changes.characters === undefined || record(changes.characters), '人物变更须为对象');
    for (const [name, patch] of Object.entries(changes.characters || {})) {
        check(character(ledger, name), '人物不存在或身份不明确');
        only(patch, allowed);
        for (const [key, value] of Object.entries(patch)) {
            if (statusFields.includes(key)) {
                if (key === 'viewTargetVisible' && 'viewTarget' in patch) continue;
                parts.push(statusPart(ledger, name, key, value, round, patch.viewTargetVisible));
                continue;
            }
            check(Array.isArray(value) && value.length <= 100, '物品或成长变更须为有效数组');
            for (const raw of value) {
                if (commands.includes(key)) {
                    check(text(raw) && raw.length <= 500, '物品须为有效名称');
                    items.push({ name, field: lists.find(k => key.startsWith(k)), command: key,
                        add: key.endsWith('Add'), ...itemInfo(raw.trim()) });
                } else {
                    validateQuote(raw?.evidence);
                    parts.push(growthPart(ledger, name, key, raw, round));
                }
            }
        }
    }
    if (items.length) {
        check(!parts.length, '物品转交与人物状态须分组');
        if (items.length === 1 && sourceText.split(/[。！？\n]/u).some(line => line.includes(items[0].base)
            && /交给|递给|转交|送给|归还给|交还|转赠|交到|递到/.test(line))) {
            throw Error('转交需同组核对原持有人与接收人');
        }
        parts.push(itemPart(ledger, items, round));
    }
    for (const command of todoCommands) if (Object.hasOwn(changes, command)) {
        check(Array.isArray(changes[command]), '待办变更须为数组');
        for (const raw of changes[command]) parts.push(todoPart(ledger, command, raw, round));
    }
    check(parts.length, '没有有效变更');
    const slots = parts.flatMap(p => p.slots.map(s => JSON.stringify(s)));
    check(new Set(slots).size === slots.length, '同组重复操作一个字段或共享 ID');
    return { parts, slots };
}

function suggestion(ledger, edit, round) {
    const changed = edit.parts.filter(p => !same(p.before, p.after));
    if (!changed.length) return null;
    const title = changed.map(p => p.label).join('、');
    const format = key => changed.map(p => String(p[key] ?? '') || '（无）').join('；');
    const expected = deepClone(edit.parts.map(p => p.read(ledger)));
    return { title, before: format('before'), after: format('after'), evidence: `第 ${round} 轮`, safe: false,
        apply(draft) {
            const state = draft.stateLedger;
            check(edit.parts.every((p, i) => same(p.read(state), expected[i])
                && p.slots.every(([name]) => name === 'todo' || name === '物品' || character(state, name))), `${title}冲突：账本已变化，请重新核对`);
            for (const part of changed) part.write(state);
        } };
}

// Work backwards. Even a later confirmation of the current value supersedes an earlier edit.
// A gap or a failed batch breaks the proof for all earlier rounds, never for later ones.
export function reviewLedgerCleanup(memory, scopes, sources, rows, warnings, history = null) {
    if (!sources.length) return;
    const cursor = history ? { endMessageId: history.end.endMessageId, round: parseRoundRange(history.end.roundRange).end }
        : getStateLedgerCursor(memory);
    const pending = [];
    const archive = (memory.archivePool || []).filter(e => e.level === 0);
    const ledger = memory.stateLedger;
    let expectedEnd = cursor.round || sources.at(-1).round;
    const claimed = new Set();
    const frames = [];
    for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i];
        const { round, sourceText, payload } = source;
        const matching = archive.filter(e => parseRoundRange(e.roundRange).end === round);
        const entry = source.entry || matching[0];
        const range = entry ? parseRoundRange(entry.roundRange) : { start: round, end: round };
        const latest = i === sources.length - 1;
        if (!Number.isSafeInteger(round) || round < 1 || round !== expectedEnd || range.end !== round || !range.start
            || matching.length > 1 || (source.entry && !matching.includes(entry)) || (archive.length && !entry)
            || (entry?.stateRound != null && entry.stateRound !== round)
            || (latest && cursor.endMessageId >= 0 && entry && cursor.endMessageId !== entry.endMessageId)
            || !text(sourceText)) {
            warnings.push(`第 ${round} 轮与当前账本之间有缺段或进度不符，已跳过该轮及更早的校正。`);
            break;
        }
        expectedEnd = range.start - 1;
        frames.push({ entry });
        let invalid = false;
        try {
            only(payload, ['edits']);
            check(payload.edits === undefined || Array.isArray(payload.edits), '账本建议须为数组');
            for (const edit of [...(payload.edits || [])].reverse()) {
                try {
                    const plan = compileEdit(ledger, scopes, source, edit);
                    const superseded = plan.slots.some(slot => claimed.has(slot));
                    for (const slot of plan.slots) claimed.add(slot);
                    if (superseded) { warnings.push(`第 ${round} 轮建议与较新记录冲突，已保留后者。`); continue; }
                    const row = suggestion(ledger, plan, round);
                    if (!row) continue;
                    if (!latest || history) {
                        const unchanged = frames.every(frame => {
                            if (!frame.entry) return false;
                            if (!('state' in frame)) frame.state = resolveStateLedgerAfterEntry(memory, frame.entry);
                            return frame.state && plan.parts.every(p => same(p.read(frame.state), p.read(ledger)));
                        });
                        if (!unchanged) { warnings.push(`第 ${round} 轮「${row.title}」有后续变化或缺少历史依据，已保留当前账本。`); continue; }
                    }
                    if (history) pending.push({ row, parts: plan.parts, round });
                    else rows.push(row);
                } catch (error) {
                    invalid = true;
                    warnings.push(`第 ${round} 轮账本建议已跳过：${error.message}`);
                }
            }
        } catch (error) {
            invalid = true;
            warnings.push(`第 ${round} 轮账本结果无效：${error.message}`);
        }
        if (invalid && i) { warnings.push('后续核对不完整，已跳过更早的账本校正。'); break; }
    }
    // Replay later snapshots once locally, including changes that were later reversed.
    if (pending.length) {
        for (const state of history.states()) {
            for (const proposal of pending) {
                if (!proposal.changed) proposal.changed = !state?.characters || proposal.parts.some(p => !same(p.read(state), p.read(ledger)));
            }
            if (pending.every(p => p.changed)) break;
        }
        for (const { changed, row, round } of pending) {
            if (changed) warnings.push(`第 ${round} 轮「${row.title}」在选段后有变化，已保留当前账本。`);
            else rows.push(row);
        }
    }
}
