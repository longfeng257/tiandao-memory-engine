// Pure far-history storage and merge planning. No engine, clock, network or model dependencies.
export const MAX_FAR_HISTORY_CHARS = 8000;
export const MAX_FAR_HISTORY_SEGMENTS = 12;
export const TARGET_FAR_HISTORY_SEGMENTS = 8;
export const FAR_HISTORY_STAGE_MAX_CHARS = 1000;
export const FAR_HISTORY_STAGE_MAX_ROUNDS = 200;

function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    throw error;
}

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readRange(value) {
    if (!isObject(value) || !Number.isSafeInteger(value.start) || value.start < 1
        || !Number.isSafeInteger(value.end) || value.end < value.start) {
        fail('INVALID_RANGE', 'Far-history ranges must contain positive, ordered safe integers.');
    }
    return { start: value.start, end: value.end };
}

function readSegment(value) {
    if (!isObject(value) || typeof value.text !== 'string' || !value.text.trim()) {
        fail('INVALID_SEGMENT', 'A far-history segment must have nonblank text.');
    }
    readRange({ start: value.earliestRound, end: value.latestRound });
    const segment = { text: value.text, earliestRound: value.earliestRound, latestRound: value.latestRound };
    if (value.title !== undefined) {
        if (typeof value.title !== 'string') fail('INVALID_SEGMENT', 'A segment title must be a string.');
        segment.title = value.title;
    }
    if (value.sourceIds !== undefined) {
        if (!Array.isArray(value.sourceIds) || !value.sourceIds.length || value.sourceIds.length > 2000
            || !value.sourceIds.every(id => typeof id === 'string' && id.trim() && id.length <= 200)) {
            fail('INVALID_PROVENANCE', 'Far-history source IDs must be a bounded list of nonblank strings.');
        }
        segment.sourceIds = [...new Set(value.sourceIds.map(id => id.trim()))];
    }
    if (value.sourceSignature !== undefined) {
        if (typeof value.sourceSignature !== 'string' || !/^l0-v1:[0-9a-f]{16}$/i.test(value.sourceSignature)) {
            fail('INVALID_PROVENANCE', 'Far-history source signature is invalid.');
        }
        segment.sourceSignature = value.sourceSignature.toLowerCase();
    }
    if (Boolean(segment.sourceIds) !== Boolean(segment.sourceSignature)) {
        fail('INVALID_PROVENANCE', 'Far-history provenance must include both source IDs and signature.');
    }
    return segment;
}

function createHistory(segments, updatedAt) {
    if (segments.length > MAX_FAR_HISTORY_SEGMENTS) {
        fail('SEGMENT_LIMIT', 'Far history exceeds the segment limit; consolidate before saving.');
    }
    const copies = Array.from(segments, readSegment);
    for (let i = 1; i < copies.length; i++) {
        if (copies[i].earliestRound <= copies[i - 1].latestRound) {
            fail('OVERLAPPING_SEGMENTS', 'Far-history segments must be chronological and nonoverlapping.');
        }
    }
    // Titles are metadata. Keep the legacy text plain, with exact segment text and deterministic separators.
    const text = copies.map(segment => segment.text).join('\n\n');
    if (text.length > MAX_FAR_HISTORY_CHARS) {
        fail('TEXT_LIMIT', 'Far history exceeds 8000 characters; retain the sources and retry with a shorter result.');
    }
    return {
        text,
        earliestRound: copies[0]?.earliestRound ?? 0,
        latestRound: copies.at(-1)?.latestRound ?? 0,
        updatedAt: copies.length && Number.isFinite(updatedAt) && updatedAt >= 0 ? updatedAt : 0,
        segments: copies,
    };
}

/**
 * Return a detached canonical value, migrating legacy text to one segment.
 * Nonempty segments are authoritative; text/range fields are derived compatibility caches.
 * An empty segments array also permits legacy migration. Malformed segments, overlaps and
 * overflows reject the ENTIRE operation with error.code, never slice/filter away history.
 * Gaps are allowed after invalidation: top-level bounds are an envelope, not proof of coverage.
 */
export function normalizeFarHistory(history) {
    if (history == null) return createHistory([], 0);
    if (!isObject(history)) fail('INVALID_HISTORY', 'Far history must be an object.');
    if (history.segments !== undefined && !Array.isArray(history.segments)) {
        fail('INVALID_SEGMENT', 'Far-history segments must be an array.');
    }
    if (history.segments?.length) return createHistory(history.segments, history.updatedAt);
    if (history.text === undefined || history.text === '') return createHistory([], 0);
    return createHistory([readSegment(history)], history.updatedAt);
}

