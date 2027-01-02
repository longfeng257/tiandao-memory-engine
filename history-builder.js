import { buildSceneContext } from './scene-memory.js';
import { playerContext, readerFilter, castPatch, isObserver } from './player-mode.js';
import { normalizeFarHistory } from './far-history.js';
import { getActiveFacts } from './long-term-memory.js';
import { formatPlaceHit, recallPlaces } from './place-memory.js';
import { RELATION_KINDS, recallRelationships } from './relationship-memory.js';
import { resolveWorldMode, worldProgressForPrompt, worldDirectorPrompt, worldStoryBaseline, filterWorldArchive, playerNamesThrough, messagePrompt } from './world-story.js';
import { cachedBuildPlaceAtlas, cachedRecallNarrative, cachedBuildRelationshipIndex, cachedWorldStoryRecords } from './archive-index-cache.js';
import { buildStateUpdateInstruction, stripStateUpdateMessage, stripStateUpdateBlocks } from "./state-protocol.js";
import { cleanMessageText } from './host-prompt.js';
import { publicEvidenceText } from './evidence-view.js';
import { planMemoryInjections } from './memory-plan.js';
import { clueReminderSchedule } from './clue-reminders.js';
import { buildSourceProvenance } from './source-provenance.js';
import { getArchiveReadView } from './live-archive.js';
import { playerArchiveView } from './archive-records.js';
import { ledgerItemIdentity, sanitizeSummaryFlourish, buildInjectedMemoryPrompt, roleplayViewers, buildRoundMessageIndex, computeHiddenMessageCutoff, estimatePromptTokens, numOr, parseRoundRange, getL0CoverageRanges, hasSummaryFacts, isRoundRangeCovered, getStateLedgerAtMessage, resolveStateUpdateMode } from "./memory-engine.js";

const hasHistoricalFacts = hasSummaryFacts;

// Only expand underspecified replies. A short but explicit question (e.g. 铜钥匙呢) stays in control.
export function contextualRetrievalQuery(user, messages, settings) {
    if (!settings.sceneMemory || !user) return user;
    const cue = user.replace(/[\s\p{P}*]/gu, '');
    if (cue.length > 24 || !/^(?:继续(?:吧|写|剧情|说|下去)?|然后呢?|接下来呢?|后来呢?|嗯+|好(?:吧|的)?|那(?:件事|个|里)呢|[他她它](?:们)?(?:后来|现在|接着)?(?:呢|怎么样了?|去哪(?:里)?了?|说了什么|怎么说|是谁)|我?(?:伸手|默默|点点头)?(?:接过|接住|拿起|打开|推开|收下|看向|跟着|望向|翻开|拆开)(?:[了来它他她那扇石门封信看一眼下]*)|continue|goon|whatnext|thenwhat)$/iu.test(cue)) return user;
    for (let i = messages.length - 1; i >= Math.max(0, messages.length - 8); i--) {
        const message = messages[i];
        if (!message || message.is_user || message.is_system || message.extra?.suwei_history || message.extra?.tool_invocations) continue;
        const text = cleanMessageText(stripStateUpdateBlocks(message.mes), settings.targetContentTags, settings.customStripTags);
        if (text) return user + '\n' + text.slice(-240);
    }
    return user;
}

function sceneInventory(ledger, participants) {
    const items = new Set(), ambiguousItems = new Set();
    for (const key of participants) {
        for (const value of ledger?.characters?.[key]?.inventory || []) {
            const name = ledgerItemIdentity(value);
            if (items.has(name)) ambiguousItems.add(name);
            if (name) items.add(name);
        }
    }
    return { items: [...items], ambiguousItems: [...ambiguousItems] };
}


// Only share an exact public quote within its source turn. Keep status, direction and scope on each record.
function evidenceIndex(history, entries) {
    const seen = new Set();
    const key = (range, text) => JSON.stringify([String(range), text.trim()]);
    for (const item of entries) {
        const text = item.isRaw ? item.text : sanitizeSummaryFlourish(item.text, Infinity);
        if (text && history.includes(text)) seen.add(key(item.roundRange, text));
    }
    return (range, text) => {
        if (!text?.trim() || !range) return false;
        const id = key(range, text);
        if (seen.has(id)) return true;
        seen.add(id);
        return false;
    };
}

function addNestedIndex(index, keys, item) {
    let branch = index;
    for (let i = 0; i < keys.length - 1; i++) {
        let next = branch.get(keys[i]);
        if (!next) branch.set(keys[i], next = new Map());
        branch = next;
    }
    const key = keys.at(-1);
    const bucket = branch.get(key);
    if (bucket) bucket.push(item);
    else branch.set(key, [item]);
}

function getNestedIndex(index, keys) {
    let branch = index;
    for (const key of keys) {
        branch = branch?.get(key);
        if (!branch) return undefined;
    }
    return branch;
}

