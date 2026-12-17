import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import * as current from "../memory-engine.js";
import { buildChatHistoryReplacement } from "../history-builder.js";
import { buildPlaceAtlas } from "../place-memory.js";
import { narrativeGroups } from "../narrative-memory.js";
import { buildRelationshipIndex } from "../relationship-memory.js";
import { worldStoryRecords } from "../world-story.js";

const DEFAULT_ROUNDS = [200, 1000, 5000, 10000];
const DEFAULT_SCENARIOS = ["archive", "retrieval", "scale", "live-state"];
const SCENARIOS = new Set(DEFAULT_SCENARIOS);
const GRAPH_NOTE_EVERY = 100;
const SYNTHETIC_VECTOR_LIMIT = 500;
const SYNTHETIC_VECTOR_DIMENSIONS = 16;
const VECTOR_SCOPE = "raw-v1:0000000000000000";
const QUERY = "旧渡口的南岸保管记录";

function usage() {
    return [
        "Usage: node tools/benchmark-memory.mjs [options]",
        "  --rounds <list>       Round counts, e.g. 10k,50k (default: 200,1k,5k,10k; max: 50k)",
        "  --scenarios <list>    archive,retrieval,scale,live-state (default: all)",
        "  --only <list>         Alias for --scenarios",
        "  --compare-head        Compare archive timings with the current Git HEAD",
        "  --help                Show this help",
        "All records and vector metadata are synthetic; retrieval disables embedding/API requests.",
    ].join("\n");
}

