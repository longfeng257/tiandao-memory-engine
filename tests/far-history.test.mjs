import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    createEmptyMemoryData, normalizeMemoryData, checkAndCascadeMerge, getHierarchyMergeStatus,
    rollbackMemoryFromMessageIndex, invalidateDerivedSummariesInRange, reconcileMemoryAfterMessageDeletion,
    buildChatMessageFingerprint, buildInjectedMemoryPrompt, reconcileMergeError,
} from '../memory-engine.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';
import {
    MAX_FAR_HISTORY_CHARS, MAX_FAR_HISTORY_SEGMENTS, TARGET_FAR_HISTORY_SEGMENTS,
    FAR_HISTORY_STAGE_MAX_CHARS, FAR_HISTORY_STAGE_MAX_ROUNDS,
    normalizeFarHistory, deriveFarHistoryText, appendFarHistorySegment,
    trimFarHistoryFromRound, invalidateFarHistoryRange, mapFarHistoryAfterDeletion,
    chooseFarHistorySegmentBaseline, buildFarHistoryCommit,
} from '../far-history.js';

const segment = (earliestRound, latestRound, text = `事实 ${earliestRound}-${latestRound}`, title) => ({
    text, earliestRound, latestRound, ...(title === undefined ? {} : { title }),
});
const history = (segments, updatedAt = 17) => normalizeFarHistory({ segments, updatedAt });
const legacy = () => ({ text: '景和三年春，旅人交出铜钥匙。', earliestRound: 1, latestRound: 10, updatedAt: 9 });
const ranges = value => value.segments.map(({ earliestRound, latestRound }) => [earliestRound, latestRound]);
const fails = (action, code) => assert.throws(action, error => error.code === code);
function freeze(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
}

// All writes must either return a complete detached value or throw without changing the source.
test('empty and legacy values normalize to compatible, detached, idempotent history', () => {
    const empty = { text: '', earliestRound: 0, latestRound: 0, updatedAt: 0, segments: [] };
    for (const input of [undefined, null, {}, { text: '' }, { segments: [] }]) {
        assert.deepEqual(normalizeFarHistory(input), empty);
    }
    const input = freeze(legacy());
    const expected = { ...input, segments: [segment(1, 10, input.text)] };
    assert.deepEqual(normalizeFarHistory(input), expected);
    assert.deepEqual(normalizeFarHistory({ ...input, segments: [] }), expected);
    const normalized = normalizeFarHistory(expected);
    assert.deepEqual(normalizeFarHistory(normalized), expected);
    assert.notEqual(normalized.segments, expected.segments);
    assert.notEqual(normalized.segments[0], expected.segments[0]);
});

test('segments derive compatibility text/bounds without trimming, formatting titles or trusting stale caches', () => {
    const segments = freeze([segment(5, 8, '  开头\n保留末尾空白  ', '第一阶段'), segment(12, 14, '后续事实')]);
    const result = normalizeFarHistory({ text: '过期缓存', earliestRound: 1, latestRound: 999, updatedAt: 3, segments });
    assert.equal(result.text, '  开头\n保留末尾空白  \n\n后续事实');
    assert.equal(deriveFarHistoryText(result), result.text);
    assert.equal(result.earliestRound, 5);
    assert.equal(result.latestRound, 14);
    assert.deepEqual(result.segments, segments);
    assert.equal(result.updatedAt, 3);
});

test('optional invalid timestamps are normalized without changing content', () => {
    for (const updatedAt of [undefined, NaN, Infinity, -1, '12']) {
        const result = normalizeFarHistory({ ...legacy(), updatedAt });
        assert.equal(result.updatedAt, 0);
        assert.equal(result.text, legacy().text);
    }
});

