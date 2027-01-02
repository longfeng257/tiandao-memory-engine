import test from 'node:test';
import assert from 'node:assert/strict';
import { scanLedgerCleanup, ledgerCleanupRequest, reviewLedgerCleanup } from '../ledger-cleanup.js';
import { applyStateChanges } from '../memory-engine.js';
import { todoForViewer } from '../todo-memory.js';

const all = new Set(['items', 'characters', 'growth', 'todos']);
const evidence = '林舟把铜钥匙交给阿宁。';
const edit = (changes, quote = evidence) => ({ changes, evidence: quote });
const person = patch => ({ characters: { 林舟: patch } });
const transfer = edit({ characters: { 林舟: { inventoryRemove: ['铜钥匙'] }, 阿宁: { inventoryAdd: ['铜钥匙'] } } });
const source = (round, ...edits) => ({ round, sourceText: [evidence, ...edits.map(e => e.evidence)].join('\n'), payload: { edits } });
function fixture() {
    const stateLedger = applyStateChanges({ time: '秋夜', characters: {
        林舟: { canonicalName: '林舟', aliases: ['舟哥'], inventory: ['铜钥匙'], removedItemsLock: ['围巾'], location: '桥头',
            bodyStatus: '腿疼', wear: '衬衫', growth: [
                { key: '判断', dimension: 'cognition', state: '先核实', evidence: '询问', sourceRound: 1,
                    history: [{ state: '过去的隐私', sourceRound: 0, evidence: '往事' }] },
                { key: '信任', dimension: 'relationship', state: '关系隐私', target: '阿宁', evidence: '相信她' },
            ] },
        阿宁: { inventory: ['书'], placedItems: ['茶杯'] },
    }, todosAndPromises: [
        { id: 'done', text: '已还款', completed: true, completedBy: 'player', completedRound: 1 },
        { id: 'shared', text: '还书', ownerId: '林舟', participantIds: ['阿宁'], sourceRound: 1 },
    ] }, { version: 1, baseRound: 0, changes: {} });
    return { stateLedger, archivePool: [], lastProcessedRound: 3, lastProcessedMessageId: 6 };
}
function archive(memory) {
    memory.archivePool = [1, 2, 3].map(r => ({ id: `L${r}`, level: 0, roundRange: String(r), startMessageId: 2 * r - 1,
        endMessageId: 2 * r, postStateSnapshot: structuredClone(memory.stateLedger) }));
    return memory;
}
function review(memory, sources, scopes = all) {
    const rows = [], warnings = [], copy = structuredClone(memory);
    reviewLedgerCleanup(memory, scopes, sources, rows, warnings);
    assert.deepEqual(memory, copy);
    for (const row of rows) {
        assert.equal(row.safe, false);
        for (const field of ['title', 'before', 'after', 'evidence']) assert.equal(typeof row[field], 'string');
    }
    return { rows, warnings };
}
function scan(memory) {
    const rows = [], warnings = [];
    scanLedgerCleanup(memory, all, rows, warnings);
    return { rows, warnings };
}

test('本地只把同人物、同清单、相同标识标为安全，异名手动保留，冲突报错', () => {
    const m = fixture();
    m.stateLedger.characters.林舟.inventory = ['铜钥匙：旧', '书', '铜钥匙：新', '手机', '旧手机'];
    const copy = structuredClone(m);
    const { rows, warnings } = scan(m);
    assert.deepEqual(m, copy);
    assert.equal(rows.length, 2);
    assert.match(warnings.join(''), /归属/);
    const safe = rows.find(r => r.safe), manual = rows.find(r => !r.safe);
    assert.match(manual.after, /旧手机/);
    safe.apply(copy);
    assert.deepEqual(copy.stateLedger.characters.林舟.inventory, ['铜钥匙：新', '书', '手机', '旧手机']);
    manual.apply(copy);
    assert.deepEqual(copy.stateLedger.characters.林舟.inventory, ['铜钥匙：新', '书', '旧手机']);
    assert.throws(() => manual.apply(copy), /冲突/);
    const none = [];
    scanLedgerCleanup(m, new Set(['growth']), none, []);
    assert.deepEqual(none, []);
});