function optionValue(args, index, name) {
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${name} requires a value.\n${usage()}`);
    return [value, index + 1];
}

function parseCount(value) {
    const match = String(value).trim().match(/^(\d+)(k)?$/i);
    if (!match) throw new Error(`Invalid round count: ${value}`);
    const count = Number(match[1]) * (match[2] ? 1000 : 1);
    if (!Number.isSafeInteger(count) || count < 1 || count > 50000) {
        throw new Error(`Round count must be between 1 and 50k: ${value}`);
    }
    return count;
}

function parseList(value, parseItem, optionName) {
    const items = String(value).split(",").map(item => item.trim()).filter(Boolean);
    if (!items.length) throw new Error(`${optionName} cannot be empty.`);
    const parsed = [...new Set(items.map(parseItem))];
    return parsed;
}

function parseArgs(args) {
    const options = { rounds: DEFAULT_ROUNDS, scenarios: DEFAULT_SCENARIOS, compareHead: false };
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === "--help" || arg === "-h") return { help: true };
        if (arg === "--compare-head") { options.compareHead = true; continue; }
        const equals = arg.match(/^(--rounds|--scenarios|--only)=(.*)$/);
        const name = equals?.[1] || arg;
        let value;
        if (equals) value = equals[2];
        else if (["--rounds", "--scenarios", "--only"].includes(name)) [value, index] = optionValue(args, index, name);
        else throw new Error(`Unknown option: ${arg}\n${usage()}`);

        if (name === "--rounds") {
            options.rounds = parseList(value, parseCount, name).sort((a, b) => a - b);
        } else {
            const scenarios = parseList(value, item => item, name);
            const unknown = scenarios.filter(item => !SCENARIOS.has(item));
            if (unknown.length) throw new Error(`Unknown scenario(s): ${unknown.join(", ")}\n${usage()}`);
            options.scenarios = scenarios;
        }
    }
    return options;
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
    console.log(usage());
    process.exit(0);
}

// Run with --compare-head for a read-only comparison against the current Git HEAD.
const baseline = options.compareHead
    ? await import("data:text/javascript;base64," + Buffer.from(execFileSync("git", ["show", "HEAD:memory-engine.js"], { cwd: new URL("../", import.meta.url), maxBuffer: 2_000_000 })).toString("base64"))
    : null;

function fixture(api, count, { includeChat = true } = {}) {
    const memory = api.createEmptyMemoryData();
    const chat = includeChat ? [] : null;
    for (let round = 1; round <= count; round++) {
        if (chat) {
            chat.push({ is_user: true, mes: "旅人向守卫询问约定和铜钥匙的下落。".repeat(20) });
            chat.push({ is_user: false, mes: "守卫说明线索，两人约好在码头见面。".repeat(30) });
        }
        const notes = round % GRAPH_NOTE_EVERY === 0 ? syntheticNotes(round) : {};
        memory.archivePool.push({
            id: "l0_" + round,
            level: 0,
            roundRange: String(round),
            startMessageId: round * 2 - 2,
            endMessageId: round * 2 - 1,
            text: round === GRAPH_NOTE_EVERY ? "清晨，旅人记录旧渡口的南岸保管情况。" : "清晨，旅人到城门归还铜钥匙，守卫说次日可在码头见面。",
            keywords: ["守卫", "铜钥匙"],
            ...(round % 20 === 1
                ? { postStateSnapshot: { time: "清晨", characters: {}, todosAndPromises: [] } }
                : { postStateDelta: { t: "o", v: {} } }),
            ...notes,
        });
    }
    memory.levels[0] = memory.archivePool.slice(-6);
    // Disjoint phase coverage models a real long archive, rather than repeating rounds at every level.
    const phaseEnd = Math.max(0, count - 6);
    let phaseStart = 1;
    for (const [level, desiredWidth] of [[3, Math.max(0, phaseEnd - 100)], [2, 75], [1, 25]]) {
        const end = Math.min(phaseEnd, phaseStart + desiredWidth - 1);
        memory.levels[level] = end >= phaseStart
            ? [{ id: "L" + level, level, roundRange: phaseStart + "-" + end, text: "旅人与守卫在城中收集线索，约定在码头交还铜钥匙。".repeat(10) }]
            : [];
        phaseStart = end + 1;
    }
    memory.lastProcessedMessageId = count * 2 - 1;
    memory.lastProcessedRound = count;
    return { memory, chat };
}

function syntheticNotes(round) {
    const slot = round / GRAPH_NOTE_EVERY;
    const place = slot === 1 ? "旧渡口" : `地点-${slot}`;
    const evidence = `第${round}轮，沈舟在${place}确认铜钥匙由守卫保管。`;
    return {
        placeNotes: [{ name: place, region: "南岸", aliases: slot === 1 ? ["老渡头"] : [], people: ["沈舟"],
            kind: "event", thread: "", evidence, visibility: "public" }],
        narrativeNotes: [{ kind: "clue", name: `铜钥匙-${slot}`, topic: `去向-${slot}`, state: "守卫保管", status: "active",
            people: ["沈舟"], places: [place], tags: ["铜钥匙"], evidence, visibility: "public" }],
        relationNotes: [{ from: "沈舟", to: "守卫", fromKey: "沈舟", toKey: "守卫", kind: "promise",
            topic: `交还铜钥匙-${slot}`, status: "active", visibility: "public", knownBy: ["沈舟", "守卫"], evidence }],
        worldNotes: [{ id: `thread-${slot}`, actor: "守卫", thread: `铜钥匙线索-${slot}`, activity: "核对线索",
            location: place, time: `第${round}天`, stage: "active", kind: "proposed", impact: "routine",
            visibility: "observable", observable: "守卫公开核对铜钥匙线索。", evidence, decision: "accepted" }],
    };
}

function liveFixture(count) {
    const { memory, chat } = fixture(current, count);
    const inventory = Array.from({ length: 250 }, (_, i) => "随身道具" + (i + 1));
    const locks = Array.from({ length: 180 }, (_, i) => "饰品" + (i + 1) + "（已摘下）");
    memory.stateLedger = { time: "清晨", characters: { 旅人: { inventory, removedItemsLock: locks } }, todosAndPromises: [] };
    const processed = { message: memory.lastProcessedMessageId, round: memory.lastProcessedRound };
    memory.lastProcessedMessageId = -1;
    memory.lastProcessedRound = 0;
    current.ensureLiveStateStorage(memory);
    for (let round = 1; round <= count; round++) {
        // Common scalar updates; periodically rewrite one item to exercise array-valued deltas.
        const traveler = memory.stateLedger.characters.旅人;
        const next = { ...memory.stateLedger, characters: { 旅人: {
            ...traveler, location: "营地" + round,
            inventory: round % 10 === 0 ? [...inventory.slice(0, -1), inventory.at(-1) + "（放于口袋" + round + "）"] : traveler.inventory,
        } } };
        current.recordStateLedger(memory, { endMessageId: round * 2 - 1, roundNumber: round }, next);
    }
    memory.lastProcessedMessageId = processed.message;
    memory.lastProcessedRound = processed.round;
    return { memory, chat, inventoryCount: inventory.length, lockCount: locks.length };
}

function timingStats(times) {
    const sorted = [...times].sort((a, b) => a - b);
    const percentile = fraction => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
    return {
        p50Ms: +percentile(0.5).toFixed(3),
        p95Ms: +percentile(0.95).toFixed(3),
        samples: sorted.length,
    };
}

function measure(callback, { samples, warmups }) {
    for (let i = 0; i < warmups; i++) callback();
    const times = [];
    for (let i = 0; i < samples; i++) {
        const started = performance.now();
        callback();
        times.push(performance.now() - started);
    }
    return timingStats(times);
}

async function measureAsync(callback, { samples, warmups, prepare = () => undefined }) {
    for (let i = 0; i < warmups; i++) await callback(prepare());
    const times = [];
    for (let i = 0; i < samples; i++) {
        const input = prepare();
        const started = performance.now();
        await callback(input);
        times.push(performance.now() - started);
    }
    return timingStats(times);
}

function samplePlan(rounds) {
    return rounds >= 50000 ? { samples: 5, warmups: 1 }
        : rounds >= 10000 ? { samples: 7, warmups: 1 }
            : { samples: 9, warmups: 2 };
}

function summarizeIndexes(archive) {
    const placeIndex = buildPlaceAtlas(archive);
    const narrativeIndex = narrativeGroups(archive);
    const relationshipIndex = buildRelationshipIndex(archive);
    const worldIndex = worldStoryRecords(archive);
    return {
        sourceNotes: {
            place: archive.reduce((sum, item) => sum + (item.placeNotes?.length || 0), 0),
            narrative: archive.reduce((sum, item) => sum + (item.narrativeNotes?.length || 0), 0),
            relationship: archive.reduce((sum, item) => sum + (item.relationNotes?.length || 0), 0),
            world: archive.reduce((sum, item) => sum + (item.worldNotes?.length || 0), 0),
        },
        place: { places: placeIndex.places.length, terms: placeIndex.terms.size,
            records: placeIndex.places.reduce((sum, place) => sum + place.records.length, 0) },
        narrative: { groups: narrativeIndex.length,
            records: narrativeIndex.reduce((sum, group) => sum + group.records.length, 0) },
        relationship: { people: relationshipIndex.people.size, edges: relationshipIndex.edges.size,
            records: [...relationshipIndex.edges.values()].reduce((sum, edge) => sum + edge.history.length, 0) },
        world: { records: worldIndex.length },
    };
}

function syntheticVectorMetadataSize(rounds) {
    const entries = rounds * 2;
    let bytes = 2; // []
    for (let index = 0; index < entries; index++) {
        const entry = { index, sig: `raw-v2:${48 + index % 32}:${index.toString(16).padStart(16, "0")}`,
            startOffset: 0, endOffset: 80, scope: VECTOR_SCOPE };
        if (index < SYNTHETIC_VECTOR_LIMIT) {
            entry.embedding = Array.from({ length: SYNTHETIC_VECTOR_DIMENSIONS }, (_, dimension) =>
                +((((index + 1) * (dimension + 3)) % 97) / 97).toFixed(6));
            entry.model = "synthetic-16d";
            entry.dim = SYNTHETIC_VECTOR_DIMENSIONS;
        }
        bytes += Buffer.byteLength(JSON.stringify(entry)) + (index ? 1 : 0);
    }
    return { entries, embeddedEntries: Math.min(entries, SYNTHETIC_VECTOR_LIMIT),
        placeholderEntries: Math.max(0, entries - SYNTHETIC_VECTOR_LIMIT), dimensions: SYNTHETIC_VECTOR_DIMENSIONS,
        embeddedEntryLimit: SYNTHETIC_VECTOR_LIMIT, serializedBytes: bytes };
}

function reportScale(rounds) {
    const { memory } = fixture(current, rounds, { includeChat: false });
    const archive = memory.archivePool;
    console.log(JSON.stringify({ variant: "working", scenario: "scale", source: "synthetic",
        rounds, archiveEntries: archive.length, serializedArchiveBytes: Buffer.byteLength(JSON.stringify(archive)),
        indexes: summarizeIndexes(archive), vectorMetadata: syntheticVectorMetadataSize(rounds) }));
}

function coldMemory(memory) {
    const archivePool = memory.archivePool.map(entry => ({ ...entry }));
    return { ...memory, archivePool, levels: { ...memory.levels, 0: archivePool.slice(-6) } };
}

async function reportRetrieval(rounds) {
    const { memory } = fixture(current, rounds, { includeChat: false });
    const settings = { ...current.DEFAULT_SETTINGS, enableRetrieval: true, vectorRawMemory: false, useEmbeddingApi: false };
    const plan = samplePlan(rounds);
    const optionsForRun = { skipNormalize: true };
    const retrieval = async input => {
        const hits = await current.retrieveRelevantArchivedMemories(settings, input, QUERY, optionsForRun);
        assert.ok(hits.length, "synthetic lexical retrieval should produce at least one hit");
        return hits;
    };
    await retrieval(memory); // Prime the working archive's derived indexes and token cache.
    const cold = await measureAsync(retrieval, { samples: plan.samples, warmups: 0, prepare: () => coldMemory(memory) });
    const hot = await measureAsync(retrieval, { samples: plan.samples, warmups: plan.warmups, prepare: () => memory });
    console.log(JSON.stringify({ variant: "working", scenario: "retrieval", source: "synthetic",
        rounds, query: QUERY, coldCache: "fresh archive entries and owner per sample", cold, hot,
        apiRequests: 0, vectorRetrieval: false }));
}

for (const count of options.rounds) {
    const plan = samplePlan(count);
    if (options.scenarios.includes("scale")) reportScale(count);

    if (options.scenarios.includes("archive")) {
        for (const [name, api] of [["HEAD", baseline], ["working", current]]) {
            if (!api) continue;
            const { memory, chat } = fixture(api, count);
            api.normalizeMemoryData(memory);
            const report = { variant: name, scenario: "archive", rounds: count,
                normalize: measure(() => api.normalizeMemoryData(memory), plan),
                prompt: measure(() => api.buildInjectedMemoryPrompt(memory), plan),
                fingerprint: measure(() => api.buildChatMessageFingerprint(chat), plan) };
            if (name === "working") {
                const core = chat.map((message, index) => ({ ...message, index }));
                report.localSend = measure(() => {
                    api.normalizeMemoryData(memory);
                    api.buildChatMessageFingerprint(chat);
                    const roundIndex = api.buildRoundMessageIndex(chat);
                    buildChatHistoryReplacement(memory, chat, core, api.DEFAULT_SETTINGS, [], "", { roundIndex });
                }, plan);
            }
            console.log(JSON.stringify(report));
        }
    }

    if (options.scenarios.includes("retrieval")) await reportRetrieval(count);

    if (options.scenarios.includes("live-state")) {
        const { memory, chat, inventoryCount, lockCount } = liveFixture(count);
        const serialized = JSON.stringify(memory);
        const loaded = current.normalizeMemoryData(JSON.parse(serialized));
        const lastHistoricalMessage = (count - 1) * 2 - 1;
        const historical = current.getStateLedgerAtMessage(loaded, lastHistoricalMessage);
        assert.equal(historical.round, count - 1);
        assert.equal(historical.ledger.characters.旅人.inventory.length, inventoryCount);
        assert.equal(historical.ledger.characters.旅人.removedItemsLock.length, lockCount);
        const core = chat.map((message, index) => ({ ...message, index }));
        const settings = { ...current.DEFAULT_SETTINGS, stateUpdateMode: "main_response" };
        console.log(JSON.stringify({
            variant: "working", scenario: "live-state", rounds: count, stateEntries: loaded.stateSync.entries.length,
            inventoryCount, lockCount, serializedBytes: Buffer.byteLength(serialized),
            reload: measure(() => current.normalizeMemoryData(JSON.parse(serialized)), plan),
            normalize: measure(() => current.normalizeMemoryData(loaded), plan),
            historicalState: measure(() => current.getStateLedgerAtMessage(loaded, lastHistoricalMessage), plan),
            localContinue: measure(() => {
                current.normalizeMemoryData(loaded);
                const roundIndex = current.buildRoundMessageIndex(chat);
                buildChatHistoryReplacement(loaded, chat, core, settings, [], "", { roundIndex, generationType: "continue" });
            }, plan),
        }));
    }
}
