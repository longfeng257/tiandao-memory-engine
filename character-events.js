import { characterNameIndex } from './character-memory.js';
import { buildEvidenceView } from './evidence-view.js';
import { stateHasEvidence } from './narrative-memory.js';

const MAX_EVENTS = 12;
export const CHARACTER_EVENT_RULE = [
    '根 JSON 另加 characterEvents 数组，按发生顺序只写本段对人物本人有实际意义的新经历。没有就返回 []，不为每人、每轮凑数，最多 ' + MAX_EVENTS + ' 项。',
    '{"name":"正文中的人物原名","category":"经历","title":"事件短名","body":"当事人亲历了什么或与谁发生了什么","change":"原文明确的实际改变或结果","evidence":"同一条消息中的连续原文短引","time":"剧情时间","place":"事发地点","scope":"明确知情范围"}',
    'category 只选经历（本人有意义的发现或亲历）、往来（与他人发生的实质转折）、成长（本人能力或认知等实际变化）、剧情（对本人产生明确后果）。同一人的同一事件只写一次，合并过程与结果。',
    '普通寒暄、日常起居、行踪、称呼、数值波动、例行待办、仅在场或旁观当地事件，均不能单独入选。只写已经发生并有结果的事，计划、推测、传闻不能当成结果。',
    'title 限60字，body 限160字，change 限120字。change 逐字摘取有实质意义的结果短语，不重复 body。evidence 限300字，须同时包含主人姓名、事情和结果，无法核实就跳过。',
    'time、place、scope 可省略，只摘取原文明示内容。scope 必须在引文中，不从在场者或涉及人物推断知情。每项只归本人，私密经历不得写入公共摘要或其他人物记录。不要写轮号、章名、天气占位或状态栏内容，勿返回 ownerEntityId、offset。',
].join('\n');

const categories = new Set(['经历', '往来', '成长', '剧情']);
const limits = { name: 200, title: 60, body: 160, change: 120, evidence: 300, time: 100, place: 200, scope: 120 };
const optional = new Set(['time', 'place', 'scope']);
const fold = text => text.trim().normalize('NFKC').toLowerCase();
const compact = text => fold(text).replace(/[\p{P}\s]/gu, '');
const marker = /(?:第\s*[\d一二三四五六七八九十百千万零〇两]+\s*(?:回合|章|幕|回|卷|节|轮)|\d+\s*轮|\bR\d+\b)/iu;
const validText = (value, limit) => typeof value === 'string' && value.length <= limit && Boolean(value.trim())
    && !/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value) && !marker.test(value.normalize('NFKC'));
const validId = value => validText(value, 200) && !/^(?:__proto__|prototype|constructor)$/iu.test(fold(value));

// Remove non-story regions before selecting content tags. Keep a boundary so that
// text on either side of a hidden block cannot be quoted as one continuous line.
const hidden = /^(?:think|thinking|reasoning|chapter|suwei_state|status|status[_-]?bar|script|style|template|iframe|code|pre)$/i;
function storyText(raw) {
    const pieces = [];
    let cursor = 0, block = '', depth = 0;
    for (const match of raw.matchAll(/<!--[\s\S]*?(?:-->|$)|<\/?([\w:-]+)\b[^<>]{0,2048}>/gu)) {
        const tag = match[1]?.toLowerCase(), closing = match[0][1] === '/';
        const end = match.index + match[0].length;
        if (block) {
            if (tag !== block) continue;
            if (closing && --depth === 0) { block = ''; cursor = end; }
            else if (!closing && !match[0].endsWith('/>')) depth++;
            continue;
        }
        if (closing && /^(?:think|thinking|reasoning)$/i.test(tag)) {
            pieces.length = 0;
            cursor = end;
            continue;
        }
        const status = tag === 'details' && (/\bdata-suwei-state\b/i.test(match[0])
            || /^\s*<summary\b[^>]*>[^<]*(?:状态栏|状态面板|人物状态|角色状态)/iu.test(raw.slice(end, end + 512)));
        if (closing || (tag && !hidden.test(tag) && !status)) continue;
        pieces.push(raw.slice(cursor, match.index), '\n');
        cursor = end;
        if (tag && !match[0].endsWith('/>')) { block = tag; depth = 1; }
    }
    if (!block) pieces.push(raw.slice(cursor));
    return pieces.join('').replace(/【状态栏】[\s\S]*?(?:【\/状态栏】|$)/gu, '\n');
}

