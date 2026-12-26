import { buildSceneContext } from './scene-memory.js';
import { isTodoKnown } from './todo-memory.js';
import { extractBigramsAndTokens } from './raw-vectors.js';
import { filterWorldArchive, worldStoryBaseline, worldStoryHints, worldStoryRecords } from './world-story.js';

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

// Both background extractors use the same pre-interval state and decision cutoff.
// Private hints must never enter the main generation channel.
export function worldExtractionProjection(ledger, { archive = [], factions = [], playerNames, startMessageId = 0, dialogue }) {
    const prior = filterWorldArchive(archive.filter(entry => entry?.endMessageId < startMessageId), ledger.characters, playerNames);
    const records = worldStoryRecords(prior, startMessageId - 1);
    return worldStoryBaseline(ledger.characters, factions, {
        sceneState: ledger.sceneState,
        todosAndPromises: ledger.todosAndPromises, records, includePersonality: true, storyTime: ledger.time,
    }) + worldStoryHints(prior, startMessageId, { dialogue, storyTime: ledger.time, characters: ledger.characters, records });
}

export const WORLD_EXTRACTION_RULE = '\n【场外推演资料】该区块仅供 worldNotes 推演离场人物在明确时间或因果触发下的独立生活。稳定身份、最后地点、最后行动、未结事项和目标可以作为推演依据；不要把其中的幕后进展当作正文事实，不要把私密待办或推演动机写入 l0_summary、stateLedger、stateUpdate、人物私下所见或其他公共档案。没有明确触发时返回空数组。';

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