export function deriveFarHistoryText(history) {
    return normalizeFarHistory(history).text;
}

/** Append one independently summarized batch. Existing history is never recompressed. */
export function appendFarHistorySegment(history, segment, updatedAt) {
    const current = normalizeFarHistory(history);
    const next = readSegment(segment);
    assertAdjacent(current, { start: next.earliestRound, end: next.latestRound });
    return createHistory([...current.segments, next], updatedAt ?? current.updatedAt);
}

function assertAdjacent(history, range) {
    if (history.segments.length && range.start !== history.latestRound + 1) {
        fail('NON_ADJACENT_BATCH', 'The batch must start immediately after the latest far-history round.');
    }
}

/** Rollback: discard any whole segment touching fromRound or later; never cut narrative text. */
export function trimFarHistoryFromRound(history, fromRound) {
    readRange({ start: fromRound, end: fromRound });
    const current = normalizeFarHistory(history);
    return createHistory(current.segments.filter(segment => segment.latestRound < fromRound), current.updatedAt);
}

/** Invalidate whole intersecting segments, preserving independent prefix AND suffix segments. */
export function invalidateFarHistoryRange(history, fromRound, toRound = fromRound) {
    const range = readRange({ start: fromRound, end: toRound });
    const current = normalizeFarHistory(history);
    return createHistory(current.segments.filter(segment =>
        segment.latestRound < range.start || segment.earliestRound > range.end), current.updatedAt);
}

/**
 * The caller verifies surviving source coverage and maps each WHOLE segment:
 * remapRange({start,end}, detachedSegment) -> {start,end} or null (invalidate).
 * A surviving range must keep its span and cannot move forward after deletion.
 * Never infer survival from endpoints alone. Invalid/overlapping callback results throw.
 */
export function mapFarHistoryAfterDeletion(history, remapRange) {
    if (typeof remapRange !== 'function') fail('INVALID_REMAP', 'A range remapping function is required.');
    const current = normalizeFarHistory(history);
    const segments = [];
    for (const segment of current.segments) {
        const mapped = remapRange({ start: segment.earliestRound, end: segment.latestRound }, { ...segment });
        if (mapped === null) continue;
        const range = readRange(mapped);
        if (range.end - range.start !== segment.latestRound - segment.earliestRound
            || range.start > segment.earliestRound) {
            fail('INVALID_REMAP', 'A deletion remap must preserve a surviving segment span and cannot advance it.');
        }
        segments.push({ ...segment, ...(mapped.sourceIds ? { sourceIds: mapped.sourceIds } : {}),
            ...(mapped.sourceSignature ? { sourceSignature: mapped.sourceSignature } : {}),
            earliestRound: range.start, latestRound: range.end });
    }
    return createHistory(segments, current.updatedAt);
}

function readOptions(options) {
    if (!isObject(options)) fail('INVALID_OPTIONS', 'Far-history options must be an object.');
    const result = {
        stageMaxChars: options.stageMaxChars ?? FAR_HISTORY_STAGE_MAX_CHARS,
        stageMaxRounds: options.stageMaxRounds ?? FAR_HISTORY_STAGE_MAX_ROUNDS,
        targetSegments: options.targetSegments ?? TARGET_FAR_HISTORY_SEGMENTS,
        stageBoundary: options.stageBoundary ?? false,
    };
    if (!Number.isSafeInteger(result.stageMaxChars) || result.stageMaxChars < 1
        || !Number.isSafeInteger(result.stageMaxRounds) || result.stageMaxRounds < 1
        || !Number.isSafeInteger(result.targetSegments) || result.targetSegments < 2
        || result.targetSegments > MAX_FAR_HISTORY_SEGMENTS || typeof result.stageBoundary !== 'boolean') {
        fail('INVALID_OPTIONS', 'Invalid far-history stage thresholds or target segment count.');
    }
    return result;
}

/**
 * Plan the EXISTING paid merge call, without changing history or consuming pending batches.
 * Below a boundary only the latest segment is the baseline; otherwise freeze it and append.
 * At the soft limit, the SAME call must additionally return consolidatedText for the oldest
 * adjacent prefix (normally two segments). Frozen intervening segments never enter the request.
 * Imported histories above the soft limit consolidate a larger prefix to reach the target.
 * maxOutputChars budgets the SUM of text + consolidatedText, including saved separators.
 */