for (const [label, input, code] of [
    ['non-object history', [], 'INVALID_HISTORY'],
    ['non-array segments', { ...legacy(), segments: {} }, 'INVALID_SEGMENT'],
    ['null segment beside valid data', { ...legacy(), segments: [segment(1, 2), null] }, 'INVALID_SEGMENT'],
    ['sparse segment array', { ...legacy(), segments: new Array(1) }, 'INVALID_SEGMENT'],
    ['blank segment', { segments: [segment(1, 2, '  ')] }, 'INVALID_SEGMENT'],
    ['nonstrings', { segments: [segment(1, 2, 12)] }, 'INVALID_SEGMENT'],
    ['invalid title', { segments: [segment(1, 2, '事实', {})] }, 'INVALID_SEGMENT'],
    ['zero round', { segments: [segment(0, 2)] }, 'INVALID_RANGE'],
    ['string round', { segments: [segment('1', 2)] }, 'INVALID_RANGE'],
    ['fractional round', { segments: [segment(1, 2.5)] }, 'INVALID_RANGE'],
    ['unsafe round', { segments: [segment(1, Number.MAX_SAFE_INTEGER + 1)] }, 'INVALID_RANGE'],
    ['reversed range', { segments: [segment(3, 2)] }, 'INVALID_RANGE'],
    ['invalid legacy range', { ...legacy(), earliestRound: 0 }, 'INVALID_RANGE'],
    ['overlap', { segments: [segment(1, 3), segment(3, 5)] }, 'OVERLAPPING_SEGMENTS'],
    ['unsorted ranges', { segments: [segment(3, 5), segment(1, 2)] }, 'OVERLAPPING_SEGMENTS'],
]) {
    test(`normalization rejects ${label} atomically instead of silently losing content`, () => {
        const before = structuredClone(input);
        fails(() => normalizeFarHistory(freeze(input)), code);
        assert.deepEqual(input, before);
    });
}

test('the 8000-character bound includes separators and never slices legacy or segmented content', () => {
    const first = '甲'.repeat(3999), last = '乙'.repeat(3999);
    assert.equal(history([segment(1, 2, first), segment(3, 4, last)]).text.length, MAX_FAR_HISTORY_CHARS);
    fails(() => history([segment(1, 2, first), segment(3, 4, last + '丙')]), 'TEXT_LIMIT');
    fails(() => normalizeFarHistory({ ...legacy(), text: '甲'.repeat(8001) }), 'TEXT_LIMIT');
    assert.equal(normalizeFarHistory({ ...legacy(), text: '甲'.repeat(8000) }).text.length, 8000);
    fails(() => normalizeFarHistory({ ...legacy(), text: '甲'.repeat(8000), segments: [segment(1, 10, '乙'.repeat(8001))] }), 'TEXT_LIMIT');
});

test('normalization accepts up to the hard segment bound and rejects an extra segment without dropping the oldest', () => {
    const segments = Array.from({ length: MAX_FAR_HISTORY_SEGMENTS }, (_, i) => segment(i + 1, i + 1));
    assert.equal(history(segments).segments.length, MAX_FAR_HISTORY_SEGMENTS);
    fails(() => history([...segments, segment(13, 13)]), 'SEGMENT_LIMIT');
});

test('append migrates legacy values and preserves exact existing stages and metadata', () => {
    const input = freeze(legacy());
    const next = freeze(segment(11, 20, '后续阶段事实', '入城'));
    const result = appendFarHistorySegment(input, next, 23);
    assert.deepEqual(ranges(result), [[1, 10], [11, 20]]);
    assert.equal(result.text, input.text + '\n\n' + next.text);
    assert.deepEqual(result.segments[1], next);
    assert.equal(result.updatedAt, 23);
    assert.deepEqual(ranges(appendFarHistorySegment(null, segment(21, 30))), [[21, 30]]);
});

test('append rejects gaps, overlaps, reversed order, aggregate overflow and segment overflow atomically', () => {
    const input = freeze(history([segment(1, 10)]));
    for (const next of [segment(12, 20), segment(10, 20), segment(1, 2)]) {
        fails(() => appendFarHistorySegment(input, next), 'NON_ADJACENT_BATCH');
    }
    fails(() => appendFarHistorySegment(history([segment(1, 10, '甲'.repeat(7999))]), segment(11, 20, '乙')), 'TEXT_LIMIT');
    const full = history(Array.from({ length: 12 }, (_, i) => segment(i + 1, i + 1)));
    fails(() => appendFarHistorySegment(full, segment(13, 13)), 'SEGMENT_LIMIT');
});

