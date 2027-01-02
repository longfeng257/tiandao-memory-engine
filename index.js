import {
    DEFAULT_SETTINGS,
    numOr,
    normalizeTemperature,
    createEmptyMemoryData,
    buildMemoryUpdateBaseline,
    normalizeMemoryData,
    reconcileMergeError,
    MAX_SUMMARY_SAVE_CHARS,
    cleanMessageText,
    callIndependentLLM,
    fetchWithTimeout, apiEndpoint, apiTransport, tavernRequest,
    summarizeSingleTurn,
    resummarizePhase,
    rollbackMemoryFromMessageIndex,
    calculateRoundForMessageIndex,
    retrieveRelevantArchivedMemories,
    buildInjectedMemoryPrompt,
    characterActionLabel,
    journeyLabel,
    estimatePromptTokens,
    mergeEditedMemoryWithEmbeddings,
    backfillExistingChatHistory,
    shouldSettleBeforeGeneration,
    computeHiddenMessageCutoff,
    rebuildMemoryHierarchy,
    checkAndCascadeMerge,
    getHierarchyMergeStatus,
    collectPendingAiTurns,
    collectMissingAiTurns,
    cleanupPlaceholderCharacters,
    resolvePlayerMode, isObserver, playerContext, readerFilter, castPatch, fillMissingPlayerScores,
    parseRoundRange,
    isAiReplyMessage,
    isActiveChatContext,
    getRoundMessageWindow,
    resolveStateLedgerAfterEntry,
    buildRoundMessageIndex,
    invalidateDerivedSummariesInRange,
    readResponseText,
    captureLatestL0StateStorage,
    stampLatestL0StateSnapshot,
    restoreLatestL0StateStorage,
    buildChatMessageFingerprint,
    reconcileMemoryAfterMessageDeletion,
    isMemoryEntryCoveredByHigherLevels,
    resolveL0RoundsPerSummary,
    groupAiTurnsForL0,
    expandResummarizeRanges,
    replaceL0EntryInMemory,
    setMemoryEntryPinned,
    getRuntimeDiagnostics,
    sanitizeSummaryFlourish,
    DEFAULT_SUMMARY_INSTRUCTION,
    resolveStateUpdateMode, getStateLedgerCursor, getStateLedgerAtMessage, ensureLiveStateStorage,
    recordStateLedger, applyStateChanges, extractStateChanges, normalizeCharacterAppearance, formatWearItems, formatWearText, formatRemovedItem, formatGrowthTimeline, characterDisplayName, todoViewerId, normalizeTodoList, isTodoActive, stateVariableRows,
    collectHostBackgroundContext, recordActivatedWorldInfo,
    embedArchivedRawVectors, rawVectorMemoryActive, getRawVectorStats, getEmbeddingVectors, extractLongTermFacts,
} from "./memory-engine.js";
import { getActiveFacts, editFact, deleteFact, buildFactSource, acceptFactCandidate, removeFactCandidate } from "./long-term-memory.js";
import { normalizePlaceNotes } from './place-memory.js';
import { createPlaceArchiveView } from './place-archive-view.js';
import { projectRelationships, normalizeRelationNotes, relationshipCardText } from './relationship-memory.js';
import { WORLD_MODES, resolveWorldMode, normalizeWorldNotes, currentWorldThreads, worldEvolutionDetails, worldDeliveryOverview, checkDelivery, playerNamesThrough } from './world-story.js';
import { cachedBuildPlaceAtlas, cachedBuildRelationshipIndex, cachedWorldStoryRecords } from './archive-index-cache.js';
import { retrieveLongTermFacts, embedLongTermFactVectors, pruneFactVectors, getFactVectorStats } from "./fact-vectors.js";
import { readMainResponseState, stripStateUpdateMessage } from "./state-protocol.js";
import { loadHostPromptProcessor, createPromptTextReader, preparePromptHistory, isSubstantiveStoryText } from "./host-prompt.js";
import { bindCoreHistory, buildChatHistoryReplacement, buildHistoryCoverage, contextualRetrievalQuery } from "./history-builder.js";
import { createSummaryTaskGate } from "./task-gate.js";
import { createDebouncedTask } from './debounced-task.js';
import { createRecoveryPoint, appendRecoveryPoint, restoreRecoveryPoint, recoveryChatSignature } from "./recovery-store.js";
import { createMemoryBackup, parseMemoryBackup, MAX_IMPORT_FILE_BYTES } from "./memory-backup.js";
import { saveAndVerifyChatMetadata, saveAndVerifyChatMessages, readPersistedFields, readPersistedMessageVisibility, CHAT_PERSISTENCE_STATUS } from "./host-persistence.js";
import { reconcileNativeVisibility, rollbackNativeVisibility, visibilitySnapshot, visibilityRanges } from "./native-visibility.js";

import { hostRoleplayNames } from './roleplay-context.js';
import { clearDryRunPrompts, publishDryRunPrompts } from "./prompt-bridge.js";
import { buildWidgetMarkup } from "./widget-template.js";
import { createWidgetLauncher } from "./widget-launcher.js";
import { bindLedgerOverview, buildLedgerOverview } from './ledger-overview.js';
import { bindCharacterArchive, bindCharacterEditors, characterCard, characterDirectory, characterIcon, characterItems, characterRelations, characterSection, characterStamp, characterSummary, renderCharacterEmpty } from './character-archive.js';
import { normalizeNarrativeNotes } from './narrative-memory.js';
import { buildLiveArchiveSource, getArchiveReadView, invalidateNarrativeArchiveRange, liveArchiveId } from './live-archive.js';
import { buildEvidenceView, publicEvidenceText } from './evidence-view.js';
import { renderNarrativeView } from './narrative-view.js';
import { renderHourglass, renderWorldEmpty } from './world-empty.js';
import { buildCharacterPlans } from './character-plans.js';
import { canCheckTodo, describeTodo, isTodoInvolved, isTodoKnown, sameTodoView, setTodoCompletion, todoForViewer, todoStatus } from './todo-memory.js';
import { updatePlanEditor } from './character-plans.js';
import { characterKnowledge } from './character-memory.js';
import { characterExperiences } from './character-events.js';
import { bindMvuReader } from './mvu-reader.js';
import { archiveRecordKey, locateArchiveRecord, changeArchiveRecord, archiveEditFields, relationHistoryKeys, growthRecord,
    playerArchiveView, roundArchiveChanges } from './archive-records.js';
import { bindArchiveHelp, paginateArchive } from "./archive-view-ui.js";
import { cleanupPages, scanMemoryCleanup, reviewMemoryCleanup, applyMemoryCleanup } from './memory-cleanup.js';

const EXTENSION_NAME = "tiandao-memory-engine";
const PROMPT_KEY = "tiandao_memory_prompt";
const LS_SETTINGS_KEY = "suwei_memory_settings_backup_v1";
const MAX_FETCHED_MODELS = 500;
const SENSITIVE_SETTING_KEYS = new Set(["apiKey", "embeddingApiKey"]);
const API_PROFILE_FIELDS = ["apiUrl", "apiKey", "apiTransport", "model", "temperature", "requestTimeoutSeconds", "streamMode", "useJsonMode"];

// 运行时状态控制
let isBackfilling = false;
let abortBackfillFlag = false;
let activeBackfillChatKey = null;
let summaryQueue = Promise.resolve();
let summaryEpoch = 0;
let chatLoadEpoch = 0;
let visibilitySaveQueue = Promise.resolve();
let metadataSaveQueue = Promise.resolve();
const pendingVisibilitySaves = new Map();
const confirmedMemories = new WeakMap();
// 宿主保存时必须先写入草稿。确认前，生成提示和档案视图仍读取该聊天修改前的待办。
const pendingTodoEdits = new WeakMap();
const metadataSaveVersions = new WeakMap();
const normalizedMemoryObjects = new WeakSet();
let hostVisibilityModule;
let swipePreviewTimer = null;
let generationSetup = null;
let activeHostGeneration = null;

function isHostGenerating(ctx = getSTContext()) {
    return Boolean(ctx.generating || (typeof ctx.isGenerating === 'function' ? ctx.isGenerating() : ctx.isGenerating)
        || (activeHostGeneration?.key === getStateSaveKey(ctx) && activeHostGeneration.loadEpoch === chatLoadEpoch));
}

function canOrganizeStoryMemory() {
    if (!isHostGenerating()) return true;
    updateStatusBar('请等待当前回复生成结束后再梳理记忆', true);
    return false;
}
// 按任务 token 记账：聊天切换 clear() 之后，旧任务 finally 的注销不会误删新任务的标记。
const activeSummaryChats = new Map();
function markSummaryChat(chatKey) {
    let tokens = activeSummaryChats.get(chatKey);
    if (!tokens) {
        tokens = new Set();
        activeSummaryChats.set(chatKey, tokens);
    }
    const token = Symbol("summary-task");
    tokens.add(token);
    return token;
}
function unmarkSummaryChat(chatKey, token) {
    if (!token) return;
    const tokens = activeSummaryChats.get(chatKey);
    if (!tokens?.delete(token)) return;
    if (!tokens.size) activeSummaryChats.delete(chatKey);
}
let chatSaveTimer = null;
let lastChatFingerprint = [];
let statusBarHideTimer = null;
let summaryTaskSequence = 0;
let activeSummaryTask = null;
const summaryTaskGate = createSummaryTaskGate(renderSummaryQueue);
let lastInjectionPreview = null;
let injectionRequestSequence = 0;
let recoveryBusy = false;
let lastMemoryPromptTokens = 0;
let fetchedModelNames = [];
let fetchedEmbeddingModelNames = [];
let swipeRepairTimer = null;
const collapsedInventoryCards = new Set();
const pendingHierarchyEdits = new Map();
const roundIndexCache = new WeakMap();
let floatingUiFrame = null;
let lastLedgerRenderKey = "";
let lastWorldRenderKey = '';
const pendingLedgerRender = { force: false };
const RECOVERY_KEY = "suwei_memory_recovery_v1";
// SillyTavern recreates metadata on reopening; both kinds of draft need stable chat identities.
const pendingSummarySaves = new Map();
const pendingStateSaves = new Map();
let stagedPendingSave = null;
let settingsSaveRetryPending = false;

function hasPendingSaveDrafts() {
    return pendingSummarySaves.size > 0 || pendingStateSaves.size > 0;
}

function updatePendingLeaveGuard() {
    if (typeof window === 'undefined') return;
    window.__suweiPendingSaveDrafts = hasPendingSaveDrafts();
}

function handlePendingSaveBeforeUnload(event) {
    if (!hasPendingSaveDrafts()) return;
    event.preventDefault();
    event.returnValue = '溯微仍有尚未写入存档的结果，请先重试保存。';
    return event.returnValue;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !window.__suweiPendingSaveGuardBound) {
    window.addEventListener('beforeunload', handlePendingSaveBeforeUnload);
    window.__suweiPendingSaveGuardBound = true;
}

function retrySettingsSave() {
    settingsSaveRetryPending = false;
    saveSettings();
}

function renderSettingsSaveFeedback() {
    const button = document.getElementById('tiandao_settings_retry_save');
    if (button) button.style.display = settingsSaveRetryPending ? 'inline-flex' : 'none';
}

function overwriteMemoryData(target, source) {
    normalizedMemoryObjects.delete(target);
    // Summary drafts must preserve independently completed raw-vector work.
    const rawVectors = target.rawVectors;
    const existingVectors = [...(source.factVectors || []), ...(target.factVectors || [])];
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, clonePlainData(source), { rawVectors });
    if (existingVectors.length) {
        target.factVectors = existingVectors;
        pruneFactVectors(target);
    }
}

function getPendingSummarySave(ctx = getSTContext()) {
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata) return null;
    const key = getStateSaveKey(ctx);
    const pending = pendingSummarySaves.get(key) || pendingStateSaves.get(key);
    if (!pending) return null;
    const memory = metadata.tiandao_memory || createEmptyMemoryData();
    const staged = stagedPendingSave?.pending === pending && stagedPendingSave.metadata === metadata
        && stagedPendingSave.target === memory;
    if (!memory || recoveryChatSignature((ctx.chat || []).slice(0, pending.endMessageId + 1)) !== pending.signature
        || (pending.recoveryBefore && !staged
            && JSON.stringify(captureRecoveryMetadata(metadata)) !== JSON.stringify(pending.recoveryBefore))
        || (!staged && (pending.kind === 'state'
            ? !canRestoreStateDraft(memory, pending)
            : buildMemoryUpdateBaseline(memory) !== pending.baseMemory))) {
        deletePendingSave(metadata, pending);
        if (/^(?:摘要|状态)已生成，等待重试保存/.test(memory?.lastSummaryError?.message || "")) memory.lastSummaryError = null;
        return null;
    }
    metadata.tiandao_memory = memory;
    pending.target = memory;
    return pending;
}

function getStateSaveKey(ctx) {
    const owner = ctx.groupId || (ctx.characters?.[ctx.characterId]?.avatar ?? ctx.characterId ?? ctx.name2);
    return JSON.stringify([Boolean(ctx.groupId), owner, getChatKey(ctx)]);
}

function captureChatSaveIdentity(ctx, metadata) {
    const epoch = chatLoadEpoch;
    const key = getStateSaveKey(ctx);
    const chat = ctx.chat;
    const memory = metadata?.tiandao_memory;
    return () => {
        const current = getSTContext();
        return chatLoadEpoch === epoch && getStateSaveKey(current) === key && current.chat === chat
            && (current.chatMetadata || window.chat_metadata) === metadata
            && metadata?.tiandao_memory === memory;
    };
}

function canRestoreStateDraft(memory, pending) {
    const loaded = normalizeMemoryData(clonePlainData(memory));
    const cursor = getStateLedgerCursor(loaded);
    return cursor.round === pending.baseCursor.round && cursor.endMessageId === pending.baseCursor.endMessageId
        && JSON.stringify(loaded.stateLedger) === pending.baseLedger;
}

function deletePendingSave(metadata, pending) {
    if (pending.kind === 'state') {
        if (pendingStateSaves.get(pending.key) === pending) pendingStateSaves.delete(pending.key);
    } else if (pendingSummarySaves.get(pending.key) === pending) pendingSummarySaves.delete(pending.key);
    updatePendingLeaveGuard();
}

function retainPendingSummarySave(key, target, pending) {
    const { before, ...draft } = pending;
    pendingSummarySaves.set(key, { ...draft, key, target, kind: ['merge', 'entry', 'facts', 'cleanup', 'reorganize'].includes(pending.kind) ? pending.kind : 'summary',
        baseMemory: buildMemoryUpdateBaseline(before) });
    updatePendingLeaveGuard();
}

function pendingSaveDescription(pending) {
    if (pending.kind === 'entry') return `第 ${pending.roundRange} 轮的 L${pending.level} 摘要`;
    if (pending.kind === 'cleanup') return '旧档梳理结果';
    if (pending.kind === 'reorganize') return '第 ' + pending.roundNumber + ' 轮状态';
    return pending.kind === 'facts' ? '第 ' + pending.roundRange + ' 轮长期事实'
        : pending.kind === 'merge' ? '高层合并结果'
        : '第 ' + pending.roundRange + ' 轮' + (pending.kind === 'state' ? '状态' : '摘要');
}

function savedStateFields(memory) {
    return { stateLedger: memory.stateLedger, stateSync: memory.stateSync };
}

function captureRecoveryMetadata(metadata) {
    return { present: Object.prototype.hasOwnProperty.call(metadata, RECOVERY_KEY), value: clonePlainData(metadata[RECOVERY_KEY]) };
}

function applyRecoveryMetadata(metadata, snapshot) {
    if (snapshot.present) metadata[RECOVERY_KEY] = clonePlainData(snapshot.value);
    else delete metadata[RECOVERY_KEY];
}

async function retryPendingSummarySave() {
    const ctx = getSTContext();
    const pending = getPendingSummarySave(ctx);
    if (!pending || recoveryBusy) return !pending;
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const chatKey = getChatKey(ctx);
    const chat = ctx.chat || [];
    const target = pending.target;
    const originalIsActive = captureChatSaveIdentity(ctx, metadata);
    const stateOnly = pending.kind === 'state';
    let rawSyncRange = null;
    recoveryBusy = true;
    try {
        const saved = await queueChatMetadataSave(ctx, metadata, async () => {
            const currentPending = getPendingSummarySave(ctx);
            if (currentPending !== pending) return false;
            const before = clonePlainData(stateOnly ? savedStateFields(target) : target);
            const rawSyncStart = target.lastProcessedMessageId + 1;
            const recoveryBefore = captureRecoveryMetadata(metadata);
            const apply = source => stateOnly ? Object.assign(target, clonePlainData(source)) : overwriteMemoryData(target, source);
            stagedPendingSave = { pending, metadata, target };
            apply(pending.draft);
            if (pending.recoveryDraft) applyRecoveryMetadata(metadata, pending.recoveryDraft);
            try {
                const expectedFields = { tiandao_memory: clonePlainData(target),
                    [RECOVERY_KEY]: Object.prototype.hasOwnProperty.call(metadata, RECOVERY_KEY) ? clonePlainData(metadata[RECOVERY_KEY]) : undefined };
                const saveVersion = (metadataSaveVersions.get(metadata) || 0) + 1;
                metadataSaveVersions.set(metadata, saveVersion);
                const result = await readPersistedFields(ctx, expectedFields, globalThis.fetch, null, originalIsActive);
                if (!originalIsActive() || recoveryChatSignature(chat.slice(0, pending.endMessageId + 1)) !== pending.signature) {
                    throw new Error("聊天内容或存档已切换，已取消本次重试保存");
                }
                if (result.status === CHAT_PERSISTENCE_STATUS.confirmed) {
                    if (metadataSaveVersions.get(metadata) === saveVersion) {
                        confirmedMemories.set(metadata, clonePlainData(expectedFields.tiandao_memory));
                    }
                } else {
                    await persistChatMemory(ctx, metadata, originalIsActive, false);
                }
                if (!originalIsActive()) {
                    const error = new Error("聊天已切换，无法确认原聊天的保存结果");
                    error.persistenceStatus = CHAT_PERSISTENCE_STATUS.unknown;
                    throw error;
                }
                deletePendingSave(metadata, pending);
                if (pending.kind === 'summary' && target.lastProcessedMessageId >= rawSyncStart) {
                    rawSyncRange = { minMessageIndex: rawSyncStart, maxMessageIndex: target.lastProcessedMessageId };
                }
                return true;
            } catch (error) {
                // Roll back before releasing the save queue so later saves never capture this draft.
                const sourceMatches = recoveryChatSignature(chat.slice(0, pending.endMessageId + 1)) === pending.signature;
                const stillPending = stateOnly
                    ? pendingStateSaves.get(pending.key) === pending && getStateLedgerCursor(target).endMessageId === pending.endMessageId
                    : pendingSummarySaves.get(pending.key) === pending && buildMemoryUpdateBaseline(target) === buildMemoryUpdateBaseline(pending.draft);
                const canRetry = stillPending && (sourceMatches || !originalIsActive());
                if (stillPending) apply(before);
                if (pending.recoveryDraft && JSON.stringify(captureRecoveryMetadata(metadata)) === JSON.stringify(pending.recoveryDraft)) {
                    applyRecoveryMetadata(metadata, recoveryBefore);
                }
                if (!stateOnly && !['merge', 'entry', 'cleanup', 'reorganize'].includes(pending.kind) && canRetry) {
                    target.lastSummaryError = { message: '摘要已生成，等待重试保存：' + String(error.message || error), roundNumber: pending.roundNumber, at: Date.now() };
                } else if (!canRetry) deletePendingSave(metadata, pending);
                if (originalIsActive() && canRetry) updateStatusBar('❌ 保存仍未成功，生成结果已保留；可再次重试保存', true);
                return false;
            } finally {
                if (stagedPendingSave?.pending === pending) stagedPendingSave = null;
            }
        });
        recoveryBusy = false;
        if (saved && originalIsActive()) {
            if (!['entry', 'cleanup', 'reorganize'].includes(pending.kind)) scheduleFactVectorSync(ctx, target);
            if (rawSyncRange) runRawVectorSync(chat, target, rawSyncRange);
            updateStatusBar('✅ ' + pendingSaveDescription(pending) + '已保存；本次没有调用总结 API');
            await refreshPromptInjection('', { skipRetrieval: true }).catch(() => {});
        }
        return saved;
    } catch (error) {
        if (originalIsActive()) updateStatusBar('❌ 保存仍未成功：' + memoryOperationError(error), true);
        return false;
    } finally {
        recoveryBusy = false;
        if (isCurrentChat(chatKey)) updateFloatingWidgetUI({ forceLedger: true });
    }
}

function memoryOperationBusy() {
    return recoveryBusy || Boolean(getPendingSummarySave()) || Boolean(activeSummaryTask) || activeSummaryChats.size > 0
        || pendingHierarchyEdits.size > 0 || isBackfilling;
}

function matchesMemoryOperation(chatKey, metadata) {
    const ctx = getSTContext();
    return getChatKey(ctx) === chatKey && (ctx.chatMetadata || window.chat_metadata) === metadata;
}

function prepareRecoveryCheckpoint(label, memoryData) {
    if (memoryOperationBusy()) {
        updateStatusBar(getPendingSummarySave() ? "⏳ 有生成结果尚未保存，请先重试保存" : "⏳ 请等待记忆任务结束后再修改", true);
        return false;
    }
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata || !isActiveChatContext(ctx)) return false;
    let point;
    try {
        const source = memoryData ?? metadata.tiandao_memory ?? createEmptyMemoryData();
        point = createRecoveryPoint(source, ctx.chat || [], label);
    } catch (error) {
        if (error?.code !== "RECOVERY_TOO_LARGE") {
            updateStatusBar(memoryOperationError(error), true);
            return false;
        }
        if (!confirm("当前记忆超过自动恢复点容量。建议先取消并导出 JSON 备份。\n如果你已保存备份，仍要继续本次操作吗？本次不会生成自动恢复点。")) return false;
    }

    // Rebuilds can prepare a point up front and stage it only when ready to persist.
    return () => {
        if (!matchesMemoryOperation(chatKey, metadata)) return false;
        if (!point) return { metadata, created: false, rollback() {} };
        const hadPoints = Object.prototype.hasOwnProperty.call(metadata, RECOVERY_KEY);
        const previousPoints = metadata[RECOVERY_KEY];
        let stagedPoints;
        try {
            stagedPoints = appendRecoveryPoint(previousPoints, point);
        } catch (error) {
            updateStatusBar(memoryOperationError(error), true);
            return false;
        }
        metadata[RECOVERY_KEY] = stagedPoints;
        return {
            metadata,
            created: true,
            recoveryDraft: { present: true, value: stagedPoints },
            rollback() {
                if (metadata[RECOVERY_KEY] !== stagedPoints) return;
                if (hadPoints) metadata[RECOVERY_KEY] = previousPoints;
                else delete metadata[RECOVERY_KEY];
            },
        };
    };
}

function checkpointBeforeChange(label, memoryData) {
    const stage = prepareRecoveryCheckpoint(label, memoryData);
    return stage ? deferRecoveryCheckpoint(stage) : false;
}

function deferRecoveryCheckpoint(stage) {
    const ctx = getSTContext();
    let staged = null;
    return {
        metadata: ctx.chatMetadata || window.chat_metadata,
        created: false,
        get recoveryDraft() { return staged?.recoveryDraft; },
        stage() {
            if (staged) return true;
            staged = stage();
            if (!staged) return false;
            this.created = staged.created;
            return true;
        },
        rollback() { staged?.rollback(); },
    };
}

function recoveryBackupStatus(checkpoint) {
    return checkpoint.created ? "；操作前的恢复点已保存" : "；当前记忆超过容量，本次未生成自动恢复点";
}

function memoryOperationError(error) {
    const reason = String(error?.message || error).slice(0, 160);
    return error?.persistenceStatus === CHAT_PERSISTENCE_STATUS.unknown
        ? "无法确认宿主保存结果：" + reason
        : reason;
}

async function saveReplacementMemory(checkpoint, memory) {
    const { metadata } = checkpoint;
    const hadMemory = Object.prototype.hasOwnProperty.call(metadata, "tiandao_memory");
    const previousMemory = metadata.tiandao_memory;
    if (previousMemory?.playerMode) memory.playerMode ??= resolvePlayerMode(previousMemory.playerMode);
    await saveCheckpointedEdit(checkpoint, () => {
        metadata.tiandao_memory = memory;
    }, () => {
        if (metadata.tiandao_memory !== memory) return;
        if (hadMemory) metadata.tiandao_memory = previousMemory;
        else delete metadata.tiandao_memory;
    });
}

function captureMemoryRollbackGuard(metadata, { allowDetachedRollback = false, allowAppendedMessages = false } = {}) {
    const ctx = getSTContext();
    const memory = metadata.tiandao_memory;
    // Invalid legacy data must still be replaceable/clearable. Compare its exact raw
    // contents when strict normalization rejects; never repair or truncate the live value.
    const snapshot = () => {
        try { return JSON.stringify(['normalized', buildMemoryUpdateBaseline(memory)]); }
        catch (_) { return JSON.stringify(['raw', memory]); }
    };
    const baseline = snapshot();
    const messageCount = ctx.chat?.length || 0;
    const signature = recoveryChatSignature(ctx.chat || []);
    return () => {
        const current = getSTContext();
        const attached = (current.chatMetadata || window.chat_metadata) === metadata;
        const chat = (attached ? current.chat : ctx.chat) || [];
        // 仅追加消息不改变待办的来源。原文被编辑、删除或记忆被改写时仍禁止覆盖。
        const source = allowAppendedMessages && attached ? chat.slice(0, messageCount) : chat;
        // Detached metadata still owns its memory when the host reuses the old chat array.
        return metadata.tiandao_memory === memory && snapshot() === baseline
            && ((allowDetachedRollback && !attached) || recoveryChatSignature(source) === signature);
    };
}

async function saveCheckpointedEdit(checkpoint, apply, rollback, rollbackOptions = {}) {
    const ctx = getSTContext(), metadata = checkpoint.metadata;
    const isUnchanged = captureMemoryRollbackGuard(metadata);
    recoveryBusy = true;
    try {
        await queueChatMetadataSave(ctx, metadata, async () => {
            if (!isUnchanged()) throw new Error('聊天内容或记忆已变化，已取消本次修改');
            let canRollback = () => true;
            try {
                if (checkpoint.stage && !checkpoint.stage()) throw new Error('无法建立当前聊天的恢复点，本次修改未保存');
                apply();
                // A later native edit must survive an older save failure, even after an empty replacement.
                canRollback = captureMemoryRollbackGuard(metadata, rollbackOptions);
                await persistChatMemory(ctx, metadata, captureChatSaveIdentity(ctx, metadata));
            } catch (error) {
                try { if (canRollback()) rollback(); }
                finally { checkpoint.rollback(); }
                throw error;
            }
        });
    } catch (error) {
        checkpoint.rollback();
        throw error;
    } finally {
        recoveryBusy = false;
    }
}

async function reportSavedMemoryChange(isActive, checkpoint, success, { syncHidden = false, renderTimeline = false } = {}) {
    if (!isActive()) return;
    const saved = success + recoveryBackupStatus(checkpoint);
    let previewError = null;
    try {
        if (syncHidden) syncHiddenMessagesState();
        await refreshPromptInjection("", { skipRetrieval: true });
    } catch (error) {
        previewError = error;
    }
    if (!isActive()) return;
    if (renderTimeline) renderStoryTimeline();
    updateFloatingWidgetUI({ forceLedger: true });
    updateStatusBar(previewError ? `⚠️ ${saved}，但刷新注入失败：${memoryOperationError(previewError)}` : `✅ ${saved}`, Boolean(previewError));
}

function renderRecoveryPoints() {
    const select = document.getElementById("tiandao_recovery_select");
    if (!select) return;
    const metadata = getSTContext().chatMetadata || window.chat_metadata;
    const points = Array.isArray(metadata?.[RECOVERY_KEY]) ? metadata[RECOVERY_KEY] : [];
    const previous = select.value;
    select.replaceChildren(new Option(points.length ? "选择恢复点（最多 3 个）" : "暂无恢复点", ""));
    for (const point of points.slice().reverse()) {
        select.add(new Option(new Date(point.at).toLocaleString() + " · " + point.label, point.id));
    }
    select.value = points.some(point => point.id === previous) ? previous : (points.at(-1)?.id || "");
    for (const id of ["tiandao_recovery_restore", "tiandao_recovery_export"]) {
        const button = document.getElementById(id);
        if (button) button.disabled = !select.value || memoryOperationBusy();
    }
}

async function restoreSelectedRecovery() {
    if (memoryOperationBusy() || storyEditingKey) {
        updateStatusBar("⏳ 请先结束记忆任务或剧情编辑", true);
        return;
    }
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const point = selectedRecoveryPoint(metadata);
    if (!point) return;
    let restored;
    try { restored = restoreRecoveryPoint(point, ctx.chat || []); }
    catch (error) { updateStatusBar(error.message, true); return; }
    if (!confirm("恢复「" + point.label + "」前的记忆？当前记忆会被覆盖；容量允许时将建立恢复点。")) return;
    const checkpoint = checkpointBeforeChange("恢复记忆");
    if (!checkpoint) return;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    summaryEpoch++;
    cancelFactRequests();
    summaryTaskGate.invalidate();
    try {
        await saveReplacementMemory(checkpoint, restored);
    } catch (error) {
        if (isActive()) {
            updateFloatingWidgetUI({ forceLedger: true });
            updateStatusBar("❌ 恢复失败，已在当前页面保留原记忆和恢复点：" + memoryOperationError(error), true);
        }
        return;
    }
    if (!isActive()) return;
    storyPage = 0;
    storyViewRange = null;
    await reportSavedMemoryChange(isActive, checkpoint, "已恢复记忆", { syncHidden: true });
}


// 设置输入框登记表：支持“输入即保存”，并在按钮点击前强制落盘
const settingsInputRegistry = [];

function commitSettingInput(entry, notify = true, notifyIfUnchanged = false) {
    const raw = String(entry.el.value ?? "").trim();
    let value = raw;
    if (entry.isNum) {
        value = raw === "" ? "" : (Number.isFinite(Number(raw)) ? Number(raw) : "");
        if (entry.key === "temperature" && value !== "") value = normalizeTemperature(value);
        if (entry.key === 'clueReminderDays' && value !== '') {
            value = Math.max(0, Math.min(365, Math.trunc(value)));
            entry.el.value = String(value);
        }
    }
    const settings = getSettings();
    if (settings[entry.key] === value) {
        if (notify && notifyIfUnchanged && entry.onChange) entry.onChange(value);
        return;
    }
    settings[entry.key] = value;
    saveSettings();
    if (notify && entry.onChange) entry.onChange(value);
}

function flushSettingInputs() {
    for (const entry of settingsInputRegistry) {
        clearTimeout(entry.timer);
        commitSettingInput(entry, true, entry.notifyIfUnchanged);
    }
}

function getSTContext() {
    if (globalThis.SillyTavern?.getContext) {
        return globalThis.SillyTavern.getContext();
    }
    return window;
}

function getChatKey(ctx = getSTContext()) {
    try {
        if (typeof ctx.getCurrentChatId === "function") {
            return String(ctx.getCurrentChatId() || "");
        }
    } catch (_) { /* 忽略 */ }
    return String(ctx.chatId || `${ctx.name1 || ""}::${ctx.name2 || ""}`);
}

function isCurrentChat(chatKey) {
    return !chatKey || getChatKey() === chatKey;
}

function clearSwipeRepairTimer() {
    if (swipeRepairTimer !== null) {
        clearTimeout(swipeRepairTimer);
        swipeRepairTimer = null;
    }
}

function buildRoundVisibilityFlags(chat) {
    const flags = new Uint8Array(chat.length);
    for (let i = 0; i < chat.length; i++) {
        const message = chat[i];
        flags[i] = (message?.is_user ? 1 : 0)
            | (message?.is_system ? 2 : 0)
            | (message?.extra?.tiandao_hidden ? 4 : 0);
    }
    return flags;
}

function roundVisibilityFlagsMatch(chat, flags) {
    if (!flags || flags.length !== chat.length) return false;
    for (let i = 0; i < chat.length; i++) {
        const message = chat[i];
        const flag = (message?.is_user ? 1 : 0)
            | (message?.is_system ? 2 : 0)
            | (message?.extra?.tiandao_hidden ? 4 : 0);
        if (flags[i] !== flag) return false;
    }
    return true;
}

function getCachedRoundIndex(chat, includeNativeHidden = false) {
    if (!Array.isArray(chat)) {
        return buildRoundMessageIndex(chat, includeNativeHidden);
    }
    const cached = roundIndexCache.get(chat);
    const identity = getStateSaveKey(getSTContext());
    if (cached?.includeNativeHidden === includeNativeHidden && cached.epoch === chatLoadEpoch
        && cached.identity === identity && cached.messages.length === chat.length
        && cached.messages.every((message, index) => message === chat[index])
        && roundVisibilityFlagsMatch(chat, cached.flags)) {
        return cached.index;
    }
    const index = buildRoundMessageIndex(chat, includeNativeHidden);
    roundIndexCache.set(chat, {
        includeNativeHidden,
        index,
        epoch: chatLoadEpoch,
        identity,
        flags: buildRoundVisibilityFlags(chat),
        messages: chat.slice(),
    });
    return index;
}

function invalidateRoundIndexCache(chat) {
    if (Array.isArray(chat)) roundIndexCache.delete(chat);
}

function buildChatFingerprint(chat) {
    return buildChatMessageFingerprint(chat, true);
}

function refreshChatFingerprint(chat = getSTContext().chat || []) {
    lastChatFingerprint = buildChatFingerprint(chat);
}

function scheduleChatSave() {
    clearTimeout(chatSaveTimer);
    const chatKey = getChatKey();
    chatSaveTimer = setTimeout(async () => {
        chatSaveTimer = null;
        if (!isCurrentChat(chatKey)) return;
        try {
            await saveChatMemory();
        } catch (error) {
            console.warn("[溯微] 保存聊天状态失败:", error);
        }
    }, 250);
}

function enqueueBackgroundSummary(task, label = "自动归档") {
    summaryQueue = summaryQueue
        .then(() => task())
        .catch(error => {
            console.error(`[溯微] ${label}失败:`, error?.code || error?.status || "unknown");
            updateStatusBar(`❌ ${error.message || label + "失败"}`, true);
        });
    return summaryQueue;
}

// 旧版本曾把示例值直接写进默认配置；这里把它们视为“未配置”自动清空，
// 用户真实填写过的内容（含 API Key）不受影响
const LEGACY_PREFILLED_DEFAULTS = {
    apiUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    targetContentTags: "content,story,reply",
    customStripTags: "thinking,think,report,options_engine,small_theater,status_bar",
    embeddingApiUrl: "https://api.siliconflow.cn/v1",
    embeddingModel: "BAAI/bge-m3",
};

function sanitizeApiProfiles(value) {
    const profiles = [];
    const seenIds = new Set();
    for (const [index, raw] of (Array.isArray(value) ? value.slice(0, 100) : []).entries()) {
        if (!raw || typeof raw !== "object") continue;
        const name = String(raw.name || "").trim().slice(0, 80);
        if (!name) continue;
        let id = String(raw.id || "").trim() || `profile-${Date.now()}-${index}`;
        while (seenIds.has(id)) id = `${id}-${index}`;
        seenIds.add(id);
        const profile = { id, name };
        for (const field of API_PROFILE_FIELDS) {
            profile[field] = field === "useJsonMode"
                ? raw[field] !== false
                : field === "apiTransport" ? apiTransport(raw[field])
                : field === "streamMode"
                ? (raw[field] === "stream" ? "stream" : "non_stream")
                : field === "apiUrl" || field === "apiKey"
                ? String(raw[field] ?? "").slice(0, 2000)
                : field === "model"
                ? String(raw[field] ?? "").slice(0, 200)
                : field === "temperature"
                ? (raw[field] === "" || raw[field] === null || raw[field] === undefined ? "" : normalizeTemperature(raw[field]))
                : (raw[field] ?? "");
        }
        profiles.push(profile);
    }
    return profiles;
}

function getSettings() {
    const ctx = getSTContext();
    const extSettings = ctx.extensionSettings || window.extension_settings || {};
    if (!extSettings[EXTENSION_NAME]) {
        extSettings[EXTENSION_NAME] = Object.assign({}, DEFAULT_SETTINGS);
        // 酒馆配置缺失（重装扩展 / 更换环境）时，从本地备份恢复 API 配置
        try {
            const backup = JSON.parse(localStorage.getItem(LS_SETTINGS_KEY) || "null");
            if (backup && typeof backup === "object") {
                const sanitized = sanitizeSettingsBackup(backup);
                for (const [key, value] of Object.entries(sanitized.backup)) {
                    extSettings[EXTENSION_NAME][key] = value;
                }
                if (sanitized.redacted) {
                    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(sanitized.backup));
                }
            }
        } catch (_) { /* 备份损坏时忽略 */ }
    }
    const s = extSettings[EXTENSION_NAME];
    // 兼容旧配置项迁移
    if (s.keepRecentRoundsCount === undefined) {
        const oldMessagesCount = s.keepRecentMessagesCount;
        s.keepRecentRoundsCount = oldMessagesCount ? Math.max(1, Math.round(oldMessagesCount / 2)) : 5;
    }
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) {
            s[k] = Array.isArray(v) ? v.slice() : v;
        }
    }
    s.apiProfiles = sanitizeApiProfiles(s.apiProfiles);
    s.activeApiProfileId = String(s.activeApiProfileId || "").slice(0, 200);
    s.apiUrl = String(s.apiUrl || "").slice(0, 2000);
    s.apiKey = String(s.apiKey || "").slice(0, 2000);
    s.apiTransport = apiTransport(s.apiTransport);
    s.model = String(s.model || "").slice(0, 200);
    s.temperature = s.temperature === "" ? "" : normalizeTemperature(s.temperature);
    s.embeddingApiUrl = String(s.embeddingApiUrl || "").slice(0, 2000);
    s.embeddingApiKey = String(s.embeddingApiKey || "").slice(0, 2000);
    s.embeddingModel = String(s.embeddingModel || "").slice(0, 200);
    s.customSummaryInstruction = String(s.customSummaryInstruction || "").slice(0, 6000).trim();
    s.streamMode = s.streamMode === "stream" ? "stream" : "non_stream";
    s.l0RoundsPerSummary = resolveL0RoundsPerSummary(s);
    s.stateUpdateMode = resolveStateUpdateMode(s);
    s.l0MergeMode = s.l0MergeMode === "manual" ? "manual" : "auto";
    s.targetContentTags = String(s.targetContentTags || "").slice(0, 500);
    s.customStripTags = String(s.customStripTags || "").slice(0, 500);
    // 清空旧版本自动预填的示例值（不影响用户自行配置过的真实值）
    if (!s.apiKey) {
        if (s.apiUrl === LEGACY_PREFILLED_DEFAULTS.apiUrl) s.apiUrl = "";
        if (s.model === LEGACY_PREFILLED_DEFAULTS.model) s.model = "";
    }
    if (!s.embeddingApiKey) {
        if (s.embeddingApiUrl === LEGACY_PREFILLED_DEFAULTS.embeddingApiUrl) s.embeddingApiUrl = "";
        if (s.embeddingModel === LEGACY_PREFILLED_DEFAULTS.embeddingModel) s.embeddingModel = "";
    }
    if (s.targetContentTags === LEGACY_PREFILLED_DEFAULTS.targetContentTags) s.targetContentTags = "";
    if (s.customStripTags === LEGACY_PREFILLED_DEFAULTS.customStripTags) s.customStripTags = "";
    return s;
}

function sanitizeSettingsBackup(backup) {
    const safeBackup = { ...(backup && typeof backup === "object" ? backup : {}) };
    let redacted = false;
    for (const key of Object.keys(safeBackup)) {
        if (SENSITIVE_SETTING_KEYS.has(key)
            || ["__proto__", "prototype", "constructor"].includes(key)) {
            delete safeBackup[key];
            redacted = true;
        }
    }
    if (Array.isArray(safeBackup.apiProfiles)) {
        safeBackup.apiProfiles = safeBackup.apiProfiles
            .filter(profile => profile && typeof profile === "object")
            .map(profile => {
                const safeProfile = { ...profile };
                if (safeProfile.apiKey !== undefined) {
                    delete safeProfile.apiKey;
                    redacted = true;
                }
                return safeProfile;
            });
    }
    return { backup: safeBackup, redacted };
}

function saveSettings() {
    const ctx = getSTContext();
    settingsSaveRetryPending = false;
    let hostSave;
    try {
        if (typeof ctx.saveSettingsDebounced === "function") hostSave = ctx.saveSettingsDebounced();
    } catch (error) {
        settingsSaveRetryPending = true;
        renderSettingsSaveFeedback();
        updateStatusBar("⚠️ 设置保存失败：" + String(error?.message || error).slice(0, 100), true);
    }
    if (hostSave && typeof hostSave.catch === "function") {
        hostSave.catch(error => {
            settingsSaveRetryPending = true;
            renderSettingsSaveFeedback();
            updateStatusBar("⚠️ 设置保存失败：" + String(error?.message || error).slice(0, 100), true);
        });
    } else if (!settingsSaveRetryPending) {
        settingsSaveRetryPending = false;
    }
    renderSettingsSaveFeedback();
    // 本地双保险备份：保存非敏感配置；API Key 只留在酒馆设置中，不额外镜像到 localStorage。
    try {
        const { backup } = sanitizeSettingsBackup(getSettings());
        localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(backup));
    } catch (error) {
        console.warn("[溯微] 本地设置备份不可用：", error?.message || error);
    }
    return !settingsSaveRetryPending;
}

function refreshApiProfileSelect(preferredId = "") {
    const select = document.getElementById("tiandao_api_profile_select");
    if (!select) return;
    const settings = getSettings();
    const profiles = settings.apiProfiles;
    const placeholder = new Option(profiles.length > 0 ? "选择已保存配置" : "暂无已保存配置", "");
    select.replaceChildren(placeholder);
    for (const profile of profiles) {
        select.add(new Option(profile.name, profile.id));
    }
    const targetId = preferredId || settings.activeApiProfileId;
    if (targetId && profiles.some(profile => profile.id === targetId)) {
        select.value = targetId;
    }
    const deleteBtn = document.getElementById("tiandao_api_profile_delete_btn");
    if (deleteBtn) deleteBtn.disabled = !select.value;
}

function applyApiProfileToForm(profile) {
    if (!profile) return;
    flushSettingInputs();
    const settings = getSettings();
    const bindings = {
        apiUrl: "tiandao_api_url",
        apiKey: "tiandao_api_key",
        apiTransport: "tiandao_api_transport",
        model: "tiandao_model",
        temperature: "tiandao_temp",
        requestTimeoutSeconds: "tiandao_request_timeout",
        streamMode: "tiandao_stream_mode",
        useJsonMode: "tiandao_use_json_mode",
    };
    for (const [field, id] of Object.entries(bindings)) {
        const el = document.getElementById(id);
        if (!el) continue;
        const value = field === "streamMode"
            ? (profile[field] === "stream" ? "stream" : "non_stream")
            : field === "apiTransport" ? apiTransport(profile[field])
            : (profile[field] ?? (field === "useJsonMode" ? true : ""));
        settings[field] = value;
        if (field === "useJsonMode") {
            el.checked = Boolean(value);
        } else {
            el.value = value;
        }
    }
    settings.activeApiProfileId = profile.id;
    invalidateSummaryModelLookup();
    saveSettings();
    const nameInput = document.getElementById("tiandao_api_profile_name");
    if (nameInput) nameInput.value = profile.name;
    refreshApiProfileSelect(profile.id);
    updateStatusBar(`✅ 已切换到 API 配置「${profile.name}」；模型列表已清空，请重新拉取`);
}

function loadSelectedApiProfile() {
    const select = document.getElementById("tiandao_api_profile_select");
    const deleteBtn = document.getElementById("tiandao_api_profile_delete_btn");
    if (deleteBtn) deleteBtn.disabled = !select?.value;
    if (!select?.value) return;
    const profile = getSettings().apiProfiles.find(item => item.id === select.value);
    applyApiProfileToForm(profile);
}

function saveCurrentApiProfile() {
    flushSettingInputs();
    const nameInput = document.getElementById("tiandao_api_profile_name");
    const name = String(nameInput?.value || "").trim();
    if (!name) {
        updateStatusBar("⚠️ 请先填写 API 配置名称", true);
        nameInput?.focus();
        return;
    }

    const settings = getSettings();
    const profiles = settings.apiProfiles.slice();
    const existingIndex = profiles.findIndex(profile => profile.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    const profile = {
        id: existingIndex >= 0
            ? profiles[existingIndex].id
            : `profile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name,
    };
    for (const field of API_PROFILE_FIELDS) {
        profile[field] = field === "useJsonMode"
            ? settings.useJsonMode !== false
            : field === "streamMode"
            ? (settings.streamMode === "stream" ? "stream" : "non_stream")
            : (settings[field] ?? "");
    }
    if (existingIndex >= 0) {
        profiles[existingIndex] = profile;
    } else {
        profiles.push(profile);
    }
    settings.apiProfiles = profiles;
    settings.activeApiProfileId = profile.id;
    saveSettings();
    if (nameInput) nameInput.value = name;
    refreshApiProfileSelect(profile.id);
    updateStatusBar(`✅ 已保存 API 配置「${name}」`);
}

function deleteSelectedApiProfile() {
    const select = document.getElementById("tiandao_api_profile_select");
    const id = select?.value;
    if (!id) return;
    const settings = getSettings();
    const profile = settings.apiProfiles.find(item => item.id === id);
    if (!profile) return;
    if (!confirm(`确定删除 API 配置「${profile.name}」吗？`)) return;
    settings.apiProfiles = settings.apiProfiles.filter(item => item.id !== id);
    if (settings.activeApiProfileId === id) settings.activeApiProfileId = "";
    saveSettings();
    refreshApiProfileSelect();
    const nameInput = document.getElementById("tiandao_api_profile_name");
    if (nameInput) nameInput.value = "";
    updateStatusBar(`🗑️ 已删除 API 配置「${profile.name}」`);
}

function getChatMemory() {
    const ctx = getSTContext();
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata) return createEmptyMemoryData();
    if (!metadata.tiandao_memory) {
        metadata.tiandao_memory = createEmptyMemoryData();
    }
    if (normalizedMemoryObjects.has(metadata.tiandao_memory)) {
        if (!confirmedMemories.has(metadata)) confirmedMemories.set(metadata, clonePlainData(metadata.tiandao_memory));
        return metadata.tiandao_memory;
    }
    const previousStateStorageVersion = metadata.tiandao_memory.stateStorageVersion;
    const previousMemoryVersion = metadata.tiandao_memory.version;
    const previousCharacterNames = Object.keys(metadata.tiandao_memory.stateLedger?.characters || {}).join("\0");
    const memoryData = normalizeMemoryData(metadata.tiandao_memory);
    normalizedMemoryObjects.add(memoryData);
    if (previousStateStorageVersion !== memoryData.stateStorageVersion
        || previousMemoryVersion !== memoryData.version) {
        scheduleChatSave();
    }
    if (previousCharacterNames !== Object.keys(memoryData.stateLedger.characters).join("\0")) scheduleChatSave();
    if (cleanupPlaceholderCharacters(memoryData, ctx.name1 || "", true)) {
        scheduleChatSave();
    }
    if (!confirmedMemories.has(metadata)) confirmedMemories.set(metadata, clonePlainData(memoryData));
    return memoryData;
}

function queueChatMetadataSave(ctx, metadata, operation) {
    const isCurrent = captureChatSaveIdentity(ctx, metadata);
    const result = metadataSaveQueue.then(() => {
        if (!isCurrent()) {
            const error = new Error("聊天已切换，已取消排队的保存");
            error.persistenceStatus = CHAT_PERSISTENCE_STATUS.unknown;
            throw error;
        }
        return operation(isCurrent);
    });
    metadataSaveQueue = result.catch(() => {});
    return result;
}

async function saveChatMemory({ syncFactVectors = true } = {}) {
    const ctx = getSTContext();
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata) throw new Error("当前聊天没有可保存的元数据");
    return queueChatMetadataSave(ctx, metadata, isCurrent => persistChatMemory(ctx, metadata, isCurrent, syncFactVectors));
}

async function persistChatMemory(ctx, metadata, isCurrent, syncFactVectors = true) {
    const savers = [];
    if (typeof ctx.saveMetadata === "function") {
        savers.push(() => ctx.saveMetadata());
    } else if (typeof ctx.saveChat === "function") {
        savers.push(() => ctx.saveChat());
    } else if (typeof window.saveMetadata === "function") {
        savers.push(() => window.saveMetadata());
    }
    if (savers.length === 0) {
        throw new Error("当前酒馆版本没有可用的聊天元数据保存接口");
    }
    if (!isCurrent()) {
        const error = new Error("聊天已切换，已取消本次保存");
        error.persistenceStatus = CHAT_PERSISTENCE_STATUS.unknown;
        throw error;
    }

    const expectedFields = {
        tiandao_memory: clonePlainData(metadata.tiandao_memory),
        [RECOVERY_KEY]: Object.prototype.hasOwnProperty.call(metadata, RECOVERY_KEY)
            ? clonePlainData(metadata[RECOVERY_KEY])
            : undefined,
    };
    const saveVersion = (metadataSaveVersions.get(metadata) || 0) + 1;
    metadataSaveVersions.set(metadata, saveVersion);
    const result = await saveAndVerifyChatMetadata(ctx, expectedFields, savers, globalThis.fetch, isCurrent);
    if (!isCurrent()) {
        const error = new Error("聊天已切换，无法确认原聊天的保存结果");
        error.persistenceStatus = CHAT_PERSISTENCE_STATUS.unknown;
        throw error;
    }
    if (result.status !== CHAT_PERSISTENCE_STATUS.confirmed) {
        const error = new Error(result.reason || "聊天元数据保存结果未确认");
        error.persistenceStatus = result.status;
        throw error;
    }
    if (metadataSaveVersions.get(metadata) === saveVersion) {
        confirmedMemories.set(metadata, clonePlainData(expectedFields.tiandao_memory));
        if (syncFactVectors) scheduleFactVectorSync(ctx, metadata.tiandao_memory);
    }
}

let factVectorSync = null;
let factVectorSyncQueued = false;
function scheduleFactVectorSync(ctx, memory) {
    if (!getSettings().enabled || !getSettings().longTermMemory || !getSettings().useEmbeddingApi
        || !memory?.longTermFacts?.revisions?.length) return;
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const epoch = summaryEpoch;
    Promise.resolve().then(() => {
        if (isActive() && epoch === summaryEpoch) runFactVectorSync(ctx, memory).catch(() => {});
    });
}

async function runFactVectorSync(ctx, memory) {
    if (factVectorSync) { factVectorSyncQueued = true; return; }
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = captureChatSaveIdentity(ctx, metadata);
    const epoch = summaryEpoch;
    const settings = { ...getSettings() };
    const settingsSignature = JSON.stringify(settings);
    const controller = new AbortController();
    factVectorSync = controller;
    const canCommit = () => isActive() && epoch === summaryEpoch && !controller.signal.aborted
        && settingsSignature === JSON.stringify(getSettings()) && !getPendingSummarySave(ctx)
        && !recoveryBusy && !activeSummaryTask && !activeSummaryChats.size
        && JSON.stringify(memory.longTermFacts) === JSON.stringify(confirmedMemories.get(metadata)?.longTermFacts);
    try {
        if (!canCommit()) return;
        const draft = clonePlainData(getPlanningMemory(ctx, memory));
        const count = await embedLongTermFactVectors(settings, draft, { signal: controller.signal, maxFacts: 24, canCommit });
        if (!count || !canCommit()) return;
        memory.factVectors = draft.factVectors;
        pruneFactVectors(memory);
        try {
            await saveVectorIndexes(memory);
            if (count >= 24) factVectorSyncQueued = true;
        } catch (_) {
            if (isActive() && pendingVectorSaves.has(memory)) {
                updateStatusBar('事实索引已生成，但保存未确认；请在数据页重试保存索引', true);
            }
        }
    } finally {
        factVectorSync = null;
        if (factVectorSyncQueued) {
            factVectorSyncQueued = false;
            const current = getSTContext();
            scheduleFactVectorSync(current, currentMemoryReference(current));
        }
    }
}

// 事件回调里的保存失败不能变成 unhandled rejection；切换聊天属正常竞争只记日志，真实失败提示状态栏。
async function saveMemoryQuietly() {
    try {
        await saveChatMemory();
        return true;
    } catch (error) {
        if (error?.persistenceStatus === CHAT_PERSISTENCE_STATUS.failed) {
            updateStatusBar("⚠️ 记忆保存失败：" + String(error?.message || error).slice(0, 100), true);
        } else {
            console.warn("[溯微] 记忆保存未确认（聊天可能已切换）:", error?.message || error);
        }
        return false;
    }
}

function updateStatusBar(text, isError = false) {
    const el = document.getElementById("tiandao_status_bar");
    if (!el) return;
    const label = el.querySelector(".tiandao-status-text");
    if (label) {
        label.textContent = text;
    } else {
        el.textContent = text;
    }
    const announcement = document.getElementById("tiandao_status_announcement");
    if (announcement) announcement.textContent = text;
    el.classList.toggle("error", Boolean(isError));
    el.title = text;
    el.style.display = "flex";
    clearTimeout(statusBarHideTimer);
    statusBarHideTimer = setTimeout(() => {
        el.style.display = "none";
        el.title = "";
        (label || el).textContent = "";
        if (announcement) announcement.textContent = "";
        statusBarHideTimer = null;
    }, isError ? 9000 : 3500);
}

function beginSummaryTask({ label, total = 1, canCancel = true } = {}, reservedSlot = null) {
    if (activeSummaryTask) return null;
    const slot = reservedSlot || summaryTaskGate.tryAcquire();
    if (!slot) return null;
    const task = {
        id: `summary-task-${++summaryTaskSequence}`,
        slot,
        label: String(label || "总结剧情"),
        current: 0,
        total: Math.max(1, numOr(total, 1)),
        roundNumber: 0,
        detail: "准备开始",
        canCancel: Boolean(canCancel),
        cancelRequested: false,
        controller: new AbortController(),
        startedAt: Date.now(),
    };
    activeSummaryTask = task;
    renderSummaryProgress();
    return task;
}

async function acquireSummaryTask(config, isReady = () => true) {
    const slot = await summaryTaskGate.acquire(isReady);
    if (!slot) return null;
    if (!isReady()) { summaryTaskGate.release(slot); return null; }
    const task = beginSummaryTask(config, slot);
    if (!task) summaryTaskGate.release(slot);
    return task;
}

function updateSummaryTask(task, patch = {}) {
    if (!task || activeSummaryTask !== task) return;
    Object.assign(task, patch);
    if (patch.total !== undefined) task.total = Math.max(1, numOr(patch.total, 1));
    if (patch.current !== undefined) task.current = Math.max(0, numOr(patch.current, 0));
    renderSummaryProgress();
}

function finishSummaryTask(task) {
    if (!task || activeSummaryTask !== task) return;
    activeSummaryTask = null;
    summaryTaskGate.release(task.slot);
    renderSummaryProgress();
    const ctx = getSTContext();
    if (!task.skipFactVectorSync) scheduleFactVectorSync(ctx, currentMemoryReference(ctx));
}

function requestSummaryTaskStop() {
    // 停止必须同时作废队列：只 abort 当前 task 的话，下一项会立刻接替执行。
    summaryEpoch++;
    cancelFactRequests();
    summaryTaskGate.invalidate();
    clearSwipeRepairTimer();
    const task = activeSummaryTask;
    if (!task) {
        updateStatusBar("⏸️ 总结队列已清空");
        return;
    }
    if (task.cancelRequested) return;
    task.cancelRequested = true;
    task.detail = "正在安全停止，当前请求会立即中断";
    task.controller.abort();
    renderSummaryProgress();
    updateStatusBar("⏸️ 已请求停止总结");
}

function invalidateActiveSummaryWork(reason = "聊天内容已变化") {
    summaryEpoch++;
    cancelFactRequests();
    summaryTaskGate.invalidate();
    clearSwipeRepairTimer();
    const task = activeSummaryTask;
    if (!task || task.cancelRequested) return;
    task.cancelRequested = true;
    task.cancelDetail = reason;
    task.detail = `${reason}，正在停止旧总结`;
    task.controller.abort();
    renderSummaryProgress();
}

function isSummaryTaskCancelled(task = activeSummaryTask) {
    return Boolean(task?.cancelRequested || task?.controller?.signal?.aborted);
}

function renderSummaryQueue(waitingCount = summaryTaskGate.waitingCount) {
    const queue = document.getElementById("tiandao_summary_queue");
    if (!queue) return;
    queue.textContent = waitingCount > 0 ? `等待队列：${waitingCount} 项` : "";
    queue.style.display = waitingCount > 0 ? "block" : "none";
}

function renderSummaryProgress() {
    renderSummaryQueue();
    const pendingSave = getPendingSummarySave();
    const pendingPanel = document.getElementById("tiandao_pending_save_panel");
    if (pendingPanel) pendingPanel.style.display = pendingSave ? "flex" : "none";
    const pendingMessage = document.getElementById("tiandao_pending_save_message");
    if (pendingMessage && pendingSave) pendingMessage.textContent = pendingSaveDescription(pendingSave) + '已生成，尚未保存。';
    const retryButton = document.getElementById("tiandao_pending_save_retry");
    if (retryButton) retryButton.disabled = recoveryBusy;

    const box = document.getElementById("tiandao_summary_progress");
    if (!box) return;
    const task = activeSummaryTask;
    if (!task) {
        box.style.display = "none";
        return;
    }

    box.style.display = "flex";
    const title = document.getElementById("tiandao_summary_progress_title");
    const detail = document.getElementById("tiandao_summary_progress_detail");
    const counter = document.getElementById("tiandao_summary_progress_counter");
    const bar = document.getElementById("tiandao_summary_progress_bar");
    const stopBtn = document.getElementById("tiandao_summary_progress_stop");

    if (title) title.textContent = task.label;
    if (detail) {
        detail.textContent = task.cancelRequested
            ? "正在安全停止，当前请求会立即中断"
            : (task.detail || "正在总结");
    }
    if (counter) {
        counter.textContent = task.total > 1 ? `${task.current}/${task.total}` : "";
    }
    if (bar) {
        const percent = task.total > 0
            ? Math.min(100, Math.max(0, (task.current / task.total) * 100))
            : 0;
        bar.style.width = `${percent}%`;
    }
    if (stopBtn) {
        stopBtn.style.display = task.canCancel ? "inline-flex" : "none";
        stopBtn.disabled = task.cancelRequested;
        stopBtn.innerHTML = task.cancelRequested
            ? '<i class="fa-solid fa-spinner fa-spin"></i><span>停止中</span>'
            : '<i class="fa-solid fa-stop"></i><span>停止</span>';
    }
}

/**
 * 应用内置看板主题与字体外观：
 * 写在 <html> 上，悬浮窗、状态栏与账本弹窗全部同步换肤和缩放
 */
const WIDGET_THEME_ICONS = {
    rose: '<svg viewBox="0 0 24 24"><path d="M3 6Q9 5 12 11Q15 5 21 6Q20 15 12 15Q4 15 3 6ZM8 7L12 2L16 7M12 15V22M12 21Q6 22 4 17Q10 16 12 21Q14 16 20 17Q18 22 12 21Z"/></svg>',
    moonveil: '<svg viewBox="0 0 24 24"><path d="M12 12C6 2 1 2 2 8Q2 12 7 13C1 19 8 24 12 14C16 24 23 19 17 13Q22 12 22 8C23 2 18 2 12 12ZM12 18V9M9 5Q12 6 12 10Q12 6 15 5"/></svg>',
    emerald: '<svg viewBox="0 0 24 24"><path d="M9 2H15L21 8V16L15 22H9L3 16V8ZM9 6H15L17 9V15L15 18H9L7 15V9ZM3 8L7 9M17 9L21 8M3 16L7 15M17 15L21 16M9 2V6M15 2V6M9 18V22M15 18V22"/></svg>',
    threadbook: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    starglass: '<svg viewBox="0 0 24 24"><path d="m12 2 2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8Z"/><circle cx="12" cy="12" r="2.2"/></svg>',
    washipaper: '<svg viewBox="0 0 24 24"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/></svg>',
    pudding: '<svg viewBox="0 0 24 24"><path d="M4 17l2-9c.4-1.8 2-3 3.8-3h4.4c1.8 0 3.4 1.2 3.8 3l2 9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M5.5 10.5c1.5 1.2 3 1.2 4.5 0 1.5 1.2 3 1.2 4.5 0 1.5 1.2 3 1.2 4 0"/></svg>',
    grimoire: '<svg viewBox="0 0 24 24"><polygon points="12 2 21 12 12 22 3 12"/><path d="M12 6v12M8 10h8"/></svg>',
};

const WIDGET_THEME_ALIASES = {
    journal: "threadbook",
    starlight: "starglass",
    matcha: "washipaper",
    sakura: "pudding",
    waxarchive: "pudding",
};

let placeArchive;
function applyWidgetAppearance() {
    const settings = getSettings();
    const rawTheme = WIDGET_THEME_ALIASES[settings.widgetTheme] || settings.widgetTheme;
    const theme = Object.prototype.hasOwnProperty.call(WIDGET_THEME_ICONS, rawTheme) ? rawTheme : "rose";
    const fontFamily = ["inherit", "sans", "serif"].includes(settings.widgetFontFamily)
        ? settings.widgetFontFamily
        : "inherit";
    const fontScale = Math.min(130, Math.max(85, numOr(settings.widgetFontScale, 100)));
    document.documentElement.dataset.swTheme = theme;
    ledgerOverview?.setTheme(theme);
    characterArchive?.theme(theme);
    placeArchive?.setTheme(theme);
    const worldList = document.getElementById('tiandao_world_list');
    const worldTheme = worldList?.firstElementChild?.dataset.worldTheme;
    if (worldTheme && worldTheme !== theme) {
        showWorldEmpty(worldList, document.getElementById('tiandao_world_mode'), theme);
    }
    document.documentElement.dataset.swFont = fontFamily;
    document.documentElement.style.setProperty("--sw-font-scale", String(fontScale / 100));
    const orb = document.getElementById("tiandao_pill_orb");
    if (orb) orb.innerHTML = WIDGET_THEME_ICONS[theme];
    const themeSelect = document.getElementById("tiandao_widget_theme");
    if (themeSelect && themeSelect.value !== theme) themeSelect.value = theme;
    const current = document.getElementById("tiandao_theme_current");
    if (current) current.textContent = themeSelect?.selectedOptions?.[0]?.textContent || "";
    for (const card of document.querySelectorAll?.("#tiandao_theme_gallery [data-theme-pick]") || []) {
        const id = card.getAttribute("data-theme-pick");
        const sample = card.querySelector?.(".tiandao-theme-sample-orb");
        if (sample && !sample.firstElementChild && Object.hasOwn(WIDGET_THEME_ICONS, id)) {
            sample.innerHTML = WIDGET_THEME_ICONS[id];
        }
        const active = id === theme;
        card.classList.toggle("active", active);
        card.setAttribute("aria-pressed", String(active));
    }
}

function buildLatestUserQuery(chat, settings = getSettings(), readPromptText = index => chat[index]?.mes) {
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i]?.is_user || chat[i].is_system) continue;
        return cleanMessageText(readPromptText(i), settings.targetContentTags, settings.customStripTags).slice(-1000);
    }
    return "";
}

function buildRecentContextQuery(chat, targetContentTags, customStripTags, readPromptText = index => chat[index]?.mes) {
    if (!Array.isArray(chat) || !chat.length) return "";
    const settings = { targetContentTags, customStripTags };
    const user = buildLatestUserQuery(chat, settings, readPromptText);
    const latest = chat.at(-1);
    // Keep the player's question first, so long assistant prose cannot displace its topic.
    if (latest?.is_user) return user;
    const reply = latest && !latest.is_system ? cleanMessageText(readPromptText(chat.length - 1), targetContentTags, customStripTags).slice(-200) : "";
    return [user, reply].filter(Boolean).join("\n");
}

function currentMemoryReference(ctx = getSTContext()) {
    return (ctx.chatMetadata || window.chat_metadata)?.tiandao_memory;
}

const factRetrievalControllers = new Set();
function cancelFactRequests() {
    factVectorSync?.abort();
    for (const controller of factRetrievalControllers) controller.abort();
}

async function retrieveScopedFacts(settings, memory, query, options) {
    const controller = new AbortController();
    factRetrievalControllers.add(controller);
    try { return await retrieveLongTermFacts(settings, memory, query, { ...options, signal: controller.signal }); }
    finally { factRetrievalControllers.delete(controller); }
}

async function refreshPromptInjection(customQuery = "", options = {}) {
    const requestSequence = ++injectionRequestSequence;
    const requestEpoch = summaryEpoch;
    const loadEpoch = chatLoadEpoch;
    const ctx = getSTContext();
    const settings = getSettings();
    const settingsSignature = JSON.stringify(settings);
    if (generationSetup?.dryRun && generationSetup.settingsSignature !== settingsSignature) {
        generationSetup.stale = true;
        clearDryRunPrompts(ctx);
    }
    // Clear the legacy depth prompt on every path; memory now belongs only to chat history.
    ctx.setExtensionPrompt?.(PROMPT_KEY, "", 1, 0, false, 0);
    if (!settings.enabled || !isActiveChatContext(ctx)) {
        clearDryRunPrompts(ctx);
        lastInjectionPreview = null;
        lastMemoryPromptTokens = 0;
        renderInjectionPreview();
        updateFloatingWidgetUI();
        return null;
    }
    const chatKey = getChatKey();
    const scopeKey = getStateSaveKey(ctx);
    const memoryData = getChatMemory();
    const fullChat = ctx.chat || [];
    const canUseTools = Boolean(ctx.isToolCallingSupported?.());
    const needsRetrieval = settings.longTermMemory || (settings.enableRetrieval && !options.skipRetrieval);
    if (!options.coreChat) syncHiddenMessagesState({ generationType: options.generationType, restoreOnly: Boolean(options.rawOnly) });
    const promptTextProcessor = await loadHostPromptProcessor(ctx);
    const coreChat = options.coreChat || preparePromptHistory(fullChat, promptTextProcessor, options.generationType, canUseTools);
    if (!isCurrentChat(chatKey) || requestEpoch !== summaryEpoch || loadEpoch !== chatLoadEpoch || scopeKey !== getStateSaveKey(getSTContext()) || currentMemoryReference(ctx) !== memoryData) return null;
    const bound = options.bound || bindCoreHistory(coreChat, fullChat, canUseTools);
    const generationEnd = bound.reduce((end, item) => Number.isInteger(item.sourceIndex) ? Math.max(end, item.sourceIndex) : end, -1);
    const planningMemory = getPlanningMemory(ctx, memoryData);
    const historySettings = options.rawOnly ? { ...settings, autoHideOldMessages: false } : settings;
    const roundIndex = getCachedRoundIndex(fullChat, settings.includeNativeHidden);
    const coverage = buildHistoryCoverage(planningMemory, fullChat, historySettings, { generationEnd, canUseTools, roundIndex });
    const hasContextBudget = Number.isFinite(Number(options.contextSize)) && Number(options.contextSize) >= 1024;
    const rawFallbackReader = hasContextBudget ? createPromptTextReader(fullChat, promptTextProcessor, options.generationType,
        settings.includeNativeHidden, canUseTools) : null;
    const rawFallbackFactory = rawFallbackReader ? () => [...coverage.hiddenIndexes].flatMap(index => {
        const message = fullChat[index];
        const mes = message && rawFallbackReader(index);
        return mes ? [{ sourceIndex: index, message: { ...message, mes } }] : [];
    }) : null;
    // Query exactly the host's outgoing source, including swipe removal and other extensions' filtering.
    const latestQuery = customQuery || buildLatestUserQuery(coreChat, settings);
    const sceneSources = bound.slice(-8).filter(item => Number.isInteger(item.sourceIndex)
        && item.sourceIndex >= coverage.rawStart && item.sourceIndex <= generationEnd).map(item => item.message);
    const focusQuery = customQuery || (needsRetrieval ? contextualRetrievalQuery(latestQuery, sceneSources, settings) : '');
    const queryText = focusQuery !== latestQuery || customQuery ? focusQuery
        : needsRetrieval ? buildRecentContextQuery(coreChat, settings.targetContentTags, settings.customStripTags) : '';
    const retrievalDetails = [];
    let retrieved = [];
    const rawMode = Boolean(settings.vectorRawMemory);
    if (settings.enableRetrieval && queryText && !options.skipRetrieval
        && (!rawMode || (rawVectorMemoryActive(settings) && coverage.rawStart > 0))) {
        let readText;
        const excludedIndexes = new Set();
        if (rawMode) {
            const readSource = createPromptTextReader(fullChat.slice(0, generationEnd + 1), await loadHostPromptProcessor(ctx),
                options.generationType === 'continue' ? 'continue' : '', settings.includeNativeHidden, canUseTools);
            const outgoing = new Map(bound.filter(item => Number.isInteger(item.sourceIndex))
                .map(item => [item.sourceIndex, String(item.message.mes || '')]));
            readText = index => outgoing.has(index) ? outgoing.get(index) : readSource(index);
            for (let index = 0; index < coverage.rawStart; index++) {
                const message = fullChat[index];
                if (message?.extra?.suwei_auto_hide_opt_out || (canUseTools && Array.isArray(message?.extra?.tool_invocations))) excludedIndexes.add(index);
            }
        }
        retrieved = await retrieveRelevantArchivedMemories(settings, memoryData, queryText,
            { skipNormalize: true, allowNetwork: Boolean(options.coreChat) && options.allowNetwork !== false, details: retrievalDetails, focusQuery,
              chat: fullChat, roundIndex, readText, rawStart: coverage.rawStart, generationEnd, excludedIndexes });
    }
    const facts = settings.longTermMemory && queryText
        ? await retrieveScopedFacts(settings, planningMemory, queryText, { generationEnd,
            allowEmbedding: Boolean(options.coreChat) && options.allowNetwork !== false && !options.skipRetrieval }) : [];
    if (!isCurrentChat(chatKey) || requestEpoch !== summaryEpoch || loadEpoch !== chatLoadEpoch || scopeKey !== getStateSaveKey(getSTContext())
        || currentMemoryReference(ctx) !== memoryData) return null;
    if (requestSequence !== injectionRequestSequence && !options.coreChat) return null;
    if (settingsSignature !== JSON.stringify(getSettings())) return null;
    const plan = buildChatHistoryReplacement(getPlanningMemory(ctx, memoryData), fullChat, coreChat, options.rawOnly ? { ...settings, autoHideOldMessages: false } : settings, retrieved, ctx.name1 || "", {
        explicitQuery: Boolean(customQuery),
        roleplayNames: options.generationType === 'impersonate' ? [ctx.name1].filter(Boolean) : hostRoleplayNames(ctx, options.generationType),
        sceneQuery: latestQuery,
        placeQuery: settings.placeMemory === true ? latestQuery : '',
        relationshipQuery: settings.relationshipMemory === true ? latestQuery : '',
        relationshipLedger: settings.relationshipMemory ? getStateLedgerAtMessage(
            confirmedMemories.get(ctx.chatMetadata || window.chat_metadata) || memoryData,
            generationEnd - (['continue', 'impersonate'].includes(options.generationType) ? 1 : 0)).ledger : undefined,
        bound, generationEnd, facts, generationType: options.generationType, canUseTools, roundIndex: getCachedRoundIndex(fullChat, settings.includeNativeHidden), retrievalDetails,
        contextSize: options.contextSize, rawFallbackFactory,
    });
    if (options.coreChat) {
        const present = new Set((options.bound || bindGenerationHistory(coreChat, fullChat, ctx)).map(item => item.sourceIndex));
        const restored = new Set(plan.restoredRawIndexes || []);
        const omitted = generationSetup?.key === scopeKey && generationSetup.loadEpoch === loadEpoch ? generationSetup.hiddenMessages : null;
        for (let index = plan.rawStart; index <= plan.generationEnd; index++) {
            const message = fullChat[index];
            if ((message?.extra?.tiandao_hidden || omitted?.has(message)) && !present.has(index) && !restored.has(index)) {
                throw new Error("原文窗口在宿主过滤后发生变化，已停止本次生成，请重新发送以保留完整原文");
            }
        }
    }
    lastMemoryPromptTokens = plan.tokens;
    lastInjectionPreview = { ...plan, chatKey, at: Date.now(), applied: Boolean(options.coreChat) };
    renderInjectionPreview();
    updateFloatingWidgetUI();
    return plan;
}

function renderRuntimeStats() {
    const target = document.getElementById("tiandao_runtime_stats");
    if (!target) return;
    const stats = getRuntimeDiagnostics();
    const usage = stats.usageKnown
        ? "成功响应已返回的用量：输入 " + stats.promptTokens + " / 输出 " + stats.completionTokens + " Token"
        : "Token 用量：渠道未提供，未知";
    const failure = stats.lastEmbeddingFailure;
    target.textContent = "总结 API 请求 " + stats.requests + " 次（含兼容性回退），成功返回 " + stats.completed
        + "，失败 " + stats.failed + "，取消 " + stats.aborted + "，摘要重试 " + stats.summaryRetries
        + "；累计等待 " + (stats.durationMs / 1000).toFixed(1) + " 秒。"
        + usage + (stats.usageUnknown ? "；另有 " + stats.usageUnknown + " 次响应未提供用量。" : "。")
        + "向量请求 " + stats.embeddingRequests + " 次，查询缓存命中 " + stats.embeddingCacheHits + " 次。"
        + (failure ? " 最近一次向量调用失败（" + (failure.status ? "HTTP " + failure.status : "网络或响应格式") + "），已回退本地词法检索。" : "")
        + "统计仅限本页面会话，不含主模型调用，也不代表实际账单。";
}

function renderInjectionPreview() {
    const text = document.getElementById("tiandao_injection_text");
    const info = document.getElementById("tiandao_injection_info");
    if (!text || !info) return;
    const preview = lastInjectionPreview?.chatKey === getChatKey() ? lastInjectionPreview : null;
    const value = preview?.text || "尚未准备聊天记录；启用引擎并进入聊天后会在这里显示。";
    if (text.value !== value) text.value = value;
    info.textContent = preview
        ? "最近" + (preview.applied ? "替换于 " : "准备于 ") + new Date(preview.at).toLocaleTimeString()
            + " · 设置保留最近 " + preview.keepRounds + " 轮"
            + (preview.fallback ? " · " + preview.fallback : "")
            + (preview.coveredRounds > 0 ? " · 记忆覆盖第 1-" + preview.coveredRounds + " 轮" : "")
            + " · 原文 " + preview.rawMessages + " 条 ~" + preview.rawTokens + "tk"
            + " / 记忆 " + preview.memoryMessages + " 条 ~" + preview.memoryTokens + "tk"
            + " · 合计 ~" + preview.tokens + "tk（估算）"
            + (preview.budget?.source === 'host contextSize'
                ? " · 自适应软目标 " + preview.budget.limitTokens + "tk（宿主容量估算）"
                : " · 上下文容量未知，本次未自动省略记忆")
            + (preview.budget?.compactTokensSaved ? ' · 离场简表节省约 ' + preview.budget.compactTokensSaved + 'tk' : '')
            + (preview.characterCosts?.length ? ' · 人物占用前 3 项（含变量）' + [...preview.characterCosts]
                .sort((a, b) => b.tokens - a.tokens).slice(0, 3)
                .map(item => item.name + ' ~' + item.tokens + 'tk，变量 ~' + item.variableTokens + 'tk').join('、') : '')
            + (preview.selection?.length ? ' · 已注入 ' + preview.selection.filter(item => item.injected)
                .map(item => item.kind + (item.roundRange ? ' 第 ' + item.roundRange + ' 轮' : '') + (item.compact ? '（仅地点现状）' : '')).join('、') : '')
            + (preview.omitted?.length ? " · 预算省略：" + preview.omitted.map(item =>
                item.kind + (item.roundRange ? ' 第 ' + item.roundRange + ' 轮' : '')).join('、') : '')
            + (preview.budget?.overflowTokens > 0 ? " · 原文/必要内容超软目标 " + preview.budget.overflowTokens + "tk，未裁剪原文" : '')
            + (preview.sceneSummary ? ' · ' + preview.sceneSummary : '')
            + (preview.retrieval?.length ? " · 召回命中：" + preview.retrieval.map(item => "第 " + item.roundRange + " 轮（" + item.reason + "）").join("；") : "")
        : "聊天记录区块预览，不含角色卡与其他预设，查看不调用 API。";
    const copy = document.getElementById("tiandao_injection_copy");
    if (copy) copy.disabled = !preview;
}

function clonePlainData(value) {
    if (value == null || typeof value !== "object") return value;
    if (typeof globalThis.structuredClone === "function") {
        try {
            return globalThis.structuredClone(value);
        } catch (_) { /* 含不可克隆属性时回退 JSON 序列化 */ }
    }
    return JSON.parse(JSON.stringify(value));
}

function buildSummaryHostContext(ctx, settings, memoryData, dialogueText = "", charName = "") {
    const knownCharacterNames = Object.entries(memoryData?.stateLedger?.characters || {})
        .flatMap(([key, info]) => [key, info?.canonicalName, ...(Array.isArray(info?.aliases) ? info.aliases : [])])
        .filter(Boolean);
    return collectHostBackgroundContext(ctx, settings, {
        ...(isObserver(memoryData?.playerMode, ctx.name1) ? { personaDescription: '' } : {}),
        scopeKey: getStateSaveKey(ctx),
        dialogueText,
        charName,
        knownCharacterNames,
    });
}

function isPublicSceneMessage(item) {
    return item && !item.is_system && !item.extra?.tool_invocations && !item.extra?.tool_call_id
        && !item.extra?.suwei_history && (item.visibility === undefined || item.visibility === 'public');
}

function publicSceneSources(chat, start, turns, settings) {
    const sources = [];
    for (const { round, idx } of turns) {
        for (; start <= idx; start++) {
            const item = chat[start];
            if (!isPublicSceneMessage(item)) continue;
            sources.push({ round, text: publicEvidenceText(stripStateUpdateMessage(item).mes, settings), user: item.is_user });
        }
    }
    return sources;
}

async function buildL0GroupSummaryInput(chat, turns, settings, ctx) {
    if (!Array.isArray(turns) || turns.length === 0) return null;
    const validTurns = turns.filter(turn =>
        turn
        && Number.isInteger(turn.idx)
        && turn.msg
        && isAiReplyMessage(turn.msg, settings.includeNativeHidden)
    );
    if (validTurns.length === 0) return null;
    const readPromptText = createPromptTextReader(chat, await loadHostPromptProcessor(ctx), '', settings.includeNativeHidden);

    const userName = ctx.name1 || "User";
    const charName = validTurns.at(-1)?.msg?.name || ctx.name2 || "Character";
    const blocks = [], evidenceTexts = [], archiveRounds = [], sceneSources = [], includedTurns = [];
    for (const turn of validTurns) {
        const roundWindow = turn.window
            || getRoundMessageWindow(chat, turn.idx, settings.includeNativeHidden);
        if (!roundWindow) continue;
        const lines = [], sources = [], roundEvidenceTexts = [], roundSceneSources = [];
        const read = index => {
            const raw = readPromptText(index);
            sources.push(raw);
            const item = chat[index];
            if (isPublicSceneMessage(item)) roundSceneSources.push({ round: turn.round, text: publicEvidenceText(raw, settings), user: item.is_user });
            return cleanMessageText(raw, settings.targetContentTags, settings.customStripTags);
        };
        if (roundWindow.openingMessageIndex >= 0) {
            const openingMsg = chat[roundWindow.openingMessageIndex];
            const openingText = read(roundWindow.openingMessageIndex);
            if (openingText) {
                roundEvidenceTexts.push(openingText);
                lines.push(`【开场白·${openingMsg.name || charName}】：\n${openingText}`);
            }
        }
        for (let index = roundWindow.userMessageIndex; index >= 0 && index < turn.idx; index++) {
            if (!chat[index]?.is_user) continue;
            const userText = read(index);
            if (userText) {
                roundEvidenceTexts.push(userText);
                lines.push(`【${chat[index].name || userName}】：\n${userText}`);
            }
        }
        const aiText = read(turn.idx);
        const aiName = chat[turn.idx].name || charName;
        // A blank reply or a reply consisting only of image-generation markup
        // should advance the cursor without spending a summary request.
        if (!isSubstantiveStoryText(aiText)) continue;
        archiveRounds.push({ round: turn.round, sources, endMessageId: turn.idx, statusAvatar: chat[roundWindow.userMessageIndex]?.name,
            statusText: chat[turn.idx]?.mes });
        includedTurns.push(turn);
        evidenceTexts.push(...roundEvidenceTexts, aiText);
        sceneSources.push(...roundSceneSources);
        if (aiText) {
            lines.push(`【${aiName}】：\n${aiText}`);
        }
        if (lines.length > 0) {
            blocks.push(`【第 ${turn.round} 轮】\n${lines.join("\n\n")}`);
        }
    }
    if (blocks.length === 0) return null;
    const first = includedTurns[0];
    const last = includedTurns.at(-1);
    const firstWindow = first.window || getRoundMessageWindow(chat, first.idx, settings.includeNativeHidden);
    const dialogueText = blocks.join("\n\n");
    return {
        roundNumber: last.round,
        startRound: first.round,
        endRound: last.round,
        sourceFingerprint: recoveryChatSignature(chat.slice(firstWindow?.startMessageId ?? first.idx, last.idx + 1)),
        startMessageId: firstWindow?.startMessageId ?? first.idx,
        endMessageId: last.idx,
        userName,
        playerMode: resolvePlayerMode(currentMemoryReference(ctx)?.playerMode),
        playerNames: resolveWorldMode(settings) !== 'off' || currentMemoryReference(ctx)?.playerMode === 'observer'
            ? playerNamesThrough(chat, userName, last.idx) : undefined,
        charName,
        evidenceTexts, archiveRounds, sceneSources,
        dialogueText,
        hostContext: buildSummaryHostContext(ctx, settings, currentMemoryReference(ctx), dialogueText, charName),
    };
}

// One valid main-response patch can cover several previously unsynced replies.
// Resolve the avatar per reply, including when a chat switched personas mid-batch.
function mainResponseStatuses(chat, turns, settings) {
    const { aiTurns } = getCachedRoundIndex(chat, settings.includeNativeHidden);
    return turns.map(({ idx, round }) => {
        const user = chat[aiTurns[round - 1]?.window.userMessageIndex];
        return { round, endMessageId: idx, statusText: stripStateUpdateMessage(chat[idx]).mes,
            statusAvatar: user?.name, userText: isPublicSceneMessage(user) ? publicEvidenceText(user.mes, settings) : '' };
    });
}

function hasProcessableTurnContent(turn, settings, mode) {
    const message = turn?.msg;
    if (!message || message.is_user) return false;
    const storyText = cleanMessageText(
        stripStateUpdateMessage(message).mes,
        settings.targetContentTags,
        settings.customStripTags,
    );
    if (isSubstantiveStoryText(storyText)) return true;
    // A main-response reply may intentionally contain only the machine state
    // block. It still has work to apply when that block is valid.
    if (mode === 'main_response') {
        try { readMainResponseState(message.mes); return true; } catch (_) { /* no usable state block */ }
    }
    return false;
}

function advanceLiveStateWithoutChanges(memory, turn, sourceFingerprint = '') {
    if (!turn || !Number.isInteger(turn.idx) || !Number.isInteger(turn.round)) return false;
    const cursor = getStateLedgerCursor(memory);
    if (turn.idx <= cursor.endMessageId || turn.round <= cursor.round) return false;
    return recordStateLedger(memory, {
        endMessageId: turn.idx,
        roundNumber: turn.round,
        sourceFingerprint,
    }, memory.stateLedger);
}

async function buildTurnSummaryInput(chat, msgIdx, settings, ctx, precomputedTurn = null) {
    const targetMsg = chat[msgIdx];
    if (!isAiReplyMessage(targetMsg, settings.includeNativeHidden)) return null;
    const roundWindow = precomputedTurn?.window
        || getRoundMessageWindow(chat, msgIdx, settings.includeNativeHidden);
    if (!roundWindow) return null;
    return buildL0GroupSummaryInput(chat, [{
        idx: msgIdx,
        round: roundWindow.roundNumber,
        msg: targetMsg,
        window: roundWindow,
    }], settings, ctx);
}

function replaceL0Entry(memoryData, target, replacement) {
    replaceL0EntryInMemory(memoryData, target, replacement);
}

function refreshLedgerFromLatestL0(memoryData) {
    if (memoryData.stateSync) return;
    const latest = (memoryData.archivePool || [])
        .filter(item => item && item.level === 0)
        .sort((a, b) =>
            numOr(a.endMessageId, parseRoundRange(a.roundRange).end)
            - numOr(b.endMessageId, parseRoundRange(b.roundRange).end)
        )
        .at(-1);
    if (latest) {
        const resolved = resolveStateLedgerAfterEntry(memoryData, latest);
        if (resolved) memoryData.stateLedger = resolved;
    }
}

async function resummarizeRoundInPlace(
    settings,
    ctx,
    chat,
    msgIdx,
    memoryData,
    chatKey,
    epoch,
    signal = null,
    precomputedTurn = null,
    groupTurns = null,
    sourceMemory = memoryData,
) {
    const sourceSignature = recoveryChatSignature(chat.slice(0, msgIdx + 1));
    const turn = Array.isArray(groupTurns) && groupTurns.length > 1
        ? await buildL0GroupSummaryInput(chat, groupTurns, settings, ctx)
        : await buildTurnSummaryInput(chat, msgIdx, settings, ctx, precomputedTurn);
    if (!turn) return true;
    const groupStartMessageId = turn.startMessageId;
    const groupEndMessageId = turn.endMessageId;
    const groupStartRound = turn.startRound ?? turn.roundNumber;
    const groupEndRound = turn.endRound ?? turn.roundNumber;
    const target = (memoryData.archivePool || []).find(item =>
        item?.level === 0
        && numOr(item.endMessageId, parseRoundRange(item.roundRange).end) === groupEndMessageId
    );
    const before = (memoryData.archivePool || [])
        .filter(item => item?.level === 0
            && numOr(item.endMessageId, parseRoundRange(item.roundRange).end) < groupStartMessageId)
        .sort((a, b) =>
            numOr(a.endMessageId, parseRoundRange(a.roundRange).end)
            - numOr(b.endMessageId, parseRoundRange(b.roundRange).end)
        );

    const working = createEmptyMemoryData();
    working.levels = { 0: [] };
    working.archivePool = [];
    const previousEntry = before.at(-1);
    working.stateLedger = clonePlainData(
        (previousEntry ? resolveStateLedgerAfterEntry(memoryData, previousEntry) : null)
        || createEmptyMemoryData().stateLedger
    );
    if (memoryData.stateSync) {
        working.stateSync = clonePlainData(memoryData.stateSync);
        working.stateLedger = clonePlainData(memoryData.stateLedger);
    }
    working.lastProcessedMessageId = groupStartMessageId - 1;
    working.longTermFacts = clonePlainData(memoryData.longTermFacts || { version: 1, revisions: [] });
    working.lastProcessedRound = Math.max(0, groupStartRound - 1);

    const oldState = !memoryData.stateSync && target && target.startMessageId === groupStartMessageId
        ? getStateLedgerAtMessage(sourceMemory, groupEndMessageId) : null;
    const replacement = await summarizeSingleTurn(settings, working, {
        ...turn,
        retainedCharacters: oldState?.endMessageId === groupEndMessageId ? oldState.ledger.characters : undefined,
        placeArchive: before,
        previousL0: target,
        summaryOnly: Boolean(memoryData.stateSync),
        skipNarrativeArchive: true,
        recoverMergeErrors: false,
        memoryAlreadyNormalized: true,
        shouldCommit: () =>
            isCurrentChat(chatKey)
            && epoch === summaryEpoch
            && !signal?.aborted
            && recoveryChatSignature(chat.slice(0, msgIdx + 1)) === sourceSignature
            && sourceMemory === currentMemoryReference()
            && (Array.isArray(groupTurns) && groupTurns.length > 0
                ? groupTurns.every(item => chat[item.idx] === item.msg)
                : (precomputedTurn?.msg
                    ? chat[msgIdx] === precomputedTurn.msg
                    : Boolean(chat[msgIdx]))),
        signal,
    });
    if (!replacement) return false;
    if (replacement.itemConflicts) {
        updateStatusBar('物品归属冲突，已保留原记录，请核对：' + replacement.itemConflicts.join('、'), true);
        delete replacement.itemConflicts;
    }
    delete replacement.mergeStatus;
    // Rebuilding an unchanged range with extraction off keeps its original, still-verifiable notes.
    if (!settings.placeMemory && target?.placeNotes && target.startMessageId === groupStartMessageId
        && target.endMessageId === groupEndMessageId) {
        const retained = normalizePlaceNotes(target.placeNotes, { sourceText: turn.dialogueText });
        if (retained.length) replacement.placeNotes = retained;
    }
    if (target?.startMessageId === groupStartMessageId && target.endMessageId === groupEndMessageId) {
        if (target.narrativeNotes) {
            const retained = normalizeNarrativeNotes(target.narrativeNotes, { sourceText: turn.dialogueText });
            if (retained.length) replacement.narrativeNotes = retained;
        }
        if (!settings.relationshipMemory && target.relationNotes) {
            const retained = normalizeRelationNotes(target.relationNotes, { sourceText: turn.dialogueText });
            if (retained.length) replacement.relationNotes = retained;
        }
        // Historical rebuilding retains reviewed proposals whose original trigger still survives.
        const retained = (target.worldNotes ? normalizeWorldNotes(target.worldNotes, { sourceText: turn.dialogueText }) : [])
            .filter(note => note.kind === 'proposed' || resolveWorldMode(settings) === 'off');
        if (retained.length) replacement.worldNotes = [...retained, ...(replacement.worldNotes || [])];
        if (target.worldDecisions) replacement.worldDecisions = clonePlainData(target.worldDecisions);
    }
    if (memoryData.stateSync) {
        invalidateNarrativeArchiveRange(memoryData.stateSync, groupStartMessageId, groupEndMessageId);
    }
    replaceL0Entry(memoryData, target, replacement);
    memoryData.longTermFacts = working.longTermFacts;
    pruneFactVectors(memoryData);
    refreshLedgerFromLatestL0(memoryData);
    return true;
}

function buildResummarizePlan(turns, groups, chat, settings, memoryData) {
    const requestedGroups = Array.isArray(groups) && groups.length > 0
        ? groups
        : turns.map(turn => [turn]);
    const requestedRanges = requestedGroups
        .map(group => {
            const rounds = (Array.isArray(group) ? group : [])
                .map(turn => Number(turn?.round))
                .filter(Number.isFinite);
            return rounds.length > 0
                ? [Math.min(...rounds), Math.max(...rounds)]
                : null;
        })
        .filter(Boolean);
    const existingL0 = [
        ...(memoryData.archivePool || []),
        ...(memoryData.levels?.[0] || []),
    ].filter(item => item?.level === 0);
    const expandedRanges = expandResummarizeRanges(requestedRanges, existingL0);
    const allTurns = getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns
        .map(({ idx, round, msg, window }) => ({ idx, round, msg, window }));
    const resummarizeGroups = expandedRanges
        .map(range => allTurns.filter(turn => turn.round >= range.start && turn.round <= range.end))
        .filter(group => group.length > 0);
    if (resummarizeGroups.length === 0) return null;
    const resummarizeTurns = resummarizeGroups.flat();
    return {
        resummarizeGroups,
        resummarizeTurns,
        fromRound: resummarizeTurns[0].round,
        toRound: resummarizeTurns.at(-1).round,
    };
}

async function regenerateStoryRange(working, plan, task, valid, ctx, memoryData, epoch) {
    const { resummarizeGroups } = plan;
    const { signal } = task.controller;
    const chat = ctx.chat;
    const chatKey = getChatKey(ctx);
    for (const [i, group] of resummarizeGroups.entries()) {
        if (isSummaryTaskCancelled(task) || !valid() || group.some(turn => chat[turn.idx] !== turn.msg)) return false;
        const firstRound = group[0].round;
        const lastRound = group.at(-1).round;
        const roundRange = firstRound === lastRound ? String(lastRound) : `${firstRound}-${lastRound}`;
        updateSummaryTask(task, { current: i + 1, roundNumber: lastRound, detail: `正在重新总结第 ${roundRange} 轮` });
        const ok = await resummarizeRoundInPlace(
            getSettings(), ctx, chat, group.at(-1).idx, working, chatKey, epoch, signal,
            group.length === 1 ? group[0] : null, group.length > 1 ? group : null, memoryData,
        );
        if (!ok) return false;
        invalidateDerivedSummariesInRange(working, firstRound, lastRound);
    }
    if (isSummaryTaskCancelled(task) || !valid()) return false;
    updateSummaryTask(task, { detail: "正在重建高层剧情摘要", canCancel: true });
    if (!await rebuildMemoryHierarchy(getSettings(), working, valid, { signal })) return false;
    normalizeMemoryData(working);
    working.lastSummaryError = null;
    working.lastMergeError = null;
    return true;
}

function runStoryResummarize(turns, {
    button = null,
    requireConfirm = true,
    title = "重新总结",
    groups = null,
} = {}) {
    if (isBackfilling) {
        updateStatusBar("⏸️ 历史扫描进行中，请等待扫描完成后再重新总结", true);
        return null;
    }
    const chatKey = getChatKey();
    if (activeSummaryChats.has(chatKey) || pendingHierarchyEdits.has(chatKey)) {
        updateStatusBar("⏳ 当前存档正在总结，请稍后再试", true);
        return null;
    }
    const memoryData = getChatMemory();
    const plan = turns?.length && buildResummarizePlan(turns, groups, getSTContext().chat || [], getSettings(), memoryData);
    if (!plan) {
        updateStatusBar("⚠️ 没有可重新总结的剧情轮次", true);
        return null;
    }
    const { resummarizeGroups, resummarizeTurns, fromRound, toRound } = plan;
    if (requireConfirm && !confirm(
        `将重新总结第 ${fromRound}-${toRound} 轮，共 ${resummarizeTurns.length} 轮，生成 ${resummarizeGroups.length} 条 L0。\n` +
        "会调用独立总结 API，并重建受影响的高层摘要。确定继续吗？"
    )) return null;
    return runStoryResummaryTask(memoryData, plan, title, button);
}

// 单条和范围共用停止、恢复点及保存重试，只有范围操作能重建层级。
function runStoryResummaryTask(memoryData, plan, title, button) {
    const { entry, resummarizeTurns, fromRound, toRound } = plan;
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const chat = ctx.chat || [];
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const label = entry ? title : `重新总结第 ${fromRound}-${toRound} 轮`;
    const stageCheckpoint = prepareRecoveryCheckpoint(label, memoryData);
    if (!stageCheckpoint) return null;
    const before = clonePlainData(memoryData);
    const recoveryBefore = captureRecoveryMetadata(metadata);
    let checkpoint = null;
    const working = clonePlainData(before);
    const saveKey = getStateSaveKey(ctx);
    const epoch = summaryEpoch;
    const endMessageId = Math.max(before.lastProcessedMessageId, getStateLedgerCursor(before).endMessageId,
        resummarizeTurns?.at(-1)?.idx ?? chat.length - 1);
    const signature = recoveryChatSignature(chat.slice(0, endMessageId + 1));
    const isActive = captureChatSaveIdentity(ctx, metadata);
    const valid = () => isActive() && epoch === summaryEpoch
        && recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature;
    if (!entry) {
        storyViewRange = null;
        storyPage = 0;
        renderStoryTimeline();
    }
    if (button) button.disabled = true;
    const summaryChatToken = markSummaryChat(chatKey);
    updateFloatingWidgetUI();
    let task = null;
    let saved = false;
    const job = enqueueBackgroundSummary(async () => {
        task = await acquireSummaryTask({ label: title, total: plan.resummarizeGroups?.length ?? 1, canCancel: true }, valid);
        if (!task) return;
        task.skipFactVectorSync = Boolean(entry);
        const signal = task.controller.signal;
        try {
            if (entry) {
                updateSummaryTask(task, { current: 1, roundNumber: toRound, detail: `正在${title}，其他摘要保持不变` });
                await regenerateStoryEntry(working, plan, ctx, signal, valid);
            } else if (!await regenerateStoryRange(working, plan, task, valid, ctx, memoryData, epoch)) {
                throw new Error("高层重建未完成");
            }
        } catch (error) {
            if (!isActive()) return;
            const cancelled = signal.aborted || error?.name === "AbortError";
            updateStatusBar(cancelled
                ? "⏸️ 已停止重新总结，原记忆已保留"
                : "❌ 重新总结未完成，原记忆已保留：" + memoryOperationError(error), !cancelled);
            return;
        }
        if (!valid() || isSummaryTaskCancelled(task)) return;
        if (buildMemoryUpdateBaseline(memoryData) !== buildMemoryUpdateBaseline(before)) {
            updateStatusBar("⚠️ 当前记忆已变化，生成结果未覆盖当前存档", true);
            return;
        }
        checkpoint = stageCheckpoint();
        if (!checkpoint) return;
        const recoveryDraft = captureRecoveryMetadata(metadata);
        const draft = clonePlainData(working);
        overwriteMemoryData(memoryData, draft);
        try {
            await saveChatMemory({ syncFactVectors: !entry });
            saved = true;
        } catch (error) {
            if (metadata.tiandao_memory === memoryData && buildMemoryUpdateBaseline(memoryData) === buildMemoryUpdateBaseline(draft)) {
                overwriteMemoryData(memoryData, before);
                const sourceMatches = recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature;
                if (sourceMatches || !matchesMemoryOperation(chatKey, metadata)) {
                    retainPendingSummarySave(saveKey, memoryData, { before, draft, signature, endMessageId,
                        ...(entry ? { kind: 'entry', level: entry.level } : {}),
                        roundNumber: toRound, roundRange: fromRound === toRound ? String(toRound) : `${fromRound}-${toRound}`,
                        recoveryBefore, recoveryDraft });
                    if (!entry) memoryData.lastSummaryError = { message: "摘要已生成，等待重试保存：" + String(error.message || error), roundNumber: toRound, at: Date.now() };
                }
            }
            checkpoint.rollback();
            if (matchesMemoryOperation(chatKey, metadata)) updateStatusBar("❌ 摘要已生成但保存未确认；请重试保存，不会重新调用 API", true);
            return;
        }
        if (!valid()) return;
        if (entry) {
            await reportSavedMemoryChange(valid, checkpoint, `已${title}，其他摘要保持不变`, { renderTimeline: true });
            return;
        }
        let previewError = null;
        try { await refreshPromptInjection(); } catch (error) { previewError = error; }
        if (!valid()) return;
        updateFloatingWidgetUI();
        renderStoryTimeline();
        runRawVectorSync(chat, memoryData, {
            minMessageIndex: resummarizeTurns[0].window.startMessageId,
            maxMessageIndex: resummarizeTurns.at(-1).idx,
        });
        updateStatusBar((previewError ? "⚠️ " : "✅ ") + `已重新总结第 ${fromRound}-${toRound} 轮`
            + (previewError ? "；存档已保存，但预览刷新失败" : ""), Boolean(previewError));
    }, title);
    job.finally(() => {
        if (!saved) checkpoint?.rollback();
        unmarkSummaryChat(chatKey, summaryChatToken);
        if (button) button.disabled = false;
        if (task) finishSummaryTask(task);
        updateFloatingWidgetUI();
    });
    return job;
}

function bindGenerationHistory(core, fullChat, ctx = getSTContext()) {
    const setup = generationSetup;
    const canUseTools = Boolean(ctx.isToolCallingSupported?.());
    const current = setup && setup.key === getStateSaveKey(ctx) && setup.loadEpoch === chatLoadEpoch;
    let sources = current ? [...setup.sourceMessages, ...fullChat.slice(setup.sourceLength)
        .filter(message => message && (!message.is_system || (canUseTools && Array.isArray(message.extra?.tool_invocations))))] : null;
    if (sources) {
        const live = fullChat.filter(message => message && (!message.is_system || (canUseTools && Array.isArray(message.extra?.tool_invocations))));
        if (setup.type === "swipe") live.pop();
        const indexedLength = core.reduce((length, message) => Number.isInteger(message.index) ? Math.max(length, message.index + 1) : length, 0);
        if (indexedLength === live.length && indexedLength !== sources.length) sources = live;
    }
    return bindCoreHistory(core, fullChat, canUseTools, sources);
}

globalThis.tiandaoMemoryInterceptor = async function (chat, contextSize, abort, type) {
    const ctx = getSTContext();
    const chatKey = getChatKey();
    try {
        clearDryRunPrompts(ctx);
        if (generationSetup && (generationSetup.stale || generationSetup.loadEpoch !== chatLoadEpoch
            || generationSetup.epoch !== summaryEpoch || generationSetup.key !== getStateSaveKey(ctx))) {
            throw new Error("聊天或原文在生成准备期间已变化，已停止过期生成");
        }
        const settings = getSettings();
        ctx.setExtensionPrompt?.(PROMPT_KEY, "", 1, 0, false, 0);
        const fullChat = ctx.chat || [];
        if (!Array.isArray(chat) || chat === fullChat) throw new Error("酒馆未提供独立的生成聊天副本，已停止以保护原始聊天记录");
        const bound = bindGenerationHistory(chat, fullChat, ctx);
        const sanitized = new Map();
        for (const item of bound) {
            const message = stripStateUpdateMessage(item.message, fullChat[item.sourceIndex]);
            sanitized.set(item.message, message);
            item.message = message;
        }
        // Filter before retrieval as well as history replacement, even while memory is paused.
        for (let i = 0; i < chat.length; i++) chat[i] = sanitized.get(chat[i]) || stripStateUpdateMessage(chat[i]);
        if (!settings.enabled || String(type || "") === "quiet") return;
        if (settings.summarizeTiming === "on_next_send" && shouldSettleBeforeGeneration(type)) {
            schedulePendingTurnsBeforeGeneration(fullChat, type);
        }
        const plan = await refreshPromptInjection("", { coreChat: chat, bound, generationType: type, contextSize });
        if (!plan || !isCurrentChat(chatKey)) {
            abort?.(true);
            return;
        }
        // Mutate only the ephemeral coreChat consumed by the native chatHistory block.
        chat.length = 0;
        for (const message of plan.messages) chat.push(message);
    } catch (error) {
        abort?.(true);
        if (isCurrentChat(chatKey)) updateStatusBar("❌ 聊天记录替换失败，已停止本次生成：" + String(error?.message || error), true);
        console.warn("[溯微] History replacement failed:", error?.name || "unknown");
    }
};

// A loaded snapshot or a confirmed save grants hiding eligibility; in-flight drafts do not.
function planningMemoryEntryKey(item) {
    return `${item?.id ?? ""}\0${item?.roundRange ?? ""}\0${item?.startMessageId ?? ""}\0${item?.endMessageId ?? ""}\0${item?.text ?? ""}`;
}

function sameFarHistory(left, right) {
    if (left === right) return true;
    if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
    return left.text === right.text
        && left.earliestRound === right.earliestRound
        && left.latestRound === right.latestRound
        && left.updatedAt === right.updatedAt
        && JSON.stringify(left.segments || []) === JSON.stringify(right.segments || []);
}

function getPlanningMemory(ctx, memory) {
    memory = pendingTodoEdits.get(memory) || memory;
    const saved = confirmedMemories.get(ctx.chatMetadata || window.chat_metadata);
    if (!saved) return memory;
    const archive = new Map((saved.archivePool || []).map(item => [planningMemoryEntryKey(item), item]));
    const levels = {};
    for (let level = 0; level <= 3; level++) {
        const signatures = new Set((saved.levels?.[level] || []).map(planningMemoryEntryKey));
        levels[level] = (memory.levels?.[level] || []).filter(item => signatures.has(planningMemoryEntryKey(item)));
    }
    const planning = { ...memory, longTermFacts: saved.longTermFacts || { version: 1, revisions: [] },
        factVectors: memory.factVectors || [],
        stateSync: saved.stateSync || null,
        archivePool: (memory.archivePool || []).flatMap(item => {
            const confirmed = archive.get(planningMemoryEntryKey(item));
            if (!confirmed) return [];
            return [{ ...item, archiveProcessed: confirmed.archiveProcessed, archiveIssues: confirmed.archiveIssues,
                characterEvents: confirmed.characterEvents, placeNotes: confirmed.placeNotes, relationNotes: confirmed.relationNotes,
                narrativeNotes: confirmed.narrativeNotes, worldNotes: confirmed.worldNotes, worldDecisions: confirmed.worldDecisions }];
        }), levels,
        farHistory: sameFarHistory(saved.farHistory, memory.farHistory) ? memory.farHistory : {} };
    return planning;
}

function updateVisibilityDom(chat, changes, rollback = false) {
    const visualChanges = changes.filter(change => Boolean(rollback ? change.after.is_system : change.before.is_system) !== Boolean(change.message.is_system));
    if (!visualChanges.length) return;
    for (const change of visualChanges) {
        if (chat[change.index] !== change.message) continue;
        document.querySelector?.('.mes[mesid="' + change.index + '"]')?.setAttribute("is_system", String(Boolean(change.message.is_system)));
    }
    try { getSTContext().swipe?.refresh?.(); } catch (_) { /* Optional in older hosts. */ }
}

function visibilityMatchesExpected(chat, expected) {
    if (!Array.isArray(chat) || !Array.isArray(expected) || chat.length !== expected.length) return false;
    for (let i = 0; i < chat.length; i++) {
        const message = chat[i];
        const snap = expected[i];
        if (!message || !snap) return false;
        if (Boolean(message.is_system) !== snap.is_system
            || message.extra?.tiandao_hidden !== snap.tiandao_hidden
            || message.extra?.suwei_auto_hide_opt_out !== snap.suwei_auto_hide_opt_out
            || message.swipe_id !== snap.swipe_id
            || buildChatMessageFingerprint([message])[0] !== snap.fingerprint) {
            return false;
        }
    }
    return true;
}

function queueVisibilitySave(ctx, changes) {
    const key = getStateSaveKey(ctx), chat = ctx.chat;
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = captureChatSaveIdentity(ctx, metadata);
    const expected = chat.map(visibilitySnapshot);
    const prior = pendingVisibilitySaves.get(key);
    if (prior?.isActive()) {
        const merged = new Map(prior.changes.filter(change => chat[change.index] === change.message).map(change => [change.message, change]));
        for (const change of changes) {
            const previous = merged.get(change.message);
            merged.set(change.message, previous ? { ...change, before: previous.before } : change);
        }
        changes = [...merged.values()].sort((left, right) => left.index - right.index);
    }
    const priorUnchanged = Boolean(prior && visibilityMatchesExpected(chat, prior.expected));
    const job = { changes, expected, isActive, status: "pending" };
    pendingVisibilitySaves.set(key, job);
    const valid = () => pendingVisibilitySaves.get(key) === job && isActive()
        && visibilityMatchesExpected(chat, expected);
    visibilitySaveQueue = visibilitySaveQueue.then(() => queueChatMetadataSave(ctx, metadata, async () => {
        if (!valid()) return;
        const saved = confirmedMemories.get(metadata);
        if (getPendingSummarySave(ctx) || (saved
            && buildMemoryUpdateBaseline(metadata.tiandao_memory) !== buildMemoryUpdateBaseline(saved))) {
            job.status = CHAT_PERSISTENCE_STATUS.unknown;
            return;
        }
        let hideRange = ctx.hideChatMessageRange;
        if (typeof hideRange !== "function" && typeof window !== "undefined") {
            hostVisibilityModule ||= import("../../../../scripts/chats.js").catch(() => null);
            const module = await hostVisibilityModule;
            if (!valid()) return;
            hideRange = module?.hideChatMessageRange;
        }
        const ranges = visibilityRanges(changes);
        const saver = typeof hideRange === "function" && ranges.length ? async () => {
            for (const range of ranges) {
                if (!valid()) return false;
                await hideRange.call(ctx, range.start, range.end, !range.hide);
                if (!valid()) return false;
            }
        } : typeof ctx.saveChat === "function" ? () => ctx.saveChat() : null;
        // A transient readback failure must be retryable without writing the same chat again.
        let result = priorUnchanged
            ? await readPersistedMessageVisibility(ctx, expected, globalThis.fetch, null, valid) : null;
        if (!valid()) return;
        if (!result || result.status === CHAT_PERSISTENCE_STATUS.failed) {
            result = await saveAndVerifyChatMessages(ctx, expected, saver, globalThis.fetch, valid);
        }
        if (!isActive() || pendingVisibilitySaves.get(key) !== job) return;
        job.status = result.status;
        if (result.status === CHAT_PERSISTENCE_STATUS.confirmed) pendingVisibilitySaves.delete(key);
        else {
            if (result.status === CHAT_PERSISTENCE_STATUS.failed && valid()) {
                rollbackNativeVisibility(chat, changes, { newlyHiddenOnly: true });
                updateVisibilityDom(chat, changes, true);
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
            }
            updateStatusBar("⚠️ 隐藏状态" + (result.status === CHAT_PERSISTENCE_STATUS.unknown ? "保存未确认：" : "保存失败：") + result.reason, true);
        }
    })).catch(error => {
        if (isActive()) updateStatusBar("⚠️ 隐藏状态保存未确认：" + String(error?.message || error), true);
    });
}

// Apply synchronously so native coreChat filtering always sees safe raw floors.
function syncHiddenMessagesState({ generationType = "", restoreOnly = false } = {}) {
    const ctx = getSTContext(), chat = ctx.chat || [], settings = getSettings();
    const memory = getChatMemory();
    const canUseTools = Boolean(ctx.isToolCallingSupported?.());
    const visible = chat.map((message, index) => ({ message, index }))
        .filter(({ message }) => message && (!message.is_system || message.extra?.tiandao_hidden
            || (canUseTools && Array.isArray(message.extra?.tool_invocations))));
    if (generationType === "swipe") visible.pop();
    const generationEnd = visible.at(-1)?.index ?? -1;
    const plan = buildHistoryCoverage(getPlanningMemory(ctx, memory), chat, settings, {
        roundIndex: getCachedRoundIndex(chat, settings.includeNativeHidden), generationEnd, canUseTools,
    });
    const supported = typeof ctx.saveChat === "function" || typeof ctx.hideChatMessageRange === "function";
    const enabled = settings.enabled && settings.autoHideOldMessages && !restoreOnly && supported && isActiveChatContext(ctx);
    const result = reconcileNativeVisibility(chat, plan.hiddenIndexes, enabled);
    if (result.changes.length) {
        invalidateRoundIndexCache(chat);
        refreshChatFingerprint(chat);
        updateVisibilityDom(chat, result.changes);
        queueVisibilitySave(ctx, result.changes);
    } else {
        const pending = pendingVisibilitySaves.get(getStateSaveKey(ctx));
        if (pending && (pending.status === CHAT_PERSISTENCE_STATUS.unknown || !pending.isActive()
            || !visibilityMatchesExpected(chat, pending.expected))) queueVisibilitySave(ctx, []);
    }
    return result.restored;
}

function scheduleRestoredSwipePreview() {
    clearTimeout(swipePreviewTimer);
    const epoch = chatLoadEpoch, key = getStateSaveKey(getSTContext());
    const refresh = () => {
        if (epoch !== chatLoadEpoch || key !== getStateSaveKey(getSTContext())) return;
        const state = getSTContext().swipe?.state?.();
        if ((state && state !== "none" && state !== "editing") || document.body?.dataset?.swiping) {
            swipePreviewTimer = setTimeout(refresh, 30);
            return;
        }
        swipePreviewTimer = null;
        const chat = getSTContext().chat || [];
        invalidateRoundIndexCache(chat);
        syncHiddenMessagesState();
        refreshPromptInjection("", { allowNetwork: false }).catch(() => {});
    };
    swipePreviewTimer = setTimeout(refresh, 0);
}

/**
 * 仅为本次已确认归档的区间建索引；旧历史由数据页显式补齐。
 */
let rawVectorSyncBusy = false;
let rawVectorSyncCompletion = Promise.resolve();
const rawVectorSyncQueue = [];
const pendingVectorSaves = new WeakSet();

function vectorSettingsSignature(settings = getSettings()) {
    return JSON.stringify([settings.enabled, settings.enableRetrieval, settings.vectorRawMemory, settings.longTermMemory,
        settings.autoHideOldMessages, settings.useEmbeddingApi, settings.embeddingApiUrl, settings.embeddingApiKey,
        settings.embeddingModel, settings.includeNativeHidden, settings.targetContentTags, settings.customStripTags]);
}

async function saveVectorIndexes(memory) {
    pendingVectorSaves.add(memory);
    const ctx = getSTContext(), metadata = ctx.chatMetadata || window.chat_metadata;
    const raw = memory.rawVectors, facts = memory.factVectors;
    await queueChatMetadataSave(ctx, metadata, async isCurrent => {
        const saved = confirmedMemories.get(metadata);
        if (metadata?.tiandao_memory !== memory || getPendingSummarySave(ctx)
            || (saved && buildMemoryUpdateBaseline(memory) !== buildMemoryUpdateBaseline(saved))) {
            throw new Error('有记忆修改尚未确认保存，索引已保留待重试');
        }
        await persistChatMemory(ctx, metadata, isCurrent, false);
    });
    if (memory.rawVectors === raw && memory.factVectors === facts) pendingVectorSaves.delete(memory);
}

async function runRawVectorSync(chat, memoryData, { minMessageIndex = 0, maxMessageIndex = memoryData?.lastProcessedMessageId, maxMessages = 24 } = {}) {
    const settings = getSettings(), ctx = getSTContext();
    if (!settings.enabled || !settings.enableRetrieval || !settings.autoHideOldMessages || !rawVectorMemoryActive(settings)
        || !Array.isArray(chat) || !memoryData || !isActiveChatContext(ctx)) return;
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const epoch = summaryEpoch, signature = vectorSettingsSignature(settings);
    const canCommit = () => isActive() && epoch === summaryEpoch && currentMemoryReference(ctx) === memoryData
        && !getPendingSummarySave(ctx) && signature === vectorSettingsSignature();
    rawVectorSyncQueue.push({ chat, memoryData, settings, ctx, minMessageIndex, maxMessageIndex, maxMessages, canCommit });
    if (rawVectorSyncBusy) return rawVectorSyncCompletion;
    rawVectorSyncBusy = true;
    let finishSync;
    rawVectorSyncCompletion = new Promise(resolve => { finishSync = resolve; });
    try {
        while (rawVectorSyncQueue.length) {
            const job = rawVectorSyncQueue.shift();
            if (!job.canCommit()) continue;
            try {
                const readText = createPromptTextReader(job.chat, await loadHostPromptProcessor(job.ctx), '', job.settings.includeNativeHidden);
                let count;
                do {
                    count = await embedArchivedRawVectors(job.settings, job.memoryData, job.chat, {
                        minMessageIndex: job.minMessageIndex, maxMessageIndex: job.maxMessageIndex, maxMessages: job.maxMessages,
                        readText, canCommit: job.canCommit,
                        onBatch: async () => {
                            if (!job.canCommit()) return;
                            await saveVectorIndexes(job.memoryData);
                            updateFloatingWidgetUI();
                        },
                    });
                } while (count >= job.maxMessages && job.canCommit());
            } catch (error) {
                if (error?.name !== 'AbortError') console.warn('[溯微] 原文索引同步未完成:', error?.name || 'unknown');
                if (job.canCommit() && pendingVectorSaves.has(job.memoryData)) {
                    updateStatusBar('原文索引已生成，但保存未确认；请在数据页重试保存索引', true);
                }
            }
        }
    } finally {
        rawVectorSyncBusy = false;
        finishSync();
        updateFloatingWidgetUI();
    }
}

async function runVectorBackfill(kind) {
    flushSettingInputs();
    const ctx = getSTContext(), settings = getSettings(), memory = getChatMemory(), chat = ctx.chat || [];
    if (!isActiveChatContext(ctx) || memoryOperationBusy() || rawVectorSyncBusy || factVectorSync || isHostGenerating(ctx)) {
        updateStatusBar('请等待当前记忆任务或回复结束后再补齐索引', true);
        return;
    }
    if (!settings.enabled || !settings.useEmbeddingApi || !String(settings.embeddingApiUrl || '').trim()
        || !String(settings.embeddingApiKey || '').trim()) {
        updateStatusBar('请先在 API 页启用并配置 Embedding', true);
        return;
    }
    if (kind === 'raw' ? !settings.enableRetrieval || !settings.vectorRawMemory : !settings.longTermMemory) {
        updateStatusBar(kind === 'raw' ? '请先在运行页选择原文片段召回' : '请先在运行页启用长期事实', true);
        return;
    }
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const epoch = summaryEpoch, signature = vectorSettingsSignature(settings);
    const isCurrent = () => isActive() && currentMemoryReference(ctx) === memory && epoch === summaryEpoch
        && signature === vectorSettingsSignature();
    let task;
    let completed = 0;
    const label = kind === 'raw' ? '原文' : '事实';
    try {
        const readText = kind === 'raw'
            ? createPromptTextReader(chat, await loadHostPromptProcessor(ctx), '', settings.includeNativeHidden) : null;
        if (!isCurrent()) return;
        if (pendingVectorSaves.has(memory)) await saveVectorIndexes(memory);
        const stats = kind === 'raw' ? getRawVectorStats(settings, memory, chat, { readText }) : getFactVectorStats(settings, memory);
        const needed = stats.pending + stats.stale;
        if (!needed) {
            updateStatusBar(`${label}索引已是当前配置，无需补齐`);
            return;
        }
        if (!confirm(`为当前聊天补齐或重建 ${needed} 条${label}索引？\n会将${kind === 'raw' ? '按正文规则过滤后的已归档消息' : '公开长期事实'}发送给 Embedding API，可能产生费用。\n已完成批次会逐批保存，可随时停止。`)) return;
        if (!isCurrent() || memoryOperationBusy() || rawVectorSyncBusy || factVectorSync) return;
        task = await acquireSummaryTask({ label: `补齐${label}索引`, total: needed, canCancel: true }, isCurrent);
        if (!task) return;
        task.skipFactVectorSync = true;
        const signal = task.controller.signal;
        const canCommit = () => isCurrent() && !signal.aborted && !getPendingSummarySave(ctx);
        const afterBatch = async count => {
            completed += count;
            updateSummaryTask(task, { current: completed, detail: `已建立 ${completed} 条${label}索引，正在保存…` });
            await saveVectorIndexes(memory);
            updateFloatingWidgetUI();
        };
        while (canCommit()) {
            let count;
            if (kind === 'raw') {
                count = await embedArchivedRawVectors(settings, memory, chat, { signal, maxMessages: 24, readText, canCommit, onBatch: afterBatch });
            } else {
                const draft = clonePlainData(getPlanningMemory(ctx, memory));
                count = await embedLongTermFactVectors(settings, draft, { signal, maxFacts: 24, canCommit });
                if (!canCommit()) break;
                if (count) {
                    memory.factVectors = draft.factVectors;
                    pruneFactVectors(memory);
                    await afterBatch(count);
                }
            }
            if (!count) break;
        }
        if (!isActive() || currentMemoryReference(ctx) !== memory) return;
        const remaining = kind === 'raw' ? getRawVectorStats(settings, memory, chat, { readText }) : getFactVectorStats(settings, memory);
        const unfinished = remaining.pending + remaining.stale;
        updateStatusBar(signal.aborted || !isCurrent()
            ? `${label}索引任务已停止，已保存 ${completed} 条`
            : unfinished ? `已保存 ${completed} 条${label}索引，尚余 ${unfinished} 条；请检查接口后再次补齐`
                : `${label}索引已补齐，本次保存 ${completed} 条`, Boolean(unfinished && !signal.aborted));
    } catch (error) {
        if (!isActive() || currentMemoryReference(ctx) !== memory) return;
        if (error?.name === 'AbortError') updateStatusBar(`${label}索引任务已停止，已保存 ${completed} 条`);
        else updateStatusBar(pendingVectorSaves.has(memory)
            ? `${label}索引已生成，但保存未确认；请在数据页重试保存索引`
            : `${label}索引未完成：${String(error?.message || error)}`, true);
    } finally {
        if (task) finishSummaryTask(task);
        updateFloatingWidgetUI();
    }
}

async function runRawVectorBackfill() {
    return runVectorBackfill('raw');
}

async function retryVectorIndexSave() {
    const memory = getChatMemory();
    if (!pendingVectorSaves.has(memory) || memoryOperationBusy()) return;
    try {
        await saveVectorIndexes(memory);
        updateStatusBar('索引已保存');
    } catch (_) {
        updateStatusBar('索引保存仍未确认，请稍后重试', true);
    }
    updateFloatingWidgetUI();
}

/**
 * 总结指定的一问一答轮次
 */
/** State work shares the summary queue, but never advances the narrative archive cursor. */
function enqueueLiveStateUpdates(chat, upToIndex, options = {}) {
    const ctx = options.ctx || getSTContext();
    const chatKey = options.chatKey || getChatKey();
    const epoch = options.epoch ?? summaryEpoch;
    const mode = resolveStateUpdateMode(getSettings());
    if (mode === "with_summary" || !getSettings().enabled || !isActiveChatContext(ctx)) return null;
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const saveKey = getStateSaveKey(ctx);
    return enqueueBackgroundSummary(async () => {
        const valid = () => {
            const current = getSTContext();
            return epoch === summaryEpoch && getSettings().enabled && resolveStateUpdateMode(getSettings()) === mode
                && getStateSaveKey(current) === saveKey && current.chat === chat
                && (current.chatMetadata || window.chat_metadata) === metadata;
        };
        if (!valid() || recoveryBusy || (isBackfilling && activeBackfillChatKey === chatKey)) return;
        if (getPendingSummarySave(ctx) && !await retryPendingSummarySave()) return;
        if (!valid()) return;
        const memory = getChatMemory();
        const settings = getSettings();
        const sync = ensureLiveStateStorage(memory);
        const latest = sync.entries.at(-1) || sync.base;
        const fingerprint = buildChatMessageFingerprint([chat[upToIndex]])[0];
        if (latest.endMessageId === upToIndex && latest.sourceFingerprint && latest.sourceFingerprint !== fingerprint) {
            const window = getRoundMessageWindow(chat, upToIndex, getSettings().includeNativeHidden);
            if (window) rollbackMemoryFromMessageIndex(memory, window.startMessageId, { skipNormalize: true });
        }
        let cursor = getStateLedgerCursor(memory);
        let pending = collectPendingAiTurns(chat, cursor.endMessageId, upToIndex, getSettings().includeNativeHidden);
        if (!pending.length) return;
        const processablePending = pending.filter(turn => hasProcessableTurnContent(turn, settings, mode));
        if (!processablePending.length) {
            const skipped = pending.at(-1);
            if (advanceLiveStateWithoutChanges(memory, skipped, buildChatMessageFingerprint([chat[skipped.idx]])[0])) {
                await saveChatMemory();
                if (valid()) updateStatusBar("✅ 第 " + skipped.round + " 轮无正文变化，已跳过状态整理");
            }
            return;
        }
        // A trailing blank/image-only reply must not make a valid earlier state
        // update fail because the main-response block is absent from that reply.
        let trailingSkipped = pending.filter(turn => turn.idx > processablePending.at(-1).idx);
        pending = processablePending;
        const task = await acquireSummaryTask({ label: mode === "independent" ? "逐轮同步状态" : "读取正文状态", total: 1, canCancel: true }, valid);
        if (!task) return;
        const signal = task.controller.signal;
        let before = null, sourceSignature = '', target = pending.at(-1), saving = false, stateChatToken = null, archiveSource = null;
        try {
            // When both are due after a reply, one normal summary request returns story and state.
            if (mode === "independent" && options.allowSummary !== false && settings.autoSummarizePerTurn
                && settings.l0MergeMode !== "manual" && settings.summarizeTiming === "after_reply") {
                const groups = groupAiTurnsForL0(collectPendingAiTurns(chat, memory.lastProcessedMessageId, upToIndex, settings.includeNativeHidden), resolveL0RoundsPerSummary(settings), true);
                for (const group of groups) {
                    if (!valid() || signal.aborted) return;
                    const result = await processSingleAiTurn(group.at(-1).idx, false, { ctx, chat, chatKey, epoch, memoryData: memory, summaryTask: task, groupTurns: group });
                    if (!result || result.mergeFailed) return;
                }
            }
            if (!valid() || signal.aborted || currentMemoryReference() !== memory) return;
            cursor = getStateLedgerCursor(memory);
            pending = collectPendingAiTurns(chat, cursor.endMessageId, upToIndex, settings.includeNativeHidden);
            if (!pending.length) return;
            const afterSummaryProcessable = pending.filter(turn => hasProcessableTurnContent(turn, settings, mode));
            if (!afterSummaryProcessable.length) {
                const skipped = pending.at(-1);
                if (advanceLiveStateWithoutChanges(memory, skipped, buildChatMessageFingerprint([chat[skipped.idx]])[0])) {
                    await saveChatMemory();
                    if (valid()) updateStatusBar("✅ 第 " + skipped.round + " 轮无正文变化，已跳过状态整理");
                }
                return;
            }
            trailingSkipped = pending.filter(turn => turn.idx > afterSummaryProcessable.at(-1).idx);
            pending = afterSummaryProcessable;
            target = pending.at(-1);
            sourceSignature = recoveryChatSignature(chat.slice(0, target.idx + 1));
            stateChatToken = markSummaryChat(chatKey);
            let next;
            const priorArchive = getArchiveReadView(memory, cursor.endMessageId);
            const allowWorldSimulation = target.idx === getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns.at(-1)?.idx
                && upToIndex === chat.length - 1;
            const registeredFactions = [...new Set(priorArchive.flatMap(entry => entry.narrativeNotes || [])
                .filter(note => note.kind === 'faction' && note.visibility === 'public').map(note => note.name))];
            if (mode === "main_response") {
                const payload = readMainResponseState(chat[target.idx]?.mes);
                if (payload.baseRound !== cursor.round) throw Error("正文状态的基准轮次与当前快照不匹配，保留原状态；不自动调用独立 API");
                const baseTurn = payload.baseRound === 0 ? null : getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns.find(turn => turn.round === payload.baseRound);
                const baseIndex = payload.baseRound === 0 ? -1 : baseTurn?.idx;
                if (!Number.isInteger(baseIndex) || baseIndex >= target.idx) throw Error("正文状态的基准轮次超出当前回复，未应用");
                const base = getStateLedgerAtMessage(memory, baseIndex);
                if (base.round !== payload.baseRound) throw Error("找不到正文状态对应的基准快照，未应用；不自动调用独立 API");
                const raw = chat.slice(baseIndex + 1, target.idx + 1)
                    .filter(message => message && !message.is_system && !message.extra?.tool_invocations)
                    .map(message => stripStateUpdateMessage(message).mes);
                const evidence = buildEvidenceView(raw, settings);
                const stateOptions = {
                    statusRounds: mainResponseStatuses(chat, pending, settings),
                    playerMode: memory.playerMode, playerNames: playerNamesThrough(chat, ctx.name1, target.idx),
                    primaryName: ctx.name1, sceneMemory: settings.sceneMemory, relationshipMemory: settings.relationshipMemory,
                    priorArchive, startMessageId: baseIndex + 1,
                    placeMemory: settings.placeMemory, narrativeMemory: settings.narrativeMemory,
                    sceneSources: publicSceneSources(chat, baseIndex + 1, pending, settings),
                };
                next = applyStateChanges(base.ledger, payload, target.round, evidence.sources, stateOptions);
                const perspective = playerContext(stateOptions, evidence.sources, target.round);
                const startRound = pending[0].round, endRound = target.round;
                archiveSource = buildLiveArchiveSource(payload, settings, { sourceText: evidence.text, publicText: evidence.publicText,
                    characters: next.characters, blocked: readerFilter(perspective, next.characters),
                    userName: perspective.hasObserver ? [...perspective.participants.keys()] : stateOptions.playerNames,
                    startMessageId: cursor.endMessageId + 1, endMessageId: target.idx,
                    roundRange: startRound === endRound ? String(endRound) : `${startRound}-${endRound}`,
                    signature: recoveryChatSignature(chat.slice(baseIndex + 1, target.idx + 1)),
                    allowWorldSimulation,
                    factions: registeredFactions, storyTime: next.time });
            } else {
                const input = await buildL0GroupSummaryInput(chat, pending, settings, ctx);
                if (!input) return;
                const extraction = await extractStateChanges(settings, memory.stateLedger, { ...input, roundNumber: target.round }, {
                    baseRound: cursor.round, signal, includeArchive: true,
                    allowWorldSimulation, priorArchive,
                    factions: registeredFactions,
                });
                next = extraction.ledger;
                archiveSource = extraction.archiveSource;
            }
            if (!valid() || signal.aborted || currentMemoryReference() !== memory
                || recoveryChatSignature(chat.slice(0, target.idx + 1)) !== sourceSignature) return;
            const baseCursor = getStateLedgerCursor(memory);
            before = { ...clonePlainData(savedStateFields(memory)), baseCursor };
            if (!recordStateLedger(memory, { endMessageId: target.idx, roundNumber: target.round,
                sourceFingerprint: buildChatMessageFingerprint([chat[target.idx]])[0], archiveSource }, next)) return;
            const trailing = trailingSkipped.at(-1);
            if (trailing && trailing.idx > target.idx) {
                advanceLiveStateWithoutChanges(memory, trailing, buildChatMessageFingerprint([chat[trailing.idx]])[0]);
                target = trailing;
            }
            saving = true;
            await saveChatMemory();
            saving = false;
            if (valid()) {
                updateStatusBar("✅ 状态已同步至第 " + target.round + " 轮；剧情仍按 L0 设置归档");
                await refreshPromptInjection("", { skipRetrieval: true }).catch(() => {});
            }
        } catch (error) {
            const originalIsActive = isCurrentChat(chatKey) && currentMemoryReference() === memory;
            const sourceMatches = !sourceSignature || recoveryChatSignature(chat.slice(0, target.idx + 1)) === sourceSignature;
            if (saving) {
                // A chat switch or cancellation must not skip rollback of a failed save.
                // When the host reuses the chat array, validate the source again when the original chat returns.
                if (metadata?.tiandao_memory !== memory || getStateLedgerCursor(memory).endMessageId !== target.idx) return;
                const draft = clonePlainData(savedStateFields(memory));
                const { baseCursor, ...previousState } = before;
                Object.assign(memory, previousState);
                if (originalIsActive && !sourceMatches) return;
                pendingStateSaves.set(saveKey, {
                    key: saveKey, target: memory, draft, baseCursor, baseLedger: JSON.stringify(previousState.stateLedger),
                    signature: sourceSignature, endMessageId: target.idx, roundNumber: target.round, roundRange: String(target.round), kind: "state",
                });
                updatePendingLeaveGuard();
                if (originalIsActive) updateStatusBar("❌ 状态已生成但保存失败；请重试保存，不会重新调用 API", true);
                return;
            }
            if (!valid() || signal.aborted || error?.name === "AbortError" || !originalIsActive || !sourceMatches) return;
            ensureLiveStateStorage(memory).lastError = { message: String(error.message || error).slice(0, 300), round: target.round, at: Date.now() };
            await saveChatMemory().catch(() => {});
            if (valid()) updateStatusBar("⚠️ 状态未同步：" + String(error.message || error).slice(0, 200), true);
        } finally {
            unmarkSummaryChat(chatKey, stateChatToken);
            finishSummaryTask(task);
            updateFloatingWidgetUI({ forceLedger: true });
        }
    }, "状态同步");
}

async function restorePlayerScores() {
    const ctx = getSTContext();
    if (!canOrganizeStoryMemory()) return;
    if (!isActiveChatContext(ctx) || memoryOperationBusy() || storyEditingKey || getPendingSummarySave()) {
        updateStatusBar('请打开聊天，等待当前任务和保存完成后再补录。', true);
        return;
    }
    const active = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    try {
        const memory = getChatMemory(), settings = getSettings();
        const { round, endMessageId } = getStateLedgerCursor(memory);
        const turn = getCachedRoundIndex(ctx.chat, settings.includeNativeHidden).aiTurns[round - 1];
        if (!turn || turn.idx !== endMessageId || !isPublicSceneMessage(ctx.chat[endMessageId])) {
            throw Error('没有与当前账本快照对应的公开回复，已保留原记录。');
        }
        const [source] = mainResponseStatuses(ctx.chat, [turn], settings);
        const next = fillMissingPlayerScores(memory.stateLedger, source, {
            playerMode: memory.playerMode, primaryName: ctx.name1, relationshipMemory: settings.relationshipMemory,
        });
        if (!next) {
            updateStatusBar('第 ' + round + ' 轮没有可补录的缺失数值。请核对该轮状态栏、玩家署名和参与方式。');
            return;
        }
        const before = clonePlainData(memory), draft = clonePlainData(memory);
        draft.stateLedger = next;
        if (!stampLatestL0StateSnapshot(draft)) throw Error('未找到可保存的状态快照。');
        const latest = draft.archivePool.findLast(entry => entry.level === 0);
        if (latest) draft.levels[0] = draft.levels[0].map(item => item.id === latest.id ? latest : item);
        const checkpoint = checkpointBeforeChange('补录第 ' + round + ' 轮角色对玩家的数值', memory);
        if (!checkpoint) return;
        await saveCheckpointedEdit(checkpoint, () => overwriteMemoryData(memory, draft), () => overwriteMemoryData(memory, before));
        if (active()) lastCharacterArchiveHtml = '';
        await reportSavedMemoryChange(active, checkpoint, '已从第 ' + round + ' 轮补录缺失的角色对玩家数值，已有数值保持不变');
    } catch (error) {
        if (active()) updateStatusBar('补录失败，' + memoryOperationError(error), true);
    }
}

async function reorganizeCurrentRoundState() {
    flushSettingInputs();
    if (!canOrganizeStoryMemory()) return false;
    if (getPendingSummarySave()) return retryPendingSummarySave();
    const ctx = getSTContext();
    if (!isActiveChatContext(ctx) || memoryOperationBusy() || storyEditingKey) {
        updateStatusBar("请先打开聊天，并等待当前记忆任务或编辑完成", true);
        return false;
    }
    const chat = ctx.chat || [];
    const settings = getSettings();
    const turns = getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns;
    const latestTurn = turns.at(-1);
    if (!latestTurn) {
        updateStatusBar("当前暂无已完成的对话轮次可整理状态", true);
        return false;
    }
    const memory = getChatMemory();
    const cursor = getStateLedgerCursor(memory);
    const mode = resolveStateUpdateMode(settings);
    const catchUp = cursor.endMessageId < latestTurn.idx;
    if (cursor.endMessageId > latestTurn.idx || (!catchUp && cursor.round !== latestTurn.round)) {
        updateStatusBar('账本进度与当前聊天不符，已取消重整', true);
        return false;
    }
    const base = getStateLedgerAtMessage(memory, latestTurn.window.startMessageId - 1);
    const pendingTurns = turns.filter(turn => turn.idx > base.endMessageId && turn.idx <= latestTurn.idx);
    const firstRound = pendingTurns[0]?.round;
    const firstGroup = memory.archivePool?.find(entry => entry.level === 0 && entry.endMessageId === latestTurn.idx);
    if (firstRound !== base.round + 1 || (catchUp && base.round !== cursor.round)
        || (!catchUp && latestTurn.round > 1 && !base.round && memory.stateSync?.base?.round !== 0
            && firstGroup?.startMessageId !== turns[0].window.startMessageId)) {
        updateStatusBar('缺少可用的历史状态快照，已保留当前账本', true);
        return false;
    }
    const paid = mode !== 'main_response';
    const range = firstRound === latestTurn.round ? String(firstRound) : firstRound + '–' + latestTurn.round;
    if (paid && !confirm(`重新整理第 ${latestTurn.round} 轮状态账本？
将基于第 ${base.round} 轮快照，把第 ${range} 轮原文发送到独立 API 提取状态，可能产生费用。保留剧情总结，替换当前状态。`)) return false;
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const saveKey = getStateSaveKey(ctx);
    const epoch = summaryEpoch;
    const sourceSignature = recoveryChatSignature(chat.slice(0, latestTurn.idx + 1));
    const baseline = buildMemoryUpdateBaseline(memory);
    const settingsSignature = JSON.stringify(settings);
    const chatLength = chat.length;
    const active = captureChatSaveIdentity(ctx, metadata);
    const valid = () => active() && epoch === summaryEpoch && JSON.stringify(getSettings()) === settingsSignature
        && chat.length === chatLength && buildMemoryUpdateBaseline(memory) === baseline
        && recoveryChatSignature(chat.slice(0, latestTurn.idx + 1)) === sourceSignature;
    const stageCheckpoint = prepareRecoveryCheckpoint(`重新整理第 ${latestTurn.round} 轮状态`, memory);
    if (!stageCheckpoint) return false;
    return enqueueBackgroundSummary(async () => {
        if (!valid() || recoveryBusy) return false;
        const task = await acquireSummaryTask({
            label: paid ? `重新整理第 ${latestTurn.round} 轮状态` : `重新读取第 ${latestTurn.round} 轮正文状态`,
            total: 1,
            canCancel: true,
        }, valid);
        if (!task) return false;
        task.skipFactVectorSync = true;
        const signal = task.controller.signal;
        const stateChatToken = markSummaryChat(chatKey);
        let checkpoint = null;
        try {
            updateSummaryTask(task, {
                current: 1,
                total: 1,
                roundNumber: latestTurn.round,
                detail: paid ? `正在从第 ${base.round} 轮快照重提第 ${latestTurn.round} 轮状态（保留剧情）` : `正在重读第 ${latestTurn.round} 轮正文状态区块`,
            });
            let next;
            const priorArchive = getArchiveReadView(memory, base.endMessageId);
            if (!paid) {
                const payload = readMainResponseState(chat[latestTurn.idx]?.mes);
                if (payload.baseRound !== base.round) throw Error('正文状态与历史快照的基准轮次不匹配，已保留原状态');
                const sources = chat.slice(base.endMessageId + 1, latestTurn.idx + 1)
                    .filter(message => message && !message.is_system && !message.extra?.tool_invocations)
                    .map(message => cleanMessageText(stripStateUpdateMessage(message).mes, settings.targetContentTags, settings.customStripTags));
                next = applyStateChanges(base.ledger, payload, latestTurn.round, sources, {
                    statusRounds: mainResponseStatuses(chat, pendingTurns, settings),
                    playerMode: memory.playerMode, playerNames: playerNamesThrough(chat, ctx.name1, latestTurn.idx),
                    retainedCharacters: catchUp ? undefined : memory.stateLedger.characters,
                    primaryName: ctx.name1, sceneMemory: settings.sceneMemory, relationshipMemory: settings.relationshipMemory,
                    priorArchive, startMessageId: base.endMessageId + 1,
                    placeMemory: settings.placeMemory, narrativeMemory: settings.narrativeMemory,
                    sceneSources: publicSceneSources(chat, base.endMessageId + 1, pendingTurns, settings),
                });
            } else {
                const input = await buildL0GroupSummaryInput(chat, pendingTurns, settings, ctx);
                if (!input) throw Error('当前轮次没有可提取的有效剧情文本');
                if (!valid() || signal.aborted) return false;
                next = await extractStateChanges(settings, base.ledger, { ...input, roundNumber: latestTurn.round },
                    { baseRound: base.round, signal, priorArchive, retainedCharacters: catchUp ? undefined : memory.stateLedger.characters });
            }
            if (!valid() || signal.aborted) return false;
            const before = clonePlainData(memory);
            const recoveryBefore = captureRecoveryMetadata(metadata);
            const sourceFingerprint = buildChatMessageFingerprint([chat[latestTurn.idx]])[0];
            const draft = clonePlainData(memory);
            if (catchUp) {
                if (!recordStateLedger(draft, { endMessageId: latestTurn.idx, roundNumber: latestTurn.round, sourceFingerprint }, next)) {
                    throw Error('账本进度已变化');
                }
            } else {
                draft.stateLedger = next;
                if (draft.stateSync) {
                    const sync = draft.stateSync;
                    (sync.entries.at(-1) || sync.base).sourceFingerprint = sourceFingerprint;
                    sync.lastError = null;
                }
            }
            stampLatestL0StateSnapshot(draft);
            // Active L0 can be a detached copy after loading an older save.
            const archived = draft.archivePool.find(entry => entry.level === 0 && entry.endMessageId === latestTurn.idx);
            if (archived?.postStateSnapshot) {
                if (draft.stateSync) {
                    archived.stateMessageId = latestTurn.idx;
                    archived.stateRound = latestTurn.round;
                }
                const live = draft.levels[0].find(entry => entry.endMessageId === archived.endMessageId);
                if (live && live !== archived) {
                    live.postStateSnapshot = clonePlainData(archived.postStateSnapshot);
                    if (draft.stateSync) {
                        live.stateMessageId = archived.stateMessageId;
                        live.stateRound = archived.stateRound;
                    }
                    delete live.postStateDelta;
                }
            }
            checkpoint = deferRecoveryCheckpoint(stageCheckpoint);
            let applied = false;
            await saveCheckpointedEdit(checkpoint, () => {
                if (!valid() || signal.aborted) throw Error('重整已取消或原文已变化');
                overwriteMemoryData(memory, draft);
                applied = true;
            }, () => {
                if (!applied) return;
                overwriteMemoryData(memory, before);
                if (recoveryChatSignature(chat.slice(0, latestTurn.idx + 1)) === sourceSignature || !active()) {
                    retainPendingSummarySave(saveKey, memory, { kind: 'reorganize', before, draft, signature: sourceSignature,
                        endMessageId: latestTurn.idx, roundNumber: latestTurn.round, roundRange: range,
                        recoveryBefore, recoveryDraft: checkpoint.recoveryDraft || recoveryBefore });
                }
            }, { allowDetachedRollback: true });
            await reportSavedMemoryChange(active, checkpoint, `已重新整理第 ${latestTurn.round} 轮状态，剧情总结保持不变`);
            return true;
        } catch (error) {
            if (active() && !signal.aborted && error?.name !== 'AbortError') {
                updateStatusBar(getPendingSummarySave()?.kind === 'reorganize'
                    ? '状态已生成，保存未确认；请重试保存，无需再次调用 API'
                    : '❌ 重新整理本轮状态失败：' + memoryOperationError(error), true);
            }
            return false;
        } finally {
            unmarkSummaryChat(chatKey, stateChatToken);
            finishSummaryTask(task);
            updateFloatingWidgetUI({ forceLedger: true });
        }
    }, "重新整理本轮状态");
}

async function processSingleAiTurn(targetMessageId, isManual = false, options = {}) {
    const settings = getSettings();
    if (recoveryBusy || (!settings.enabled && !isManual)) return false;

    const ctx = options.ctx || getSTContext();
    if (!isActiveChatContext(ctx)) return false;
    const saveKey = getStateSaveKey(ctx);
    if (getPendingSummarySave(ctx)) {
        if (!isCurrentChat(options.chatKey || getChatKey()) || !await retryPendingSummarySave()) return false;
    }
    if (!isActiveChatContext(ctx) || getStateSaveKey(getSTContext()) !== saveKey) return false;
    const chat = options.chat || ctx.chat || [];
    const chatKey = options.chatKey || getChatKey();
    const epoch = options.epoch ?? summaryEpoch;
    if (isBackfilling && activeBackfillChatKey === chatKey) return false;
    if (chat.length === 0 || !isCurrentChat(chatKey)) return false;
    if (activeSummaryChats.has(chatKey)) return false;

    const msgIdx = typeof targetMessageId === "number" ? targetMessageId : chat.length - 1;
    const requestedTurns = Array.isArray(options.groupTurns) && options.groupTurns.length > 0
        ? options.groupTurns
        : [{ idx: msgIdx }];
    const groupTurns = [];
    for (const requested of requestedTurns) {
        const idx = Number(requested?.idx);
        const msg = chat[idx];
        if (!Number.isInteger(idx)
            || !msg
            || (requested?.msg && requested.msg !== msg)
            || !isAiReplyMessage(msg, settings.includeNativeHidden)) {
            return false;
        }
        const roundWindow = getRoundMessageWindow(chat, idx, settings.includeNativeHidden);
        if (!roundWindow) return false;
        groupTurns.push({
            idx,
            msg,
            round: roundWindow.roundNumber,
            window: roundWindow,
        });
    }
    groupTurns.sort((a, b) => a.idx - b.idx);
    const lastTurn = groupTurns.at(-1);
    const firstTurn = groupTurns[0];
    const memoryData = options.memoryData || getChatMemory();
    if (memoryData.lastProcessedMessageId >= msgIdx) return true;
    const sourceSignature = recoveryChatSignature(chat.slice(0, msgIdx + 1));
    const summaryInput = await buildL0GroupSummaryInput(chat, groupTurns, settings, ctx);
    if (!isCurrentChat(chatKey) || epoch !== summaryEpoch || activeSummaryChats.has(chatKey)
        || recoveryChatSignature(chat.slice(0, msgIdx + 1)) !== sourceSignature) return false;
    if (memoryData.lastProcessedMessageId >= msgIdx) return true;
    if (!summaryInput) {
        // 空回复无需调用 API，但必须推进游标，避免后台队列永远卡在同一楼。
        memoryData.lastProcessedMessageId = lastTurn.idx;
        memoryData.lastProcessedRound = lastTurn.round;
        if (memoryData.stateSync) {
            advanceLiveStateWithoutChanges(memoryData, lastTurn, buildChatMessageFingerprint([chat[lastTurn.idx]])[0]);
        }
        if (isCurrentChat(chatKey)) await saveChatMemory();
        return true;
    }
    const startRound = firstTurn.round;
    const roundNumber = lastTurn.round;
    const roundRange = startRound === roundNumber ? String(roundNumber) : `${startRound}-${roundNumber}`;

    const summaryChatToken = markSummaryChat(chatKey);
    const ownsTask = !options.summaryTask;
    const task = options.summaryTask || await acquireSummaryTask({
        label: isManual ? "补总结剧情" : "自动总结剧情",
        total: 1,
        canCancel: true,
    }, () => isCurrentChat(chatKey) && epoch === summaryEpoch);
    if (!task) {
        unmarkSummaryChat(chatKey, summaryChatToken);
        return false;
    }
    const signal = task?.controller?.signal || null;
    updateSummaryTask(task, options.summaryTask
        ? {
            roundNumber,
            detail: `正在总结第 ${roundRange} 轮`,
        }
        : {
            current: 1,
            total: 1,
            roundNumber,
            detail: `正在总结第 ${roundRange} 轮`,
        });
    updateFloatingWidgetUI();
    const beforeSummary = clonePlainData(memoryData);
    let savingGeneratedSummary = false;
    try {
        updateStatusBar(`⏳ 正在总结第 ${roundRange} 轮对话并更新状态账本...`);
        const result = await summarizeSingleTurn(settings, memoryData, {
            memoryAlreadyNormalized: true,
            summaryOnly: options.summaryOnly === true,
            allowWorldSimulation: groupTurns.at(-1)?.idx === getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns.at(-1)?.idx,
            sourceFingerprint: buildChatMessageFingerprint([chat[msgIdx]])[0],
            roundNumber,
            startRound,
            endRound: roundNumber,
            startMessageId: summaryInput.startMessageId,
            endMessageId: msgIdx,
            userName: summaryInput.userName,
            playerMode: summaryInput.playerMode,
            playerNames: summaryInput.playerNames,
            charName: summaryInput.charName,
            dialogueText: summaryInput.dialogueText,
            hostContext: summaryInput.hostContext,
            evidenceTexts: summaryInput.evidenceTexts,
            sceneSources: summaryInput.sceneSources,
            archiveRounds: summaryInput.archiveRounds,
            onMergeProgress: progress => {
                const target = progress.level === 4 ? '远史' : 'L' + progress.level;
                updateSummaryTask(task, {
                    current: progress.completed, total: progress.completed + 1, level: progress.level,
                    detail: `正在合并 ${target} · 第 ${progress.roundRange} 轮（${progress.count} 条）；调用总结 API`,
                });
                options.onMergeProgress?.(progress);
            },
            onRetry: (attempt, total, error) => {
                if (!isCurrentChat(chatKey)) return;
                updateSummaryTask(task, {
                    detail: `第 ${roundRange} 轮解析失败，正在自动重试 (${attempt - 1}/${total - 1})`,
                });
                updateStatusBar(`⏳ 第 ${roundRange} 轮解析失败，正在自动重试 (${attempt - 1}/${total - 1})：${String(error?.message || "等待重新解析").slice(0, 80)}`, true);
            },
            shouldCommit: () => isCurrentChat(chatKey)
                && epoch === summaryEpoch
                && (isManual || getSettings().enabled)
                && !signal?.aborted
                && currentMemoryReference() === memoryData
                && groupTurns.every(turn => chat[turn.idx] === turn.msg)
                && recoveryChatSignature(chat.slice(0, msgIdx + 1)) === sourceSignature,
            signal,
        });
        if (!result) {
            if (isCurrentChat(chatKey)) {
                updateStatusBar(signal?.aborted
                    ? "⏸️ 总结已停止"
                    : "⏸️ 归档已取消：聊天已变化或切换了存档");
            }
            return false;
        }
        // Scene selection only changes generation. Keep offstage characters for future reunions.
        memoryData.lastSummaryError = null;
        memoryData.lastProcessedMessageId = msgIdx;
        memoryData.lastProcessedRound = roundNumber;
        if (!isCurrentChat(chatKey)) return false;
        savingGeneratedSummary = true;
        await saveChatMemory();
        savingGeneratedSummary = false;
        if (isCurrentChat(chatKey) && epoch === summaryEpoch) {
            await refreshPromptInjection().catch(error => {
                console.warn("[溯微] 归档已保存，但刷新提示词注入失败:", error?.name || "refresh failed");
            });
            syncHiddenMessagesState();
            runRawVectorSync(chat, memoryData, { minMessageIndex: firstTurn.window.startMessageId, maxMessageIndex: msgIdx });
        }
        if (isCurrentChat(chatKey)) {
            updateStatusBar(result.factStatus === 'failed'
                ? `第 ${roundRange} 轮摘要已保存，但长期事实提取失败：${result.factError || '请在「档案 → 事实」重试提取'}`
                : result.mergeStatus === 'failed' || result.mergeStatus === 'deferred'
                    ? `⚠️ 第 ${roundRange} 轮 L0 已保存，高层合并待重试`
                    : result.itemConflicts
                        ? `第 ${roundRange} 轮已归档，物品归属冲突，保留原记录，请核对：${result.itemConflicts.join('、')}`
                        : `✅ 第 ${roundRange} 轮已归档为 L0`, result.factStatus === 'failed' || Boolean(result.itemConflicts));
        }
        return result.mergeStatus === 'failed' ? { archived: true, mergeFailed: true } : true;
    } catch (err) {
        if (savingGeneratedSummary) {
            const metadata = ctx.chatMetadata || window.chat_metadata;
            if (metadata?.tiandao_memory === memoryData
                && (recoveryChatSignature(chat.slice(0, msgIdx + 1)) === sourceSignature || currentMemoryReference() !== memoryData)) {
                const draft = clonePlainData(memoryData);
                overwriteMemoryData(memoryData, beforeSummary);
                memoryData.lastSummaryError = { message: '摘要已生成，等待重试保存：' + String(err.message || err), roundNumber, at: Date.now() };
                retainPendingSummarySave(saveKey, memoryData, { before: beforeSummary, draft, signature: sourceSignature, endMessageId: msgIdx, roundNumber, roundRange });
            }
            if (isCurrentChat(chatKey) && currentMemoryReference() === memoryData) updateStatusBar('❌ 第 ' + roundRange + ' 轮摘要已生成但保存失败；请点击重试保存，不会重新调用总结 API', true);
            return false;
        }

        if (signal?.aborted || err?.name === "AbortError" || epoch !== summaryEpoch
            || currentMemoryReference() !== memoryData
            || recoveryChatSignature(chat.slice(0, msgIdx + 1)) !== sourceSignature) {
            if (isCurrentChat(chatKey)) {
                updateStatusBar(task?.cancelDetail
                    ? `⏸️ ${task.cancelDetail}，旧总结已停止`
                    : "⏸️ 总结已停止：聊天内容或任务已变化");
            }
            return false;
        }
        console.error("[溯微] Summarize turn error:", err?.code || err?.status || "unknown");
        if (isCurrentChat(chatKey)) {
            memoryData.lastSummaryError = {
                message: String(err?.message || "总结失败").slice(0, 300),
                roundNumber,
                at: Date.now(),
            };
            await saveChatMemory().catch(() => {});
            updateStatusBar(`❌ 总结失败: ${err.message}`, true);
        }
        return false;
    } finally {
        unmarkSummaryChat(chatKey, summaryChatToken);
        if (ownsTask) finishSummaryTask(task);
        updateFloatingWidgetUI();
    }
}

/**
 * 依次补齐指定位置上尚未归档的 AI 轮次。
 * 自动化与手动恢复共用同一条队列，失败时停止，确保不会跨过缺口。
 */
function enqueuePendingAiTurns(chat, upToIndex, options = {}) {
    const ctx = options.ctx || getSTContext();
    if (!isActiveChatContext(ctx)) return null;
    const chatKey = options.chatKey || getChatKey();
    const epoch = options.epoch ?? summaryEpoch;
    const memoryData = options.memoryData || getChatMemory();
    const settings = getSettings();
    const isManual = Boolean(options.isManual);
    if (!isManual && settings.l0MergeMode === "manual") return null;
    const pending = collectPendingAiTurns(
        chat,
        memoryData.lastProcessedMessageId,
        upToIndex,
        settings.includeNativeHidden,
    );
    if (pending.length === 0) return null;

    const l0Groups = options.singleGroup
        ? [pending]
        : groupAiTurnsForL0(
            pending,
            resolveL0RoundsPerSummary(settings),
            !isManual,
        );
    if (l0Groups.length === 0) return null;
    const label = options.label || "补齐待归档轮次";
    let task = null;
    let stopped = false;
    let processedAny = false;
    const job = enqueueBackgroundSummary(async () => {
        task = await acquireSummaryTask({
            label,
            total: l0Groups.length,
            canCancel: true,
        }, () => isCurrentChat(chatKey) && epoch === summaryEpoch);
        if (!task) return;
        try {
            for (let i = 0; i < l0Groups.length; i++) {
                if (isSummaryTaskCancelled(task)) {
                    stopped = true;
                    return;
                }
                if (!isCurrentChat(chatKey) || epoch !== summaryEpoch) return;
                const group = l0Groups[i];
                if (group.some(pendingTurn => chat[pendingTurn.idx] !== pendingTurn.msg)) {
                    updateStatusBar("⚠️ 聊天楼层已变化，已停止待归档总结", true);
                    return;
                }
                if (group.some(pendingTurn =>
                    memoryData.lastProcessedMessageId >= pendingTurn.idx
                )) continue;
                const firstRound = group[0].round;
                const lastRound = group.at(-1).round;
                const roundRange = firstRound === lastRound
                    ? String(lastRound)
                    : `${firstRound}-${lastRound}`;
                updateSummaryTask(task, {
                    current: i + 1,
                    roundNumber: lastRound,
                    detail: `正在总结第 ${roundRange} 轮`,
                });
                const ok = await processSingleAiTurn(group.at(-1).idx, isManual, {
                    ctx,
                    chat,
                    chatKey,
                    memoryData,
                    epoch,
                    summaryTask: task,
                    groupTurns: group,
                    onMergeProgress: options.onMergeProgress,
                });
                if (!ok || ok.mergeFailed) return;
                if (isSummaryTaskCancelled(task)) {
                    stopped = true;
                    return;
                }
                processedAny = true;
            }
            if (processedAny
                && isCurrentChat(chatKey)
                && epoch === summaryEpoch
                && typeof options.onDone === "function") {
                await options.onDone();
            }
        } finally {
            if (stopped) {
                await saveChatMemory().catch(() => {});
                if (isCurrentChat(chatKey)) updateStatusBar(`⏸️ 已停止总结，已保存前 ${memoryData.lastProcessedRound || 0} 轮进度`);
            }
            finishSummaryTask(task);
        }
    }, label);
    return job;
}

/**
 * 玩家发送下一条消息时，把上一轮已定稿的一问一答放进后台队列。
 * 主生成不再等待摘要 API。
 */
function schedulePendingTurnsBeforeGeneration(chat, generationType) {
    const settings = getSettings();
    if (!settings.enabled || !settings.autoSummarizePerTurn) return false;
    if (settings.l0MergeMode === "manual") return false;
    if (!shouldSettleBeforeGeneration(generationType)) return false;
    if (!isActiveChatContext(getSTContext())) return false;

    if (!Array.isArray(chat) || chat.length < 2) return false;
    const memoryData = getChatMemory();
    const chatKey = getChatKey();
    if (isBackfilling && activeBackfillChatKey === chatKey) return false;
    const epoch = summaryEpoch;

    const lastMsg = chat[chat.length - 1];
    const settledEndIdx = lastMsg?.is_user ? chat.length - 2 : chat.length - 1;
    if (settledEndIdx <= memoryData.lastProcessedMessageId) return false;

    return enqueuePendingAiTurns(chat, settledEndIdx, {
        ctx: getSTContext(),
        chatKey,
        epoch,
        memoryData,
        label: "结算上一轮",
    });
}

/**
 * 切换到已有 swipe 时不会触发 CHARACTER_MESSAGE_RENDERED。
 * 延迟一小段时间再补总结；若紧接着开始了新生成，GENERATION_STARTED 会取消它。
 */
function scheduleAfterReplySwipeRepair(chatKey) {
    clearSwipeRepairTimer();
    const settings = getSettings();
    if (!settings.enabled
        || !settings.autoSummarizePerTurn
        || settings.l0MergeMode === "manual"
        || settings.summarizeTiming !== "after_reply") {
        return;
    }
    swipeRepairTimer = setTimeout(() => {
        swipeRepairTimer = null;
        if (!isCurrentChat(chatKey)) return;
        const ctx = getSTContext();
        const chat = ctx.chat || [];
        if (!Array.isArray(chat) || chat.length === 0) return;
        const lastMsg = chat[chat.length - 1];
        const upToIndex = lastMsg?.is_user ? chat.length - 2 : chat.length - 1;
        const memoryData = getChatMemory();
        if (upToIndex <= memoryData.lastProcessedMessageId) return;
        const pending = collectPendingAiTurns(
            chat,
            memoryData.lastProcessedMessageId,
            upToIndex,
            getSettings().includeNativeHidden,
        );
        if (pending.length === 0) return;
        enqueuePendingAiTurns(chat, upToIndex, {
            ctx,
            chatKey,
            epoch: summaryEpoch,
            memoryData,
            label: "补总结当前 swipe",
        });
    }, 700);
}

/**
 * 供界面显示的“历史欠账”：默认不把最新一条 AI 回复算作异常待补，
 * 因为 on_next_send 模式下它本来就要等玩家发送下一条时才结算。
 */
function getPendingBacklog(chat, memoryData) {
    if (!isActiveChatContext(getSTContext())) return [];
    if (!Array.isArray(chat) || chat.length === 0) return [];
    let upToIndex = chat.length - 1;
    const settings = getSettings();
    const manualL0 = settings.l0MergeMode === "manual";
    const lastMsg = chat[chat.length - 1];
    if (settings.summarizeTiming === "on_next_send"
        && !manualL0
        && lastMsg
        && !lastMsg.is_user
        && !memoryData.lastSummaryError) {
        upToIndex = chat.length - 2;
    }
    const roundIndex = getCachedRoundIndex(chat, settings.includeNativeHidden);
    const missing = collectMissingAiTurns(chat, memoryData, upToIndex, settings.includeNativeHidden, roundIndex);
    const historicalGaps = missing.filter(turn => turn.idx <= memoryData.lastProcessedMessageId);
    if (historicalGaps.length > 0) return missing;
    if (!manualL0 && !settings.autoSummarizePerTurn && !memoryData.lastSummaryError) return [];
    return collectPendingAiTurns(
        chat,
        memoryData.lastProcessedMessageId,
        upToIndex,
        settings.includeNativeHidden,
        roundIndex,
    );
}

function getStoryOrganizationPending(chat, memoryData) {
    const settings = getSettings();
    return collectMissingAiTurns(chat, memoryData, chat.length - 1, settings.includeNativeHidden,
        getCachedRoundIndex(chat, settings.includeNativeHidden));
}

function renderStoryRecoveryState(memoryData = getChatMemory(), pendingOverride = null) {
    const box = document.getElementById("tiandao_story_error_box");
    const messageEl = document.getElementById("tiandao_story_error_message");
    const recoverBtn = document.getElementById("tiandao_story_recover_btn");
    const organizeBtn = document.getElementById("tiandao_story_organize_btn");
    const pendingSave = getPendingSummarySave();
    if (organizeBtn) {
        const active = isActiveChatContext(getSTContext());
        const pending = active ? getStoryOrganizationPending(getSTContext().chat || [], memoryData) : [];
        const merge = active ? getHierarchyMergeStatus(getSettings(), memoryData) : null;
        organizeBtn.disabled = !active || isHostGenerating() || Boolean(storyEditingKey) || (pendingSave ? recoveryBusy : memoryOperationBusy());
        organizeBtn.textContent = pendingSave ? '重试保存' : '梳理记忆';
        organizeBtn.title = pendingSave ? '仅重试保存已生成结果，不调用总结 API'
            : pending.length > 0 ? `补齐 ${pending.length} 轮 L0 并梳理层级；将调用总结 API`
                : merge?.eligible ? `继续合并至 ${merge.level === 4 ? '远史' : 'L' + merge.level}（第 ${merge.roundRange} 轮）；将调用总结 API`
                    : merge?.blocked ? `层级 ${merge.level === 4 ? '远史' : 'L' + merge.level} 暂不满足连续条件；不调用总结 API`
                        : '无可合并层级（0 批）；不调用总结 API';
    }
    if (!box || !messageEl) return;

    if (pendingSave) {
        box.style.display = 'flex';
        messageEl.textContent = pendingSaveDescription(pendingSave) + '已生成，但尚未写入存档。重试只保存已有结果，不调用 API；刷新页面前请先保存成功。';
        if (recoverBtn) { recoverBtn.textContent = '重试保存（不调用 API）'; recoverBtn.disabled = recoveryBusy; recoverBtn.style.display = 'inline-flex'; }
        const dismiss = document.getElementById('tiandao_story_dismiss_error_btn');
        if (dismiss) dismiss.style.display = 'none';
        return;
    }
    if (recoverBtn) recoverBtn.textContent = '补齐待归档轮次';
    const activeChat = isActiveChatContext(getSTContext());
    const pending = activeChat
        ? (pendingOverride || getPendingBacklog(getSTContext().chat || [], memoryData))
        : [];
    const error = activeChat ? memoryData.lastSummaryError : null;
    const mergeError = activeChat ? memoryData.lastMergeError : null;
    if (mergeError && !error) {
        box.style.display = 'flex';
        const target = mergeError.level === 4 ? '远史' : 'L' + mergeError.level;
        messageEl.textContent = 'L0 已保存，' + target + '（第 ' + mergeError.roundRange + ' 轮）合并待重试：' + String(mergeError.message || '合并未完成').slice(0, 120);
        if (recoverBtn) {
            recoverBtn.textContent = '重试合并';
            recoverBtn.disabled = memoryOperationBusy();
            recoverBtn.style.display = 'inline-flex';
        }
        const dismiss = document.getElementById('tiandao_story_dismiss_error_btn');
        if (dismiss) dismiss.style.display = 'none';
        return;
    }
    const settings = getSettings();
    const l0Chunk = resolveL0RoundsPerSummary(settings);
    const hasHistoricalGaps = pending.some(turn => turn.idx <= memoryData.lastProcessedMessageId);
    const normalPartialBatch = !hasHistoricalGaps && settings.l0MergeMode !== "manual"
        && pending.length > 0
        && pending.length < l0Chunk;
    const dismissErrorBtn = document.getElementById("tiandao_story_dismiss_error_btn");
    if (dismissErrorBtn) dismissErrorBtn.style.display = error ? "inline-flex" : "none";
    if ((pending.length === 0 && !error) || (normalPartialBatch && !error)) {
        box.style.display = "none";
        return;
    }

    const errorText = error
        ? `第 ${error.roundNumber || "?"} 轮总结失败：${String(error.message || "未知错误").slice(0, 120)}`
        : (hasHistoricalGaps ? "检测到历史中段缺档，补档时将保留后续已归档内容。" : "有历史轮次尚未归档。");
    const pendingText = settings.l0MergeMode === "manual"
        ? `已有 ${pending.length} 轮等待手动合并 L0。`
        : (pending.length < l0Chunk
            ? `已积累 ${pending.length}/${l0Chunk} 轮，满 ${l0Chunk} 轮自动归档；也可现在手动合并。`
            : `有 ${pending.length} 轮等待归档。`);
    messageEl.textContent = pending.length > 0
        ? `${errorText} ${pendingText}`
        : errorText;
    box.style.display = "flex";
    if (recoverBtn) {
        recoverBtn.disabled = pending.length === 0;
        recoverBtn.style.display = pending.length > 0 ? "inline-flex" : "none";
    }
}

function retryHierarchyMerges() {
    if (getPendingSummarySave()) return retryPendingSummarySave();
    const ctx = getSTContext();
    if (!isActiveChatContext(ctx) || memoryOperationBusy()) return null;
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const memoryData = getChatMemory();
    const readiness = getHierarchyMergeStatus(getSettings(), memoryData);
    if (!readiness.eligible) {
        updateStatusBar(readiness.blocked
            ? `层级 ${readiness.level === 4 ? '远史' : 'L' + readiness.level} 暂不满足连续合并条件；未调用总结 API`
            : '当前无可合并层级（0 批）；未调用总结 API');
        return null;
    }
    const chat = ctx.chat || [];
    const chatKey = getChatKey(ctx);
    const saveKey = getStateSaveKey(ctx);
    const epoch = summaryEpoch;
    const originalIsActive = captureChatSaveIdentity(ctx, metadata);
    const before = clonePlainData(memoryData);
    const baseline = buildMemoryUpdateBaseline(before);
    const endMessageId = Math.max(memoryData.lastProcessedMessageId, getStateLedgerCursor(memoryData).endMessageId);
    const signature = recoveryChatSignature(chat.slice(0, endMessageId + 1));
    const valid = () => originalIsActive() && epoch === summaryEpoch
        && buildMemoryUpdateBaseline(memoryData) === baseline
        && recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature;
    const pendingToken = Symbol('merge-retry');
    pendingHierarchyEdits.set(chatKey, pendingToken);
    updateFloatingWidgetUI();
    const job = enqueueBackgroundSummary(async () => {
        if (!valid()) return false;
        const task = await acquireSummaryTask({ label: '梳理记忆层级', total: 1, canCancel: true }, valid);
        if (!task) return false;
        const signal = task.controller.signal;
        const token = markSummaryChat(chatKey);
        const working = clonePlainData(before);
        let saving = false;
        let draft = null;
        let mergeCalls = 0;
        let completed = 0;
        let lastRange = readiness.roundRange;
        const targetLevels = new Set();
        try {
            updateSummaryTask(task, { current: 0, detail: '从现有层级继续合并，将调用总结 API' });
            const result = await checkAndCascadeMerge(getSettings(), working, {
                signal, recoverMergeErrors: true, shouldCommit: () => valid() && !signal.aborted,
                onProgress: progress => {
                    mergeCalls++;
                    completed = progress.completed;
                    lastRange = progress.roundRange;
                    const target = progress.level === 4 ? '远史' : 'L' + progress.level;
                    targetLevels.add(target);
                    updateSummaryTask(task, {
                        current: completed, total: completed + 1, level: progress.level,
                        detail: `正在合并 ${target} · 第 ${progress.roundRange} 轮（${progress.count} 条）；调用总结 API`,
                    });
                },
            });
            if (!valid() || signal.aborted) return false;
            if (mergeCalls === 0) return false;
            if (result.status !== 'failed') completed++;
            draft = clonePlainData(working);
            overwriteMemoryData(memoryData, draft);
            saving = true;
            await saveChatMemory();
            saving = false;
            if (!originalIsActive() || epoch !== summaryEpoch) return false;
            await refreshPromptInjection('', { skipRetrieval: true }).catch(() => {});
            if (!originalIsActive() || epoch !== summaryEpoch) return false;
            syncHiddenMessagesState();
            const summary = `${completed} 批 · ${[...targetLevels].join('/')}`;
            updateStatusBar(result.status === 'failed'
                ? `已保存 ${summary}；合并仍待重试，本次已调用总结 API`
                : result.status === 'blocked'
                    ? `已梳理 ${summary}；余下层级需连续归档，本次已调用总结 API`
                    : `已梳理 ${summary}；本次已调用总结 API`);
            return result.status !== 'failed';
        } catch (error) {
            if (saving && metadata?.tiandao_memory === memoryData
                && buildMemoryUpdateBaseline(memoryData) === buildMemoryUpdateBaseline(draft)) {
                overwriteMemoryData(memoryData, before);
                if (recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature || !originalIsActive()) {
                    retainPendingSummarySave(saveKey, memoryData, { before, draft, signature, endMessageId,
                        kind: 'merge', roundNumber: before.lastProcessedRound,
                        roundRange: before.lastMergeError?.roundRange || lastRange || String(before.lastProcessedRound || '') });
                }
                if (originalIsActive()) updateStatusBar('❌ 高层合并结果已生成但保存未确认；请重试保存，不会重新调用 API', true);
                return false;
            }
            if (originalIsActive() && epoch === summaryEpoch) {
                updateStatusBar(signal.aborted || error?.name === 'AbortError'
                    ? '⏸️ 已停止合并，原记忆已保留'
                    : '❌ 重试合并失败：' + memoryOperationError(error), !signal.aborted && error?.name !== 'AbortError');
            }
            return false;
        } finally {
            unmarkSummaryChat(chatKey, token);
            finishSummaryTask(task);
            if (originalIsActive()) updateFloatingWidgetUI();
        }
    }, '梳理记忆层级');
    return job.finally(() => {
        if (pendingHierarchyEdits.get(chatKey) === pendingToken) pendingHierarchyEdits.delete(chatKey);
        if (originalIsActive()) updateFloatingWidgetUI();
    });
}

function organizeStoryMemory() {
    if (!canOrganizeStoryMemory()) return null;
    if (getPendingSummarySave()) return retryPendingSummarySave();
    if (!isActiveChatContext(getSTContext()) || memoryOperationBusy() || storyEditingKey) return null;
    return recoverPendingSummaries();
}

function recoverPendingSummaries() {
    if (!canOrganizeStoryMemory()) return null;
    if (getPendingSummarySave()) return retryPendingSummarySave();
    const ctx = getSTContext();
    if (!isActiveChatContext(ctx) || memoryOperationBusy() || storyEditingKey) return null;
    const chat = ctx.chat || [];
    const memoryData = getChatMemory();
    const pending = getStoryOrganizationPending(chat, memoryData);
    if (pending.length === 0) {
        renderStoryRecoveryState(memoryData);
        return retryHierarchyMerges();
    }
    const chatKey = getChatKey();
    const epoch = summaryEpoch;
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const originalIsActive = captureChatSaveIdentity(ctx, metadata);
    const signature = recoveryChatSignature(chat);
    const originalMergeError = JSON.stringify(memoryData.lastMergeError);
    let mergeBatches = 0;
    const mergedLevels = new Set();
    const onMergeProgress = progress => {
        mergeBatches++;
        mergedLevels.add(progress.level === 4 ? '远史' : 'L' + progress.level);
    };
    // Chain only after the queued task has released its slot. Waiting for a new
    // queue entry inside onDone would wait on the current entry itself.
    const continueHierarchy = job => job?.then(() => {
        if (!originalIsActive() || epoch !== summaryEpoch || currentMemoryReference() !== memoryData
            || recoveryChatSignature(chat) !== signature || getPendingSummarySave()
            || memoryData.lastSummaryError || getStoryOrganizationPending(chat, memoryData).length > 0
            || (memoryData.lastMergeError && JSON.stringify(memoryData.lastMergeError) !== originalMergeError)) return;
        if (getHierarchyMergeStatus(getSettings(), memoryData).eligible) return retryHierarchyMerges();
        const merged = mergeBatches ? `；高层合并 ${mergeBatches} 批 · ${[...mergedLevels].join('/')}` : '';
        updateStatusBar(`已梳理 ${pending.length} 轮（L0）${merged}；本次已调用总结 API`);
    });
    const btn = document.getElementById("tiandao_story_recover_btn");
    if (pending.some(turn => turn.idx <= memoryData.lastProcessedMessageId)) {
        return continueHierarchy(runStoryResummarize(pending, {
            button: btn,
            title: "补齐历史缺档",
            groups: groupAiTurnsForL0(pending, resolveL0RoundsPerSummary(getSettings()), false),
        }));
    }
    const upToIndex = pending[pending.length - 1].idx;
    const job = enqueuePendingAiTurns(chat, upToIndex, {
        ctx,
        chatKey,
        epoch,
        memoryData,
        isManual: true,
        label: "手动补齐待归档轮次",
        onMergeProgress,
        onDone: async () => {
            memoryData.lastSummaryError = null;
            await saveChatMemory().catch(() => {});
            updateFloatingWidgetUI();
            updateStatusBar(`已补齐 ${pending.length} 轮（L0）；本次已调用总结 API`);
        },
    });
    if (btn && job) {
        btn.disabled = true;
        job.finally(() => { btn.disabled = false; });
    }
    return continueHierarchy(job);
}

/**
 * 「剧情」页的总结范围：按轮次选取并重整该区间。
 * fill=只补缺失（非破坏性）| view=仅筛选展示 | rebuild=从起点重做到最新
 */
function resummarizeStoryRange() {
    const ctx = getSTContext();
    const settings = getSettings();
    const chat = ctx.chat || [];
    if (chat.length === 0) {
        updateStatusBar("⚠️ 当前没有可总结的历史对话", true);
        return;
    }

    const aiTurns = buildRoundMessageIndex(chat, settings.includeNativeHidden).aiTurns
        .map(({ idx, round, msg, window }) => ({ idx, round, msg, window }));
    if (aiTurns.length === 0) {
        updateStatusBar("⚠️ 当前没有可总结的 AI 回复", true);
        return;
    }

    const latestRound = aiTurns[aiTurns.length - 1].round;
    const fromEl = document.getElementById("tiandao_story_range_from");
    const toEl = document.getElementById("tiandao_story_range_to");
    const rawFrom = String(fromEl?.value ?? "").trim();
    const rawTo = String(toEl?.value ?? "").trim();
    let fromRound = rawFrom === "" ? 1 : Math.max(1, Math.floor(Number(rawFrom)));
    let toRound = rawTo === "" ? latestRound : Math.max(1, Math.floor(Number(rawTo)));
    if (!Number.isFinite(fromRound) || !Number.isFinite(toRound)) {
        updateStatusBar("⚠️ 请输入有效的起始与结束轮次", true);
        return;
    }
    if (fromRound > toRound) {
        [fromRound, toRound] = [toRound, fromRound];
    }

    const mode = document.getElementById("tiandao_story_range_mode")?.value || "fill";
    if (mode === "view") {
        storyViewRange = (rawFrom === "" && rawTo === "") ? null : { from: fromRound, to: toRound };
        storyPage = 0;
        renderStoryTimeline();
        updateStatusBar(storyViewRange
            ? `👁️ 正在显示第 ${fromRound}-${toRound} 轮的总结`
            : "👁️ 已显示全部剧情总结");
        return;
    }

    const memoryData = getChatMemory();
    const chatKey = getChatKey();
    const epoch = summaryEpoch;
    const btn = document.getElementById("tiandao_story_range_btn");

    if (mode === "merge_l0") {
        const pending = collectPendingAiTurns(
            chat,
            memoryData.lastProcessedMessageId,
            Infinity,
            settings.includeNativeHidden,
        );
        const firstPending = pending[0];
        if (!firstPending) {
            updateStatusBar("✅ 当前没有尚未合并的新轮次", true);
            return;
        }
        if (fromRound !== firstPending.round) {
            updateStatusBar(
                `⚠️ 手动合并必须从最新未归档轮次开始；当前应从第 ${firstPending.round} 轮起`,
                true,
            );
            return;
        }
        const selected = pending.filter(turn => turn.round >= fromRound && turn.round <= toRound);
        const expectedCount = toRound - fromRound + 1;
        if (selected.length !== expectedCount
            || selected.at(-1)?.round !== toRound) {
            updateStatusBar(
                `⚠️ 第 ${fromRound}-${toRound} 轮不是完整的连续待归档范围，请检查范围或等待 AI 回复完成`,
                true,
            );
            return;
        }
        if (!confirm(`将第 ${fromRound}-${toRound} 轮合并为一条 L0？\n下一段自动计数会从第 ${toRound + 1} 轮重新开始。`)) {
            return;
        }
        const upToIndex = selected.at(-1).idx;
        const job = enqueuePendingAiTurns(chat, upToIndex, {
            ctx,
            chatKey,
            epoch,
            memoryData,
            isManual: true,
            singleGroup: true,
            label: `手动合并 L0 · 第 ${fromRound}-${toRound} 轮`,
            onDone: async () => {
                memoryData.lastSummaryError = null;
                await saveChatMemory().catch(() => {});
                updateFloatingWidgetUI();
                renderStoryTimeline();
                updateStatusBar(`✅ 已将第 ${fromRound}-${toRound} 轮合并为一条 L0`);
            },
        });
        if (btn && job) {
            btn.disabled = true;
            job.finally(() => { btn.disabled = false; });
        }
        return;
    }

    if (mode === "fill") {
        storyViewRange = null;
        renderStoryTimeline();
        const pendingThroughRange = collectMissingAiTurns(
            chat,
            memoryData,
            Infinity,
            settings.includeNativeHidden,
            getCachedRoundIndex(chat, settings.includeNativeHidden),
        ).filter(turn => turn.round <= toRound);
        const pendingInRange = pendingThroughRange
            .filter(turn => turn.round >= fromRound);
        if (pendingInRange.length === 0) {
            updateStatusBar(`✅ 第 ${fromRound}-${toRound} 轮没有缺失的总结`);
            return;
        }
        if (pendingThroughRange.some(turn => turn.idx <= memoryData.lastProcessedMessageId)) {
            return runStoryResummarize(pendingThroughRange, {
                button: btn,
                title: "补齐范围缺档",
                groups: groupAiTurnsForL0(pendingThroughRange, resolveL0RoundsPerSummary(settings), false),
            });
        }
        const prerequisiteCount = pendingThroughRange
            .filter(turn => turn.round < fromRound).length;
        const upToIndex = pendingThroughRange[pendingThroughRange.length - 1].idx;
        if (prerequisiteCount > 0) {
            updateStatusBar(
                `⏳ 第 ${fromRound}-${toRound} 轮缺少 ${pendingInRange.length} 轮总结；将先补齐范围前 ${prerequisiteCount} 轮前置缺口`,
            );
        }
        const job = enqueuePendingAiTurns(chat, upToIndex, {
            ctx,
            chatKey,
            epoch,
            memoryData,
            isManual: true,
            label: prerequisiteCount > 0 ? "补齐范围及前置缺口" : "补齐范围缺失总结",
            onDone: async () => {
                memoryData.lastSummaryError = null;
                await saveChatMemory().catch(() => {});
                updateFloatingWidgetUI();
                updateStatusBar(
                    prerequisiteCount > 0
                        ? `✅ 第 ${fromRound}-${toRound} 轮缺失已补齐，并补齐范围前 ${prerequisiteCount} 轮前置缺口`
                        : `✅ 第 ${fromRound}-${toRound} 轮缺失总结已补齐`,
                );
            },
        });
        if (btn && job) {
            btn.disabled = true;
            job.finally(() => { btn.disabled = false; });
        }
        return;
    }

    const rebuildTurns = aiTurns.filter(turn => turn.round >= fromRound && turn.round <= toRound);
    if (rebuildTurns.length === 0) {
        updateStatusBar(`⚠️ 第 ${fromRound}-${toRound} 轮没有可重新总结的 AI 回复`, true);
        return;
    }
    runStoryResummarize(rebuildTurns, {
        button: btn,
        title: "重新总结范围",
        groups: groupAiTurnsForL0(
            rebuildTurns,
            resolveL0RoundsPerSummary(settings),
            false,
        ),
    });
}

function rebuildAllStorySummaries() {
    const chat = getSTContext().chat || [];
    const settings = getSettings();
    const aiTurns = buildRoundMessageIndex(chat, settings.includeNativeHidden).aiTurns
        .map(({ idx, round, msg, window }) => ({ idx, round, msg, window }));
    const btn = document.getElementById("tiandao_story_rebuild_all_btn");
    runStoryResummarize(aiTurns, {
        button: btn,
        title: "重新总结全部",
        groups: groupAiTurnsForL0(
            aiTurns,
            resolveL0RoundsPerSummary(settings),
            false,
        ),
    });
}

function findStoryL0Index(entries, item) {
    const index = entries.indexOf(item);
    if (index >= 0) return index;
    // Legacy saves may have separate active and archived copies without an ID.
    return entries.findIndex(row => item.id ? row.id === item.id : !row.id
        && row.roundRange === item.roundRange && row.startMessageId === item.startMessageId
        && row.endMessageId === item.endMessageId);
}

async function regenerateStoryEntry(working, plan, ctx, signal, valid) {
    const { entry, fromRound, toRound } = plan;
    const { level, index, archiveIndex } = entry;
    const item = index === -1 ? working.archivePool[archiveIndex] : working.levels[level][index];
    const settings = getSettings();
    if (level > 0) {
        Object.assign(item, await resummarizePhase(settings, working, item, signal));
    } else {
        const turns = getCachedRoundIndex(ctx.chat, settings.includeNativeHidden).aiTurns.slice(fromRound - 1, toRound);
        const turn = await buildL0GroupSummaryInput(ctx.chat, turns, settings, ctx);
        if (!turn || turn.startRound !== fromRound || turn.endRound !== toRound
            || (Number.isInteger(item.startMessageId) && item.startMessageId !== turn.startMessageId)
            || (Number.isInteger(item.endMessageId) && item.endMessageId !== turn.endMessageId)) {
            throw new Error("剧情原文与这条 L0 的轮次不匹配");
        }
        const result = await summarizeSingleTurn(settings, working, {
            ...turn, regenerateTextOnly: true, memoryAlreadyNormalized: true, signal, shouldCommit: valid,
        });
        if (!result) throw new Error("剧情原文已变化");
        Object.assign(item, result);
        // JSON-backed copies may no longer share an object between the two views.
        if (index >= 0 && archiveIndex >= 0) Object.assign(working.archivePool[archiveIndex], result);
    }
    reconcileMergeError(working);
}

function resummarizeStoryEntry(lvl, idx, button = null) {
    if (storyEditingKey) {
        updateStatusBar("⚠️ 请先保存或取消正在编辑的剧情总结", true);
        return;
    }
    const memory = getChatMemory();
    const level = Number(lvl), index = Number(idx);
    const archived = level === 0 && index === -1;
    const item = archived ? memory.archivePool[Number(button?.dataset?.archiveIndex)] : memory.levels[level]?.[index];
    if (!item || (button?.dataset?.storyId && button.dataset.storyId !== item.id)) {
        updateStatusBar("⚠️ 该剧情条目已不存在，请刷新后重试", true);
        return;
    }
    const { start, end } = parseRoundRange(item.roundRange);
    if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start) {
        updateStatusBar("⚠️ 这条摘要的轮次无效，已保留原摘要", true);
        return;
    }
    const title = `重新总结第 ${item.roundRange} 轮的 L${level} 摘要`;
    if (end > start && !confirm(`只${title}？\n会调用独立总结 API，其他摘要保持不变。`)) return;
    const archiveIndex = level === 0 ? findStoryL0Index(memory.archivePool, item) : -1;
    return runStoryResummaryTask(memory, {
        entry: { level, index, archiveIndex }, fromRound: start, toRound: end,
    }, title, button);
}

window.tiandaoResummarizeStoryEntry = resummarizeStoryEntry;

// ==================== 🌌 “溯微” 实时记忆悬浮窗 (Floating Widget) ====================
let isWidgetExpanded = false;
let widgetLauncher;
let ledgerOverview, characterArchive, characterEditors;
let activeModelMenu = null;
let invalidateSummaryModelLookup = () => {};
const MOBILE_WIDGET_MEDIA = "(max-width: 600px)";

function isMobileWidgetViewport() {
    return typeof window.matchMedia === "function"
        ? window.matchMedia(MOBILE_WIDGET_MEDIA).matches
        : window.innerWidth <= 600;
}

function bindWidgetTabs(tabList, onActivate = () => {}, { onBeforeActivate = null } = {}) {
    const tabs = [...tabList.querySelectorAll('[role="tab"]')];
    const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
    const activate = index => {
        const currentIndex = tabs.findIndex(tab => tab.getAttribute("aria-selected") === "true");
        onBeforeActivate?.(tabs[currentIndex] || null, tabs[index]);
        tabs.forEach((tab, i) => {
            const selected = i === index;
            tab.tabIndex = selected ? 0 : -1;
            tab.setAttribute("aria-selected", String(selected));
            tab.classList.toggle("active", selected);
            // 总览和人物共用同一份账本，切换时不重建表单和折叠状态。
            panels[i].hidden = i !== index;
        });
        tabs[index].focus({ preventScroll: true });
        onActivate(tabs[index]);
    };
    tabs.forEach((tab, index) => {
        tab.addEventListener("click", () => activate(index));
        tab.addEventListener("keydown", event => {
            if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
            let next;
            switch (event.key) {
                case "ArrowLeft": case "ArrowUp": next = (index - 1 + tabs.length) % tabs.length; break;
                case "ArrowRight": case "ArrowDown": next = (index + 1) % tabs.length; break;
                case "Home": next = 0; break;
                case "End": next = tabs.length - 1; break;
                default: return;
            }
            characterEditors?.beforeTabChange(event, tabs[next]);
            if (event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            activate(next);
        });
    });
}

function closeModelMenu(focusTarget = null) {
    if (!activeModelMenu) return;
    const { menu, toggle } = activeModelMenu;
    activeModelMenu = null;
    menu.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.querySelector("i")?.classList.replace("fa-chevron-up", "fa-chevron-down");
    focusTarget?.focus({ preventScroll: true });
}

function dismissModelMenu() {
    const opened = activeModelMenu;
    closeModelMenu(opened?.menu.contains(document.activeElement) ? opened.opener : null);
}

function positionChoiceMenu(menu, input) {
    const rect = input.getBoundingClientRect();
    const margin = 8;
    const gap = 4;
    const width = Math.min(Math.max(180, rect.width), window.innerWidth - 2 * margin);
    const left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin);
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const openAbove = spaceBelow < 140 && spaceAbove > spaceBelow;
    const maxHeight = Math.min(280, Math.max(0, openAbove ? spaceAbove : spaceBelow));
    menu.style.width = `${width}px`;
    menu.style.left = `${left}px`;
    menu.style.maxHeight = `${maxHeight}px`;
    if (openAbove) {
        menu.style.top = "auto";
        menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
    } else {
        menu.style.top = `${rect.bottom + gap}px`;
        menu.style.bottom = "auto";
    }
    menu.scrollTop = 0;
}

function bindModelMenu({ inputId, toggleId, menuId, label, manualLabel, getNames }) {
    const input = document.getElementById(inputId);
    const toggle = document.getElementById(toggleId);
    if (!input || !toggle) return;
    const menu = document.createElement("div");
    menu.id = menuId;
    menu.className = "tiandao-model-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", label);
    menu.hidden = true;
    // 放在 body 避免被滚动区域裁切；Tab 退出后继续触发控件的原生焦点顺序。
    document.body.appendChild(menu);

    const options = () => [...menu.querySelectorAll('[role="option"]')];
    const addOption = (text, className, selected, onClick) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = className;
        option.tabIndex = -1;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(selected));
        option.textContent = text;
        option.title = text;
        option.addEventListener("click", onClick);
        menu.appendChild(option);
    };
    const open = (opener, { moveFocus = true, last = false } = {}) => {
        const names = getNames();
        if (!names.length) return;
        if (menu.hidden) {
            closeModelMenu();
            const current = input.value.trim();
            menu.replaceChildren();
            addOption(manualLabel, "tiandao-model-option tiandao-model-manual", !names.includes(current), () => closeModelMenu(input));
            for (const name of names) {
                addOption(name, `tiandao-model-option${name === current ? " selected" : ""}`, name === current, () => {
                    input.value = name;
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                    closeModelMenu(toggle);
                });
            }
            activeModelMenu = { input, toggle, menu, opener };
            menu.hidden = false;
            positionChoiceMenu(menu, input);
            toggle.setAttribute("aria-expanded", "true");
            toggle.querySelector("i")?.classList.replace("fa-chevron-down", "fa-chevron-up");
        }
        if (moveFocus) {
            const items = options();
            (menu.querySelector(".selected") || items[last ? items.length - 1 : 0])?.focus();
        }
    };

    const onTriggerKey = event => {
        if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !toggle.disabled) {
            event.preventDefault();
            event.stopPropagation();
            open(event.currentTarget, { last: event.key === "ArrowUp" });
        } else if (!menu.hidden && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            closeModelMenu(event.currentTarget);
        } else if (!menu.hidden && event.key === "Tab") {
            closeModelMenu();
        }
    };
    input.addEventListener("keydown", onTriggerKey);
    toggle.addEventListener("keydown", onTriggerKey);
    toggle.addEventListener("click", () => {
        if (menu.hidden) open(toggle);
        else closeModelMenu(toggle);
    });
    input.addEventListener("click", () => {
        if (menu.hidden) open(input, { moveFocus: false });
    });
    input.addEventListener("pointerdown", event => {
        if (event.button === 0 && isMobileWidgetViewport() && !toggle.disabled) {
            event.preventDefault();
            open(input);
        }
    });
    input.addEventListener("input", () => {
        if (!menu.hidden) closeModelMenu();
    });
    menu.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.isComposing || !activeModelMenu) return;
        if (event.key === "Escape" || event.key === "Tab") {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
            }
            closeModelMenu(activeModelMenu.opener);
            return;
        }
        const items = options();
        const index = items.indexOf(event.target);
        let next;
        switch (event.key) {
            case "ArrowDown": next = (index + 1) % items.length; break;
            case "ArrowUp": next = (index - 1 + items.length) % items.length; break;
            case "Home": next = 0; break;
            case "End": next = items.length - 1; break;
            default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        items[next]?.focus();
    });
}

function updateModelToggle(toggleId, available) {
    const toggle = document.getElementById(toggleId);
    if (!toggle) return;
    const opened = activeModelMenu;
    if (opened?.toggle === toggle) {
        const focusTarget = opened.menu.contains(document.activeElement)
            ? (available ? toggle : opened.input)
            : null;
        closeModelMenu(focusTarget);
    }
    toggle.disabled = !available;
}

function setFetchedModelNames(names) {
    fetchedModelNames = [...new Set((Array.isArray(names) ? names : [])
        .map(name => String(name || "").trim().slice(0, 200))
        .filter(Boolean))].sort((a, b) => a.localeCompare(b)).slice(0, MAX_FETCHED_MODELS);
    updateModelToggle("tiandao_model_toggle_btn", fetchedModelNames.length > 0);
}

// Only read-only model discovery can switch routes. Never replay a completion
// on a second route after a network failure: the first one may already be billed.
async function lookupModels({ baseUrl, apiKey, transport }, signal, isCurrent) {
    const headers = apiKey ? { Authorization: 'Bearer ' + apiKey } : {};
    const bases = /^https?:\/\/[^/?#]+$/iu.test(baseUrl) ? [baseUrl, baseUrl + '/v1'] : [baseUrl];
    const routes = transport === 'auto' ? ['direct', 'tavern'] : [transport];
    const failures = [];
    for (const route of routes) {
        const host = route === 'tavern';
        const label = host ? '酒馆后端' : '浏览器直连';
        for (const base of bases) {
            if (!isCurrent()) return;
            const request = host ? tavernRequest(base, apiKey, null, getSTContext())
                : { url: apiEndpoint(base, 'models'), options: { method: 'GET', headers } };
            if (!request) {
                failures.push('酒馆后端不可用或地址含查询参数');
                break;
            }
            if (failures.length) updateStatusBar('⏳ ' + failures.at(-1) + '，正在尝试' + label + (base !== baseUrl ? ' /v1' : '') + '…');
            const timeout = !host && transport === 'auto' && getSTContext().getRequestHeaders ? 8000 : 30_000;
            let response, data;
            try {
                response = await fetchWithTimeout(request.url, request.options, timeout, signal);
                if (!isCurrent()) return;
                if (response.ok) {
                    const raw = await readResponseText(response, timeout, signal);
                    if (!isCurrent()) return;
                    data = JSON.parse(raw);
                }
            } catch (error) {
                if (!isCurrent()) return;
                if (error?.name === 'SyntaxError') {
                    failures.push(label + '未返回有效 JSON');
                    continue;
                }
                failures.push(label + (error?.code === 'REQUEST_TIMEOUT' || error?.code === 'RESPONSE_TIMEOUT'
                    ? '超时' : '失败'));
                break;
            }
            if (!response.ok) {
                const reason = label + ' HTTP ' + response.status;
                if (response.status === 401) throw Error(reason + '，认证失败，请检查 Key');
                if (response.status === 429) throw Error(reason + '，请求过于频繁，请稍后重试');
                failures.push(reason);
                if ([404, 405].includes(response.status)) continue;
                break;
            }
            if (data?.error) {
                failures.push(label + '未能获取模型');
                continue;
            }
            const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models
                : Array.isArray(data) ? data : null;
            if (!raw) {
                failures.push(label + '未返回模型列表');
                continue;
            }
            const names = raw.slice(0, MAX_FETCHED_MODELS).map(item =>
                typeof item === 'string' ? item : (item?.id || item?.name || '')).filter(name => typeof name === 'string' && name.trim());
            if (!names.length && base !== bases.at(-1)) continue;
            return { names, base, route, label };
        }
    }
    throw Error([...new Set(failures)].join('，') + '。请核对地址、Key 和渠道的 /models 接口。');
}

function isEmbeddingModelName(name) {
    return /(?:embed|bge|m3e|(?:^|[/_.:-])e5(?:[-/_.:]|$)|gte-|jina|nomic|voyage|mxbai)/i
        .test(String(name || ""));
}

function getVisibleEmbeddingModelNames() {
    const onlyEmbedding = getSettings().embeddingModelFilterOnly !== false;
    return onlyEmbedding
        ? fetchedEmbeddingModelNames.filter(isEmbeddingModelName)
        : fetchedEmbeddingModelNames.slice();
}

function getSelectableEmbeddingModelNames() {
    const filtered = getVisibleEmbeddingModelNames();
    // 某些渠道的向量模型命名不含常见关键词。筛选无命中时仍展示渠道结果，
    // 避免“拉取成功但没有下拉框可选”的假成功。
    return filtered.length > 0 ? filtered : fetchedEmbeddingModelNames.slice();
}

function refreshEmbeddingModelOptions() {
    const visibleNames = getSelectableEmbeddingModelNames();
    const current = String(getSettings().embeddingModel || "").trim();
    const select = document.getElementById("tiandao_emb_model_select");
    if (select) {
        const frag = document.createDocumentFragment();
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "选择已拉取的向量模型";
        frag.appendChild(placeholder);
        for (const name of visibleNames) {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            frag.appendChild(option);
        }
        select.replaceChildren(frag);
        select.hidden = visibleNames.length === 0;
        select.disabled = visibleNames.length === 0;
        select.value = visibleNames.includes(current) ? current : "";
    }
    updateModelToggle("tiandao_emb_model_toggle_btn", visibleNames.length > 0);
    return visibleNames;
}

function setFetchedEmbeddingModelNames(names) {
    fetchedEmbeddingModelNames = [...new Set((Array.isArray(names) ? names : [])
        .map(name => String(name || "").trim().slice(0, 200))
        .filter(Boolean))].sort((a, b) => a.localeCompare(b)).slice(0, MAX_FETCHED_MODELS);
    refreshEmbeddingModelOptions();
}

function bindModelLookup({ buttonId, urlId, keyId, kind, missing, applyNames, transportId, urlSetting }) {
    const button = document.getElementById(buttonId);
    const urlInput = document.getElementById(urlId);
    const keyInput = document.getElementById(keyId);
    const transportInput = transportId && document.getElementById(transportId);
    if (!button || !urlInput || !keyInput) return () => {};

    const readCredentials = () => ({
        baseUrl: urlInput.value.trim().replace(/^(https?:\/\/[^/?#]+)\/+$/iu, '$1'),
        apiKey: keyInput.value.trim(),
        transport: apiTransport(transportInput?.value),
    });
    const sameCredentials = (a, b) => a.baseUrl === b.baseUrl && a.apiKey === b.apiKey && a.transport === b.transport;
    let credentials = readCredentials();
    let active = null;
    const setBusy = busy => button.setAttribute("aria-disabled", String(busy));
    const invalidate = () => {
        credentials = readCredentials();
        const request = active;
        active = null;
        request?.abort();
        setBusy(false);
        applyNames([]);
    };
    const checkCredentials = () => {
        if (!sameCredentials(credentials, readCredentials())) invalidate();
    };
    for (const input of [urlInput, keyInput, transportInput].filter(Boolean)) {
        // 在输入时立即失效，不等待设置的防抖保存。
        input.addEventListener("input", checkCredentials);
        input.addEventListener("change", checkCredentials);
    }

    button.addEventListener("click", async () => {
        if (active) return;
        checkCredentials();
        flushSettingInputs();
        const snapshot = readCredentials();
        if (!snapshot.baseUrl) {
            updateStatusBar(missing, true);
            urlInput.focus();
            return;
        }
        const request = new AbortController();
        const chatKey = getChatKey();
        const isCurrent = () => active === request && !request.signal.aborted
            && isCurrentChat(chatKey) && sameCredentials(snapshot, readCredentials());
        active = request;
        setBusy(true);
        try {
            updateStatusBar(`⏳ 正在拉取${kind}列表…`);
            const result = await lookupModels(snapshot, request.signal, isCurrent);
            if (!isCurrent() || !result) return;
            const { count, note = "" } = applyNames(result.names);
            if (count) {
                const changes = [];
                if (result.base !== snapshot.baseUrl) {
                    getSettings()[urlSetting] = urlInput.value = result.base;
                    changes.push('已补全 /v1');
                }
                if (transportInput && result.route === 'tavern' && snapshot.transport === 'auto') {
                    getSettings().apiTransport = transportInput.value = 'tavern';
                    changes.push('总结已切换到酒馆后端');
                }
                if (changes.length) {
                    credentials = readCredentials();
                    saveSettings();
                }
                // 异步结果不弹出菜单、不改变当前键盘焦点。
                updateStatusBar(`✅ ${result.label}已拉取 ${count} 个${kind}${changes.map(text => '，' + text).join('')}，可用模型栏右侧按钮选择${note}`);
            } else {
                updateStatusBar(`⚠️ 渠道未返回模型列表，请手动输入${kind}名称`, true);
            }
        } catch (error) {
            if (isCurrent()) updateStatusBar(`❌ 拉取${kind}列表失败: ${String(error.message || error).slice(0, 160)}`, true);
        } finally {
            if (active === request) {
                active = null;
                setBusy(false);
            }
        }
    });
    return invalidate;
}

function bindModelLookups() {
    invalidateSummaryModelLookup = bindModelLookup({
        buttonId: "tiandao_fetch_models_btn",
        urlId: "tiandao_api_url",
        keyId: "tiandao_api_key",
        transportId: "tiandao_api_transport",
        urlSetting: "apiUrl",
        kind: "模型",
        missing: "❌ 请先填写 API 地址 (Base URL)",
        applyNames: names => {
            setFetchedModelNames(names);
            return { count: fetchedModelNames.length };
        },
    });
    bindModelLookup({
        buttonId: "tiandao_fetch_embedding_models_btn",
        urlId: "tiandao_emb_url",
        keyId: "tiandao_emb_key",
        urlSetting: "embeddingApiUrl",
        kind: "向量模型",
        missing: "❌ 请先填写 Embedding URL",
        applyNames: names => {
            setFetchedEmbeddingModelNames(names);
            return {
                count: getSelectableEmbeddingModelNames().length,
                note: getVisibleEmbeddingModelNames().length > 0
                    ? ""
                    : "；未识别出向量关键词，已临时显示渠道返回的全部模型",
            };
        },
    });
}

function initFloatingWidget() {
    if (document.getElementById("tiandao_floating_widget")) return;

    applyWidgetAppearance();

    const widget = document.createElement("div");
    widget.id = "tiandao_floating_widget";
    widget.innerHTML = buildWidgetMarkup();
    document.body.appendChild(widget);

    const pill = document.getElementById("tiandao_widget_pill");
    const card = document.getElementById("tiandao_widget_card");
    const closeBtn = document.getElementById("tiandao_widget_close_btn");
    const mainTabList = card.querySelector(".tiandao-segmented-control");
    const tabStoryContent = document.getElementById("tiandao_tab_story_content");
    document.getElementById("tiandao_summary_progress_stop")
        ?.addEventListener("click", requestSummaryTaskStop);

    bindModelMenu({
        inputId: "tiandao_model",
        toggleId: "tiandao_model_toggle_btn",
        menuId: "tiandao_model_menu",
        label: "可用总结模型",
        manualLabel: "手动输入模型名称",
        getNames: () => fetchedModelNames,
    });
    bindModelMenu({
        inputId: "tiandao_emb_model",
        toggleId: "tiandao_emb_model_toggle_btn",
        menuId: "tiandao_emb_model_menu",
        label: "可用向量模型",
        manualLabel: "手动输入向量模型名称",
        getNames: getSelectableEmbeddingModelNames,
    });
    const embModelInput = document.getElementById("tiandao_emb_model");
    const embModelSelect = document.getElementById("tiandao_emb_model_select");
    embModelSelect?.addEventListener("change", () => {
        const name = embModelSelect.value;
        if (!name || !embModelInput) return;
        embModelInput.value = name;
        embModelInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const closeMenuOutside = ({ target }) => {
        const opened = activeModelMenu;
        if (opened && !opened.menu.contains(target) && target !== opened.input && !opened.toggle.contains(target)) {
            closeModelMenu();
        }
    };
    document.addEventListener("pointerdown", closeMenuOutside, true);
    document.addEventListener("focusin", closeMenuOutside);
    window.addEventListener("resize", dismissModelMenu);
    window.addEventListener("scroll", (event) => {
        const menu = activeModelMenu?.menu;
        if (menu && !menu.contains(event.target)) dismissModelMenu();
    }, true);

    // 展开/折叠：展开后用卡片头作为拖拽锚点，胶囊本体暂时隐藏。
    const setWidgetExpanded = (expanded) => {
        pill.setAttribute("aria-expanded", expanded ? "true" : "false");
        if (expanded) {
            // 先按胶囊当前位置决定展开方向，再切换到卡片锚点，避免量到卡片自身。
            isWidgetExpanded = false;
            positionFloatingWidgetCard();
            isWidgetExpanded = true;
            widget.classList.add("tiandao-widget-expanded");
            card.hidden = false;
            pill.style.display = "none";
            positionFloatingWidgetCard();
            mainTabList.querySelector('[aria-selected="true"]').focus({ preventScroll: true });
            updateFloatingWidgetUI();
        } else {
            saveCurrentWidgetScroll();
            delete document.getElementById('tiandao_widget_body').dataset.widgetScrollKey;
            closeModelMenu();
            isWidgetExpanded = false;
            widget.classList.remove("tiandao-widget-expanded");
            card.hidden = true;
            pill.style.display = "inline-flex";
            positionFloatingWidgetCard();
            pill.focus({ preventScroll: true });
        }
    };

    pill.addEventListener("click", () => setWidgetExpanded(true));

    const closeWidget = async (e) => {
        e.stopPropagation();
        setWidgetExpanded(false);
        const memoryData = getChatMemory();
        if (memoryData.lastSummaryError) {
            memoryData.lastSummaryError = null;
            renderStoryRecoveryState(memoryData);
            await saveChatMemory().catch(() => {});
        }
    };
    closeBtn.addEventListener("click", closeWidget);
    card.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
        event.preventDefault();
        if (ledgerOverview?.collapse()) {
            event.stopPropagation();
            return;
        }
        void closeWidget(event);
    });

    const ledgerBody = document.getElementById("tiandao_widget_body_inner");
    ledgerOverview = bindLedgerOverview(ledgerBody, bindWidgetTabs);
    const debugContent = document.getElementById("tiandao_tab_debug_content");
    const characterBody = document.getElementById("tiandao_characters_list");
    characterArchive = bindCharacterArchive(characterBody, WIDGET_THEME_ICONS);
    characterEditors = bindCharacterEditors(characterBody, card, () => chatLoadEpoch + ':' + getStateSaveKey(getSTContext()),
        () => updateFloatingWidgetUI({ forceLedger: true }));
    for (const root of [ledgerBody, characterBody].filter(Boolean)) {
        root.addEventListener("click", (event) => {
            const person = event.target.closest('[data-ledger-person]');
            const jump = event.target.closest('[data-ledger-jump]');
            if (person || jump) {
                if (jump && root !== characterBody) {
                    document.getElementById('tiandao_tab_archive_btn')?.click();
                    document.getElementById('tiandao_book_characters')?.click();
                }
                const source = jump?.closest('[data-ledger-card]');
                const origin = source && { key: source.dataset.ledgerCard, name: source.querySelector('.tiandao-char-name').textContent };
                if (characterBody) selectLedgerCharacter(characterBody, person?.dataset.ledgerPerson || jump?.dataset.ledgerJump);
                characterArchive?.select(origin);
                return;
            }
            const review = event.target.closest('[data-ledger-review]');
            if (review && !review.disabled) {
                const { ledgerReview, recordId } = review.dataset;
                if (['accepted', 'rejected'].includes(ledgerReview)) void changeWorldDecision(recordId, ledgerReview);
                if (['accept', 'reject'].includes(ledgerReview)) void changeFactCandidate(recordId, ledgerReview === 'accept');
                return;
            }
            const itemToggle = event.target.closest("[data-item-toggle]");
            if (itemToggle) {
                const section = itemToggle.closest(".tiandao-char-item-section");
                const list = section?.querySelector(".tiandao-item-list");
                if (!section || !list) return;
                const expand = itemToggle.getAttribute("aria-expanded") !== "true";
                const key = `${getChatKey()}::${itemToggle.dataset.itemToggle || ""}`;
                itemToggle.setAttribute("aria-expanded", expand ? "true" : "false");
                list.hidden = !expand;
                itemToggle.querySelector(".tiandao-item-chevron")?.classList.toggle("expanded", expand);
                if (expand) collapsedInventoryCards.delete(key);
                else collapsedInventoryCards.add(key);
                return;
            }

            if (event.target.closest("[data-reorganize-round-state]")) {
                void reorganizeCurrentRoundState();
                return;
            }
            if (event.target.closest("[data-retry-state]")) {
                const chat = getSTContext().chat || [];
                enqueueLiveStateUpdates(chat, chat.length - 1, { allowSummary: false });
                return;
            }
            const deleteButton = event.target.closest("[data-delete-item]");
            if (deleteButton) {
                deleteLedgerItem(
                    deleteButton.dataset.charName || "",
                    deleteButton.dataset.deleteItem || "",
                    Number(deleteButton.dataset.itemIndex),
                    deleteButton,
                );
            }
        });
        root.addEventListener("change", (event) => {
            const checkbox = event.target.closest(".tiandao-todo-check");
            if (!checkbox) return;
            const completed = checkbox.checked;
            // A rejected edit can leave the cached card in place. Show only the saved state.
            checkbox.checked = !completed;
            updateTodoCompletion(checkbox.dataset.todoId, completed, checkbox.closest('[data-ledger-card]')?.dataset.ledgerCard);
        });
    }
    debugContent?.addEventListener("click", event => {
        if (event.target.closest("[data-restore-player-scores]")) {
            void restorePlayerScores();
            return;
        }
        if (event.target.closest("[data-reorganize-round-state]")) {
            void reorganizeCurrentRoundState();
            return;
        }
        if (!event.target.closest("[data-retry-state]")) return;
        const chat = getSTContext().chat || [];
        enqueueLiveStateUpdates(chat, chat.length - 1, { allowSummary: false });
    });

    document.getElementById('tiandao_widget_body')?.addEventListener('scroll', saveCurrentWidgetScroll, { passive: true });
    bindWidgetTabs(mainTabList, () => {
        closeModelMenu();
        renderFloatingWidgetUI();
        restoreCurrentWidgetScroll();
    }, { onBeforeActivate: saveCurrentWidgetScroll });
    bindWidgetTabs(card.querySelector('.tiandao-bookmarks'), () => {
        // The newly exposed panel must be usable even while the host throttles animation frames.
        renderFloatingWidgetUI();
        restoreCurrentWidgetScroll();
    }, { onBeforeActivate: saveCurrentWidgetScroll });
    bindWidgetTabs(card.querySelector(".tiandao-subtabs"), tab => {
        closeModelMenu();
        renderRetrievalSettings();
        if (tab.id === 'tiandao_settings_data_tab') refreshVectorIndexStatus().catch(() => {});
        restoreCurrentWidgetScroll();
    }, { onBeforeActivate: saveCurrentWidgetScroll });

    document.getElementById("tiandao_injection_copy")?.addEventListener("click", async () => {
        if (lastInjectionPreview?.chatKey !== getChatKey()) return;
        try {
            await navigator.clipboard.writeText(lastInjectionPreview.text);
            updateStatusBar("✅ 已复制注入文本");
        } catch (_) {
            document.getElementById("tiandao_injection_text")?.select();
            updateStatusBar("无法访问剪贴板，已选中文本，请手动复制");
        }
    });
    const storyOrganizeBtn = document.getElementById("tiandao_story_organize_btn");
    if (storyOrganizeBtn) storyOrganizeBtn.addEventListener("click", organizeStoryMemory);
    const storyRangeBtn = document.getElementById("tiandao_story_range_btn");
    if (storyRangeBtn) storyRangeBtn.addEventListener("click", resummarizeStoryRange);
    const storyRebuildAllBtn = document.getElementById("tiandao_story_rebuild_all_btn");
    if (storyRebuildAllBtn) storyRebuildAllBtn.addEventListener("click", rebuildAllStorySummaries);
    bindCleanupPanel();
    const storyRangeMode = document.getElementById("tiandao_story_range_mode");
    const syncStoryRangeModeUi = () => {
        if (!storyRangeBtn || !storyRangeMode) return;
        const mode = storyRangeMode.value;
        const config = {
            fill: { text: "补齐", title: "补齐所选范围内的缺失；若范围内前面有断档，会先补齐前置轮次" },
            view: { text: "筛选", title: "只筛选时间线显示，不调用总结 API" },
            rebuild: { text: "总结", title: "从起始轮重新总结到结束轮" },
        }[mode] || { text: "执行", title: "执行范围操作" };
        storyRangeBtn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> ${config.text}`;
        storyRangeBtn.title = config.title;
    };
    if (storyRangeMode) storyRangeMode.addEventListener("change", syncStoryRangeModeUi);
    syncStoryRangeModeUi();
    const storySortSelect = document.getElementById("tiandao_story_sort_order");
    if (storySortSelect) {
        storySortSelect.addEventListener("change", () => {
            if (storyEditingKey) {
                storySortSelect.value = storySortOrder;
                updateStatusBar("⚠️ 请先保存或取消正在编辑的剧情总结", true);
                return;
            }
            storySortOrder = storySortSelect.value === "asc" ? "asc" : "desc";
            storyPage = 0;
            renderStoryTimeline();
            const body = document.getElementById("tiandao_widget_body");
            if (body) body.scrollTop = 0;
        });
    }
    document.getElementById("tiandao_story_search")?.addEventListener("input", event => {
        storySearchQuery = event.target.value;
        storyPage = 0;
        scheduleArchiveSearch('story', renderStoryTimeline);
    });
    document.getElementById("tiandao_story_scope")?.addEventListener("change", event => {
        storyMemoryScope = event.target.value;
        storyPage = 0;
        renderStoryTimeline();
    });
    document.getElementById("tiandao_story_page_timeline")?.addEventListener("click", event => {
        const pinButton = event.target.closest("[data-pin-memory]");
        if (pinButton) {
            updateMemoryPin(Number(pinButton.dataset.pinMemory), pinButton);
            return;
        }
        const actionBtn = event.target.closest("[data-story-action]");
        if (!actionBtn) return;
        const action = actionBtn.dataset.storyAction;
        const lvl = Number(actionBtn.dataset.lvl);
        const idx = Number(actionBtn.dataset.idx);
        if (action === "edit") window.tiandaoEditStoryEntry?.(lvl, idx);
        else if (action === "resummarize") window.tiandaoResummarizeStoryEntry?.(lvl, idx, actionBtn);
        else if (action === "save") window.tiandaoSaveStoryEntry?.(lvl, idx);
        else if (action === "cancel") window.tiandaoCancelStoryEntry?.();
    });
    const storyRecoverBtn = document.getElementById("tiandao_story_recover_btn");
    if (storyRecoverBtn) storyRecoverBtn.addEventListener("click", recoverPendingSummaries);
    const storyDismissErrorBtn = document.getElementById("tiandao_story_dismiss_error_btn");
    if (storyDismissErrorBtn) storyDismissErrorBtn.addEventListener("click", async () => {
        const memoryData = getChatMemory();
        if (!memoryData.lastSummaryError) return;
        memoryData.lastSummaryError = null;
        await saveChatMemory().catch(() => {});
        renderStoryRecoveryState(memoryData);
        updateFloatingWidgetUI();
    });
    tabStoryContent.addEventListener("click", (event) => {
        const button = event.target.closest("[data-story-page]");
        if (!button || button.disabled) return;
        if (storyEditingKey) {
            updateStatusBar("⚠️ 请先保存或取消正在编辑的剧情总结", true);
            return;
        }
        const pageKey = button.dataset.storyPage;
        if (storySortOrder === "desc") {
            storyPage += pageKey === "older" ? 1 : -1;
        } else {
            storyPage += pageKey === "older" ? -1 : 1;
        }
        storyPage = Math.max(0, storyPage);
        renderStoryTimeline();
        const body = document.getElementById("tiandao_widget_body");
        if (body) body.scrollTop = 0;
    });

    let positionFrame = null;
    const repositionFloatingWidget = () => {
        if (positionFrame !== null) return;
        positionFrame = requestAnimationFrame(() => {
            positionFrame = null;
            positionFloatingWidgetCard();
        });
    };
    widgetLauncher = createWidgetLauncher(widget, pill, repositionFloatingWidget);
    window.addEventListener("resize", repositionFloatingWidget);
    window.addEventListener("orientationchange", repositionFloatingWidget);
    window.visualViewport?.addEventListener("resize", repositionFloatingWidget);
    window.visualViewport?.addEventListener("scroll", repositionFloatingWidget);
    window.addEventListener("scroll", repositionFloatingWidget, { passive: true });
    makeDraggable(widget, pill, { onDragMove: widgetLauncher.move, onDragEnd: widgetLauncher.finish });
    // 卡片头部空白处也可拖拽（按钮与输入框不受影响）；移动端展开后固定在视口中央。
    const cardHeaderEl = card.querySelector(".tiandao-card-header");
    if (cardHeaderEl) {
        makeDraggable(widget, cardHeaderEl, {
            onDragMove: positionFloatingWidgetCard,
            canDrag: () => !(isWidgetExpanded && isMobileWidgetViewport()),
        });
    }
    bindSettingsUI();
    bindModelLookups();
    updateFloatingWidgetUI();
}

/**
 * 根据悬浮胶囊当前在屏幕中的位置，自动决定卡片向左/向右、向上/向下展开，
 * 避免拖到屏幕边缘时看板被遮挡
 */
function positionFloatingWidgetCard() {
    const widget = document.getElementById("tiandao_floating_widget");
    const card = document.getElementById("tiandao_widget_card");
    if (!widget || !card) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const mobile = isMobileWidgetViewport();
    if (!isWidgetExpanded) widgetLauncher.position(mobile);
    if (mobile) {
        card.classList.remove("tiandao-open-leftward", "tiandao-open-rightward", "tiandao-open-upward");
        if (isWidgetExpanded) {
            // 移动端展开面板由铺满视口的外层容器居中，清掉桌面端遗留的内联几何值。
            ["left", "right", "top", "bottom", "width", "height", "max-height"]
                .forEach(prop => card.style.removeProperty(prop));
        }
        return;
    }

    if (isWidgetExpanded) {
        // 展开后外层只保留拖拽锚点；尺寸变化时保留展开方向，并将整个卡片拉回视口。
        const rect = widget.getBoundingClientRect();
        const openRightward = card.classList.contains("tiandao-open-rightward");
        const openUpward = card.classList.contains("tiandao-open-upward");
        const width = Math.min(1080, vw - 20);
        const height = Math.min(750, vh - 20);
        card.classList.toggle("tiandao-open-leftward", !openRightward);
        card.style.width = width + "px";
        card.style.height = height + "px";
        card.style.maxHeight = height + "px";
        card.style.left = openRightward ? "0px" : "";
        card.style.right = openRightward ? "" : "0px";
        card.style.top = openUpward ? "" : "0px";
        card.style.bottom = openUpward ? "0px" : "";

        // offset 不含展开动画的 transform，避免动画期间重绘引起位置漂移。
        const left = rect.left + card.offsetLeft;
        const top = rect.top + card.offsetTop;
        const clampedLeft = Math.min(Math.max(10, left), Math.max(10, vw - width - 10));
        const clampedTop = Math.min(Math.max(10, top), Math.max(10, vh - height - 10));
        if (left !== clampedLeft) {
            widget.style.left = (rect.left + clampedLeft - left) + "px";
            widget.style.right = "auto";
        }
        if (top !== clampedTop) {
            widget.style.top = (rect.top + clampedTop - top) + "px";
            widget.style.bottom = "auto";
        }
        return;
    }

    const rect = widget.getBoundingClientRect();
    const desiredWidth = Math.min(1080, vw - 20);

    // 按左右两侧真正剩余的空间换向。右上角的胶囊右侧空间通常不足，
    // 必须向左展开；不能只看胶囊到屏幕左边缘的距离。
    const spaceRight = Math.max(0, vw - rect.left - 10);
    const spaceLeft = Math.max(0, rect.right - 10);
    const openRightward = spaceRight >= desiredWidth
        && (spaceRight >= spaceLeft || spaceLeft < desiredWidth);
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUpward = spaceBelow < Math.min(340, vh * 0.55) && spaceAbove > spaceBelow;

    card.classList.toggle("tiandao-open-leftward", !openRightward);
    card.classList.toggle("tiandao-open-rightward", openRightward);
    card.classList.toggle("tiandao-open-upward", openUpward);
    card.style.width = desiredWidth + "px";

    // 拖到屏幕中部时两侧都不足以完整容纳卡片，向可用的一侧回拉。
    const proposedLeft = openRightward ? rect.left : rect.right - desiredWidth;
    const maxLeft = Math.max(10, vw - desiredWidth - 10);
    const clampedLeft = Math.min(Math.max(10, proposedLeft), maxLeft);
    const horizontalShift = clampedLeft - proposedLeft;
    if (openRightward) {
        card.style.left = horizontalShift + "px";
        card.style.right = "";
    } else {
        card.style.left = "";
        card.style.right = (-horizontalShift) + "px";
    }

    const fixedHeight = Math.min(750, vh - 20);
    card.style.height = fixedHeight + "px";
    card.style.maxHeight = fixedHeight + "px";

    const proposedTop = openUpward ? rect.bottom - fixedHeight : rect.top;
    const maxTop = Math.max(10, vh - fixedHeight - 10);
    const clampedTop = Math.min(Math.max(10, proposedTop), maxTop);
    const verticalShift = clampedTop - proposedTop;
    if (openUpward) {
        card.style.top = "";
        card.style.bottom = (-verticalShift) + "px";
    } else {
        card.style.top = verticalShift + "px";
        card.style.bottom = "";
    }
}

function makeDraggable(element, handle, { onDragMove, onDragEnd, canDrag = null } = {}) {
    let pointerId = null;
    let startX = 0, startY = 0, baseLeft = 0, baseTop = 0;
    let startRect;
    let moved = false;
    const cardSurface = handle.closest(".tiandao-widget-card");

    handle.style.touchAction = "none";

    // 快速甩向边缘时阻止浏览器接管惯性滚动，否则下一次轻点可能只会停止滚动。
    if (!cardSurface) handle.addEventListener("touchmove", (event) => {
        if (moved && event.cancelable) event.preventDefault();
    }, { passive: false });

    handle.addEventListener("pointerdown", (e) => {
        if (pointerId !== null) return;
        moved = false;
        const interactive = e.target.closest("button, input, select, textarea, .tiandao-chip, summary, a");
        // The native launcher is itself a drag handle; header controls are not.
        if (e.button !== 0 || (interactive && interactive !== handle) || (canDrag && !canDrag(e))) return;
        pointerId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        startRect = (cardSurface || element).getBoundingClientRect();
        if (cardSurface) {
            baseLeft = cardSurface.classList.contains("tiandao-open-rightward") ? startRect.left : startRect.right;
            baseTop = cardSurface.classList.contains("tiandao-open-upward") ? startRect.bottom : startRect.top;
        }
        try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 环境不支持时忽略 */ }
        e.preventDefault();
    });

    handle.addEventListener("pointermove", (e) => {
        if (pointerId === null || e.pointerId !== pointerId) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        if (!cardSurface) {
            onDragMove(startRect, dx, dy);
            return;
        }
        const width = cardSurface.offsetWidth || 120;
        const height = cardSurface.offsetHeight || 40;
        const anchorOffsetX = cardSurface.classList.contains("tiandao-open-rightward") ? 0 : width;
        const anchorOffsetY = cardSurface.classList.contains("tiandao-open-upward") ? height : 0;
        const minLeft = 8;
        const minTop = 8;
        const maxLeft = Math.max(minLeft, window.innerWidth - width - minLeft);
        const maxTop = Math.max(minTop, window.innerHeight - height - minTop);
        const nextLeft = Math.min(Math.max(minLeft, baseLeft + dx - anchorOffsetX), maxLeft);
        const nextTop = Math.min(Math.max(minTop, baseTop + dy - anchorOffsetY), maxTop);
        element.style.left = (nextLeft + anchorOffsetX) + "px";
        element.style.top = (nextTop + anchorOffsetY) + "px";
        element.style.right = "auto";
        element.style.bottom = "auto";
        onDragMove();
    });

    const finishDrag = (e) => {
        if (pointerId === null || e.pointerId !== pointerId) return;
        pointerId = null;
        try { handle.releasePointerCapture(e.pointerId); } catch (_) { /* 忽略 */ }
        if (moved) onDragEnd?.(e.type !== "pointerup");
    };
    handle.addEventListener("pointerup", finishDrag);
    handle.addEventListener("pointercancel", finishDrag);
    handle.addEventListener("lostpointercapture", finishDrag);

    // 拖拽结束后拦截紧接着的 click，避免误触发展开/折叠
    handle.addEventListener("click", (e) => {
        if (moved && e.detail !== 0) {
            moved = false;
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);
}

function updateFloatingWidgetUI({ forceLedger = false } = {}) {
    if (!document.getElementById("tiandao_floating_widget")) return;
    if (forceLedger) pendingLedgerRender.force = true;
    if (floatingUiFrame !== null) return;
    const schedule = typeof window.requestAnimationFrame === "function"
        ? callback => window.requestAnimationFrame(callback)
        : callback => setTimeout(callback, 0);
    floatingUiFrame = schedule(() => {
        floatingUiFrame = null;
        const options = { forceLedger: pendingLedgerRender.force };
        pendingLedgerRender.force = false;
        renderFloatingWidgetUI(options);
    });
}

function renderFloatingWidgetUI({ forceLedger = false } = {}) {
    const settings = getSettings();
    const widget = document.getElementById("tiandao_floating_widget");
    if (!widget) return;

    saveCurrentWidgetScroll();
    applyWidgetAppearance();

    // 悬浮窗同时是唯一设置入口。暂停引擎时保留入口，避免用户无法再次开启。
    widget.style.display = "block";
    renderSummaryProgress();
    renderRecoveryPoints();
    renderInjectionPreview();
    renderRuntimeStats();
    renderLongTermFacts();
    renderRetrievalSettings();
    if (isWidgetExpanded && document.getElementById('tiandao_tab_settings_content')?.hidden === false
        && document.getElementById('tiandao_settings_data')?.hidden === false) refreshVectorIndexStatus().catch(() => {});

    const memoryData = getChatMemory();
    renderPlayerMode(memoryData);
    const pill = document.getElementById("tiandao_widget_pill");
    const badge = document.getElementById("tiandao_widget_badge");
    const bodyInner = document.getElementById("tiandao_widget_body_inner");
    const debugFreshness = document.getElementById("tiandao_debug_ledger_freshness");
    const summaryInfo = document.getElementById("tiandao_widget_summary_info");

    const l0Count = (memoryData.levels?.[0] || []).length;
    const l1Count = (memoryData.levels?.[1] || []).length;
    const l2Count = (memoryData.levels?.[2] || []).length;
    const l3Count = (memoryData.levels?.[3] || []).length;
    const pendingBacklog = getPendingBacklog(getSTContext().chat || [], memoryData);
    const pendingBacklogCount = pendingBacklog.length;
    const summaryError = isActiveChatContext(getSTContext()) ? memoryData.lastSummaryError : null;
    const mergeError = isActiveChatContext(getSTContext()) ? memoryData.lastMergeError : null;
    const l0Chunk = resolveL0RoundsPerSummary(settings);

    if (badge) {
        const pendingLabel = settings.l0MergeMode === "manual"
            ? `待合并 ${pendingBacklogCount}`
            : (pendingBacklogCount < l0Chunk
                ? `L0 ${pendingBacklogCount}/${l0Chunk}`
                : `待补 ${pendingBacklogCount}`);
        const badgeText = getPendingSummarySave()
            ? "待保存"
            : !settings.enabled
                ? "已暂停"
                : isBackfilling && activeBackfillChatKey === getChatKey()
                    ? "回溯中"
                    : activeSummaryChats.has(getChatKey())
                        ? "整理中"
                        : summaryError
                            ? (pendingBacklogCount > 0 ? `重试 ${pendingBacklogCount}/${l0Chunk}` : "需检查")
                            : mergeError
                                ? "待合并"
                                : pendingBacklogCount > 0
                                    ? pendingLabel
                                    : memoryData.lastProcessedRound > 0 ? `第${memoryData.lastProcessedRound}轮` : "就绪";
        badge.textContent = badgeText;
        const dockBadge = document.getElementById("tiandao_dock_badge");
        if (dockBadge) {
            dockBadge.textContent = badgeText;
            dockBadge.classList.toggle('is-round-label', badgeText === `第${memoryData.lastProcessedRound}轮`);
        }
        const round = document.getElementById('tiandao_dock_round');
        const time = document.getElementById('tiandao_dock_time');
        const reviews = document.getElementById('tiandao_review_count');
        if (round) {
            round.hidden = !memoryData.lastProcessedRound || badgeText === `第${memoryData.lastProcessedRound}轮`;
            round.textContent = 'R' + memoryData.lastProcessedRound;
        }
        if (time) {
            time.textContent = memoryData.stateLedger?.time || '';
            time.hidden = !time.textContent || time.textContent === '未知时间';
        }
        if (reviews) {
            const count = memoryData.longTermFacts?.candidates?.length || 0;
            reviews.hidden = !count;
            reviews.textContent = String(count);
            reviews.title = count + ' 条待确认事实';
        }
    }
    if (pill) {
        pill.classList.toggle("tiandao-pill-paused", !settings.enabled);
        pill.setAttribute("aria-label", `打开溯微看板，${badge?.textContent || "就绪"}`);
        pill.title = settings.enabled
            ? `溯微 · ${badge?.textContent || "就绪"}。点击打开看板，拖到左右边缘收起，向内拖出恢复。`
            : "溯微已暂停。点击展开设置，勾选“启用溯微记忆引擎”即可恢复。";
    }
    positionFloatingWidgetCard();

    if (summaryInfo) {
        const tokenText = lastMemoryPromptTokens > 0
            ? ` · 记录~${lastMemoryPromptTokens}tk`
            : "";
        const fadedCount = numOr(memoryData.fadedHistory?.count, 0);
        const fadedText = fadedCount > 0 ? ` · 远史:${fadedCount}` : "";
        const rawVectorCount = (memoryData.rawVectors || []).filter(entry => Array.isArray(entry.embedding)).length;
        const rawVectorText = rawVectorCount > 0 ? ` · 已存原文向量:${rawVectorCount}` : "";
        summaryInfo.textContent = `记忆结构：L0(${l0Count}) L1(${l1Count}) L2(${l2Count}) L3(${l3Count}) · 回溯池:${memoryData.archivePool?.length || 0}${fadedText}${rawVectorText}${tokenText}`;
    }

    if (!bodyInner) return;
    const ledgerVisible = !document.getElementById("tiandao_tab_ledger_content")?.hidden && isWidgetExpanded;
    const debugVisible = !document.getElementById("tiandao_tab_debug_content")?.hidden && isWidgetExpanded;
    const storyVisible = document.getElementById("tiandao_tab_story_content")?.hidden === false && isWidgetExpanded;
    // Reconcile confirmed archive metadata once and share the resulting view across visible panels.
    const needsWorldLedger = (forceLedger || ledgerVisible || (debugFreshness && debugVisible))
        && settings.worldMode && settings.worldMode !== 'off';
    const archiveVisible = isWidgetExpanded && document.getElementById('tiandao_tab_archive_content')?.hidden === false;
    const storyArchiveOpen = archiveVisible && document.getElementById('tiandao_facts_panel')?.hidden;
    const planningMemory = storyArchiveOpen || forceLedger || ledgerVisible || needsWorldLedger || (debugFreshness && debugVisible) ? getPlanningMemory(getSTContext(), memoryData) : null;
    // 生成预览也会刷新总览。保存未决时保留原表单，以便失败后原地重试。
    const savingTodoForm = pendingTodoEdits.has(memoryData) && bodyInner.querySelector('[data-archive-field="todo"] .sw-record-fields');
    if (!savingTodoForm && (forceLedger || ledgerVisible || (debugFreshness && debugVisible))) {
        const memoryBusy = memoryOperationBusy();
        const ledgerFreshness = getLedgerFreshness(memoryData);
        const ctx = getSTContext();
        const scope = getStateSaveKey(ctx);
        const ledgerRenderKey = `${scope}|${JSON.stringify(ledgerUserNames(ctx))}|${memoryBusy}|${JSON.stringify(ledgerFreshness)}|${JSON.stringify(memoryData.stateLedger || {})}`;
        const archiveView = playerArchiveView(planningMemory, ledgerUserNames(ctx));
        const archiveChanges = roundArchiveChanges(planningMemory, getStateLedgerCursor(memoryData), ledgerUserNames(ctx), archiveView);
        const worldRenderKey = JSON.stringify([archiveChanges, settings.worldMode, settings.relationshipMemory, settings.enabled, isHostGenerating(),
            needsWorldLedger ? cachedWorldStoryRecords(archiveView, Infinity, planningMemory.archivePool).filter(({ note }) => note.decision !== 'rejected') : [],
            ledgerFactCandidates(ctx, memoryData)]);
        if (forceLedger || ledgerRenderKey !== lastLedgerRenderKey || worldRenderKey !== lastWorldRenderKey) {
            const restore = captureLedgerDisclosureState(bodyInner, scope);
            bodyInner.innerHTML = buildLedgerHtml(memoryData, ledgerFreshness, { includeFreshness: false, view: "overview", archiveView, archiveChanges, planning: planningMemory });
            restore(() => ledgerOverview?.mount(scope));
            if (debugFreshness) debugFreshness.innerHTML = buildLedgerFreshnessHtml(ledgerFreshness, memoryBusy);
            lastLedgerRenderKey = ledgerRenderKey;
            lastWorldRenderKey = worldRenderKey;
        }
    }

    // 时间线较重，只在剧情页可见时重建，避免每轮总结都刷新隐藏页签。
    if (storyArchiveOpen) {
        renderPlaceArchive(planningMemory);
        renderCharacterArchive(planningMemory, memoryData);
        renderFactionArchive(planningMemory);
        renderWorldStory(planningMemory);
        renderNarrativeArchive(planningMemory);
    }
    if (storyVisible) {
        renderStoryTimeline(memoryData);
        renderStoryRecoveryState(memoryData, pendingBacklog);
    }
    restoreCurrentWidgetScroll();
}

// Cache generated markup, not live DOM with open editors and browser-normalized HTML.
const narrativeViews = new WeakMap();
function renderArchiveSection(section, prefix, categories, planningMemory, resetPage) {
    if (document.getElementById(`tiandao_${section}_panel`)?.hidden !== false) return;
    const list = document.getElementById(`tiandao_${section}_list`);
    const search = document.getElementById(`tiandao_${section}_search`);
    if (!list || !search) return;
    const ctx = getSTContext();
    const scope = getStateSaveKey(ctx);
    const previous = narrativeViews.get(list);
    const sameChat = previous?.scope === scope;
    if (!sameChat) search.value = '';
    const selected = sameChat && document.getElementById(prefix + '-category')?.value || categories[0];
    const memory = planningMemory || getPlanningMemory(ctx, getChatMemory());
    const html = renderNarrativeView({ ...memory, archivePool: playerArchiveView(memory, ledgerUserNames(ctx), { includeLegacyNarrative: true }) }, {
        query: search.value,
        category: resetPage ? selected.split(':')[0] : selected,
        actions: archiveRecordActions,
        enabled: getSettings().narrativeMemory === true,
        allowedCategories: categories,
        theme: document.documentElement?.dataset.swTheme,
        idPrefix: prefix,
    });
    if (!sameChat || previous.html !== html) {
        list.innerHTML = html;
        if (section === 'factions') {
            const help = document.getElementById('sw-flag-guide');
            if (help) bindArchiveHelp(list.querySelector('.sw-empty-help'), help);
        }
        narrativeViews.set(list, { scope, html });
    }
}

function renderFactionArchive(planningMemory = null, resetPage = false) {
    renderArchiveSection('factions', 'td-factions', ['faction'], planningMemory, resetPage);
}

function renderNarrativeArchive(planningMemory = null, resetPage = false) {
    renderArchiveSection('narrative', 'td-narrative', ['focus', 'consequence', 'clue', 'chronicle', 'compare', 'check', 'legacy'], planningMemory, resetPage);
}

function placeCheckProgress(memory, settings, chat) {
    if (!settings.placeMemory) return '地点档案已关闭';
    if (!settings.enabled) return '地点检查已暂停';
    const sources = archiveProgressSources(memory);
    const throughRound = sources.reduce((end, range) => Math.max(end, range.end),
        Math.max(getStateLedgerCursor(memory).round, memory.lastProcessedRound || 0));
    const latest = getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns.at(-1);
    const pending = (latest?.round || 0) - throughRound;
    if (pending < 0) return '地点检查进度待校正';

    const { start, covered, missing, reason } = archiveFieldProgress(sources, 'placeNotes', throughRound, { explicitOnly: true });
    let label = throughRound ? '地点检查进度未知' : '地点待检查';
    if (start !== null && covered >= start) {
        label = start === 1 ? `地点已检查至第 ${covered} 轮`
            : `地点已检查第 ${start === covered ? start : `${start}–${covered}`} 轮`;
    }
    if (missing) return covered < start ? `第 ${missing} 轮地点${reason}` : `${label}（第 ${missing} 轮${reason}）`;
    if (!pending) return label;

    let wait = '等待状态同步';
    if (resolveStateUpdateMode(settings) === 'with_summary') {
        const chunk = resolveL0RoundsPerSummary(settings);
        if (memory.lastSummaryError) wait = '总结待重试';
        else if (settings.l0MergeMode === 'manual' || !settings.autoSummarizePerTurn) wait = '等待手动归档';
        else if (pending < chunk) wait = `等待 L0 分组 ${pending}/${chunk}`;
        else if (pending === chunk && settings.summarizeTiming === 'on_next_send' && latest.idx === chat.length - 1) wait = '等待下次发送';
        else wait = '等待归档';
    }
    return `${label}（${wait}）`;
}

function renderPlaceArchive(planningMemory = null) {
    const panel = document.getElementById('tiandao_places_panel');
    if (!panel || panel.hidden) return;
    const ctx = getSTContext(), settings = getSettings();
    const memory = planningMemory || getPlanningMemory(ctx, getChatMemory());
    const archive = playerArchiveView(memory, ledgerUserNames(ctx));
    bindPlaceArchiveUI().render({
        atlas: cachedBuildPlaceAtlas(archive),
        chat: getStateSaveKey(ctx),
        enabled: settings.placeMemory,
        progress: isActiveChatContext(ctx) ? placeCheckProgress(memory, settings, ctx.chat || []) : '',
        skin: document.documentElement?.dataset.swTheme || 'rose',
    });
}

const archiveSearchTasks = new Map();
function archiveSearchScope() {
    const chatScope = getStateSaveKey(getSTContext());
    let viewScope = '';
    try { viewScope = activeWidgetScrollKey(chatScope); } catch (_) {}
    return `${chatScope}::${viewScope}`;
}
function scheduleArchiveSearch(key, callback) {
    if (!archiveSearchTasks.has(key)) archiveSearchTasks.set(key, createDebouncedTask({
        delay: 100, getScope: archiveSearchScope,
    }));
    archiveSearchTasks.get(key).scheduleTask(callback);
}

function recordActionButtons(scope, disabled) {
    const control = (action, label) => `<button type="button" class="sw-record-action" data-${scope}-action="${action}"
        title="${label}" aria-label="${label}"${disabled ? ' disabled' : ''}>${characterIcon(action)}</button>`;
    return control('edit', '编辑') + control('delete', '删除');
}

function archiveRecordActions(field, record, label = '', recent = false) {
    if (!record) return '';
    const key = archiveRecordKey(getStateSaveKey(getSTContext()), field, record);
    const viewer = field === 'todo' && record.viewerId ? ` data-todo-viewer="${escapeHTML(record.viewerId)}"` : '';
    const readOnly = viewer && record.sourceNote && !sameTodoView(record.note, record.sourceNote);
    return `<div class="sw-record-actions"${recent ? ' data-this-round' : ''} data-archive-field="${field}" data-archive-key="${key}"${viewer}>
        ${label ? '<small>' + escapeHTML(label) + '</small>' : ''}
        ${readOnly ? '<small>此视角只读</small>' : recordActionButtons('archive', memoryOperationBusy() || isHostGenerating())}
    </div>`;
}

function archiveRecordEditor(target, historyCount = 0) {
    const fields = archiveEditFields(target).map(({ name, label, max, initial, choices }) => {
        const attr = `data-archive-input="${name}" class="tiandao-input" maxlength="${max}"`;
        const value = escapeHTML(initial);
        const input = choices ? `<select data-archive-input="${name}" class="tiandao-select">${Object.entries(choices)
            .map(([id, text]) => `<option value="${id}"${initial === id ? ' selected' : ''}>${text}</option>`).join('')}</select>`
            : ['event', 'activity', 'state', 'text', 'observable', 'body'].includes(name)
                ? `<textarea ${attr} rows="2">${value}</textarea>` : `<input ${attr} value="${value}">`;
        const scope = name === 'kind' && historyCount ? `<label class="sw-record-history" hidden>修改范围
            <select class="tiandao-select" data-relation-scope>
                <option value="">请选择修改范围</option>
                <option value="one">仅改本条</option>
                <option value="history">连同此前 ${historyCount} 条一起改</option>
            </select>
            <small>仅改本条时，旧分类里的上一条记录可能重新生效。一起修改时，此前记录只改分类。</small>
        </label>` : '';
        const planLabel = target.field === 'todo' && ['owner', 'people', 'counterparties'].includes(name)
            ? `<span data-plan-label="${name}">${label}</span>` : label;
        const help = target.field === 'todo' && name === 'people' ? '<small data-promise-help></small>' : '';
        return `<label>${planLabel}${input}</label>${help}${scope}`;
    });
    const preview = ['experiences', 'knowledge'].includes(target.field)
        ? '<output data-detail-preview aria-live="polite" hidden></output>' : '';
    const copies = target.copyIds?.length ? '<small class="sw-record-history">这条经历还有 ' + target.copyIds.length
        + ' 份相同记录，保存时将合并并更新成长关联。</small>' : '';
    const audience = target.field === 'todo' ? `<label hidden>结果通知
        <select class="tiandao-select" data-archive-input="resultScope">
            ${target.value.statusAwareIds && !isTodoActive(target.value) ? '<option value="prior" selected>沿用原结果的知情范围</option>' : ''}
            <option value="all">所有已收到安排的人</option>
            <option value="selected">仅通知指定人物</option>
        </select></label>
        <label hidden>收到结果的人（用顿号分隔）
            <input class="tiandao-input" data-archive-input="resultPeople" maxlength="1000" placeholder="填参与人的姓名或唯一别名">
        </label>` : '';
    const notice = target.field === 'todo' && (target.note.viewerPlans || target.note.statusAwareIds) ? `
        <label>补通知<select class="tiandao-select" data-archive-input="noticeScope">
            <option value="none" selected>保持原知情范围</option>
            <option value="plan">告知当前安排</option>
            ${!isTodoActive(target.note) ? '<option value="result">告知安排和结果</option>' : ''}
        </select></label>
        <label hidden>补通知给（顿号分隔）<input class="tiandao-input" data-archive-input="noticePeople" maxlength="1000" placeholder="当事人的姓名或唯一别名"></label>` : '';
    return `<div class="sw-record-fields">${copies}${fields.join('')}${audience}${notice}${preview}<div role="alert"></div>
        <button type="button" class="tiandao-btn tiandao-btn-sm tiandao-btn-primary" data-archive-action="save">保存</button>
        <button type="button" class="tiandao-btn tiandao-btn-sm" data-archive-action="cancel">取消</button></div>`;
}

async function saveArchiveRecord(field, key, patch, historyKeys, todoViewer) {
    if (memoryOperationBusy() || isHostGenerating()) throw Error('请等待当前任务完成后再修改档案');
    const ctx = getSTContext(), memory = getChatMemory();
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const before = clonePlainData(memory), draft = clonePlainData(memory);
    const scope = getStateSaveKey(ctx);
    const change = mergeKey => changeArchiveRecord(draft, scope, field, key, patch, ledgerUserNames(ctx), historyKeys, todoViewer, mergeKey);
    let updatedKey, merged = false;
    try {
        updatedKey = change();
    } catch (error) {
        if (field === 'todo' && error.unlisted) {
            if (!confirm(error.message + '\n仍按未建档人物保存吗？取消可返回修改。')) return;
            patch = { ...patch, confirmUnlisted: error.unlisted };
            updatedKey = change();
        } else if (error.duplicateKey) {
            const growth = field === 'experiences' ? '，关联的成长会一同更新' : '';
            if (!confirm(error.message + '。\n确定合并到已有记录吗？已有记录的时间和来源会保留' + growth + '。\n取消可返回编辑，两条原记录都会保留。')) return;
            updatedKey = change(error.duplicateKey);
            merged = true;
        } else throw error;
    }
    if (field === 'todo' && todoViewer && updatedKey) {
        const revised = locateArchiveRecord(draft, scope, field, updatedKey).note;
        if (!hasCharacterTodoEditor(revised, draft.stateLedger.characters)
            && !confirm('保存后，没有人物能从自己的档案修改这条安排。可在「总览 → 待办」管理。\n仍然保存吗？取消可返回编辑。')) return;
    }
    if (['growth', 'todo', 'experiences', 'knowledge'].includes(field)) {
        stampLatestL0StateSnapshot(draft);
        const latest = draft.archivePool.findLast(entry => entry.level === 0);
        if (latest) draft.levels[0] = draft.levels[0].map(item => item.id === latest.id ? latest : item);
    }
    const checkpoint = checkpointBeforeChange(merged ? '合并档案条目' : historyKeys?.length ? '批量修改往来分类' : patch ? '编辑档案条目' : '删除档案条目', memory);
    if (!checkpoint) throw Error('未能建立恢复点，本次修改未保存');
    try {
        await saveCheckpointedEdit(checkpoint, () => {
            if (field === 'todo') pendingTodoEdits.set(memory, before);
            overwriteMemoryData(memory, draft);
        }, () => overwriteMemoryData(memory, before), { allowAppendedMessages: field === 'todo' });
    } finally {
        if (field === 'todo') pendingTodoEdits.delete(memory);
    }
    if (isActive()) {
        lastCharacterArchiveHtml = '';
        discardCleanupPreview();
    }
    const message = merged ? '档案条目已合并' : historyKeys?.length ? `已修改 ${historyKeys.length + 1} 条往来分类`
        : patch ? '档案条目已更新' : '档案条目已删除';
    await reportSavedMemoryChange(isActive, checkpoint, message);
    return { updatedKey };
}

function bindArchiveRecordUI() {
    // Keep the exact history the user was offered, even if the archive changes before save.
    const historyEditors = new WeakMap();
    const handleRecord = async event => {
        const button = event.target.closest?.('[data-archive-action]');
        const row = button?.closest('[data-archive-key]');
        if (!row || button.disabled) return;
        const { archiveField: field, archiveKey: key } = row.dataset;
        const action = button.dataset.archiveAction;
        const editor = row.querySelector('.sw-record-fields');
        if (action === 'cancel') {
            characterEditors?.cancel(editor);
            editor.remove();
            for (const child of row.children) child.hidden = false;
            row.querySelector('button').focus();
            return;
        }
        try {
            const memory = getChatMemory(), scope = getStateSaveKey(getSTContext());
            const todoViewer = field === 'todo' ? row.dataset.todoViewer || button.closest('[data-ledger-card]')?.dataset.ledgerCard : undefined;
            const target = locateArchiveRecord(memory, scope, field, key, todoViewer);
            if (field === 'experiences' || field === 'knowledge') {
                const owner = button.closest('[data-ledger-card]')?.dataset.ledgerCard;
                if (owner && owner !== target.sourceId) throw Error('人物已变更，请刷新档案后重试');
            }
            if (action === 'edit') {
                const keys = field === 'relationNotes' && !['debt', 'promise'].includes(target.value.kind)
                    ? relationHistoryKeys(memory, scope, key) : [];
                for (const child of row.children) child.hidden = true;
                row.insertAdjacentHTML('beforeend', archiveRecordEditor(target, keys.length));
                const form = row.querySelector('.sw-record-fields');
                if (field === 'todo') {
                    updatePlanEditor(form);
                    form.addEventListener('change', () => updatePlanEditor(form));
                    form.addEventListener('input', e => {
                        if (['people', 'owner', 'counterparties'].includes(e.target.dataset.archiveInput)) updatePlanEditor(form);
                    });
                }
                if (keys.length) {
                    const kind = form.querySelector('[data-archive-input="kind"]');
                    const choice = form.querySelector('[data-relation-scope]');
                    const initial = kind.value;
                    historyEditors.set(form, { keys, initial, choice });
                    kind.addEventListener('change', () => {
                        choice.parentElement.hidden = kind.value === initial;
                        choice.required = kind.value !== initial;
                        choice.value = '';
                        form.querySelector('[role="alert"]').textContent = '';
                    });
                    choice.addEventListener('change', () => {
                        form.querySelector('[role="alert"]').textContent = '';
                    });
                }
                characterEditors?.open(form, target.label);
                row.querySelector('[data-archive-input]').focus();
                return;
            }
            if (action !== 'save' && action !== 'delete') return;
            if (action === 'delete') {
                const summary = target.value.body || target.value.text || target.value.state || target.value.activity || target.value.topic || '';
                const copies = target.copyIds?.length ? '同时删除该人物账本中重复保存的 ' + target.copyIds.length + ' 条相同经历。' : '';
                const note = field === 'todo' ? '所有参与人的同一项安排会同步删除。' : copies + '聊天原文和剧情总结会保留。';
                if (!confirm('确定删除这条' + target.label + '记录？\n' + summary + '\n' + note)) return;
            }
            const patch = action === 'save' ? Object.fromEntries([...editor.querySelectorAll('[data-archive-input]')]
                .map(node => [node.dataset.archiveInput, node.value])) : null;
            let historyKeys;
            const history = historyEditors.get(editor);
            if (history && patch && patch.kind !== history.initial) {
                if (!history.choice.value) {
                    editor.querySelector('[role="alert"]').textContent = '请选择仅改本条，或连同此前记录一起修改分类';
                    history.choice.focus();
                    return;
                }
                if (history.choice.value === 'history') historyKeys = history.keys;
            }
            button.disabled = true;
            const finish = characterEditors?.beginSave(row);
            let result;
            try {
                result = await saveArchiveRecord(field, key, patch, historyKeys, todoViewer);
                if (result && field === 'todo' && !todoViewer) editor?.remove();
            } finally {
                finish?.(result);
            }
        } catch (error) {
            const text = memoryOperationError(error);
            if (editor) editor.querySelector('[role="alert"]').textContent = text;
            updateStatusBar('档案修改失败 · ' + text, true);
        } finally {
            button.disabled = false;
        }
    };
    for (const id of ['tiandao_tab_archive_content', 'tiandao_tab_ledger_content']) {
        document.getElementById(id)?.addEventListener('click', handleRecord);
    }
}

function bindPlaceArchiveUI() {
    const panel = document.getElementById('tiandao_places_panel');
    if (!panel) return;
    if (placeArchive?.panel !== panel) {
        placeArchive = createPlaceArchiveView(panel, {
            scopeOf: () => getStateSaveKey(getSTContext()),
            keyOf: archiveRecordKey,
            actions: archiveRecordActions,
            refresh: renderPlaceArchive,
            search: () => scheduleArchiveSearch('places', renderPlaceArchive),
        });
    }
    return placeArchive;
}

let characterArchiveScope = '', lastCharacterArchiveHtml = '', lastCharacterArchiveList, refreshMvuReader;
const widgetTabScrollMemory = new Map();

function activeWidgetScrollKey(scope = getStateSaveKey(getSTContext())) {
    const activeMain = document.querySelector('#tiandao_widget_card .tiandao-segmented-control [role="tab"][aria-selected="true"]')?.id
        || 'tiandao_tab_ledger_btn';
    if (activeMain === 'tiandao_tab_archive_btn') {
        const sub = document.querySelector('#tiandao_tab_archive_content .tiandao-bookmarks [role="tab"][aria-selected="true"]')?.id || 'tiandao_book_places';
        return `${scope}::archive::${sub}`;
    }
    if (activeMain === 'tiandao_tab_settings_btn') {
        const sub = document.querySelector('#tiandao_tab_settings_content .tiandao-subtabs [role="tab"][aria-selected="true"]')?.id || 'tiandao_settings_run_tab';
        return `${scope}::settings::${sub}`;
    }
    return `${scope}::${activeMain}`;
}

function saveCurrentWidgetScroll() {
    const body = document.getElementById('tiandao_widget_body');
    const key = activeWidgetScrollKey();
    if (!body || document.getElementById('tiandao_widget_card')?.hidden || body.dataset.widgetScrollKey !== key) return;
    ledgerOverview?.remember();
    widgetTabScrollMemory.set(key, body.scrollTop || 0);
}

function restoreCurrentWidgetScroll() {
    const body = document.getElementById('tiandao_widget_body');
    if (!body || document.getElementById('tiandao_widget_card')?.hidden) return;
    const key = activeWidgetScrollKey();
    body.dataset.widgetScrollKey = key;
    body.scrollTop = widgetTabScrollMemory.get(key) ?? 0;
}
function renderCharacterArchive(planningMemory = null, memoryData = null) {
    if (document.getElementById('tiandao_characters_panel')?.hidden !== false
        || document.getElementById('tiandao_tab_archive_content')?.hidden !== false) return;
    const search = document.getElementById('tiandao_characters_search');
    const list = document.getElementById('tiandao_characters_list');
    if (!search || !list) return;
    const ctx = getSTContext(), scope = getStateSaveKey(ctx);
    if (scope !== characterArchiveScope) {
        characterArchiveScope = scope;
        search.value = '';
        lastCharacterArchiveHtml = '';
    }
    memoryData ||= getChatMemory();
    const archive = planningMemory || getPlanningMemory(ctx, memoryData);
    refreshMvuReader?.();
    const { endMessageId } = getStateLedgerCursor(memoryData);
    const relations = cachedBuildRelationshipIndex(getArchiveReadView(archive), memoryData.stateLedger?.characters || {},
        { includeGrowth: true, generationEnd: endMessageId < 0 ? Infinity : endMessageId }, archive.archivePool);
    const html = buildLedgerHtml(memoryData, undefined, {
        view: 'characters', includeFreshness: false, relations, planning: archive, selectedOnly: true,
    });
    if (html !== lastCharacterArchiveHtml || list !== lastCharacterArchiveList) {
        if (characterEditors?.defer()) return;
        characterArchive?.remember();
        const restore = captureLedgerDisclosureState(list, scope);
        list.innerHTML = html;
        restore(() => characterArchive?.mount(scope, memoryData, archive));
        lastCharacterArchiveHtml = html;
        lastCharacterArchiveList = list;
    } else characterArchive?.refresh(memoryData, archive);
}

function buildCharacterRelationships(index, name, characters, enabled, variableEntries, endMessageId, round, growthChanges, blocked) {
    const rows = index ? projectRelationships(index, name, { includeRecords: true })
        .filter(row => !blocked?.(row.target.id) && !blocked?.(row.target.name)) : [];
    const actions = (record, linked) => {
        // A merged attitude and growth share one visible entry, but retain separate edit keys.
        const recent = !record.growth && endMessageId >= 0 && record.endMessageId === endMessageId;
        const relation = record.growth ? '' : archiveRecordActions('relationNotes', record, linked ? '关系' : '', recent);
        const growth = record.growth ? record : linked;
        if (!growth) return relation;
        const changed = growth.point === growth.growth && (growthChanges
            ? growthChanges.has(ledgerGrowthKey(growth.growth)) : round > 0 && growth.point.sourceRound === round);
        return relation + archiveRecordActions('growth', growthRecord(name, growth.growth, growth.point), linked ? '成长' : '', !recent && changed);
    };
    return characterRelations(name, characters, rows, variableEntries, enabled, actions);
}

let worldViewScope = '', worldPage = 0;

// 推进方式已绑定设置事件。空页与原工具栏共用同一个选择框，切换方式时保留焦点和说明弹窗。
function showWorldEmpty(list, mode, theme) {
    let empty = list.firstElementChild;
    if (!empty?.dataset.worldTheme) {
        const focused = document.activeElement === mode;
        list.innerHTML = renderWorldEmpty(theme);
        empty = list.firstElementChild;
        mode.setAttribute('aria-label', '剧情推进方式');
        empty.querySelector('[data-world-mode-slot]').append(mode);
        bindArchiveHelp(empty.querySelector('.sw-empty-help'), empty.querySelector('dialog'));
        if (focused) mode.focus({ preventScroll: true });
    } else if (empty.dataset.worldTheme !== theme) {
        empty.querySelector('.sw-empty-art').innerHTML = renderHourglass(theme);
    }
    empty.dataset.worldTheme = theme;
    empty.dataset.mode = mode.value;
}

function renderWorldStory(planningMemory = null) {
    if (document.getElementById('tiandao_world_panel')?.hidden !== false) return;
    const search = document.getElementById('tiandao_world_search'), filter = document.getElementById('tiandao_world_filter');
    const list = document.getElementById('tiandao_world_list');
    const ctx = getSTContext(), scope = getStateSaveKey(ctx);
    if (scope !== worldViewScope) { worldViewScope = scope; worldPage = 0; search.value = ''; filter.value = 'current'; }
    const mode = document.getElementById('tiandao_world_mode');
    mode.value = resolveWorldMode(getSettings());
    const archiveMemory = planningMemory || getPlanningMemory(ctx, getChatMemory());
    const archivePool = playerArchiveView(archiveMemory, ledgerUserNames(ctx));
    const all = cachedWorldStoryRecords(archivePool);
    const threads = currentWorldThreads(all, { includeRecords: true });
    const versions = worldDeliveryOverview(all, threads, archiveMemory.stateLedger);
    const current = new Set(threads
        .filter(({ note }) => note.stage !== 'resolved').map(record => record.sourceNote ?? record.note));
    const query = search.value.trim().toLowerCase();
    const records = all.filter(({ note }) => (filter.value === 'all' || (filter.value === 'pending'
        ? note.decision === 'pending' : filter.value === 'resolved' ? note.stage === 'resolved' && note.decision === 'accepted'
            : current.has(note) || note.decision === 'pending'))
        && (!query || [note.actor, note.thread, note.activity, note.location, note.region, note.observable, note.channel,
            ...(note.knownBy || []), ...(note.knownIn || []), ...worldEvolutionDetails(note), ...(versions.get(note) || [])]
            .join(' ').toLowerCase().includes(query))).reverse();
    const page = paginateArchive(records, worldPage);
    worldPage = page.page;
    const pages = page.pages;
    document.getElementById('tiandao_world_count').textContent = records.length + ' 条 · ' + (worldPage + 1) + '/' + pages + ' 页';
    document.getElementById('tiandao_world_prev').disabled = worldPage === 0;
    document.getElementById('tiandao_world_next').disabled = worldPage >= pages - 1;
    const label = document.getElementById('tiandao_world_mode_label');
    if (all.length === 0 && !query && filter.value === 'current' && label) {
        showWorldEmpty(list, mode, document.documentElement?.dataset.swTheme || 'rose');
        return;
    }
    if (list.firstElementChild?.dataset.worldTheme) {
        label.after(mode);
        mode.removeAttribute('aria-label');
    }
    const busy = memoryOperationBusy() || isHostGenerating();
    list.innerHTML = page.items.map(record => {
        const { note } = record;
        const receipt = checkDelivery(note);
        const status = { accepted: '已采用', pending: '待审阅', rejected: '已否决' }[note.decision];
        const stage = note.decision === 'accepted' ? (note.stage === 'resolved' ? '已完成' : '进行中')
            : (note.stage === 'resolved' ? '拟完成' : '拟推进');
        const delivery = [receipt.knownAt && '获知于' + receipt.knownAt,
            note.channel && '经' + note.channel, receipt.knownBy?.length && '收信人 ' + receipt.knownBy.join('、'),
            receipt.knownIn?.length && '传至' + receipt.knownIn.join('、')].filter(Boolean).join(' · ');
        return '<div class="tiandao-card-panel" data-world-id="' + escapeHTML(note.id) + '">'
            + '<div class="tiandao-field-caption">' + escapeHTML(note.occurredAt || note.time || '时间不详') + '</div>'
            + '<strong>' + escapeHTML((note.actorType === 'faction' ? '势力 · ' : '') + note.actor + ' · ' + note.thread) + '</strong>'
            + '<div class="tiandao-fact-text">' + escapeHTML(note.activity) + '</div>'
            + (delivery ? '<div class="tiandao-field-caption">' + escapeHTML(delivery) + '</div>' : '')
            + '<div class="tiandao-field-caption">' + escapeHTML([status, note.kind === 'observed' ? '正文记录' : '幕后推演',
                stage, note.impact === 'major' ? '重大变化' : '日常事务', note.region, note.location].filter(Boolean).join(' · ')) + '</div>'
            + (note.observable && note.observable !== note.activity ? '<div class="tiandao-field-caption">' + (note.messageKey ? '消息内容' : '可感知进展') + ' · ' + escapeHTML(note.observable) + '</div>'
                : note.visibility === 'hidden' ? '<div class="tiandao-field-caption">幕后留档</div>' : '')
            + worldEvolutionDetails(note, receipt).map(line => '<div class="tiandao-fact-text">' + escapeHTML(line) + '</div>').join('')
            + (versions.has(note) ? '<details class="tiandao-field-caption"><summary>各方最近收到的版本与传递进度</summary>'
                + versions.get(note).map(line => '<div class="tiandao-fact-text">' + escapeHTML(line) + '</div>').join('') + '</details>' : '')
            + archiveRecordActions('worldNotes', record)
            + (note.kind === 'proposed' && !record.ambiguousId ? ['accepted', 'rejected'].filter(action => action !== note.decision).map(action =>
                '<button type="button" class="tiandao-btn tiandao-btn-sm" data-world-action="' + action + '" ' + (busy ? 'disabled' : '') + '>'
                + (action === 'accepted' ? '采用' : '否决') + '</button>').join('')
                : note.kind === 'proposed' ? '<div class="tiandao-field-caption">记录 ID 重复，暂不能审批</div>' : '') + '</div>';
    }).join('');
    if (!records.length) list.textContent = '暂无匹配进展。选择推进方式后，新的归档会追踪支线，并按故事中的时间与事件生成离场进展。';
}

async function changeWorldDecision(id, decision) {
    if (!['accepted', 'rejected'].includes(decision) || memoryOperationBusy() || isHostGenerating()) return false;
    const ctx = getSTContext(), memory = getChatMemory();
    const planning = getPlanningMemory(ctx, memory);
    const matches = cachedWorldStoryRecords(getArchiveReadView(planning), Infinity, planning.archivePool).filter(item => item.note.id === id);
    if (matches.length !== 1) return false;
    const [record] = matches;
    if (record.note.kind !== 'proposed' || record.note.decision === decision) return false;
    const checkpoint = checkpointBeforeChange('调整剧情进展', memory);
    if (!checkpoint) return false;
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const before = clonePlainData(memory), draft = clonePlainData(memory);
    const sourceEntry = draft.archivePool.find(entry => entry.level === 0 && entry.id === record.sourceId
        && entry.endMessageId === record.endMessageId && entry.worldNotes?.some(note => note.id === id));
    const liveEntry = [...(draft.stateSync?.archives || []), ...(draft.stateSync?.entries || []).flatMap(entry => entry.archiveSource ? [entry.archiveSource] : [])]
        .find(source => liveArchiveId(source) === record.sourceId);
    const owner = sourceEntry || liveEntry;
    if (!owner) return false;
    const atMessageId = ctx.chat.length - 1;
    owner.worldDecisions = [...(owner.worldDecisions || []).filter(item => item.id !== id || item.atMessageId !== atMessageId), { id, decision, atMessageId }];
    try {
        await saveCheckpointedEdit(checkpoint, () => overwriteMemoryData(memory, draft), () => overwriteMemoryData(memory, before));
    } catch (error) {
        checkpoint.rollback();
        if (isActive()) updateStatusBar('剧情进展保存失败 ' + memoryOperationError(error), true);
        return false;
    }
    if (isActive()) renderWorldStory();
    await reportSavedMemoryChange(isActive, checkpoint, decision === 'accepted' ? '剧情进展已采用' : '剧情进展已否决');
    return true;
}

function bindWorldArchiveUI() {
    const mvu = document.getElementById('tiandao_mvu_reader');
    if (mvu) refreshMvuReader = bindMvuReader(mvu, window, () => {
        const ctx = getSTContext(), visible = isActiveChatContext(ctx);
        const chat = visible ? ctx.chat : null;
        const id = chat?.findLastIndex(message => isAiReplyMessage(message, getSettings().includeNativeHidden)) ?? -1;
        return { scope: getStateSaveKey(ctx), chat, id, message: chat?.[id], swipe: chat?.[id]?.swipe_id, visible };
    });
    document.getElementById('tiandao_factions_search')?.addEventListener('input', () => {
        scheduleArchiveSearch('factions', () => renderFactionArchive(null, true));
    });
    document.getElementById('tiandao_factions_list')?.addEventListener('change', event => {
        if (event.target.id !== 'td-factions-category') return;
        renderFactionArchive();
        document.getElementById(event.target.id)?.focus();
    });
    const worldSearch = () => { worldPage = 0; scheduleArchiveSearch('world', renderWorldStory); };
    const worldReset = () => { worldPage = 0; renderWorldStory(); };
    document.getElementById('tiandao_world_search')?.addEventListener('input', worldSearch);
    document.getElementById('tiandao_world_filter')?.addEventListener('change', worldReset);
    document.getElementById('tiandao_world_prev')?.addEventListener('click', () => { worldPage--; renderWorldStory(); });
    document.getElementById('tiandao_world_next')?.addEventListener('click', () => { worldPage++; renderWorldStory(); });
    document.getElementById('tiandao_world_list')?.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-world-action]'), card = button?.closest('[data-world-id]');
        if (card && !button.disabled) await changeWorldDecision(card.dataset.worldId, button.dataset.worldAction);
    });
    document.getElementById('tiandao_world_open')?.addEventListener('click', () => {
        document.getElementById('tiandao_tab_archive_btn').click();
        document.getElementById('tiandao_book_world').click();
    });
}

let factPage = 0;
let factCandidatePage = 0;
let factEditingRevision = null;
let factViewScope = '';
const FACT_PAGE_SIZE = 10;
function renderLongTermFacts() {
    const list = document.getElementById('tiandao_facts_list');
    if (!list) return;
    const ctx = getSTContext(), scope = getStateSaveKey(ctx);
    if (scope !== factViewScope) { factViewScope = scope; factPage = 0; factCandidatePage = 0; factEditingRevision = null; }
    if (factEditingRevision) {
        const editing = getActiveFacts(getPlanningMemory(ctx, getChatMemory())).some(fact => fact.revisionId === factEditingRevision);
        if (editing) return;
        factEditingRevision = null;
    }
    const query = String(document.getElementById('tiandao_facts_search')?.value || '').trim().toLocaleLowerCase();
    const planningMemory = getPlanningMemory(ctx, getChatMemory());
    const facts = getActiveFacts(planningMemory).filter(fact =>
        !query || [fact.text, ...fact.subjects, fact.storyTime].join(' ').toLocaleLowerCase().includes(query));
    const candidates = (planningMemory.longTermFacts?.candidates || []).filter(candidate =>
        !query || [candidate.text, candidate.reason, ...candidate.subjects].join(' ').toLocaleLowerCase().includes(query));
    const candidatePages = Math.max(1, Math.ceil(candidates.length / FACT_PAGE_SIZE));
    factCandidatePage = Math.max(0, Math.min(factCandidatePage, candidatePages - 1));
    const busy = memoryOperationBusy();
    const candidateList = document.getElementById('tiandao_fact_candidates_list');
    if (candidateList) candidateList.innerHTML = candidates.slice(factCandidatePage * FACT_PAGE_SIZE, (factCandidatePage + 1) * FACT_PAGE_SIZE).map(candidate => `
        <div class="tiandao-card-panel" data-fact-candidate-id="${escapeHTML(candidate.id)}">
            <div class="tiandao-field-caption">待你确认 · ${candidate.visibility === 'private' ? '私密' : '公开'}</div>
            <div class="tiandao-fact-text">${escapeHTML(candidate.text)}</div>
            ${candidate.reason ? `<div class="tiandao-field-caption">待确认原因：${escapeHTML(candidate.reason)}</div>` : ''}
            <button type="button" class="tiandao-btn tiandao-btn-sm" data-fact-candidate-action="accept" ${busy ? 'disabled' : ''}>确认保存</button>
            <button type="button" class="tiandao-btn tiandao-btn-sm" data-fact-candidate-action="reject" ${busy ? 'disabled' : ''}>忽略</button>
        </div>`).join('') || '<p class="tiandao-field-caption">暂无待确认事实；候选不会自动进入剧情记忆。</p>';
    const candidateCount = document.getElementById('tiandao_fact_candidates_count');
    if (candidateCount) candidateCount.textContent = `${candidates.length} 条待确认 · ${factCandidatePage + 1}/${candidatePages} 页`;
    const candidatePrev = document.getElementById('tiandao_fact_candidates_prev'), candidateNext = document.getElementById('tiandao_fact_candidates_next');
    if (candidatePrev) candidatePrev.disabled = factCandidatePage === 0;
    if (candidateNext) candidateNext.disabled = factCandidatePage >= candidatePages - 1;
    const pages = Math.max(1, Math.ceil(facts.length / FACT_PAGE_SIZE));
    factPage = Math.max(0, Math.min(factPage, pages - 1));
    list.innerHTML = facts.slice(factPage * FACT_PAGE_SIZE, (factPage + 1) * FACT_PAGE_SIZE).map(fact => `
        <div class="tiandao-card-panel" data-fact-id="${escapeHTML(fact.id)}" data-fact-revision="${escapeHTML(fact.revisionId)}">
            <div class="tiandao-field-caption">${escapeHTML(fact.subjects.join('、'))}${fact.storyTime ? ' · ' + escapeHTML(fact.storyTime) : ''} · ${fact.visibility === 'private' ? '私密' : '公开'}</div>
            <div class="tiandao-fact-text">${escapeHTML(fact.text)}</div>
            <div class="sw-record-actions">${recordActionButtons('fact', busy)}</div>
        </div>`).join('') || '<p class="tiandao-field-caption">暂无匹配事实</p>';
    const count = document.getElementById('tiandao_facts_count');
    if (count) count.textContent = `${facts.length} 条 · ${factPage + 1}/${pages} 页`;
    const prev = document.getElementById('tiandao_facts_prev'), next = document.getElementById('tiandao_facts_next');
    if (prev) prev.disabled = factPage === 0;
    if (next) next.disabled = factPage >= pages - 1;
    const extract = document.getElementById('tiandao_facts_extract');
    if (extract) extract.disabled = busy || !getSettings().longTermMemory;
}

async function changeFactCandidate(id, accept) {
    if (memoryOperationBusy()) return false;
    const ctx = getSTContext(), memory = getChatMemory();
    if (!(memory.longTermFacts?.candidates || []).some(candidate => candidate.id === id)) { renderLongTermFacts(); return false; }
    const checkpoint = checkpointBeforeChange(accept ? '确认长期事实' : '忽略待确认事实', memory);
    if (!checkpoint) return false;
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const before = clonePlainData(memory), draft = clonePlainData(memory);
    try {
        if (accept) acceptFactCandidate(draft, id); else removeFactCandidate(draft, id);
        if (accept) pruneFactVectors(draft);
        await saveCheckpointedEdit(checkpoint, () => overwriteMemoryData(memory, draft), () => overwriteMemoryData(memory, before));
    } catch (error) {
        checkpoint.rollback();
        if (isActive()) updateStatusBar('待确认事实保存失败：' + memoryOperationError(error), true);
        return false;
    }
    if (isActive()) renderLongTermFacts();
    await reportSavedMemoryChange(isActive, checkpoint, accept ? '已确认并保存长期事实' : '已忽略候选事实');
    return true;
}

async function changeLongTermFact(id, revisionId, patch = null) {
    if (memoryOperationBusy()) return false;
    const ctx = getSTContext(), memory = getChatMemory();
    const fact = getActiveFacts(memory).find(item => item.id === id && item.revisionId === revisionId);
    if (!fact) { renderLongTermFacts(); return false; }
    const checkpoint = checkpointBeforeChange(patch ? '编辑长期事实' : '删除长期事实', memory);
    if (!checkpoint) return false;
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const before = clonePlainData(memory), draft = clonePlainData(memory);
    try {
        if (patch) editFact(draft, id, patch);
        else deleteFact(draft, id);
        pruneFactVectors(draft);
        await saveCheckpointedEdit(checkpoint, () => overwriteMemoryData(memory, draft), () => overwriteMemoryData(memory, before));
    } catch (error) {
        checkpoint.rollback();
        if (isActive()) updateStatusBar('事实保存失败：' + memoryOperationError(error), true);
        return false;
    }
    if (isActive()) renderLongTermFacts();
    await reportSavedMemoryChange(isActive, checkpoint, patch ? '长期事实已修改' : '长期事实已删除');
    return true;
}

function bindLongTermFactsUI() {
    document.getElementById('tiandao_facts_search')?.addEventListener('input', () => {
        factPage = 0;
        scheduleArchiveSearch('facts', renderLongTermFacts);
    });
    document.getElementById('tiandao_facts_prev')?.addEventListener('click', () => { factPage--; renderLongTermFacts(); });
    document.getElementById('tiandao_facts_next')?.addEventListener('click', () => { factPage++; renderLongTermFacts(); });
    document.getElementById('tiandao_facts_extract')?.addEventListener('click', () => extractHistoryFacts());
    document.getElementById('tiandao_fact_candidates_prev')?.addEventListener('click', () => { factCandidatePage--; renderLongTermFacts(); });
    document.getElementById('tiandao_fact_candidates_next')?.addEventListener('click', () => { factCandidatePage++; renderLongTermFacts(); });
    document.getElementById('tiandao_fact_candidates_list')?.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-fact-candidate-action]'), card = button?.closest('[data-fact-candidate-id]');
        if (!card || button.disabled) return;
        await changeFactCandidate(card.dataset.factCandidateId, button.dataset.factCandidateAction === 'accept');
    });
    document.getElementById('tiandao_facts_list')?.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-fact-action]'), card = button?.closest('[data-fact-id]');
        if (!card || button.disabled) return;
        const { factId: id, factRevision: revision } = card.dataset;
        const fact = getActiveFacts(getChatMemory()).find(item => item.id === id && item.revisionId === revision);
        if (!fact) return renderLongTermFacts();
        if (button.dataset.factAction === 'delete') {
            if (confirm('删除这条长期事实？')) await changeLongTermFact(id, revision);
        } else if (button.dataset.factAction === 'edit') {
            factEditingRevision = revision;
            card.innerHTML = `<label class="tiandao-field-caption">事实正文<textarea class="tiandao-input" data-fact-text maxlength="2000">${escapeHTML(fact.text)}</textarea></label>
                <label class="tiandao-field-caption">人物（逗号分隔）<input class="tiandao-input" data-fact-subjects value="${escapeHTML(fact.subjects.join('、'))}" /></label>
                <label class="tiandao-field-caption">故事时间<input class="tiandao-input" data-fact-time maxlength="200" value="${escapeHTML(fact.storyTime)}" /></label>
                <label class="tiandao-inline-check"><input type="checkbox" data-fact-private ${fact.visibility === 'private' ? 'checked' : ''} />私密</label>
                <button type="button" class="tiandao-btn tiandao-btn-sm" data-fact-action="save">保存</button>
                <button type="button" class="tiandao-btn tiandao-btn-sm" data-fact-action="cancel">取消</button>`;
        } else if (button.dataset.factAction === 'save') {
            const patch = { text: card.querySelector('[data-fact-text]').value.trim(),
                subjects: card.querySelector('[data-fact-subjects]').value.split(/[,，、]/).map(value => value.trim()).filter(Boolean),
                storyTime: card.querySelector('[data-fact-time]').value.trim(),
                visibility: card.querySelector('[data-fact-private]').checked ? 'private' : 'public' };
            if (!patch.text) return updateStatusBar('事实正文不能为空', true);
            if (await changeLongTermFact(id, revision, patch)) { factEditingRevision = null; renderLongTermFacts(); }
        } else { factEditingRevision = null; renderLongTermFacts(); }
    });
}

let cleanupPreview = null;
const cleanupNode = name => document.getElementById('tiandao_cleanup_' + name);

function discardCleanupPreview() {
    if (!cleanupPreview) return;
    cleanupPreview = null;
    cleanupNode('open').disabled = false;
    cleanupNode('panel').hidden = true;
    cleanupNode('results').textContent = '';
    cleanupNode('summary').textContent = '';
    cleanupNode('open').setAttribute('aria-expanded', 'false');
}

function cleanupAvailable() {
    if (!canOrganizeStoryMemory()) return false;
    if (!isActiveChatContext(getSTContext()) || memoryOperationBusy() || storyEditingKey) {
        updateStatusBar('请先打开聊天，完成当前任务或编辑后再梳理', true);
        return false;
    }
    return true;
}

function syncCleanupButtons() {
    const preview = cleanupPreview;
    if (!preview) return;
    const { busy, pages, plan } = preview;
    const changed = cleanupRangeChanged(preview);
    cleanupNode('open').disabled = busy;
    cleanupNode('close').disabled = busy;
    cleanupNode('review').disabled = busy || changed || !plan.batches.length || plan.calls !== undefined;
    for (const box of cleanupNode('panel').querySelectorAll('input')) box.disabled = busy;
    for (const key of ['from', 'to']) cleanupNode(key).disabled = busy || !pages.all;
    for (const key of ['prev', 'next', 'all']) {
        cleanupNode(key).disabled = busy || !pages[key] || (key !== 'all' && !!plan.error);
    }
    const count = preview.selected.size;
    cleanupNode('apply').disabled = busy || changed || !count;
    cleanupNode('apply').textContent = count ? `应用所选（${count}）` : '应用所选';
}

function renderCleanupPreview() {
    const { plan, selected } = cleanupPreview;
    const { rows, warnings, batches, range, round, calls } = plan;
    cleanupNode('panel').hidden = false;
    cleanupNode('open').setAttribute('aria-expanded', 'true');
    if (plan.error) {
        cleanupNode('summary').textContent = plan.error;
        cleanupNode('results').textContent = '';
        syncCleanupButtons();
        return;
    }
    const status = calls === undefined
        ? `仅本地扫描（原文核对预计 ${batches.length} 批）`
        : `已按原文核对 ${calls} 批`;
    cleanupNode('summary').textContent = `${range} · 账本截至第 ${round} 轮 · ${status} · 共 ${rows.length} 项建议（已勾选 ${selected.size} 项）${plan.history ? ' · 仅校正至今未变的账本项' : ''}`;
    const notes = warnings.length ? `<details class="tiandao-cleanup-warnings"><summary>${warnings.length} 项提示（未直接自动修改的原因）</summary>${warnings.map(note => `<p>${escapeHTML(note)}</p>`).join('')}</details>` : '';
    const quickTools = rows.length ? `<div class="tiandao-cleanup-select-bar">
        <span>预览对比（仅勾选的条目会在点击「应用所选」后写入存档）：</span>
        <span class="tiandao-cleanup-select-links">
            <a href="#" data-cleanup-pick="all">全选 (${rows.length})</a>
            <a href="#" data-cleanup-pick="safe">仅选确定去重 (${rows.filter(r => r.safe).length})</a>
            <a href="#" data-cleanup-pick="none">清空勾选</a>
        </span>
    </div>` : '';
    const suggestions = rows.map((row, i) => {
        const checked = selected.has(i);
        return `<label class="tiandao-cleanup-row">
            <input type="checkbox" data-cleanup-row="${i}" ${checked ? 'checked' : ''} />
            <div>
                <strong>${escapeHTML(row.title)} <span class="sw-ledger-tag">${checked ? '将应用' : '待勾选'}</span>${row.safe ? ' <span class="sw-ledger-tag">确定重复</span>' : ''}</strong>
                <div class="tiandao-cleanup-diff"><span class="tiandao-cleanup-diff-tag">当前</span><del>${escapeHTML(row.before || '无记录')}</del></div>
                <div class="tiandao-cleanup-diff"><span class="tiandao-cleanup-diff-tag is-after">改为</span><ins>${escapeHTML(row.after || '移除重复项')}</ins></div>
            </div>
        </label>`;
    }).join('');
    const empty = !plan.scopes.size
        ? '请先勾选至少一个要检查的范围。'
        : calls === undefined
            ? (batches.length
                ? `本地扫描未发现可直接合并的重复项。如需对照对话原文排查漏记、错位或状态偏差，请点击上方「按原文核对」（预计 ${batches.length} 批）。`
                : '本地扫描未发现可直接合并的重复项，且所选范围暂无可发送核对的完整归档原文。')
            : `已对照 ${calls} 批原文逐段核对，当前勾选范围内未发现有充分原文依据的差异，无需修改。`;
    cleanupNode('results').innerHTML = notes + quickTools + (suggestions || `<p class="tiandao-cleanup-notice">${empty}</p>`);
    syncCleanupButtons();
}

function cleanupRangeChanged({ pages: { current } }) {
    return !!current && (Number(cleanupNode('from').value) !== current.start || Number(cleanupNode('to').value) !== current.end);
}

function showCleanupRange(pages) {
    for (const [key, field] of [['from', 'start'], ['to', 'end']]) {
        const input = cleanupNode(key);
        input.min = pages.all?.start ?? 1;
        input.max = pages.all?.end ?? '';
        input.value = pages.current?.[field] || '';
    }
}

function openCleanupPreview(selection = null) {
    if (!cleanupAvailable()) return;
    const ctx = getSTContext(), chat = ctx.chat || [], memory = currentMemoryReference(ctx);
    if (!memory) return updateStatusBar('当前聊天暂无记忆');
    const active = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const hidden = getSettings().includeNativeHidden;
    const signature = recoveryChatSignature(chat);
    const baseline = buildMemoryUpdateBaseline(memory);
    const valid = () => active() && getSettings().includeNativeHidden === hidden && recoveryChatSignature(chat) === signature
        && buildMemoryUpdateBaseline(memory) === baseline;
    const scopes = Array.from(cleanupNode('panel').querySelectorAll('[data-cleanup-scope]:checked'), box => box.dataset.cleanupScope);
    const pages = cleanupPages(memory, selection);
    showCleanupRange(pages);
    const plan = scanMemoryCleanup(memory, getCachedRoundIndex(chat, hidden).aiTurns, scopes, pages.current);
    const selected = new Set();
    plan.rows.forEach((row, i) => { if (row.safe) selected.add(i); });
    cleanupPreview = { plan, pages, selected, valid, signature, busy: false };
    renderCleanupPreview();
}

function currentCleanupPreview() {
    if (!cleanupPreview || cleanupPreview.busy || cleanupPreview.plan.error || cleanupRangeChanged(cleanupPreview) || !cleanupAvailable()) return null;
    if (cleanupPreview.valid()) return cleanupPreview;
    discardCleanupPreview();
    updateStatusBar('聊天或记忆已变化，请重新打开梳理预览', true);
    return null;
}

async function reviewCleanupPreview() {
    flushSettingInputs();
    const preview = currentCleanupPreview();
    if (!preview || preview.plan.calls !== undefined) return;
    const { plan } = preview, total = plan.batches.length;
    if (!total || !confirm(`${plan.range}，预计 ${total} 批。将发送对应的已归档原文及所选记录至总结 API，每批调用一次，可能产生费用。只生成建议，确定核对吗？`)) return;
    const ctx = getSTContext(), settings = { ...getSettings() };
    const task = beginSummaryTask({ label: '按原文核对旧档', total });
    if (!task) return;
    task.skipFactVectorSync = true;
    const signal = task.controller.signal;
    const check = () => {
        if (signal.aborted || cleanupPreview !== preview || isHostGenerating() || !preview.valid()) throw Error('聊天或记忆已变化，已停止核对');
    };
    preview.busy = true;
    syncCleanupButtons();
    try {
        let current = 0;
        preview.plan = await reviewMemoryCleanup(plan, ({ entry, turns }) => {
            updateSummaryTask(task, { current: ++current, detail: `核对第 ${entry.roundRange} 轮，尚未写入` });
            return turns.length === 1 ? buildTurnSummaryInput(ctx.chat, turns[0].idx, settings, ctx, turns[0])
                : buildL0GroupSummaryInput(ctx.chat, turns, settings, ctx);
        }, messages => callIndependentLLM(settings, messages, { signal }), check);
        check();
        renderCleanupPreview();
        const totalRows = preview.plan.rows.length;
        const checkedRows = preview.selected.size;
        updateStatusBar(totalRows
            ? `原文核对完成：共 ${totalRows} 项建议（已勾选 ${checkedRows} 项），请勾选确认后点击「应用所选」保存`
            : '原文核对完成：未发现有充分原文依据的差异，当前记录无需修改');
    } catch (error) {
        if (cleanupPreview === preview) updateStatusBar(signal.aborted ? '已停止核对，未修改存档' : '核对失败，未修改存档：' + memoryOperationError(error), !signal.aborted);
    } finally {
        finishSummaryTask(task);
        preview.busy = false;
        if (cleanupPreview === preview) syncCleanupButtons();
        updateFloatingWidgetUI();
    }
}

async function applyCleanupPreview() {
    const preview = currentCleanupPreview();
    if (!preview?.selected.size) return;
    const { plan, selected, signature } = preview;
    const ctx = getSTContext(), metadata = ctx.chatMetadata || window.chat_metadata;
    const key = getStateSaveKey(ctx), endMessageId = ctx.chat.length - 1;
    let draft;
    try { draft = applyMemoryCleanup(plan.memory, plan, selected); }
    catch (error) { return updateStatusBar(memoryOperationError(error), true); }
    if (!draft) return updateStatusBar('所选记录没有变化');
    if (!confirm(`应用 ${selected.size} 项修改？保留聊天原文和全部剧情总结。`)) return;
    const checkpoint = checkpointBeforeChange('重新梳理 · 保留剧情', plan.memory);
    if (!checkpoint) return;
    const recoveryBefore = captureRecoveryMetadata(metadata);
    const before = clonePlainData(plan.memory);
    const load = chatLoadEpoch;
    const active = () => chatLoadEpoch === load && getStateSaveKey(getSTContext()) === key && getSTContext().chat === ctx.chat;
    preview.busy = true;
    syncCleanupButtons();
    try {
        await saveReplacementMemory(checkpoint, draft);
    } catch (error) {
        const retry = metadata.tiandao_memory === plan.memory && buildMemoryUpdateBaseline(plan.memory) === buildMemoryUpdateBaseline(before)
            && recoveryChatSignature(ctx.chat) === signature && (!checkpoint.created || checkpoint.recoveryDraft);
        if (retry) retainPendingSummarySave(key, plan.memory, { kind: 'cleanup', before, draft, signature, endMessageId,
            roundNumber: plan.round, roundRange: plan.range, recoveryBefore, recoveryDraft: checkpoint.recoveryDraft || recoveryBefore });
        if (active()) {
            updateStatusBar(retry ? '保存未确认，请重试保存，无需再次核对' : '未保存梳理结果：' + memoryOperationError(error), true);
            updateFloatingWidgetUI();
        }
        return;
    } finally {
        if (cleanupPreview === preview) discardCleanupPreview();
    }
    await reportSavedMemoryChange(active, checkpoint, `已应用 ${selected.size} 项修改，剧情总结保持不变`);
}

function bindCleanupPanel() {
    const panel = cleanupNode('panel');
    if (!panel) return;
    cleanupNode('open').setAttribute('aria-expanded', 'false');
    cleanupNode('open').addEventListener('click', () => {
        if (cleanupPreview) discardCleanupPreview();
        else openCleanupPreview();
    });
    function rescan(selection, scope) {
        const preview = cleanupPreview;
        if (!preview || preview.busy) return;
        if (!cleanupAvailable() || (preview.plan.calls && !confirm('更改范围会清除本次原文核对建议，重新进行本地检查。继续吗？'))) {
            if (scope) scope.checked = !scope.checked;
            showCleanupRange(preview.pages);
            syncCleanupButtons();
            return;
        }
        openCleanupPreview(selection);
    }
    for (const key of ['prev', 'next', 'all']) cleanupNode(key).addEventListener('click', () => {
        const selection = cleanupPreview?.pages[key];
        if (selection) rescan(selection);
    });
    const isRange = box => box === cleanupNode('from') || box === cleanupNode('to');
    panel.addEventListener('input', event => {
        if (isRange(event.target)) syncCleanupButtons();
    });
    function commitRange(event) {
        if (!isRange(event.target) || !cleanupPreview || !cleanupRangeChanged(cleanupPreview)) return;
        rescan({ start: Number(cleanupNode('from').value), end: Number(cleanupNode('to').value) });
    }
    panel.addEventListener('focusout', commitRange);
    panel.addEventListener('keydown', event => {
        if (event.key === 'Enter' && isRange(event.target)) {
            event.preventDefault();
            commitRange(event);
        }
    });
    panel.addEventListener('click', event => {
        const pick = event.target?.closest?.('[data-cleanup-pick]');
        if (!pick || !cleanupPreview || cleanupPreview.busy) return;
        event.preventDefault();
        const mode = pick.dataset.cleanupPick;
        cleanupPreview.selected.clear();
        if (mode === 'all') cleanupPreview.plan.rows.forEach((_, i) => cleanupPreview.selected.add(i));
        else if (mode === 'safe') cleanupPreview.plan.rows.forEach((row, i) => { if (row.safe) cleanupPreview.selected.add(i); });
        renderCleanupPreview();
    });
    panel.addEventListener('change', event => {
        const box = event.target;
        if (!cleanupPreview || cleanupPreview.busy) return;
        if (isRange(box)) {
            commitRange(event);
        } else if (box.dataset.cleanupScope) {
            rescan(cleanupPreview.pages.current, box);
        } else if (box.dataset.cleanupRow !== undefined) {
            const index = Number(box.dataset.cleanupRow);
            if (box.checked) cleanupPreview.selected.add(index);
            else cleanupPreview.selected.delete(index);
            renderCleanupPreview();
        }
    });
    cleanupNode('close').addEventListener('click', discardCleanupPreview);
    cleanupNode('review').addEventListener('click', reviewCleanupPreview);
    cleanupNode('apply').addEventListener('click', applyCleanupPreview);
}

async function extractHistoryFacts() {
    flushSettingInputs();
    if (!getSettings().longTermMemory || memoryOperationBusy()) return;
    const ctx = getSTContext(), chat = ctx.chat || [], memory = getChatMemory();
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const settings = { ...getSettings() };
    const knownSources = new Set([
        ...(memory.longTermFacts?.scannedSources || []),
        ...(memory.longTermFacts?.revisions || []).flatMap(revision => revision.sources || []),
    ].map(source => JSON.stringify(source)));
    const turns = getCachedRoundIndex(chat, settings.includeNativeHidden).aiTurns.filter(turn => {
        const source = buildFactSource({ roundNumber: turn.round, startMessageId: turn.window.startMessageId,
            endMessageId: turn.idx, sourceFingerprint: recoveryChatSignature(chat.slice(0, turn.idx + 1)) }, 'history');
        return !knownSources.has(JSON.stringify(source));
    });
    if (!turns.length) return updateStatusBar('暂无需要提取的旧历史');
    if (!confirm(`从 ${turns.length} 轮旧历史提取长期事实？共 ${turns.length} 批，每批调用一次总结 API，可随时停止；已保存批次（含空结果）会跳过。`)) return;
    const stage = prepareRecoveryCheckpoint('提取旧历史事实', memory);
    if (!stage) return;
    const isActive = captureChatSaveIdentity(ctx, metadata), epoch = summaryEpoch, key = getStateSaveKey(ctx);
    const task = beginSummaryTask({ label: '提取长期事实', total: turns.length, canCancel: true });
    if (!task) return;
    const signal = task.controller.signal;
    let saved = 0;
    try {
        for (const turn of turns) {
            const signature = recoveryChatSignature(chat.slice(0, turn.idx + 1));
            const valid = () => isActive() && epoch === summaryEpoch && !signal.aborted
                && settings.longTermMemory && getSettings().longTermMemory
                && recoveryChatSignature(chat.slice(0, turn.idx + 1)) === signature;
            if (!valid()) break;
            updateSummaryTask(task, { current: saved, roundNumber: turn.round, detail: `正在提取第 ${turn.round} 轮（${saved}/${turns.length} 批已保存）` });
            const input = await buildTurnSummaryInput(chat, turn.idx, settings, ctx, turn);
            if (!valid()) break;
            if (!input) { saved++; continue; }
            const before = clonePlainData(memory), draft = clonePlainData(memory);
            const result = await extractLongTermFacts(settings, draft, { ...input, sourceFingerprint: signature }, { signal, shouldCommit: valid });
            if (!result || !valid()) break;
            const recoveryBefore = captureRecoveryMetadata(metadata);
            const checkpoint = saved === 0 ? stage() : { metadata, created: false, rollback() {} };
            if (!checkpoint) break;
            pruneFactVectors(draft);
            overwriteMemoryData(memory, draft);
            const canRollback = captureMemoryRollbackGuard(metadata);
            try { await saveChatMemory(); }
            catch (error) {
                if (!canRollback()) {
                    checkpoint.rollback();
                    if (isActive()) updateStatusBar('原文或记忆已变化，已丢弃过期的事实提取结果', true);
                    return;
                }
                const recoveryDraft = captureRecoveryMetadata(metadata);
                overwriteMemoryData(memory, before);
                checkpoint.rollback();
                retainPendingSummarySave(key, memory, { kind: 'facts', before, draft,
                    signature, endMessageId: turn.idx, roundNumber: turn.round, roundRange: String(turn.round),
                    recoveryBefore, recoveryDraft });
                if (isActive()) updateStatusBar('事实已提取，保存未确认；请重试保存，不会重新调用 API', true);
                return;
            }
            saved++;
            updateSummaryTask(task, { current: saved, detail: `已保存 ${saved}/${turns.length} 批` });
        }
        if (isActive()) {
            await refreshPromptInjection('', { skipRetrieval: true });
            updateStatusBar(`长期事实提取${saved < turns.length ? '已停止' : '完成'}，已保存 ${saved}/${turns.length} 批`);
        }
    } catch (error) {
        if (isActive()) updateStatusBar(signal.aborted ? `已停止，保留 ${saved} 批已保存事实` : '事实提取失败：' + memoryOperationError(error), !signal.aborted);
    } finally {
        finishSummaryTask(task);
        if (isActive()) { updateFloatingWidgetUI(); scheduleFactVectorSync(ctx, memory); }
    }
}

function escapeHTML(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** Describe the saved snapshot, including the newest turn intentionally deferred until next send. */
function getLedgerFreshness(memoryData) {
    const ctx = getSTContext();
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    const roundIndex = getCachedRoundIndex(chat, getSettings().includeNativeHidden);
    const turns = roundIndex.aiTurns;
    const stateCursor = getStateLedgerCursor(memoryData);
    const snapshotEnd = stateCursor.endMessageId;
    const snapshotRound = stateCursor.round;
    const latestRound = turns.at(-1)?.round || 0;
    const coveredRound = roundIndex.roundByIndex.get(snapshotEnd)
        ?? turns.findLast(turn => turn.idx <= snapshotEnd)?.round ?? 0;
    const pendingRounds = Math.max(0, latestRound - coveredRound);
    let newerPlayerMessage = false;
    for (let i = chat.length - 1; i > snapshotEnd; i--) {
        if (chat[i]?.is_user && !chat[i]?.is_system) {
            newerPlayerMessage = true;
            break;
        }
    }
    const outOfRange = snapshotEnd >= chat.length || snapshotRound > latestRound;
    const stale = snapshotRound === 0 || pendingRounds > 0 || newerPlayerMessage || outOfRange;
    const title = snapshotRound > 0 ? "账本快照 · 截至第 " + snapshotRound + " 轮" : "账本尚未同步";
    let detail;
    if (outOfRange) {
        detail = "快照超出当前剧情范围，待校正；请以当前剧情为准。";
    } else if (snapshotRound === 0) {
        detail = "最新已完成第 " + latestRound + " 轮，尚无已归档的状态快照；账本将在 L0 总结成功并保存后更新。";
    } else if (pendingRounds > 0) {
        detail = "最新已完成第 " + latestRound + " 轮，" + pendingRounds + " 轮尚未同步；位置、穿戴和道具以之后的剧情为准。";
    } else if (newerPlayerMessage) {
        detail = "有新的玩家消息尚未同步；状态以之后的剧情为准。";
    } else {
        detail = "已同步至该轮结束；后续变化将在下一次 L0 总结成功并保存后更新。";
    }
    const mode = resolveStateUpdateMode(getSettings());
    const archiveProgress = getArchiveSyncProgress(memoryData, getSettings(), stateCursor.round);
    if (mode !== "with_summary") detail = detail.replace("账本将在 L0 总结成功并保存后更新", "账本将在回复完成后的状态同步成功并保存后更新")
        .replace("后续变化将在下一次 L0 总结成功并保存后更新", "后续变化将在下一次回复完成并同步成功后更新");
    if (memoryData.stateSync?.lastError) detail += " 状态同步失败：" + memoryData.stateSync.lastError.message;
    const story = memoryData.stateLedger?.statusStory;
    const scene = story?.round === snapshotRound ? story.scene : null;
    const sceneText = scene ? [scene.date + ' ' + scene.time, scene.place, scene.sky, scene.stage, scene.countdown].filter(Boolean).join(' · ') : '';
    return { snapshotRound, latestRound, pendingRounds, stale: stale || Boolean(memoryData.stateSync?.lastError), title, detail, mode, archiveProgress, sceneText };
}

// The read view omits successful empty checks. Use the original L0 and live sources for coverage.
function archiveProgressSources(memory) {
    return [...(memory.archivePool || []), ...(memory.stateSync?.archives || []),
        ...(memory.stateSync?.entries || []).flatMap(entry => entry.archiveSource ? [entry.archiveSource] : [])]
        .map(record => ({ record, ...parseRoundRange(record.roundRange) }))
        .filter(range => range.start > 0)
        .sort((left, right) => left.start - right.start);
}

function archiveFieldProgress(sources, field, throughRound, { explicitOnly = false } = {}) {
    // Diagnostics retain their round-one baseline and legacy note fallback. The place panel
    // can only attest to checks from the first explicit result, including a failed attempt.
    let start = explicitOnly ? null : 1, covered = 0;
    for (const range of sources) {
        const { record } = range;
        const issue = record.archiveIssues?.includes(field);
        if (!issue && !record.processed?.includes(field) && !record.archiveProcessed?.includes(field)
            && (explicitOnly || !record[field]?.length)) continue;
        if (start === null) {
            start = range.start;
            covered = start - 1;
        }
        if (range.start > covered + 1) break;
        if (!issue) covered = Math.max(covered, range.end);
    }
    const missing = start !== null && covered < throughRound ? covered + 1 : null;
    const problem = missing && sources.find(range => range.start <= missing && range.end >= missing
        && range.record.archiveIssues?.includes(field))?.record;
    const reason = problem ? (problem[field]?.length ? '部分无效' : '校验失败') : '待同步';
    return { start, covered, missing, reason };
}

function getArchiveSyncProgress(memoryData, settings, throughRound) {
    const labels = { placeNotes: '地点', relationNotes: '往来', narrativeNotes: '剧情', worldNotes: '世界' };
    const enabled = [settings.placeMemory === true && 'placeNotes', settings.relationshipMemory === true && 'relationNotes',
        settings.narrativeMemory === true && 'narrativeNotes', settings.worldMode && settings.worldMode !== 'off' && 'worldNotes']
        .filter(Boolean);
    if (!enabled.length) return '';
    const sources = archiveProgressSources(memoryData);
    const descriptions = enabled.map(field => {
        const { covered, missing, reason } = archiveFieldProgress(sources, field, throughRound);
        return labels[field] + '至 ' + covered + ' 轮' + (missing ? '（第 ' + missing + ' 轮' + reason + '）' : '');
    });
    const cadence = resolveStateUpdateMode(settings) === 'with_summary'
        ? ' · 随 L0 分组更新' : ' · 随状态同步';
    return descriptions.join('，') + cadence;
}

/**
 * 渲染剧情状态账本与可选的同步提示。
 */
function buildLedgerFreshnessHtml(freshness, memoryBusy = false, showReorganize = true) {
    const canRetry = getSettings().enabled && freshness.mode !== 'with_summary' && freshness.pendingRounds > 0;
    const canReorganize = showReorganize && freshness.latestRound > 0;
    return `<div class="tiandao-ledger-freshness${freshness.stale ? " is-stale" : ""}" role="status">
        <strong>${escapeHTML(freshness.title)}</strong>
        <span>${escapeHTML(freshness.detail)}</span>
        ${freshness.sceneText ? '<span>状态栏 · ' + escapeHTML(freshness.sceneText) + '</span>' : ''}
        ${freshness.archiveProgress ? `<span>档案核验：${escapeHTML(freshness.archiveProgress)}</span>
            ${/校验失败/.test(freshness.archiveProgress) ? '<small class="tiandao-field-caption">档案核验失败表示该轮分类证据未通过校验，不等同于状态账本同步失败。可在诊断页重新梳理或按原文核对。</small>' : ''}` : ''}
        <div class="sw-ledger-actions">
            ${showReorganize && freshness.snapshotRound > 0 ? '<button type="button" data-restore-player-scores class="tiandao-btn tiandao-btn-sm" '
                + (memoryBusy ? 'disabled ' : '') + 'title="仅补齐账本对应回复中角色指向玩家的缺项，保留已有数值">补录第 '
                + freshness.snapshotRound + ' 轮关系数值（本地）</button>' : ''}
            ${canRetry ? `<button type="button" data-retry-state class="tiandao-btn tiandao-btn-sm" ${memoryBusy ? "disabled" : ""}>${freshness.mode === "main_response" ? "重新读取正文状态（不调用 API）" : "同步状态（调用 API）"}</button>` : ""}
            ${canReorganize ? `<button type="button" data-reorganize-round-state class="tiandao-btn tiandao-btn-sm" ${memoryBusy ? "disabled" : ""} title="${freshness.mode === "main_response" ? "重新解析本轮回复中的状态区块，不改动剧情总结" : "基于上一轮状态快照重新提取本轮状态账本，不改动剧情总结"}">重新整理本轮状态</button>` : ""}
        </div>
    </div>`;
}

let ledgerViewScope = '', ledgerSelection = '';

function syncLedgerViewScope(scope) {
    if (ledgerViewScope === scope) return;
    ledgerViewScope = scope;
    ledgerSelection = '';
}

function ledgerUserNames(ctx) {
    const mode = currentMemoryReference(ctx)?.playerMode;
    return mode === 'observer' ? [] : playerNamesThrough(ctx.chat, ctx.name1).filter(name => !isObserver(mode, name));
}

function ledgerReaderFilter(memory, ctx) {
    const playerMode = memory.playerMode;
    if (!isObserver(playerMode, ctx.name1)) return null;
    const perspective = playerContext({ primaryName: ctx.name1, playerMode,
        playerNames: playerNamesThrough(ctx.chat, ctx.name1) });
    return readerFilter(perspective, memory.stateLedger?.characters);
}

function ledgerFactCandidates(ctx, memoryData) {
    if (!getSettings().longTermMemory) return [];
    const saved = confirmedMemories.get(ctx.chatMetadata || window.chat_metadata) || memoryData;
    return saved.longTermFacts?.candidates || [];
}

// 人物名录始终完整。未挂载的详情按需生成，由人物视图按聊天和人物恢复阅读位置。
function selectLedgerCharacter(root, name) {
    const cards = [...root.querySelectorAll('[data-ledger-card]')];
    const selected = cards.find(card => card.dataset.ledgerCard === (name || ledgerSelection))
        || (!name ? cards.find(card => !card.hidden) : null);
    if (!selected && name && root.id === 'tiandao_characters_list'
        && [...root.querySelectorAll('[data-ledger-person]')].some(item => item.dataset.ledgerPerson === name)) {
        syncLedgerViewScope(getStateSaveKey(getSTContext()));
        ledgerSelection = name;
        renderCharacterArchive();
        root.querySelector('[data-ledger-person][aria-pressed=true]')?.focus({ preventScroll: true });
        return;
    }
    if (!selected) return;
    const body = document.getElementById('tiandao_widget_body');
    const bodyScroll = body?.scrollTop;
    syncLedgerViewScope(getStateSaveKey(getSTContext()));
    ledgerSelection = selected.dataset.ledgerCard;
    for (const button of root.querySelectorAll('[data-ledger-person]')) {
        const active = button.dataset.ledgerPerson === ledgerSelection;
        button.setAttribute('aria-pressed', String(active));
        if (active) button.focus({ preventScroll: true });
    }
    for (const card of cards) card.hidden = card !== selected;
    selected.parentElement.prepend(selected);
    if (body) body.scrollTop = bodyScroll;
}

function captureLedgerDisclosureState(root, scope) {
    const sameChat = root.dataset.ledgerScope === scope;
    // 新消息会刷新总览的同步提示。只把未提交的原表单放回同一聊天、同一版本的待办。
    const todoEditors = sameChat && root.id === 'tiandao_widget_body_inner'
        ? [...root.querySelectorAll('[data-archive-field="todo"] .sw-record-fields')] : [];
    const body = document.getElementById('tiandao_widget_body');
    const bodyScroll = sameChat && body ? body.scrollTop : null;
    const directory = root.querySelector('.sw-ledger-directory');
    const scroll = directory && [directory.scrollTop, directory.scrollLeft];
    const key = node => JSON.stringify([node.closest('[data-ledger-card]')?.dataset.ledgerCard,
        node.closest('[data-towards]')?.dataset.towards,
        node.dataset.fold || node.classList[0], node.closest('[data-ledger-task]')?.dataset.ledgerTask]);
    const folds = new Map();
    if (sameChat) for (const node of root.querySelectorAll('details')) folds.set(key(node), node.open);
    const active = sameChat && root.contains(document.activeElement) ? document.activeElement : null;
    const activePane = active?.closest('[data-pane]')?.dataset.pane;
    const controlKey = node => JSON.stringify([key(node.matches('summary') ? node.parentElement : node), node.dataset,
        node.closest('[data-cast-pane]')?.dataset.castPane, node.closest('[data-archive-key]')?.dataset.archiveKey]);
    const activeKey = active && controlKey(active);
    return (layout) => {
        root.dataset.ledgerScope = scope;
        if (!sameChat) return layout?.();
        for (const editor of todoEditors) {
            const recordKey = editor.parentElement.dataset.archiveKey;
            const row = root.querySelector(`[data-archive-field="todo"][data-archive-key="${recordKey}"]`);
            if (!row) continue;
            for (const child of row.children) child.hidden = true;
            row.append(editor);
        }
        for (const node of root.querySelectorAll('details')) {
            const open = folds.get(key(node));
            if (open !== undefined) node.open = open;
        }
        const next = root.querySelector('.sw-ledger-directory');
        if (next && scroll) [next.scrollTop, next.scrollLeft] = scroll;
        const focus = active && [...root.querySelectorAll('button, input, summary, select')].find(node => controlKey(node) === activeKey);
        const fold = focus?.closest('.tiandao-todo-past');
        if (fold && !focus.matches('summary')) fold.open = true;
        layout?.();
        // Reviewed items can disappear. Keep the keyboard inside the same pane.
        const fallback = activePane && root.querySelector(`[data-pane="${activePane}"] .sw-pane-body`);
        const status = focus?.closest('[data-plan-group][hidden]')?.closest('[data-plan-list]')
            ?.querySelector('[data-plan-status][aria-pressed=true]');
        (status || focus || fallback)?.focus({ preventScroll: true });
        if (body && bodyScroll !== null) body.scrollTop = bodyScroll;
    };
}

function hasCharacterTodoEditor(todo, chars = {}) {
    return [todo.ownerId, ...(todo.participantIds || [])].some(id =>
        id && Object.hasOwn(chars, id) && sameTodoView(todoForViewer(todo, id), todo));
}

function todoPersonLabel(chars, id) {
    const name = characterDisplayName(id, chars[id]);
    return name === id ? name : `${name}（${id}）`;
}

function buildLedgerTodoRow(todo, chars, memoryBusy, change = null, inArchive = false) {
    const display = id => todoPersonLabel(chars, id);
    const completed = todo.completed === true;
    const editable = canCheckTodo(todo);
    const status = { completed: '已完成', cancelled: '已取消', missed: '失约' }[todoStatus(todo)] || '';
    const info = [describeTodo(todo, '', display).summary];
    if (todo.time) info.push('时间：' + todo.time);
    if (todo.permanent) info.push('永久约定');
    if (todo.due) info.push('期限：' + todo.due);
    const known = [...new Set([todo.ownerId, ...(todo.participantIds || []), ...(todo.awareIds || [])].filter(id => isTodoKnown(todo, id)))];
    const detailLines = [known.length ? '知情人：' + known.map(display).join('、') : '知情范围：未记录'];
    const current = known.filter(id => !todo.viewerPlans?.[id]);
    if (current.length < known.length) detailLines.push('收到当前安排：' + (current.map(display).join('、') || '暂无'));
    if (!isTodoActive(todo) && todo.statusAwareIds) {
        detailLines.push('知道结果：' + (known.filter(id => todo.statusAwareIds.includes(id)).map(display).join('、') || '暂无'));
    }
    return `<div class="tiandao-todo-row" data-ledger-task="${escapeHTML(todo.id)}">
        <div class="tiandao-todo-item${completed ? ' tiandao-todo-done' : ''}">
            ${editable ? `<input type="checkbox" class="tiandao-todo-check" data-todo-id="${escapeHTML(todo.id)}" aria-describedby="sw-todo-${escapeHTML(todo.id)}" aria-label="${completed ? '撤销完成' : '完成'}，同步给已收到安排的人" ${completed ? 'checked' : ''} ${memoryBusy ? 'disabled' : ''} />` : ''}
            <span id="sw-todo-${escapeHTML(todo.id)}" class="tiandao-todo-text">${escapeHTML(todo.text)}</span>
            ${status || change ? `<span class="tiandao-todo-status">${status || change.label}</span>` : ''}
        </div>
        <div class="tiandao-field-caption">${escapeHTML(info.join(' · '))}</div>
        ${change?.details.map(line => `<div class="tiandao-field-caption tiandao-todo-diff">${escapeHTML(line)}</div>`).join('') || ''}
        <details class="tiandao-todo-source"><summary>知情范围</summary>${detailLines.map(line => `<div>${escapeHTML(line)}</div>`).join('')}</details>
        ${inArchive || !hasCharacterTodoEditor(todo, chars) ? archiveRecordActions('todo', { note: todo }, '管理待办') : ''}
    </div>`;
}

function buildLedgerTodoList(items, chars, memoryBusy, delta = null) {
    const current = [], ongoing = [], ended = [];
    let open = 0;
    for (const todo of items) {
        const change = delta?.todos.get(todo.id);
        const active = isTodoActive(todo);
        if (active) open++;
        const rows = change ? current : active ? ongoing : ended;
        rows.push(buildLedgerTodoRow(todo, chars, memoryBusy, change, !delta));
    }
    const fold = (key, title, rows, expanded = false) => rows.length
        ? `<details class="tiandao-todo-past" data-fold="${key}"${expanded ? ' open' : ''}><summary>${title} · ${rows.length}</summary>${rows.join('')}</details>` : '';
    if (!delta) return (ongoing.join('')
        || '<div class="tiandao-empty-hint">暂无未完成的约定与待办</div>')
        + fold('past', '已结束', ended, !ongoing.length);

    for (const todo of delta.removedTodos) current.push(`<div class="tiandao-todo-row"><span class="tiandao-todo-status">已移除</span> ${escapeHTML(todo.text)}</div>`);
    const period = delta.from && delta.from + 1 < delta.round ? `R${delta.from} → R${delta.round}` : '本轮';
    const empty = !delta.round ? '待办尚未同步' : !delta.from ? '暂无可确认的本轮待办变化' : period + '待办无变化';
    return { count: open, html: `<div class="tiandao-todo-list">
            ${current.length ? `<strong class="tiandao-todo-period">${period}变化 · ${current.length}</strong>${current.join('')}`
                : `<div class="tiandao-empty-hint">${empty}</div>`}
            ${fold('ongoing', '其他未完成', ongoing)}
            ${fold('past', '其他已结束', ended)}
        </div>` };
}

function characterEntry({ time, place, body: rawBody, trigger: rawTrigger, onTimeline }, actions = '') {
    const body = characterSummary(rawBody), trigger = characterSummary(rawTrigger);
    if (!body && !trigger && !actions) return '';
    const content = escapeHTML(body) + (trigger ? '<small class="sw-cast-stamp">契机　' + escapeHTML(trigger) + '</small>' : '')
        + (onTimeline === false ? '<small class="sw-cast-stamp" data-growth-unlisted>未列入时间线 · 尚无明确转折或稳定变化</small>' : '');
    const stamp = [time, place].map(characterStamp).filter(Boolean).map(escapeHTML).join('　');
    return '<article class="sw-cast-entry"><div>' + (stamp ? '<small class="sw-cast-stamp">' + stamp + '</small>' : '')
        + content + '</div>' + actions + '</article>';
}

function buildLedgerGrowthTimeline(info, chars, name, round) {
    const entries = formatGrowthTimeline(info, chars, { includeRecords: true }).filter(entry => !round || !(entry.sourceRound > round));
    return characterSection('成长轨迹', 'chart-simple', entries.map(entry => characterEntry({ ...entry,
        body: entry.label + '　' + (entry.before ? entry.before + ' → ' : '') + entry.state },
    archiveRecordActions('growth', growthRecord(name, entry.entry, entry.point), '', round > 0 && entry.sourceRound === round))));
}

function buildCharacterExperienceHtml(archive, name, chars, round, changes, hasPrior) {
    const info = chars[name];
    const updated = new Set((changes || []).map(change => change.detail).filter(Boolean));
    const render = (rows, field = 'knowledge') => rows.filter(row => !round || !(row.sourceRound > round)).reverse()
        .map(note => characterEntry(note, archiveRecordActions(field, { sourceId: name, note }, '',
            round > 0 && (hasPrior ? updated.has(field + ':' + note.id) : note.sourceRound === round))));
    return characterSection('个人经历', 'clock', render(characterExperiences(info, archive, name, chars), 'experiences'))
        + characterSection('知情范围', 'feather-pointed', render(characterKnowledge(info)));
}

function ledgerTodoChanges(items, base, round, chars) {
    const changes = new Map();
    const changedPeople = new Set();
    const byPerson = new Map();
    if (!round) return { changes, changedPeople, byPerson };
    const previous = new Map(normalizeTodoList(base?.todosAndPromises).map(todo => [todo.id, todo]));
    const display = id => id ? todoPersonLabel(chars, id) : '';
    const people = ids => [...(ids || [])].sort().map(display).join('、');
    for (const todo of items) {
        const prior = previous.get(todo.id);
        const details = [];
        if (prior) {
            const compare = (label, before, after) => {
                if (before !== after) details.push(`${label}：${before || '未记录'} → ${after || '未记录'}`);
            };
            compare('内容', prior.text, todo.text);
            compare('时间', prior.time, todo.time);
            compare('期限', prior.due, todo.due);
            compare(todo.promiseType === 'unilateral' ? '谁答应的' : '谁来做', display(prior.ownerId), display(todo.ownerId));
            compare('参与', people(prior.participantIds), people(todo.participantIds));
            compare('知情', people(prior.awareIds), people(todo.awareIds));
            const before = describeTodo(prior, '', display), after = describeTodo(todo, '', display);
            compare('约定类型', before.type, after.type);
            compare('约定对象', before.target, after.target);
        }
        let label = '';
        if (!base && todo.sourceRound !== round && todo.completedRound !== round) continue;
        if (!prior) label = !base && todo.sourceRound !== round && todo.completedRound !== round ? ''
            : todo.completedRound === round ? '已完成' : '新增';
        else if (prior.completed !== todo.completed || prior.status !== todo.status) {
            label = isTodoActive(todo) ? '重新开启' : todo.completed ? '已完成' : todo.status === 'cancelled' ? '已取消' : todoStatus(todo) === 'missed' ? '失约' : '已结束';
        } else if (details.length) label = '变更';
        if (label) changes.set(todo.id, { label, details });
        // 仅补发通知时，共享事项没有改动，人物名录仍应提示刚收到消息的人。
        if (!label && !prior?.viewerPlans && !prior?.statusAwareIds) continue;
        for (const id of [todo.ownerId, ...(todo.participantIds || [])].filter(Boolean)) {
            const visible = todoForViewer(todo, id);
            if (!visible) continue;
            if (prior ? sameTodoView(todoForViewer(prior, id), visible) : !sameTodoView(visible, todo)) continue;
            changedPeople.add(id);
            if (!byPerson.has(id)) byPerson.set(id, new Set());
            byPerson.get(id).add(todo.id);
        }
    }
    return { changes, changedPeople, byPerson };
}

const ledgerGrowthKey = point => JSON.stringify([point.dimension, point.key, point.target || '']);

function ledgerChanges(memory, entries, items, blocked) {
    const { round, endMessageId } = getStateLedgerCursor(memory);
    const previous = round > 1 && endMessageId > 0 ? getStateLedgerAtMessage(memory, endMessageId - 1) : null;
    let base = previous?.round > 0 && previous.round < round ? previous.ledger : null;
    if (base && blocked) base = castPatch(base, blocked);
    const changes = new Map();
    const time = memory.stateLedger?.time || '未知时间';
    const oldTime = base?.time && base.time !== time ? base.time : '';
    const { changes: todos, changedPeople: todoPeople, byPerson: todoChanges } = ledgerTodoChanges(items, base, round, memory.stateLedger?.characters || {});
    const removedTodos = base ? normalizeTodoList(base.todosAndPromises).filter(todo => isTodoActive(todo) && !items.some(item => item.id === todo.id)) : [];
    let count = todos.size + removedTodos.length + Number(Boolean(oldTime));
    if (round) for (const [id, info] of entries) {
        const prior = base && Object.hasOwn(base.characters, id) ? base.characters[id] : null;
        const rows = [];
        const change = (label, before, after, meta) => {
            if (before === after || (!before && !after)) return;
            rows.push({ label, before, after, ...meta });
        };
        if (!prior) {
            change('人物', '', info.location || '首次记录');
            const look = normalizeCharacterAppearance(info);
            change('衣着', '', formatWearText(look.wear));
            change('身体状态', '', look.bodyStatus);
            change('行动', '', look.statusAndAction);
            change('随身道具', '', info.inventory?.join('、'));
            change('放置物品', '', info.placedItems?.join('、'));
            change('卸装锁定', '', info.removedItemsLock?.map(formatRemovedItem).join('、'));
            if (info.present === false) change('在场状态', '', '暂离场');
        } else {
            change('在场状态', prior.present === false ? '暂离场' : '在场', info.present === false ? '暂离场' : '在场');
            change('位置', prior.location, info.location || '未知位置');
            const before = normalizeCharacterAppearance(prior), after = normalizeCharacterAppearance(info);
            change('衣着', formatWearText(before.wear), formatWearText(after.wear));
            change('身体状态', before.bodyStatus, after.bodyStatus);
            change('行动', before.statusAndAction, after.statusAndAction);
            for (const [field, label] of [['inventory', '随身道具'], ['placedItems', '放置物品'], ['removedItemsLock', '卸装锁定']]) {
                const items = list => new Set(field === 'removedItemsLock' ? (list || []).map(formatRemovedItem) : list || []);
                const oldItems = items(prior[field]), newItems = items(info[field]);
                for (const item of oldItems) if (!newItems.has(item)) change(label, item, '');
                for (const item of newItems) if (!oldItems.has(item)) change(label, '', item);
            }
        }
        change('称呼', prior?.addressing, info.addressing);
        change('别名', prior?.aliases?.join('、'), info.aliases?.join('、'));
        change('姓名', prior?.canonicalName || id, info.canonicalName || id);
        for (const [label, read] of [['个人经历', p => p?.experiences || []], ['知情范围', p => characterKnowledge(p || {})]]) {
            const toMap = p => new Map(read(p).map(row => [row.id, [row.time, row.place, row.body].filter(Boolean).join(' · ')]));
            const previous = toMap(prior), current = toMap(info);
            for (const key of new Set([...previous.keys(), ...current.keys()])) {
                change(label, previous.get(key), current.get(key), { detail: (label === '个人经历' ? 'experiences:' : 'knowledge:') + key });
            }
        }
        const previousVariables = stateVariableRows(prior?.variables);
        const currentVariables = stateVariableRows(info.variables);
        for (const key of new Set([...previousVariables.keys(), ...currentVariables.keys()])) {
            const old = previousVariables.get(key), current = currentVariables.get(key);
            change('状态变量 · ' + (current || old).label, old?.value, current?.value, { variableKey: key });
        }
        const growth = item => new Map((item?.growth || []).map(point => [ledgerGrowthKey(point), point]));
        const describe = point => point && [point.key, point.target, point.state, point.trigger, point.behavior,
            point.residue, point.signal?.state].filter(Boolean).join(' · ');
        const previousGrowth = growth(prior), currentGrowth = growth(info);
        for (const key of new Set([...previousGrowth.keys(), ...currentGrowth.keys()])) {
            const old = previousGrowth.get(key), current = currentGrowth.get(key);
            const visible = (current || old).phase !== 'tentative' && (!old || !current || old.phase === 'tentative'
                || old.state !== current.state || old.residue !== current.residue || old.trigger !== current.trigger
                || old.behavior !== current.behavior);
            change('成长', describe(old), describe(current), { growthKey: visible ? key : null });
        }
        if (rows.length) changes.set(id, rows);
        count += rows.length;
    }
    const removed = Object.keys(base?.characters || {}).filter(id => !Object.hasOwn(memory.stateLedger.characters, id));
    return { round, endMessageId, from: base ? previous.round : 0, changes, time, oldTime, todos, todoPeople, todoChanges, removed, removedTodos, count: count + removed.length };
}

function buildLedgerChangesHtml(delta, chars) {
    let count = delta.removed.length;
    const columns = `<div class="sw-change-labels"><span>状态</span>
        <span>${delta.from ? `R${delta.from} · ${delta.from + 1 === delta.round ? '上一轮' : '上次记录'}` : '首次记录'}</span>
        <span></span><span>R${delta.round} · 本轮</span></div>`;
    const change = ({ label, before, after }) => `<div class="sw-ledger-change${label.startsWith('状态变量 · ') ? ' sw-variable-change' : ''}">
        <b>${escapeHTML(label)}</b>
        <span>${before ? `<s>${escapeHTML(before)}</s>` : '<em>新增</em>'}</span>
        <span class="sw-change-arrow">${before && after ? '→' : ''}</span>
        <span>${after ? escapeHTML(after) : '<em class="is-removed">移除</em>'}</span>
    </div>`;
    const cards = [...delta.changes].map(([id, rows]) => {
        count += rows.length;
        const name = characterDisplayName(id, chars[id]);
        const shortName = Array.from(name).length <= 5;
        return `<article class="sw-changed-person"${shortName ? ' data-short-name' : ''}>
            <div class="sw-person-name"><strong>${escapeHTML(name)}</strong><small>${rows.length} 项</small></div>
            <div class="sw-cast-rows">${columns}${rows.map(change).join('')}</div>
        </article>`;
    });
    for (const id of delta.removed) cards.push(`<article class="sw-changed-person">移除人物 · ${escapeHTML(id)}</article>`);
    if (!count) cards.push(`<div class="tiandao-empty-hint">${!delta.from
        ? '暂无可对比的上次快照。可在人物账本查看已记录的状态。' : '人物状态无变化。'}</div>`);
    return { count, html: cards.join('') };
}

function buildArchiveChangesHtml(rows) {
    const html = rows.map(({ category, title, text, detail }) => `<div class="sw-archive-delta">
        <span class="sw-ledger-tag" data-kind="${escapeHTML(category)}">${escapeHTML(category)}</span><b>${escapeHTML(title)}</b>
        <span>${escapeHTML(text)}${detail ? `<small>${escapeHTML(detail)}</small>` : ''}</span>
    </div>`).join('');
    return { count: rows.length, html: html || '<div class="tiandao-empty-hint">本轮暂无剧情动态</div>' };
}

function buildLedgerReviews(records, candidates, busy) {
    const pending = records.filter(({ note }) => note.kind === 'proposed' && note.decision === 'pending').reverse();
    const count = pending.length + candidates.length;
    if (!count) return { count, html: '<div class="tiandao-empty-hint">暂无待审阅的支线或事实</div>' };
    const row = (id, heading, text, world, blocked = false) => `<article class="sw-ledger-review">
        <b>${escapeHTML(heading)}</b><div>${escapeHTML(text)}</div>
        <div class="sw-ledger-actions">${blocked ? '记录 ID 重复，暂不能审批'
            : (world ? [['accepted', '采用'], ['rejected', '否决']] : [['accept', '确认保存'], ['reject', '忽略']])
            .map(([action, label], i) => `<button type="button" class="tiandao-btn tiandao-btn-sm${i ? '' : ' tiandao-btn-primary'}" data-ledger-review="${action}" data-record-id="${escapeHTML(id)}" ${busy || (world && isHostGenerating()) ? 'disabled' : ''}>${label}</button>`).join('')}</div></article>`;
    const rows = [
        ...pending.map(({ note, ambiguousId }) => row(note.id, `支线待审 · ${note.actor} · ${note.thread}`, note.activity, true, ambiguousId)),
        ...candidates.map(item => row(item.id, `候选事实${item.visibility === 'private' ? ' · 私密' : ''}`,
            item.text, false)),
    ];
    return { count, html: rows.slice(0, 2).join('') + (count > 2
        ? `<details data-fold="reviews"><summary>其余待审阅事项 · ${count - 2}</summary>${rows.slice(2).join('')}</details>` : '') };
}

function ledgerViewerPlace(viewer, chars, routes) {
    if (!viewer || chars[viewer]?.present === false) return '';
    const route = routes.get(viewer);
    // A camera cut or a companion's location doesn't locate the player.
    const place = String((route ? route.destination : chars[viewer]?.location) || '').trim();
    if (!place || place === '未知位置' || route?.status === 'away') return '';
    return route?.status === 'travel' ? '在途 · 前往' + place : place;
}

function characterVariableText(value) {
    if (value.startsWith('"')) return JSON.parse(value) || '空字符串';
    return value === 'true' ? '是' : value === 'false' ? '否' : value;
}

function buildLedgerHtml(memoryData, freshness = getLedgerFreshness(memoryData), options = {}) {
    memoryData = pendingTodoEdits.get(memoryData) || memoryData;
    const ctx = getSTContext();
    const blocked = ledgerReaderFilter(memoryData, ctx);
    const ledger = blocked ? castPatch(memoryData.stateLedger || {}, blocked) : memoryData.stateLedger || {};
    const chars = ledger.characters || {};
    const routes = new Map((ledger.sceneState?.routes || []).map(route => [route.key, route]));
    const charCards = [];
    const settings = getSettings();
    const planning = options.planning || getPlanningMemory(ctx, memoryData);
    const view = options.archiveView || playerArchiveView(planning, ledgerUserNames(ctx));
    const records = settings.worldMode && settings.worldMode !== 'off' ? cachedWorldStoryRecords(view) : [];
    const worldThreads = records.length ? currentWorldThreads(records, { includeRecords: true }) : [];
    const chatKey = getChatKey();
    const scope = getStateSaveKey(ctx);
    syncLedgerViewScope(scope);
    const memoryBusy = memoryOperationBusy();
    const userNames = ledgerUserNames(ctx);

    const viewerCandidates = [...new Set([...userNames].map(name => todoViewerId(chars, name)).filter(id => id && Object.hasOwn(chars, id)))];
    const viewer = viewerCandidates.length === 1 ? viewerCandidates[0] : '';
    const primary = todoViewerId(chars, ctx.name1);
    const normalizedTodos = normalizeTodoList(ledger.todosAndPromises);

    const entries = Object.entries(chars).filter(([, info]) => info);
    entries.sort(([nameA], [nameB]) => {
        if (memoryData.playerMode === 'player' && (nameA === primary || nameB === primary)) {
            return Number(nameB === primary) - Number(nameA === primary);
        }
        const aPresent = chars[nameA]?.present === false ? 0 : 1;
        const bPresent = chars[nameB]?.present === false ? 0 : 1;
        if (aPresent !== bPresent) return bPresent - aPresent;
        if (nameA === viewer || nameB === viewer) return Number(nameB === viewer) - Number(nameA === viewer);
        const aSeen = numOr(chars[nameA]?.lastSeenRound, 0);
        const bSeen = numOr(chars[nameB]?.lastSeenRound, 0);
        if (aSeen !== bSeen) return bSeen - aSeen;
        return 0;
    });

    if (!entries.some(([name]) => name === ledgerSelection)) {
        ledgerSelection = entries[0]?.[0] || '';
    }
    const delta = ledgerChanges(memoryData, entries, normalizedTodos, blocked);
    const archiveChanges = options.view === 'characters' ? [] : options.archiveChanges
        || roundArchiveChanges(planning, getStateLedgerCursor(memoryData), userNames, view);
    delta.count += archiveChanges.length;
    // Journey labels also contain companions. Only index the actual place or destination.
    const personMatch = (name, info) => {
        const route = routes.get(name);
        const place = route ? route.destination : characterStamp(info.location);
        return [...new Set([name, info.canonicalName, ...(info.aliases || []), place])].filter(Boolean).join(' ');
    };
    const query = String(options.characterQuery || '').trim().normalize('NFKC').toLowerCase();
    const matchingEntries = query ? entries.filter(([name, info]) =>
        personMatch(name, info).normalize('NFKC').toLowerCase().includes(query)) : entries;
    const visibleSelection = matchingEntries.some(([name]) => name === ledgerSelection) ? ledgerSelection : matchingEntries[0]?.[0];
    const personLocation = (name, info) => journeyLabel(routes.get(name), chars, { includeRound: false }) || info.location || '未知位置';
    const changedPeople = new Set();
    const removedPlans = new Map();
    if (options.view !== 'overview') {
        for (const [id, rows] of delta.changes) {
            if (rows.some(row => row.growthKey !== null)) changedPeople.add(id);
        }
        for (const id of delta.todoPeople) changedPeople.add(id);
        for (const task of delta.removedTodos) {
            for (const id of new Set([task.ownerId, ...(task.participantIds || [])])) {
                if (!isTodoKnown(task, id)) continue;
                changedPeople.add(id);
                removedPlans.set(id, (removedPlans.get(id) || 0) + 1);
            }
        }
        for (const edge of options.relations?.edges?.values() || []) {
            if (delta.endMessageId >= 0 && edge.latest.endMessageId === delta.endMessageId
                && relationshipCardText(edge.latest.note)) changedPeople.add(edge.from.id);
        }
    }
    const directoryPlace = (name, info) => {
        const label = personLocation(name, info);
        return info.present === false && characterStamp(label) && !['travel', 'away'].includes(routes.get(name)?.status)
            ? '上次位置 · ' + (routes.get(name)?.destination || label) : label;
    };
    const directory = options.view === 'overview' ? '' : characterDirectory(matchingEntries, visibleSelection, changedPeople, directoryPlace, personMatch);

    const cursor = getStateLedgerCursor(memoryData);
    const archive = options.view === 'overview' ? [] : getArchiveReadView(planning,
        cursor.endMessageId < 0 ? Infinity : cursor.endMessageId, { includeLegacyNarrative: true });
    for (const [name, info] of options.view === "overview" ? [] : matchingEntries) {
        if (options.selectedOnly && name !== visibleSelection) continue;
        const changes = delta.from ? delta.changes.get(name) || [] : undefined;
        const changedValues = new Map(changes?.filter(row => row.variableKey).map(row => [row.variableKey, row]));
        const growthChanges = changes && new Set(changes.filter(row => row.growthKey).map(row => row.growthKey));
        const variables = [], relationValues = [];
        for (const [key, row] of stateVariableRows(info.variables)) {
            const relation = row.path.length > 1 && ['relationships', 'relationship'].includes(row.path[0]);
            const change = changedValues.get(key);
            const before = change?.before === undefined ? undefined : characterVariableText(change.before);
            (relation ? relationValues : variables).push({ ...row, value: characterVariableText(row.value),
                ...(change ? { change: { key, before } } : {}) });
        }
        const inventoryItems = Array.isArray(info.inventory) ? info.inventory : [];
        const placedItems = Array.isArray(info.placedItems) ? info.placedItems : [];
        const removedItems = Array.isArray(info.removedItemsLock) ? info.removedItemsLock : [];
        const bodyId = 'tiandao-char-body-' + charCards.length;
        const groups = [['removed', removedItems.map(formatRemovedItem)], ['inventory', inventoryItems], ['placed', placedItems]]
            .map(([kind, items]) => [kind, items, !collapsedInventoryCards.has(chatKey + '::' + kind + ':' + name)]);
        const clothing = characterItems({ key: name, bodyId, groups, busy: memoryBusy });
        const displayName = characterDisplayName(name, info);
        const displayAliases = [...new Set([...(Array.isArray(info.aliases) ? info.aliases : []), ...(displayName !== name ? [name] : [])])].filter(alias => alias !== displayName);
        const aliasHtml = displayAliases.length > 0
            ? `<span class="tiandao-char-alias">别名/称号: ${displayAliases.map(escapeHTML).join("，")}</span>`
            : "";
        const appearance = normalizeCharacterAppearance(info);
        const growthHtml = buildLedgerGrowthTimeline(info, chars, name, delta.round);
        const experienceHtml = buildCharacterExperienceHtml(archive, name, chars, delta.round, delta.changes.get(name), delta.from);
        const characterTodos = buildCharacterPlans(normalizedTodos, chars, name, memoryBusy, delta.round, {
            actions: (field, record) => archiveRecordActions(field, record, '', delta.todoChanges.get(name)?.has(record.note.id)),
            icon: characterIcon, display: id => id === name ? todoPersonLabel(chars, id) : id, storyTime: ledger.time,
        });
        const away = info.present === false;
        const worldProgress = worldThreads.filter(({ note }) => note.stage !== 'resolved' && note.actorType !== 'faction'
            && todoViewerId(chars, note.actor) === name && (note.kind === 'observed' || note.decision === 'accepted'));
        const worldProgressHtml = characterSection('人物进展', 'book', worldProgress.map(record => {
            const { note } = record;
            return characterEntry({ time: note.occurredAt || note.time, place: note.location,
                body: [note.thread, note.activity].filter(Boolean).join('　') }, archiveRecordActions('worldNotes', record));
        }));
        const actionLabel = characterActionLabel(info);
        const selected = visibleSelection === name;
        const location = personLocation(name, info);
        const action = appearance.statusAndAction || '无持续行动';
        const worn = formatWearItems(appearance.wear);
        const wearHtml = worn.length ? `<span class="tiandao-item-list sw-cast-wear">${worn.map(label =>
            `<span class="tiandao-item-chip"><span class="tiandao-item-text">${escapeHTML(label)}</span></span>`).join('')}</span>` : '未记录';
        const aliases = aliasHtml + (info.addressing ? `<span class="tiandao-char-alias">称呼：${escapeHTML(info.addressing)}</span>` : '');
        const identity = `<span class="sw-cast-who"><span class="sw-cast-name"><span class="tiandao-char-name">${escapeHTML(displayName)}</span>
            ${name === viewer ? '<span class="sw-cast-badge">玩家</span>' : ''}
            <small>${away ? '暂离场' : '在场'}</small></span>
            <span class="sw-cast-aliases">${aliases}</span></span>`;
        const fields = `<div class="sw-ledger-fields">
            <div class="tiandao-char-prop" data-status-field="wear"><b>当前穿着</b> ${wearHtml}</div>
            <div class="tiandao-char-prop" data-status-field="body"><b>身体状态</b> <span>${escapeHTML(appearance.bodyStatus || '未记录')}</span></div></div>`;
        charCards.push(characterCard({ key: name, displayName, selected, away,
            changes, removedPlans: removedPlans.get(name),
            bodyId, identity, place: location, action, actionLabel, fields, variables, wearHtml, clothing,
            relations: buildCharacterRelationships(options.relations, name, chars, settings.relationshipMemory, relationValues, delta.endMessageId, delta.round, growthChanges, blocked),
            ...characterTodos, experience: experienceHtml, growth: growthHtml, progress: worldProgressHtml }));
    }

    const selectedIndex = matchingEntries.findIndex(([name]) => name === visibleSelection);
    if (!options.selectedOnly && selectedIndex > 0) charCards.unshift(...charCards.splice(selectedIndex, 1));
    const overview = options.view === 'characters' ? '' : buildLedgerOverview(delta, ledgerViewerPlace(viewer, chars, routes), {
        archive: buildArchiveChangesHtml(archiveChanges),
        cast: buildLedgerChangesHtml(delta, chars),
        review: buildLedgerReviews(records, ledgerFactCandidates(ctx, memoryData), memoryBusy),
        todo: buildLedgerTodoList(normalizedTodos, chars, memoryBusy, delta),
    }, options.includeFreshness !== false ? buildLedgerFreshnessHtml(freshness, memoryBusy, false) : '', escapeHTML);
    if (options.view === 'overview') return overview;
    const characters = `
    <section class="sw-ledger-characters" aria-label="人物账本">${matchingEntries.length ? `
        ${directory}
        <div class="sw-cast-cards">${charCards.join('')}</div>` : (query
            ? '<div class="tiandao-empty-hint">没有匹配的人物</div>'
            : renderCharacterEmpty(settings.relationshipMemory))}</section>`;
    return overview + characters;
}

async function deleteLedgerItem(characterName, itemKind, itemIndex, button = null) {
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    if (memoryOperationBusy()) {
        updateFloatingWidgetUI();
        updateStatusBar("⏳ 总结进行中，请等当前任务结束后再删除物品", true);
        return;
    }

    const memoryData = getChatMemory();
    const info = memoryData.stateLedger?.characters?.[characterName];
    const field = itemKind === "removed"
        ? "removedItemsLock"
        : (itemKind === "inventory" ? "inventory" : (itemKind === "placed" ? "placedItems" : ""));
    if (!info || !field || !Number.isInteger(itemIndex)) {
        updateFloatingWidgetUI();
        updateStatusBar("⚠️ 该人物的状态记录已变化，请刷新后重试", true);
        return;
    }
    const list = Array.isArray(info[field]) ? info[field] : [];
    const itemText = list[itemIndex];
    if (typeof itemText !== "string") {
        updateFloatingWidgetUI();
        updateStatusBar("⚠️ 该物品已不存在，请刷新后重试", true);
        return;
    }

    const fieldLabel = itemKind === "removed" ? "衣物追踪中的已脱下记录"
        : (itemKind === "placed" ? "放置物品" : "随身道具");
    const confirmed = confirm(
        `确定从「${characterName}」的${fieldLabel}中删除「${itemKind === "removed" ? formatRemovedItem(itemText) : itemText}」吗？\n\n`
        + "只会修改当前状态账本，不会改动历史剧情。",
    );
    if (!confirmed) return;

    const previousList = list.slice();
    const stateStorageCapture = captureLatestL0StateStorage(memoryData);
    const checkpoint = checkpointBeforeChange(`删除${fieldLabel}`, memoryData);
    if (!checkpoint) return;
    button?.setAttribute("disabled", "");
    try {
        await saveCheckpointedEdit(checkpoint, () => {
            list.splice(itemIndex, 1);
            stampLatestL0StateSnapshot(memoryData);
        }, () => {
            const currentInfo = memoryData.stateLedger?.characters?.[characterName];
            if (currentInfo) currentInfo[field] = previousList;
            restoreLatestL0StateStorage(stateStorageCapture);
        });
    } catch (error) {
        if (!isActive()) return;
        button?.removeAttribute("disabled");
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar("❌ 删除物品失败：" + memoryOperationError(error), true);
        return;
    }
    await reportSavedMemoryChange(isActive, checkpoint, `已从「${characterName}」的状态账本删除「${itemText}」`);
}

async function updateTodoCompletion(todoId, completed, viewer) {
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    if (memoryOperationBusy()) {
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar("⏳ 总结进行中，请等当前任务结束后再修改待办状态", true);
        return;
    }
    const memoryData = getChatMemory();
    const todos = Array.isArray(memoryData.stateLedger?.todosAndPromises)
        ? memoryData.stateLedger.todosAndPromises
        : [];
    const todo = todos.find(item => item?.id === todoId);
    if (!todo) {
        updateFloatingWidgetUI();
        updateStatusBar("⚠️ 该待办已不存在，请刷新后重试", true);
        return;
    }

    const visible = viewer ? todoForViewer(todo, viewer) : todo;
    if (!sameTodoView(visible, todo) || (viewer && !isTodoInvolved(visible, viewer))) {
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar('⚠️ 该事项暂时无法从当前视角勾选，请核对后再操作', true);
        return;
    }
    if (!canCheckTodo(visible)) {
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar('⚠️ 永久约定、已取消或失约的事项不能勾选', true);
        return;
    }
    if (visible.completed === Boolean(completed)) return;
    const index = todos.indexOf(todo);
    const updated = setTodoCompletion(todo, completed, getStateLedgerCursor(memoryData).round, viewer);
    const stateStorageCapture = captureLatestL0StateStorage(memoryData);
    const checkpoint = checkpointBeforeChange("修改待办状态", memoryData);
    if (!checkpoint) {
        updateFloatingWidgetUI({ forceLedger: true });
        return;
    }
    try {
        await saveCheckpointedEdit(checkpoint, () => {
            todos[index] = updated;
            stampLatestL0StateSnapshot(memoryData);
        }, () => {
            // Saving can normalize and replace the whole list before a failed write returns.
            const current = memoryData.stateLedger.todosAndPromises;
            const position = current.findIndex(item => item.id === todoId);
            if (position >= 0) current[position] = todo;
            restoreLatestL0StateStorage(stateStorageCapture);
        });
    } catch (error) {
        if (!isActive()) return;
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar("❌ 保存待办状态失败：" + memoryOperationError(error), true);
        return;
    }
    await reportSavedMemoryChange(isActive, checkpoint, completed
        ? "已移入已完成，可取消勾选恢复"
        : "待办已恢复为未完成");
}

async function updateMemoryPin(archiveIndex, button) {
    if (memoryOperationBusy() || storyEditingKey) {
        updateStatusBar("请先结束记忆任务或剧情编辑", true);
        return;
    }
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    const memoryData = getChatMemory();
    const item = memoryData.archivePool?.[archiveIndex];
    if (!item) return;
    const previous = item.pinned === true;
    const checkpoint = checkpointBeforeChange(previous ? "取消固定记忆" : "固定记忆", memoryData);
    if (!checkpoint) return;
    if (button) button.disabled = true;
    let result;
    try {
        await saveCheckpointedEdit(checkpoint, () => {
            result = setMemoryEntryPinned(memoryData, item, !previous);
            if (!result.ok) throw new Error(result.reason === "limit"
                ? `固定记忆最多 ${result.limit} 条，请先取消部分固定`
                : "找不到该记忆条目");
        }, () => { if (result?.ok) setMemoryEntryPinned(memoryData, item, previous); });
    } catch (error) {
        if (isActive()) {
            if (button) button.disabled = false;
            updateStatusBar("固定状态保存失败：" + memoryOperationError(error), true);
            renderStoryTimeline();
        }
        return;
    }
    await reportSavedMemoryChange(isActive, checkpoint, result.pinned ? "已固定此记忆，将优先参与注入" : "已取消固定", { renderTimeline: true });
}

/**
 * 剧情时间线：各轮总结按层级（L2 大阶段 → L1 阶段 → L0 单轮）汇总，
 * 支持正序/倒序展示，每条总结带编辑按钮，可内联修改剧情文本
 */
let storyViewRange = null;
const STORY_PAGE_SIZE = 20;
let storyPage = 0;
let storySortOrder = "desc";
let storyMemoryScope = "active";
let storySearchQuery = "";

function buildTimelineHtml(memoryData) {
    const entries = [];
    const levels = memoryData.levels || {};
    const maxLvl = Math.min(
        3,
        Object.keys(levels).reduce((max, key) => Math.max(max, Number(key) || 0), 1),
    );
    const inViewRange = (item) => {
        if (storyMemoryScope === "pinned" && !item?.pinned) return false;
        const query = storySearchQuery.trim().toLocaleLowerCase();
        if (query && !(String(item?.text || "") + " " + (item?.keywords || []).join(" ")).toLocaleLowerCase().includes(query)) return false;
        if (!storyViewRange) return true;
        const range = parseRoundRange(item?.roundRange);
        return range.end >= storyViewRange.from && range.start <= storyViewRange.to;
    };

    const pushEntry = (lvl, item, idx) => {
        entries.push({ kind: "entry", lvl, item, idx });
    };

    const renderEntry = ({ kind, lvl, item, idx }) => {
        if (kind === "far") {
            return `<div class="tiandao-story-entry strong">
                <div class="tiandao-entry-meta">
                    <span class="tiandao-lvl tiandao-lvl-2">远史</span>
                    <span class="tiandao-round">按剧情内时间整理</span>
                </div>
                <div class="tiandao-entry-text">${escapeHTML(item)}</div>
            </div>`;
        }
        const archiveIndex = lvl === 0 ? findStoryL0Index(memoryData.archivePool || [], item) : -1;
        const pinButton = archiveIndex >= 0
            ? '<button type="button" class="tiandao-entry-pin-btn" data-pin-memory="' + archiveIndex + '" aria-pressed="' + Boolean(item.pinned) + '" title="' + (item.pinned ? '取消固定' : '固定此记忆') + '">' + (item.pinned ? '已固定' : '固定') + '</button>'
            : '';
        const badgeClass = lvl >= 2 ? "tiandao-lvl-2" : (lvl === 1 ? "tiandao-lvl-1" : "tiandao-lvl-0");
        const itemRange = parseRoundRange(item.roundRange);
        const kindText = lvl >= 2
            ? "大阶段脉络"
            : (lvl === 1
                ? "阶段脉络"
                : (itemRange.start === itemRange.end ? "单轮微摘要" : "连续轮次微摘要"));
        return `
            <div class="tiandao-story-entry${lvl >= 2 ? " strong" : ""}" data-lvl="${lvl}" data-idx="${idx}">
                <div class="tiandao-entry-meta">
                    <span class="tiandao-lvl ${badgeClass}">L${lvl}</span>
                    <span class="tiandao-round">第 ${escapeHTML(item.roundRange)} 轮 · ${kindText}</span>
                    ${pinButton}
                    <button type="button" class="tiandao-entry-edit-btn" ${idx < 0 ? "hidden" : ""} title="编辑这条剧情总结" data-story-action="edit" data-lvl="${lvl}" data-idx="${idx}">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button type="button" class="tiandao-entry-resummarize-btn" title="只重新总结这条 L${lvl} 摘要" data-story-action="resummarize" data-lvl="${lvl}" data-idx="${idx}" data-archive-index="${archiveIndex}" data-story-id="${escapeHTML(item.id || "")}">
                        <i class="fa-solid fa-arrows-rotate"></i>
                    </button>
                </div>
                <div class="tiandao-entry-text">${escapeHTML(sanitizeSummaryFlourish(item.text))}</div>
            </div>`;
    };

    const farHistoryText = sanitizeSummaryFlourish(memoryData.farHistory?.text);
    if (farHistoryText && !storyViewRange && storyMemoryScope === "active" && !storySearchQuery.trim()) {
        entries.push({ kind: "far", item: farHistoryText });
    }
    for (let lvl = maxLvl; lvl >= 1; lvl--) {
        if (storyMemoryScope !== "active") continue;
        (levels[lvl] || []).forEach((it, idx) => {
            if (inViewRange(it)) pushEntry(lvl, it, idx);
        });
    }
    const activeL0 = levels[0] || [];
    const activeIds = new Set(activeL0.map(item => item.id));
    const displayL0 = storyMemoryScope === "active"
        ? [...activeL0, ...(memoryData.archivePool || []).filter(item => item.pinned && !activeIds.has(item.id))]
        : [...(memoryData.archivePool || [])];
    // 剧情页展示已归档的摘要，原文窗口去重只在提示词构建时执行。
    displayL0.sort((a, b) => parseRoundRange(a.roundRange).start - parseRoundRange(b.roundRange).start);
    for (const item of displayL0) {
        if (!inViewRange(item)) continue;
        const idx = findStoryL0Index(activeL0, item);
        pushEntry(0, item, idx);
    }

    const displayEntries = storySortOrder === "desc"
        ? entries.slice().reverse()
        : entries;
    const totalPages = Math.max(1, Math.ceil(displayEntries.length / STORY_PAGE_SIZE));
    storyPage = Math.min(Math.max(0, storyPage), totalPages - 1);
    const pageStart = storyPage * STORY_PAGE_SIZE;
    const pageEnd = Math.min(displayEntries.length, pageStart + STORY_PAGE_SIZE);
    const pageEntries = displayEntries.slice(pageStart, pageEnd);
    const body = pageEntries.length > 0
        ? pageEntries.map(renderEntry).join("")
        : `<div class='tiandao-empty-hint'>${storyViewRange ? "所选范围暂无剧情总结" : "暂无剧情总结 · 开启自动总结后，这里会按轮次逐步填充"}</div>`;
    const pageRanges = pageEntries
        .filter(entry => entry.kind === "entry")
        .map(entry => parseRoundRange(entry.item.roundRange));
    const pageRangeText = pageRanges.length > 0
        ? (() => {
            const first = Math.min(...pageRanges.map(range => range.start));
            const last = Math.max(...pageRanges.map(range => range.end));
            return first === last ? `第 ${first} 轮` : `第 ${first}-${last} 轮`;
        })()
        : "远史归档";
    const olderDisabled = storySortOrder === "desc"
        ? storyPage >= totalPages - 1
        : storyPage <= 0;
    const newerDisabled = storySortOrder === "desc"
        ? storyPage <= 0
        : storyPage >= totalPages - 1;
    const pager = displayEntries.length > STORY_PAGE_SIZE
        ? `<div class="tiandao-story-pager">
                <button type="button" class="tiandao-story-page-btn" data-story-page="older" title="较早的 20 条" ${olderDisabled ? "disabled" : ""}>
                    <i class="fa-solid fa-chevron-left"></i>
                </button>
                <span class="tiandao-story-page-info">第 ${storyPage + 1}/${totalPages} 页 · ${pageRangeText}</span>
                <button type="button" class="tiandao-story-page-btn" data-story-page="newer" title="较新的 20 条" ${newerDisabled ? "disabled" : ""}>
                    <i class="fa-solid fa-chevron-right"></i>
                </button>
            </div>`
        : "";

    return `
        <div class="tiandao-pagehead">
            <span class="tiandao-pagecap">剧情时间线</span>
            ${storyViewRange ? `<span class="tiandao-pagehint">第 ${storyViewRange.from}-${storyViewRange.to} 轮</span>` : ""}
        </div>
        ${pager}
        ${body}`;
}

/**
 * 「剧情」Tab：各轮总结时间线（L2 大阶段 → L1 阶段 → L0 单轮，可切换排序）
 * 编辑期间暂停重绘，避免输入内容被覆盖丢失
 */
let storyEditingKey = null; // 正在编辑的条目键（"层级:序号"）
let storyEditingId = null;

function renderStoryTimeline(memoryData = null) {
    const page = document.getElementById("tiandao_story_page_timeline");
    if (!page || storyEditingKey) return;
    page.innerHTML = buildTimelineHtml(memoryData || getChatMemory());
}

// ==================== 剧情总结内联编辑 ====================

window.tiandaoEditStoryEntry = (lvl, idx) => {
    if (storyEditingKey) {
        updateStatusBar("⚠️ 请先保存或取消正在编辑的剧情总结", true);
        return;
    }
    const chatKey = getChatKey();
    if (activeSummaryChats.has(chatKey)
        || (isBackfilling && activeBackfillChatKey === chatKey)) {
        updateStatusBar("⏳ 当前存档正在整理记忆，请稍后再编辑剧情总结", true);
        return;
    }
    const item = getChatMemory()?.levels?.[lvl]?.[idx];
    const page = document.getElementById("tiandao_story_page_timeline");
    const entry = page?.querySelector(`.tiandao-story-entry[data-lvl="${lvl}"][data-idx="${idx}"]`);
    const textDiv = entry?.querySelector(".tiandao-entry-text");
    if (!item || !entry || !textDiv) return;

    storyEditingKey = `${lvl}:${idx}`;
    storyEditingId = item.id || null;
    const editor = document.createElement("div");
    editor.className = "tiandao-entry-editor";
    editor.innerHTML = `
        <textarea class="tiandao-entry-editor-input" spellcheck="false">${escapeHTML(item.text ?? "")}</textarea>
        <div class="tiandao-entry-editor-actions">
            <button type="button" class="tiandao-btn tiandao-btn-sm tiandao-btn-primary" data-story-action="save" data-lvl="${lvl}" data-idx="${idx}">
                <i class="fa-solid fa-check"></i> 保存
            </button>
            <button type="button" class="tiandao-btn tiandao-btn-sm" data-story-action="cancel">
                <i class="fa-solid fa-xmark"></i> 取消
            </button>
        </div>`;
    textDiv.style.display = "none";
    textDiv.after(editor);
    const editBtn = entry.querySelector(".tiandao-entry-edit-btn");
    if (editBtn) editBtn.style.display = "none";
    const resummarizeBtn = entry.querySelector(".tiandao-entry-resummarize-btn");
    if (resummarizeBtn) resummarizeBtn.style.display = "none";

    const ta = editor.querySelector("textarea");
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
};

window.tiandaoCancelStoryEntry = () => {
    storyEditingKey = null;
    storyEditingId = null;
    renderStoryTimeline();
};

function hierarchyIdKey(level, item) {
    return item?.id ? `${level}:id:${item.id}` : "";
}

function hierarchyRangeKey(level, item) {
    const range = parseRoundRange(item?.roundRange);
    return `${level}:range:${range.start}-${range.end}`;
}

function setHierarchyTextOverride(overrides, level, item, text) {
    const idKey = hierarchyIdKey(level, item);
    if (idKey) overrides.set(idKey, text);
    overrides.set(hierarchyRangeKey(level, item), text);
}

function getHierarchyTextOverride(overrides, level, item) {
    return overrides.get(hierarchyIdKey(level, item))
        ?? overrides.get(hierarchyRangeKey(level, item))
        ?? null;
}

function findHierarchyEditSource(levels, level, item) {
    const maxSourceLevel = Math.max(0, Number(level) - 1);
    const targetRange = parseRoundRange(item?.roundRange);
    for (let sourceLevel = maxSourceLevel; sourceLevel >= 0; sourceLevel--) {
        const source = (levels?.[sourceLevel] || []).find(candidate => {
            const range = parseRoundRange(candidate?.roundRange);
            return range.start === targetRange.start && range.end === targetRange.end;
        });
        if (source) return { level: sourceLevel, item: source };
    }
    return null;
}

async function rebuildHierarchyLevelsFromL0(settings, memoryData, textOverrides, signal, shouldCommit = null) {
    const l0Entries = (memoryData.archivePool || [])
        .filter(entry => entry && entry.level === 0)
        .sort((a, b) =>
            numOr(a.startMessageId, parseRoundRange(a.roundRange).start)
            - numOr(b.startMessageId, parseRoundRange(b.roundRange).start)
        )
        .map(entry => {
            const copy = clonePlainData(entry);
            const override = getHierarchyTextOverride(textOverrides, 0, copy);
            if (override !== null) {
                copy.text = override;
            }
            return copy;
        });
    if (l0Entries.length === 0) return null;

    const working = createEmptyMemoryData();
    working.stateLedger = clonePlainData(memoryData.stateLedger);
    working.levels = { 0: l0Entries.slice() };
    working.archivePool = l0Entries;
    const result = await checkAndCascadeMerge(settings, working, { signal, shouldCommit, recoverMergeErrors: false });
    if (result.status !== 'complete') throw new Error(result.error?.message || '归档不满足连续重建条件，已保留原摘要');

    const rebuilt = {};
    const maxLevel = Math.max(
        3,
        ...Object.keys(working.levels || {}).map(Number).filter(Number.isFinite),
    );
    for (let level = 0; level <= maxLevel; level++) {
        rebuilt[level] = (working.levels?.[level] || []).map(entry => {
            const copy = clonePlainData(entry);
            if (level > 0) {
                const override = getHierarchyTextOverride(textOverrides, level, copy);
                if (override !== null) copy.text = override;
            }
            return copy;
        });
    }
    return {
        levels: rebuilt,
        farHistory: clonePlainData(working.farHistory),
        pendingFarHistory: clonePlainData(working.pendingFarHistory),
        fadedHistory: clonePlainData(working.fadedHistory),
    };
}

function startHierarchyRebuildTransaction({
    draft, memoryData, chatKey, metadata, epoch, stageCheckpoint, textOverrides, targetLevel, roundRange,
}) {
    const ctx = getSTContext();
    const chat = ctx.chat || [];
    const saveKey = getStateSaveKey(ctx);
    const before = clonePlainData(memoryData);
    const baseline = buildMemoryUpdateBaseline(before);
    const recoveryBefore = captureRecoveryMetadata(metadata);
    const endMessageId = Math.max(memoryData.lastProcessedMessageId, getStateLedgerCursor(memoryData).endMessageId);
    const signature = recoveryChatSignature(chat.slice(0, endMessageId + 1));
    const loadEpoch = chatLoadEpoch;
    const isActive = () => loadEpoch === chatLoadEpoch && matchesMemoryOperation(chatKey, metadata)
        && getSTContext().chat === chat;
    const isCurrent = () => isActive() && epoch === summaryEpoch && currentMemoryReference() === memoryData
        && buildMemoryUpdateBaseline(memoryData) === baseline
        && recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature;
    const token = Symbol();
    pendingHierarchyEdits.set(chatKey, token);
    updateFloatingWidgetUI();
    updateStatusBar(`正在重建第 ${roundRange} 轮相关的高层摘要；本次修改尚未保存`);

    const job = enqueueBackgroundSummary(async () => {
        if (!isCurrent()) return;
        const task = await acquireSummaryTask({ label: "重建高层记忆", total: 1, canCancel: true }, isCurrent);
        if (!task) return;
        const signal = task.controller.signal;
        try {
            updateSummaryTask(task, { current: 0, detail: "正在从 L0 摘要重建 L1～L3 与远史" });
            let rebuiltLevels;
            try {
                rebuiltLevels = await rebuildHierarchyLevelsFromL0(getSettings(), draft, textOverrides, signal, isCurrent);
            } catch (error) {
                if (!isActive()) return;
                if (signal.aborted || error?.name === "AbortError") {
                    updateStatusBar("已停止重建高层摘要，本次修改未保存");
                } else {
                    updateStatusBar("❌ 高层摘要重建失败，本次修改未保存：" + memoryOperationError(error), true);
                }
                return;
            }
            if (!isCurrent() || signal.aborted) {
                if (isActive() && signal.aborted) updateStatusBar("已停止重建高层摘要，本次修改未保存");
                return;
            }
            if (!rebuiltLevels) {
                updateStatusBar("⚠️ 没有足够的 L0 摘要可供重建，本次修改未保存", true);
                return;
            }
            if (targetLevel > 0) {
                const targetRange = parseRoundRange(roundRange);
                const targetStillExists = (rebuiltLevels.levels?.[targetLevel] || []).some(entry => {
                    const range = parseRoundRange(entry?.roundRange);
                    return range.start === targetRange.start && range.end === targetRange.end;
                });
                if (!targetStillExists) {
                    updateStatusBar("⚠️ 重建后的层级无法定位所选阶段，本次修改未保存", true);
                    return;
                }
            }

            if (rawVectorSyncBusy) {
                let stopWaiting;
                const stopped = new Promise(resolve => {
                    stopWaiting = resolve;
                    signal.addEventListener('abort', stopWaiting, { once: true });
                });
                try { await Promise.race([rawVectorSyncCompletion, stopped]); }
                finally { signal.removeEventListener('abort', stopWaiting); }
            }
            if (!isCurrent() || signal.aborted) return;
            Object.assign(draft, rebuiltLevels);
            draft.lastMergeError = null;
            draft.rawVectors = clonePlainData(memoryData.rawVectors);
            const checkpoint = deferRecoveryCheckpoint(stageCheckpoint);
            try {
                await saveReplacementMemory(checkpoint, draft);
            } catch (error) {
                if (metadata?.tiandao_memory === memoryData && buildMemoryUpdateBaseline(memoryData) === baseline
                    && (recoveryChatSignature(chat.slice(0, endMessageId + 1)) === signature || !isActive())) {
                    retainPendingSummarySave(saveKey, memoryData, { before, draft, signature, endMessageId,
                        kind: 'merge', roundNumber: before.lastProcessedRound, roundRange, recoveryBefore,
                        recoveryDraft: checkpoint.recoveryDraft || captureRecoveryMetadata(metadata) });
                }
                if (isActive()) updateStatusBar("❌ 保存重建结果未确认；原摘要已保留，请重试保存，不会重新调用 API：" + memoryOperationError(error), true);
                return;
            }
            await reportSavedMemoryChange(isActive, checkpoint, `已修改第 ${roundRange} 轮，并重建高层摘要`);
        } finally {
            finishSummaryTask(task);
        }
    }, "重建记忆层级");
    return job.finally(() => {
        if (pendingHierarchyEdits.get(chatKey) === token) pendingHierarchyEdits.delete(chatKey);
        if (isActive()) updateFloatingWidgetUI();
    });
}

window.tiandaoSaveStoryEntry = async (lvl, idx) => {
    const page = document.getElementById("tiandao_story_page_timeline");
    const ta = page?.querySelector(`.tiandao-story-entry[data-lvl="${lvl}"][data-idx="${idx}"] .tiandao-entry-editor-input`);
    if (!ta) {
        window.tiandaoCancelStoryEntry();
        return;
    }
    const newText = ta.value;
    if (!newText.trim()) {
        updateStatusBar("⚠️ 剧情总结内容不能为空", true);
        return;
    }
    if (newText.length > MAX_SUMMARY_SAVE_CHARS) {
        updateStatusBar(`⚠️ 剧情总结最多 ${MAX_SUMMARY_SAVE_CHARS} 字符，当前 ${newText.length} 字符；内容未保存`, true);
        return;
    }
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    const memoryData = getChatMemory();
    const numericLevel = Number(lvl);
    const editingId = storyEditingId;
    const findItem = memory => editingId
        ? memory.levels?.[lvl]?.find(entry => entry?.id === editingId)
            || (numericLevel === 0 ? memory.archivePool?.find(entry => entry?.id === editingId) : null)
        : memory.levels?.[lvl]?.[idx];
    const item = findItem(memoryData);
    if (!item) {
        window.tiandaoCancelStoryEntry();
        updateStatusBar("⚠️ 该剧情条目已被合并或移除，请重新选择", true);
        return;
    }
    if (String(item.text || "") === newText) { window.tiandaoCancelStoryEntry(); return; }
    const stageCheckpoint = prepareRecoveryCheckpoint("编辑剧情总结", memoryData);
    if (!stageCheckpoint) return;

    const draft = clonePlainData(memoryData);
    const draftItem = findItem(draft);
    const archiveEntry = numericLevel === 0 ? draft.archivePool.find(entry =>
        entry?.level === 0 && ((item.id && entry.id === item.id)
            || (Number.isInteger(item.startMessageId) && Number.isInteger(item.endMessageId)
                && entry.startMessageId === item.startMessageId && entry.endMessageId === item.endMessageId))
    ) : null;
    // 摘要不再携带向量；原文向量按消息内容签名自动失效，编辑摘要文本无需清理嵌入。
    for (const entry of new Set([draftItem, archiveEntry])) {
        if (!entry) continue;
        entry.text = newText;
    }
    reconcileMergeError(draft);
    const epoch = ++summaryEpoch;
    storyEditingKey = null;
    storyEditingId = null;

    const hasL0 = draft.archivePool.some(entry => entry?.level === 0);
    const needsHierarchyRebuild = numericLevel > 0 || isMemoryEntryCoveredByHigherLevels(memoryData, item, 0);
    if (!hasL0 || !needsHierarchyRebuild) {
        const checkpoint = deferRecoveryCheckpoint(stageCheckpoint);
        try {
            await saveReplacementMemory(checkpoint, draft);
        } catch (error) {
            if (isActive()) {
                updateFloatingWidgetUI();
                renderStoryTimeline();
                updateStatusBar("❌ 保存剧情总结失败：" + memoryOperationError(error), true);
            }
            return;
        }
        const success = needsHierarchyRebuild ? `已修改第 ${item.roundRange} 轮的剧情总结`
            : `已修改第 ${item.roundRange} 轮 L0 摘要；该范围尚未并入高层，L1～L3 未改动`;
        await reportSavedMemoryChange(isActive, checkpoint, success, { renderTimeline: true });
        return;
    }

    const textOverrides = new Map();
    if (numericLevel > 0) {
        const source = findHierarchyEditSource(draft.levels, numericLevel, draftItem);
        if (source) setHierarchyTextOverride(textOverrides, source.level, source.item, newText);
    }
    setHierarchyTextOverride(textOverrides, numericLevel, draftItem, newText);
    renderStoryTimeline();
    return startHierarchyRebuildTransaction({
        draft, memoryData, chatKey, metadata, epoch, stageCheckpoint, textOverrides,
        targetLevel: numericLevel, roundRange: item.roundRange,
    });
};

/**
 * 「数据」分页：清空当前存档，保存失败时恢复原记忆
 */
async function clearCurrentChatMemory() {
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata || !isActiveChatContext(ctx)) return;
    if (!confirm("确定要清空当前聊天存档的所有记忆与状态账本吗？")) return;
    const checkpoint = checkpointBeforeChange("清空记忆");
    if (!checkpoint) return;
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    summaryEpoch++;
    cancelFactRequests();
    summaryTaskGate.invalidate();
    try {
        await saveReplacementMemory(checkpoint, createEmptyMemoryData());
    } catch (error) {
        if (isActive()) {
            updateFloatingWidgetUI({ forceLedger: true });
            updateStatusBar("❌ 清空记忆失败，已在当前页面保留原记忆和恢复点：" + memoryOperationError(error), true);
        }
        return;
    }
    if (!isActive()) return;
    storyEditingKey = null;
    storyEditingId = null;
    storyViewRange = null;
    storyPage = 0;
    invalidateRoundIndexCache(ctx.chat || []);
    await reportSavedMemoryChange(isActive, checkpoint, "已清空本存档记忆账本", { syncHidden: true });
}

function selectedRecoveryPoint(metadata) {
    const points = metadata?.[RECOVERY_KEY];
    if (!Array.isArray(points)) return null;
    const selectedId = document.getElementById("tiandao_recovery_select")?.value;
    return selectedId ? points.find(point => point?.id === selectedId) : null;
}

function exportSelectedRecovery() {
    const ctx = getSTContext();
    const point = selectedRecoveryPoint(ctx.chatMetadata || window.chat_metadata);
    if (!point) return;
    if (!point.memory || typeof point.chatSignature !== "string") {
        updateStatusBar("❌ 恢复点缺少记忆或有效的来源签名，无法导出", true);
        return;
    }
    exportMemoryJson(point.memory, "suwei_backup", point.chatSignature);
}

/** 导出当前存档或所选恢复点的记忆 JSON。 */
function exportMemoryJson(memoryData = null, prefix = "suwei_memory", chatSignature) {
    const ctx = getSTContext();
    const exportedAt = Date.now();
    const backup = createMemoryBackup(memoryData ?? getChatMemory(), chatSignature ?? recoveryChatSignature(ctx.chat || []), exportedAt);
    const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeChatName = String(ctx.name2 || "chat")
        .slice(0, 500)
        .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_")
        .slice(0, 80);
    a.download = `${prefix}_${safeChatName || "chat"}_${exportedAt}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 「数据」分页：验证文件并覆盖当前存档记忆。 */
function importMemoryJsonFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
        updateStatusBar("⚠️ 记忆文件超过 20MB，已拒绝导入以避免界面卡死", true);
        return;
    }
    const ctx = getSTContext();
    const chatKey = getChatKey(ctx);
    const metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata || !isActiveChatContext(ctx)) {
        updateStatusBar("请先打开需要导入记忆的聊天", true);
        return;
    }
    if (memoryOperationBusy() || storyEditingKey) { updateStatusBar("请先结束记忆任务或剧情编辑", true); return; }
    const isActive = () => matchesMemoryOperation(chatKey, metadata);
    const reportReadError = error => {
        if (isActive()) updateStatusBar("❌ 读取记忆文件失败：" + memoryOperationError(error || "请重新选择文件"), true);
    };
    try {
        const reader = new FileReader();
        reader.onerror = () => reportReadError(reader.error);
        reader.onabort = () => { if (isActive()) updateStatusBar("已取消读取记忆文件"); };
        reader.onload = async () => {
            if (!isActive()) {
                updateStatusBar("⚠️ 读取文件时已切换聊天，请重新选择文件", true);
                return;
            }
            const currentChat = getSTContext().chat || [];
            let imported;
            try {
                imported = parseMemoryBackup(reader.result, recoveryChatSignature(currentChat));
            } catch (error) {
                updateStatusBar("❌ 导入记忆数据失败：" + memoryOperationError(error), true);
                return;
            }
            if (memoryOperationBusy() || storyEditingKey) { updateStatusBar("请先结束记忆任务或剧情编辑", true); return; }
            const sourceNote = imported.sourceVerified ? "" : "来源未验证：文件未记录聊天来源，或其来源与当前聊天不匹配。请确认要将该记忆导入当前聊天。\n\n";
            if (!confirm(sourceNote + "导入会覆盖当前记忆；容量允许时将建立恢复点。确定继续吗？")) return;
            const checkpoint = checkpointBeforeChange("导入记忆");
            if (!checkpoint) return;
            summaryEpoch++;
            summaryTaskGate.invalidate();
            try {
                await saveReplacementMemory(checkpoint, imported.memory);
            } catch (error) {
                if (isActive()) {
                    updateFloatingWidgetUI({ forceLedger: true });
                    updateStatusBar("❌ 导入记忆数据失败，已在当前页面保留原记忆和恢复点：" + memoryOperationError(error), true);
                }
                return;
            }
            if (!isActive()) return;
            storyViewRange = null;
            storyPage = 0;
            invalidateRoundIndexCache(currentChat);
            await reportSavedMemoryChange(isActive, checkpoint, "记忆已导入", { syncHidden: true });
        };
        reader.readAsText(file);
    } catch (error) {
        reportReadError(error);
    }
}

async function scanChatHistory(backfillBtn) {
    if (isBackfilling) {
        abortBackfillFlag = true;
        requestSummaryTaskStop();
        updateStatusBar("⏸️ 正在安全停止历史回溯...");
        return;
    }
    if (!canOrganizeStoryMemory()) return;
    if (getPendingSummarySave()) return retryPendingSummarySave();
    if (activeSummaryTask || activeSummaryChats.size > 0 || pendingHierarchyEdits.size > 0) {
        updateStatusBar("⏳ 已有总结任务正在进行，请先等待或点击停止", true);
        return;
    }
    const ctx = getSTContext();
    const chat = ctx.chat || [];
    if (chat.length === 0) return updateStatusBar("当前无历史消息可扫描", true);
    const memoryData = getChatMemory();
    const metadata = ctx.chatMetadata || window.chat_metadata;
    const saveKey = getStateSaveKey(ctx);
    const settings = getSettings();
    const l0Chunk = resolveL0RoundsPerSummary(settings);
    const completeOnly = settings.l0MergeMode !== "manual";
    const missing = collectMissingAiTurns(chat, memoryData, Infinity, getSettings().includeNativeHidden,
        getCachedRoundIndex(chat, getSettings().includeNativeHidden));
    const hasHistoricalGaps = missing.some(turn => turn.idx <= memoryData.lastProcessedMessageId);
    const groups = groupAiTurnsForL0(missing, l0Chunk, completeOnly);
    if (missing.length === 0) return retryHierarchyMerges();
    if (completeOnly && groups.length === 0) {
        updateStatusBar(hasHistoricalGaps
            ? `历史缺档不足 ${l0Chunk} 轮，未扫描；请在剧情页选择范围补档。`
            : `当前有 ${missing.length}/${l0Chunk} 轮未归档，暂不扫描。`);
        return;
    }
    if (hasHistoricalGaps) {
        return runStoryResummarize(missing, {
            button: backfillBtn,
            title: "扫描并补齐历史缺档",
            groups,
        });
    }
    if (!confirm(`确定要扫描当前存档中的历史对话轮次吗？`)) return;
    isBackfilling = true;
    abortBackfillFlag = false;
    summaryEpoch++;
    const backfillEpoch = summaryEpoch;
    const backfillChatKey = getChatKey();
    activeBackfillChatKey = backfillChatKey;
    const task = beginSummaryTask({
        label: "补总结旧历史",
        total: 1,
        canCancel: true,
    });
    const signal = task?.controller?.signal || null;
    backfillBtn.innerHTML = `<i class="fa-solid fa-stop"></i> 暂停扫描`;
    let rawSyncStart = memoryData.lastProcessedMessageId + 1;
    try {
        const userName = ctx.name1 || "User";
        const charName = ctx.name2 || "Character";
        const result = await backfillExistingChatHistory(getSettings(), memoryData, chat, userName, charName, {
            processPromptText: await loadHostPromptProcessor(ctx),
            hostContextForBatch: dialogueText => buildSummaryHostContext(ctx, getSettings(), memoryData, dialogueText, charName),
            onProgress: (cur, total, roundNumber) => {
                updateSummaryTask(task, {
                    current: cur,
                    total,
                    roundNumber,
                    detail: `正在总结第 ${roundNumber} 轮`,
                });
                updateStatusBar(`⏳ 扫描旧历史 (${cur}/${total}) · 第 ${roundNumber} 轮...`);
            },
            onRetry: (attempt, total, error, roundNumber) => {
                updateSummaryTask(task, {
                    detail: `第 ${roundNumber} 轮解析失败，正在自动重试 (${attempt - 1}/${total - 1})`,
                });
                updateStatusBar(
                    `⏳ 第 ${roundNumber} 轮解析失败，自动重试 (${attempt - 1}/${total - 1})：${String(error?.message || "等待重新解析").slice(0, 80)}`,
                    true,
                );
            },
            onChunkSaved: async () => {
                if (!isCurrentChat(backfillChatKey) || currentMemoryReference() !== memoryData) throw new Error("聊天已切换，进度等待原存档重试保存");
                memoryData.lastSummaryError = null;
                await saveChatMemory();
                runRawVectorSync(chat, memoryData, { minMessageIndex: rawSyncStart, maxMessageIndex: memoryData.lastProcessedMessageId });
                rawSyncStart = memoryData.lastProcessedMessageId + 1;
                await refreshPromptInjection().catch(() => {});
            },
            shouldAbort: () => abortBackfillFlag
                || isSummaryTaskCancelled(task)
                || !isCurrentChat(backfillChatKey)
                || backfillEpoch !== summaryEpoch,
            shouldCommitTurn: () => isCurrentChat(backfillChatKey)
                && backfillEpoch === summaryEpoch,
            signal,
            onSaveFailed: pending => {
                if (metadata?.tiandao_memory !== memoryData) return;
                retainPendingSummarySave(saveKey, memoryData, pending);
                memoryData.lastSummaryError = { message: "摘要已生成，等待重试保存", roundNumber: pending.roundNumber, at: Date.now() };
            },
        });
        if (!isCurrentChat(backfillChatKey)) return;
        if (backfillEpoch !== summaryEpoch) {
            await saveChatMemory().catch(() => {});
            updateFloatingWidgetUI();
            updateStatusBar(task?.cancelRequested || abortBackfillFlag
                ? "⏸️ 已停止历史回溯，已保存进度。"
                : "⏸️ 聊天内容已变化，已停止历史回溯。");
            return;
        }
        memoryData.lastSummaryError = null;
        syncHiddenMessagesState();
        updateFloatingWidgetUI();
        const unprocessed = Math.max(0, missing.length - result.processedCount);
        updateStatusBar(result.mergeFailed
            ? `⚠️ 已保存 ${result.processedCount} 轮 L0，高层合并待重试；本次扫描已停止。`
            : result.aborted
                ? `⏸️ 已暂停，当前已处理 ${result.processedCount} 轮；再次点击可继续。`
                : (unprocessed > 0 && completeOnly
                    ? `✅ 已扫描 ${result.processedCount} 轮；余下 ${unprocessed} 轮未满 ${l0Chunk} 轮。`
                    : `✅ 存量历史按轮次扫描构建完成！`));
    } catch (e) {
        if (e?.code === "MEMORY_SAVE_FAILED") {
            if (isCurrentChat(backfillChatKey) && currentMemoryReference() === memoryData) {
                updateFloatingWidgetUI();
                updateStatusBar("❌ 历史摘要已生成但保存失败；请重试保存，不会重新调用 API", true);
            }
            return;
        }
        if (!isCurrentChat(backfillChatKey) || backfillEpoch !== summaryEpoch) return;
        if (signal?.aborted || e?.name === "AbortError") {
            memoryData.lastSummaryError = null;
            await saveChatMemory().catch(() => {});
            updateStatusBar(`⏸️ 已停止历史回溯，已保存进度。`);
            return;
        }
        memoryData.lastSummaryError = {
            message: String(e?.message || "历史回溯中断").slice(0, 300),
            roundNumber: numOr(memoryData.lastProcessedRound, 0) + 1,
            at: Date.now(),
        };
        await saveChatMemory().catch(() => {});
        updateFloatingWidgetUI();
        updateStatusBar(`❌ 历史回溯中断: ${e.message}`, true);
    }
    finally {
        isBackfilling = false;
        activeBackfillChatKey = null;
        backfillBtn.innerHTML = `<i class="fa-solid fa-clock-rotate-left"></i> 一键扫描旧历史`;
        finishSummaryTask(task);
    }
}

function getHistoryRetrievalSource(settings = getSettings()) {
    return settings.enableRetrieval ? (settings.vectorRawMemory ? 'raw' : 'summary') : 'off';
}

function setHistoryRetrievalSource(value) {
    const settings = getSettings();
    const source = ['summary', 'raw'].includes(value) ? value : 'off';
    settings.enableRetrieval = source !== 'off';
    settings.vectorRawMemory = source === 'raw';
    saveSettings();
    renderRetrievalSettings();
    refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
    updateFloatingWidgetUI();
    updateStatusBar(source === 'raw' ? '已选择原文片段召回；旧历史可在数据页补齐索引'
        : source === 'summary' ? '已选择微摘要本地召回' : '历史召回已关闭，长期事实按独立开关运行');
}

function embeddingConnectionReady(settings = getSettings()) {
    return Boolean(settings.useEmbeddingApi && String(settings.embeddingApiUrl || '').trim()
        && String(settings.embeddingApiKey || '').trim());
}

function renderRetrievalSettings() {
    const settings = getSettings(), source = getHistoryRetrievalSource(settings);
    const setText = (id, value) => { const node = document.getElementById(id); if (node) node.textContent = value; };
    const sourceInput = document.getElementById('tiandao_retrieval_source');
    if (sourceInput) sourceInput.value = source;
    const topK = document.getElementById('tiandao_retrieval_topk');
    if (topK) topK.disabled = source === 'off';
    const ready = embeddingConnectionReady(settings);
    setText('tiandao_retrieval_status', !settings.enabled ? '引擎已暂停，历史召回未运行。'
        : source === 'off' ? '历史召回已关闭。'
            : source === 'summary' ? '本地检索 L0 微摘要，不调用 Embedding。'
                : !ready ? '待配置：请在 API 页启用 Embedding 并填写地址与 Key。'
                    : !settings.autoHideOldMessages ? '原文替换已关闭，原文召回与自动建索引暂停。'
                        : '召回已替换的旧原文；旧历史在数据页补齐索引。');
    setText('tiandao_facts_retrieval_status', !settings.longTermMemory ? '已关闭，已保存事实保留。'
        : !settings.enabled ? '引擎已暂停，事实召回未运行。'
            : ready ? '独立召回：向量 + 本地词法，最多 6 条。'
                : '独立召回：本地词法，最多 6 条。');
    setText('tiandao_embedding_status', !settings.useEmbeddingApi ? '已关闭；长期事实可使用本地词法。'
        : !ready ? '请补全地址与 Key。' : '已配置，原文片段与长期事实按各自开关使用。');
    const box = document.getElementById('tiandao_embedding_box');
    if (box) box.hidden = !settings.useEmbeddingApi;
    if (!settings.useEmbeddingApi && activeModelMenu?.input.id === 'tiandao_emb_model') closeModelMenu();
}

function showVectorSettings(page, targetId) {
    document.getElementById('tiandao_tab_settings_btn')?.click();
    document.getElementById(`tiandao_settings_${page}_tab`)?.click();
    const target = document.getElementById(targetId);
    target?.scrollIntoView?.({ block: 'nearest' });
    const control = target?.querySelector('input, select, button:not(:disabled)');
    control?.focus({ preventScroll: true });
}

let vectorStatusSequence = 0;
async function refreshVectorIndexStatus() {
    const status = document.getElementById('tiandao_vector_index_status');
    if (!status) return;
    const sequence = ++vectorStatusSequence;
    const ctx = getSTContext(), memory = getChatMemory(), settings = getSettings(), chat = ctx.chat || [];
    const isActive = captureChatSaveIdentity(ctx, ctx.chatMetadata || window.chat_metadata);
    const signature = vectorSettingsSignature(settings);
    const isCurrent = () => sequence === vectorStatusSequence && isActive()
        && currentMemoryReference(ctx) === memory && signature === vectorSettingsSignature();
    const rawButton = document.getElementById('tiandao_raw_vectors_fill');
    const factButton = document.getElementById('tiandao_fact_vectors_fill');
    if (rawButton) rawButton.disabled = true;
    if (factButton) factButton.disabled = true;
    const retry = document.getElementById('tiandao_vector_retry_save');
    const busy = memoryOperationBusy() || rawVectorSyncBusy || Boolean(factVectorSync) || isHostGenerating(ctx);
    if (retry) { retry.hidden = !pendingVectorSaves.has(memory); retry.disabled = busy; }
    const showStats = (kind, stats) => {
        for (const key of ['usable', 'pending', 'stale']) {
            const node = document.getElementById(`tiandao_${kind}_vectors_${key}`);
            if (node) node.textContent = String(stats[key]);
        }
        const stored = document.getElementById(`tiandao_${kind}_vectors_stored`);
        if (stored) stored.textContent = `已保存 ${stats.stored} 条向量 · 当前${kind === 'raw' ? '原文' : '公开事实'} ${stats.total} 条`
            + (stats.sampled ? ` · 采样略过 ${stats.sampled} 条` : '');
    };
    if (!isActiveChatContext(ctx)) {
        const empty = { stored: 0, usable: 0, pending: 0, stale: 0, total: 0 };
        showStats('raw', empty); showStats('fact', empty);
        status.textContent = '进入聊天后可查看并补齐索引。';
        return;
    }
    const facts = getFactVectorStats(settings, memory);
    showStats('fact', facts);
    const ready = settings.enabled && embeddingConnectionReady(settings);
    if (factButton) factButton.disabled = busy || !ready || !settings.longTermMemory || !(facts.pending + facts.stale);
    try {
        const readText = createPromptTextReader(chat, await loadHostPromptProcessor(ctx), '', settings.includeNativeHidden);
        if (!isCurrent()) return;
        const raw = getRawVectorStats(settings, memory, chat, { readText });
        showStats('raw', raw);
        if (rawButton) rawButton.disabled = busy || !ready || getHistoryRetrievalSource(settings) !== 'raw' || !(raw.pending + raw.stale);
        status.textContent = pendingVectorSaves.has(memory) ? '有已生成索引尚未确认保存，请重试保存。'
            : busy ? '当前有任务运行，完成后可补齐索引。'
                : !ready ? '在 API 页配置 Embedding 后可补齐，现有索引保留。'
                    : '可用数按当前服务、模型与正文过滤规则核对。';
    } catch (_) {
        if (!isCurrent()) return;
        for (const key of ['usable', 'pending', 'stale', 'stored']) {
            const node = document.getElementById(`tiandao_raw_vectors_${key}`);
            if (node) node.textContent = '—';
        }
        status.textContent = '正文过滤不可用，暂不能读取或补齐原文索引。';
    }
}

function bindEmbeddingTest() {
    const button = document.getElementById('tiandao_test_embedding_btn');
    if (!button) return;
    const label = button.querySelector('span'), result = document.getElementById('tiandao_embedding_test_result');
    const idleLabel = label?.textContent;
    let inFlight = false;
    button.addEventListener('click', async () => {
        if (inFlight) return;
        flushSettingInputs();
        const config = { ...getSettings() };
        if (!embeddingConnectionReady(config)) {
            if (result) result.textContent = '请先启用 Embedding 并填写地址与 Key。';
            return;
        }
        const signature = JSON.stringify([config.useEmbeddingApi, config.embeddingApiUrl, config.embeddingApiKey, config.embeddingModel]);
        const isCurrent = () => {
            const current = getSettings();
            return signature === JSON.stringify([current.useEmbeddingApi, current.embeddingApiUrl, current.embeddingApiKey, current.embeddingModel]);
        };
        inFlight = true;
        button.setAttribute('aria-disabled', 'true');
        if (label) label.textContent = '正在测试…';
        if (result) result.textContent = '正在验证向量接口与批量格式…';
        try {
            const vectors = await getEmbeddingVectors(config, ['溯微连接测试：旅人在城门归还铜钥匙。', '溯微连接测试：守卫把铜钥匙放进木匣。'],
                15000, null, { bypassCooldown: true });
            if (!isCurrent()) return;
            const failure = getRuntimeDiagnostics().lastEmbeddingFailure;
            const message = vectors ? `测试通过 · ${vectors[0].length} 维向量，支持批量格式。`
                : `测试未通过${failure?.status ? `（HTTP ${failure.status}）` : '，请检查连接或批量响应格式'}。`;
            if (result) result.textContent = message;
            updateStatusBar(message, !vectors);
        } catch (_) {
            if (isCurrent() && result) result.textContent = '测试未通过，请检查 Embedding 配置。';
        } finally {
            inFlight = false;
            button.removeAttribute('aria-disabled');
            if (label) label.textContent = idleLabel;
        }
    });
}

function bindApiTest() {
    const button = document.getElementById("tiandao_test_api_btn");
    if (!button) return;
    const label = button.querySelector("span");
    const idleLabel = label?.textContent;
    const requestFields = ["tiandao_api_url", "tiandao_api_key", "tiandao_api_transport", "tiandao_model", "tiandao_temp", "tiandao_stream_mode"];
    const readInputs = () => requestFields.map(id => document.getElementById(id)?.value.trim());
    let inFlight = false;
    button.addEventListener("click", async () => {
        if (inFlight) return;
        inFlight = true;
        // 保留键盘焦点，同时拒绝本次请求结束前的再次激活。
        button.setAttribute("aria-disabled", "true");
        if (label) label.textContent = "正在测试连通性…";
        const chatKey = getChatKey();
        const inputs = readInputs();
        const isCurrent = () => isCurrentChat(chatKey) && readInputs().every((value, i) => value === inputs[i]);
        try {
            flushSettingInputs();
            updateStatusBar("⏳ 正在测试独立 API 连接…");
            const result = await callIndependentLLM(
                { ...getSettings() },
                [{ role: "user", content: "请仅回复“连接成功”四个字。" }],
                { jsonMode: false, timeoutMs: 120_000 },
            );
            if (!result?.trim()) throw Error('渠道未返回模型回复，请检查模型名称和连接方式');
            if (isCurrent()) updateStatusBar(`✅ API 测试通过！模型回复: ${result.slice(0, 30)}`);
        } catch (error) {
            if (isCurrent()) updateStatusBar(`❌ API 连接失败: ${error.message}`, true);
        } finally {
            inFlight = false;
            button.removeAttribute("aria-disabled");
            if (label) label.textContent = idleLabel;
        }
    });
}

function renderPlayerMode(memory = currentMemoryReference()) {
    const control = document.getElementById('tiandao_player_mode');
    if (!control) return;
    const mode = resolvePlayerMode(memory?.playerMode);
    control.value = mode;
    control.disabled = !isActiveChatContext(getSTContext()) || memoryOperationBusy();
    const hint = document.getElementById('tiandao_player_mode_hint');
    if (hint) hint.textContent = mode === 'observer'
        ? '你在场外。只追踪剧中人物，关系须写明双方。保留旧记录。'
        : mode === 'player'
            ? '用你在剧情中的姓名或唯一别名保留档案。多人卡中，未标对象的关系分默认指向当轮玩家。'
            : '按每轮署名和剧情判断。天道、观测者等默认旁观。若你扮演同名人物，请选「玩家入局」。';
}

async function changePlayerMode(event) {
    const ctx = getSTContext(), metadata = ctx.chatMetadata || window.chat_metadata;
    if (!metadata || !isActiveChatContext(ctx) || memoryOperationBusy() || isHostGenerating()) {
        renderPlayerMode();
        updateStatusBar('请在当前聊天的生成与记忆任务结束后切换参与方式', true);
        return;
    }
    const mode = resolvePlayerMode(event.target.value);
    const memory = getChatMemory(), previous = memory.playerMode;
    if (mode === resolvePlayerMode(previous)) return;
    const active = captureChatSaveIdentity(ctx, metadata);
    recoveryBusy = true;
    memory.playerMode = mode;
    renderPlayerMode(memory);
    try {
        await saveChatMemory({ syncFactVectors: false });
    } catch (error) {
        if (previous === undefined) delete memory.playerMode;
        else memory.playerMode = previous;
        if (active()) updateStatusBar('参与方式未能确认保存，页面已恢复原选项。' + memoryOperationError(error), true);
        return;
    } finally {
        recoveryBusy = false;
        renderPlayerMode();
    }
    if (!active()) return;
    updateFloatingWidgetUI({ forceLedger: true });
    updateStatusBar('已保存当前聊天的参与方式。后续整理按新方式处理，未重跑历史。');
    await refreshPromptInjection('', { skipRetrieval: true, allowNetwork: false }).catch(() => {});
}

function bindSettingsUI() {
    document.getElementById('tiandao_player_mode')?.addEventListener('change', changePlayerMode);
    renderPlayerMode();
    document.getElementById("tiandao_settings_retry_save")?.addEventListener("click", retrySettingsSave);
    document.getElementById("tiandao_pending_save_retry")?.addEventListener("click", () => retryPendingSummarySave());
    const settings = getSettings();
    bindLongTermFactsUI();
    bindPlaceArchiveUI();
    bindArchiveRecordUI();
    bindWorldArchiveUI();
    document.getElementById('tiandao_narrative_search')?.addEventListener('input', () => {
        scheduleArchiveSearch('narrative', () => renderNarrativeArchive(null, true));
    });
    document.getElementById('tiandao_narrative_list')?.addEventListener('change', event => {
        const id = event.target.id;
        if (id !== 'td-narrative-category') return;
        renderNarrativeArchive();
        document.getElementById(id)?.focus();
    });

    const syncStateUpdateHint = () => {
        const hint = document.getElementById("tiandao_state_update_hint");
        if (!hint) return;
        const current = getSettings();
        const mode = resolveStateUpdateMode(current);
        const manual = current.l0MergeMode === "manual";
        const l0Active = !manual && current.autoSummarizePerTurn;
        const chunk = resolveL0RoundsPerSummary(current);
        const retryHint = `失败自动重试上限 ${Math.max(0, Math.min(5, numOr(current.summaryRetryCount, 2)))} 次`;
        const l0Frequency = l0Active
            ? `L0 每满 ${chunk} 轮调用一次总结 API${current.summarizeTiming === "after_reply" ? "（回复完成后）" : "（发送下一条时）"}；${retryHint}`
            : manual ? "L0 仅手动合并，不自动调用总结 API" : "自动 L0 已关闭，不会自动调用总结 API";
        if (mode === "with_summary") {
            hint.textContent = manual
                ? `${l0Frequency}；状态更新随手动 L0 合并执行，不单独调用状态 API。`
                : `${l0Frequency}；状态只随 L0 总结更新，不按每轮单独调用 API。`;
        } else if (mode === "independent") {
            hint.textContent = `${l0Frequency}；状态每轮调用一次总结 API${l0Active ? "，与同轮到期的 L0 合并复用为一次请求" : ""}。重试状态会再次调用 API。`;
        } else {
            hint.textContent = `${l0Frequency}；状态由主模型随正文返回，不额外调用状态 API。重读/重整正文状态不调用 API，也不会回退到独立 API。`;
        }
    };

    const bindCheck = (id, key, onChange) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.checked = Boolean(settings[key]);
        el.addEventListener("change", () => {
            settings[key] = el.checked;
            saveSettings();
            if (onChange) onChange(el.checked);
        });
    };

    // 输入即保存（350ms 防抖），失焦时立即落盘；数值留空保存为空串并回退内置默认值
    const bindInput = (id, key, isNum = false, onChange = null, options = {}) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = settings[key] ?? "";
        const entry = { el, key, isNum, onChange, timer: null, notifyIfUnchanged: Boolean(options.notifyIfUnchanged) };
        settingsInputRegistry.push(entry);
        if (options.selectOnFocus) {
            el.addEventListener("focus", () => {
                // 选中旧值，避免在默认的“1”后输入“5”变成“15”。
                el.select?.();
            });
        }
        el.addEventListener("input", () => {
            clearTimeout(entry.timer);
            entry.timer = setTimeout(
                () => commitSettingInput(entry, !options.deferCallbackUntilCommit),
                350,
            );
        });
        el.addEventListener("change", () => {
            clearTimeout(entry.timer);
            commitSettingInput(entry, true, entry.notifyIfUnchanged);
        });
    };

    bindCheck("tiandao_enabled", "enabled", () => {
        invalidateActiveSummaryWork("插件开关已变更");
        refreshPromptInjection().catch(error => console.warn("[溯微] 开关切换后刷新注入失败:", error?.name || error?.message || error));
        syncHiddenMessagesState();
        updateFloatingWidgetUI();
    });
    bindCheck("tiandao_auto_summarize", "autoSummarizePerTurn", syncStateUpdateHint);
    const syncL0ModeUi = () => {
        const autoSummarizeEl = document.getElementById("tiandao_auto_summarize");
        if (autoSummarizeEl) autoSummarizeEl.disabled = getSettings().l0MergeMode === "manual";
    };
    bindInput("tiandao_l0_chunk", "l0RoundsPerSummary", true, (value) => {
        const chunk = resolveL0RoundsPerSummary({ l0RoundsPerSummary: value });
        settings.l0RoundsPerSummary = chunk;
        const input = document.getElementById("tiandao_l0_chunk");
        if (input) input.value = String(chunk);
        saveSettings();
        syncStateUpdateHint();
        updateStatusBar(getSettings().l0MergeMode === "manual"
            ? `✅ L0 手动模式；后续手动合并的起算轮数仍从最新未归档轮开始`
            : `✅ 后续每满 ${chunk} 轮自动归档为一条 L0`);
        updateFloatingWidgetUI();
    }, { deferCallbackUntilCommit: true, notifyIfUnchanged: true, selectOnFocus: true });
    bindInput("tiandao_l0_merge_mode", "l0MergeMode", false, (value) => {
        syncL0ModeUi();
        syncStateUpdateHint();
        updateStatusBar(value === "manual"
            ? "✅ 已切换为手动合并 L0；可在剧情页选择连续轮次执行"
            : "✅ 已切换为满指定轮数自动合并 L0");
        renderStoryRecoveryState();
        updateFloatingWidgetUI();
    });
    syncL0ModeUi();
    syncStateUpdateHint();
    bindInput("tiandao_state_update_mode", "stateUpdateMode", false, () => {
        syncStateUpdateHint();
        invalidateActiveSummaryWork("状态更新方式已变更");
        const memory = getChatMemory();
        const sync = ensureLiveStateStorage(memory);
        const latest = sync.entries.at(-1) || sync.base;
        latest.sourceFingerprint = buildChatMessageFingerprint([(getSTContext().chat || [])[latest.endMessageId]])[0] || "";
        saveChatMemory().catch(error => updateStatusBar("⚠️ 模式已切换，但状态基准保存失败：" + error.message, true));
        refreshPromptInjection("", { skipRetrieval: true }).catch(error => console.warn("[溯微] 模式切换后刷新注入失败:", error?.name || error?.message || error));
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar("✅ 状态更新方式已切换，仅对后续回复生效；未自动调用 API 或重跑历史");
    });
    bindInput("tiandao_summary_retry", "summaryRetryCount", true);
    bindInput("tiandao_summarize_timing", "summarizeTiming");
    bindInput("tiandao_custom_summary_instruction", "customSummaryInstruction");
    const customSummaryEl = document.getElementById("tiandao_custom_summary_instruction");
    if (customSummaryEl && !String(settings.customSummaryInstruction || "").trim()) {
        customSummaryEl.placeholder = DEFAULT_SUMMARY_INSTRUCTION;
    }
    document.getElementById("tiandao_reset_summary_instruction_btn")?.addEventListener("click", () => {
        settings.customSummaryInstruction = "";
        if (customSummaryEl) {
            customSummaryEl.value = "";
            customSummaryEl.placeholder = DEFAULT_SUMMARY_INSTRUCTION;
        }
        saveSettings();
        updateStatusBar("✅ 已恢复默认总结指导");
    });
    bindInput("tiandao_widget_theme", "widgetTheme", false, () => applyWidgetAppearance());
    document.getElementById("tiandao_theme_gallery")?.addEventListener("click", (event) => {
        const btn = event.target?.closest?.("[data-theme-pick]");
        const picked = btn?.getAttribute("data-theme-pick");
        if (!picked || !Object.prototype.hasOwnProperty.call(WIDGET_THEME_ICONS, picked)) return;
        const current = getSettings();
        current.widgetTheme = picked;
        const selectEl = document.getElementById("tiandao_widget_theme");
        if (selectEl) selectEl.value = picked;
        applyWidgetAppearance();
        saveSettings();
    });
    bindInput("tiandao_font_family", "widgetFontFamily", false, () => applyWidgetAppearance());
    const fontScaleInput = document.getElementById("tiandao_font_scale");
    const fontScaleValue = document.getElementById("tiandao_font_scale_value");
    const syncFontScalePreview = (value = fontScaleInput?.value) => {
        const scale = Math.min(130, Math.max(85, numOr(value, 100)));
        if (fontScaleValue) fontScaleValue.textContent = `${Math.round(scale)}%`;
        if (fontScaleInput) fontScaleInput.value = String(scale);
        document.documentElement.style.setProperty("--sw-font-scale", String(scale / 100));
    };
    bindInput("tiandao_font_scale", "widgetFontScale", true, (value) => {
        syncFontScalePreview(value);
        applyWidgetAppearance();
    });
    if (fontScaleInput) {
        syncFontScalePreview();
        fontScaleInput.addEventListener("input", () => syncFontScalePreview());
    }
    bindCheck("tiandao_use_json_mode", "useJsonMode");
    bindCheck("tiandao_include_native_hidden", "includeNativeHidden", () => {
        invalidateActiveSummaryWork("隐藏楼层轮次规则已变更");
        syncHiddenMessagesState();
        refreshPromptInjection().catch(() => {});
        updateFloatingWidgetUI();
        updateStatusBar("⚠️ 已更改隐藏楼层轮次规则；如旧存档出现轮次错位，请重新扫描或重建剧情总结", true);
    });

    bindCheck("tiandao_auto_hide", "autoHideOldMessages", (checked) => {
        const count = syncHiddenMessagesState();
        if (!checked) {
            updateStatusBar(`👁️ 已改为发送全部可见原文${count ? `，并恢复 ${count} 条插件隐藏记录` : ""}`);
        } else {
            updateStatusBar(`📚 已开启聊天记录替换：保留最近 ${numOr(settings.keepRecentRoundsCount, 5)} 轮一问一答原文`);
        }
        refreshPromptInjection("", { skipRetrieval: true }).catch(() => {});
        updateFloatingWidgetUI();
    });
    bindInput("tiandao_keep_recent", "keepRecentRoundsCount", true, (val) => {
        syncHiddenMessagesState();
        if (settings.autoHideOldMessages) {
            updateStatusBar(`📏 已更新保留轮数：至少保留最近 ${numOr(val, 5)} 轮原文，未归档内容也会保留`);
        }
        refreshPromptInjection("", { skipRetrieval: true }).catch(() => {});
        updateFloatingWidgetUI();
    });

    bindInput("tiandao_api_url", "apiUrl");
    bindInput("tiandao_api_key", "apiKey");
    bindInput("tiandao_api_transport", "apiTransport");
    bindInput("tiandao_model", "model");
    bindInput("tiandao_temp", "temperature", true);
    bindInput("tiandao_request_timeout", "requestTimeoutSeconds", true);
    bindInput("tiandao_stream_mode", "streamMode");
    const bodyFilterChanged = () => {
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        updateFloatingWidgetUI();
    };
    bindInput("tiandao_target_tags", "targetContentTags", false, bodyFilterChanged);
    bindInput("tiandao_strip_tags", "customStripTags", false, bodyFilterChanged);
    const apiProfileSelect = document.getElementById("tiandao_api_profile_select");
    if (apiProfileSelect) apiProfileSelect.addEventListener("change", loadSelectedApiProfile);
    const apiProfileSaveBtn = document.getElementById("tiandao_api_profile_save_btn");
    if (apiProfileSaveBtn) apiProfileSaveBtn.addEventListener("click", saveCurrentApiProfile);
    const apiProfileDeleteBtn = document.getElementById("tiandao_api_profile_delete_btn");
    if (apiProfileDeleteBtn) apiProfileDeleteBtn.addEventListener("click", deleteSelectedApiProfile);
    refreshApiProfileSelect();

    bindInput("tiandao_merge_chunk", "mergeChunkSize", true);
    const refreshScene = () => {
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        updateFloatingWidgetUI();
    };
    bindCheck('tiandao_scene_memory', 'sceneMemory', refreshScene);
    bindCheck('tiandao_scoped_ledger', 'scopedLedger', refreshScene);
    bindInput('tiandao_clue_reminder_days', 'clueReminderDays', true, refreshScene, { selectOnFocus: true });
    bindCheck('tiandao_narrative_memory', 'narrativeMemory', enabled => {
        invalidateActiveSummaryWork('剧情脉络开关已变更');
        refreshScene();
        updateStatusBar(enabled ? '从下次归档开始记录剧情脉络' : '已暂停记录与召回，已有脉络仍可查看');
    });
    bindCheck('tiandao_include_host_context', 'includeHostContext', () => {
        invalidateActiveSummaryWork('背景设定参考开关已变更');
    });
    bindCheck('tiandao_place_memory', 'placeMemory', enabled => {
        invalidateActiveSummaryWork('地点档案开关已变更');
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        updateFloatingWidgetUI();
        updateStatusBar(enabled ? '地点档案已开启，从下一次归档开始记录' : '地点档案已暂停，仍可在「档案 → 地点」查看已有记录');
    });
    bindCheck('tiandao_relationship_memory', 'relationshipMemory', () => {
        invalidateActiveSummaryWork('人物往来开关已变更');
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        renderCharacterArchive();
    });
    bindInput('tiandao_world_mode', 'worldMode', false, () => {
        settings.worldMode = resolveWorldMode(settings);
        invalidateActiveSummaryWork('剧情推进方式已变更');
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        renderWorldStory();
        updateFloatingWidgetUI({ forceLedger: true });
        updateStatusBar('剧情推进方式已切换为' + WORLD_MODES[settings.worldMode] + '，将在新归档时生效');
    });
    bindCheck("tiandao_long_term_memory", "longTermMemory", () => {
        invalidateActiveSummaryWork('长期事实开关已变更');
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        renderRetrievalSettings();
        updateFloatingWidgetUI();
        updateStatusBar(getSettings().longTermMemory ? '长期事实已启用；旧历史可在「档案 → 事实」手动提取' : '长期事实已关闭，已保存事实保留');
    });
    const retrievalSource = document.getElementById('tiandao_retrieval_source');
    if (retrievalSource) {
        retrievalSource.value = getHistoryRetrievalSource(settings);
        retrievalSource.addEventListener('change', () => setHistoryRetrievalSource(retrievalSource.value));
    }
    bindInput("tiandao_retrieval_topk", "retrievalTopK", true);
    document.getElementById('tiandao_retrieval_api_btn')?.addEventListener('click', () => showVectorSettings('api', 'tiandao_embedding_service'));
    document.getElementById('tiandao_embedding_indexes_btn')?.addEventListener('click', () => showVectorSettings('data', 'tiandao_vector_index_panel'));
    document.getElementById('tiandao_raw_vectors_fill')?.addEventListener('click', runRawVectorBackfill);
    document.getElementById('tiandao_fact_vectors_fill')?.addEventListener('click', () => runVectorBackfill('fact'));
    document.getElementById('tiandao_vector_retry_save')?.addEventListener('click', retryVectorIndexSave);

    const embeddingSettingsChanged = () => {
        const result = document.getElementById('tiandao_embedding_test_result');
        if (result) result.textContent = '';
        renderRetrievalSettings();
        refreshPromptInjection('', { allowNetwork: false }).catch(() => {});
        updateFloatingWidgetUI();
    };
    bindCheck("tiandao_use_embedding", "useEmbeddingApi", embeddingSettingsChanged);
    bindInput("tiandao_emb_url", "embeddingApiUrl", false, embeddingSettingsChanged);
    bindInput("tiandao_emb_key", "embeddingApiKey", false, embeddingSettingsChanged);
    bindInput("tiandao_emb_model", "embeddingModel", false, (value) => {
        const select = document.getElementById("tiandao_emb_model_select");
        if (select) select.value = String(value || "");
        embeddingSettingsChanged();
    });
    bindCheck("tiandao_emb_filter_models", "embeddingModelFilterOnly", () => {
        const visibleNames = refreshEmbeddingModelOptions();
        if (visibleNames.length > 0) {
            updateStatusBar(`已显示 ${visibleNames.length} 个可选模型`);
        }
    });
    renderRetrievalSettings();
    bindEmbeddingTest();
    bindApiTest();

    const resetAppearanceBtn = document.getElementById("tiandao_reset_appearance_btn");
    if (resetAppearanceBtn) resetAppearanceBtn.addEventListener("click", () => {
        const current = getSettings();
        current.widgetTheme = DEFAULT_SETTINGS.widgetTheme;
        current.widgetFontScale = DEFAULT_SETTINGS.widgetFontScale;
        current.widgetFontFamily = DEFAULT_SETTINGS.widgetFontFamily;
        widgetLauncher.reset();
        for (const [id, key] of [
            ["tiandao_widget_theme", "widgetTheme"],
            ["tiandao_font_family", "widgetFontFamily"],
            ["tiandao_font_scale", "widgetFontScale"],
        ]) {
            const el = document.getElementById(id);
            if (el) el.value = String(current[key]);
        }
        syncFontScalePreview(current.widgetFontScale);
        applyWidgetAppearance();
        saveSettings();
        updateStatusBar("✅ 已恢复默认外观");
    });

    const backfillBtn = document.getElementById("tiandao_backfill_btn");
    if (backfillBtn) backfillBtn.addEventListener("click", () => scanChatHistory(backfillBtn));

    const restoreHiddenBtn = document.getElementById("tiandao_restore_hidden_btn");
    if (restoreHiddenBtn) restoreHiddenBtn.addEventListener("click", () => {
        settings.autoHideOldMessages = false;
        syncHiddenMessagesState();
        const autoHideEl = document.getElementById("tiandao_auto_hide");
        if (autoHideEl) autoHideEl.checked = false;
        saveSettings();
        refreshPromptInjection("", { skipRetrieval: true }).catch(() => {});
        updateFloatingWidgetUI();
        updateStatusBar(`👁️ 已恢复显示所有历史原文。`);
    });

    const clearBtn = document.getElementById("tiandao_clear_memory_btn");
    if (clearBtn) clearBtn.addEventListener("click", clearCurrentChatMemory);

    // 「数据」分页：导出 / 导入记忆数据
    const exportBtn = document.getElementById("tiandao_export_json_btn");
    if (exportBtn) exportBtn.addEventListener("click", () => exportMemoryJson());

    document.getElementById("tiandao_recovery_restore")?.addEventListener("click", restoreSelectedRecovery);
    document.getElementById("tiandao_recovery_select")?.addEventListener("change", renderRecoveryPoints);
    document.getElementById("tiandao_recovery_export")?.addEventListener("click", exportSelectedRecovery);
    const importInput = document.getElementById("tiandao_import_json_input");
    document.getElementById("tiandao_import_json_btn")?.addEventListener("click", () => importInput?.click());
    if (importInput) importInput.addEventListener("change", (ev) => {
        importMemoryJsonFile(ev.target.files?.[0]);
        ev.target.value = ""; // 允许重复选择同一个文件
    });

}

function registerMemoryEvents(ctx = getSTContext()) {
    const eventSource = ctx.eventSource || window.eventSource;
    const eventTypes = ctx.eventTypes || ctx.event_types || window.event_types || window.eventTypes || {};
        if (eventSource && eventTypes) {
            if (eventTypes.WORLD_INFO_ACTIVATED) eventSource.on(eventTypes.WORLD_INFO_ACTIVATED, (entries) => {
                const current = getSTContext();
                if (!isActiveChatContext(current)) return;
                recordActivatedWorldInfo(getStateSaveKey(current), entries);
            });
            if (eventTypes.CHAT_CHANGED) eventSource.on(eventTypes.CHAT_CHANGED, async () => {
                if (generationSetup) generationSetup.stale = true;
                chatLoadEpoch++;
                discardCleanupPreview();
                cancelFactRequests();
                const loadEpoch = chatLoadEpoch;
                clearDryRunPrompts(getSTContext());
                clearTimeout(swipePreviewTimer);
                invalidateRoundIndexCache(getSTContext().chat || []);
                summaryEpoch++;
                summaryQueue = Promise.resolve();
                activeSummaryChats.clear();
                pendingHierarchyEdits.clear();
                clearSwipeRepairTimer();
                if (activeSummaryTask) requestSummaryTaskStop();
                if (isBackfilling) abortBackfillFlag = true;
                storyEditingKey = null;
                storyEditingId = null;
                storyViewRange = null;
                storyPage = 0;
                storySearchQuery = "";
                storyMemoryScope = "active";
                placeArchive?.reset();
                lastInjectionPreview = null;
                injectionRequestSequence++;
                const searchInput = document.getElementById("tiandao_story_search");
                if (searchInput) searchInput.value = "";
                const scopeInput = document.getElementById("tiandao_story_scope");
                if (scopeInput) scopeInput.value = "active";
                const changedChatMemory = getChatMemory();
                if (changedChatMemory.lastSummaryError) {
                    changedChatMemory.lastSummaryError = null;
                    await saveChatMemory().catch(() => {});
                }
                if (loadEpoch !== chatLoadEpoch) return;
                collapsedInventoryCards.clear();
                refreshChatFingerprint(getSTContext().chat || []);
                syncHiddenMessagesState();
                await refreshPromptInjection().catch(error => console.warn("[溯微] 聊天切换后刷新注入失败:", error?.name || error?.message || error));
                syncHiddenMessagesState(); updateFloatingWidgetUI();
            });
            if (eventTypes.GENERATION_STARTED) eventSource.on(eventTypes.GENERATION_STARTED, async (type, _options, dryRun) => {
                clearSwipeRepairTimer();
                const current = getSTContext();
                if (!dryRun) activeHostGeneration = { key: getStateSaveKey(current), loadEpoch: chatLoadEpoch };
                updateFloatingWidgetUI();
                const loadEpoch = chatLoadEpoch, key = getStateSaveKey(current);
                clearDryRunPrompts(current);
                invalidateRoundIndexCache(current.chat || []);
                syncHiddenMessagesState({ generationType: type, restoreOnly: type === "quiet" || (dryRun && typeof current.setExtensionPrompt !== "function") });
                await visibilitySaveQueue;
                if (loadEpoch !== chatLoadEpoch || key !== getStateSaveKey(getSTContext())) return;
                const sourceMessages = (current.chat || []).filter(message => message && (!message.is_system
                    || (current.isToolCallingSupported?.() && Array.isArray(message.extra?.tool_invocations))));
                if (type === "swipe") sourceMessages.pop();
                generationSetup = { key, loadEpoch, type, epoch: summaryEpoch, settingsSignature: JSON.stringify(getSettings()), dryRun: Boolean(dryRun), sourceMessages, sourceLength: current.chat?.length || 0,
                    hiddenMessages: new Set((current.chat || []).filter(message => message?.is_system && message.extra?.tiandao_hidden)) };
                if (!dryRun || !getSettings().enabled || type === "quiet") return;
                const canInject = typeof current.setExtensionPrompt === "function";
                let plan = await refreshPromptInjection("", { generationType: type, allowNetwork: false, rawOnly: !canInject });
                if (loadEpoch !== chatLoadEpoch || key !== getStateSaveKey(getSTContext())) return;
                const outgoing = preparePromptHistory(current.chat || [], text => text, type, Boolean(current.isToolCallingSupported?.()));
                // Failed native writes or unavailable interfaces must not produce duplicate history.
                if (plan && outgoing.length !== plan.rawMessages) plan = await refreshPromptInjection("", { generationType: type, allowNetwork: false, rawOnly: true });
                if (canInject && plan && loadEpoch === chatLoadEpoch && key === getStateSaveKey(getSTContext())) publishDryRunPrompts(current, plan);
            });
            const verifyDryRun = () => {
                const setup = generationSetup;
                if (!setup?.dryRun) return;
                if (setup.stale || setup.loadEpoch !== chatLoadEpoch || setup.epoch !== summaryEpoch
                    || setup.settingsSignature !== JSON.stringify(getSettings()) || setup.key !== getStateSaveKey(getSTContext())) {
                    clearDryRunPrompts(getSTContext());
                    throw new Error("聊天、原文或设置已变化，已取消过期的干跑预览");
                }
            };
            if (eventTypes.CHAT_COMPLETION_PROMPT_READY) eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, data => {
                if (data.dryRun) verifyDryRun();
            });
            if (eventTypes.GENERATE_AFTER_DATA) eventSource.on(eventTypes.GENERATE_AFTER_DATA, (_data, dryRun) => {
                if (dryRun) { verifyDryRun(); clearDryRunPrompts(getSTContext()); }
                generationSetup = null;
            });
            for (const event of [eventTypes.GENERATION_STOPPED, eventTypes.GENERATION_ENDED].filter(Boolean)) {
                eventSource.on(event, () => {
                    activeHostGeneration = null;
                    clearDryRunPrompts(getSTContext());
                    scheduleRestoredSwipePreview();
                    updateFloatingWidgetUI();
                });
            }
            if (eventTypes.USER_MESSAGE_RENDERED) eventSource.on(eventTypes.USER_MESSAGE_RENDERED, () => {
                const chat = getSTContext().chat || [];
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
                updateFloatingWidgetUI();
            });
            if (eventTypes.CHARACTER_MESSAGE_RENDERED) eventSource.on(eventTypes.CHARACTER_MESSAGE_RENDERED, async (msgId) => {
                const settings = getSettings();
                clearSwipeRepairTimer();
                const currentCtx = getSTContext();
                const chat = currentCtx.chat || [];
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
                syncHiddenMessagesState(); updateFloatingWidgetUI();
                const stateMode = resolveStateUpdateMode(settings);
                if (stateMode !== "with_summary") enqueueLiveStateUpdates(chat, msgId, { ctx: currentCtx });
                if (stateMode !== "independent" && settings.autoSummarizePerTurn && settings.summarizeTiming === "after_reply") {
                    const chatKey = getChatKey();
                    const epoch = summaryEpoch;
                    enqueuePendingAiTurns(chat, msgId, {
                        ctx: currentCtx,
                        chatKey,
                        epoch,
                        label: "即时归档",
                    });
                }
            });
            if (eventTypes.MESSAGE_DELETED) eventSource.on(eventTypes.MESSAGE_DELETED, async () => {
                const eventCtx = getSTContext();
                const isActive = captureChatSaveIdentity(eventCtx, eventCtx.chatMetadata || window.chat_metadata);
                clearSwipeRepairTimer();
                const chat = getSTContext().chat || [];
                invalidateRoundIndexCache(chat);
                const previousFingerprint = lastChatFingerprint.slice();
                const currentFingerprint = buildChatFingerprint(chat);
                invalidateActiveSummaryWork("消息已删除");
                refreshChatFingerprint(chat);
                const memoryData = getChatMemory();
                const reconciled = reconcileMemoryAfterMessageDeletion(
                    memoryData,
                    chat,
                    previousFingerprint,
                    currentFingerprint,
                    getSettings().includeNativeHidden,
                    { skipNormalize: true },
                );
                const clearedDeletedRoundError = Boolean(memoryData.lastSummaryError);
                if (reconciled || clearedDeletedRoundError) {
                    // 删除的可能正是失败轮次；即使存档游标未变化，也清除过期错误并保存。
                    memoryData.lastSummaryError = null;
                    syncHiddenMessagesState();
                    await saveMemoryQuietly();
                    if (!isActive()) return;
                    await refreshPromptInjection().catch(() => {});
                    if (!isActive()) return;
                }
                syncHiddenMessagesState(); updateFloatingWidgetUI();
            });
            if (eventTypes.MESSAGE_EDITED) eventSource.on(eventTypes.MESSAGE_EDITED, async (idx) => {
                const eventCtx = getSTContext();
                const isActive = captureChatSaveIdentity(eventCtx, eventCtx.chatMetadata || window.chat_metadata);
                clearSwipeRepairTimer();
                invalidateActiveSummaryWork("消息已编辑");
                const currentCtx = getSTContext();
                const chat = currentCtx.chat || [];
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
                const memoryData = getChatMemory();
                const hadProcessed = Math.max(memoryData.lastProcessedMessageId, getStateLedgerCursor(memoryData).endMessageId) >= idx;
                const rolledBack = rollbackMemoryFromMessageIndex(memoryData, idx, { skipNormalize: true });
                if (hadProcessed || rolledBack) {
                    memoryData.lastSummaryError = null;
                    syncHiddenMessagesState();
                    await saveMemoryQuietly();
                    if (!isActive()) return;
                    syncHiddenMessagesState();
                }
                const targetMsg = chat[idx];
                const settings = getSettings();
                if (resolveStateUpdateMode(settings) !== "with_summary") enqueueLiveStateUpdates(chat, chat.length - 1, { allowSummary: false });
                if (settings.enabled
                    && settings.autoSummarizePerTurn
                    && settings.l0MergeMode !== "manual"
                    && settings.summarizeTiming === "after_reply") {
                    const chatKey = getChatKey();
                    const epoch = summaryEpoch;
                    enqueuePendingAiTurns(chat, chat.length - 1, {
                        ctx: currentCtx,
                        chatKey,
                        epoch,
                        label: "编辑后重建",
                    });
                } else if (targetMsg && !targetMsg.is_user
                    && settings.enabled
                    && settings.autoSummarizePerTurn
                    && settings.l0MergeMode !== "manual") {
                    const chatKey = getChatKey();
                    const epoch = summaryEpoch;
                    enqueuePendingAiTurns(chat, idx, {
                        ctx: currentCtx,
                        chatKey,
                        epoch,
                        label: "编辑后重建",
                    });
                } else {
                    await refreshPromptInjection().catch(() => {});
                    if (!isActive()) return;
                }
                updateFloatingWidgetUI();
            });
            if (eventTypes.MESSAGE_SWIPED) eventSource.on(eventTypes.MESSAGE_SWIPED, async (idx) => {
                const eventCtx = getSTContext();
                const isActive = captureChatSaveIdentity(eventCtx, eventCtx.chatMetadata || window.chat_metadata);
                clearSwipeRepairTimer();
                invalidateActiveSummaryWork("已切换 Swipe");
                const chat = getSTContext().chat || [];
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
                const memoryData = getChatMemory();
                const startFloor = idx > 0 && chat[idx - 1]?.is_user ? idx - 1 : idx;
                const hadProcessed = Math.max(memoryData.lastProcessedMessageId, getStateLedgerCursor(memoryData).endMessageId) >= startFloor;
                const rolledBack = rollbackMemoryFromMessageIndex(memoryData, startFloor, { skipNormalize: true });
                if (hadProcessed || rolledBack) {
                    memoryData.lastSummaryError = null;
                    syncHiddenMessagesState();
                    await saveMemoryQuietly();
                    if (!isActive()) return;
                    syncHiddenMessagesState();
                    await refreshPromptInjection().catch(() => {});
                    if (!isActive()) return;
                    updateFloatingWidgetUI();
                }
                if (resolveStateUpdateMode(getSettings()) !== "with_summary") enqueueLiveStateUpdates(chat, idx, { allowSummary: false });
                syncHiddenMessagesState();
                await refreshPromptInjection("", { allowNetwork: false }).catch(() => {});
                if (!isActive()) return;
                scheduleAfterReplySwipeRepair(getChatKey());
            });
            if (eventTypes.MESSAGE_UPDATED) eventSource.on(eventTypes.MESSAGE_UPDATED, () => {
                const chat = getSTContext().chat || [];
                invalidateRoundIndexCache(chat);
                refreshChatFingerprint(chat);
            });
        }
}

(async function initTiandaoMemoryExtension() {
    try {
        initFloatingWidget();

        const ctx = getSTContext();
        const eventSource = ctx.eventSource || window.eventSource;
        const eventTypes = ctx.eventTypes || ctx.event_types || window.event_types || window.eventTypes || {};
        const startupMemory = getChatMemory();
        if (startupMemory.lastSummaryError) {
            startupMemory.lastSummaryError = null;
            await saveChatMemory().catch(() => {});
        }
        invalidateRoundIndexCache(ctx.chat || []);
        refreshChatFingerprint(ctx.chat || []);
        syncHiddenMessagesState();
        await refreshPromptInjection("", { allowNetwork: false });

        registerMemoryEvents(ctx);
        updateFloatingWidgetUI();
        console.log("[溯微] v1.25.0（场景召回与剧情脉络）加载完毕！");
    } catch (err) { console.error("[溯微] 初始化异常:", err); }
})();