test('编号、颜色、所有者、卸装锁不会被模糊去重或模型越界移除', () => {
    for (const [a, b] of [['手机（编号1）', '手机（编号10）'], ['红色手机', '深红色手机'], ['林舟的手机', '阿宁的手机'],
        ['手机（所有者林舟）', '手机（所有者阿宁）'], ['手机：编号A', '手机：编号B']]) {
        const m = fixture();
        m.stateLedger.characters.林舟.inventory = [a, b];
        assert.deepEqual(scan(m).rows, [], a);
        const { rows } = review(m, [source(3, edit(person({ inventoryRemove: [a], inventoryAdd: [b] })))]);
        assert.deepEqual(rows, [], a);
    }
    const m = fixture();
    m.stateLedger.characters.林舟.placedItems = ['围巾', '围巾'];
    assert.deepEqual(scan(m).rows, []);
    const { rows, warnings } = review(m, [source(3, ...[
        { removedItemsLockRemove: ['围巾'] }, { wear: '围巾' }, { inventoryAdd: ['围巾'] }, { placedItemsRemove: ['围巾'] },
    ].map(p => edit(person(p))))]);
    assert.deepEqual(rows, []);
    assert.equal(warnings.length, 4);
});

test('请求按选择裁剪，身份可用，成长历史和旧关系不进入请求', () => {
    const m = fixture();
    const request = scope => ledgerCleanupRequest(m, new Set([scope]));
    const items = request('items');
    assert.deepEqual(Object.keys(items.context.characters.林舟).sort(), ['aliases', 'canonicalName', 'inventory', 'placedItems', 'removedItemsLock']);
    assert.match(items.instruction, /edits/);
    assert.doesNotMatch(JSON.stringify(items.context), /秋夜|桥头|还书|腿疼|先核实/);
    assert.doesNotMatch(JSON.stringify(request('characters').context), /铜钥匙|还书|先核实/);
    assert.doesNotMatch(JSON.stringify(request('todos').context), /铜钥匙|桥头|先核实/);
    const growth = JSON.stringify(request('growth').context);
    assert.match(growth, /先核实/);
    assert.doesNotMatch(growth, /history|过去的隐私|关系隐私|桥头|还书/);
    items.context.characters.林舟.inventory.pop();
    assert.deepEqual(m.stateLedger.characters.林舟.inventory, ['铜钥匙']);
});

test('转交双方一组，任何一方冲突都不部分写入，独立物品可并行勾选', () => {
    const m = fixture();
    const { rows, warnings } = review(m, [source(3, transfer, edit(person({ inventoryAdd: ['罗盘'] }), '林舟收下罗盘。'))]);
    assert.deepEqual(warnings, []);
    assert.equal(rows.length, 2);
    const give = rows.find(r => /转交/.test(r.title));
    assert.match(give.before, /林舟/);
    assert.match(give.after, /阿宁/);
    const draft = structuredClone(m);
    draft.stateLedger.characters.阿宁.inventory.push('铜钥匙');
    assert.throws(() => give.apply(draft), /冲突/);
    assert.deepEqual(draft.stateLedger.characters.林舟.inventory, ['铜钥匙']);
    const clean = structuredClone(m);
    for (const row of rows) row.apply(clean);
    assert.deepEqual(clean.stateLedger.characters.林舟.inventory, ['罗盘']);
    assert.deepEqual(clean.stateLedger.characters.阿宁.inventory, ['书', '铜钥匙']);
    assert.deepEqual(clean.stateLedger.todosAndPromises, m.stateLedger.todosAndPromises);
    assert.deepEqual(clean.archivePool, m.archivePool);
});

