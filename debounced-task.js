export function createDebouncedTask({ delay = 120, schedule = setTimeout, cancel = clearTimeout, getScope = () => undefined } = {}) {
    let timer = null;
    let revision = 0;
    return {
        scheduleTask(callback) {
            if (timer !== null) cancel(timer);
            const currentRevision = ++revision;
            const scope = getScope();
            timer = schedule(() => {
                if (currentRevision !== revision) return;
                timer = null;
                if (scope !== getScope()) return;
                callback();
            }, delay);
        },
        cancel() {
            revision++;
            if (timer !== null) cancel(timer);
            timer = null;
        },
    };
}
