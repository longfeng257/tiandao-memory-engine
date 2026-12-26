import { buildSceneContext } from './scene-memory.js';
import { isTodoKnown } from './todo-memory.js';
import { extractBigramsAndTokens } from './raw-vectors.js';

const list = value => Array.isArray(value) ? value : [];
const fold = value => String(value || '').normalize('NFKC').toLowerCase();

// Prompt projections never replace the ledger used to apply the model's changes.
export function extractionContext(settings, ledger = {}, dialogue = '', primaryName = '') {
    if (!settings.scopedLedger) return { ledger, loaded: null, dialogue };
    const scene = buildSceneContext({ ledger, query: dialogue, primaryName, generationEnd: 0,
        settings: { ...settings, sceneMemory: false, scopedLedger: true } });
    const loaded = new Set(scene.loaded);
    const characters = Object.fromEntries(Object.entries(ledger.characters || {}).map(([name, info]) => {
        if (loaded.has(name)) return [name, info];
        const stub = { present: false };
        for (const field of ['canonicalName', 'aliases', 'location', 'lastSeenRound']) {
            if (info[field] !== undefined) stub[field] = info[field];
        }
        return [name, stub];
    }));
    const todosAndPromises = list(ledger.todosAndPromises).filter(todo =>
        [...loaded].some(name => isTodoKnown(todo, name))
        || typeof todo?.text === 'string' && todo.text.trim() && fold(dialogue).includes(fold(todo.text)));
    return { ledger: { ...ledger, characters, todosAndPromises }, loaded, dialogue };
}

export const EXTRACTION_SCOPE_RULE = '\n【按需账本】场外未关联人物仅提供身份和地点简表；省略的衣着、物品、私密视角、成长、状态变量与待办仍完整保存。只更新本段明确发生的变化，不补全简表、不清空未提供字段，不把简表当作新出场或新证据。';

export function extractionFacts(facts, context) {
    if (!context.loaded) return facts;
    const names = new Set(context.loaded);
    const dialogue = fold(context.dialogue);
    for (const name of context.loaded) {
        const info = context.ledger.characters?.[name];
        for (const alias of [name, info?.canonicalName, ...list(info?.aliases)]) if (alias) names.add(fold(alias));
    }
    const tokens = extractBigramsAndTokens(dialogue);
    return facts.map((fact, order) => {
        const subject = list(fact.subjects).some(name => typeof name === 'string' && name.trim()
            && (names.has(name) || names.has(fold(name)) || dialogue.includes(fold(name))));
        const words = extractBigramsAndTokens(fold(fact.text));
        let overlap = 0;
        for (const token of tokens) if (words.has(token)) overlap++;
        const lexical = overlap / Math.sqrt(Math.max(1, tokens.size * words.size));
        return { fact, order, score: Number(subject) + lexical };
    }).filter(row => row.score >= 0.12).sort((a, b) => b.score - a.score || a.order - b.order)
        .slice(0, 48).sort((a, b) => a.order - b.order).map(row => row.fact);
}