function messages(rounds, settings) {
    if (!Array.isArray(rounds)) return [];
    return rounds.flatMap(row => {
        if (!Array.isArray(row?.sources)) return [];
        const sources = row.sources.filter(value => typeof value === 'string').map(storyText);
        const view = buildEvidenceView(sources, settings);
        // Selecting a content tag must not turn its attributes into story text.
        // Also check the original boundaries in case a custom strip rule joined two fragments.
        return view.sources.map((text, index) => ({ text: text.replace(/<[^<>]*>/gu, '\n'),
            original: sources[index], publicText: view.publicSources[index], round: row.round }));
    });
}

function normalizeEvent(raw, context) {
    if (!raw || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)) || !categories.has(raw.category)
        || Object.keys(raw).some(key => !Object.hasOwn(limits, key) && !['category', 'ownerEntityId', 'offset'].includes(key))) return null;
    const event = { category: raw.category };
    for (const [key, limit] of Object.entries(limits)) {
        const value = raw[key];
        if (optional.has(key) && (value === undefined || value === '')) continue;
        if (!validText(value, limit)) return null;
        event[key] = value.trim();
    }
    const { name, body, change, evidence } = event;
    const action = body.replaceAll(name, '').trim(), result = change.replaceAll(name, '').trim();
    if (!validId(name) || !evidence.includes(name) || !compact(action) || !/\p{L}/u.test(result)
        || compact(action) === compact(result) || !evidence.includes(change) || (event.scope && !evidence.includes(event.scope))) return null;
    if (!context) {
        if (raw.ownerEntityId !== undefined) {
            if (!validId(raw.ownerEntityId)) return null;
            event.ownerEntityId = raw.ownerEntityId.trim();
        }
        if (raw.offset !== undefined) {
            if (!Number.isSafeInteger(raw.offset) || raw.offset < 0) return null;
            event.offset = raw.offset;
        }
        return event;
    }
    const owner = context.names.get(fold(name));
    if (!validId(owner) || (context.revalidate && raw.ownerEntityId && raw.ownerEntityId !== owner)) return null;
    const matches = context.messages.filter(source => source.text.includes(evidence) && source.original.includes(evidence));
    if (!matches.length) return null;
    if ((!evidence.includes(body) && !stateHasEvidence(action, evidence, name))
        || !stateHasEvidence(change, evidence, name)) return null;
    event.ownerEntityId = owner;
    const first = context.first, round = matches[0].round;
    if (Number.isSafeInteger(first) && first > 0 && Number.isSafeInteger(round) && round >= first
        && matches.every(source => source.round === round)) event.offset = round - first;
    for (const key of ['time', 'place']) {
        if (event[key] && !matches.every(source => source.text.includes(event[key]))) delete event[key];
    }
    if (event.scope && /^(?:公开|众所周知|所有人知晓)/u.test(event.scope) && !matches.every(source => source.publicText.includes(evidence))) delete event.scope;
    return event;
}

/** Character-only L0 records. A rejected optional item never invalidates a paid summary. */
export function normalizeCharacterEvents(value, { strict = false, characters, rounds, startRound, settings, fromModel = false, revalidate = false } = {}) {
    const invalid = () => { if (strict) throw Error('人物经历 characterEvents 格式或原文依据无效'); };
    if (!Array.isArray(value) || value.length > MAX_EVENTS) { invalid(); return []; }
    if (!value.length) return [];
    const context = fromModel ? { names: characterNameIndex(characters), first: startRound ?? rounds?.[0]?.round,
        revalidate, messages: messages(rounds, settings) } : null;
    const result = [], seen = new Set();
    for (const raw of value) {
        const event = normalizeEvent(raw, context);
        if (!event) { invalid(); continue; }
        const id = JSON.stringify([fold(event.ownerEntityId || event.name), event.offset, compact(event.evidence), compact(event.change)]);
        if (seen.has(id)) continue;
        seen.add(id);
        result.push(event);
    }
    return result;
}