test('同物异名可按原文去掉旧称，与随身放置转换一样按组核对', () => {
    const m = fixture();
    m.stateLedger.characters.林舟.inventory.push('门匙');
    const { rows } = review(m, [source(3, edit(person({ inventoryRemove: ['门匙'], inventoryAdd: ['铜钥匙'] }), '门匙就是这把铜钥匙。'))]);
    rows[0].apply(m);
    assert.deepEqual(m.stateLedger.characters.林舟.inventory, ['铜钥匙']);
    review(m, [source(3, edit(person({ inventoryRemove: ['铜钥匙'], placedItemsAdd: ['铜钥匙：桌上'] }), '林舟把铜钥匙放在桌上。'))]).rows[0].apply(m);
    assert.deepEqual(m.stateLedger.characters.林舟.inventory, []);
    assert.deepEqual(m.stateLedger.characters.林舟.placedItems, ['铜钥匙：桌上']);
});

test('只读实际原文且逐组验证白名单，拒绝身份、时间、其他范围和伪造字段', () => {
    const m = fixture();
    const batch = source(3, ...[
        { time: '明日' }, { todosComplete: ['shared'] }, person({ canonicalName: '李' }), person({ inventoryAdd: ['手机'] }),
        person({ location: '庭院', locationRound: 1 }), person({ growth: [] }), { characters: { 陌生人: { location: '家' } } },
        JSON.parse('{"characters":{"__proto__":{"location":"家"}}}'),
    ].map(p => edit(p)), edit(person({ location: '庭院' }), '林舟已走到庭院。'));
    batch.payload.edits.push(edit(person({ bodyStatus: '' }), '这句话不在原文'));
    const { rows, warnings } = review(m, [batch], new Set(['characters']));
    assert.equal(warnings.length, 9);
    assert.equal(rows.length, 1);
    const draft = structuredClone(m);
    rows[0].apply(draft);
    assert.equal(rows[0].evidence, '第 3 轮');
    Object.assign(m.stateLedger.characters.林舟, { location: '庭院', locationRound: 3 });
    assert.deepEqual(draft, m);
});

test('账本更正无需引文，拒绝捏造的旧成长引文，地点修改不保留旧句', () => {
    const m = fixture();
    m.stateLedger.characters.林舟.locationEvidence = '林舟来到桥头。';
    const growth = { key: '判断', dimension: 'cognition', state: '先问清缘由' };
    const batch = source(3, { changes: person({ location: '书房' }) }, { changes: person({ growth: [growth] }) },
        { changes: person({ growth: [{ ...growth, state: '错误更正', evidence: '从未出现的句子' }] }) });
    batch.sourceText = '林舟走到书房，决定以后先问清缘由。';
    const { rows, warnings } = review(m, [batch]);
    assert.equal(rows.length, 2);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /旧版引文/);
    for (const row of rows) row.apply(m);
    const actor = m.stateLedger.characters.林舟;
    assert.equal(actor.location, '书房');
    assert.equal(actor.locationEvidence, undefined);
    assert.equal(actor.growth[0].state, growth.state);
    assert.equal(actor.growth[0].evidence, undefined);
});

test('保护较新历史，允许连续未变化字段，缺段、游标领先、断链时跳过早期状态', () => {
    const m = archive(fixture());
    const earlier = source(1, transfer, edit(person({ bodyStatus: '手痛' }), '手痛。'));
    const later = source(3);
    const middle = source(2);
    m.archivePool[1].postStateSnapshot.characters.林舟.bodyStatus = '好转';
    const { rows, warnings } = review(m, [earlier, middle, later]);
    assert.equal(rows.length, 1);
    assert.match(rows[0].title, /转交/);
    assert.match(warnings.join(''), /后续变化/);
    assert.deepEqual(review(m, [earlier, later]).rows, []);
    assert.deepEqual(review(m, [earlier, middle]).rows, []);
    m.stateSync = { version: 1, base: { endMessageId: 7, round: 4, ledger: m.stateLedger }, entries: [] };
    assert.deepEqual(review(m, [source(3, transfer)]).rows, []);
    delete m.stateSync;
    delete m.archivePool[1].postStateSnapshot;
    assert.deepEqual(review(m, [earlier, middle, later]).rows, []);
});