test('rollback preserves a safe prefix and drops an intersecting segment whole', () => {
    const input = freeze(history([segment(1, 10), segment(11, 20), segment(21, 30)]));
    for (const cutoff of [11, 15, 20]) assert.deepEqual(ranges(trimFarHistoryFromRound(input, cutoff)), [[1, 10]]);
    assert.deepEqual(ranges(trimFarHistoryFromRound(input, 21)), [[1, 10], [11, 20]]);
    assert.deepEqual(trimFarHistoryFromRound(input, 31), input);
    assert.deepEqual(trimFarHistoryFromRound(input, 1), normalizeFarHistory(null));
    fails(() => trimFarHistoryFromRound(input, 0), 'INVALID_RANGE');
});

test('range invalidation preserves safe prefix and suffix, including existing gaps', () => {
    const input = freeze(history([segment(1, 10, '早期', '序章'), segment(11, 20), segment(21, 30, '晚期', '终章')]));
    const result = invalidateFarHistoryRange(input, 15, 16);
    assert.deepEqual(result.segments, [input.segments[0], input.segments[2]]);
    assert.equal(result.text, '早期\n\n晚期');
    assert.equal(result.earliestRound, 1);
    assert.equal(result.latestRound, 30);
    assert.equal(result.updatedAt, input.updatedAt);
    assert.deepEqual(invalidateFarHistoryRange(result, 11, 20), result);
    assert.deepEqual(ranges(invalidateFarHistoryRange(input, 10, 21)), []);
    assert.deepEqual(ranges(invalidateFarHistoryRange(input, 11, 20)), [[1, 10], [21, 30]]);
    assert.deepEqual(invalidateFarHistoryRange(input, 31), input);
    fails(() => invalidateFarHistoryRange(input, 20, 10), 'INVALID_RANGE');
});

test('legacy summaries remain indivisible on rollback or middle edits', () => {
    assert.equal(trimFarHistoryFromRound(legacy(), 5).text, '');
    assert.equal(invalidateFarHistoryRange(legacy(), 5).text, '');
    assert.equal(invalidateFarHistoryRange(legacy(), 11).text, legacy().text);
});

test('deletion remaps each verified surviving segment, retaining independent text and titles', () => {
    const input = freeze(history([segment(1, 10), segment(11, 20), segment(21, 30, '晚期事实', '后续')]));
    const calls = [];
    const result = mapFarHistoryAfterDeletion(input, (range, copy) => {
        calls.push({ ...range });
        copy.text = '回调不能修改源事实';
        if (range.start === 11) return null;
        return range.start < 11 ? range : { start: range.start - 10, end: range.end - 10 };
    });
    assert.deepEqual(calls, [{ start: 1, end: 10 }, { start: 11, end: 20 }, { start: 21, end: 30 }]);
    assert.deepEqual(ranges(result), [[1, 10], [11, 20]]);
    assert.equal(result.segments[1].text, '晚期事实');
    assert.equal(result.segments[1].title, '后续');
    assert.equal(result.updatedAt, input.updatedAt);
    assert.equal(mapFarHistoryAfterDeletion(input, () => null).updatedAt, 0);
});

test('deletion mapping rejects malformed, partially surviving, forward or overlapping ranges', () => {
    const input = freeze(history([segment(1, 10), segment(11, 20)]));
    fails(() => mapFarHistoryAfterDeletion(input, null), 'INVALID_REMAP');
    for (const invalid of [undefined, false, {}, { start: 0, end: 9 }]) {
        fails(() => mapFarHistoryAfterDeletion(input, () => invalid), 'INVALID_RANGE');
    }
    fails(() => mapFarHistoryAfterDeletion(input, () => ({ start: 1, end: 9 })), 'INVALID_REMAP');
    fails(() => mapFarHistoryAfterDeletion(input, () => ({ start: 2, end: 11 })), 'INVALID_REMAP');
    fails(() => mapFarHistoryAfterDeletion(input, () => ({ start: 1, end: 10 })), 'OVERLAPPING_SEGMENTS');
    assert.throws(() => mapFarHistoryAfterDeletion(input, () => { throw new Error('caller failure'); }), /caller failure/);
});

