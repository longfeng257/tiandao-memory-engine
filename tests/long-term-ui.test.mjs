import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as engine from '../memory-engine.js';
import { stripStateUpdateMessage } from '../state-protocol.js';
import { buildLedgerOverview } from '../ledger-overview.js';
import { characterExperiences } from '../character-events.js';
import { characterKnowledge } from '../character-memory.js';
import { buildCharacterPlans } from '../character-plans.js';
import { canCheckTodo, describeTodo, sameTodoView, setTodoCompletion, todoForViewer, todoStatus } from '../todo-memory.js';
import * as characterArchiveView from '../character-archive.js';
import * as facts from '../long-term-memory.js';
import * as places from '../place-memory.js';
import * as placeArchiveView from '../place-archive-view.js';
import * as relationships from '../relationship-memory.js';
import * as world from '../world-story.js';
import { renderWorldEmpty } from '../world-empty.js';
import { renderNarrativeView } from '../narrative-view.js';
import { normalizeNarrativeNotes } from '../narrative-memory.js';
import { paginateArchive } from '../archive-view-ui.js';
import * as vectors from '../fact-vectors.js';
import * as history from '../history-builder.js';
import * as recovery from '../recovery-store.js';
import * as persistence from '../host-persistence.js';
import * as roleplayContext from '../roleplay-context.js';
import * as archiveIndexCache from '../archive-index-cache.js';
import * as archiveRecords from '../archive-records.js';
import * as liveArchive from '../live-archive.js';
import * as evidence from '../evidence-view.js';
import { createSummaryTaskGate } from '../task-gate.js';
import { createDebouncedTask } from '../debounced-task.js';
import { createPromptTextReader, isSubstantiveStoryText } from '../host-prompt.js';

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
    .replace(/^import[\s\S]*?;\r?\n/gm, '').split('(async function initTiandaoMemoryExtension()')[0];
const copy = value => structuredClone(value);
function deferred() {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return { promise, resolve };
}
function fixture(count = 2) {
    return { chatId: 'same', characterId: 0, characters: [{ avatar: 'one.png' }], name1: '旅人', name2: '守卫',
        chat: Array.from({ length: count * 2 }, (_, i) => ({ is_user: i % 2 === 0, mes: i % 2 ? '铜钥匙交给旅人。' : '铜钥匙在哪？' })),
        chatMetadata: { tiandao_memory: engine.createEmptyMemoryData() } };
}
function harness(count = 2) {
    let current = fixture(count), saves = 0, failSave = false;
    const status = [], confirmations = [], retrievals = [], embeddings = [], extractions = [];
    const settings = { ...engine.DEFAULT_SETTINGS, enabled: true, longTermMemory: true, enableRetrieval: false,
        autoHideOldMessages: false, vectorRawMemory: false, useEmbeddingApi: false, embeddingModel: 'mock' };
    const nodes = new Map();
    const scope = vm.createContext({ ...engine, ...facts, ...places, ...relationships, ...world, ...vectors, ...history, ...recovery, ...persistence, ...roleplayContext, ...archiveIndexCache, ...archiveRecords, ...liveArchive, ...evidence, paginateArchive,
        renderNarrativeView, normalizeNarrativeNotes, buildLedgerOverview, ...characterArchiveView, characterExperiences, characterKnowledge, buildCharacterPlans,
        canCheckTodo, describeTodo, sameTodoView, setTodoCompletion, todoForViewer, todoStatus, ...placeArchiveView,
        createSummaryTaskGate, createDebouncedTask, createPromptTextReader, isSubstantiveStoryText, AbortController, structuredClone, setTimeout, clearTimeout, console,
        document: { getElementById: id => nodes.get(id) }, window: {}, SillyTavern: { getContext: () => current },
        confirm: text => { confirmations.push(text); return true; },
        stripStateUpdateMessage, clearDryRunPrompts() {}, preparePromptHistory: chat => chat.map(message => ({ ...message })),
        loadHostPromptProcessor: async () => text => text,
        saveAndVerifyChatMetadata: async (_ctx, expected) => {
            saves++; if (failSave) return { status: 'unknown', reason: 'offline' };
            return { status: 'confirmed' };
        },
        readPersistedFields: async () => ({ status: 'failed' }),
        retrieveLongTermFacts: async (config, memory, query, options) => {
            retrievals.push({ config, memory: copy(memory), query, options });
            return vectors.retrieveLongTermFacts({ ...config, useEmbeddingApi: false }, memory, query, options);
        },
        embedLongTermFactVectors: async (config, memory, options) => {
            embeddings.push({ config, memory, options });
            return 0;
        },
        extractLongTermFacts: async (config, memory, turn, options) => {
            extractions.push({ config, turn, options });
            if (!options.shouldCommit()) return null;
            return facts.applyFactChanges(memory, [{ op: 'add', text: '第' + turn.roundNumber + '轮铜钥匙事实' }], facts.buildFactSource(turn, 'history'));
        },
    });
    current.saveMetadata = async () => {};
    scope.settings = settings;
    scope.status = status;
    vm.runInContext(source + `
        getSettings = () => settings;
        updateFloatingWidgetUI = () => {};
        renderInjectionPreview = () => {};
        renderSummaryProgress = () => {};
        syncHiddenMessagesState = () => {};
        flushSettingInputs = () => {};
        const showStatus = updateStatusBar;
        updateStatusBar = text => status.push(text);
        globalThis.api = { getChatMemory, getPlanningMemory, overwriteMemoryData, saveChatMemory, refreshPromptInjection, showStatus,
            runFactVectorSync, scheduleFactVectorSync, extractHistoryFacts, retryPendingSummarySave, getPendingSummarySave,
            resummarizeRoundInPlace, requestSummaryTaskStop, renderLongTermFacts, bindLongTermFactsUI,
            changeLongTermFact, registerMemoryEvents, memoryOperationBusy, bindSettingsUI, renderPlaceArchive, saveArchiveRecord, bindArchiveRecordUI, archiveRecordActions,
            renderNarrativeArchive, renderFactionArchive, renderCharacterArchive, renderWorldStory, changeWorldDecision, processSingleAiTurn, buildLedgerHtml,
            restorePlayerScores, buildLedgerFreshnessHtml, getLedgerFreshness,
            pendingSaveCount: () => pendingSummarySaves.size + pendingStateSaves.size,
            confirm() { const ctx = getSTContext(); confirmedMemories.set(ctx.chatMetadata, clonePlainData(ctx.chatMetadata.tiandao_memory)); },
            invalidate() { invalidateActiveSummaryWork(); },
            busy(value) { recoveryBusy = value; },
            pendingFacts(draft) { const ctx = getSTContext(), before = clonePlainData(currentMemoryReference());
                retainPendingSummarySave(getStateSaveKey(ctx), currentMemoryReference(), { kind: 'facts', before, draft,
                    signature: recoveryChatSignature(ctx.chat), endMessageId: ctx.chat.length - 1, roundNumber: 2, roundRange: '1-2' }); },
        };`, scope);
    return { api: scope.api, scope, settings, status, confirmations, retrievals, embeddings, extractions, nodes,
        current: () => current, saves: () => saves, fail(value) { failSave = value; },
        switchTo(ctx = fixture()) { current = ctx; current.saveMetadata = async () => {}; },
        seed(text = '铜钥匙归旅人所有。', visibility = 'public') {
            facts.applyFactChanges(current.chatMetadata.tiandao_memory, [{ op: 'add', text, visibility }],
                { kind: 'history', roundRange: '1', startMessageId: 0, endMessageId: 1, signature: 'seed' });
            return facts.getActiveFacts(current.chatMetadata.tiandao_memory).at(-1);
        } };
}
function factListDOM(h) {
    const listeners = new Map();
    for (const id of ['tiandao_facts_list', 'tiandao_facts_count', 'tiandao_facts_prev', 'tiandao_facts_next']) {
        h.nodes.set(id, { innerHTML: '', textContent: '', disabled: false,
            addEventListener(type, listener) { listeners.set(id + ':' + type, listener); } });
    }
    h.api.bindLongTermFactsUI();
    h.api.renderLongTermFacts();
    return {
        list: h.nodes.get('tiandao_facts_list'), count: h.nodes.get('tiandao_facts_count'),
        next() { listeners.get('tiandao_facts_next:click')(); },
        remove(fact) {
            const card = { dataset: { factId: fact.id, factRevision: fact.revisionId } };
            const button = { disabled: false, dataset: { factAction: 'delete' }, closest: () => card };
            return listeners.get('tiandao_facts_list:click')({ target: { closest: () => button } });
        },
    };
}

test('人物目录和详情标明在途目的地与同行者，隐藏轮次，抵达后立即替换', () => {
    const h = harness(3), memory = h.current().chatMetadata.tiandao_memory;
    let ledger = { time: '第1天', characters: {
        旅人: { present: true, location: '客栈' }, 舟子: { present: true, location: '客栈' },
        守卫: { present: false, location: '渡口' },
    }, todosAndPromises: [] };
    const update = (n, text) => {
        ledger = engine.applyStateChanges(ledger, { version: 1, baseRound: n - 1, changes: {} }, n, text,
            { primaryName: '旅人' });
        memory.stateLedger = ledger;
        const before = structuredClone(ledger);
        const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
        assert.deepEqual(ledger, before);
        assert.doesNotMatch(html, /第\s*\d+\s*轮/);
        return html;
    };
    const road = update(1, '旅人和舟子一起赶往渡口。');
    assert.match(road, /data-place="在途，前往渡口，尚未确认抵达 · 同行 舟子"/);
    assert.match(road, /class="sw-cast-place".*在途.*同行 舟子/);
    const arrival = update(2, '旅人和舟子一起抵达渡口。');
    assert.doesNotMatch(arrival, /尚未确认抵达/);
    assert.match(arrival, /class="sw-cast-place".*在渡口 · 同行 舟子/);
});

test('人物名录可按在场地点、离场上次位置或在途目的地找人，同行者与私下知情不参与地点匹配', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters = {
        旅人: { present: true, location: '城门', knowledge: [{ id: 'k', body: '隐秘山谷' }] },
        舟子: { present: false, location: '旧城', aliases: ['阿舟'] },
        甲: { present: false, location: '起点' }, 乙: { present: false, location: '起点' },
        丙: { present: false, location: '旧城' },
    };
    memory.stateLedger.sceneState = { routes: [
        { key: '甲', status: 'travel', destination: '北港', companions: ['乙'], round: 1 },
        { key: '乙', status: 'travel', destination: '北港', companions: ['甲'], round: 1 },
        { key: '丙', status: 'away', companions: [], round: 1 },
    ] };
    const page = characterQuery => h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true, characterQuery });
    const ids = query => [...page(query).matchAll(/data-ledger-person="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(ids('城门'), ['旅人']);
    assert.deepEqual(ids('旧城'), ['舟子']);
    assert.deepEqual(ids('北港'), ['甲', '乙']);
    assert.deepEqual(ids('乙'), ['乙']);
    assert.deepEqual(ids('隐秘山谷'), []);
    assert.deepEqual(ids('起点'), []);
    const html = page('');
    assert.match(html, /data-match="[^"]*阿舟[^"]*旧城"/);
    assert.match(html, /data-match="甲 北港"/);
    assert.match(html, /data-place="上次位置 · 旧城"/);
    assert.equal(html.match(/data-ledger-card=/g).length, 1);
});

test('伏笔间隔可设为仅首次或按剧情日重复，输入截断到范围内并在本地保存', () => {
    const h = harness(1), events = new Map(), saved = [];
    const el = { addEventListener(type, callback) { events.set(type, callback); } };
    h.nodes.set('tiandao_clue_reminder_days', el);
    h.scope.saveSettings = () => saved.push(h.settings.clueReminderDays);
    h.settings.longTermMemory = false;
    h.api.bindSettingsUI();
    assert.equal(Number(el.value), 3);
    for (const [value, expected] of [['0', 0], ['7', 7], ['999', 365], ['-3', 0], ['1.4', 1], ['', '']]) {
        el.value = value;
        events.get('change')();
        assert.equal(h.settings.clueReminderDays, expected);
        assert.equal(saved.at(-1), expected);
        assert.equal(el.value, String(expected));
    }
});

test('脉络面板绑定分类和搜索，切换聊天后清空搜索，开关不请求网络', async t => {
    const h = harness(3), listeners = new Map();
    const network = t.mock.method(globalThis, 'fetch', () => assert.fail('local only'));
    h.scope.saveSettings = () => {};
    h.settings.longTermMemory = false;
    const node = id => h.nodes.get('tiandao_' + id);
    for (const id of ['narrative_panel', 'narrative_search', 'narrative_list', 'narrative_memory', 'scene_memory', 'scoped_ledger',
        'factions_panel', 'factions_list', 'factions_search']) {
        h.nodes.set('tiandao_' + id, { hidden: false, value: '', innerHTML: '',
            addEventListener(type, listener) { listeners.set(id + ':' + type, listener); } });
    }
    h.api.bindSettingsUI();
    assert.equal(node('scene_memory').checked, true);
    assert.equal(node('scoped_ledger').checked, false);
    assert.equal(node('narrative_memory').checked, false);
    const memory = h.current().chatMetadata.tiandao_memory;
    memory.archivePool.push({ id: 'dock', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '旧事',
        narrativeNotes: [{ kind: 'faction', name: '漕帮', topic: '驻地', state: '在南港', status: 'active', people: [],
            places: ['南港'], tags: [], evidence: '漕帮驻扎在南港。', visibility: 'public' }] });
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2, archiveSource: { version: 1, startMessageId: 2,
        endMessageId: 3, roundRange: '2', signature: 'state-current', processed: ['narrativeNotes'],
        narrativeNotes: [{ kind: 'faction', name: '盐帮', topic: '驻地', state: '迁至白鹭渡', status: 'active', people: [],
            places: ['白鹭渡'], tags: [], evidence: '盐帮迁至白鹭渡。', visibility: 'public' }] } }, memory.stateLedger);
    h.api.getChatMemory();
    h.api.renderNarrativeArchive();
    const category = { id: 'td-narrative-category', value: 'legacy', focus() {} };
    h.nodes.set(category.id, category);
    listeners.get('narrative_list:change')({ target: category });
    assert.match(node('narrative_list').innerHTML, /旧 L0 脉络/);
    assert.match(node('narrative_list').innerHTML, /漕帮/);
    assert.doesNotMatch(node('narrative_list').innerHTML, /value="(?:faction|timeline|experience|graph|chapter)"/);
    h.api.renderFactionArchive();
    assert.match(node('factions_list').innerHTML, /盐帮/);
    assert.doesNotMatch(node('factions_list').innerHTML, /漕帮|td-narrative-category/);
    node('factions_search').value = '渡';
    listeners.get('factions_search:input')();
    node('narrative_search').value = '青石巷';
    listeners.get('narrative_search:input')();
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.match(node('narrative_list').innerHTML, /没有匹配/);
    assert.match(node('factions_list').innerHTML, /盐帮/);
    h.switchTo({ ...fixture(), chatId: 'elsewhere' });
    h.api.renderNarrativeArchive();
    h.api.renderFactionArchive();
    assert.equal(node('factions_search').value, '');
    assert.doesNotMatch(node('factions_list').innerHTML, /盐帮/);
    assert.equal(node('narrative_search').value, '');
    assert.doesNotMatch(node('narrative_list').innerHTML, /漕帮/);
    node('narrative_memory').checked = true;
    listeners.get('narrative_memory:change')();
    assert.equal(h.settings.narrativeMemory, true);
    assert.equal(network.mock.callCount(), 0);
});

test('人物数值保留零与布尔值，总览只列变化的子键且转义变量名与内容', () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    const ledger = trust => ({ characters: { 旅人: { variables: {
        relationships: { 林舟: { 信任: trust, 同盟: false } }, '<img src=x>': '<b>' + trust + '</b>', 体力: 0,
    } }, 林舟: { present: false } } });
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, ledger(10));
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, ledger(0));
    const card = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    assert.match(card, /状态数值[\s\S]*体力<\/span><code>0<\/code>/);
    assert.match(card, /data-towards="林舟"[\s\S]*信任<\/span><code>0<\/code>[\s\S]*同盟<\/span><code>否<\/code>[\s\S]*data-ledger-jump="林舟"/);
    assert.equal(memory.stateLedger.characters.旅人.variables.relationships.林舟.同盟, false);
    assert.doesNotMatch(card, /<img src=x>|<b>0<\/b>/);
    const overview = h.api.buildLedgerHtml(memory, undefined, { view: 'overview' });
    assert.match(overview, /状态变量 · relationships › 林舟 › 信任[\s\S]*<s>10<\/s><\/span>\s*<span class="sw-change-arrow">→<\/span>\s*<span>0<\/span>/);
    assert.match(overview, /&lt;img src=x&gt;/);
    assert.doesNotMatch(overview, /<img src=x>|同盟|体力/);
});