test('同字段后段优先，包括确认现状的空差异，单批次仍尊重字段时间戳', () => {
    const m = archive(fixture());
    const earlier = source(2, edit(person({ location: '镇口' }), '林舟在镇口。'));
    const current = location => source(3, edit(person({ location }), `林舟在${location}。`));
    assert.deepEqual(review(m, [earlier, current('桥头')]).rows, []);
    const { rows } = review(m, [earlier, current('集市')]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].after, '集市');
    m.stateLedger.characters.林舟.locationRound = 4;
    assert.deepEqual(review(m, [current('集市')]).rows, []);
});

test('成长由引擎追加历史，旧关系原样保留，拒绝模型历史、伪造轮次及关系改写', () => {
    const m = fixture();
    const g = { key: '判断', dimension: 'cognition', state: '当面求证' };
    const batch = source(3, ...[g, { ...g, history: [] }, { ...g, sourceRound: 2 }, { ...g, dimension: 'relationship', target: '阿宁' }]
        .map(item => edit(person({ growth: [item] }), '以后我要当面求证。')));
    const { rows, warnings } = review(m, [batch], new Set(['growth']));
    assert.equal(rows.length, 1);
    assert.equal(warnings.length, 3);
    const draft = structuredClone(m);
    rows[0].apply(draft);
    const [next, relationship] = draft.stateLedger.characters.林舟.growth;
    assert.equal(next.sourceRound, 3);
    assert.deepEqual(next.history.map(p => p.state), ['过去的隐私', '先核实']);
    assert.deepEqual(relationship, m.stateLedger.characters.林舟.growth[1]);
    assert.deepEqual(draft.stateLedger.todosAndPromises, m.stateLedger.todosAndPromises);
});

test('裸名歧义和拆开的转交均不生成可误选的删除行', () => {
    const m = fixture();
    const split = [edit(person({ inventoryRemove: ['铜钥匙'] })), edit({ characters: { 阿宁: { inventoryAdd: ['铜钥匙'] } } })];
    assert.deepEqual(review(m, [source(3, ...split)]).rows, []);
    m.stateLedger.characters.林舟.inventory = ['手机', '手机（编号1）', '手机（编号2）'];
    assert.deepEqual(scan(m).rows, []);
    assert.deepEqual(review(m, [source(3, edit(person({ inventoryRemove: ['手机'] }), '手机坏了。'))]).rows, []);
});

test('整理账本时按约定双方预览方向，补全对象不自动扩散到未通知的旧版本', () => {
    const m = fixture(), scopes = new Set(['todos']);
    const proposal = patch => review(m, [source(3, edit({ todosAdd: [{ id: 'shared', ...patch }] },
        '林舟答应阿宁五点回来给她做饭。'))], scopes);
    const patch = { kind: 'promise', promiseType: 'unilateral', counterpartyIds: ['阿宁'],
        text: '五点回来做饭', planAwareIds: ['林舟'] };
    const { rows, warnings } = proposal(patch);
    assert.deepEqual(warnings, []);
    assert.match(rows[0].after, /林舟 答应 阿宁/);
    rows[0].apply(m);
    const request = ledgerCleanupRequest(m, scopes);
    assert.match(request.instruction, /promiseType.*counterpartyIds/);
    assert.deepEqual(request.context.todosAndPromises[0].counterpartyIds, ['阿宁']);
    assert.doesNotMatch(JSON.stringify(request.context), /viewerPlans|还书/);
    assert.equal(todoForViewer(m.stateLedger.todosAndPromises[1], '阿宁').text, '还书');
    assert.deepEqual(proposal({ counterpartyIds: ['不存在的人'] }).rows, []);
});

test('更新共享待办期限可见，改动后保留参与者与原 ID，新增和结算互不覆盖', () => {
    const m = fixture();
    const { rows, warnings } = review(m, [source(3,
        edit({ todosAdd: [{ id: 'shared', due: '周五' }] }, '说好周五还书。'),
        edit({ todosAdd: [{ text: '买花', ownerId: '阿宁' }] }, '阿宁答应买花。'))]);
    assert.deepEqual(warnings, []);
    assert.equal(rows.length, 2);
    assert.match(rows.find(r => r.title.includes('shared')).after, /周五/);
    const draft = structuredClone(m);
    for (const row of rows) row.apply(draft);
    assert.deepEqual(draft.stateLedger.todosAndPromises[1], { ...m.stateLedger.todosAndPromises[1], due: '周五' });
    assert.equal(draft.stateLedger.todosAndPromises[2].text, '买花');
});

