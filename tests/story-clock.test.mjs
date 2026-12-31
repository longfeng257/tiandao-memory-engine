import test from 'node:test';
import assert from 'node:assert/strict';
import { compareStoryTime, isStoryTimeAtOrBefore, parseStoryTime, storyTimeMentions } from '../story-clock.js';

test('story clock parses supported ordinal and calendar anchors without changing original text', () => {
    assert.deepEqual(parseStoryTime('第三天 09:30'), { calendar: 'ordinal', day: 3, minute: 570, precision: 'minute' });
    assert.deepEqual(parseStoryTime('2026-02-01'), { calendar: 'gregorian', day: Date.UTC(2026, 1, 1) / 86400000,
        minute: null, precision: 'day' });
    assert.equal(parseStoryTime('暮色时分'), null);
    assert.equal(parseStoryTime('2026.02.29'), null);
    assert.deepEqual(storyTimeMentions('今天是2026.01.12，约在2026.01.19 09:20。'), ['2026.01.12', '2026.01.19 09:20']);
});

test('story clock comparison distinguishes order from incomparable clocks and precision', () => {
    assert.equal(compareStoryTime('第2天', '第3天'), 'before');
    assert.equal(compareStoryTime('2026-02-01 09:00', '2026-02-01 10:00'), 'before');
    assert.equal(compareStoryTime('2026-02-01', '2026-02-01'), 'same');
    assert.equal(compareStoryTime('2026.2.1', '2026-02-01'), 'same');
    assert.equal(compareStoryTime('2026-02-01 09:00', '2026-02-01'), 'incomparable');
    assert.equal(compareStoryTime('第2天', '2026-02-01'), 'incomparable');
    assert.equal(compareStoryTime('第4天', '第三天'), 'after');
    assert.equal(isStoryTimeAtOrBefore('第3天', '第三天'), true);
    assert.equal(isStoryTimeAtOrBefore('未知时间', '第三天'), false);
});