test('多人状态同步后往来卡仅显示各角色指向玩家的箭头、阶段和分值', () => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.relationshipMemory = true;
    const old = { characters: { 旅人: {}, 阿绫: {}, 林舟: {} } };
    const changes = { characters: { 旅人: { variables: { relationships: {
        阿绫: { 好感度: 65, 心动值: 0, 关系阶段: '挚友' }, 林舟: { 好感度: 10, 心动值: 0, 关系阶段: '初识' },
    } } } } };
    const next = engine.applyStateChanges(old, { version: 1, baseRound: 0, changes }, 1, undefined, {
        relationshipMemory: true, primaryName: '旅人',
        statusText: '『阿绫：❤️好感度 65｜💓心动值 0｜关系阶段：挚友』\n『林舟：❤️好感度 10｜💓心动值 0｜关系阶段：初识』',
    });
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, next);
    const page = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    const contacts = [...page.matchAll(/<article class="sw-cast-edge"[^>]*>[\s\S]*?<\/article>/gu)].map(m => m[0]);
    assert.equal(contacts.length, 2);
    for (const [name, stage, score] of [['阿绫', '挚友', 65], ['林舟', '初识', 10]]) {
        const card = contacts.find(item => item.includes('<span>' + name + '</span> → <strong>旅人</strong>'));
        assert.ok(card?.includes('<em>' + stage + '</em>'));
        assert.ok(card.includes('好感度</span><code>' + score + '</code>'));
        assert.match(card, /心动值<\/span><code>0<\/code>/);
    }
    assert.doesNotMatch(page, /data-towards="(?:阿绫|林舟)"/);
});

test('人物本轮变化按字段路径定位数值和关系阶段，保留零、否和旧称，不显示已移除的内容', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const ledger = current => ({ characters: {
        旅人: { present: true, variables: {
            体力: current ? 0 : 40, 许可: !current, '状态 › 值': current ? 11 : 10, 状态: { 值: current ? 22 : 20 },
            relationships: { 舟子: { 信任: current ? 68 : 54, 关系阶段: current ? '同盟' : '初识' },
                东港医师: { 信任: 33 } },
            ...(current ? { '<新项>': '<值>' } : { 旧项: '旧值不可见' }),
        }, knowledge: current ? [] : [{ id: 'old', body: '旧知情不可见', sourceRound: 1 }] },
        舟子: { canonicalName: '尚未得知的真名', present: false }, 东港医师: { present: false },
    } });
    const render = () => h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true });
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, ledger(false));
    assert.doesNotMatch(render(), /data-value-target|data-removed-changes/);
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, ledger(true));
    const snapshot = copy(memory.stateLedger), page = render();
    const updates = page.split('class="sw-cast-updates"')[1].split('data-fold="now:当前状态"')[0];
    assert.match(updates, /体力<\/b><span>40 → 0/);
    assert.match(updates, /许可<\/b><span>是 → 否/);
    assert.match(updates, /对舟子的信任<\/b><span>54 → 68/);
    assert.match(updates, /对舟子的关系阶段<\/b><span>初识 → 同盟/);
    assert.match(updates, /&lt;新项&gt;<\/b><span>新增.*&lt;值&gt;/);
    assert.match(updates, /已移除.*知情.*1.*数值.*1/);
    assert.doesNotMatch(updates, /尚未得知的真名|东港医师|旧值不可见|旧知情不可见|<新项>|<值>/);
    const keys = name => [...page.matchAll(new RegExp(name + '="([^"]+)"', 'g'))].map(m => m[1]).sort();
    assert.equal(new Set(keys('data-value-target')).size, 7);
    assert.deepEqual(keys('data-value-target'), keys('data-value-id'));
    assert.deepEqual(memory.stateLedger, snapshot);
});

test('关系成长本轮可定位，同条态度合并后只有一个变动入口，仍有两个编辑入口', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const state = '愿意一起核对账册';
    const item = { dimension: 'relationship', key: '信任', target: '林舟', state, sourceRound: 2 };
    const snapshot = growth => ({ characters: { 旅人: { present: true, growth }, 林舟: { present: false } } });
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, snapshot([]));
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, snapshot([item]));
    const render = entries => {
        const relations = relationships.buildRelationshipIndex(entries, memory.stateLedger.characters, { includeGrowth: true });
        return h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true, relations })
            .split('data-cast-pane="relations"')[1].split('data-cast-pane="tasks"')[0];
    };
    assert.match(render([]), /data-this-round data-archive-field="growth"/);
    const merged = render([{ level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, id: 'r',
        relationNotes: [{ from: '旅人', to: '林舟', topic: '信任', kind: 'attitude', state, visibility: 'limited', status: 'active' }] }]);
    assert.equal(merged.match(/data-this-round/g)?.length, 1);
    assert.equal(merged.match(/data-archive-action="edit"/g)?.length, 2);
    assert.match(merged, /data-this-round data-archive-field="relationNotes"/);
    assert.doesNotMatch(merged, /data-this-round data-archive-field="growth"/);
});

test('仅往来变化时只标记可见的发起人，旧承诺和上一轮往来不触发近况', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const ledger = { characters: { 旅人: { present: true }, 林舟: { present: true } } };
    for (const n of [1, 2]) engine.recordStateLedger(memory, { endMessageId: n * 2 - 1, roundNumber: n }, ledger);
    const render = (kind, n) => {
        const note = { from: '旅人', to: '林舟', topic: '信任', kind, state: '愿意分享账本', status: 'active', visibility: 'limited' };
        const relations = relationships.buildRelationshipIndex([{ level: 0, id: 'test', startMessageId: n * 2 - 2,
            endMessageId: n * 2 - 1, roundRange: String(n), relationNotes: [note] }], ledger.characters);
        const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true, relations });
        return [[...html.matchAll(/data-ledger-person="([^"]+)"[^>]*data-changed="true"/g)].map(m => m[1]),
            (html.match(/data-this-round data-archive-field="relationNotes"/g) || []).length];
    };
    assert.deepEqual(render('attitude', 2), [['旅人'], 1]);
    assert.deepEqual(render('attitude', 1), [[], 0]);
    assert.deepEqual(render('promise', 2), [[], 0]);
});

test('已移除待办只在原本知情的参与者卡片提示数量，不显示旧正文', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const characters = { 旅人: { present: true }, 林舟: { present: true } };
    const todo = { id: 'p', ownerId: '旅人', participantIds: ['林舟'], text: '旧待办内容', viewerPlans: { 林舟: null } };
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, { characters, todosAndPromises: [todo] });
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, { characters, todosAndPromises: [] });
    const page = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    assert.match(page, /data-ledger-card="旅人"[\s\S]*已移除 · 待办 1/);
    assert.doesNotMatch(page.split('data-ledger-card="林舟"')[1], /data-removed-changes/);
    assert.doesNotMatch(page, /旧待办内容|data-ledger-person="林舟"[^>]*data-changed="true"/);
});

test('成长轨迹标记未收录的旧记录，时间线筛选无结果可以清除或回到本人轨迹', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, { characters: { 旅人: { growth: [
        { dimension: 'values', key: '承诺', state: '慎重承诺', sourceRound: 1 },
        { dimension: 'cognition', key: '核对', state: '查验原件', turningPoint: true, sourceRound: 2 },
    ] } } });
    const page = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true });
    assert.equal(page.match(/data-growth-unlisted/g)?.length, 1);
    assert.match(page, /慎重承诺.*未列入时间线/);
    const { timelineEmpty } = characterArchiveView;
    assert.match(timelineEmpty('成长', false, 1), /1 条.*查看成长轨迹/);
    assert.doesNotMatch(timelineEmpty('成长', false, 0), /暂无个人经历|查看成长轨迹/);
    assert.doesNotMatch(timelineEmpty('经历', false, 1), /查看成长轨迹/);
    assert.match(timelineEmpty('全部', false, 0), /经历.*成长/);
    assert.match(timelineEmpty('成长', true, 1), /没有符合.*清除筛选/);
    assert.match(timelineEmpty('成长', false, 1, true), /查看成长轨迹.*清除筛选/);
    assert.match(timelineEmpty('经历', false, 0, true), /暂无个人经历.*清除筛选/);
});

test('人物档案在同一张人物卡中同时保留经历、时间线、关系和待办分区', () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    const ledger = structuredClone(memory.stateLedger);
    ledger.characters = { 旅人: { variables: { 风险: '中等' }, inventory: [], placedItems: [],
        experiences: [{ id: 'pass', body: '失去通行证' }], knowledge: [{ id: 'ferry', body: '听说渡口已开放' }] } };
    ledger.todosAndPromises = [{ id: 'apply', ownerId: '旅人', text: '补办通行证' }];
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, ledger);
    const card = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    for (const heading of ['个人经历', '失去通行证', '知情范围', '听说渡口已开放', '个人时间线', '人物往来', '人物待办', '当前穿着', '随身道具']) {
        assert.match(card, new RegExp(heading));
    }
    assert.doesNotMatch(card, /tiandao_character_view|人物视图|衣物与随身记录/);
});

test('人物名录保留同名区分，只构建当前人物卡，本轮变化仅标记本人收到的内容', () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const ledger = { characters: { 旅人: { present: true }, 东港医师: { canonicalName: '阿青' }, 西港船夫: { canonicalName: '阿青' } },
        todosAndPromises: [{ id: 'meet', text: '南门接货', ownerId: '东港医师', participantIds: ['旅人'] }] };
    engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, ledger);
    const after = engine.applyStateChanges(ledger, { version: 1, baseRound: 1, changes: {
        characters: { 旅人: { knowledge: [{ id: 'k', body: '听闻城门开放。' }] } },
        todosAdd: [{ id: 'meet', text: '北港接货', planAwareIds: ['东港医师'] }] } }, 2);
    engine.recordStateLedger(memory, { endMessageId: 3, roundNumber: 2 }, after);
    const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', selectedOnly: true });
    assert.equal(html.match(/data-ledger-card=/g).length, 1);
    assert.match(html, /阿青 · 东港医师/);
    assert.match(html, /阿青 · 西港船夫/);
    assert.match(html, /data-this-round data-archive-field="knowledge"/);
    assert.match(html, /data-knowledge-search/);
    assert.doesNotMatch(html, /北港接货|data-this-round data-archive-field="todo"/);
});

test('人物档案不带账本同步或重新整理入口', () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    const card = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', includeFreshness: false });
    assert.doesNotMatch(card, /账本快照|同步状态|重新整理本轮|data-reorganize-round-state/);
});

function placeDOM(h) {
    const listeners = new Map();
    const ids = ['panel', 'header', 'title', 'total', 'progress', 'help', 'search', 'clear', 'region',
        'regions', 'list', 'live', 'dialog', 'searchbox', 'headPrint'];
    const node = id => h.nodes.get('tiandao_places_' + id);
    for (const id of ids) h.nodes.set('tiandao_places_' + id, {
        value: '', textContent: '', innerHTML: '', hidden: false, dataset: {}, ownerDocument: h.scope.document,
        querySelector: () => null, querySelectorAll: () => [],
        addEventListener(type, handler) { listeners.set(id + ':' + type, handler); },
    });
    const html = () => node('list').innerHTML;
    return {
        node, html, listeners,
        records: () => html().match(/<article class="sw-place-note"[^>]*>[\s\S]*?<\/article>/g) || [],
        page(index) {
            const button = { dataset: { placeAction: 'page', placeValue: String(index) } };
            listeners.get('panel:click')({ target: { closest: selector => selector === '[data-place-action]' ? button : null } });
        },
    };
}

test('the opt-in place panel, preview and generation see only saved notes from the active chat', async t => {
    const h = harness(3), ctx = h.current(), ui = placeDOM(h);
    const external = t.mock.method(globalThis, 'fetch', () => assert.fail('browsing and place matching are local'));
    const toggle = { addEventListener(type, handler) { ui.listeners.set('place_memory:' + type, handler); } };
    h.nodes.set('tiandao_place_memory', toggle);
    h.settings.longTermMemory = false;
    h.scope.saveSettings = () => {};
    h.api.bindSettingsUI();
    assert.equal(toggle.checked, false);
    ctx.chat.at(-2).mes = '回渡口看看';
    const memory = ctx.chatMetadata.tiandao_memory;
    const notes = Array.from({ length: 21 }, (_, i) => ({ name: '白鹭渡', region: '南港', aliases: ['旧渡口'],
        kind: 'event', people: ['沈舟'], evidence: '白鹭渡的旧事' + i, thread: '', visibility: 'public' }));
    memory.archivePool.push({ id: 'dock', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '当地旧事', placeNotes: notes });
    h.api.getChatMemory();
    toggle.checked = true;
    ui.listeners.get('place_memory:change')();
    assert.equal(h.settings.placeMemory, true);
    h.api.renderPlaceArchive();
    assert.match(ui.html(), /<small class="sw-place-path">南港<\/small>[\s\S]*<h2>白鹭渡<\/h2>/);
    assert.match(ui.html(), /此地近况[\s\S]*旧事20[\s\S]*<details class="sw-place-past" open>[\s\S]*历史留痕\s*<small>20 条<\/small>[\s\S]*1 \/ 3 页/);
    assert.equal(ui.records().length, 9);
    assert.match(ui.html(), /data-place-action="page"[^>]*data-place-value="1"/);
    ui.page(1);
    assert.match(ui.html(), /旧事20[\s\S]*历史留痕\s*<small>20 条<\/small>[\s\S]*旧事11[\s\S]*2 \/ 3 页/);
    assert.equal(ui.records().length, 9);
    ui.node('search').value = '旧事0';
    h.api.renderPlaceArchive();
    assert.match(ui.html(), /匹配记录[\s\S]*旧事0/);
    assert.doesNotMatch(ui.html(), /旧事20|历史留痕/);
    assert.equal(ui.records().length, 1);
    ui.node('search').value = '不存在的地点';
    ui.listeners.get('search:input')();
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.match(ui.html(), /没有匹配的地点/);
    assert.equal(ui.records().length, 0);
    memory.archivePool[0].placeNotes.at(-1).evidence = '尚未保存的改动';
    for (const opts of [{ allowNetwork: false }, { coreChat: ctx.chat }]) {
        const result = await h.api.refreshPromptInjection('', opts);
        assert.match(result.text, /白鹭渡的旧事20/);
        assert.doesNotMatch(result.text, /尚未保存的改动/);
    }
    toggle.checked = false;
    ui.listeners.get('place_memory:change')();
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /【地点档案/);
    h.switchTo({ ...fixture(), chatId: 'next' });
    h.api.renderPlaceArchive();
    assert.equal(ui.node('search').value, '');
    assert.match(ui.html(), /尚未收录地点[\s\S]*在「设置 → 运行」中开启地点档案后，[\s\S]*地点如何收录/);
    assert.doesNotMatch(ui.html(), /白鹭渡|旧事/);
    assert.equal(external.mock.callCount(), 0);
});

test('地点空页只在实际聊天里显示检查进度，欢迎语不算待检查轮次', () => {
    const h = harness(1), ui = placeDOM(h);
    h.settings.placeMemory = true;
    const home = { ...fixture(), getCurrentChatId: () => undefined, chat: [{ is_user: false, mes: '欢迎使用酒馆' }] };
    h.switchTo(home);
    h.api.renderPlaceArchive();
    assert.match(ui.html(), /尚未收录地点[\s\S]*各地的变迁、要事与约定。[\s\S]*地点如何收录/);
    assert.doesNotMatch(ui.html(), /role="status"|地点待检查/);
    h.switchTo(fixture(1));
    h.api.renderPlaceArchive();
    assert.match(ui.html(), /role="status"[\s\S]*地点待检查/);
    h.switchTo(home);
    h.api.renderPlaceArchive();
    assert.doesNotMatch(ui.html(), /role="status"|地点待检查/);
});

test('地点检查进度与选中地点最近记录分开，空结果、缺项、失败和等待下次发送可区分', () => {
    const h = harness(15), ui = placeDOM(h);
    Object.assign(h.settings, { placeMemory: true, l0RoundsPerSummary: 3, summarizeTiming: 'on_next_send' });
    const memory = h.current().chatMetadata.tiandao_memory;
    const note = { name: '寝殿外', kind: 'event', evidence: '门外传来两声轻敲。', visibility: 'public' };
    const entry = { id: 'r12', level: 0, roundRange: '10-12', startMessageId: 18, endMessageId: 23,
        text: '有人敲门。', placeNotes: [note] };
    memory.archivePool.push(entry);
    memory.lastProcessedRound = 12;
    function progress() {
        h.api.renderPlaceArchive(memory);
        return ui.node('progress').textContent;
    }
    const recent = () => ui.html().match(/<small class="sw-place-stamp">([^<]+)<\/small>/)?.[1];
    assert.match(progress(), /进度未知（等待下次发送）/);
    assert.equal(recent(), '此地最近记录 · 第 10–12 轮');
    entry.archiveProcessed = ['placeNotes'];
    assert.match(progress(), /已检查第 10–12 轮（等待下次发送）/);
    memory.archivePool.unshift({ level: 0, roundRange: '1-9', startMessageId: 0, endMessageId: 17, archiveProcessed: ['placeNotes'] });
    h.settings.stateUpdateMode = 'main_response';
    const sources = [13, 14, 15].map(n => ({ startMessageId: n * 2 - 2, endMessageId: n * 2 - 1,
        roundRange: String(n), signature: String(n), processed: ['placeNotes'] }));
    memory.stateSync = { version: 1, base: { round: 12, endMessageId: 23 }, entries: [{ round: 15, endMessageId: 29 }], archives: sources };
    assert.equal(progress(), '地点已检查至第 15 轮');
    assert.equal(recent(), '此地最近记录 · 第 10–12 轮');
    assert.equal(ui.records().length, 1);
    sources[1].processed = [];
    assert.match(progress(), /至第 13 轮（第 14 轮待同步）/);
    sources[1].archiveIssues = ['placeNotes'];
    assert.match(progress(), /第 14 轮校验失败/);
    sources[1].placeNotes = [{ ...note, name: '城门', evidence: '城门封闭。' }];
    assert.match(progress(), /第 14 轮部分无效/);
    assert.equal(recent(), '此地最近记录 · 第 10–12 轮');
    ui.node('search').value = '城门';
    assert.match(progress(), /第 14 轮部分无效/);
    assert.equal(recent(), '此地最近记录 · 第 14 轮');
    h.settings.placeMemory = false;
    assert.equal(progress(), '地点档案已关闭');
    assert.equal(recent(), '此地最近记录 · 第 14 轮');
});