test('多轮归档可按末轮接续，视线和可见性一起校正，预览后遇到冲突不会部分应用', () => {
    const m = archive(fixture());
    const entry = m.archivePool[1];
    entry.roundRange = '1-2';
    entry.startMessageId = 1;
    m.archivePool.shift();
    const sources = [{ ...source(2, transfer), entry }, { ...source(3, edit(person({ viewTarget: '窗外', viewTargetVisible: false,
        statusAndAction: '坐着' }), '林舟坐着朝窗外望去，什么也看不见。')), entry: m.archivePool[1] }];
    const { rows, warnings } = review(m, sources);
    assert.deepEqual(warnings, []);
    assert.equal(rows.length, 2);
    const row = rows.find(r => r.title.includes('视线'));
    const draft = structuredClone(m);
    draft.stateLedger.characters.林舟.statusAndAction = '已站起';
    assert.throws(() => row.apply(draft), /冲突/);
    assert.equal(draft.stateLedger.characters.林舟.viewTarget, '');
    row.apply(m);
    assert.equal(m.stateLedger.characters.林舟.viewTarget, '窗外');
    assert.equal(m.stateLedger.characters.林舟.viewTargetVisible, false);
});

test('结算按唯一 ID 保留参与人和旧完成项，禁止重复 ID、复活及伪造完成状态', () => {
    const m = fixture();
    const batch = source(3, ...[{ todosComplete: ['shared'] }, { todosCancel: ['done'] }, { todosAdd: [{ id: 'done', text: '再付一次' }] },
        { todosAdd: [{ id: 'shared', completed: true }] }, { todosAdd: [{ text: '还书' }] }, { todosComplete: ['还书'] },
        { todosComplete: ['shared'], todosCancel: ['shared'] }].map(change => edit(change, '林舟已还书。')));
    const { rows, warnings } = review(m, [batch], new Set(['todos']));
    assert.equal(rows.length, 1);
    assert.equal(warnings.length, 6);
    const draft = structuredClone(m);
    rows[0].apply(draft);
    const [done, shared] = draft.stateLedger.todosAndPromises;
    assert.deepEqual(done, m.stateLedger.todosAndPromises[0]);
    assert.deepEqual(shared, { ...m.stateLedger.todosAndPromises[1], completed: true, completedBy: 'model', completedRound: 3 });
    m.stateLedger.todosAndPromises.push({ id: 'shared', text: '同 ID' });
    assert.deepEqual(review(m, [source(3, edit({ todosCancel: ['shared'] }))]).rows, []);
});

test('私下改期和逐人补通知按原 ID 预览，清理请求和预览不泄露个人旧安排', () => {
    const m = fixture();
    m.stateLedger.characters.小满 = {};
    Object.assign(m.stateLedger.todosAndPromises[1], { time: '旧时间', awareIds: ['小满'] });
    const scopes = new Set(['todos']);
    const propose = patch => review(m, [source(3, edit({ todosAdd: [{ id: 'shared', ...patch }] }, '林舟改期，随后只通知了阿宁。'))], scopes);
    const { rows, warnings } = propose({ text: '去书馆交还', time: '周五', planAwareIds: ['林舟'] });
    assert.deepEqual(warnings, []);
    assert.match(rows[0].after, /仍按旧安排 阿宁、小满/);
    rows[0].apply(m);
    const current = () => m.stateLedger.todosAndPromises[1];
    assert.equal(todoForViewer(current(), '林舟').time, '周五');
    assert.equal(todoForViewer(current(), '阿宁').text, '还书');
    const request = ledgerCleanupRequest(m, scopes);
    assert.match(request.instruction, /planAwareIds/);
    assert.doesNotMatch(JSON.stringify(request), /viewerPlans|还书|旧时间/);
    const [notice] = propose({ planAwareIds: ['阿宁'] }).rows;
    assert.match(notice.before, /仍按旧安排 阿宁、小满/);
    assert.match(notice.after, /仍按旧安排 小满/);
    assert.doesNotMatch(JSON.stringify(notice), /viewerPlans|还书|旧时间/);
    const stale = propose({ planAwareIds: ['小满'] }).rows[0];
    notice.apply(m);
    assert.throws(() => stale.apply(m), /冲突/);
    assert.equal(todoForViewer(current(), '阿宁').time, '周五');
    assert.equal(todoForViewer(current(), '小满').time, '旧时间');
    assert.deepEqual(propose({ planAwareIds: ['阿宁'] }), { rows: [], warnings: [] });
    const [last] = propose({ planAwareIds: ['小满'] }).rows;
    assert.doesNotMatch(last.after, /仍按旧安排/);
    last.apply(m);
    assert.equal(current().viewerPlans, undefined);
});