test('the first batch needs no baseline, and timestamp is supplied by the caller', () => {
    const plan = freeze(chooseFarHistorySegmentBaseline(null, { start: 1, end: 10 }));
    assert.equal(plan.mode, 'append');
    assert.equal(plan.previous, '');
    assert.equal(plan.baseline, null);
    assert.equal(plan.consolidation, null);
    assert.equal(plan.maxOutputChars, 8000);
    const result = buildFarHistoryCommit(null, plan, '首批事实', 100);
    assert.deepEqual(result, history([segment(1, 10, '首批事实')], 100));
});

test('below stage thresholds only the newest segment participates in rolling compression', () => {
    const input = freeze(history([segment(1, 10, '冻结事实', '旧阶段'), segment(11, 20, '当前阶段', '新阶段')]));
    const plan = freeze(chooseFarHistorySegmentBaseline(input, { start: 21, end: 30 }));
    assert.equal(plan.mode, 'extend');
    assert.equal(plan.previous, '当前阶段');
    assert.deepEqual(plan.baseline, input.segments[1]);
    assert.deepEqual(plan.combinedRange, { start: 11, end: 30 });
    const result = buildFarHistoryCommit(input, plan, '当前阶段及新批事实');
    assert.deepEqual(result.segments[0], input.segments[0]);
    assert.deepEqual(result.segments[1], segment(11, 30, '当前阶段及新批事实', '新阶段'));
    assert.equal(result.updatedAt, input.updatedAt);
});

for (const [label, text, range, options] of [
    ['character threshold', '甲'.repeat(FAR_HISTORY_STAGE_MAX_CHARS), { start: 11, end: 20 }, {}],
    ['round threshold', '旧阶段', { start: 11, end: FAR_HISTORY_STAGE_MAX_ROUNDS + 1 }, {}],
    ['explicit story boundary', '旧阶段', { start: 11, end: 20 }, { stageBoundary: true }],
]) {
    test(`${label} freezes the latest stage and summarizes only the incoming batch`, () => {
        const input = freeze(history([segment(1, 10, text)]));
        const plan = chooseFarHistorySegmentBaseline(input, range, options);
        assert.equal(plan.mode, 'append');
        assert.equal(plan.previous, '');
        assert.equal(plan.baseline, null);
        assert.deepEqual(plan.combinedRange, range);
        const result = buildFarHistoryCommit(input, plan, '新阶段');
        assert.deepEqual(result.segments[0], input.segments[0]);
        assert.deepEqual(ranges(result), [[1, 10], [range.start, range.end]]);
    });
}

test('thresholds do not freeze prematurely at an exactly fitting round span', () => {
    const input = history([segment(1, 10, '旧阶段')]);
    assert.equal(chooseFarHistorySegmentBaseline(input, { start: 11, end: 200 }).mode, 'extend');
});

test('at eight stages a single call plan consolidates the oldest two AND summarizes the batch', () => {
    const input = freeze(history(Array.from({ length: TARGET_FAR_HISTORY_SEGMENTS }, (_, i) => segment(i * 10 + 1, i * 10 + 10))));
    const plan = freeze(chooseFarHistorySegmentBaseline(input, { start: 81, end: 90 }, { stageBoundary: true }));
    assert.equal(plan.mode, 'append');
    assert.equal(plan.previous, '');
    assert.equal(plan.consolidation.count, 2);
    assert.deepEqual(plan.consolidation.baseline, {
        text: input.segments.slice(0, 2).map(item => item.text).join('\n\n'), earliestRound: 1, latestRound: 20,
    });
    fails(() => buildFarHistoryCommit(input, plan, '仅新批摘要'), 'INVALID_SEGMENT');
    const result = buildFarHistoryCommit(input, plan, { text: '新批摘要', consolidatedText: '最早两阶段合并', consolidatedTitle: '早期', title: '最新' }, 88);
    assert.equal(result.segments.length, 8);
    assert.deepEqual(result.segments[0], segment(1, 20, '最早两阶段合并', '早期'));
    assert.deepEqual(result.segments.slice(1, -1), input.segments.slice(2));
    assert.deepEqual(result.segments.at(-1), segment(81, 90, '新批摘要', '最新'));
    assert.equal(result.updatedAt, 88);
});