test('地点面板区分现状、插叙和无法排序的状态，删除来源后重新判断', () => {
    const h = harness(2), ctx = h.current(), ui = placeDOM(h);
    const memory = ctx.chatMetadata.tiandao_memory;
    const record = (n, time, state) => ({ id: 'r' + n, level: 0, roundRange: String(n), startMessageId: n*2-2, endMessageId: n*2-1,
        text: '港口见闻。', placeNotes: [{ name: '芦荻港', region: '', aliases: [], kind: 'change', stateKey: '通航',
            state, time, thread: '', people: [], evidence: time + '芦荻港' + state + '。', visibility: 'public' }] });
    const html = () => {
        h.api.renderPlaceArchive(memory);
        return ui.html();
    };
    memory.archivePool.push(record(1, '第8天', '全面恢复通航'), record(2, '第2天', '封航'));
    assert.match(html(), /当前状态[\s\S]*全面恢复通航[\s\S]*历史留痕[\s\S]*此前状态[\s\S]*封航/);
    memory.archivePool.push(record(3, '夏末', '更换航线'));
    const uncertain = html();
    assert.equal(uncertain.match(/时间先后未明/g)?.length, 2);
    assert.doesNotMatch(uncertain, /当前状态/);
    memory.archivePool.splice(-1);
    memory.archivePool.splice(-2, 1);
    assert.match(html(), /当前状态[\s\S]*封航/);
    assert.equal(ui.records().length, 1);
});

test('地点面板归并带中点前缀的同地点、标明当前/此前状态且不重复展示同句原文', () => {
    const h = harness(2), ctx = h.current(), ui = placeDOM(h);
    const memory = ctx.chatMetadata.tiandao_memory;
    memory.archivePool.push(
        { id: 'r1', level: 0, roundRange: '1-3', startMessageId: 0, endMessageId: 3, text: '香炉翻倒。',
            placeNotes: [{ name: '专属告解室', parent: '中央大教堂', region: '', aliases: [], kind: 'change',
                stateKey: '香炉状态', state: '撞翻了矮脚铜烛台旁的一只银质香炉', people: ['加百列', '阿斯塔'],
                thread: '', evidence: '撞翻了矮脚铜烛台旁的一只银质香炉', visibility: 'public' }] },
        { id: 'r2', level: 0, roundRange: '4-6', startMessageId: 4, endMessageId: 5, text: '香炉仍倒在地上。',
            placeNotes: [{ name: '中央大教堂·专属告解室', region: '', aliases: [], kind: 'state',
                stateKey: '香炉状态', state: '膝盖磕在翻倒的银质香炉边缘，溅起一片灰白的香灰', people: ['阿斯塔'],
                thread: '', evidence: '他的左臂骤然折弯，膝盖磕在翻倒的银质香炉边缘，溅起一片灰白的香灰。', visibility: 'public' }] },
    );
    h.api.renderPlaceArchive();
    const listHtml = ui.html();
    assert.equal(ui.node('panel').dataset.size, 'one');
    assert.match(listHtml, /<small class="sw-place-path">中央大教堂<\/small>[\s\S]*<h2>专属告解室<\/h2>/);
    assert.doesNotMatch(listHtml, /别名 · 中央大教堂·专属告解室/);
    const records = ui.records();
    assert.equal(records.length, 2);
    assert.match(records[0], /时间不详[\s\S]*阿斯塔[\s\S]*当前状态[\s\S]*膝盖磕在翻倒的银质香炉边缘/);
    assert.match(records[1], /此前状态/);
    assert.doesNotMatch(records.join('').replace(/<[^>]+>/g, ''), /第 [\d–-]+ 轮|专属告解室|他的左臂/);
    assert.equal((listHtml.match(/撞翻了矮脚铜烛台旁的一只银质香炉/g) || []).length, 1);
    assert.doesNotMatch(listHtml, /查看原文依据/);
});

test('短时结果提示消失时一并清除标题和朗读区，后续错误提示有独立时长', () => {
    const h = harness(), label = {}, announcement = {}, timers = new Map();
    const bar = { style: {}, querySelector: () => label, classList: { toggle() {} } };
    h.nodes.set('tiandao_status_bar', bar);
    h.nodes.set('tiandao_status_announcement', announcement);
    h.scope.setTimeout = (callback, delay) => { timers.set(delay, callback); return delay; };
    h.scope.clearTimeout = id => timers.delete(id);
    h.api.showStatus('已应用 2 项修改');
    assert.equal(announcement.textContent, '已应用 2 项修改');
    assert.equal(bar.style.display, 'flex');
    timers.get(3500)();
    assert.equal(bar.style.display, 'none');
    assert.deepEqual([label.textContent, bar.title, announcement.textContent], ['', '', '']);
    h.api.showStatus('已应用 2 项修改');
    h.api.showStatus('保存失败', true);
    assert.equal(timers.has(3500), false);
    assert.equal(announcement.textContent, '保存失败');
    timers.get(9000)();
    assert.equal(announcement.textContent, '');
});

test('人物时间线和人物卡按本人已知安排检查编辑与删除，旧视角不打开编辑框或显示新内容', async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory, listeners = new Map();
    h.nodes.set('tiandao_tab_archive_content', { addEventListener(type, listener) { listeners.set(type, listener); } });
    h.api.bindArchiveRecordUI();
    const viewerId = '旅人';
    memory.stateLedger = engine.applyStateChanges({ characters: { 旅人: {}, 守卫: {} }, todosAndPromises: [
        { id: 'meet', ownerId: '守卫', participantIds: [viewerId], text: '码头会合' },
    ] }, { version: 1, baseRound: 1, changes: { todosAdd: [{ id: 'meet', text: '桥头会合', planAwareIds: ['守卫'] }] } }, 2);
    const [sourceNote] = memory.stateLedger.todosAndPromises;
    const note = todoForViewer(sourceNote, viewerId);
    const html = h.api.archiveRecordActions('todo', { note, sourceNote, viewerId });
    assert.match(html, /data-todo-viewer="旅人"/);
    assert.doesNotMatch(html, /桥头/);
    const archiveKey = html.match(/data-archive-key="([^"]+)"/)[1];
    for (const timeline of [true, false]) for (const action of ['edit', 'delete']) {
        const row = { dataset: { archiveField: 'todo', archiveKey, todoViewer: timeline ? viewerId : '' }, querySelector: () => null };
        const button = { dataset: { archiveAction: action }, closest: selector => selector === '[data-archive-key]'
            ? row : timeline ? null : { dataset: { ledgerCard: viewerId } } };
        await listeners.get('click')({ target: { closest: () => button } });
        assert.match(h.status.at(-1), /无法从当前视角修改/);
        assert.doesNotMatch(h.status.at(-1), /桥头/);
    }
    assert.deepEqual(h.confirmations, []);
    assert.equal(memory.stateLedger.todosAndPromises[0].text, '桥头会合');
});

test('档案内安排未改但本人尚未获知取消时，编辑、直接保存和删除都不泄露或覆盖真实状态', async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory, listeners = {};
    h.nodes.set('tiandao_tab_archive_content', { addEventListener(type, listener) { listeners[type] = listener; } });
    h.api.bindArchiveRecordUI();
    const viewerId = '旅人';
    memory.stateLedger = engine.applyStateChanges({ characters: { 旅人: {}, 守卫: {} }, todosAndPromises: [
        { id: 'meet', ownerId: '守卫', participantIds: [viewerId], text: '码头会合' },
    ] }, { version: 1, baseRound: 1, changes: { todosAdd: [{ id: 'meet', status: 'cancelled', statusAwareIds: ['守卫'] }] } }, 2);
    const [sourceNote] = memory.stateLedger.todosAndPromises, before = structuredClone(sourceNote);
    const html = h.api.archiveRecordActions('todo', { note: todoForViewer(sourceNote, viewerId), sourceNote, viewerId });
    const archiveKey = html.match(/data-archive-key="([^"]+)"/)[1];
    const alert = {}, editor = { querySelector: () => alert,
        querySelectorAll: () => [{ dataset: { archiveInput: 'status' }, value: 'completed' }] };
    for (const timeline of [true, false]) for (const action of ['edit', 'save', 'delete']) {
        const row = { dataset: { archiveField: 'todo', archiveKey, todoViewer: timeline ? viewerId : '' },
            querySelector: () => action === 'save' ? editor : null };
        const button = { dataset: { archiveAction: action }, closest: selector => selector === '[data-archive-key]'
            ? row : timeline ? null : { dataset: { ledgerCard: viewerId } } };
        await listeners.click({ target: { closest: () => button } });
        assert.match(h.status.at(-1), /无法从当前视角修改/);
        assert.doesNotMatch(h.status.at(-1), /取消|失约|完成|cancelled/);
        if (action === 'save') assert.match(alert.textContent, /无法从当前视角修改/);
    }
    assert.deepEqual(h.confirmations, []);
    assert.equal(h.saves(), 0);
    assert.deepEqual(memory.stateLedger.todosAndPromises, [before]);
    assert.equal(memory.stateLedger.deletedTodos, undefined);
});

test('总览补通知失败保留原知情范围和恢复点，原键重试仅发安排，再补结果才恢复人物编辑', async () => {
    const h = harness(), metadata = h.current().chatMetadata, memory = metadata.tiandao_memory;
    const ledger = { characters: { 小满: { aliases: ['满满'] }, 林舟: {}, 沈知微: {} },
        todosAndPromises: [{ id: 'letter', text: '查收商会来信', kind: 'task', ownerId: '小满', participantIds: ['林舟'],
            status: 'cancelled', statusAwareIds: ['沈知微'], viewerPlans: { 小满: null, 林舟: null } }] };
    for (const roundNumber of [1, 2]) engine.recordStateLedger(memory, { roundNumber, endMessageId: 2 * roundNumber - 1 }, ledger);
    const overview = () => h.api.buildLedgerHtml(h.api.getChatMemory(), undefined, { view: 'overview' });
    const key = () => overview().match(/data-archive-field="todo" data-archive-key="([^"]+)"/)?.[1];
    const note = () => h.api.getChatMemory().stateLedger.todosAndPromises[0];
    const snapshot = index => engine.getStateLedgerAtMessage(memory, index).ledger.todosAndPromises[0];
    const original = copy(note());
    for (const noticeScope of ['plan', 'result']) {
        const recordKey = key(), before = copy(note()), points = copy(metadata.suwei_memory_recovery_v1);
        assert.ok(recordKey);
        const save = () => h.api.saveArchiveRecord('todo', recordKey, { noticeScope, noticePeople: '满满、小满' });
        h.fail(true);
        await assert.rejects(save(), /offline/);
        assert.equal(key(), recordKey);
        assert.deepEqual(note(), before);
        assert.deepEqual(snapshot(3), before);
        assert.deepEqual(metadata.suwei_memory_recovery_v1, points);
        assert.equal(h.api.memoryOperationBusy(), false);
        h.fail(false);
        await save();
        const sent = note();
        assert.equal(todoStatus(sent), 'cancelled');
        assert.equal(todoForViewer(sent, '林舟'), null);
        assert.equal(todoForViewer(sent, '沈知微'), null);
        assert.deepEqual(snapshot(1), original);
        assert.deepEqual(snapshot(3), sent);
        assert.equal(metadata.suwei_memory_recovery_v1.length, (points?.length || 0) + 1);
        assert.deepEqual(metadata.suwei_memory_recovery_v1.at(-1).memory.stateLedger.todosAndPromises, [before]);
        const view = todoForViewer(sent, '小满');
        assert.equal(view.text, '查收商会来信');
        const actions = h.api.archiveRecordActions('todo', { note: view, sourceNote: sent, viewerId: '小满' });
        if (noticeScope === 'plan') {
            assert.equal(todoStatus(view), 'pending');
            assert.deepEqual(sent.statusAwareIds, ['沈知微']);
            assert.match(actions, /此视角只读/);
            assert.doesNotMatch(actions, /data-archive-action=/);
            assert.match(overview(), /管理待办/);
        } else {
            assert.equal(todoStatus(view), 'cancelled');
            assert.deepEqual(sent.statusAwareIds, ['沈知微', '小满']);
            assert.match(actions, /data-archive-action="edit"/);
            assert.doesNotMatch(overview(), /管理待办/);
        }
    }
    assert.equal(h.saves(), 4);
});

test('补通知等待保存确认时，生成提示仍使用原知情范围，失败重试成功才更新', async t => {
    const h = harness(), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    ctx.characters[0].name = '小满';
    const ledger = { characters: { 小满: {}, 沈知微: {} }, todosAndPromises: [
        { id: 'mail', text: '查收商会来信', kind: 'task', ownerId: '小满', status: 'cancelled',
            statusAwareIds: ['沈知微'], viewerPlans: { 小满: null } },
    ] };
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1 }, ledger);
    const seesPlan = async () => (await h.api.refreshPromptInjection('', { coreChat: copy(ctx.chat) })).text.includes('查收商会来信');
    const persist = h.scope.saveAndVerifyChatMetadata;
    for (const noticeScope of ['plan', 'result']) {
        const html = h.api.buildLedgerHtml(h.api.getChatMemory(), undefined, { view: 'overview' });
        const key = html.match(/data-archive-field="todo" data-archive-key="([^"]+)"/)[1];
        const save = () => h.api.saveArchiveRecord('todo', key, { noticeScope, noticePeople: '小满' });
        const started = deferred(), release = deferred();
        t.after(() => release.resolve());
        h.scope.saveAndVerifyChatMetadata = async () => {
            started.resolve();
            await release.promise;
            return { status: 'failed', reason: '测试保存失败' };
        };
        const before = noticeScope === 'result';
        assert.equal(await seesPlan(), before);
        const pending = assert.rejects(save(), /测试保存失败/);
        await started.promise;
        // 用户在宿主保存期间发出新消息，旧聊天原文和记忆基线不变。
        if (noticeScope === 'plan') ctx.chat.push({ is_user: true, mes: '今天有什么安排？' });
        const during = await seesPlan();
        release.resolve();
        await pending;
        assert.equal(during, before, noticeScope);
        assert.equal(await seesPlan(), before);
        h.scope.saveAndVerifyChatMetadata = persist;
        await save();
        assert.equal(await seesPlan(), !before);
        assert.equal(ctx.chat.at(-1).mes, '今天有什么安排？');
    }
});

test('有历史的往来改分类要明确选择范围，改回原分类会清空选择，整组只保存一次', async () => {
    const h = harness(), memory = h.current().chatMetadata.tiandao_memory;
    const base = { from: '小满', to: '沈知微', fromKey: '小满', toKey: '沈知微', kind: 'other', topic: '城门托付',
        status: 'active', visibility: 'public', knownBy: [] };
    memory.stateLedger.characters = { 小满: {}, 沈知微: {} };
    memory.archivePool = ['把钥匙留给沈知微', '只托她看管一晚'].map((state, i) => ({ id: 'group-' + i, level: 0,
        roundRange: String(i + 1), startMessageId: i * 2, endMessageId: i * 2 + 1, text: state, relationNotes: [{ ...base, state }] }));
    memory.levels[0] = structuredClone(memory.archivePool);
    h.settings.relationshipMemory = true;
    const latest = h.api.getChatMemory().archivePool.at(-1);
    const html = h.api.archiveRecordActions('relationNotes', { ...latest, sourceId: latest.id, note: latest.relationNotes[0] });
    const archiveKey = html.match(/data-archive-key="([^"]+)"/)[1];
    const events = {}, alert = {}, control = value => ({ value, parentElement: { hidden: true },
        focus() { this.focused = true; }, addEventListener(type, fn) { this[type] = fn; } });
    const kind = { ...control('other'), dataset: { archiveInput: 'kind' } }, choice = control('');
    const form = { querySelectorAll: () => [kind], querySelector: selector => ({
        '[data-archive-input="kind"]': kind, '[data-relation-scope]': choice, '[role="alert"]': alert,
    })[selector] };
    const row = { dataset: { archiveField: 'relationNotes', archiveKey }, children: [],
        insertAdjacentHTML(_pos, content) { this.content = content; },
        querySelector(selector) { return selector === '.sw-record-fields' ? this.content && form : kind; } };
    h.nodes.set('tiandao_tab_archive_content', { addEventListener(type, listener) { events[type] = listener; } });
    h.api.bindArchiveRecordUI();
    const click = action => events.click({ target: { closest: () => ({ dataset: { archiveAction: action }, closest: () => row }) } });
    await click('edit');
    assert.ok(row.content, h.status.at(-1));
    assert.match(row.content, /class="sw-record-history" hidden[\s\S]*?连同此前 1 条一起改/);
    kind.value = 'interaction'; kind.change();
    assert.equal(choice.parentElement.hidden, false);
    await click('save');
    assert.equal(choice.focused, true);
    assert.match(alert.textContent, /请选择/);
    assert.equal(h.saves(), 0);
    choice.value = 'history'; choice.change();
    assert.equal(alert.textContent, '');
    kind.value = 'other'; kind.change();
    assert.equal(choice.parentElement.hidden, true);
    assert.equal(choice.value, '');
    kind.value = 'interaction'; kind.change();
    choice.value = 'history'; choice.change();
    await click('save');
    assert.equal(h.saves(), 1);
    assert.ok(memory.archivePool.every(row => row.relationNotes[0].kind === 'interaction'));
    assert.equal(memory.archivePool[0].relationNotes[0].state, '把钥匙留给沈知微');
    assert.deepEqual(memory.levels[0], memory.archivePool);
});

