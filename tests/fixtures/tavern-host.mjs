import { after } from 'node:test';

// Engine modules use the Node realm even when a widget runs in a VM.
// Individual tests supply their own fetch stubs and responses.
const previous = globalThis.SillyTavern;
const context = {
    getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-Test-Host': 'fixture' }),
};
globalThis.SillyTavern = { getContext: () => context };

after(() => {
    if (previous === undefined) delete globalThis.SillyTavern;
    else globalThis.SillyTavern = previous;
});
