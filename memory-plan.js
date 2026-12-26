const PRIORITY = Object.freeze({
    ledger: 100,
    state_protocol: 100,
    history: 90,
    facts: 80,
    world_director: 75,
    world: 70,
    narrative: 65,
    reunion: 60,
    relationship: 55,
    place: 50,
    detail: 45,
});
const REQUIRED = new Set(['ledger', 'state_protocol']);
export const MEMORY_CONTEXT_RESERVE_RATIO = 0.35;

function finiteContextSize(value) {
    const size = Number(value);
    return Number.isFinite(size) && size >= 1024 && size <= 2_000_000 ? Math.floor(size) : null;
}

/**
 * Select generation-time memory injections against a conservative share of the
 * host-reported context size. This is an estimate, not total prompt accounting.
 */
export function planMemoryInjections(injections, { contextSize, rawTokens = 0 } = {}) {
    const hostContextSize = finiteContextSize(contextSize);
    const candidates = (Array.isArray(injections) ? injections : []).map((item, index) => ({
        ...item,
        id: item.id ?? `${item.kind || 'memory'}:${index}`,
        kind: String(item.kind || 'memory'),
        tokens: Math.max(0, Math.floor(Number(item.tokens) || 0)),
        required: item.required === true || REQUIRED.has(item.kind),
        priority: Number.isFinite(Number(item.priority)) ? Number(item.priority) : (PRIORITY[item.kind] ?? 40),
    }));
    if (hostContextSize === null) {
        return {
            included: candidates,
            omitted: [],
            budget: { source: 'unknown', confidence: 'none', contextSize: null, reserveRatio: MEMORY_CONTEXT_RESERVE_RATIO,
                rawTokens: Math.max(0, Math.floor(Number(rawTokens) || 0)), limitTokens: null, usedTokens: candidates.reduce((sum, item) => sum + item.tokens, 0),
                overflowTokens: 0, warning: '酒馆未提供可确认的上下文容量；本次不自动省略记忆。' },
            historyOmitted: false,
        };
    }

    const inputTargetTokens = Math.floor(hostContextSize * (1 - MEMORY_CONTEXT_RESERVE_RATIO));
    const rawCost = Math.max(0, Math.floor(Number(rawTokens) || 0));
    const limitTokens = Math.max(0, inputTargetTokens - rawCost);
    const cost = item => item.currentState && Number.isSafeInteger(item.compactTokens) && item.compactTokens > 0
        ? Math.min(item.tokens, item.compactTokens) : item.tokens;
    const ordered = candidates.slice().sort((a, b) => Number(b.required) - Number(a.required)
        || b.priority - a.priority || Number(Boolean(b.currentState)) - Number(Boolean(a.currentState))
        || cost(a) - cost(b) || String(a.id).localeCompare(String(b.id)));
    const included = [], omitted = [], current = new Set(), expansions = [];
    let usedTokens = 0;
    for (const candidate of ordered) {
        const missingState = candidate.requiresState && !current.has(candidate.requiresState);
        const tokens = cost(candidate);
        if (candidate.required || (!missingState && usedTokens + tokens <= limitTokens)) {
            if (candidate.currentState) current.add(candidate.currentState);
            if (tokens < candidate.tokens) expansions.push({ index: included.length, candidate, extra: candidate.tokens - tokens });
            included.push(tokens < candidate.tokens ? { ...candidate, compact: true, tokens } : candidate);
            usedTokens += tokens;
        } else {
            const history = candidate.kind === 'history';
            omitted.push({ kind: candidate.kind, id: candidate.id, roundRange: candidate.roundRange || '',
                tokensSaved: candidate.tokens, reason: history ? '历史摘要未纳入预算；对应原文将保留'
                    : missingState ? '同一事项的地点现状未纳入，省略旧状态' : '自适应软预算优先保留更高优先级内容' });
        }
    }
    // Spend remaining space on quotations only after reserving the current conclusions.
    for (const { index, candidate, extra } of expansions.sort((a, b) => a.extra - b.extra)) {
        if (usedTokens + extra > limitTokens) break;
        included[index] = candidate;
        usedTokens += extra;
    }
    return {
        included,
        omitted,
        historyOmitted: omitted.some(item => item.kind === 'history'),
        budget: { source: 'host contextSize', confidence: 'conservative estimate', contextSize: hostContextSize,
            reserveRatio: MEMORY_CONTEXT_RESERVE_RATIO, inputTargetTokens, rawTokens: rawCost, limitTokens,
            usedTokens, overflowTokens: Math.max(0, rawCost + usedTokens - inputTargetTokens),
            warning: omitted.length ? '宿主 contextSize 参数语义未验证；估算不含完整角色卡、世界书和预设，省略仅影响可选记忆。' : '宿主 contextSize 参数语义未验证；估算不含完整角色卡、世界书和预设。' },
    };
}
