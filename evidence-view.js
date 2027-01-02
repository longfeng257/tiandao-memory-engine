import { cleanMessageText } from './host-prompt.js';

const HIDDEN_BLOCK = /<(private|think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

function sourceList(value) {
    return (Array.isArray(value) ? value : [value])
        .filter(item => typeof item === 'string')
        .map(item => item);
}

function cleanSource(value, settings) {
    return cleanMessageText(value, settings.targetContentTags, settings.customStripTags);
}

function stripHiddenBlocks(value) {
    let text = String(value ?? '');
    for (let pass = 0; pass < 4; pass++) {
        const next = text.replace(HIDDEN_BLOCK, '\n');
        if (next === text) break;
        text = next;
    }
    return text;
}

function publicSource(value, settings) {
    // Hide whole private regions before selecting an allow-listed content tag; otherwise
    // a nested <story> tag could be extracted out of its surrounding <private> block.
    return stripHiddenBlocks(cleanSource(stripHiddenBlocks(value), settings)).trim();
}

/** Build bounded visibility views without joining separate source messages. */
export function buildEvidenceView(value, settings = {}) {
    const sources = sourceList(value).map(source => cleanSource(source, settings));
    const publicSources = sourceList(value).map(source => publicSource(source, settings));
    return {
        sources,
        publicSources,
        text: sources.join('\n'),
        publicText: publicSources.join('\n'),
    };
}

export function publicEvidenceText(value, settings = {}) {
    return buildEvidenceView(value, settings).publicText;
}

// A name or movement in a status panel isn't a new event in the scene.
export function sceneEvidenceText(value, settings = {}) {
    return publicEvidenceText(value, settings)
        .replace(/<(status(?:[_-]?bar)?|code|pre|script|style|blockquote)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
        .replace(/【状态栏】[\s\S]*?(?:【\/状态栏】|$)/gu, '\n').trim();
}

export function containsEvidence(value, evidence, settings = {}) {
    if (typeof evidence !== 'string' || !evidence.trim()) return false;
    const quote = evidence.trim();
    return buildEvidenceView(value, settings).sources.some(source => source.includes(quote));
}

export function containsPublicEvidence(value, evidence, settings = {}) {
    if (typeof evidence !== 'string' || !evidence.trim()) return false;
    const quote = evidence.trim();
    return buildEvidenceView(value, settings).publicSources.some(source => source.includes(quote));
}
