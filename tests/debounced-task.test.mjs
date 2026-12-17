import test from 'node:test';
import assert from 'node:assert/strict';
import { createDebouncedTask } from '../debounced-task.js';

function fakeClock() {
    let nextId = 0;
    const timers = new Map();
    return {
        schedule(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
        cancel(id) { timers.delete(id); },
        fireAll() { const pending = [...timers.values()]; timers.clear(); for (const timer of pending) timer.callback(); },
        get size() { return timers.size; },
        get delays() { return [...timers.values()].map(timer => timer.delay); },
    };
}

test('debounced task coalesces repeated inputs and runs only the latest callback', () => {
    const clock = fakeClock(), task = createDebouncedTask({ delay: 90, schedule: clock.schedule,
        cancel: clock.cancel, getScope: () => 'chat-a:archive' });
    const results = [];
    task.scheduleTask(() => results.push('older'));
    task.scheduleTask(() => results.push('latest'));
    assert.equal(clock.size, 1);
    assert.deepEqual(clock.delays, [90]);
    clock.fireAll();
    assert.deepEqual(results, ['latest']);
});

test('debounced task drops callbacks after scope changes or explicit cancellation', () => {
    const clock = fakeClock();
    let scope = 'chat-a:archive';
    const task = createDebouncedTask({ schedule: clock.schedule, cancel: clock.cancel, getScope: () => scope });
    let renders = 0;
    task.scheduleTask(() => renders++);
    scope = 'chat-b:archive';
    clock.fireAll();
    assert.equal(renders, 0);
    task.scheduleTask(() => renders++);
    task.cancel();
    clock.fireAll();
    assert.equal(renders, 0);
});