function indexVisibleMessages(visible) {
    const byExtra = new Map();
    const byDateAndName = new Map();
    const byText = new Map();
    for (const item of visible) {
        const message = item.message;
        if (message.extra) addNestedIndex(byExtra, [message.is_user, message.extra], item);
        if (message.send_date) addNestedIndex(byDateAndName, [message.is_user, message.send_date, message.name], item);
        addNestedIndex(byText, [message.is_user, message.mes], item);
    }
    return { byExtra, byDateAndName, byText };
}

// Bind the host's preprocessed copies to source positions, never to filtered array offsets.
export function bindCoreHistory(coreChat, fullChat, canUseTools = false, sourceMessages = null) {
    const identities = new Map(fullChat.map((message, index) => [message, index]));
    const visible = sourceMessages
        ? sourceMessages.filter(message => identities.has(message)).map(message => ({ message, index: identities.get(message) }))
        : fullChat.map((message, index) => ({ message, index }))
            .filter(({ message }) => message && (!message.is_system || (canUseTools && Array.isArray(message.extra?.tool_invocations))));
    let visibleIndexes;
    let previous = -1;
    return coreChat.filter(message => !message?.extra?.suwei_history).map(message => {
        let sourceIndex = identities.get(message);
        if (sourceIndex === undefined) {
            visibleIndexes ||= indexVisibleMessages(visible);
            const candidates = new Set();
            if (message.extra) {
                for (const item of getNestedIndex(visibleIndexes.byExtra, [message.is_user, message.extra]) || []) {
                    if (item.message.is_user === message.is_user && item.message.extra === message.extra) candidates.add(item);
                }
            }
            if (message.send_date) {
                for (const item of getNestedIndex(visibleIndexes.byDateAndName, [message.is_user, message.send_date, message.name]) || []) {
                    if (item.message.is_user === message.is_user && item.message.send_date === message.send_date
                        && item.message.name === message.name) candidates.add(item);
                }
            }
            if (candidates.size === 1) sourceIndex = candidates.values().next().value.index;
        }
        if (sourceIndex === undefined && Number.isInteger(message.index)) sourceIndex = visible[message.index]?.index;
        if (sourceIndex === undefined) {
            visibleIndexes ||= indexVisibleMessages(visible);
            const match = (getNestedIndex(visibleIndexes.byText, [message.is_user, message.mes]) || [])
                .find(item => item.index > previous && item.message.is_user === message.is_user && item.message.mes === message.mes);
            sourceIndex = match?.index;
        }
        if (sourceIndex !== undefined) previous = sourceIndex;
        return { message, sourceIndex, order: previous };
    });
}

function selectHistoricalEntries(memory, eligibleTurns, archive, turns = eligibleTurns) {
    const limit = eligibleTurns.length;
    const coverage = getL0CoverageRanges(archive.filter(hasHistoricalFacts), { aiTurns: turns });
    const candidates = archive.map(item => ({ item, rank: 0 }));
    for (let rank = 1; rank <= 3; rank++) {
        for (const item of memory.levels?.[rank] || []) candidates.push({ item, rank });
    }
    let farSegments = [];
    try { farSegments = normalizeFarHistory(memory.farHistory).segments; }
    catch { /* An invalid compressed view cannot hide its source dialogue. */ }
    for (const segment of farSegments) candidates.push({
        item: { ...segment, roundRange: `${segment.earliestRound}-${segment.latestRound}` }, rank: 4,
    });
    const byStart = new Map();
    for (const { item, rank } of candidates) {
        const { start, end } = parseRoundRange(item.roundRange);
        if (rank > 0 && (item.sourceSignature || item.sourceIds?.length)) {
            const provenance = buildSourceProvenance(memory.archivePool, item.roundRange);
            if (!provenance || provenance.sourceSignature !== item.sourceSignature
                || (item.sourceIds && JSON.stringify(provenance.sourceIds) !== JSON.stringify(item.sourceIds))) continue;
        }
        if (start < 1 || start > limit || !hasHistoricalFacts(item)) continue;
        if (end > limit || end < start) continue;
        if (end > turns.length || (rank > 0 && !isRoundRangeCovered({ start, end }, coverage))) continue;
        if (rank === 0 && (item.endMessageId !== turns[end - 1]?.idx
            || item.startMessageId !== turns[start - 1]?.window.startMessageId
            || !Number.isInteger(item.startMessageId))) continue;
        // Higher tiers may omit legacy endpoints, but an explicit endpoint must match.
        if (rank > 0 && ((item.startMessageId !== undefined && item.startMessageId !== turns[start - 1]?.window.startMessageId)
            || (item.endMessageId !== undefined && item.endMessageId !== turns[end - 1]?.idx))) continue;
        if (!byStart.has(start)) byStart.set(start, []);
        byStart.get(start).push({ item, rank, end });
    }
    // Tile a contiguous prefix, minimizing L0 coverage before preferring higher tiers.
    const paths = [{ cost: [0, 0, 0, 0, 0, 0] }];
    const isBetter = (left, right) => {
        const difference = left.findIndex((value, i) => value !== right[i]);
        return difference >= 0 && left[difference] < right[difference];
    };
    for (let start = 1; start <= limit; start++) {
        const previous = paths[start - 1];
        if (!previous) continue;
        for (const candidate of byStart.get(start) || []) {
            const { rank, end } = candidate;
            const cost = previous.cost.slice();
            if (!rank) cost[0] += end - start + 1;
            else cost[5 - rank] -= end - start + 1;
            cost[5]++;
            if (!paths[end] || isBetter(cost, paths[end].cost)) paths[end] = { cost, previous, candidate };
        }
    }
    const covered = paths.length - 1;
    const selected = [];
    for (let path = paths[covered]; path?.candidate; path = path.previous) selected.push(path.candidate);
    return { selected: selected.reverse(), covered };
}

