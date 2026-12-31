import { characterExperiences } from './character-events.js';
import { formatGrowthTimeline } from './character-memory.js';
import { getStateLedgerCursor } from './memory-engine.js';
import { getArchiveReadView } from './live-archive.js';

// Preserve dates such as 第三天 while stripping imported section and turn markers.
function text(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/<chapter\b[^>]*>[\s\S]*?<\/chapter\s*>/giu, '').replace(/<[^>]*>/gu, '')
        .replace(/第\s*[\d０-９一二三四五六七八九十百千万零〇两]+\s*(?:回合|章|幕|回|卷|节)(?=$|[\s·，,:：。】）\]])/gu, '')
        .replace(/第\s*[\d０-９一二三四五六七八九十百千万零〇两]+(?:\s*[-–—~～至到]\s*第?\s*[\d０-９一二三四五六七八九十百千万零〇两]+)?\s*轮/gu, '')
        .replace(/[\d０-９]+(?:\s*[-–—~～至到]\s*[\d０-９]+)?\s*轮/gu, '')
        .replace(/\bR\d+(?:\s*[-–—~～→]\s*R?\d+)?\b/giu, '')
        .replace(/(?:【\s*】|\[\s*\]|（\s*）|\(\s*\))/gu, '')
        .replace(/^[\s·，,：:]+|[\s·，,：:]+$/gu, '').trim();
}

function stamp(value) {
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
        time: stamp(event.time), place: stamp(event.place), body: text(event.body), meta: '',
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
            time: stamp(point.time), place: stamp(point.place) });
    }
    return rows.sort((a, b) => b.n - a.n);
}