test('extending the eighth stage avoids unnecessary oldest-stage consolidation', () => {
    const input = history(Array.from({ length: 8 }, (_, i) => segment(i + 1, i + 1)));
    const plan = chooseFarHistorySegmentBaseline(input, { start: 9, end: 9 });
    assert.equal(plan.mode, 'extend');
    assert.equal(plan.consolidation, null);
    const result = buildFarHistoryCommit(input, plan, '新合并事实');
    assert.equal(result.segments.length, 8);
    assert.deepEqual(result.segments.slice(0, -1), input.segments.slice(0, -1));
});

test('an imported twelve-stage value reaches eight stages within the same planned call', () => {
    const input = history(Array.from({ length: 12 }, (_, i) => segment(i + 1, i + 1)));
    for (const stageBoundary of [true, false]) {
        const plan = chooseFarHistorySegmentBaseline(input, { start: 13, end: 13 }, { stageBoundary });
        assert.equal(plan.consolidation.count, stageBoundary ? 6 : 5);
        const result = buildFarHistoryCommit(input, plan, { text: '最新摘要', consolidatedText: '早期汇总' });
        assert.equal(result.segments.length, 8);
        assert.equal(result.earliestRound, 1);
        assert.equal(result.latestRound, 13);
    }
});

test('middle gaps remain safe during extension but cannot be disguised as contiguous consolidated coverage', () => {
    const input = history([segment(1, 10), segment(21, 30)]);
    const plan = chooseFarHistorySegmentBaseline(input, { start: 31, end: 40 });
    assert.deepEqual(ranges(buildFarHistoryCommit(input, plan, '后续事实')), [[1, 10], [21, 40]]);
    fails(() => chooseFarHistorySegmentBaseline(input, { start: 31, end: 40 }, { stageBoundary: true, targetSegments: 2 }), 'NON_ADJACENT_CONSOLIDATION');
});

test('aggregate commit limits account for every frozen stage and exact separators', () => {
    const input = freeze(history([segment(1, 10, '甲'.repeat(7000)), segment(11, 20, '乙')]));
    const plan = chooseFarHistorySegmentBaseline(input, { start: 21, end: 30 });
    assert.equal(plan.maxOutputChars, 998);
    const exact = buildFarHistoryCommit(input, plan, '丙'.repeat(998));
    assert.equal(exact.text.length, 8000);
    fails(() => buildFarHistoryCommit(input, plan, '丙'.repeat(999)), 'TEXT_LIMIT');
    const full = history([segment(1, 10, '甲'.repeat(8000))]);
    fails(() => chooseFarHistorySegmentBaseline(full, { start: 11, end: 20 }), 'TEXT_LIMIT');
});

test('combined consolidation and latest output share one aggregate budget', () => {
    const input = history([segment(1, 10), segment(11, 20)]);
    const plan = chooseFarHistorySegmentBaseline(input, { start: 21, end: 30 }, { stageBoundary: true, targetSegments: 2 });
    assert.equal(plan.maxOutputChars, 7998);
    const result = buildFarHistoryCommit(input, plan, { consolidatedText: '甲'.repeat(3999), text: '乙'.repeat(3999) });
    assert.equal(result.text.length, 8000);
    fails(() => buildFarHistoryCommit(input, plan, { consolidatedText: '甲'.repeat(4000), text: '乙'.repeat(3999) }), 'TEXT_LIMIT');
});

test('commit rejects empty responses, unplanned outputs, stale sources and changed plans without mutation', () => {
    const input = freeze(history([segment(1, 10)]));
    const plan = freeze(chooseFarHistorySegmentBaseline(input, { start: 11, end: 20 }));
    for (const output of ['', '  ', null, {}, { text: 4 }, { text: '有效事实', title: 4 }]) {
        fails(() => buildFarHistoryCommit(input, plan, output), 'INVALID_SEGMENT');
    }
    fails(() => buildFarHistoryCommit(input, plan, { text: '有效事实', consolidatedText: '不应覆盖' }), 'INVALID_PLAN');
    fails(() => buildFarHistoryCommit(input, { ...plan, combinedRange: { start: 1, end: 99 } }, '错误跨度'), 'INVALID_PLAN');
    fails(() => buildFarHistoryCommit(history([segment(1, 10, '玩家修正事实')]), plan, '陈旧结果'), 'STALE_PLAN');
    fails(() => buildFarHistoryCommit({ ...input, updatedAt: 99 }, plan, '陈旧结果'), 'STALE_PLAN');
    fails(() => buildFarHistoryCommit(null, plan, '陈旧结果'), 'STALE_PLAN');
    assert.deepEqual(input, history([segment(1, 10)]));
});