test('档案委托点击覆盖编辑取消、校验、删除确认与保存失败重试', async () => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory, listeners = new Map();
    h.nodes.set('tiandao_tab_archive_content', { addEventListener(type, listener) { listeners.set(type, listener); } });
    h.api.bindArchiveRecordUI();
    const entry = { id: 'ui-archive', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1,
        placeNotes: [{ name: '广场', people: ['甲'], time: '九月初一', kind: 'event', visibility: 'public',
            event: '铜像揭幕', evidence: '广场铜像揭幕。' }] };
    memory.archivePool.push(entry); memory.levels[0].push(structuredClone(entry));
    const ui = placeDOM(h);
    h.api.renderPlaceArchive();
    const key = ui.html().match(/data-archive-key="([^"]+)"/)?.[1];
    assert.ok(key);
    let editor;
    const row = { dataset: { archiveField: 'placeNotes', archiveKey: key }, children: [{ hidden: false }],
        insertAdjacentHTML(_position, html) {
            assert.match(html, /data-archive-input="event"/);
            editor = { removed: false, alert: { textContent: '' }, inputs: [
                { dataset: { archiveInput: 'time' }, value: '九月初一' },
                { dataset: { archiveInput: 'people' }, value: '甲' },
                { dataset: { archiveInput: 'event' }, value: '' },
            ], querySelectorAll: () => editor.inputs,
            querySelector(selector) { return selector === '[role="alert"]' ? editor.alert : null; },
            remove() { editor.removed = true; } };
        },
        querySelector(selector) {
            if (selector === '.sw-record-fields') return editor && !editor.removed ? editor : null;
            if (selector === '[data-archive-input]') return editor?.inputs[0];
            return { focus() {} };
        } };
    const click = action => listeners.get('click')({ target: { closest: () => ({
        dataset: { archiveAction: action }, disabled: false, closest: () => row,
    }) } });
    await click('edit');
    assert.equal(row.children[0].hidden, true, h.status.at(-1));
    await click('cancel');
    assert.equal(editor.removed, true);
    assert.equal(row.children[0].hidden, false);

    await click('edit');
    await click('save');
    assert.match(editor.alert.textContent, /事件格式无效/);
    assert.equal(entry.placeNotes[0].event, '铜像揭幕');
    editor.inputs[2].value = '铜像落成';
    h.fail(true);
    await click('save');
    assert.ok(editor.alert.textContent);
    assert.equal(entry.placeNotes[0].event, '铜像揭幕');
    h.fail(false);
    await click('save');
    assert.equal(memory.archivePool[0].placeNotes[0].event, '铜像落成', `${editor.alert.textContent} ${h.status.at(-1)}`);

    h.api.renderPlaceArchive();
    row.dataset.archiveKey = ui.html().match(/data-archive-key="([^"]+)"/)?.[1];
    await click('delete');
    assert.match(h.confirmations.at(-1), /确定删除这条地点记录/);
    assert.equal(memory.archivePool[0].placeNotes, undefined);
});

test('档案条目编辑与删除走宿主确认，失败回退、切换聊天后旧按钮失效', async () => {
    const h = harness(1), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    const ui = worldDOM(h);
    const original = { ...worldNote(), decision: 'pending' };
    const entry = { id: 'record-a', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '广场新建雕像。',
        placeNotes: [{ name: '广场', people: ['甲'], time: '九月初一', kind: 'event', visibility: 'public',
            event: '广场新建雕像', evidence: '甲与同伴目睹广场新建雕像。' }],
        worldNotes: [original], worldDecisions: [{ id: original.id, decision: 'accepted', atMessageId: 1 }] };
    memory.archivePool.push(entry);
    memory.levels[0].push(structuredClone(entry));
    memory.lastProcessedRound = 1;
    memory.lastProcessedMessageId = 1;
    const panel = placeDOM(h);
    const html = () => { h.api.renderPlaceArchive(); return panel.html(); };
    const key = () => html().match(/data-archive-key="([^"]+)"/)?.[1];
    const first = key();
    assert.ok(first);
    assert.match(panel.records()[0], /九月初一[\s\S]*甲[\s\S]*<p>新建雕像<\/p>[\s\S]*核对原文、编辑或删除/);
    assert.doesNotMatch(panel.records()[0].replace(/<[^>]+>/g, ''), /同伴|广场|第 1 轮|依据/);
    h.fail(true);
    await assert.rejects(h.api.saveArchiveRecord('placeNotes', first, { event: '不应写入' }));
    assert.equal(key(), first);
    assert.doesNotMatch(JSON.stringify(memory), /不应写入/);
    h.fail(false);
    await h.api.saveArchiveRecord('placeNotes', first, { time: '九月初二', people: '甲、乙', event: '雕像落成' });
    assert.match(html(), /九月初二[\s\S]*甲、乙[\s\S]*雕像落成/);
    assert.equal(memory.levels[0][0].placeNotes[0].event, '雕像落成');
    assert.equal(memory.archivePool[0].text, '广场新建雕像。');
    await assert.rejects(h.api.saveArchiveRecord('placeNotes', first, null), /记录已变更/);
    const second = key();
    await h.api.saveArchiveRecord('placeNotes', second, null);
    h.api.renderPlaceArchive();
    assert.equal(panel.records().length, 0);
    assert.doesNotMatch(panel.html(), /广场|data-archive-key/);
    assert.equal(memory.archivePool[0].placeNotes, undefined);
    assert.equal(memory.levels[0][0].placeNotes, undefined);
    h.api.renderWorldStory();
    assert.equal(ui.node('world_list').innerHTML, '');
    ui.node('world_filter').value = 'resolved';
    h.api.renderWorldStory();
    const done = ui.node('world_list').innerHTML;
    assert.match(done, /已完成/);
    assert.doesNotMatch(done, /触发依据|三日后。/);
    const worldKey = done.match(/data-archive-key="([^"]+)"/)[1];
    await h.api.saveArchiveRecord('worldNotes', worldKey, null);
    assert.deepEqual(Array.from(memory.archivePool[0].worldDecisions || []), []);
    assert.equal(memory.archivePool[0].worldNotes, undefined);
    h.switchTo({ ...fixture(1), chatId: 'other' });
    await assert.rejects(h.api.saveArchiveRecord('placeNotes', second, null), /记录已变更/);
    assert.ok(h.saves() >= 4);
});

test('总览同轮显示完整档案、事实、人物成长与称呼，旧轮和引文不混入', () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    Object.assign(h.settings, { worldMode: 'review', placeMemory: true, relationshipMemory: true, narrativeMemory: true });
    const common = { time: '申时', characters: { 沈舟: { location: '南港', present: false } }, todosAndPromises: [] };
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1, archiveSource: { version: 1,
        signature: 'one', roundRange: '1', startMessageId: 0, endMessageId: 1, processed: ['placeNotes'],
        placeNotes: [{ name: '旧城', kind: 'event', evidence: '旧城失火', visibility: 'public' }] } }, common);
    const next = copy(common);
    next.characters.沈舟.addressing = '称她为阿绫';
    next.characters.沈舟.growth = [{ key: '夜行', dimension: 'cognition', state: '敢走夜路', sourceRound: 2, evidence: '隐藏引文' }];
    const placeNotes = Array.from({ length: 12 }, (_, i) => ({ name: '新城', kind: 'event',
        event: '揭幕第' + i + '尊雕像', evidence: '隐藏引文' + i, visibility: 'public' }));
    engine.recordStateLedger(memory, { roundNumber: 2, endMessageId: 3, archiveSource: { version: 1,
        signature: 'two', roundRange: '2', startMessageId: 2, endMessageId: 3,
        processed: ['placeNotes', 'relationNotes', 'worldNotes', 'narrativeNotes'], placeNotes,
        relationNotes: [{ from: '沈舟', to: '阿绫', kind: 'attitude', topic: '信任', state: '成为好友',
            status: 'active', visibility: 'limited', knownBy: [], evidence: '隐藏引文' }],
        worldNotes: [worldNote({ decision: 'accepted' })],
        narrativeNotes: [{ name: '古书', topic: '作者', kind: 'clue', status: 'active', visibility: 'public',
            state: '重新发现手稿', people: [], places: [], tags: [], evidence: '隐藏引文' }] } }, next);
    facts.applyFactChanges(memory, [{ op: 'add', text: '确认继承人' }],
        { kind: 'history', roundRange: '2', startMessageId: 2, endMessageId: 3, signature: 's2' });
    const overview = h.api.buildLedgerHtml(memory, undefined, { view: 'overview' });
    assert.match(overview, /id="sw-heading-archive"[^>]*>.*剧情动态<\/h3>\s*<span class="sw-pane-count">16<\/span>/);
    assert.match(overview, /id="sw-read-archive"[^>]*>动态 <b>16<\/b>/);
    assert.deepEqual([...overview.matchAll(/data-pane="(\w+)"/g)].map(m => m[1]), ['archive', 'review', 'cast', 'todo']);
    assert.deepEqual([...overview.matchAll(/data-read="(\w+)"/g)].map(m => m[1]), ['cast', 'archive', 'review', 'todo']);
    const cast = overview.split('id="sw-pane-cast"')[1].split('</section>')[0];
    assert.match(cast, /人物变化<\/h3>\s*<span class="sw-pane-count">2 项<\/span>/);
    assert.match(cast, /class="sw-person-name"><strong>沈舟<\/strong><small>2 项<\/small><\/div>/);
    assert.equal(cast.match(/class="sw-ledger-change"/g).length, 2);
    assert.doesNotMatch(cast, /新城|成为好友|重新发现手稿/);
    for (const text of ['称她为阿绫', '敢走夜路', '成为好友', '重新发现手稿', '沈舟修好了渡船', '确认继承人']) {
        assert.ok(overview.includes(text), text);
    }
    assert.equal(overview.match(/尊雕像/g).length, 12);
    assert.doesNotMatch(overview, /旧城失火|隐藏引文/);
});

function worldDOM(h) {
    const listeners = new Map();
    for (const suffix of ['world_panel', 'world_mode', 'world_list', 'world_search', 'world_filter', 'world_prev', 'world_count', 'world_next',
        'relationship_memory', 'relationships_panel', 'relationships_search', 'relationships_select', 'relationships_list', 'relationships_prev', 'relationships_count', 'relationships_next']) {
        h.nodes.set('tiandao_' + suffix, { value: '', hidden: false, innerHTML: '', textContent: '', tagName: suffix === 'world_mode' ? 'SELECT' : 'INPUT',
            addEventListener(type, handler) { listeners.set(suffix + ':' + type, handler); } });
    }
    h.scope.saveSettings = () => {};
    h.api.bindSettingsUI();
    return { node: name => h.nodes.get('tiandao_' + name), listeners };
}

const worldNote = (extra = {}) => ({ id: 'w1', actor: '沈舟', thread: '修船', activity: '沈舟修好了渡船', location: '北城', time: '三日后',
    stage: 'resolved', kind: 'proposed', impact: 'major', visibility: 'observable', observable: '船匠寄来完工通知', evidence: '三日后。', decision: 'pending', ...extra });

test('支线初始页复用推进选择框，搜索无结果和仅有已完成支线时保留原工具栏', () => {
    const h = harness(1), { node, listeners } = worldDOM(h);
    const mode = node('world_mode'), list = node('world_list');
    const slot = { append(select) { select.parentNode = slot; } };
    const label = { after(select) { select.parentNode = node('world_panel'); } };
    h.nodes.set('tiandao_world_mode_label', label);
    Object.assign(mode, { setAttribute() {}, removeAttribute() {} });
    Object.assign(h.scope, { renderWorldEmpty, bindArchiveHelp() {} });
    Object.defineProperty(list, 'innerHTML', {
        set(html) {
            this.firstElementChild = html.includes('data-world-mode-slot') ? {
                dataset: {}, querySelector: selector => selector === '[data-world-mode-slot]' ? slot : null,
            } : null;
        },
    });

    h.api.renderWorldStory();
    const empty = list.firstElementChild;
    assert.equal(mode.parentNode, slot);
    mode.value = 'review';
    listeners.get('world_mode:change')();
    assert.equal(h.settings.worldMode, 'review');
    assert.equal(list.firstElementChild, empty);
    assert.equal(empty.dataset.mode, 'review');

    node('world_search').value = '渡船';
    h.api.renderWorldStory();
    assert.equal(mode.parentNode, node('world_panel'));
    assert.match(list.textContent, /暂无匹配进展/);
    node('world_search').value = '';
    h.api.renderWorldStory();
    assert.equal(mode.parentNode, slot);

    const memory = engine.createEmptyMemoryData();
    memory.archivePool = [{ id: 'e1', level: 0, text: '三日后。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        worldNotes: [worldNote({ decision: 'accepted' })] }];
    h.api.renderWorldStory(memory);
    assert.equal(mode.parentNode, node('world_panel'));
    assert.equal(node('world_count').textContent, '0 条 · 1/1 页');
    node('world_filter').value = 'resolved';
    h.api.renderWorldStory(memory);
    assert.equal(node('world_count').textContent, '1 条 · 1/1 页');
});

test('旧档支线面板与编年记录按证据显示待核实，查找时不修改源记录', () => {
    const h = harness(2), { node } = worldDOM(h), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    const letter = worldNote({ kind: 'observed', decision: 'accepted', stage: 'active', thread: '停航消息',
        activity: '寄出停航消息', observable: '停航消息', channel: '驿报', knownAt: '第4天', time: '第3天',
        knownBy: ['阿绫'], knownIn: ['南城'], evidence: '沈舟用驿报寄出停航消息，开市消息传到南城，阿绫尚未收到。' });
    memory.archivePool = [{ level: 0, id: 'mail', roundRange: '1', text: '寄出驿报。', startMessageId: 0, endMessageId: 1,
        worldNotes: [letter] }];
    const before = structuredClone(memory.archivePool);
    h.api.renderWorldStory(memory);
    node('world_search').value = '待核实';
    h.api.renderWorldStory(memory);
    for (const text of [node('world_list').innerHTML, renderNarrativeView(memory, { category: 'chronicle' })]) {
        assert.match(text, /收件待核实：阿绫/);
        assert.match(text, /传达地区待核实：南城/);
        assert.doesNotMatch(text, /收信人 阿绫|知情者：阿绫|获知于第4天|传至南城|传至：南城/);
    }
    assert.deepEqual(memory.archivePool, before);
});

test('支线当前卡可按收件人检索，分列传言与澄清，删除澄清会恢复原来的收件范围', async () => {
    const h = harness(2), { node } = worldDOM(h), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    memory.stateLedger.time = '第4天';
    memory.stateLedger.characters = { 阿绫: { present: true }, 阿兰: { present: true }, 沈舟: { present: false } };
    const common = { kind: 'observed', decision: 'accepted', stage: 'active', thread: '通航', messageKey: '船期', channel: '驿报' };
    const early = worldNote({ ...common, delivery: 'rumor', knownBy: ['阿绫', '阿兰'], time: '第2天',
        observable: '明早复航', evidence: '阿绫和阿兰收到驿报中的传言「明早复航」。', activity: '船期传言传出' });
    const late = worldNote({ ...common, delivery: 'corrected', id: 'fix', knownBy: ['阿绫'], time: '第3天',
        observable: '渡口仍然封闭', evidence: '阿绫收到驿报澄清「渡口仍然封闭」。', activity: '船期澄清送达' });
    memory.archivePool = [early, late].map((item, i) => ({ level: 0, id: 'mail' + i, roundRange: String(i+1),
        text: '寄出驿报。', startMessageId: 2*i, endMessageId: 2*i+1, worldNotes: [item] }));
    memory.levels[0] = copy(memory.archivePool);
    const before = copy(memory.archivePool);
    h.api.renderWorldStory(memory);
    node('world_search').value = '阿兰';
    h.api.renderWorldStory(memory);
    const html = node('world_list').innerHTML;
    assert.match(html, /各方最近收到的版本/);
    assert.match(html, /阿兰 · 收到传言 · [^<]*明早复航/);
    assert.match(html, /阿绫 · 收到澄清 · [^<]*渡口仍然封闭/);
    assert.doesNotMatch(html, /阿绫、阿兰|阿兰 · 收到澄清|data-world-id="w1"/);
    assert.deepEqual(memory.archivePool, before);
    const key = html.match(/data-archive-key="([^"]+)"/)[1];
    await h.api.saveArchiveRecord('worldNotes', key, null);
    h.api.renderWorldStory(memory);
    assert.match(node('world_list').innerHTML, /阿绫、阿兰 · 收到传言/);
    assert.doesNotMatch(node('world_list').innerHTML, /渡口仍然封闭/);
});

test('a live proposal can be reviewed before L0 and a later decision rewinds even when the state cursor lags', async () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    engine.recordStateLedger(memory, { roundNumber: 1, endMessageId: 1,
        archiveSource: { version: 1, startMessageId: 0, endMessageId: 1, roundRange: '1', signature: 'sample',
            processed: ['worldNotes'], worldNotes: [worldNote()] } }, memory.stateLedger);
    h.api.confirm();
    const decision = end => world.worldStoryRecords(liveArchive.getArchiveReadView(memory, end), end)[0].note.decision;
    assert.equal(await h.api.changeWorldDecision('w1', 'accepted'), true);
    assert.equal(memory.archivePool.length, 0);
    assert.equal(decision(1), 'pending');
    assert.equal(decision(3), 'accepted');
    assert.equal(await h.api.changeWorldDecision('w1', 'rejected'), true);
    assert.equal(decision(3), 'rejected');
    assert.equal(engine.rollbackMemoryFromMessageIndex(memory, 2), true);
    assert.equal(decision(3), 'pending');
});