export function chooseFarHistorySegmentBaseline(history, batchRange, options = {}) {
    const current = normalizeFarHistory(history);
    const range = readRange(batchRange);
    assertAdjacent(current, range);
    const thresholds = readOptions(options);
    const latest = current.segments.at(-1);
    const append = !latest || thresholds.stageBoundary
        || latest.text.length >= thresholds.stageMaxChars
        || range.end - latest.earliestRound + 1 > thresholds.stageMaxRounds;
    const baseline = append ? null : { ...latest };
    const remaining = current.segments.slice(0, baseline ? -1 : undefined);
    const count = Math.max(0, remaining.length + 2 - thresholds.targetSegments);
    let consolidation = null;
    if (count > 1) {
        const prefix = remaining.slice(0, count);
        for (let i = 1; i < prefix.length; i++) {
            if (prefix[i].earliestRound !== prefix[i - 1].latestRound + 1) {
                fail('NON_ADJACENT_CONSOLIDATION', 'Cannot consolidate across invalidated far-history gaps.');
            }
        }
        consolidation = {
            count,
            baseline: {
                text: prefix.map(segment => segment.text).join('\n\n'),
                earliestRound: prefix[0].earliestRound,
                latestRound: prefix.at(-1).latestRound,
            },
        };
    }
    const untouched = remaining.slice(consolidation?.count ?? 0);
    const outputCount = untouched.length + 1 + (consolidation ? 1 : 0);
    const maxOutputChars = MAX_FAR_HISTORY_CHARS
        - untouched.reduce((sum, segment) => sum + segment.text.length, 0) - (outputCount - 1) * 2;
    if (maxOutputChars < (consolidation ? 2 : 1)) {
        fail('TEXT_LIMIT', 'Frozen history leaves no room for a nonempty merge result.');
    }
    return {
        mode: append ? 'append' : 'extend',
        previous: baseline?.text ?? '',
        baseline,
        batchRange: range,
        combinedRange: { start: baseline?.earliestRound ?? range.start, end: range.end },
        consolidation,
        maxOutputChars,
        options: thresholds,
        sourceKey: JSON.stringify(current),
    };
}

/**
 * Validate the saved plan against CURRENT history and build the complete atomic replacement.
 * result is a string normally, or {text, consolidatedText, title?, consolidatedTitle?}.
 * A consolidation plan requires both outputs from one model response; no fallback drops history.
 * Pass the caller's timestamp explicitly (default: preserve updatedAt). No Date.now() here.
 * Commit this value AND remove the pending batch only after all caller cancellation/source guards.
 */
export function buildFarHistoryCommit(history, plan, result, updatedAt) {
    const current = normalizeFarHistory(history);
    if (!isObject(plan) || plan.sourceKey !== JSON.stringify(current)) {
        fail('STALE_PLAN', 'Far history changed while the merge was pending.');
    }
    const expected = chooseFarHistorySegmentBaseline(current, plan.batchRange, plan.options);
    if (JSON.stringify(plan) !== JSON.stringify(expected)) fail('INVALID_PLAN', 'The far-history merge plan was modified.');
    const output = typeof result === 'string' ? { text: result } : result;
    if (!isObject(output)) fail('INVALID_SEGMENT', 'A merge result is required.');
    const segment = readSegment({
        text: output.text,
        earliestRound: plan.combinedRange.start,
        latestRound: plan.combinedRange.end,
        title: output.title ?? plan.baseline?.title,
    });
    const segments = current.segments.slice(0, plan.mode === 'extend' ? -1 : undefined);
    if (plan.consolidation) {
        const { baseline, count } = plan.consolidation;
        const consolidated = readSegment({
            text: output.consolidatedText,
            earliestRound: baseline.earliestRound,
            latestRound: baseline.latestRound,
            title: output.consolidatedTitle,
        });
        segments.splice(0, count, consolidated);
    } else if (output.consolidatedText !== undefined || output.consolidatedTitle !== undefined) {
        fail('INVALID_PLAN', 'An unplanned consolidation result cannot be saved.');
    }
    return createHistory([...segments, segment], updatedAt ?? current.updatedAt);
}