test('batch planning rejects gaps/overlap and invalid thresholds before any caller model request', () => {
    const input = legacy();
    for (const range of [{ start: 10, end: 20 }, { start: 12, end: 20 }]) {
        fails(() => chooseFarHistorySegmentBaseline(input, range), 'NON_ADJACENT_BATCH');
    }
    for (const options of [null, [], { stageMaxChars: 0 }, { stageMaxRounds: 0 }, { targetSegments: 1 }, { targetSegments: 13 }, { stageBoundary: 'yes' }]) {
        fails(() => chooseFarHistorySegmentBaseline(input, { start: 11, end: 20 }, options), 'INVALID_OPTIONS');
    }
});

test('many stage boundaries preserve every round within bounds without additional planning calls', () => {
    let current = normalizeFarHistory(null);
    for (let round = 1; round <= 50; round++) {
        const plan = chooseFarHistorySegmentBaseline(current, { start: round, end: round }, { stageBoundary: true });
        // Simulate ONE model response containing both fields when consolidation is planned.
        current = buildFarHistoryCommit(current, plan, {
            text: `事实${round}`,
            ...(plan.consolidation ? { consolidatedText: `早期事实1-${plan.consolidation.baseline.latestRound}` } : {}),
        }, round);
        assert.ok(current.segments.length <= TARGET_FAR_HISTORY_SEGMENTS);
        assert.ok(current.text.length <= MAX_FAR_HISTORY_CHARS);
        assert.equal(current.earliestRound, 1);
        assert.equal(current.latestRound, round);
        for (let i = 1; i < current.segments.length; i++) {
            assert.equal(current.segments[i].earliestRound, current.segments[i - 1].latestRound + 1);
        }
    }
});

const settings = { apiUrl: 'https://example.test/v1', apiKey: 'test', model: 'test', summaryRetryCount: 0 };
function engineFixture(count = 8) {
    const data = createEmptyMemoryData(), chat = [];
    for (let round = 1; round <= count; round++) {
        chat.push({ is_user: true, mes: `提问${round}` }, { is_user: false, mes: `事实${round}` });
        data.archivePool.push({ id: `l0-${round}`, level: 0, roundRange: String(round), text: `事实${round}`,
            startMessageId: round * 2 - 2, endMessageId: round * 2 - 1,
            postStateSnapshot: { time: '春', characters: {}, todosAndPromises: [] } });
    }
    data.farHistory = history([segment(1, 2, '早期冻结事实'), segment(3, 4, '最近阶段事实')]);
    data.pendingFarHistory = [{ level: 3, roundRange: '5-6', text: '新批次事实' }];
    normalizeMemoryData(data);
    return { data, chat };
}
function model(t, respond) {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const request = JSON.parse(options.body);
        requests.push(request);
        return new Response(JSON.stringify({ choices: [{ message: { content: await respond(request) } }] }), {
            headers: { 'Content-Type': 'application/json' },
        });
    });
    return requests;
}

test('engine normalization rejects malformed and oversized far history before mutating source data', () => {
    for (const farHistory of [{ ...legacy(), text: '甲'.repeat(8001) }, { segments: [segment(1, 2), segment(2, 3)] }]) {
        const data = { ...createEmptyMemoryData(), version: 1, extraField: 'preserve on rejection', farHistory };
        const before = structuredClone(data);
        assert.throws(() => normalizeMemoryData(data));
        assert.deepEqual(data, before);
    }
});

test('engine extends only the current segment and consumes pending sources after a valid response', async t => {
    const { data } = engineFixture();
    const frozen = structuredClone(data.farHistory.segments[0]);
    const requests = model(t, request => {
        assert.match(request.messages[1].content, /最近阶段事实|新批次事实/);
        assert.doesNotMatch(request.messages[1].content, /早期冻结事实/);
        return '当前阶段完成事实';
    });
    assert.deepEqual(await checkAndCascadeMerge(settings, data), { status: 'complete' });
    assert.equal(requests.length, 1);
    assert.deepEqual(data.farHistory.segments[0], frozen);
    assert.deepEqual(ranges(data.farHistory), [[1, 2], [3, 6]]);
    assert.equal(data.pendingFarHistory.length, 0);
});