test('重复支线编号不会把已完成记录带回当前列表，隐藏的主线也不会让按钮变得可审批', async () => {
    const h = harness(2), { node } = worldDOM(h), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    memory.archivePool = [{ id: 'e1', level: 0, text: '三日后。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        worldNotes: [worldNote({ decision: 'accepted' }), worldNote({ id: 'pending', thread: '收集木料' })] },
        { id: 'e2', level: 0, text: '又过了一天。', roundRange: '2', startMessageId: 2, endMessageId: 3,
            worldNotes: [worldNote({ decision: 'accepted', stage: 'active', thread: '修桥', activity: '修桥进行中' }),
                worldNote({ id: 'pending', thread: '替旅人去找人' })] }];
    memory.levels[0] = structuredClone(memory.archivePool);
    h.api.renderWorldStory();
    const list = node('world_list').innerHTML;
    assert.match(list, /修桥进行中/);
    assert.match(list, /收集木料/);
    assert.match(list, /待审阅 · 幕后推演 · 拟完成/);
    assert.doesNotMatch(list, /替旅人去找人|已完成|data-world-action/);
    const overview = h.api.buildLedgerHtml(memory, undefined, { view: 'overview' });
    assert.match(overview, /记录 ID 重复，暂不能审批/);
    assert.doesNotMatch(overview, /data-ledger-review="accepted"|替旅人去找人/);
    assert.equal(await h.api.changeWorldDecision('pending', 'accepted'), false);
    assert.equal(h.saves(), 0);
});

test('人物卡上可编辑进行中的支线，完成后离开人物卡并进入已完成筛选', async () => {
    const h = harness(1), { node } = worldDOM(h), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    memory.stateLedger.characters.沈舟 = { present: false, location: '北城' };
    memory.archivePool = [{ id: 'e1', level: 0, text: '三日后。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        worldNotes: [worldNote({ stage: 'active', activity: '正在选木料', decision: 'accepted' })] }];
    memory.levels[0] = structuredClone(memory.archivePool);
    const card = () => h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    const key = card().match(/data-archive-field="worldNotes" data-archive-key="([^"]+)"/)?.[1];
    assert.ok(key);
    await h.api.saveArchiveRecord('worldNotes', key, { stage: 'resolved', activity: '渡船已修复' });
    assert.doesNotMatch(card(), /正在选木料|渡船已修复/);
    h.api.renderWorldStory();
    node('world_filter').value = 'resolved';
    h.api.renderWorldStory();
    assert.match(node('world_list').innerHTML, /渡船已修复.*已完成/);
    assert.equal(memory.levels[0][0].worldNotes[0].stage, 'resolved');
});

test('world mode selector, review buttons, saved-only preview and failed-save rollback work through the UI', async () => {
    const h = harness(3), { node, listeners } = worldDOM(h), memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.time = '第4天';
    memory.archivePool = [{ id: 'e1', level: 0, text: '三日后。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        worldNotes: [worldNote({ time: '第3天' })] }];
    memory.levels[0] = memory.archivePool.slice();
    h.api.getChatMemory();
    node('world_mode').value = 'review';
    listeners.get('world_mode:change')();
    assert.equal(h.settings.worldMode, 'review');
    h.api.renderWorldStory();
    assert.match(node('world_list').innerHTML, /待审阅.*幕后推演/);
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /船匠寄来/);
    memory.archivePool[0].worldNotes[0].decision = 'accepted';
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /船匠寄来/);
    memory.archivePool[0].worldNotes[0].decision = 'pending';
    const click = decision => listeners.get('world_list:click')({ target: { closest: () => ({ dataset: { worldAction: decision },
        closest: () => ({ dataset: { worldId: 'w1' } }) }) } });
    h.fail(true); await click('accepted');
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.decision, 'pending');
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /船匠寄来/);
    h.fail(false); await click('accepted');
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.decision, 'accepted');
    assert.equal(world.worldStoryRecords(memory.archivePool, 4)[0].note.decision, 'pending');
    assert.match((await h.api.refreshPromptInjection()).text, /船匠寄来/);
    node('world_mode').value = 'autonomous'; listeners.get('world_mode:change')();
    assert.equal(h.settings.worldMode, 'autonomous');
    await click('rejected');
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /船匠寄来/);
    node('world_mode').value = 'routine'; listeners.get('world_mode:change')();
    assert.equal(h.settings.worldMode, 'routine');
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.decision, 'rejected');
    h.switchTo({ ...fixture(), chatId: 'other' }); h.api.renderWorldStory();
    assert.equal(node('world_count').textContent, '0 条 · 1/1 页');
});

test('character cards show projected relationship state without original evidence, including off-ledger people', () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.relationshipMemory = true;
    memory.stateLedger.characters.阿绫 = { canonicalName: '阿绫', aliases: [], importance: 'core' };
    memory.archivePool = [
        { id: 'e1', level: 0, text: '阿绫当众信任沈舟，私下戒备沈舟。', roundRange: '1', startMessageId: 0, endMessageId: 1,
            relationNotes: [
                { from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'attitude', topic: '信任', status: 'active',
                    visibility: 'public', knownBy: [], state: '逐渐建立信任', evidence: '阿绫当众信任沈舟' },
                { from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'attitude', topic: '戒备', status: 'ended',
                    visibility: 'limited', knownBy: ['阿绫'], state: '已不再戒备', evidence: '私下戒备沈舟' },
            ] },
        { id: 'e2', level: 0, text: '阿绫仍然信任沈舟。', roundRange: '2', startMessageId: 2, endMessageId: 3,
            relationNotes: [{ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'attitude', topic: '信任', status: 'active',
                visibility: 'public', knownBy: [], state: '仍然信任', evidence: '阿绫仍然信任沈舟' }] },
    ];
    const data = h.api.getChatMemory();
    const index = relationships.buildRelationshipIndex(memory.archivePool, data.stateLedger.characters);
    const html = h.api.buildLedgerHtml(data, undefined, { view: 'characters', relations: index, characterQuery: '' });
    assert.match(html, /人物往来/);
    assert.match(html, /data-towards="沈舟">\s*<details data-fold="contact" open>\s*<summary><h4>/);
    assert.match(html, /data-fold="态度与情感" open>\s*<summary><h5>态度与情感<small>1 条/);
    assert.match(html, /<h6>信任<\/h6><span data-audience="public">公开[\s\S]*?<p>仍然信任<\/p>/);
    assert.match(html, /此前记录 · 1 条/);
    assert.doesNotMatch(html, /私下关系|公开关系|data-fold="(?:当前关系|相处经历|纪念日)"/);
    assert.match(html, /data-fold="已结束的往来">\s*<summary><h5>已结束的往来<small>1 条/);
    assert.match(html, /<small class="sw-contact-origin">态度与情感<\/small><h6>戒备<\/h6>[\s\S]*?未记录其他知情人[\s\S]*?<p>已不再戒备<\/p>/);
    assert.match(html, /阿绫的视角/);
    assert.doesNotMatch(html, /data-ledger-jump="沈舟"/);
    assert.doesNotMatch(html, /阿绫当众信任沈舟|私下戒备沈舟|阿绫仍然信任沈舟|触发依据|约定以铜印为凭|来源于|第\s*\d+\s*轮/);
});

test('往来按对象、分类与事项分层，长列表先折叠，空分类省略，零值在分类之前', () => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.relationshipMemory = true;
    const characters = { 阿绫: { variables: { relationships: { 沈舟: { 信任: 0 } } } }, 沈舟: {}, 苏晚: {} };
    memory.stateLedger.characters = characters;
    const notes = ['other', 'attitude', 'interaction', 'interaction', 'interaction', 'anniversary'].map((kind, i) => ({
        from: '阿绫', to: '沈舟', kind, topic: '事项' + i, state: '记录' + i, time: '3月1日',
        status: 'active', visibility: 'public', knownBy: [],
    }));
    const relations = relationships.buildRelationshipIndex([{ level: 0, startMessageId: 0, endMessageId: 1,
        relationNotes: [...notes, ...notes.slice(2, 5).map(item => ({ ...item, to: '苏晚' }))] }], characters);
    const html = h.api.buildLedgerHtml(memory, undefined, { view: 'characters', relations });
    assert.match(html, /data-cast-tab="relations"[^>]*>[\s\S]*?往来<small>2<\/small>/);
    const [, first, other] = html.split(/<article class="sw-cast-edge"/);
    assert.match(first, /data-fold="contact" open>[\s\S]*?<code>0<\/code>[\s\S]*?data-fold="当前关系" open>/);
    assert.deepEqual([...first.matchAll(/<h5>([^<]+)<small>(\d+) 条/g)].map(m => m.slice(1)),
        [['当前关系', '1'], ['态度与情感', '1'], ['相处经历', '3'], ['纪念日', '1']]);
    assert.equal(first.match(/class="sw-contact-group" data-fold="[^"]+" open/g).length, 1);
    assert.match(other, /data-towards="苏晚">\s*<details data-fold="contact">/);
    assert.match(other, /data-fold="相处经历">\s*<summary><h5>相处经历<small>3 条/);
    assert.doesNotMatch(other, /data-fold="(?:当前关系|态度与情感|纪念日)"/);
});

test('限定知情按各版原称谓显示，排除本人，不从对方身份推断知情', () => {
    const chars = { 阿绫: { aliases: ['绫姑娘'] }, 沈舟: {}, 秦伯: { canonicalName: '秦章' } };
    const base = { from: '阿绫', to: '沈舟', kind: 'attitude', topic: '信任', state: '愿意让他保管账册',
        status: 'active', visibility: 'limited', knownBy: ['阿绫', '绫姑娘'] };
    const archive = [
        { level: 0, startMessageId: 0, endMessageId: 1, roundRange: '1', relationNotes: [base] },
        { level: 0, startMessageId: 2, endMessageId: 5, roundRange: '2-3',
            relationNotes: [{ ...base, time: '八月初二', knownBy: ['绫姑娘', '秦伯'] }] },
    ];
    const rows = relationships.projectRelationships(relationships.buildRelationshipIndex(archive, chars), '阿绫', { includeRecords: true });
    const { content } = characterArchiveView.characterRelations('阿绫', chars, rows, [], true, () => '');
    const [latest, previous] = content.split('此前记录 · 1 条');
    assert.match(latest, /<summary data-audience="limited">限定知情/);
    assert.match(latest, /另有秦伯知情<\/div>/);
    assert.match(latest, /<span>八月初二<\/span>/);
    assert.doesNotMatch(content, /另有沈舟|绫姑娘|秦章|来源于|第\s*[\d-]+\s*轮/);
    assert.match(previous, /未记录其他知情人/);
    assert.doesNotMatch(previous, /秦伯|sw-cast-stamp/);
    const keys = [...content.matchAll(/class="sw-contact-audience" data-fold="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(keys).size, 2);
});

test('旧往来的时地和正文过滤来源及附带引文，保留剧情日期、概述和原始存档', () => {
    const chars = { 阿绫: {}, 沈舟: {} };
    const base = { from: '阿绫', to: '沈舟', kind: 'interaction', topic: '第二轮谈判', status: 'active',
        visibility: 'public', knownBy: [], place: '北岸', evidence: '隐去的对话证据' };
    const archive = [
        { level: 0, startMessageId: 0, endMessageId: 1, roundRange: '1', relationNotes: [{ ...base, time: '第1轮', state: '商议交接。（原文：“一定要来。”）' }] },
        { level: 0, startMessageId: 2, endMessageId: 5, roundRange: '2-3', relationNotes: [{ ...base, time: '第三天（来源于第 2–3 轮）',
            status: 'ended', state: '确认交接。引文：到时见。' }] },
    ];
    const before = structuredClone(archive);
    const rows = relationships.projectRelationships(relationships.buildRelationshipIndex(archive, chars), '阿绫', { includeRecords: true });
    const { lead, content } = characterArchiveView.characterRelations('阿绫', chars, rows, [], true, () => '');
    assert.equal(lead, '');
    assert.match(content, /第二轮谈判[\s\S]*<span>第三天<\/span><span>北岸<\/span>[\s\S]*确认交接。<\/p>/);
    assert.match(content, /此前记录[\s\S]*<span>北岸<\/span>[\s\S]*商议交接。<\/p>/);
    assert.doesNotMatch(content, /来源|第\s*\d|隐去的对话证据|原文|引文|一定要来|到时见/);
    assert.deepEqual(archive, before);
});

test('近况优先最近有效对象，已结束的事项按原分类保留历史和编辑入口', () => {
    const chars = { 阿绫: {}, 沈舟: {}, 苏晚: {}, 林钰: {} };
    const base = { from: '阿绫', to: '沈舟', kind: 'other', topic: '同盟', state: '已结盟',
        status: 'active', visibility: 'public', knownBy: [] };
    const notes = [base, { ...base, to: '林钰', state: '共同经营书铺' },
        { ...base, to: '苏晚', kind: 'interaction', topic: '交钥匙', state: '托她照看书铺。另有一件事。' },
        { ...base, status: 'ended', state: '同盟解除' }];
    const archive = notes.map((note, i) => ({ level: 0, startMessageId: i, endMessageId: i, roundRange: String(i + 1), relationNotes: [note] }));
    const render = entries => {
        const rows = relationships.projectRelationships(relationships.buildRelationshipIndex(entries, chars), '阿绫', { includeRecords: true });
        return characterArchiveView.characterRelations('阿绫', chars, rows, [{ path: ['relationships', '沈舟', '好感'], value: 0 }],
            true, record => '<button data-id="' + record.endMessageId + '">编辑</button>');
    };
    const { content, lead } = render(archive);
    assert.match(lead, /data-contact-target="苏晚"/);
    assert.match(lead, /公开<\/small>托她照看书铺。/);
    assert.doesNotMatch(lead, /另有一件事|林钰|沈舟/);
    assert.doesNotMatch(content, /来源于|第\s*\d+\s*轮/);
    const [, first, second, last] = content.split('<article class="sw-cast-edge"');
    assert.match(first, /data-towards="苏晚">\s*<details data-fold="contact" open>[\s\S]*?data-contact-latest/);
    assert.match(second, /data-towards="林钰"/);
    assert.match(last, /data-towards="沈舟"[\s\S]*?<code>0<\/code>/);
    assert.match(last, /data-fold="已结束的往来">[\s\S]*?sw-contact-origin">原有关系[\s\S]*?data-id="3">编辑[\s\S]*?此前记录 · 1 条[\s\S]*?data-id="0">编辑/);
    assert.doesNotMatch(last, /data-contact-latest|data-fold="当前关系"/);
    assert.equal(render([archive[0], archive[3]]).lead, '');
    assert.match(render([]).lead, /好感 <strong>0<\/strong>/);
});

test('近况直达会打开被折叠的对象和分类，普通往来标签保留折叠状态', () => {
    const clicks = [], scroller = { scrollTop: 60 }, contact = { open: false }, group = { open: false };
    let focused = false, scrolled = false;
    const latest = { closest: () => group, focus: () => { focused = true; }, scrollIntoView: () => { scrolled = true; } };
    const edge = { dataset: { towards: '苏晚' }, querySelector: selector => selector === 'details' ? contact : latest };
    const card = { dataset: { ledgerCard: '阿绫', tab: 'now' }, querySelector: () => scroller,
        querySelectorAll: selector => selector === '[data-towards]' ? [edge] : [] };
    const picker = { addEventListener() {}, querySelector: () => picker };
    const root = { closest: () => picker, querySelectorAll: () => [card],
        addEventListener(type, fn) { if (type === 'click') clicks.push(fn); } };
    characterArchiveView.bindCharacterArchive(root);
    const click = dataset => {
        const button = { dataset, closest: selector => selector === '[data-ledger-card]' ? card : null };
        for (const fn of clicks) fn({ target: { closest: () => button } });
    };
    click({ castTab: 'relations' });
    assert.deepEqual([contact.open, group.open, focused, scrolled], [false, false, false, false]);
    click({ castTab: 'now' });
    click({ castOpen: 'relations', contactTarget: '苏晚' });
    assert.deepEqual([contact.open, group.open, focused, scrolled], [true, true, true, true]);
});

test('关系页同一变化只展示一次，关系与成长按钮分别操作原记录', async () => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.relationshipMemory = true;
    const state = '愿意让沈舟保管账册';
    memory.stateLedger.characters.阿绫 = { canonicalName: '阿绫', importance: 'core', growth: [
        { dimension: 'relationship', target: '沈舟', key: '信任', state, sourceRound: 1 }] };
    memory.archivePool = [{ id: 'e1', level: 0, text: '阿绫委托沈舟。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        relationNotes: [{ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'attitude', topic: '信任',
            state, status: 'active', visibility: 'limited', knownBy: [] }] }];
    memory.levels[0] = structuredClone(memory.archivePool);
    const card = () => {
        const data = h.api.getChatMemory();
        const relations = relationships.buildRelationshipIndex(data.archivePool, data.stateLedger.characters, { includeGrowth: true });
        return h.api.buildLedgerHtml(data, undefined, { view: 'characters', relations });
    };
    const html = card();
    assert.equal(html.split('data-cast-pane="relations"')[1].split(state).length, 2);
    assert.doesNotMatch(html.split('data-cast-pane="relations"')[0], /阿绫委托沈舟/);
    const relation = html.match(/data-archive-field="relationNotes" data-archive-key="([^"]+)">\s*<small>关系<\/small>/)?.[1];
    const growth = html.match(/data-archive-field="growth" data-archive-key="([^"]+)">\s*<small>成长<\/small>/)?.[1];
    assert.ok(relation && growth && relation !== growth);
    await h.api.saveArchiveRecord('growth', growth, { state: '只在离城时委托保管' });
    assert.equal(memory.archivePool[0].relationNotes[0].state, state);
    assert.match(card(), /只在离城时委托保管/);
    await h.api.saveArchiveRecord('relationNotes', relation, null);
    assert.doesNotMatch(card(), /愿意让沈舟保管账册|data-archive-field="relationNotes"/);
    assert.equal(memory.stateLedger.characters.阿绫.growth[0].state, '只在离城时委托保管');
});