function narrator(text, kind, sourceRound) {
    return { name: '溯微记忆', is_user: false, is_system: false, mes: text,
        extra: { type: 'narrator', suwei_history: true, suwei_kind: kind, suwei_source_round: sourceRound } };
}

export function formatHistoryPreview(messages) {
    return messages.map(message => {
        const role = message.extra?.type === 'narrator' ? '剧情记忆 / system' : (message.is_user ? '玩家 / user' : '角色 / assistant');
        return '【' + role + (message.name ? ' · ' + message.name : '') + '】\n' + String(message.mes || '');
    }).join('\n\n');
}

// The same pure coverage decision drives native visibility and outgoing replacement.
export function buildHistoryCoverage(memory, fullChat, settings, options = {}) {
    const generationEnd = Math.min(fullChat.length - 1, options.generationEnd ?? fullChat.length - 1);
    const roundIndex = options.roundIndex || buildRoundMessageIndex(fullChat, settings.includeNativeHidden);
    const turns = roundIndex.aiTurns.filter(turn => turn.idx <= generationEnd);
    const archive = (memory.archivePool || []).filter(item => Number.isInteger(item.endMessageId) && item.endMessageId <= generationEnd);
    if (options.forceRawHistory) {
        return { rawStart: 0, selected: [], coveredRounds: 0, generationEnd, hiddenIndexes: new Set(),
            keepRounds: Math.max(1, Math.floor(numOr(settings.keepRecentRoundsCount, 5))),
            retainedRounds: turns.length, fallback: '预算省略历史摘要，对应原文已恢复' };
    }
    let rawStart = settings.autoHideOldMessages
        ? computeHiddenMessageCutoff(fullChat.slice(0, generationEnd + 1), Math.max(1, numOr(settings.keepRecentRoundsCount, 5)), memory.lastProcessedMessageId, settings.includeNativeHidden, { aiTurns: turns })
        : 0;
    let boundaryReason = "";
    if (options.canUseTools) {
        const toolTurn = turns.find(turn => turn.idx < rawStart && fullChat.slice(turn.window.startMessageId, turn.idx + 1)
            .some(message => Array.isArray(message?.extra?.tool_invocations) || message?.extra?.tool_call_id));
        if (toolTurn) { rawStart = toolTurn.window.startMessageId; boundaryReason = "工具调用链需要保留原文"; }
    }
    const eligibleTurns = turns.filter(turn => turn.idx < rawStart);
    const { selected, covered: pastRound } = selectHistoricalEntries(memory, eligibleTurns, archive, turns);
    if (pastRound < eligibleTurns.length) rawStart = eligibleTurns[pastRound].window.startMessageId;
    const hiddenIndexes = new Set();
    for (const turn of turns) {
        if (turn.idx >= rawStart) break;
        for (let index = turn.window.startMessageId; index <= turn.idx; index++) {
            const message = fullChat[index];
            if (message && (!message.is_system || message.extra?.tiandao_hidden)
                && !(options.canUseTools && Array.isArray(message.extra?.tool_invocations))) hiddenIndexes.add(index);
        }
    }
    return { rawStart, selected, coveredRounds: pastRound, generationEnd, hiddenIndexes,
        keepRounds: Math.max(1, Math.floor(numOr(settings.keepRecentRoundsCount, 5))),
        retainedRounds: turns.length - pastRound, fallback: pastRound < eligibleTurns.length ? '缺档或分组摘要跨入原文窗口，保留原文' : boundaryReason };
}