test('engine freezes long stages and consolidates oldest stages in the existing single model call', async t => {
    const { data } = engineFixture(9);
    data.farHistory = history(Array.from({ length: 8 }, (_, index) => segment(index + 1, index + 1,
        index === 7 ? '长阶段事实'.repeat(200) : `冻结阶段${index + 1}`)));
    data.pendingFarHistory = [{ level: 3, roundRange: '9', text: '第九阶段' }];
    const requests = model(t, request => {
        assert.match(request.messages[1].content, /冻结阶段1|冻结阶段2|第九阶段/);
        assert.doesNotMatch(request.messages[1].content, /冻结阶段3|长阶段事实/);
        return JSON.stringify({ text: '第九阶段摘要', consolidatedText: '最早两段摘要' });
    });
    assert.deepEqual(await checkAndCascadeMerge(settings, data), { status: 'complete' });
    assert.equal(requests.length, 1);
    assert.equal(data.farHistory.segments.length, 8);
    assert.equal(data.farHistory.segments[0].text, '最早两段摘要');
    assert.equal(data.farHistory.segments.at(-1).text, '第九阶段摘要');
    assert.equal(data.farHistory.segments.at(-2).text, '长阶段事实'.repeat(200));
});

for (const stop of ['abort', 'guard', 'source-text', 'source-range', 'pending']) {
    test(`engine far-history response cannot commit after ${stop} invalidation`, async t => {
        const { data } = engineFixture();
        const controller = new AbortController();
        let valid = true, expected;
        const requests = model(t, () => {
            if (stop === 'abort') controller.abort();
            else if (stop === 'guard') valid = false;
            else if (stop === 'source-text') data.farHistory.segments[0].text = '玩家修正早期事实';
            else if (stop === 'source-range') data.farHistory.segments[0].latestRound = 1;
            else data.pendingFarHistory[0].text = '玩家修正新批次';
            expected = structuredClone(data);
            return '依据旧来源的结果';
        });
        const execute = () => checkAndCascadeMerge(settings, data, { signal: controller.signal, shouldCommit: () => valid });
        if (stop === 'abort') await assert.rejects(execute, error => error.name === 'AbortError');
        else assert.deepEqual(await execute(), { status: 'blocked' });
        assert.equal(requests.length, 1);
        assert.deepEqual(data, expected);
        assert.equal(data.lastMergeError, null);
    });
}

test('engine aggregate overflow preserves all segments and pending text, with retryable source signature', async t => {
    const { data } = engineFixture();
    data.farHistory = history([segment(1, 2, '甲'.repeat(7900)), segment(3, 4, '乙')]);
    const before = structuredClone(data);
    model(t, () => '丙'.repeat(100));
    const result = await checkAndCascadeMerge(settings, data, { recoverMergeErrors: true });
    assert.equal(result.status, 'failed');
    assert.deepEqual(data.farHistory, before.farHistory);
    assert.deepEqual(data.pendingFarHistory, before.pendingFarHistory);
    assert.equal(data.lastMergeError.level, 4);
    assert.equal(reconcileMergeError(data), true);
    data.farHistory.segments[0].title = '修改阶段边界元数据';
    assert.equal(reconcileMergeError(data), false);
    assert.equal(data.lastMergeError, null);
});

test('engine rollback and range invalidation retain independent prefix and suffix segments', () => {
    const { data } = engineFixture();
    data.farHistory = history([segment(1, 2), segment(3, 4), segment(5, 6), segment(7, 8)]);
    const rollback = structuredClone(data);
    assert.equal(rollbackMemoryFromMessageIndex(rollback, 10), true);
    assert.deepEqual(ranges(rollback.farHistory), [[1, 2], [3, 4]]);
    assert.equal(invalidateDerivedSummariesInRange(data, 3, 4), true);
    assert.deepEqual(ranges(data.farHistory), [[1, 2], [5, 6], [7, 8]]);
    assert.deepEqual(ranges(normalizeMemoryData(data).farHistory), [[1, 2], [5, 6], [7, 8]]);
});