test('unconfirmed identity aliases cannot activate relationship recall', async () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    h.settings.relationshipMemory = true;
    memory.stateLedger.characters.沈舟 = { canonicalName: '沈舟', aliases: [], importance: 'core' };
    memory.archivePool = [{ id: 'e1', level: 0, text: '阿绫当众信任沈舟。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        relationNotes: [{ from: '阿绫', to: '沈舟', fromKey: '阿绫', toKey: '沈舟', kind: 'attitude', topic: '信任', status: 'active',
            visibility: 'public', knownBy: [], evidence: '阿绫当众信任沈舟' }] }];
    h.api.getChatMemory();
    memory.stateLedger.characters.沈舟.aliases.push('未保存的新身份');
    assert.doesNotMatch((await h.api.refreshPromptInjection('未保存的新身份')).text, /【人物关系/);
    assert.match((await h.api.refreshPromptInjection('沈舟')).text, /【人物关系/);
});


test('真实归档入口保留超过 200 人的账本，按需加载与备份不丢离场人物', async t => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory;
    Object.assign(h.settings, { scopedLedger: true, apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' });
    for (let i = 0; i < 220; i++) memory.stateLedger.characters['旧友' + i] = {
        present: false, importance: 'supporting', lastSeenRound: 1, location: '南港', inventory: ['凭证' + i] };
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        l0_summary: '旅人抵达城门。', keywords: [], stateLedger: { time: '第一天', characters: {} },
    }) } }] })));
    assert.equal(await h.api.processSingleAiTurn(1), true);
    const { createMemoryBackup, parseMemoryBackup } = await import('../memory-backup.js');
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'cast', 123)), 'cast').memory;
    assert.equal(Object.keys(restored.stateLedger.characters).length, 220);
    assert.deepEqual(restored.stateLedger.characters.旧友219.inventory, ['凭证219']);
    const outsider = await h.api.refreshPromptInjection('旧友219');
    assert.doesNotMatch(outsider.text, /凭证219/);
    h.current().characters[0].name = '旧友219';
    const plan = await h.api.refreshPromptInjection('旧友219');
    assert.match(plan.text, /凭证219/);
    assert.doesNotMatch(plan.text, /凭证218/);
});

test('completed offstage progress appears once in the round overview and leaves the active character card', async t => {
    const h = harness(1), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    h.settings.worldMode = 'routine';
    Object.assign(h.settings, { apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' });
    memory.stateLedger.characters.沈舟 = { canonicalName: '沈舟', present: false, importance: 'core', statusAndAction: '离开客栈' };
    ctx.chat[1].mes = '三日后。';
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        l0_summary: '三日后，旅人继续旅行。', keywords: [], worldNotes: [worldNote({ impact: 'routine' })],
    }) } }] })));
    assert.equal(await h.api.processSingleAiTurn(1), true);
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.decision, 'accepted');
    assert.match(h.api.buildLedgerHtml(memory), /最后记录的行动/);
    assert.match(h.api.buildLedgerHtml(memory, undefined, { view: 'overview' }), /沈舟修好了渡船.*已完成/);
    assert.doesNotMatch(h.api.buildLedgerHtml(memory, undefined, { view: 'characters' }), /沈舟修好了渡船/);
    assert.equal(fetch.mock.callCount(), 1);
});

test('旁观目录不展示旧读者，保留历史，切回入局仍能查看本人的物品', () => {
    const h = harness(1), memory = h.current().chatMetadata.tiandao_memory;
    memory.stateLedger.characters = { 旅人: { inventory: ['船票：北港渡轮'] }, 沈舟: { present: true } };
    memory.playerMode = 'observer';
    const before = structuredClone(memory);
    const page = () => h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
    assert.doesNotMatch(page(), /北港渡轮|data-ledger-card="旅人"|sw-cast-badge">玩家/);
    assert.match(page(), /沈舟/);
    assert.deepEqual(memory, before);
    memory.playerMode = 'player';
    assert.match(page(), /北港渡轮/);
});

test('设置页切换参与方式只保存当前聊天，失败恢复，不改全局设置或调用模型', async t => {
    const h = harness(1), first = h.current(), second = fixture(1);
    const events = new Map(), el = { addEventListener(type, listener) { events.set(type, listener); } };
    h.nodes.set('tiandao_player_mode', el);
    h.nodes.set('tiandao_player_mode_hint', { textContent: '' });
    const network = t.mock.method(globalThis, 'fetch', () => assert.fail('no model request'));
    h.settings.longTermMemory = false;
    h.api.bindSettingsUI();
    const select = value => {
        el.value = value;
        return events.get('change')({ target: el });
    };
    assert.equal(el.value, 'auto');
    await select('observer');
    assert.equal(first.chatMetadata.tiandao_memory.playerMode, 'observer');
    assert.equal(h.settings.playerMode, undefined);
    assert.match(h.nodes.get('tiandao_player_mode_hint').textContent, /场外/);
    h.switchTo(second);
    h.scope.renderPlayerMode();
    assert.equal(el.value, 'auto');
    await select('player');
    h.switchTo(first);
    h.scope.renderPlayerMode();
    assert.equal(el.value, 'observer');
    h.fail(true);
    await select('auto');
    assert.equal(el.value, 'observer');
    assert.equal(h.api.getChatMemory().playerMode, 'observer');
    assert.equal(second.chatMetadata.tiandao_memory.playerMode, 'player');
    assert.equal(h.saves(), 3);
    assert.equal(network.mock.callCount(), 0);
});

for (const card of ['沈舟', '北港群像', '大世界·七国']) {
    test(card + '重新总结首轮时即使模型漏写玩家也保留原人物键和档案，不从未来借状态', async t => {
        const h = harness(2), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
        Object.assign(h.settings, { apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test',
            longTermMemory: false, relationshipMemory: true, summaryRetryCount: 0 });
        ctx.name1 = '阿禾';
        ctx.name2 = card;
        ctx.chat[0].mes = '我接过船票。';
        ctx.chat[1].mes = '沈舟与阿禾登船。\n沈舟：好感度 0';
        memory.playerMode = 'player';
        const profile = { canonicalName: '林青禾', aliases: ['阿禾'], present: false,
            inventory: ['船票：北港渡轮'], knowledge: [{ id: '印章', body: '只有本人知道的暗号', sourceRound: 1 }] };
        const old = { characters: { 旅客甲: profile }, todosAndPromises: [], time: '第1日' };
        const future = { ...old, characters: { 旅客甲: { ...profile, inventory: ['后来取得的钥匙'] } } };
        memory.archivePool = [old, future].map((postStateSnapshot, i) => ({ id: 'story' + i, level: 0, text: '原有记录。',
            roundRange: String(i + 1), startMessageId: i * 2, endMessageId: i * 2 + 1, postStateSnapshot }));
        memory.levels[0] = memory.archivePool.slice();
        Object.assign(memory, { stateLedger: structuredClone(future), lastProcessedRound: 2, lastProcessedMessageId: 3 });
        h.api.getChatMemory();
        let request;
        t.mock.method(globalThis, 'fetch', async (_url, options) => {
            request = JSON.parse(options.body).messages;
            const characters = { 沈舟: { importance: 'core', importanceReason: '陪同旅客持续护航' } };
            if (card === '北港群像') characters.阿禾 = { variables: { 体力: 93 } };
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
                l0_summary: '沈舟与阿禾登船。', keywords: [], stateLedger: { characters }, relationNotes: [],
            }) } }] }));
        });
        assert.equal(await h.api.resummarizeRoundInPlace(h.settings, ctx, ctx.chat, 1, memory, 'same', 0), true);
        assert.match(request[0].content, /玩家入局/);
        assert.doesNotMatch(request[1].content, /后来取得的钥匙|只有本人知道的暗号/);
        const rebuilt = engine.resolveStateLedgerAfterEntry(memory, memory.archivePool[0]);
        assert.deepEqual(Object.keys(rebuilt.characters).sort(), ['旅客甲', '沈舟']);
        assert.equal(rebuilt.characters.旅客甲.present, true);
        assert.equal(rebuilt.characters.旅客甲.lastSeenRound, 1);
        assert.equal(rebuilt.characters.旅客甲.inventory[0], '船票：北港渡轮');
        assert.equal(rebuilt.characters.旅客甲.knowledge[0].body, '只有本人知道的暗号');
        assert.equal(rebuilt.characters.沈舟.variables.relationships.旅客甲.好感度, 0);
        if (card === '北港群像') assert.equal(rebuilt.characters.旅客甲.variables.体力, 93);
        assert.equal(memory.stateLedger.characters.旅客甲.inventory[0], '后来取得的钥匙');
        assert.equal(memory.stateLedger.characters.旅客甲.present, false);
    });
}

test('same-range rebuilding preserves reviewed proposals and decisions with their evidence', async t => {
    const h = harness(1), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
    h.settings.worldMode = 'review';
    Object.assign(h.settings, { apiUrl: 'https://fixture.invalid/v1', apiKey: 'fixture', model: 'test' });
    ctx.chat[1].mes = '三日后。';
    const source = { id: 'e1', level: 0, text: '三日后。', roundRange: '1', startMessageId: 0, endMessageId: 1,
        worldNotes: [worldNote()], worldDecisions: [{ id: 'w1', decision: 'accepted', atMessageId: 1 }] };
    memory.archivePool = [source]; memory.levels[0] = [source];
    memory.lastProcessedRound = 1; memory.lastProcessedMessageId = 1;
    h.api.getChatMemory();
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        l0_summary: '三日后，旅人继续旅行。', keywords: [], worldNotes: [],
    }) } }] })));
    assert.equal(await h.api.resummarizeRoundInPlace(h.settings, ctx, ctx.chat, 1, memory, 'same', 0), true);
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.decision, 'accepted');
    assert.equal(world.worldStoryRecords(memory.archivePool)[0].note.id, 'w1');
});

test('delete click immediately refreshes the fact DOM before preview or animation-frame work completes', async () => {
    const h = harness(), removed = h.seed('应立即移除的事实');
    h.seed('继续保留的事实'); h.api.getChatMemory();
    const dom = factListDOM(h), started = deferred(), release = deferred();
    h.scope.refreshPromptInjection = async () => { started.resolve(); await release.promise; };
    assert.match(dom.list.innerHTML, /应立即移除的事实/);
    const deletion = dom.remove(removed);
    await started.promise;
    try {
        assert.equal(h.current().chatMetadata.tiandao_memory.longTermFacts.revisions.at(-1).op, 'delete');
        assert.doesNotMatch(dom.list.innerHTML, /应立即移除的事实/);
        assert.match(dom.list.innerHTML, /继续保留的事实/);
        assert.equal(dom.count.textContent, '1 条 · 1/1 页');
    } finally { release.resolve(); await deletion; }
});

test('deleting the last fact on the final page immediately clamps the fact DOM to the previous page', async () => {
    const h = harness();
    for (let i = 0; i < 11; i++) h.seed('分页事实' + i);
    const memory = h.api.getChatMemory(), last = facts.getActiveFacts(memory).at(-1);
    const dom = factListDOM(h); dom.next();
    assert.equal(dom.count.textContent, '11 条 · 2/2 页');
    await dom.remove(last);
    assert.equal(dom.count.textContent, '10 条 · 1/1 页');
    assert.doesNotMatch(dom.list.innerHTML, /分页事实10/);
    assert.match(dom.list.innerHTML, /分页事实0/);
    assert.equal(h.nodes.get('tiandao_facts_next').disabled, true);
});

test('a failed fact delete keeps the DOM row and the original saved fact', async () => {
    const h = harness(), fact = h.seed(); h.api.getChatMemory();
    const dom = factListDOM(h), before = dom.list.innerHTML;
    h.fail(true);
    await dom.remove(fact);
    assert.equal(dom.list.innerHTML, before);
    assert.equal(dom.count.textContent, '1 条 · 1/1 页');
    assert.equal(facts.getActiveFacts(h.current().chatMetadata.tiandao_memory)[0].revisionId, fact.revisionId);
    assert.match(h.status.at(-1), /事实保存失败/);
});

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('planning and preview retain confirmed facts while a draft changes or deletes them', async () => {
    const h = harness(), old = h.seed(); h.api.getChatMemory();
    facts.editFact(h.current().chatMetadata.tiandao_memory, old.id, { text: '未保存的铜钥匙改动' });
    const plan = await h.api.refreshPromptInjection();
    assert.match(plan.text, /铜钥匙归旅人所有/);
    assert.doesNotMatch(plan.text, /未保存/);
    assert.equal(h.retrievals[0].options.allowEmbedding, false);
    assert.equal(h.embeddings.length, 0);
    facts.deleteFact(h.current().chatMetadata.tiandao_memory, old.id);
    assert.match((await h.api.refreshPromptInjection()).text, /铜钥匙归旅人所有/);
});

test('generation independently retrieves facts with raw and old-summary retrieval disabled', async () => {
    const h = harness(); h.seed(); h.api.getChatMemory();
    const chat = h.current().chat.map((message, index) => ({ ...message, index }));
    const plan = await h.api.refreshPromptInjection('', { coreChat: chat });
    assert.ok(plan.injections.some(item => item.kind === 'facts'));
    assert.equal(h.retrievals[0].options.allowEmbedding, true);
    assert.equal(h.retrievals[0].options.generationEnd, 3);
    assert.equal(plan.rawMessages, 4);
});

test('fact query is aborted by scope invalidation and a same-file owner switch drops late results', async () => {
    const h = harness(); h.seed(); h.api.getChatMemory();
    const gate = deferred(); let options;
    h.scope.retrieveLongTermFacts = async (_settings, memory, _query, value) => { options = value; await gate.promise; return facts.getActiveFacts(memory); };
    const query = h.api.refreshPromptInjection();
    await tick();
    h.api.invalidate(); assert.equal(options.signal.aborted, true);
    const next = fixture(); next.characters[0].avatar = 'two.png'; h.switchTo(next);
    gate.resolve(); assert.equal(await query, null);
});

test('overwrite retains only public cache entries matching the replacement fact revision and signature', () => {
    const h = harness(), original = h.seed(), target = h.current().chatMetadata.tiandao_memory;
    const cache = fact => ({ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature, model: 'mock', dim: 2, embedding: [1, 0] });
    target.factVectors = [cache(original)];
    const draft = copy(target); facts.editFact(draft, original.id, { text: '铜钥匙现归守卫。' });
    const edited = facts.getActiveFacts(draft)[0];
    draft.factVectors = [cache(edited), { ...cache(edited), sig: 'wrong' }];
    h.api.overwriteMemoryData(target, draft);
    assert.deepEqual(copy(target.factVectors), [cache(edited)]);
    const privateDraft = copy(target); facts.editFact(privateDraft, edited.id, { visibility: 'private' });
    h.api.overwriteMemoryData(target, privateDraft); assert.equal(target.factVectors.length, 0);
});

test('facts pending retry saves existing generated revisions without extracting again', async () => {
    const h = harness(); h.seed(); const memory = h.api.getChatMemory(), draft = copy(memory);
    facts.applyFactChanges(draft, [{ op: 'add', text: '铜钥匙新发现。' }]);
    h.api.pendingFacts(draft);
    assert.equal(facts.getActiveFacts(h.api.getPlanningMemory(h.current(), memory)).length, 1);
    assert.equal(h.api.getPendingSummarySave().kind, 'facts');
    assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(facts.getActiveFacts(memory).length, 2);
    assert.equal(h.extractions.length, 0);
});

test('background embedding waits for confirmation and discards a late edit result', async () => {
    const h = harness(); h.seed(); h.api.getChatMemory(); h.settings.useEmbeddingApi = true;
    const gate = deferred();
    h.scope.embedLongTermFactVectors = async (_settings, draft, options) => {
        h.embeddings.push({ draft, options }); await gate.promise;
        if (!options.canCommit()) return 0;
        throw Error('late commit should not happen');
    };
    const work = h.api.runFactVectorSync(h.current(), h.current().chatMetadata.tiandao_memory);
    await tick(); assert.equal(h.embeddings.length, 1);
    const memory = h.current().chatMetadata.tiandao_memory;
    facts.editFact(memory, facts.getActiveFacts(memory)[0].id, { text: '未保存改动' });
    gate.resolve(); await work;
    assert.equal(h.saves(), 0); assert.equal(memory.factVectors.length, 0);
    h.api.scheduleFactVectorSync(h.current(), memory); await tick();
    assert.equal(h.embeddings.length, 1);
});

