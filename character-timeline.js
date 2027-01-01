import { characterExperiences } from './character-events.js';
import { formatGrowthTimeline } from './character-memory.js';
import { getStateLedgerCursor } from './memory-engine.js';
import { getArchiveReadView } from './live-archive.js';

// Old imports can include source labels in the summary itself. Clean only the
// displayed copy. A story date like 第三天 or an event like 第二轮谈判 is meaningful.
const turn = /第\s*[\d０-９一二三四五六七八九十百千万零〇两]+(?:\s*[-–—~～至到]\s*第?\s*[\d０-９一二三四五六七八九十百千万零〇两]+)?\s*轮|[\d０-９]+(?:\s*[-–—~～至到]\s*[\d０-９]+)?\s*轮|\bR\d+(?:\s*[-–—~～→]\s*R?\d+)?\b/giu;
const citation = new RegExp(String.raw`(?:来源于?|来自|出自)\s*[:：]?\s*(?:${turn.source})|(?:${turn.source})(?=$|[\s·，,:：。；;】）)\]])`, 'giu');

export function characterSummary(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/(?:^|[\s·，,；;（(【\[]|(?<=[。！？]))(?:原文(?:引用|摘录)?|原话|引文|证据)\s*[:：].*$/su, '')
        .replace(citation, '')
        .replace(/(?:【\s*】|\[\s*\]|（\s*）|\(\s*\))/gu, '')
        .replace(/^[\s·，,：:]+|[\s·，,：:]+$/gu, '');
}

function text(value) {
    return characterSummary(value).replace(/<chapter\b[^>]*>[\s\S]*?<\/chapter\s*>/giu, '').replace(/<[^>]*>/gu, '')
        .replace(/第\s*[\d０-９一二三四五六七八九十百千万零〇两]+\s*(?:回合|章|幕|回|卷|节)(?=$|[\s·，,:：。】）\]])/gu, '')
        .replace(turn, '')
        .replace(/(?:【\s*】|\[\s*\]|（\s*）|\(\s*\))/gu, '')
        .replace(/^[\s·，,：:]+|[\s·，,：:]+$/gu, '').trim();
}

export function characterStamp(value) {
    const label = text(value);
    return /^(?:(?:时间|地点|位置)?(?:未记(?:录)?|不详|未知)|未知(?:时间|地点|位置)|无)$/u.test(label) ? '' : label;
}

const compact = value => text(value).normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');

// Older saves lack experienceId. A shared timestamp alone cannot identify an event.
function findExperience(rows, point) {
    if (point.experienceId) return rows.find(row => row.id === point.experienceId);
    if (!point.sourceRound) return;
    const descriptions = new Set([compact(point.trigger), compact(point.state)].filter(Boolean));
    const matches = rows.filter(row => row.n === point.sourceRound && descriptions.has(compact(row.body)));
    if (matches.length === 1) return matches[0];
}

/** Only the selected person's experience ledger and enduring growth belong on this timeline. */
export function characterTimeline(planning, name) {
    const chars = planning?.stateLedger?.characters;
    if (!chars || !name?.trim?.() || !Object.hasOwn(chars, name)) return [];
    const { endMessageId, round } = getStateLedgerCursor(planning);
    const archive = getArchiveReadView(planning, endMessageId < 0 ? Infinity : endMessageId, { includeLegacyNarrative: true });
    const info = chars[name];
    const known = row => !round || !(row.sourceRound > round);
    const experiences = characterExperiences(info, archive, name, chars).filter(known).reverse().map(event => ({
        id: event.id, n: event.sourceRound || 0, category: '经历', badge: '经历', title: '',
        time: characterStamp(event.time), place: characterStamp(event.place), body: text(event.body), meta: '',
    })).filter(row => row.body);
    const rows = [...experiences];
    for (const growth of formatGrowthTimeline(info, chars, { includeRecords: true })) {
        const { point } = growth;
        if (!known(point) || point.phase === 'tentative' || !(point.turningPoint || point.phase === 'stable'
            || (point.before && point.before !== point.state))) continue;
        const state = text(growth.state), before = text(growth.before);
        if (!state) continue;
        const shift = before ? before + ' → ' + state : state;
        const event = findExperience(experiences, point);
        if (event) {
            event.categories = ['经历', '成长'];
            event.badge = '经历 · 成长';
            if (compact(event.body) !== compact(shift)) {
                event.meta = [...new Set([event.meta, shift].filter(Boolean))].join(' · ');
            }
            continue;
        }
        const trigger = text(growth.trigger);
        rows.push({ n: point.sourceRound || 0, category: '成长', badge: '成长', title: text(growth.label),
            body: shift, meta: trigger && trigger !== state ? '契机　' + trigger : '',
            time: characterStamp(point.time), place: characterStamp(point.place) });
    }
    return rows.sort((a, b) => b.n - a.n);
}