test('engine deletion invalidates only the affected whole segment and remaps surviving suffixes', () => {
    const { data, chat } = engineFixture();
    data.farHistory = history([segment(1, 2), segment(3, 4), segment(5, 6), segment(7, 8)]);
    data.pendingFarHistory = [];
    const previous = buildChatMessageFingerprint(chat);
    chat.splice(4, 2);
    assert.equal(reconcileMemoryAfterMessageDeletion(data, chat, previous), true);
    assert.deepEqual(ranges(data.farHistory), [[1, 2], [4, 5], [6, 7]]);
    assert.equal(data.farHistory.segments[1].text, '事实 5-6');
});

test('engine far-history coverage uses separate segments rather than claiming an invalidated gap', async t => {
    const { data } = engineFixture(10);
    data.farHistory = history([segment(1, 2), segment(5, 6)]);
    data.pendingFarHistory = [{ level: 3, roundRange: '7-8', text: '后续事实' }];
    data.archivePool = data.archivePool.filter(item => !['3', '4'].includes(item.roundRange));
    assert.equal(getHierarchyMergeStatus(settings, data).eligible, true);
    model(t, () => '后续阶段摘要');
    assert.equal((await checkAndCascadeMerge(settings, data)).status, 'complete');
    assert.deepEqual(ranges(data.farHistory), [[1, 2], [5, 8]]);
});

test('injected timeline renders individual far stages around intervening summaries in story order', () => {
    const { data } = engineFixture();
    data.farHistory = history([segment(1, 2, '早期远史'), segment(5, 6, '后期远史')]);
    data.levels[1] = [{ level: 1, roundRange: '3-4', text: '间隙阶段' }];
    const prompt = buildInjectedMemoryPrompt(data, [], '', { omitLedger: true });
    assert.ok(prompt.indexOf('早期远史') < prompt.indexOf('间隙阶段'));
    assert.ok(prompt.indexOf('间隙阶段') < prompt.indexOf('后期远史'));
    assert.equal(prompt.split('早期远史').length, 2);
    assert.equal(prompt.split('后期远史').length, 2);
});

test('backup roundtrip preserves gap ranges, titles, exact text and timestamps', () => {
    const { data } = engineFixture();
    data.farHistory = history([segment(1, 2, '  精确事实\n ', '序章'), segment(5, 6, '后续事实', '后章')], 66);
    const parsed = parseMemoryBackup(JSON.stringify(createMemoryBackup(data, 'chat', 99)), 'chat');
    assert.equal(parsed.sourceVerified, true);
    assert.deepEqual(parsed.memory.farHistory, data.farHistory);
    const old = { ...data, farHistory: legacy() };
    assert.deepEqual(parseMemoryBackup(JSON.stringify(old), 'chat').memory.farHistory.segments, [segment(1, 10, legacy().text)]);
});

test('backup rejects malformed, overlapping, excessive and oversized segments instead of dropping content', () => {
    for (const farHistory of [
        { segments: [segment(1, 2), segment(2, 3)] },
        { segments: [segment(1, 2), null] },
        { segments: [segment(1, 2, '甲'.repeat(8001))] },
        { segments: Array.from({ length: 13 }, (_, index) => segment(index + 1, index + 1)) },
    ]) {
        const data = { ...createEmptyMemoryData(), farHistory };
        assert.throws(() => parseMemoryBackup(JSON.stringify(data), 'chat'), /farHistory/);
    }
});

test('confirmed-memory far comparison includes segmentation even when legacy compatibility fields match', async () => {
    const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
    const declaration = source.match(/function sameFarHistory\(left, right\) \{[\s\S]*?\n\}/)?.[0];
    assert.ok(declaration);
    const same = Function(`return (${declaration})`)();
    const first = history([segment(1, 2, '甲'), segment(3, 4, '乙')]);
    assert.equal(same(first, structuredClone(first)), true);
    const different = structuredClone(first);
    different.segments[0].latestRound = 1;
    assert.equal(same(first, different), false);
    different.segments = undefined;
    assert.equal(same(first, different), false);
});