test('a delayed background save readback cannot restore a fact after a queued private edit is confirmed', { timeout: 3000 }, async t => {
    const h = harness(), fact = h.seed('铜钥匙私密来历'), memory = h.api.getChatMemory(), ctx = h.current();
    h.settings.useEmbeddingApi = true;
    let persisted, reads = 0, saveCalls = 0;
    const started = deferred(), release = deferred(), editStarted = deferred();
    t.after(() => release.resolve());
    ctx.getRequestHeaders = () => ({ 'X-CSRF-Token': 'fixture' });
    ctx.saveMetadata = async () => {
        persisted = copy(ctx.chatMetadata);
        if (++saveCalls === 2) editStarted.resolve();
    };
    h.scope.saveAndVerifyChatMetadata = persistence.saveAndVerifyChatMetadata;
    h.scope.fetch = async url => {
        assert.equal(url, '/api/chats/get');
        const snapshot = copy(persisted), first = ++reads === 1;
        return { ok: true, json: async () => {
            if (first) { started.resolve(); await release.promise; }
            return [{ chat_metadata: snapshot }];
        } };
    };
    const external = t.mock.method(globalThis, 'fetch', async () => assert.fail('a private fact edit must not call a model'));
    h.scope.embedLongTermFactVectors = async (_settings, draft) => {
        const active = facts.getActiveFacts(draft).filter(item => item.visibility === 'public');
        if (!active.length || draft.factVectors.length) return 0;
        draft.factVectors = [{ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature,
            model: 'mock', dim: 1, embedding: [1] }];
        return 1;
    };
    const background = h.api.runFactVectorSync(ctx, memory);
    await started.promise;
    const edit = h.api.changeLongTermFact(fact.id, fact.revisionId, { visibility: 'private' });
    await tick();
    assert.equal(saveCalls, 1, 'the private edit must wait for the older vector save readback');
    assert.equal(reads, 1);
    assert.equal(facts.getActiveFacts(memory)[0].visibility, 'public', 'a queued edit must not apply before acquiring the save queue');
    assert.equal(facts.getActiveFacts(persisted.tiandao_memory)[0].visibility, 'public');
    assert.equal(persisted.tiandao_memory.factVectors.length, 1);
    release.resolve();
    await editStarted.promise;
    await background;
    assert.equal(await edit, true);
    assert.equal(saveCalls, 2);
    assert.equal(reads, 2);
    assert.equal(facts.getActiveFacts(persisted.tiandao_memory)[0].visibility, 'private');
    assert.equal(persisted.tiandao_memory.factVectors.length, 0);
    assert.equal(ctx.chatMetadata.tiandao_memory, memory);
    assert.equal(facts.getActiveFacts(memory)[0].visibility, 'private');
    assert.equal(memory.factVectors.length, 0);
    assert.equal(facts.getActiveFacts(h.api.getPlanningMemory(ctx, memory))[0].visibility, 'private');
    assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /铜钥匙私密来历/);
    assert.equal(external.mock.callCount(), 0);
});

for (const event of ['MESSAGE_EDITED', 'MESSAGE_SWIPED']) {
    test(event + ' revokes independently extracted history even when summary and state cursors are unset', async () => {
        const h = harness(1), memory = h.api.getChatMemory(), ctx = h.current();
        h.settings.autoSummarizePerTurn = false;
        const handlers = new Map();
        ctx.eventTypes = { [event]: event };
        ctx.eventSource = { on: (type, handler) => handlers.set(type, handler) };
        h.api.registerMemoryEvents(ctx);
        await h.api.extractHistoryFacts();
        assert.equal(memory.lastProcessedMessageId, -1);
        assert.equal(engine.getStateLedgerCursor(memory).endMessageId, -1);
        assert.match((await h.api.refreshPromptInjection()).text, /铜钥匙事实/);
        ctx.chat[1].mes = '守卫说明铜钥匙已损毁。';
        await handlers.get(event)(1);
        assert.equal(facts.getActiveFacts(memory).length, 0);
        assert.equal(memory.longTermFacts.scannedSources.length, 0);
        assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /铜钥匙事实/);
    });
}

for (const operation of ['fact edit', 'fact delete', 'history extraction']) {
    for (const event of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED']) {
        test(`${operation} keeps ${event} rollback after an older fact save failure`, { timeout: 3000 }, async t => {
            const h = harness(1), fact = h.seed('应随原文撤销的已保存事实'), ctx = h.current(), memory = h.api.getChatMemory();
            h.settings.autoSummarizePerTurn = false;
            memory.stateLedger.time = '原文改写前的状态';
            const ledger = copy(memory.stateLedger);
            const entry = { id: 'saved-l0', level: 0, roundRange: '1', startMessageId: 0,
                endMessageId: 1, text: '应随原文撤销的已保存剧情', postStateSnapshot: ledger };
            memory.archivePool = [entry]; memory.levels[0] = [entry];
            memory.lastProcessedMessageId = 1; memory.lastProcessedRound = 1;
            memory.stateSync = { version: 1,
                base: { endMessageId: -1, round: 0, ledger: engine.createEmptyMemoryData().stateLedger },
                entries: [{ endMessageId: 1, round: 1, postStateSnapshot: ledger }], lastError: null };
            engine.normalizeMemoryData(memory); h.api.confirm();
            const handlers = new Map();
            ctx.eventTypes = { [event]: event, USER_MESSAGE_RENDERED: 'USER_MESSAGE_RENDERED' };
            ctx.eventSource = { on: (type, handler) => handlers.set(type, handler) };
            h.api.registerMemoryEvents(ctx);
            await handlers.get('USER_MESSAGE_RENDERED')();
            ctx.getRequestHeaders = () => ({ 'X-CSRF-Token': 'fixture' });
            let persisted = copy(ctx.chatMetadata), saveCalls = 0, olderFailed = false;
            const started = deferred(), release = deferred(), rollbackStarted = deferred(), releaseRollback = deferred();
            t.after(() => { release.resolve(); releaseRollback.resolve(); });
            ctx.saveMetadata = async () => {
                const snapshot = copy(ctx.chatMetadata);
                if (++saveCalls === 1) {
                    started.resolve(); await release.promise;
                    olderFailed = true;
                    throw Error('older fact save failed');
                }
                assert.equal(olderFailed, true, 'the native rollback save must start after the older failure');
                rollbackStarted.resolve();
                await releaseRollback.promise;
                persisted = snapshot;
            };
            h.scope.saveAndVerifyChatMetadata = persistence.saveAndVerifyChatMetadata;
            h.scope.fetch = async url => {
                assert.equal(url, '/api/chats/get');
                return { ok: true, json: async () => [{ chat_metadata: copy(persisted) }] };
            };
            const external = t.mock.method(globalThis, 'fetch', async () => assert.fail('native rollback must not call a model'));
            const work = operation === 'history extraction' ? h.api.extractHistoryFacts()
                : h.api.changeLongTermFact(fact.id, fact.revisionId, operation === 'fact edit' ? { text: '尚未保存的事实改写' } : null);
            await started.promise;
            assert.equal(h.api.memoryOperationBusy(), true);
            if (event === 'MESSAGE_DELETED') ctx.chat.splice(1, 1);
            else ctx.chat[1].mes = '源回复已改写，旧剧情和事实均已失效';
            const rollback = handlers.get(event)(1);
            await tick();
            assert.equal(saveCalls, 1, 'the native rollback save must wait for the older queued save');
            assert.equal(olderFailed, false);
            assert.equal(memory.archivePool.length, 0);
            assert.equal(facts.getActiveFacts(memory).length, 0);
            assert.equal(memory.longTermFacts.scannedSources.length, 0);
            assert.equal(memory.lastProcessedMessageId, -1);
            assert.equal(engine.getStateLedgerCursor(memory).endMessageId, -1);
            const afterEvent = JSON.stringify(memory);
            release.resolve();
            await Promise.all([work, rollbackStarted.promise]);
            assert.equal(ctx.chatMetadata.tiandao_memory, memory);
            assert.equal(JSON.stringify(memory), afterEvent, 'a failed earlier save must preserve the newer rollback');
            assert.equal(h.api.pendingSaveCount(), 0, 'stale fact extraction must not retain a retry draft');
            assert.equal(h.api.getPendingSummarySave(), null);
            assert.equal(h.api.memoryOperationBusy(), false);
            releaseRollback.resolve();
            await rollback;
            assert.equal(saveCalls, 2, 'the queued native rollback must persist after the older failure');
            assert.equal(JSON.stringify(memory), afterEvent, 'confirming the queued rollback must not restore invalidated data');
            assert.equal(persisted.tiandao_memory.archivePool.length, 0);
            assert.equal(facts.getActiveFacts(persisted.tiandao_memory).length, 0);
            assert.equal(persisted.tiandao_memory.longTermFacts.scannedSources.length, 0);
            assert.equal(persisted.tiandao_memory.lastProcessedMessageId, -1);
            assert.equal(engine.getStateLedgerCursor(persisted.tiandao_memory).endMessageId, -1);
            assert.equal(facts.getActiveFacts(h.api.getPlanningMemory(ctx, memory)).length, 0);
            assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /应随原文撤销|尚未保存的事实改写|第1轮铜钥匙事实/);
            assert.equal(await h.api.retryPendingSummarySave(), true);
            assert.equal(saveCalls, 2);
            assert.equal(h.extractions.length, operation === 'history extraction' ? 1 : 0);
            assert.equal(external.mock.callCount(), 0);
        });
    }
}

for (const operation of ['fact edit', 'fact delete']) {
    for (const event of ['MESSAGE_EDITED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED']) {
        test(`${operation} queued behind a readback cannot restore a newer ${event} rollback`, { timeout: 3000 }, async t => {
            const h = harness(1), fact = h.seed('应随原文撤销的已保存事实'), ctx = h.current(), memory = h.api.getChatMemory();
            h.settings.autoSummarizePerTurn = false;
            const entry = { id: 'saved-l0', level: 0, roundRange: '1', startMessageId: 0,
                endMessageId: 1, text: '应随原文撤销的已保存剧情' };
            memory.archivePool = [entry]; memory.levels[0] = [entry];
            memory.lastProcessedMessageId = 1; memory.lastProcessedRound = 1;
            engine.normalizeMemoryData(memory); h.api.confirm();
            const recoveryKey = 'suwei_memory_recovery_v1';
            const originalPoints = [1, 2, 3].map(index => recovery.createRecoveryPoint(memory, ctx.chat, 'existing-' + index, index));
            ctx.chatMetadata[recoveryKey] = originalPoints;
            const handlers = new Map();
            ctx.eventTypes = { [event]: event, USER_MESSAGE_RENDERED: 'USER_MESSAGE_RENDERED' };
            ctx.eventSource = { on: (type, handler) => handlers.set(type, handler) };
            h.api.registerMemoryEvents(ctx);
            await handlers.get('USER_MESSAGE_RENDERED')();
            ctx.getRequestHeaders = () => ({ 'X-CSRF-Token': 'fixture' });
            const started = deferred(), release = deferred();
            t.after(() => release.resolve());
            let persisted, reads = 0, saveCalls = 0;
            ctx.saveMetadata = async () => { saveCalls++; persisted = copy(ctx.chatMetadata); };
            h.scope.saveAndVerifyChatMetadata = persistence.saveAndVerifyChatMetadata;
            h.scope.fetch = async url => {
                assert.equal(url, '/api/chats/get');
                const snapshot = copy(persisted), first = ++reads === 1;
                return { ok: true, json: async () => {
                    if (first) { started.resolve(); await release.promise; }
                    return [{ chat_metadata: snapshot }];
                } };
            };
            const blocker = h.api.saveChatMemory({ syncFactVectors: false });
            await started.promise;
            const edit = h.api.changeLongTermFact(fact.id, fact.revisionId,
                operation === 'fact edit' ? { text: '排队中已失效的事实改写' } : null);
            assert.equal(h.api.memoryOperationBusy(), true);
            if (event === 'MESSAGE_DELETED') ctx.chat.splice(1, 1);
            else ctx.chat[1].mes = '源回复已改写，旧剧情和事实均已失效';
            const rollback = handlers.get(event)(1);
            await tick();
            assert.equal(saveCalls, 1);
            assert.equal(memory.archivePool.length, 0);
            assert.equal(facts.getActiveFacts(memory).length, 0);
            const afterEvent = JSON.stringify(memory);
            release.resolve();
            await Promise.all([blocker, rollback]);
            assert.equal(await edit, false, 'an edit based on revoked source text must be cancelled');
            assert.equal(saveCalls, 2, 'only the earlier save and the native rollback may write');
            assert.equal(JSON.stringify(memory), afterEvent, 'rejecting a stale edit must not roll back the newer memory');
            assert.equal(persisted.tiandao_memory.archivePool.length, 0);
            assert.equal(facts.getActiveFacts(persisted.tiandao_memory).length, 0);
            assert.equal(persisted.tiandao_memory.lastProcessedMessageId, -1);
            assert.deepEqual(copy(ctx.chatMetadata[recoveryKey]), copy(originalPoints));
            assert.deepEqual(persisted[recoveryKey], copy(originalPoints));
            assert.equal(facts.getActiveFacts(h.api.getPlanningMemory(ctx, memory)).length, 0);
            assert.doesNotMatch((await h.api.refreshPromptInjection()).text, /应随原文撤销|排队中已失效/);
            assert.match(h.status.join('\n'), /聊天内容或记忆已变化/);
        });
    }
}

for (const change of ['source text', 'memory baseline']) {
    test(`a queued fact edit checks an independently changed ${change} before applying`, { timeout: 3000 }, async t => {
        const h = harness(1), fact = h.seed(), ctx = h.current(), memory = h.api.getChatMemory();
        const started = deferred(), release = deferred();
        t.after(() => release.resolve());
        let saveCalls = 0;
        h.scope.saveAndVerifyChatMetadata = async () => {
            saveCalls++; started.resolve(); await release.promise;
            return { status: 'confirmed' };
        };
        const blocker = h.api.saveChatMemory({ syncFactVectors: false });
        await started.promise;
        const edit = h.api.changeLongTermFact(fact.id, fact.revisionId, { text: '过期基线上的事实改写' });
        if (change === 'source text') ctx.chat[1].mes = '原文已变化，原生事件尚未处理';
        else memory.stateLedger.time = '新的记忆基线';
        const afterChange = JSON.stringify(memory);
        release.resolve();
        await blocker;
        assert.equal(await edit, false);
        assert.equal(saveCalls, 1);
        assert.equal(JSON.stringify(memory), afterChange);
        assert.equal(ctx.chatMetadata.suwei_memory_recovery_v1, undefined);
        assert.match(h.status.join('\n'), /聊天内容或记忆已变化/);
    });
}

test('background sync fills more than 24 facts after confirmed saves without raw vector mode', async () => {
    const h = harness(); for (let i = 0; i < 29; i++) h.seed('铜钥匙事实' + i);
    h.api.getChatMemory(); h.settings.useEmbeddingApi = true;
    h.scope.embedLongTermFactVectors = async (_settings, draft, options) => {
        h.embeddings.push(options.maxFacts);
        const indexed = new Set(draft.factVectors.map(item => item.factId));
        const batch = facts.getActiveFacts(draft).filter(fact => !indexed.has(fact.id)).slice(0, options.maxFacts);
        if (!options.canCommit()) return 0;
        draft.factVectors.push(...batch.map(fact => ({ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature, model: 'mock', dim: 1, embedding: [1] })));
        return batch.length;
    };
    await h.api.saveChatMemory();
    for (let i = 0; i < 12 && h.current().chatMetadata.tiandao_memory.factVectors.length < 29; i++) await tick();
    assert.equal(h.current().chatMetadata.tiandao_memory.factVectors.length, 29);
    assert.ok(h.embeddings.every(limit => limit === 24));
    assert.equal(h.settings.vectorRawMemory, false);
});

test('history extraction discloses batch cost, preserves stop progress and skips saved source batches', async () => {
    const h = harness(3); h.api.getChatMemory();
    h.scope.extractLongTermFacts = async (settings, memory, turn, options) => {
        h.extractions.push(turn);
        const result = facts.applyFactChanges(memory, [{ op: 'add', text: '铜钥匙批次' + turn.roundNumber }], facts.buildFactSource(turn, 'history'));
        return result;
    };
    let stop = true;
    h.scope.saveAndVerifyChatMetadata = async () => { if (stop) { stop = false; h.api.requestSummaryTaskStop(); } return { status: 'confirmed' }; };
    await h.api.extractHistoryFacts();
    assert.match(h.confirmations[0], /3 批.*一次总结 API.*已保存批次（含空结果）会跳过/);
    assert.equal(h.extractions.length, 1);
    assert.equal(facts.getActiveFacts(h.current().chatMetadata.tiandao_memory).length, 1);
    await h.api.extractHistoryFacts();
    assert.match(h.confirmations[1], /2 批/);
    assert.equal(h.extractions.length, 3);
    assert.equal(facts.getActiveFacts(h.current().chatMetadata.tiandao_memory).length, 3);
});

