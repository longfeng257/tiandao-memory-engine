import { characterExperiences } from './character-events.js';
import { formatGrowthTimeline } from './character-memory.js';
import { getStateLedgerCursor } from './memory-engine.js';
import { getArchiveReadView } from './live-archive.js';
import { archiveRecordKey, growthRecord } from './archive-records.js';

import { characterDetailText as text, characterStamp } from './character-details.js';
export { characterSummary, characterStamp } from './character-details.js';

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
export function characterTimeline(planning, name, scope) {
    const chars = planning?.stateLedger?.characters;
    if (!chars || !name?.trim?.() || !Object.hasOwn(chars, name)) return [];
    const { endMessageId, round } = getStateLedgerCursor(planning);
    const archive = getArchiveReadView(planning, endMessageId < 0 ? Infinity : endMessageId, { includeLegacyNarrative: true });
    const info = chars[name];
    const known = row => !round || !(row.sourceRound > round);
    const experiences = characterExperiences(info, archive, name, chars).filter(known).reverse().map(event => ({
        ...(scope ? { links: [['经历', archiveRecordKey(scope, 'experiences', { sourceId: name, note: event })]] } : {}),
        id: event.id, n: event.sourceRound || 0, category: '经历', badge: '经历', title: '',
        time: characterStamp(event.time), place: characterStamp(event.place), body: text(event.body), meta: '',
    })).filter(row => row.body);
    const rows = [...experiences];
    for (const growth of formatGrowthTimeline(info, chars, { includeRecords: true })) {
        const { point } = growth;
        if (!known(point) || !growth.onTimeline) continue;
        const state = text(growth.state), before = text(growth.before);
        if (!state) continue;
        const shift = before ? before + ' → ' + state : state;
        const event = findExperience(experiences, point);
        const link = scope && ['成长', archiveRecordKey(scope, 'growth', growthRecord(name, growth.entry, point))];
        if (event) {
            if (link) event.links.push(link);
            event.categories = ['经历', '成长'];
            event.badge = '经历 · 成长';
            if (compact(event.body) !== compact(shift)) {
                event.meta = [...new Set([event.meta, shift].filter(Boolean))].join(' · ');
            }
            continue;
        }
        const trigger = text(growth.trigger);
        rows.push({ ...(link ? { links: [link] } : {}), n: point.sourceRound || 0, category: '成长', badge: '成长', title: text(growth.label),
            body: shift, meta: trigger && trigger !== state ? '契机　' + trigger : '',
            time: characterStamp(point.time), place: characterStamp(point.place) });
    }
    return rows.sort((a, b) => b.n - a.n);
}
