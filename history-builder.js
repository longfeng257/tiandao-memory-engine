import { buildSceneContext } from './scene-memory.js';
import { recallNarrative } from './narrative-memory.js';
import { getActiveFacts } from './long-term-memory.js';
import { formatPlaceHit, buildPlaceAtlas, recallPlaces } from './place-memory.js';
import { RELATION_KINDS, buildRelationshipIndex, recallRelationships } from './relationship-memory.js';
import { resolveWorldMode, worldStoryRecords, worldProgressForPrompt, worldDirectorPrompt } from './world-story.js';
import { buildStateUpdateInstruction, stripStateUpdateMessage, stripStateUpdateBlocks } from "./state-protocol.js";
import { cleanMessageText } from './host-prompt.js';
import { ledgerItemIdentity, sanitizeSummaryFlourish, buildInjectedMemoryPrompt, buildRoundMessageIndex, computeHiddenMessageCutoff, estimatePromptTokens, numOr, parseRoundRange, getL0CoverageRanges, hasSummaryFacts, isRoundRangeCovered, resolveStateLedgerAfterEntry, getStateLedgerAtMessage, resolveStateUpdateMode } from "./memory-engine.js";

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
    const far = memory.farHistory;
    if (far?.text && far.latestRound >= (far.earliestRound || 1)) candidates.push({
        item: { roundRange: `${far.earliestRound || 1}-${far.latestRound}`, text: far.text }, rank: 4,
    });
    const byStart = new Map();
    for (const { item, rank } of candidates) {
        const { start, end } = parseRoundRange(item.roundRange);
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
    // Other extensions' synthetic messages have no source position and must be retained.
    const raw = bound.filter(item => !Number.isInteger(item.sourceIndex) || item.sourceIndex >= rawStart
        || fullChat[item.sourceIndex]?.extra?.suwei_auto_hide_opt_out
        || (options.canUseTools && Array.isArray(item.message.extra?.tool_invocations)))
        .map(item => {
            const message = stripStateUpdateMessage(item.message, fullChat[item.sourceIndex]);
            return message === item.message ? item : { ...item, message };
        });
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
    const events = raw.map((item, sequence) => ({ position: Number.isInteger(item.sourceIndex) ? item.sourceIndex : item.order + 0.01, sequence, message: item.message }));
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
        let farHistory;
        for (const { item, rank } of selected) {
            if (rank === 4) farHistory = memory.farHistory;
            else levels[rank].push(item);
        }
        const text = buildInjectedMemoryPrompt({ levels, farHistory }, [...pastDetails, ...rawDetails], primaryName, { omitLedger: true });
        events.push({ position: -1, sequence: -1, message: narrator(text, 'history', pastRound) });
    }
    const duplicate = evidenceIndex(events.find(event => event.message.extra?.suwei_kind === 'history')?.message.mes || '',
        [...selected.filter(entry => entry.rank === 0).map(entry => entry.item), ...pastDetails, ...rawDetails]);
    const preservesAssistantTail = ["continue", "impersonate"].includes(options.generationType);
    const narrativeEnd = generationEnd - (preservesAssistantTail ? 1 : 0);
    const ledgerSource = getStateLedgerAtMessage(memory, narrativeEnd);
    const ledger = ledgerSource.ledger;
    const sceneEnabled = settings.sceneMemory === true && !options.explicitQuery;
    const query = options.sceneQuery ?? (options.relationshipQuery || options.placeQuery || '');
    const sceneMessages = raw.filter(item => Number.isInteger(item.sourceIndex) && item.sourceIndex <= narrativeEnd)
        .slice(-8).map(({ message, sourceIndex }) => ({ ...message, sourceIndex }));
    const scene = buildSceneContext({ memory, ledger, primaryName, messages: sceneMessages, generationEnd: narrativeEnd,
        query: query || sceneMessages.findLast(message => message.is_user)?.mes || '', settings: { ...settings, sceneMemory: sceneEnabled } });
    const sceneQuery = sceneEnabled ? scene.query : '';
    const participants = scene.people.filter(key => ledger?.characters?.[key]?.present !== false
        || scene.reunions.some(hit => hit.key === key));
    const relationshipQuery = [options.relationshipQuery, sceneQuery].filter(Boolean).join('\n');
    const placeQuery = [options.placeQuery, sceneQuery].filter(Boolean).join('\n');
    const narrativeHits = settings.narrativeMemory === true ? recallNarrative(memory.archivePool, {
        generationEnd: narrativeEnd, primaryName, scene: sceneEnabled
            ? { ...scene, storyTime: ledger?.time, loaded: participants, presentPeople: participants,
                ...sceneInventory(ledger, participants) }
            : { query: query || scene.query, storyTime: ledger?.time },
    }) : [];
    for (const hit of narrativeHits) {
        events.push({ position: hit.endMessageId + 0.32, sequence: events.length,
            message: narrator(`【剧情脉络 · 第 ${hit.roundRange} 轮】\n${hit.text}`, 'narrative', hit.roundRange) });
    }
    for (const hit of scene.reunions) {
        events.push({ position: hit.endMessageId + 0.33, sequence: events.length,
            message: narrator('【重逢 · 分别时的记录，以后续变化为准】\n' + hit.text, 'reunion', hit.roundRange) });
    }
    const relationshipCharacters = options.relationshipLedger?.characters || ledger?.characters || {};
    const relationshipHits = settings.relationshipMemory === true && relationshipQuery.trim()
        ? recallRelationships(buildRelationshipIndex(memory.archivePool, relationshipCharacters, { generationEnd: narrativeEnd }), relationshipQuery) : [];
    for (const { note, roundRange, endMessageId } of relationshipHits) {
        const text = '【人物关系 · 第 ' + roundRange + ' 轮】\n' + note.from + ' → ' + note.to + ' · '
            + RELATION_KINDS[note.kind] + ' · ' + note.topic + ' · ' + (note.status === 'ended' ? '已结束' : '当时成立')
            + (duplicate(roundRange, note.evidence) ? '' : '\n' + note.evidence) + '\n仅表示主体对对象的单向关系，不推断反向关系，也不默认对象或玩家知情。后续正文的关系变化优先。';
        events.push({ position: endMessageId + 0.35, sequence: events.length, message: narrator(text, 'relationship', roundRange) });
    }
    const worldMode = resolveWorldMode(settings);
    const worldActive = worldMode !== 'off' && !['quiet', 'impersonate'].includes(options.generationType);
    if (worldActive) {
        events.push({ position: -0.75, sequence: events.length, message: narrator(worldDirectorPrompt(worldMode), 'world_director', null) });
        const roundOfIndex = index => roundIndex.roundByIndex.get(index)
            ?? roundIndex.aiTurns.findLast(turn => turn.idx <= index)?.round ?? 0;
        const records = worldStoryRecords(memory.archivePool, narrativeEnd);
        for (const record of worldProgressForPrompt(records, { round: roundOfIndex(narrativeEnd), roundOfIndex,
            scene: sceneEnabled ? { ...scene, present: participants } : undefined, storyTime: ledger?.time, primaryName })) {
            const { note, roundRange } = record;
            const text = '【世界进展 · 第 ' + roundRange + ' 轮 · ' + (note.kind === 'observed' ? '正文记录' : '已采用推演') + '】\n'
                + [note.occurredAt || note.time, note.region, note.location, note.channel && '经' + note.channel, note.knownAt && '获知于' + note.knownAt,
                    note.knownBy?.length && '明确收件人：' + note.knownBy.join('、'), note.knownIn?.length && '传至地区：' + note.knownIn.join('、')].filter(Boolean).join(' · ')
                + (note.knownBy?.length || note.knownIn?.length ? '\n仅限所列收件人或传达地区，不推定同场其他人知情。' : '')
                + (note.knownBy?.length || note.knownIn?.length || note.kind !== 'observed' || !duplicate(roundRange, note.observable)
                    ? '\n' + note.observable : '\n同轮已述：' + note.thread)
                + '\n依照所述感知渠道呈现，人物知情范围以正文为准。后续明确变化优先。';
            events.push({ position: Math.max(record.endMessageId, record.decisionEndMessageId) + 0.4,
                sequence: events.length, message: narrator(text, 'world', roundRange) });
        }
    }
    const placeAtlas = settings.placeMemory === true && placeQuery.trim() ? scene.placeContext?.atlas ?? buildPlaceAtlas(memory.archivePool, narrativeEnd) : null;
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
        const lines = hits.map(hit => formatPlaceHit(hit, { omitEvidence: duplicate(hit.roundRange, hit.note.evidence) }));
        const text = '【地点档案 · 第 ' + roundRange + ' 轮】以下仅为当时记录。人物此刻是否在场、约定有无后续变化，以较新剧情为准。\n' + lines.join('\n');
        // Historical atlas material precedes newer dialogue, including the final user request.
        events.push({ position: source + 0.3, sequence: events.length, message: narrator(text, 'place', roundRange) });
    }
    for (const item of details.filter(item => item.pinned)) {
        if (item.endMessageId < rawStart || !rawEndIndexes.has(item.endMessageId)
            || (preservesAssistantTail && item.endMessageId === generationEnd)) continue;
        const text = buildInjectedMemoryPrompt({ levels: { 0: [item] }, archivePool: [], farHistory: {} }, [], primaryName, { omitLedger: true });
        events.push({ position: item.endMessageId + 0.25, sequence: events.length, message: narrator(text, 'detail', item.roundRange) });
    }
    const ledgerEnd = ledgerSource.endMessageId;
    const ledgerRound = ledgerSource.round;
    const expectsStateUpdate = resolveStateUpdateMode(settings) === "main_response" && !["quiet", "impersonate"].includes(options.generationType);
    const hasLedger = ledger && (Object.keys(ledger.characters || {}).length || ledger.todosAndPromises?.some(item => !item.completed) || (ledger.time && !/^未知/.test(ledger.time)));
    if (hasLedger) {
        const text = buildInjectedMemoryPrompt({ stateLedger: ledger }, [], primaryName, { ledgerOnly: true, snapshotRound: ledgerRound, includeGrowthIdentity: expectsStateUpdate, worldSimulation: worldActive,
            loadedCharacters: settings.scopedLedger ? scene.loaded : undefined,
            sceneCharacters: sceneEnabled ? participants : undefined,
            contextText: sceneEnabled ? sceneMessages.slice(-3).map(message => cleanMessageText(message.mes,
                settings.targetContentTags, settings.customStripTags).slice(-400)).join('\n') : '' });
        // A snapshot is inserted after its source round and before newer raw dialogue.
        const position = ledgerEnd >= 0 ? ledgerEnd + 0.5 : -0.5;
        events.push({ position, sequence: events.length, message: narrator(text, 'ledger', ledgerRound) });
    }
    if (expectsStateUpdate) {
        const protocol = narrator(buildStateUpdateInstruction(ledgerRound, true), 'state_protocol', ledgerRound);
        events.push({ position: generationEnd + (preservesAssistantTail ? -0.1 : 1), sequence: events.length, message: protocol });
    }
    events.sort((a, b) => a.position - b.position || a.sequence - b.sequence);
    const messages = events.map(event => event.message);
    const text = formatHistoryPreview(messages);
    const injected = messages.filter(message => message.extra?.suwei_history);
    return { messages, text, tokens: estimatePromptTokens(text), rawStart, rawMessages: raw.length,
        rawTokens: estimatePromptTokens(formatHistoryPreview(raw.map(item => item.message))),
        memoryMessages: injected.length,
        memoryTokens: estimatePromptTokens(formatHistoryPreview(injected)),
        coveredRounds: pastRound, generationEnd, keepRounds: coverage.keepRounds, retainedRounds: coverage.retainedRounds, fallback: coverage.fallback,
        injections: events.filter(event => event.message.extra?.suwei_history).map(event => ({
            text: event.message.mes, kind: event.message.extra.suwei_kind,
            depth: raw.filter(item => (item.sourceIndex ?? item.order + 0.01) > event.position).length,
        })),
        sceneSummary: settings.scopedLedger ? '人物加载 ' + scene.loaded.length + '/' + Object.keys(ledger?.characters || {}).length
            + ' 人（' + scene.loaded.map(key => key + ' · ' + scene.reasons[key]).join('、') + '）' : '',
        retrieval: [
            ...scene.reunions.map(hit => ({ roundRange: hit.roundRange, reason: '重逢 · ' + hit.key, retainedRaw: hit.endMessageId >= rawStart })),
            ...narrativeHits.map(hit => ({ roundRange: hit.roundRange, reason: '剧情脉络', retainedRaw: hit.endMessageId >= rawStart })),
            ...facts.map(fact => ({ id: fact.id, roundRange: fact.source?.roundRange || fact.sources?.at(-1)?.roundRange || '?', reason: '长期事实 · ' + (fact.subjects || []).join('、'), retainedRaw: false })),
            ...relationshipHits.map(hit => ({ roundRange: hit.roundRange, reason: '人物关系 · ' + hit.names.join('、'), retainedRaw: hit.endMessageId >= rawStart })),
            ...[...placeGroups.values()].map(hits => ({ roundRange: hits[0].roundRange,
                reason: [...new Set(hits.map(hit => hit.reason))].join('、'), retainedRaw: hits[0].endMessageId >= rawStart })),
            ...details.filter(item => retrievedL0s.includes(item) && parseRoundRange(item.roundRange).end <= pastRound)
                .map(item => ({ id: item.id, roundRange: item.roundRange,
                    reason: options.retrievalDetails?.find(detail => detail.id === item.id)?.reason || '话题相关', retainedRaw: item.endMessageId >= rawStart })),
            ...rawDetails.map(item => ({ id: item.id, roundRange: item.roundRange,
                reason: options.retrievalDetails?.find(detail => detail.id === item.id)?.reason || '话题相关', retainedRaw: false })),
        ] };
}
