import { performance } from 'node:perf_hooks';
import { buildPlaceAtlas } from '../place-memory.js';
import { buildRelationshipIndex } from '../relationship-memory.js';
import { worldStoryRecords, currentWorldThreads } from '../world-story.js';

const count = Number(process.argv[2] || 2000);
if (!Number.isSafeInteger(count) || count < 1 || count > 50000) throw new Error('Usage: node tools/benchmark-memory-views.mjs [1..50000]');
const archive = Array.from({ length: count }, (_, index) => {
    const round = index + 1, endMessageId = round * 2 - 1;
    const id = `thread-${index % 100}`;
    return {
        id: `L0_${round}`, level: 0, roundRange: String(round), startMessageId: endMessageId - 1, endMessageId,
        placeNotes: [{ name: `地点-${index % 250}`, region: `区域-${index % 20}`, aliases: [], people: [`人物-${index % 80}`],
            kind: 'seen', evidence: `第${round}轮在此见面。`, visibility: 'public' }],
        relationNotes: [{ from: `人物-${index % 80}`, to: `人物-${(index + 1) % 80}`, fromKey: `人物-${index % 80}`,
            toKey: `人物-${(index + 1) % 80}`, kind: 'bond', topic: `事项-${index % 50}`, status: 'active', visibility: 'public',
            knownBy: [`人物-${index % 80}`, `人物-${(index + 1) % 80}`], evidence: `第${round}轮共同办事。` }],
        worldNotes: [{ id, actor: `人物-${index % 80}`, thread: `支线-${index % 100}`, activity: `推进-${round}`, location: `区域-${index % 20}`,
            time: `第${round}日`, stage: 'ongoing', kind: 'observed', impact: 'routine', visibility: 'observable', observable: `公开进度-${round}`,
            evidence: `第${round}日出现进展。`, decision: 'accepted' }],
    };
});

function measure(label, fn) {
    fn(); // warm-up
    const samples = [];
    for (let i = 0; i < 5; i++) {
        const start = performance.now();
        const result = fn();
        samples.push(performance.now() - start);
        if (!result) throw new Error(`${label} produced no result`);
    }
    samples.sort((a, b) => a - b);
    return `${label}: ${samples[2].toFixed(2)} ms median (5 runs)`;
}

console.log(`Synthetic archive: ${count.toLocaleString()} L0 entries; timings are local diagnostics, not pass/fail thresholds.`);
console.log(measure('buildPlaceAtlas', () => buildPlaceAtlas(archive)));
console.log(measure('buildRelationshipIndex', () => buildRelationshipIndex(archive, {}, { includeGrowth: true })));
console.log(measure('worldStoryRecords + currentWorldThreads', () => currentWorldThreads(worldStoryRecords(archive))));