// Replace only the host's ephemeral chat-history array. Source chats, cards and presets remain native.
export function buildChatHistoryReplacement(memory, fullChat, coreChat, settings, retrieved = [], primaryName = '', options = {}) {
    const bound = options.bound || bindCoreHistory(coreChat, fullChat, options.canUseTools);
    const sourceEnd = bound.reduce((max, item) => Number.isInteger(item.sourceIndex) ? Math.max(max, item.sourceIndex) : max, -1);
    const generationEnd = options.generationEnd ?? sourceEnd;
    const roundIndex = options.roundIndex || buildRoundMessageIndex(fullChat, settings.includeNativeHidden);
    const coverage = buildHistoryCoverage(memory, fullChat, settings, { ...options, generationEnd, roundIndex });
    const { rawStart, selected, coveredRounds: pastRound } = coverage;
    const rawFallbackMessages = options.forceRawHistory
        ? options.rawFallback ?? options.rawFallbackFactory?.() ?? [] : [];
    // Other extensions' synthetic messages have no source position and must be retained.
    let raw = bound.filter(item => !Number.isInteger(item.sourceIndex) || item.sourceIndex >= rawStart
        || fullChat[item.sourceIndex]?.extra?.suwei_auto_hide_opt_out
        || (options.canUseTools && Array.isArray(item.message.extra?.tool_invocations)))
        .map(item => {
            const message = stripStateUpdateMessage(item.message, fullChat[item.sourceIndex]);
            return message === item.message ? item : { ...item, message };
        });
    const restoredRawIndexes = new Set();
    if (rawFallbackMessages.length) {
        const present = new Set(raw.map(item => item.sourceIndex).filter(Number.isInteger));
        for (const item of rawFallbackMessages) {
            const index = item?.sourceIndex;
            if (!Number.isInteger(index) || index < 0 || index > generationEnd || present.has(index) || !item.message) continue;
            const extra = { ...(item.message.extra || {}) };
            delete extra.tiandao_hidden;
            const message = { ...item.message, is_system: false, extra };
            raw.push({ message, sourceIndex: index, order: index });
            present.add(index);
            restoredRawIndexes.add(index);
        }
        raw.sort((a, b) => (a.sourceIndex ?? a.order) - (b.sourceIndex ?? b.order));
    }
    const retrievedL0s = (retrieved || []).filter(item => item && !item.isRaw);
    const retrievedRaw = (retrieved || []).filter(item => item?.isRaw);
    const detailById = new Map();
    for (const item of [...(memory.archivePool || []).filter(item => item.pinned), ...retrievedL0s]) {
        if (!Number.isInteger(item.endMessageId) || item.endMessageId > generationEnd) continue;
        detailById.set(item.id || item.roundRange, item);
    }
    const details = [...detailById.values()];
    const pastDetails = details.filter(item => parseRoundRange(item.roundRange).end <= pastRound);
    // 已在近期原文窗口里的片段不再重复注入；只保留被记忆替换掉的旧原文片段。
    const rawEndIndexes = new Set(raw.map(item => item.sourceIndex));
    const rawDetails = retrievedRaw.filter(item => Number.isInteger(item.messageId) && item.messageId >= 0
        && item.messageId < rawStart && item.messageId <= generationEnd && !rawEndIndexes.has(item.messageId));
    let events = raw.map((item, sequence) => ({ position: Number.isInteger(item.sourceIndex) ? item.sourceIndex : item.order + 0.01, sequence, message: item.message }));
    // Facts have their own retrieval channel and do not depend on historical coverage.
    const activeFacts = new Map((settings.longTermMemory ? getActiveFacts(memory, { generationEnd }) : []).map(fact => [fact.id, fact]));
    const facts = [...new Map((settings.longTermMemory ? options.facts || [] : [])
        .filter(fact => fact?.visibility === 'public' && String(fact.text || '').trim()
            && activeFacts.get(fact.id)?.revisionId === fact.revisionId && activeFacts.get(fact.id)?.signature === fact.signature
            && activeFacts.get(fact.id)?.text === fact.text
            && (!Number.isInteger(fact.source?.endMessageId) || fact.source.endMessageId <= generationEnd))
        .map(fact => [fact.id || fact.revisionId || fact.text, fact])).values()];
    if (facts.length) {
        const text = '【长期事实】\n以下是已确认的历史事实；后续正文中的明确变化优先。\n'
            + facts.map(fact => '• ' + (fact.storyTime ? '[' + fact.storyTime + '] ' : '') + fact.text).join('\n');
        events.push({ position: -2, sequence: -2, message: narrator(text, 'facts', null) });
    }
    if (selected.length) {
        const levels = { 0: [], 1: [], 2: [], 3: [] };
        const farSegments = [];
        for (const { item, rank } of selected) {
            if (rank === 4) farSegments.push(item);
            else levels[rank].push(item);
        }
        const farHistory = farSegments.length ? normalizeFarHistory({ segments: farSegments }) : undefined;
        const text = buildInjectedMemoryPrompt({ levels, farHistory }, [...pastDetails, ...rawDetails], primaryName, { omitLedger: true });
        events.push({ position: -1, sequence: -1, message: narrator(text, 'history', pastRound) });
    }
    const duplicate = evidenceIndex(events.find(event => event.message.extra?.suwei_kind === 'history')?.message.mes || '',
        [...selected.filter(entry => entry.rank === 0).map(entry => entry.item), ...pastDetails, ...rawDetails]);
    const preservesAssistantTail = ["continue", "impersonate"].includes(options.generationType);
    const narrativeEnd = generationEnd - (preservesAssistantTail ? 1 : 0);
    const ledgerSource = getStateLedgerAtMessage(memory, narrativeEnd);
    const speaker = primaryName;
    const mode = memory.playerMode ?? settings.playerMode;
    const signedNames = playerNamesThrough(fullChat, speaker, narrativeEnd);
    const perspective = playerContext({ primaryName: speaker, playerMode: mode, playerNames: signedNames,
        statusRounds: [{ userText: raw.findLast(item => item.sourceIndex <= narrativeEnd && item.message.is_user)?.message.mes,
            statusText: raw.findLast(item => item.sourceIndex <= narrativeEnd && !item.message.is_user && !item.message.is_system)?.message.mes }] });
    const blocked = readerFilter(perspective, ledgerSource.ledger?.characters);
    const ledger = perspective.observer ? castPatch(ledgerSource.ledger, blocked) : ledgerSource.ledger;
    const playerNames = perspective.observer ? [] : signedNames.filter(name => !isObserver(mode, name));
    if (perspective.observer) primaryName = '';
    // Resolve private ownership against the unfiltered roster. Omitting an
    // observer must never make a shared alias newly authorize private notes.
    let roleplayNames = options.roleplayNames;
    if (perspective.observer) {
        const owners = roleplayViewers(ledgerSource.ledger?.characters || {}, '', roleplayNames);
        roleplayNames = options.generationType === 'impersonate' || owners.some(blocked) ? [] : owners;
    }
    const viewers = roleplayViewers(ledger?.characters || {}, primaryName, roleplayNames);
    const sceneEnabled = settings.sceneMemory === true && !options.explicitQuery;
    const query = options.sceneQuery ?? (options.relationshipQuery || options.placeQuery || '');
    const sceneMessages = raw.filter(item => Number.isInteger(item.sourceIndex) && item.sourceIndex <= narrativeEnd)
        .slice(-8).map(({ message, sourceIndex }) => ({ ...message, sourceIndex }));
    // Only the host's outgoing, stripped assistant text can extend the temporary scene.
    // Keep the ledger, archive queries, growth context and impersonation at their old cutoff.
    const continuation = options.generationType === 'continue'
        ? raw.findLast(item => item.sourceIndex === generationEnd)?.message : undefined;
    const scene = buildSceneContext({ memory, ledger, ledgerEnd: ledgerSource.endMessageId, primaryName, viewerIds: viewers, messages: sceneMessages, generationEnd: narrativeEnd,
        continuation, query: query || sceneMessages.findLast(message => message.is_user)?.mes || '', settings: { ...settings, sceneMemory: sceneEnabled } });
    const sceneQuery = sceneEnabled ? scene.query : '';
    const participants = scene.present || [];
    const relationshipQuery = [options.relationshipQuery, sceneQuery].filter(Boolean).join('\n');
    const placeQuery = [options.placeQuery, sceneQuery].filter(Boolean).join('\n');
    const archiveReadView = getArchiveReadView(memory, narrativeEnd);
    const lastReply = roundIndex.aiTurns.findLast(turn => turn.idx <= narrativeEnd);
    const playerArchive = playerArchiveView(memory, playerNames, { archive: archiveReadView });
    const narrativeHits = settings.narrativeMemory === true ? cachedRecallNarrative(archiveReadView, {
        generationEnd: narrativeEnd, cacheOwner: memory.archivePool, primaryName, includeSourceNote: true,
        roleplayNames: viewers, characters: ledger?.characters || {}, scene: sceneEnabled
            ? { ...scene, storyTime: ledger?.time, loaded: participants, presentPeople: participants,
                reminderSlot: ['impersonate', 'quiet'].includes(options.generationType) ? () => null
                    : clueReminderSchedule(memory, ledgerSource, lastReply?.idx, settings, primaryName, scene, sceneInventory),
                ...sceneInventory(ledger, participants) }
            : { query: query || scene.query, storyTime: ledger?.time },
    }) : [];
    for (const hit of narrativeHits) {
        // Old personal rows are read once, with their owner's ledger below.
        if (hit.sourceNote?.kind === 'experience') continue;
        events.push({ position: hit.endMessageId + 0.32, sequence: events.length,
            ...(hit.reminder ? { budget: { priority: 44 } } : {}),
            message: narrator(`【剧情脉络 · 第 ${hit.roundRange} 轮】\n${hit.text}`, 'narrative', hit.roundRange) });
    }
    for (const hit of scene.reunions) {
        events.push({ position: hit.endMessageId + 0.33, sequence: events.length,
            message: narrator('【重逢 · 分别时的记录，以后续变化为准】\n' + hit.text, 'reunion', hit.roundRange) });
    }
    const relationshipCharacters = options.relationshipLedger?.characters || ledger?.characters || {};
    const relationshipHits = settings.relationshipMemory === true && relationshipQuery.trim()
        ? recallRelationships(cachedBuildRelationshipIndex(archiveReadView, relationshipCharacters, { generationEnd: narrativeEnd }, memory.archivePool),
            relationshipQuery, { viewerIds: viewers, storyTime: ledger?.time }) : [];
    for (const { note, roundRange, endMessageId } of relationshipHits) {
        if ([note.from, note.to, note.fromKey, note.toKey].some(blocked)) continue;
        const past = note.kind === 'interaction', date = note.kind === 'anniversary';
        const label = past || date ? RELATION_KINDS[note.kind] : '人物关系';
        const guide = past ? '仅为当时的相处经历。一次行动不代表长期身份、态度或持续授权。'
            : date ? '仅为本人赋予的纪念意义，不默认双方已有庆祝约定。'
                : '仅表示主体对对象的单向关系，后续正文的变化优先。';
        const text = '【' + label + ' · 第 ' + roundRange + ' 轮】\n' + note.from + ' → ' + note.to + ' · '
            + [!past && !date && RELATION_KINDS[note.kind], note.topic, note.time, note.place, note.state].filter(Boolean).join(' · ')
            + '\n' + guide + '不推断反向关系，也不默认对象或玩家知情。';
        events.push({ position: endMessageId + 0.35, sequence: events.length, message: narrator(text, 'relationship', roundRange) });
    }
    const worldMode = resolveWorldMode(settings);
    const worldActive = worldMode !== 'off' && !['quiet', 'impersonate'].includes(options.generationType);
    const expectsStateUpdate = resolveStateUpdateMode(settings) === "main_response" && !["quiet", "impersonate"].includes(options.generationType);
    const allowWorldSimulation = expectsStateUpdate && ['normal', 'continue'].includes(options.generationType);
    if (worldActive) {
        const roundOfIndex = index => roundIndex.roundByIndex.get(index)
            ?? roundIndex.aiTurns.findLast(turn => turn.idx <= index)?.round ?? 0;
        const worldView = filterWorldArchive(archiveReadView, ledger?.characters, playerNames);
        const records = cachedWorldStoryRecords(worldView, narrativeEnd, memory.archivePool);
        const worldBaseline = allowWorldSimulation ? worldStoryBaseline(ledger?.characters, [], {
            sceneState: sceneEnabled ? scene.sceneState : undefined,
            scenePresent: sceneEnabled && scene.sceneState ? new Set(participants) : undefined,
            todosAndPromises: ledger?.todosAndPromises,
            storyTime: ledger?.time,
            viewer: primaryName,
            publicOnly: true,
            includePresent: false,
        }) : '';
        const director = worldDirectorPrompt(worldMode)
            + (worldBaseline ? worldBaseline
                + '\n以上为场外人物最后记录和玩家已知事项，仅供状态块复查。时间经过不等于成功、送达或知情。无明确触发或缺少依据时勿推演，正文仍需可感知渠道。' : '');
        events.push({ position: -0.75, sequence: events.length, message: narrator(director, 'world_director', null) });
        for (const record of worldProgressForPrompt(records, { round: roundOfIndex(narrativeEnd), roundOfIndex,
            scene: sceneEnabled ? scene : undefined, storyTime: ledger?.time, characters: ledger?.characters, primaryName: scene.viewpoint ?? primaryName })) {
            const { note, roundRange } = record;
            const text = note.messageKey ? messagePrompt(note, roundRange, record.messageNumber)
                : '【世界进展 · 第 ' + roundRange + ' 轮 · ' + (note.kind === 'observed' ? '正文记录' : '已采用推演') + '】\n'
                + [note.occurredAt || note.time, note.region, note.location, note.channel && '经' + note.channel, note.knownAt && '获知于' + note.knownAt,
                    note.knownBy?.length && '明确收件人：' + note.knownBy.join('、'), note.knownIn?.length && '传至地区：' + note.knownIn.join('、')].filter(Boolean).join(' · ')
                + (note.knownBy?.length || note.knownIn?.length ? '\n仅限所列收件人或传达地区，不推定同场其他人知情。' : '')
                + (note.knownBy?.length || note.knownIn?.length || note.kind !== 'observed' || !duplicate(roundRange, note.observable)
                    ? '\n' + note.observable : '\n同轮已述：' + note.thread)
                + (note.effects?.ongoing ? '\n持续影响：' + note.effects.ongoing : '')
                + '\n依照所述感知渠道呈现，人物知情范围以正文为准。后续明确变化优先。';
            events.push({ position: Math.max(record.endMessageId, record.decisionEndMessageId) + 0.4,
                sequence: events.length, message: narrator(text, 'world', roundRange) });
        }
    }
    const placeAtlas = settings.placeMemory === true && placeQuery.trim() ? scene.placeContext?.atlas ?? cachedBuildPlaceAtlas(playerArchive, narrativeEnd, memory.archivePool) : null;
    // Prefer the player's actual wording, including aliases, to inferred nearby locations.
    const directPlaces = placeAtlas && options.placeQuery ? recallPlaces(placeAtlas, options.placeQuery, scene.placeContext) : [];
    const placeHits = directPlaces.length || !placeAtlas ? directPlaces : recallPlaces(placeAtlas, placeQuery, scene.placeContext);
    const placeGroups = new Map();
    for (const hit of placeHits) {
        if (!placeGroups.has(hit.endMessageId)) placeGroups.set(hit.endMessageId, []);
        placeGroups.get(hit.endMessageId).push(hit);
    }
    for (const [source, hits] of placeGroups) {
        const roundRange = hits[0].roundRange;
        const header = '【地点档案 · 第 ' + roundRange + ' 轮】';
        const addPlace = (lines, budget = {}) => {
            const text = header + '以下仅为当时记录。人物此刻是否在场、约定有无后续变化，以较新剧情为准。\n' + lines.join('\n');
            events.push({ position: source + 0.3, sequence: events.length, message: narrator(text, 'place', roundRange), budget });
        };
        const other = [];
        for (const hit of hits) {
            const line = formatPlaceHit(hit, { omitEvidence: duplicate(hit.roundRange, hit.note.evidence) });
            if (!hit.note.stateKey || hit.uncertainTime) { other.push(line); continue; }
            const key = JSON.stringify([hit.place.id, hit.note.stateKey.trim().normalize('NFKC').toLowerCase()]);
            if (hit.isCurrent) {
                const compactText = header + '\n' + formatPlaceHit(hit, { compact: true });
                addPlace([line], { currentState: key, compactText,
                    compactTokens: estimatePromptTokens(formatHistoryPreview([narrator(compactText, 'place', roundRange)])) });
            } else addPlace([line], { requiresState: key });
        }
        if (other.length) addPlace(other);
    }
    for (const item of details.filter(item => item.pinned)) {
        if (item.endMessageId < rawStart || !rawEndIndexes.has(item.endMessageId)
            || (preservesAssistantTail && item.endMessageId === generationEnd)) continue;
        const text = buildInjectedMemoryPrompt({ levels: { 0: [item] }, archivePool: [], farHistory: {} }, [], primaryName, { omitLedger: true });
        events.push({ position: item.endMessageId + 0.25, sequence: events.length, message: narrator(text, 'detail', item.roundRange) });
    }
    const ledgerEnd = ledgerSource.endMessageId;
    const ledgerRound = ledgerSource.round;
    let renderLedger, characterCosts = [];
    const hasLedger = ledger && (Object.keys(ledger.characters || {}).length || ledger.todosAndPromises?.some(item => !item.completed) || (ledger.time && !/^未知/.test(ledger.time)));
    if (hasLedger) {
        const growthContext = raw.filter(({ message, sourceIndex }) => Number.isInteger(sourceIndex)
            && sourceIndex <= narrativeEnd && !message.is_system && !message.extra?.suwei_history
            && !message.extra?.tool_invocations && !message.extra?.tool_call_id
            && (message.visibility === undefined || message.visibility === 'public')).slice(-8)
            .map(({ message }) => publicEvidenceText(message.mes, settings).slice(-1000)).join('\n');
        const relatedCharacters = new Set(scene.people);
        renderLedger = (compactOffstage, costs) => buildInjectedMemoryPrompt({ stateLedger: ledger }, [], primaryName, {
            ledgerOnly: true, snapshotRound: ledgerRound, includeGrowthIdentity: expectsStateUpdate, worldSimulation: worldActive,
            characterCosts: costs, compactOffstage, relatedCharacters,
            currentRound: options.currentRound ?? lastReply?.round ?? 0,
            roleplayNames,
            relationshipMemory: settings.relationshipMemory === true,
            experienceArchive: archiveReadView,
            loadedCharacters: settings.scopedLedger ? scene.loaded : undefined,
            sceneCharacters: sceneEnabled ? participants : undefined,
            sceneState: sceneEnabled ? scene.sceneState : undefined,
            contextText: [query, growthContext].filter(Boolean).join('\n') });
        const text = renderLedger(false, characterCosts);
        // A snapshot is inserted after its source round and before newer raw dialogue.
        const position = ledgerEnd >= 0 ? ledgerEnd + 0.5 : -0.5;
        events.push({ position, sequence: events.length, message: narrator(text, 'ledger', ledgerRound) });
    }
    if (expectsStateUpdate) {
        const protocol = narrator(buildStateUpdateInstruction(ledgerRound, true, { ...settings,
            playerMode: perspective.observer ? 'observer' : perspective.mode }, {
            allowWorldSimulation,
        }), 'state_protocol', ledgerRound);
        events.push({ position: generationEnd + (preservesAssistantTail ? -0.1 : 1), sequence: events.length, message: protocol });
    }
    const rawTokensBeforeBudget = estimatePromptTokens(formatHistoryPreview(raw.map(item => item.message)));
    const injectionEvents = events.filter(event => event.message.extra?.suwei_history);
    const candidates = injectionEvents.map((event, index) => ({
        id: `${event.message.extra.suwei_kind}:${event.message.extra.suwei_source_round ?? 'current'}:${index}`,
        kind: event.message.extra.suwei_kind,
        roundRange: event.message.extra.suwei_source_round,
        tokens: estimatePromptTokens(formatHistoryPreview([event.message])),
        ...event.budget,
        event,
    }));
    const limits = { contextSize: options.contextSize, rawTokens: rawTokensBeforeBudget };
    let memoryPlan = planMemoryInjections(candidates, limits);
    const ledgerCandidate = candidates.find(item => item.kind === 'ledger');
    if (ledgerCandidate && (memoryPlan.omitted.length || memoryPlan.budget.overflowTokens > 0)) {
        const costs = [];
        const message = { ...ledgerCandidate.event.message, mes: renderLedger(true, costs) };
        const tokens = estimatePromptTokens(formatHistoryPreview([message]));
        if (tokens < ledgerCandidate.tokens) {
            const saved = ledgerCandidate.tokens - tokens;
            characterCosts = costs;
            ledgerCandidate.event.message = message;
            ledgerCandidate.tokens = tokens;
            memoryPlan = planMemoryInjections(candidates, limits);
            memoryPlan.budget.compactTokensSaved = saved;
        }
    }
    if (memoryPlan.historyOmitted && !options.forceRawHistory) {
        const historyOmission = memoryPlan.omitted.find(item => item.kind === 'history');
        return buildChatHistoryReplacement(memory, fullChat, coreChat, settings, retrieved, speaker, {
            ...options, forceRawHistory: true,
            budgetOmitted: [...(options.budgetOmitted || []), historyOmission].filter(Boolean),
        });
    }
    const selectedById = new Map(memoryPlan.included.map(item => [item.id, item]));
    for (const item of memoryPlan.included) {
        if (item.compact) item.event.message = { ...item.event.message, mes: item.compactText };
    }
    const includedMessages = new Set(memoryPlan.included.map(item => item.event.message));
    const selection = candidates.map(({ id, kind, roundRange, tokens }) => {
        const chosen = selectedById.get(id);
        return { id, kind, roundRange, tokens: chosen?.tokens ?? tokens, injected: Boolean(chosen), ...(chosen?.compact ? { compact: true } : {}) };
    });
    events = events.filter(event => !event.message.extra?.suwei_history || includedMessages.has(event.message));
    const omitted = [...(options.budgetOmitted || []), ...memoryPlan.omitted.filter(item => item.kind !== 'history')];
    memoryPlan.budget.memoryUsedTokens = memoryPlan.included.reduce((sum, item) => sum + item.tokens, 0);
    events.sort((a, b) => a.position - b.position || a.sequence - b.sequence);
    const messages = events.map(event => event.message);
    const text = formatHistoryPreview(messages);
    const injected = messages.filter(message => message.extra?.suwei_history);
    const tokens = estimatePromptTokens(text);
    memoryPlan.budget.totalTokens = tokens;
    memoryPlan.budget.overflowTokens = Math.max(memoryPlan.budget.overflowTokens,
        memoryPlan.budget.source === 'unknown' ? 0 : Math.max(0, tokens - Math.floor(memoryPlan.budget.contextSize * (1 - memoryPlan.budget.reserveRatio))));
    return { messages, text, tokens, rawStart, rawMessages: raw.length,
        rawTokens: estimatePromptTokens(formatHistoryPreview(raw.map(item => item.message))),
        memoryMessages: injected.length,
        memoryTokens: estimatePromptTokens(formatHistoryPreview(injected)),
        coveredRounds: pastRound, generationEnd, keepRounds: coverage.keepRounds, retainedRounds: coverage.retainedRounds,
        fallback: coverage.fallback, budget: memoryPlan.budget, omitted, selection, characterCosts,
        restoredRawIndexes: [...restoredRawIndexes],
        injections: events.filter(event => event.message.extra?.suwei_history).map(event => ({
            text: event.message.mes, kind: event.message.extra.suwei_kind,
            depth: raw.filter(item => (item.sourceIndex ?? item.order + 0.01) > event.position).length,
        })),
        sceneSummary: settings.scopedLedger ? '人物加载 ' + characterCosts.length + '/' + Object.keys(ledger?.characters || {}).length
            + ' 人（' + characterCosts.map(({ name }) => name + ' · ' + (scene.reasons[name] || '扮演角色')).join('、') + '）' : '',
        retrieval: [
            ...scene.reunions.map(hit => ({ roundRange: hit.roundRange, reason: '重逢 · ' + hit.key, retainedRaw: hit.endMessageId >= rawStart })),
            ...narrativeHits.map(hit => ({ roundRange: hit.roundRange, reason: '剧情脉络', retainedRaw: hit.endMessageId >= rawStart })),
            ...facts.map(fact => ({ id: fact.id, roundRange: fact.source?.roundRange || fact.sources?.at(-1)?.roundRange || '?', reason: '长期事实 · ' + (fact.subjects || []).join('、'), retainedRaw: false })),
            ...relationshipHits.map(hit => ({ roundRange: hit.roundRange, reason: '人物往来 · ' + hit.names.join('、'), retainedRaw: hit.endMessageId >= rawStart })),
            ...[...placeGroups.values()].map(hits => ({ roundRange: hits[0].roundRange,
                reason: [...new Set(hits.map(hit => hit.reason))].join('、'), retainedRaw: hits[0].endMessageId >= rawStart })),
            ...details.filter(item => retrievedL0s.includes(item) && parseRoundRange(item.roundRange).end <= pastRound)
                .map(item => ({ id: item.id, roundRange: item.roundRange,
                    reason: options.retrievalDetails?.find(detail => detail.id === item.id)?.reason || '话题相关', retainedRaw: item.endMessageId >= rawStart })),
            ...rawDetails.map(item => ({ id: item.id, roundRange: item.roundRange,
                reason: options.retrievalDetails?.find(detail => detail.id === item.id)?.reason || '话题相关', retainedRaw: false })),
        ] };
}