for (const change of ['stop', 'owner switch']) {
    test(`fact retrieval discards late results after ${change} alone`, async () => {
        const h = harness(); h.seed(); h.api.getChatMemory();
        const started = deferred(), release = deferred(); let signal;
        h.scope.retrieveLongTermFacts = async (_config, memory, _query, options) => {
            signal = options.signal; started.resolve(); await release.promise;
            return facts.getActiveFacts(memory);
        };
        const query = h.api.refreshPromptInjection();
        await started.promise;
        if (change === 'stop') { h.api.requestSummaryTaskStop(); assert.equal(signal.aborted, true); }
        else { const next = fixture(); next.characters[0].avatar = 'two.png'; h.switchTo(next); }
        release.resolve();
        assert.equal(await query, null);
        assert.equal(h.saves(), 0);
    });

    test(`background embedding discards populated late cache after ${change} alone`, async () => {
        const h = harness(); h.seed(); const memory = h.api.getChatMemory(); h.settings.useEmbeddingApi = true;
        const started = deferred(), release = deferred(); let options;
        h.scope.embedLongTermFactVectors = async (_settings, draft, value) => {
            options = value; started.resolve(); await release.promise;
            const fact = facts.getActiveFacts(draft)[0];
            // Model an API response that arrives despite cancellation; the UI must guard its own commit.
            draft.factVectors = [{ factId: fact.id, revisionId: fact.revisionId, sig: fact.signature, model: 'mock', dim: 1, embedding: [1] }];
            return 1;
        };
        const work = h.api.runFactVectorSync(h.current(), memory);
        await started.promise;
        if (change === 'stop') { h.api.requestSummaryTaskStop(); assert.equal(options.signal.aborted, true); }
        else { const next = fixture(); next.characters[0].avatar = 'two.png'; h.switchTo(next); }
        assert.equal(options.canCommit(), false);
        release.resolve(); await work;
        assert.equal(memory.factVectors.length, 0);
        assert.equal(h.current().chatMetadata.tiandao_memory.factVectors.length, 0);
        assert.equal(h.saves(), 0);
    });

    test(`history extraction drops generated facts after ${change} during the request`, async () => {
        const h = harness(1), memory = h.api.getChatMemory();
        const started = deferred(), release = deferred(); let options;
        h.scope.extractLongTermFacts = async (_config, draft, turn, value) => {
            options = value; started.resolve(); await release.promise;
            return facts.applyFactChanges(draft, [{ op: 'add', text: '晚到铜钥匙事实' }], facts.buildFactSource(turn, 'history'));
        };
        const work = h.api.extractHistoryFacts();
        await started.promise;
        if (change === 'stop') { h.api.requestSummaryTaskStop(); assert.equal(options.signal.aborted, true); }
        else { const next = fixture(); next.characters[0].avatar = 'two.png'; h.switchTo(next); }
        release.resolve(); await work;
        assert.equal(facts.getActiveFacts(memory).length, 0);
        assert.equal(h.saves(), 0);
        assert.equal(h.api.getPendingSummarySave(), null);
    });
}

test('pending fact additions never reach generation or embedding before save confirmation', async () => {
    const h = harness(); h.seed(); const memory = h.api.getChatMemory(), draft = copy(memory);
    facts.applyFactChanges(draft, [{ op: 'add', text: '未确认铜钥匙事实' }]);
    h.api.pendingFacts(draft); h.settings.useEmbeddingApi = true;
    const plan = await h.api.refreshPromptInjection('', { coreChat: h.current().chat.map((message, index) => ({ ...message, index })) });
    assert.doesNotMatch(plan.text, /未确认铜钥匙事实/);
    assert.equal(facts.getActiveFacts(h.retrievals[0].memory).length, 1);
    await h.api.runFactVectorSync(h.current(), memory);
    assert.equal(h.embeddings.length, 0);
    assert.equal(h.saves(), 0);
});

test('history extraction resumes after empty results without repeating paid requests', async () => {
    const h = harness(2), memory = h.api.getChatMemory();
    h.scope.extractLongTermFacts = async (_config, draft, turn) => {
        h.extractions.push(turn);
        return facts.applyFactChanges(draft, [], facts.buildFactSource(turn, 'history'));
    };
    let stop = true;
    h.scope.saveAndVerifyChatMetadata = async () => {
        if (stop) { stop = false; h.api.requestSummaryTaskStop(); }
        return { status: 'confirmed' };
    };
    await h.api.extractHistoryFacts();
    assert.equal(h.extractions.length, 1);
    assert.equal(memory.longTermFacts.revisions.length, 0);
    assert.equal(memory.longTermFacts.scannedSources.length, 1);
    await h.api.extractHistoryFacts();
    assert.equal(h.extractions.length, 2);
    assert.match(h.confirmations[1], /共 1 批/);
    assert.equal(memory.longTermFacts.scannedSources.length, 2);
    await h.api.extractHistoryFacts();
    assert.equal(h.extractions.length, 2);
    assert.equal(h.confirmations.length, 2);
    assert.equal(h.status.at(-1), '暂无需要提取的旧历史');
});

test('history extraction still skips revision sources from stores without scannedSources', async () => {
    const h = harness(1), memory = h.api.getChatMemory();
    const turn = { roundNumber: 1, startMessageId: 0, endMessageId: 1,
        sourceFingerprint: recovery.recoveryChatSignature(h.current().chat) };
    facts.applyFactChanges(memory, [{ op: 'add', text: '旧来源铜钥匙事实' }], facts.buildFactSource(turn, 'history'));
    delete memory.longTermFacts.scannedSources;
    h.api.confirm();
    await h.api.extractHistoryFacts();
    assert.equal(h.extractions.length, 0);
    assert.equal(h.confirmations.length, 0);
});

test('history extraction save failure retains fact draft and recovery for API-free retry', async () => {
    const h = harness(1); const memory = h.api.getChatMemory(); h.fail(true);
    await h.api.extractHistoryFacts();
    assert.equal(facts.getActiveFacts(memory).length, 0);
    assert.equal(h.extractions.length, 1);
    assert.equal(h.api.getPendingSummarySave().kind, 'facts');
    assert.equal(memory.longTermFacts.scannedSources.length, 0);
    assert.equal(await h.api.retryPendingSummarySave(), false);
    assert.equal(h.extractions.length, 1);
    assert.equal(facts.getActiveFacts(memory).length, 0);
    h.fail(false); assert.equal(await h.api.retryPendingSummarySave(), true);
    assert.equal(facts.getActiveFacts(memory).length, 1);
    assert.equal(memory.longTermFacts.scannedSources.length, 1);
    assert.equal(h.extractions.length, 1);
    assert.ok(h.current().chatMetadata.suwei_memory_recovery_v1.length);
    const saved = h.saves();
    assert.equal(await h.api.retryPendingSummarySave(), true);
    await h.api.extractHistoryFacts();
    assert.equal(h.extractions.length, 1);
    assert.equal(h.saves(), saved);
});

test('脉络面板的行为后果可切换、搜索历史和查看当前结算状态，停用仍可查看', async t => {
    const h = harness(3), listeners = new Map();
    const network = t.mock.method(globalThis, 'fetch', () => assert.fail('local only'));
    h.scope.saveSettings = () => {};
    h.settings.narrativeMemory = false;
    const node = id => h.nodes.get('tiandao_' + id);
    for (const id of ['narrative_panel', 'narrative_search', 'narrative_list']) {
        h.nodes.set('tiandao_' + id, { hidden: false, value: '', innerHTML: '',
            addEventListener(type, listener) { listeners.set(id + ':' + type, listener); } });
    }
    h.api.bindSettingsUI();
    const memory = h.current().chatMetadata.tiandao_memory;
    const store = (n, state, status) => engine.recordStateLedger(memory, { endMessageId: 2*n-1, roundNumber: n,
        archiveSource: { version: 1, startMessageId: 2*n-2, endMessageId: 2*n-1, roundRange: String(n),
            signature: 'consequence-' + n, processed: ['narrativeNotes'],
            narrativeNotes: [{ kind: 'consequence', effect: 'debt', name: '阿绫', people: ['许舟'], topic: '船款',
                state, status, places: [], tags: [], evidence: state + '。', visibility: 'public' }] } }, memory.stateLedger);
    store(1, '阿绫欠许舟船款三十两', 'active');
    store(2, '阿绫已向许舟还清船款', 'resolved');
    h.api.getChatMemory();
    h.api.renderNarrativeArchive();
    assert.match(node('narrative_list').innerHTML, /value="consequence"/);
    const category = { id: 'td-narrative-category', value: 'consequence', focus() {} };
    h.nodes.set(category.id, category);
    listeners.get('narrative_list:change')({ target: category });
    assert.match(node('narrative_list').innerHTML, /已结清/);
    assert.match(node('narrative_list').innerHTML, /data-archive-field="narrativeNotes"/);
    node('narrative_search').value = '三十两';
    listeners.get('narrative_search:input')();
    await new Promise(resolve => setTimeout(resolve, 130));
    assert.match(node('narrative_list').innerHTML, /details open/);
    assert.match(node('narrative_list').innerHTML, /还清船款/);
    assert.equal(network.mock.callCount(), 0);
});

test('人物编辑确认合并前不写档，保存失败保留两条，重试只合并本人选中的两条', async () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    const first = { id: 'first', body: '受托审账', sourceRound: 1 };
    const second = { id: 'second', body: '接管船厂。', sourceRound: 2 };
    const actor = { importance: 'core', knowledge: [first, second] };
    for (const roundNumber of [1, 2]) engine.recordStateLedger(memory, { roundNumber, endMessageId: 2 * roundNumber - 1 },
        { characters: { 小满: actor, 阿宁: actor }, todosAndPromises: [] });
    const markup = h.api.buildLedgerHtml(h.api.getChatMemory(), undefined, { view: 'characters' });
    const card = markup.split('data-ledger-card="小满"')[1].split('data-ledger-card=')[0];
    const keys = [...card.matchAll(/data-archive-field="knowledge" data-archive-key="([^"]+)"/g)].map(match => match[1]);
    const save = () => h.api.saveArchiveRecord('knowledge', keys[1], { body: '接管船厂。原文：不能进弹窗' });
    const people = () => h.api.getChatMemory().stateLedger.characters;
    h.scope.confirm = text => {
        assert.match(text, /确定合并/);
        assert.doesNotMatch(text, /不能进弹窗/);
        return false;
    };
    await save();
    assert.equal(h.saves(), 0);
    assert.deepEqual(people().小满.knowledge, [first, second]);
    h.scope.confirm = () => true;
    h.fail(true);
    await assert.rejects(save());
    assert.deepEqual(people().小满.knowledge, [first, second]);
    h.fail(false);
    const result = await save();
    assert.equal(result.updatedKey, keys[0]);
    assert.deepEqual(people().小满.knowledge, [second]);
    assert.deepEqual(people().阿宁.knowledge, [first, second]);
    assert.deepEqual(engine.getStateLedgerAtMessage(memory, 1).ledger.characters.小满.knowledge, [first, second]);
});

test('近况逐条编辑经历与知情，编辑和删除隐藏来源，保存失败恢复原档，旧快照保持原貌', async () => {
    const h = harness(2), memory = h.current().chatMetadata.tiandao_memory;
    const event = { id: '船厂', body: '接管船厂', time: '三月初一', place: '南港', sourceRound: 1 };
    const belief = { id: '传闻', body: '听说船队已出港【来源第1轮】 原文：秘密引文', time: '三月初二', sourceRound: 1 };
    const ledger = { characters: { 小满: { importance: 'core', experiences: [event], knowledge: [belief] } }, todosAndPromises: [] };
    for (const roundNumber of [1, 2]) engine.recordStateLedger(memory, { roundNumber, endMessageId: 2 * roundNumber - 1 }, ledger);
    const render = () => h.api.buildLedgerHtml(h.api.getChatMemory(), undefined, { view: 'characters' });
    const key = field => render().match(new RegExp('data-archive-field="' + field + '" data-archive-key="([^"]+)"'))?.[1];
    const original = key('experiences');
    assert.ok(original && key('knowledge'));
    assert.doesNotMatch(render(), /秘密引文|来源第1轮/);
    h.fail(true);
    await assert.rejects(h.api.saveArchiveRecord('experiences', original, { body: '错误保存' }));
    assert.equal(key('experiences'), original);
    h.fail(false);
    await h.api.saveArchiveRecord('experiences', original, { body: '受托管理船厂' });
    assert.doesNotMatch(render(), /接管船厂/);
    assert.match(render(), /受托管理船厂/);
    const events = {}, alert = {}, input = { dataset: { archiveInput: 'body' }, value: '收到船队已出港的消息', focus() {} };
    const form = { querySelectorAll: () => [input], querySelector: () => alert };
    const row = { dataset: { archiveField: 'knowledge', archiveKey: key('knowledge') }, children: [],
        insertAdjacentHTML(_pos, content) { this.content = content; },
        querySelector(selector) { return selector === '.sw-record-fields' ? this.content && form : input; } };
    h.nodes.set('tiandao_tab_archive_content', { addEventListener(type, listener) { events[type] = listener; } });
    h.api.bindArchiveRecordUI();
    const click = (action, owner = '小满') => events.click({ target: { closest: () => ({ dataset: { archiveAction: action },
        closest: selector => selector === '[data-archive-key]' ? row : { dataset: { ledgerCard: owner } } }) } });
    await click('edit', '阿宁');
    assert.equal(row.content, undefined);
    await click('edit');
    assert.match(row.content, /获知时间.*获知地点.*<textarea data-archive-input="body"[^>]*>听说船队已出港<\/textarea>/s);
    assert.doesNotMatch(row.content, /秘密引文|来源第1轮|sourceRound|data-archive-input="id"/);
    await click('save');
    assert.match(render(), /收到船队已出港的消息/);
    assert.deepEqual(engine.getStateLedgerAtMessage(memory, 1).ledger.characters.小满.knowledge, [belief]);
    assert.equal(memory.stateSync.entries.at(-1).postStateSnapshot.characters.小满.knowledge[0].time, belief.time);
    row.dataset.archiveKey = key('knowledge');
    await click('delete');
    assert.match(h.confirmations.at(-1), /确定删除这条知情范围记录？.*收到船队已出港的消息/s);
    assert.doesNotMatch(render(), /知情范围|收到船队已出港的消息/);
    const loaded = engine.normalizeMemoryData(copy(memory));
    assert.equal(loaded.stateLedger.characters.小满.knowledge, undefined);
    assert.deepEqual(loaded.stateLedger.characters.小满.experiences, [{ ...event, body: '受托管理船厂' }]);
});

test('诊断页只补快照对应回复中的角色分数，写回快照并保留新楼层，重复操作不再保存', async t => {
    const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('不得请求模型'); });
    for (const live of [true, false]) {
        const h = harness(2), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
        ctx.chat[0].name = '旅人';
        ctx.chat[1].mes = '===SCENE_START===\n时间：9月5日 星期六 12:20\n地点：西区\n天气：晴\n人物：旅人、沈舟\n===SCENE_END===\n'
            + '<chapter>第八节</chapter>\n『2026年9月5日｜12:20｜西区｜晴』\n『沈舟：❤️好感度 65｜💓心动值 0』\n正文。';
        ctx.chat[3].mes = '沈舟：好感度 89';
        const old = { time: '未知时间', characters: { 旅人: {}, 沈舟: {} }, todosAndPromises: [] };
        if (live) engine.recordStateLedger(memory, { endMessageId: 1, roundNumber: 1 }, old);
        else {
            memory.archivePool = [{ id: 'one', level: 0, startMessageId: 0, endMessageId: 1,
                roundRange: '1', text: '照旧。', postStateSnapshot: structuredClone(old) }];
            memory.levels[0] = memory.archivePool.slice();
            Object.assign(memory, { lastProcessedMessageId: 1, lastProcessedRound: 1, stateLedger: structuredClone(old) });
        }
        h.api.getChatMemory();
        const html = h.api.buildLedgerFreshnessHtml(h.api.getLedgerFreshness(memory));
        assert.match(html, /data-restore-player-scores[^>]*>补录第 1 轮/);
        const savedChat = copy(ctx.chat);
        await h.api.restorePlayerScores();
        assert.match(h.status.at(-1), /已从第 1 轮补录/);
        assert.deepEqual(ctx.chat, savedChat);
        assert.equal(h.saves(), 1);
        const restored = engine.normalizeMemoryData(copy(memory));
        const ledger = engine.getStateLedgerAtMessage(restored, 1).ledger;
        assert.deepEqual(ledger.characters.沈舟.variables.relationships.旅人, { 好感度: 65, 心动值: 0 });
        assert.equal(ledger.characters.旅人.variables, undefined);
        assert.equal(ledger.time, '未知时间');
        assert.equal(engine.getStateLedgerCursor(restored).round, 1);
        const page = h.api.buildLedgerHtml(memory, undefined, { view: 'characters' });
        assert.match(page, /沈舟<\/span> → <strong>旅人<\/strong>/);
        assert.match(page, /心动值<\/span><code>0<\/code>/);
        await h.api.restorePlayerScores();
        assert.match(h.status.at(-1), /没有可补录/);
        assert.equal(h.saves(), 1);
    }
    assert.equal(network.mock.callCount(), 0);
});

test('补录无法确认保存时撤销操作，旁观、隐藏回复及快照错位不写入', async () => {
    for (const reason of ['failed', 'observer', 'hidden', 'mismatch']) {
        const h = harness(1), ctx = h.current(), memory = ctx.chatMetadata.tiandao_memory;
        ctx.chat[1].mes = '『沈舟：好感 32』';
        if (reason === 'hidden') ctx.chat[1].visibility = 'private';
        if (reason === 'observer') memory.playerMode = 'observer';
        if (reason === 'failed') h.fail(true);
        engine.recordStateLedger(memory, { endMessageId: reason === 'mismatch' ? 2 : 1, roundNumber: 1 },
            { characters: { 旅人: {}, 沈舟: {} } });
        h.api.getChatMemory();
        const before = copy(memory);
        await h.api.restorePlayerScores();
        assert.equal(h.saves(), reason === 'failed' ? 1 : 0, reason + ' ' + h.status.at(-1));
        assert.deepEqual(copy(memory), before);
    }
});