test('改期名单必须属于该事项，不能传别名、伪造旧安排或绕过独立结算命令', () => {
    const m = fixture();
    m.stateLedger.characters.小满 = {};
    const invalid = [
        { planAwareIds: '林舟' }, { planAwareIds: ['舟哥'] }, { planAwareIds: ['未知'] }, { planAwareIds: ['__proto__'] },
        { planAwareIds: ['小满'] }, { awareIds: ['小满'], planAwareIds: ['林舟'] },
        { id: '', text: '新事项', ownerId: '林舟', planAwareIds: ['林舟'] },
        { viewerPlans: { 阿宁: { text: '伪造' } } }, { completedAt: '今天' }, { status: 'completed' }, { manual: true },
    ];
    const { rows, warnings } = review(m, [source(3, ...invalid.map(patch => edit({ todosAdd: [{ id: 'shared', time: '周五', ...patch }] })))]);
    assert.deepEqual(rows, []);
    assert.equal(warnings.length, invalid.length);
    const [row] = review(m, [source(3, edit({ todosAdd: [{ id: 'shared', time: '周五', planAwareIds: [] }] }))]).rows;
    assert.match(row.after, /仍按旧安排 林舟、阿宁/);
    const patch = { id: 'shared', time: '周五', awareIds: ['小满'], planAwareIds: ['林舟', '小满'] };
    const [added] = review(m, [source(3, edit({ todosAdd: [patch] }))]).rows;
    added.apply(m);
    assert.equal(todoForViewer(m.stateLedger.todosAndPromises[1], '小满').time, '周五');
    assert.equal(todoForViewer(m.stateLedger.todosAndPromises[1], '阿宁').time, undefined);
});

test('已结算事项只接受原安排的补通知，不能刷新完成轮次或泄露结果', () => {
    const m = fixture();
    const shared = m.stateLedger.todosAndPromises[1];
    Object.assign(shared, { completed: true, completedRound: 2, completedBy: 'player', manual: true, time: '周五',
        statusAwareIds: ['林舟'], viewerPlans: { 阿宁: { text: '还书', time: '周一' } } });
    const scopes = new Set(['todos']);
    const request = ledgerCleanupRequest(m, scopes);
    assert.deepEqual(request.context.todosAndPromises.map(t => t.id), ['shared']);
    assert.doesNotMatch(JSON.stringify(request), /viewerPlans|周一/);
    const notice = { id: 'shared', planAwareIds: ['阿宁'] };
    const { rows, warnings } = review(m, [source(3, edit({ todosAdd: [notice] }),
        edit({ todosAdd: [{ ...notice, time: '周末' }] }), edit({ todosCancel: ['shared'] }))], scopes);
    assert.equal(rows.length, 1);
    assert.equal(warnings.length, 2);
    rows[0].apply(m);
    const next = m.stateLedger.todosAndPromises[1];
    const { viewerPlans, ...expected } = shared;
    assert.deepEqual(next, expected);
    assert.equal(todoForViewer(next, '阿宁').time, '周五');
    assert.equal(todoForViewer(next, '阿宁').completed, false);
    assert.deepEqual(ledgerCleanupRequest(m, scopes).context.todosAndPromises, []);
});
