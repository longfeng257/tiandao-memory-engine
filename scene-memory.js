import { characterDisplayName, isGenericCharacterAlias } from './character-memory.js';
import { sceneEvidenceText } from './evidence-view.js';
import { normalizePlaceNotes } from './place-memory.js';
import { placeMentions, resolvePlace } from './place-identity.js';
import { knowsRelationship, publicRelationship, RELATION_KINDS } from './relationship-memory.js';
import { compareStoryTime } from './story-clock.js';
import { cachedBuildPlaceAtlas, cachedBuildRelationshipIndex } from './archive-index-cache.js';
import { getArchiveReadView } from './live-archive.js';
import { MAX_PAST_PLACES, normalizeSceneState } from './scene-journeys.js';
import { stripStateUpdateBlocks } from './state-protocol.js';

const list = value => Array.isArray(value) ? value : [];
const fold = value => typeof value === 'string' ? value.trim().normalize('NFKC').toLowerCase() : '';
const label = value => typeof value === 'string' && value.trim() && value.length <= 100 && !/[<>\x00-\x1f]/.test(value);
const usableName = name => label(name) && !isGenericCharacterAlias(name)
    && !/^(?:我|你|他|她|对方|自己|玩家|旁白|系统|user|char|character|__proto__|constructor|prototype)$/i.test(name.trim());
const location = value => label(value) && !/^(?:未知|不明|暂无|无$|未提及|不详)/.test(value.trim());
const publicRecord = item => item && (item.visibility === undefined || item.visibility === 'public');

function register(owners, term, key) {
    const word = fold(term);
    if (!word) return;
    if (!owners.has(word)) owners.set(word, new Set());
    owners.get(word).add(key);
}

function uniqueOwner(owners, term) {
    const ids = owners.get(fold(term));
    return ids?.size === 1 ? ids.values().next().value : undefined;
}

// Reserve even ambiguous spans, so a shared full nickname cannot select a shorter name inside it.
function matches(owners, text) {
    const hits = [], taken = new Uint8Array(text.length);
    const words = [...owners.keys()].filter(word => text.includes(word)).sort((a, b) => b.length - a.length);
    for (const word of words) {
        for (let start = text.indexOf(word); start >= 0; start = text.indexOf(word, start + word.length)) {
            const end = start + word.length;
            if ((/^[a-z0-9_]/.test(word) && /[a-z0-9_]/.test(text[start - 1] || ''))
                || (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(text[end] || ''))
                || taken.subarray(start, end).some(Boolean)) continue;
            taken.fill(1, start, end);
            const key = uniqueOwner(owners, word);
            if (key) hits.push({ key, word, start, end });
        }
    }
    return hits.sort((a, b) => a.start - b.start);
}

function sceneText(value, settings) {
    return typeof value === 'string' ? sceneEvidenceText(value, settings) : '';
}

function sceneArchive(entries, end) {
    return list(entries).filter(entry => publicRecord(entry) && entry.level === 0
        && Number.isSafeInteger(entry.startMessageId) && entry.startMessageId >= 0 && Number.isSafeInteger(entry.endMessageId)
        && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= end
        && (entry.stateMessageId === undefined || (Number.isSafeInteger(entry.stateMessageId) && entry.stateMessageId <= end)));
}

function recentBody(messages, query, end, settings) {
    const rows = list(messages).filter(message => message && !message.is_system && !message.extra?.suwei_history
        && !message.extra?.tool_invocations && !message.extra?.tool_call_id
        && publicRecord(message) && (message.sourceIndex === undefined || (Number.isSafeInteger(message.sourceIndex)
            && message.sourceIndex >= 0 && message.sourceIndex <= end))).slice(-8)
        .map(message => ({ text: sceneText(message.mes, settings), sourceIndex: message.sourceIndex, user: message.is_user }))
        .filter(row => row.text);
    // During continuation the last user line may precede newer narration. Never move it past the reply.
    if (query && !rows.findLast(row => row.user)?.text.endsWith(query)) rows.push({ text: query, sourceIndex: end, user: true });
    return rows;
}

// A report about an arrival is not the arrival itself. Check the same
// qualifier after a name, an unlisted destination and a known place.
const motionQualifier = /[之以]前|[之以]?后(?:再|才会)|的(?:消息|传闻|传言|说法|计划|打算)|了[吗么吧]|[吗么吧](?:\s*$|[?？])/;
const unconfirmedDestination = suffix => suffix.search(motionQualifier) === 0 || /^前(?:\s*$|先|再|就|还|便|要|需|请|别|不要)/.test(suffix);
function unconfirmedMotion(text) {
    const index = text.search(motionQualifier);
    // Someone who returned carrying news did actually return.
    return index >= 0 && !/带来|带回|听到|得知|收到|获悉|转达/.test(text.slice(0, index));
}

// “他们在渡口的朋友” describes the friends. A proposed meeting there
// likewise does not put the travelling party at the destination.
const unconfirmedGroupLocation = (before, after) => /[我他她]们在\s*$/.test(before)
    && (/^\s*的|[吧吗么]\s*$/.test(after) || unconfirmedMotion(after));

function encounter(text, { start, end }, destinations) {
    const before = text.slice(Math.max(0, start - 30), start).split(/[。！？!?\n;]/).at(-1);
    const after = text.slice(end, end + 48).split(/[。！!\n;,]/)[0];
    if (/回忆|想起|提到|谈起|听说|据说|传闻|梦见|曾经|当年|上次|如果|要是|假如|希望|期待|打算|准备|想要|想再|能否|是否|也许|可能|没有|没能|并未|不曾|未曾/.test(before)
        || /^(?:的|没|未|并未|不|会|将|可能|也许|要是)/.test(after) || /[?？]|的话/.test(after)
        || unconfirmedMotion(after)) return false;
    // The named place owns this move. Settling a generic encounter
    // first would insert the camera's location as an intermediate stop.
    const move = after.match(/(?:回到|返回|走进|抵达|来到|离开|走出|告别)了?\s*/);
    if (move && destinations.has(end + move.index + move[0].length)) return false;
    if (/^(?:又|已经|终于|刚刚|再次|重新|突然|也|正|缓缓|从.{1,6}){0,3}(?:离开|离场|走了(?!进来)|走出|告别|离去|离席)/.test(after)) return 'left';
    return /(?:重逢|遇见|遇到|见到|碰见|碰到|看见|迎来|迎面走来|站在面前的(?:人)?是|认出|抱住|叫住)了?$/.test(before)
        || /^(?:又|已经|终于|刚刚|再次|重新|突然|也|正|缓缓|从.{1,6}){0,3}(?:回来|回到|返回|归来|走来|走进|走了进来|推门|进门|进来|出现|现身|抵达|来到|迎面|站在.{0,4}面前|向我|朝我|对我|与我重逢)/.test(after)
        || /^(?:重逢|相逢|见面|碰面|好久不见)/.test(after) || /^,?\s*好久不见/.test(text.slice(end));
}

// The live chain owns its interval, even after L0 backfill. Keep public evidence
// on the same timeline without replaying the same state twice.
function presenceTimeline(archive, sync, end) {
    if (!sync?.base || sync.base.endMessageId > end) return archive;
    const byEnd = new Map();
    for (const entry of [sync.base, ...list(sync.entries)]) {
        if (entry.endMessageId > end) break;
        byEnd.set(entry.endMessageId, { endMessageId: entry.endMessageId, roundRange: String(entry.round),
            postStateSnapshot: entry === sync.base ? entry.ledger : entry.postStateSnapshot,
            postStateDelta: entry.postStateDelta });
    }
    const result = [];
    for (const entry of archive) {
        if (entry.endMessageId < sync.base.endMessageId) { result.push(entry); continue; }
        const state = byEnd.get(entry.endMessageId);
        if (state) {
            byEnd.delete(entry.endMessageId);
            result.push({ ...state, text: entry.text, placeNotes: entry.placeNotes });
        } else result.push({ endMessageId: entry.endMessageId, roundRange: entry.roundRange,
            text: entry.text, placeNotes: entry.placeNotes });
    }
    return result.concat([...byEnd.values()]);
}

// Project only presence flags from keyframes and t:o/v/d deltas. No character prose is replayed.
function presenceChanges(entry, previous) {
    const delta = entry.postStateDelta;
    const chars = delta?.t === 'o' ? delta.v?.characters : null;
    const snapshot = entry.postStateSnapshot || (delta?.t === 'v' ? delta.v : null);
    if (snapshot || chars?.t === 'v') {
        const flags = new Map();
        for (const [name, info] of Object.entries(snapshot ? snapshot.characters || {} : chars.v || {})) {
            if (info && typeof info === 'object') flags.set(name, info.present !== false);
        }
        return flags;
    }
    if (!previous || delta.t !== 'o' || chars?.t === 'd') return null;
    if (!chars) return previous;
    if (chars.t !== 'o') return null;
    for (const [name, change] of Object.entries(chars.v || {})) {
        if (change?.t === 'd') previous.delete(name);
        else if (change?.t === 'v') previous.set(name, change.v?.present !== false);
        else if (change?.t === 'o' && change.v?.present?.t === 'v') previous.set(name, change.v.present.v !== false);
    }
    return previous;
}

function departures(archive, names, candidates, placesAt) {
    const history = new Map();
    let flags = null;
    for (const entry of archive) {
        const state = entry.postStateSnapshot || entry.postStateDelta;
        if (state) flags = presenceChanges(entry, flags);
        const states = new Map();
        for (const [name, present] of state && flags || []) {
            const key = uniqueOwner(names, name);
            if (candidates.has(key)) states.set(key, present);
        }
        for (const note of placesAt(entry)) {
            if (note.kind !== 'left') continue;
            for (const name of note.people) {
                const key = uniqueOwner(names, name);
                if (candidates.has(key) && !states.has(key)) states.set(key, false);
            }
        }
        for (const [key, present] of states) {
            const old = history.get(key);
            if (old?.present === present) continue;
            history.set(key, present ? { present, left: old?.left, returned: entry, confirmed: old?.confirmed }
                : { present, left: entry, confirmed: old?.present === true });
        }
    }
    return history;
}

function publicContext(key, partners, left, archive, names, relationships, placesAt, viewerIds, storyTime) {
    const lines = [];
    const index = relationships();
    for (const edge of index?.edges.values() || []) {
        if (!(edge.from.id === key && partners.has(edge.to.id)) && !(edge.to.id === key && partners.has(edge.from.id))) continue;
        const current = edge.history.findLast(row => compareStoryTime(row.note.time, storyTime) !== 'after');
        const record = edge.history.findLast(row => row.endMessageId <= left.endMessageId && compareStoryTime(row.note.time, storyTime) !== 'after');
        if (!record || !publicRelationship(current) || !publicRelationship(record) || record.note.status !== 'active'
            || !knowsRelationship(index, edge, record, viewerIds) || !knowsRelationship(index, edge, current, viewerIds)
            || edge.kind === 'anniversary') continue;
        const atParting = record.note;
        const label = edge.kind === 'interaction' ? '曾有的相处经历（仅限当时）' : '当时公开' + RELATION_KINDS[edge.kind];
        lines.push(`${label}：${atParting.from} → ${atParting.to} · ${atParting.topic}`);
        if (lines.length >= 2) break;
    }
    const shared = ids => ids.includes(key) && ids.some(id => id !== key && partners.has(id));
    let event, promise;
    for (let i = archive.indexOf(left); i >= 0; i--) {
        const entry = archive[i];
        for (const note of placesAt(entry)) {
            const description = note.event || note.evidence;
            if (description.length > 80 || !shared(note.people.map(name => uniqueOwner(names, name)))) continue;
            if (note.kind === 'event') event ||= description;
            if (note.kind === 'promise' || note.kind === 'resolved') promise ||= description;
        }
        // L0 summaries are public by contract. Quote only a joint action, never the entire archive or a ledger field.
        if (!event && typeof entry.text === 'string') {
            event = entry.text.split(/[。！？；\n]/).find(line => label(line) && line.length <= 80 && /共同|一起|一同|联手|并肩|合力|携手/.test(line)
                && !/私密|秘密|私下|心想|心中|暗自|偷听|密信|未知情/.test(line)
                && shared(matches(names, fold(line)).map(hit => hit.key)));
        }
        if (event && promise) break;
    }
    if (promise) lines.push(`当时约定记录：${promise}`);
    if (event) lines.push(`共同经历：${event}`);
    return lines;
}

function reunionNotes({ archive, sync, names, characters, encounters, partners, relationships, placesAt, end, viewerIds, storyTime }) {
    // A newly archived return can be followed by a pronoun-only reply. Check only the latest
    // one-turn window for an explicit arrival before replaying any older state.
    for (const entry of [...archive, ...list(sync?.entries)]) {
        if (entry.endMessageId > end) continue;
        if (entry.endMessageId < end - 1) continue;
        const scene = entry.postStateSnapshot?.sceneState ?? entry.postStateDelta?.v?.sceneState?.v;
        const round = entry.round ?? entry.stateRound ?? Number(String(entry.roundRange).split('-').at(-1));
        if (scene?.cutRound && scene.cutRound === round) continue;
        const changes = entry.postStateDelta?.v?.characters?.v;
        for (const key of partners) {
            if (encounters.has(key) || characters[key]?.present === false) continue;
            if (changes?.[key]?.v?.present?.v === true || entry.postStateSnapshot?.characters?.[key]?.present === true) {
                encounters.set(key, { text: '', archived: true });
            }
        }
    }
    if (!encounters.size) return [];
    archive = presenceTimeline(archive, sync, end);
    archive.sort((a, b) => a.endMessageId - b.endMessageId);
    const history = departures(archive, names, encounters, placesAt), results = [];
    for (const [key, row] of encounters) {
        const info = characters[key], state = history.get(key), left = state?.left;
        if (!left || (state.present && (info.present === false || end - state.returned.endMessageId > 2))) continue;
        if (!state.present && Number.isInteger(row.sourceIndex) && row.sourceIndex <= left.endMessageId) continue;
        const exit = placesAt(left).find(note => note.kind === 'left' && note.people.some(name => uniqueOwner(names, name) === key));
        if (row.archived && (!state.present || !state.confirmed)) continue;
        if (!state.confirmed && !exit && !(info.lastSeenRound > 0 && info.lastSeenRound < Number(String(left.roundRange).split('-').at(-1)))) continue;
        const short = !/久别|多年|多年后|好久不见|隔年|数月|多年未见|[一二三四五六七八九十\d]+[年月天]后/.test(row.text)
            && (end - left.endMessageId <= 4 || /片刻|一会儿|转眼|几分钟|刚才/.test(row.text));
        const roundRange = String(left.roundRange || '?');
        const lines = [`${characterDisplayName(key, info)} · ${short ? '短时离场后返回' : '重逢'}，上次分别记录在第 ${roundRange} 轮${exit ? `，离开${exit.name}` : ''}。`];
        if (!short) lines.push(...publicContext(key, partners, left, archive, names, relationships, placesAt, viewerIds, storyTime));
        results.push({ key, text: lines.join('\n'), roundRange, endMessageId: left.endMessageId });
        if (results.length >= 3) break;
    }
    return results;
}

// Discover only words already in the bounded body. Keep archive entries by reference and defer
// relationship replay and place evidence validation until an actual hit needs them.
function archiveHints(archive, text, settings, names, locations, terms, characters, end, cacheOwner) {
    const seen = new Map(), placeCache = new Map();
    let topicHit = false, index;
    const noteName = name => {
        if (usableName(name) && text.includes(fold(name))) register(seen, name, name);
    };
    for (const entry of archive) {
        for (const word of list(entry.keywords)) {
            if (label(word) && word.length >= 2 && text.includes(fold(word))) terms.add(word);
        }
        if (settings.placeMemory === true) for (const note of list(entry.placeNotes)) {
            if (note?.visibility !== 'public' || !location(note.name)) continue;
            for (const name of [note.name, ...list(note.aliases)]) {
                if (label(name) && text.includes(fold(name))) register(locations, name, note.name);
            }
            for (const name of list(note.people)) noteName(name);
        }
        if (settings.narrativeMemory === true) for (const note of list(entry.narrativeNotes)) {
            if (note?.visibility !== 'public') continue;
            for (const term of [note.name, note.topic, ...list(note.tags)]) {
                if (label(term) && text.includes(fold(term))) terms.add(term);
            }
        }
        if (settings.relationshipMemory === true) for (const note of list(entry.relationNotes)) {
            if (!note || !publicRelationship({ note, sourceVisibility: entry.visibility })) continue;
            noteName(note.from);
            noteName(note.to);
            if (label(note.topic) && text.includes(fold(note.topic))) topicHit = true;
        }
    }
    for (const [word, owners] of names) if (text.includes(word)) seen.set(word, owners);
    for (const hit of matches(seen, text)) if (!names.has(hit.word)) terms.add(hit.key);
    const relationships = () => {
        if (settings.relationshipMemory !== true) return null;
        return index ||= cachedBuildRelationshipIndex(archive, characters, { generationEnd: end }, cacheOwner);
    };
    const placesAt = entry => {
        if (settings.placeMemory !== true || !entry.placeNotes?.length) return [];
        if (!placeCache.has(entry)) placeCache.set(entry, normalizePlaceNotes(entry.placeNotes));
        return placeCache.get(entry);
    };
    return { relationships, placesAt, topicHit };
}

// With no matching ledger identity, keep a short explicit subject as a search term only.
function lastSpeakerTerms(rows, names, terms) {
    const body = rows.findLast(row => !row.user)?.text;
    if (!body) return;
    const subject = /(?:^|[。！？\n，,])\s*([\p{Script=Han}]{2,4}|[a-zA-Z]{2,24})\s*(?=推门|走进|走来|走了进来|回来了|现身|开口|说道|问道|抬头|点头|朝我|对我)/gu;
    for (const [, name] of body.matchAll(subject)) {
        if (usableName(name) && !/^[我你他她它这那]|^(?:随即|忽然|突然|有人|众人|对方)/.test(name)
            && !names.has(fold(name))) terms.add(name);
    }
}

// A place mentioned in a question, plan or recollection can aid retrieval, but
// only a present ledger location or an actual transition changes delivery scope.
const reported = /听说|听闻|传闻|据说|提到|谈起|说起|回忆|想起|梦见|曾经|当年|上次|昨[天夜日]|从前|那年|如果|假如|假设|倘若|要是|希望|也许|可能|即将|将要|计划|打算|准备|明天|明日|能否|是否|(?:说|问|道)[:：]/;
const negated = /还没|没有|没能|未曾|并未|尚未|不曾|不要|不想|不会|[不没未](?:独自|一个人|单独|一起|一同)/;
const nonAction = before => {
    const clause = before.split(/[,，]/).at(-1);
    return reported.test(before) || negated.test(clause) || /(?:^\s*|未|没|不|先|须|要|在)等/.test(clause);
};
const camera = /(?:镜头|视角|画面)(?:(?:切换|切|转|移)(?:至|向|到|回)|(?:仍|依旧)?留在)\s*$/;

function transition(text, hit, names, focus, user, explicitFocus, departure) {
    const before = text.slice(0, hit.start).split(/[。！？!?;；\n]/).at(-1);
    const after = text.slice(hit.end).split(/[。！!;；\n,]/)[0];
    if (nonAction(before) || /[?？]|的话|再说/.test(after) || /^(?:吗|么|吧)/.test(after)) return;
    if (unconfirmedDestination(after) || unconfirmedGroupLocation(before, after)
        || (hit.unlisted && unconfirmedMotion(hit.label || ''))) return;
    if (camera.test(before)) return { action: 'cut' };
    const trip = before.match(/(?:(?:出发|动身|启程|改道)(?:前往|赶往|去|往)|正?在去|前往|赶往|奔赴|驶向|奔向)了?\s*$/)
        || (/^(?:出发|启程|进发|动身)/.test(after) && before.match(/(?:朝着?|向|往)\s*$/));
    if (trip && (/在去/.test(trip[0]) && !/^的?(?:路上|途中|半路)/.test(after)
        || /^(?:的(?:信|消息|驿报|人|马车|计划|打算)|吗|么|吧|之前|以后|后再)/.test(after))) return;
    // Leave plural pronouns in the subject so “我们在” and “我们抵达”
    // share the party and viewpoint checks.
    const verb = trip || before.match(/(?:离开|走出|告别|撤出|回|回到|返回|来到|走进|抵达|进入|到达|重返|赶到|身处|现在在|正在|站在|留在|留守|留宿|位于|^在|我在|(?<=[我他她]们)在|此刻在|就在)了?\s*$/);
    if (!verb) return;
    if (trip && departure && /^[,，\s]*(?:随后|接着|然后|径直|正|继续|一起|一同)*$/.test(
        text.slice(departure.end, hit.start - verb[0].length))) {
        return { ...departure, action: 'travel' };
    }
    const subject = before.slice(0, verb.index).split(/[,，:]/).at(-1).trim().replace(/从[^,，。]{1,24}$/, '');
    if (/[没未不想将要拟别会能](?:再|去|过|曾)?$/.test(subject)) return;
    const subjects = matches(names, subject), named = subjects.map(item => item.key);
    let rest = subject;
    for (const item of subjects.reverse()) rest = rest.slice(0, item.start) + rest.slice(item.end);
    if (/的|让|派|委托|通知|转告|声称|说|告诉|距离|离.*还|还有|命令|要求|劝|建议|预计|盼|听|等着|为了|目送|看着|看见|提议|猜|好像|似乎|应当|应该|必须|需要|尚在/.test(rest)) return;
    if (trip && !/^(?:我[们]?|他[们]?|她[们]?|此人|和|与|同|跟|、|带着|跟着|随后|接着|然后|正在|正|已经|已|刚刚|刚|终于|先|也|便|则|又|独自|一个人|单独|一同|一起|同行|并肩|现在|此刻|\s)*$/.test(rest)) return;
    const together = /我们|同行|一同|一起|带着|跟着|[和与同跟、]/.test(subject);
    const first = /^我|我$|(?:[和与同跟]|带着|跟着)我(?:们)?(?:一起|一同|同行|并肩)/.test(subject) || /^我(?:们)?在/.test(verb[0]);
    const pronoun = explicitFocus && /^(?:他们?|她们?|此人)(?:正|已|刚|随后|独自|此刻|现在|终于|一同|一起)*$/.test(subject);
    const owner = pronoun || (first && (!named.length || together)) ? focus : named.length === 1 ? named[0]
        : named.length && together ? (named.includes(focus) ? focus : named[0])
        : user && /^(?:随即|随后|接着|然后|终于|直接|独自|现在|此刻|再次|快步|慢慢|一同|一起)*$/.test(subject) ? focus : null;
    if (!owner) return;
    return { action: trip ? 'travel' : /^(?:离开|走出|告别|撤出)/.test(verb[0]) ? 'leave' : 'arrive',
        owner, companions: together ? named : [], group: /[我他她]们/.test(subject), alone: /独自|一个人|单独/.test(subject) };
}

// Explicit departures and party changes are usable even without a destination
// in the atlas. Never promote the unrecognized text to a place or delivery scope.
function unlistedMoves(text, known) {
    const hits = [];
    for (const match of text.matchAll(/(?:离开|走出|撤出|走进|进入|来到|到达|抵达|赶到|重返|回到|返回|前往|赶往|奔赴|驶向|奔向|(?:出发|动身|启程|改道)(?:去|往)|在去)了?\s*(?=[\p{L}\d])/gu)) {
        const start = match.index + match[0].length;
        if (known.has(start)) continue;
        if (match[0].startsWith('走进') && /^来(?:了|后|[,，。？！!?；;\s]|$)/.test(text.slice(start))) continue;
        if (/^(?:沉思|回忆|思考|梦乡|梦境|睡眠|状态|正题|话题|角色|视野|视线|心里|内心|从前|过去|现实|第[\d一二三四五六七八九十两]+[天日轮章])/u.test(text.slice(start))) continue;
        const label = text.slice(start).match(/^([\p{L}\d]{2,24}?)(?=的?(?:路上|途中|半路)|[,，。？！!?；;\n]|$)/u)?.[1];
        hits.push({ start, end: start + (label?.length || 0), unlisted: true, label });
    }
    return hits;
}

// A departure may introduce a destination that appears again in the same
// message. Re-read only subsequent events after an accepted trip, so earlier
// mentions and hypothetical journeys cannot activate a place in advance.
function* sceneEvents(text, people, known, locations) {
    let cursor = 0;
    while (cursor < text.length) {
        const other = matches(locations, text).filter(hit => !known.some(k => hit.start < k.end && hit.end > k.start));
        const venues = [...known, ...other];
        const destinations = new Set(venues.map(hit => hit.start));
        const events = [...people, ...venues, ...unlistedMoves(text, destinations)].sort((a, b) => a.start - b.start);
        let refresh = false;
        for (const hit of events) {
            if (hit.start < cursor) continue;
            const size = locations.size;
            yield { hit, destinations };
            if (hit.unlisted && locations.size > size && hit.label && text.includes(hit.label, hit.end)) {
                cursor = hit.end;
                refresh = true;
                break;
            }
        }
        if (!refresh) return;
    }
}

function sceneLocations(result, places, locations, archive, rows, settings, end, cacheOwner,
    { names, primary, presentPlayer, characters, previousCharacters, present, encounters, stored, round = 0, onArrival }) {
    const confirmed = new Set(), current = new Set(), ambiguous = new Set();
    let focus = primary || '__scene_primary__';
    let atlas, currentAddress;
    if (settings.narrativeMemory === true && rows.length && archive.length) {
        const text = fold(rows.map(row => row.text).join('\n'));
        for (const entry of archive) for (const note of list(entry.narrativeNotes)) {
            if (note?.visibility !== 'public') continue;
            for (const name of list(note.places)) if (location(name) && text.includes(fold(name))) register(locations, name, name);
        }
    }
    if (settings.placeMemory === true && archive.some(entry => entry.placeNotes?.length)) {
        const context = { confirmed };
        // Keep the cyclic atlas out of serialized scene diagnostics. Don't read old
        // evidence just to add unrelated keywords to the scene query.
        Object.defineProperty(context, 'atlas', { get: () => atlas ??= cachedBuildPlaceAtlas(archive, end, cacheOwner) });
        result.placeContext = context;
        const search = fold([...places, stored?.place, ...(stored?.routes || []).map(route => route.destination),
            ...rows.map(row => row.text)].join('\n'));
        if (archive.some(entry => list(entry.placeNotes).some(note => note?.visibility === 'public'
            && [note.name, note.parent, note.region, ...list(note.aliases)].some(term => location(term) && search.includes(fold(term)))))) {
            atlas = context.atlas;
            for (const [word, owners] of atlas.terms) if (owners.size > 1) {
                for (const owner of owners) for (const alias of owner.aliases) if (fold(alias) === word) ambiguous.add(alias);
            }
        }
    }
    const add = (place, raw) => {
        if (place === false) return;
        currentAddress ??= raw;
        if (!place) { current.add(raw); places.add(raw); return; }
        places.add(place.name);
        for (const part of [place, ...place.ancestors]) {
            confirmed.add(part.id);
            for (const name of part.aliases) if (atlas.terms.get(fold(name))?.size === 1) current.add(name);
        }
    };
    const clear = () => { places.clear(); current.clear(); confirmed.clear(); currentAddress = undefined; };
    // Model updates describe the end of the turn. Replay departures from the
    // previous frame even when the character's new address is already filled in.
    const startingLocation = key => (previousCharacters?.[key] ?? characters[key])?.location;
    const positions = new Map();
    const occupants = new Set(stored?.occupants);
    // Keep superseded origins searchable without carrying over any occupants.
    const pastPlaces = new Set(stored?.pastPlaces);
    for (const name of pastPlaces) register(locations, name, name);
    const leave = key => { present.delete(key); encounters.delete(key); };
    const samePlace = at => at?.status === 'at' && (at.place ? confirmed.has(at.place.id) : current.has(at.destination));
    const reconcile = ({ restoring = false, cut = false } = {}) => {
        const route = positions.get(focus);
        // Preserve the saved roster on restore. Only a fresh cut or arrival
        // can bring other people at that address into view.
        const roster = primary || result.viewpoint !== undefined ? previousCharacters ?? characters : characters;
        for (const [key, at] of positions) {
            if (key === focus || !Object.hasOwn(characters, key)) continue;
            const recorded = restoring ? roster[key]?.present : undefined;
            const nearby = samePlace(at) && recorded !== false;
            const metAway = !places.size && at.status === 'away' && recorded === true;
            if (!nearby && !metAway && !route?.companions.includes(key)) leave(key);
            else {
                present.add(key);
                if (!cut && at.row) encounters.set(key, at.row);
            }
        }
    };
    const isolate = key => {
        for (const id of present) if (id !== key) leave(id);
        if (Object.hasOwn(characters, key)) present.add(key);
    };
    const beforeSwitch = () => {
        if (result.viewpoint !== undefined || !previousCharacters) return present;
        const people = new Set(present);
        for (const [key, info] of Object.entries(previousCharacters)) {
            if (info?.present !== false && location(info?.location) && Object.hasOwn(characters, key)) people.add(key);
        }
        return people;
    };
    let cutRound = stored?.cutRound;
    const cameraOn = (key, row) => {
        if (row) {
            cutRound = row.round ?? round;
            for (const id of beforeSwitch()) {
                if (!positions.has(id) && location(characters[id]?.location)) occupants.add(id);
            }
            encounters.clear();
        }
        result.viewpoint = key;
        focus = key || '__scene_cut__';
        isolate(focus);
        clear();
        const at = positions.get(focus);
        const name = !at ? characters[focus]?.location : at.status === 'at' && at.destination;
        if (location(name)) add(at?.place || (atlas && resolvePlace(atlas, name)), name);
        reconcile({ restoring: !row, cut: true });
    };
    const cameraAt = (place, name, row) => {
        cameraOn('', row);
        add(place, name);
        reconcile({ restoring: !row, cut: true });
        // A location shot can restore the known occupants of that place.
        // A personal shot must not turn a shared address into a travel party.
        for (const key of occupants) {
            const address = characters[key]?.location;
            if (!location(address)) continue;
            const local = atlas && resolvePlace(atlas, address);
            if (local ? confirmed.has(local.id) : current.has(address.trim())) present.add(key);
        }
    };
    const anchorOthers = movers => {
        for (const key of movers.has(focus) ? beforeSwitch() : present) {
            if (movers.has(key) || positions.has(key)) continue;
            const name = startingLocation(key);
            if (!location(name)) continue;
            const place = atlas && resolvePlace(atlas, name);
            if (!samePlace({ status: 'at', place, destination: name })) continue;
            occupants.delete(key);
            positions.set(key, { status: 'at', destination: name, place, round, companions: [] });
        }
    };
    const assign = (movers, status, destination, place, row) => {
        for (const at of positions.values()) at.companions = at.companions.filter(key => !movers.has(key));
        const party = [...movers].filter(key => Object.hasOwn(characters, key));
        for (const key of party) {
            occupants.delete(key);
            const prior = positions.get(key);
            if (prior?.origin) pastPlaces.add(prior.origin);
            const start = prior?.status === 'at' && prior.destination !== destination
                ? prior.destination : prior?.origin || startingLocation(key);
            const origin = location(start) && start !== destination ? start : undefined;
            positions.set(key, { status, destination, origin, place, row, round: row.round ?? round,
                companions: party.filter(id => id !== key) });
        }
    };
    const remember = (key, at) => {
        const place = at.status === 'at' && atlas ? resolvePlace(atlas, at.destination) : null;
        positions.set(key, { ...at, place });
        if (at.destination) register(locations, at.destination, at.destination);
        // A cut back to a now empty origin must not keep the travellers on screen.
        if (at.origin) register(locations, at.origin, at.origin);
    };
    for (const at of stored?.routes || []) remember(at.key, at);
    // A return without a named destination can update a route while the
    // character card still quotes the previous address. Prefer the route.
    const address = key => {
        const at = positions.get(key);
        return at ? at.status === 'at' && at.destination : startingLocation(key);
    };
    // The incoming roster can already omit everyone who left or include
    // someone about to return. Anchor an unnamed viewpoint before that change.
    const prior = !primary && previousCharacters ? Object.keys(previousCharacters).filter(key =>
        previousCharacters[key]?.present !== false && Object.hasOwn(characters, key)) : [];
    const anchor = present.has(primary) && address(primary);
    const ledger = location(anchor) ? [anchor] : (prior.length ? prior : [...present]).map(address);
    clear();
    for (const name of ledger) if (location(name)) add(atlas && resolvePlace(atlas, name), name.trim());
    if (stored?.viewpoint === '') {
        cameraAt(atlas && resolvePlace(atlas, stored.place), stored.place);
    } else if (stored?.viewpoint) cameraOn(stored.viewpoint);
    else if (positions.size) {
        const at = positions.get(focus);
        if (at) {
            clear();
            if (at.status === 'at') add(at.place, at.destination);
            else isolate(focus);
        }
        reconcile({ restoring: true });
    }
    // Restoring the saved camera isolates its original subject again. Preserve
    // a confirmed participant without inventing a journey or moving a party.
    // Subsequent cuts and departures in the text still take precedence.
    if (stored?.viewpoint !== undefined && primary && !present.has(primary) && characters[primary].present === true
        && (primary === presentPlayer || (previousCharacters ?? characters)[primary]?.present === true)) {
        const at = positions.get(primary), name = address(primary);
        const nearby = at ? samePlace(at) : location(name)
            ? samePlace({ status: 'at', destination: name, place: atlas && resolvePlace(atlas, name) })
            : !positions.has(focus) || positions.get(focus).status === 'at';
        if (nearby) present.add(primary);
    }
    for (const row of rows) {
        const text = fold(row.text).replace(/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)/g, '。');
        const known = atlas ? placeMentions(atlas, text) : [];
        const people = matches(names, text).map(hit => ({ ...hit, person: true }));
        const staying = /留在|留守|留宿|留下来/.test(text);
        let departure;
        for (const { hit, destinations } of sceneEvents(text, people, known, locations)) {
            if (hit.person) {
                const before = text.slice(0, hit.start).split(/[。！？!?;；\n]/).at(-1);
                if (nonAction(before)) continue;
                if (camera.test(before) || /切换到$/.test(before) && /^的?视角/.test(text.slice(hit.end))) {
                    cameraOn(hit.key, row);
                    continue;
                }
                const action = encounter(text, hit, destinations);
                if (action === 'left') {
                    const movers = new Set([hit.key]);
                    if (hit.key === focus) anchorOthers(movers);
                    assign(movers, 'away', undefined, null, row);
                    if (hit.key === focus) { clear(); isolate(focus); }
                    else leave(hit.key);
                } else if (action) {
                    // An interaction on screen is not a new journey. In particular,
                    // it cannot clear a departure or break an established party.
                    if (positions.has(hit.key) && present.has(hit.key)) continue;
                    const name = currentAddress;
                    if (name) assign(new Set([hit.key]), 'at', name, atlas && resolvePlace(atlas, name), row);
                    else if (positions.size || result.viewpoint !== undefined) assign(new Set([hit.key]), 'away', undefined, null, row);
                    encounters.set(hit.key, row);
                    present.add(hit.key);
                }
                continue;
            }
            // A location is never an actor. First-person actions there belong
            // to the identified player on screen and leave the camera in place.
            const actor = result.viewpoint === '' ? (present.has(primary) ? primary : undefined) : focus;
            const transitionResult = transition(text, hit, names, actor, row.user, result.viewpoint === focus, departure);
            if (!transitionResult) continue;
            const { action, owner, companions, alone } = transitionResult;
            departure = action === 'leave' ? { ...transitionResult, end: hit.end } : undefined;
            const place = hit.choices ? (hit.choices.size === 1 && hit.choices.values().next().value) : null;
            // A bare, unrecognized destination for the viewpoint is insufficient
            // on its own. A companion's separate trip or a prior stay is a split.
            const split = staying && people.some(person => person.key !== owner)
                || hit.unlisted && (owner !== focus || [...positions.keys()].some(key => key !== owner));
            if ((hit.unlisted || place === false) && !alone && !companions?.length && !split
                && action !== 'leave' && action !== 'travel') continue;
            // Store the actual alias or qualified path. The display name alone
            // can refer to different rooms in different towns after a reload.
            const word = place && text.slice(hit.start, hit.end);
            const destination = place ? [...place.aliases].find(alias => fold(alias) === word) || word.replaceAll('>', '/')
                : hit.key || (action === 'travel' ? hit.label : undefined);
            if (place && !location(destination)) continue;
            if (action === 'cut') {
                if (!destination) continue;
                cameraAt(place, destination, row);
                continue;
            }
            if (action === 'travel' && !location(destination)) continue;
            const movers = new Set([owner, ...companions]);
            if (transitionResult.group && !companions.length) {
                if (!positions.get(owner)?.companions.length) continue;
                for (const key of positions.get(owner)?.companions || []) movers.add(key);
            }
            const status = action === 'travel' ? 'travel' : action === 'arrive' && destination ? 'at' : 'away';
            if (action === 'travel' || alone || !samePlace({ status, place, destination })) anchorOthers(movers);
            assign(movers, status, status === 'away' ? undefined : destination, place, row);
            if (status === 'at') onArrival?.(movers, destination, row);
            if (destination) register(locations, destination, destination);
            if (!movers.has(focus)) {
                for (const key of movers) {
                    if (!samePlace(positions.get(key))) leave(key);
                    else { present.add(key); encounters.set(key, row); }
                }
                continue;
            }
            if (action === 'leave') {
                clear();
                isolate(focus);
                reconcile();
                continue;
            }
            clear();
            if (status === 'at') add(place, destination);
            if (alone || status !== 'at') isolate(focus);
            else reconcile();
            for (const key of movers) if (Object.hasOwn(characters, key)) present.add(key);
        }
    }
    if (positions.size || result.viewpoint !== undefined) {
        // With no identified player, a named party leaving the last known
        // location leaves the camera there. No remaining card can anchor it.
        if (!primary && result.viewpoint === undefined && !present.size && places.size === 1) result.viewpoint = '';
        const routes = [...positions].map(([key, at]) => ({ key, status: at.status, round: at.round,
            ...(at.origin ? { origin: at.origin } : {}),
            ...(at.destination ? { destination: at.destination } : {}), companions: at.companions }));
        for (const route of routes) {
            pastPlaces.delete(route.origin);
            if (route.status === 'at') pastPlaces.delete(route.destination);
        }
        result.sceneState = normalizeSceneState({ routes, viewpoint: result.viewpoint, cutRound,
            ...(occupants.size ? { occupants: [...occupants] } : {}),
            ...(pastPlaces.size ? { pastPlaces: [...pastPlaces].slice(-MAX_PAST_PLACES) } : {}),
            ...(result.viewpoint === '' ? { place: currentAddress } : {}) }, characters);
    }
    result.currentPlaces = [...current];
    result.ambiguousPlaces = [...ambiguous];
}

// Use identical movement semantics when settling a turn and when previewing a
// continuation. Only archived state updates persist the result. Ignore model
// attempts to write this field or supply an inferred arrival.
export function settleScene(previous, ledger, sourceText, round,
    { primaryName, presentPlayer, sceneMemory, sceneSources, priorArchive, startMessageId, placeMemory, narrativeMemory } = {}) {
    const characters = ledger.characters, stored = normalizeSceneState(previous?.sceneState, characters);
    if (stored) ledger.sceneState = stored;
    else delete ledger.sceneState;
    if (sceneMemory === false || !Number.isSafeInteger(round) || round < 1 || !Object.keys(characters).length) return ledger;
    const source = sceneSources ?? sourceText;
    const rows = (Array.isArray(source) ? source : [source]).map(item => {
        const text = typeof item === 'string' ? item : item?.text;
        return { text: typeof text === 'string' ? sceneText(stripStateUpdateBlocks(text)) : '',
            user: item?.user === true, round: Number.isSafeInteger(item?.round) ? item.round : round };
    }).filter(row => row.text);
    if (!rows.length) return ledger;
    const names = new Map(), locations = new Map(), places = new Set(), present = new Set();
    for (const [key, info] of Object.entries(characters)) {
        for (const name of [key, info.canonicalName, ...list(info.aliases)]) if (usableName(name)) register(names, name, key);
        const old = previous?.characters?.[key];
        for (const name of [info.location, old?.location]) if (location(name)) register(locations, name, name.trim());
        if (info.present !== false) {
            present.add(key);
            if (location((old ?? info).location)) places.add((old ?? info).location);
        }
    }
    const primary = uniqueOwner(names, primaryName);
    const result = {};
    const arrivals = new Map();
    const onArrival = (movers, destination, row) => {
        const target = fold(destination);
        const lines = row.text.split(/[,，。！？；;\n]/).filter(line => {
            const body = fold(line), index = body.lastIndexOf(target);
            if (index < 0 || nonAction(line) || /[“”「」『』<>]|秘密|私下|心想|暗自|偷偷/.test(line)) return false;
            const after = body.slice(index + target.length);
            return !unconfirmedDestination(after) && !unconfirmedGroupLocation(body.slice(0, index), after)
                && /走进|进入|来到|到达|抵达|赶到|重返|回到|返回|留在|留守|留宿|身处|站在|正在|位于|就在|我在|[我他她]们在/.test(line);
        });
        for (const key of movers) {
            const quote = lines.findLast(line => matches(names, fold(line)).some(hit => hit.key === key)
                || key === primary && line.includes('我') || lines.length === 1 && /^(?:他们?|她们?|我们)/.test(line.trim()));
            if (quote?.trim() && quote.length <= 180) arrivals.set(key, { destination, evidence: quote.trim() });
            else arrivals.delete(key);
        }
    };
    // Only places known before this interval can resolve its movements.
    // A later backfill or a model's own output must not confirm an arrival.
    const end = Number.isSafeInteger(startMessageId) ? startMessageId - 1 : -1;
    const archive = end >= 0 && (placeMemory || narrativeMemory) ? sceneArchive(priorArchive, end) : [];
    sceneLocations(result, places, locations, archive, rows, { placeMemory, narrativeMemory }, end, priorArchive,
        { names, primary, presentPlayer, characters, previousCharacters: previous?.characters,
            present, encounters: new Map(), stored, round, onArrival });
    if (result.sceneState) {
        ledger.sceneState = result.sceneState;
        for (const [key, info] of Object.entries(characters)) {
            const onScreen = present.has(key);
            if (onScreen && info.present === false) info.lastSeenRound = round;
            info.present = onScreen;
        }
        for (const route of result.sceneState.routes) {
            const info = characters[route.key], old = previous?.characters?.[route.key];
            const arrival = arrivals.get(route.key);
            if (route.status === 'at' && arrival?.destination === route.destination && info.location !== route.destination) {
                info.location = route.destination;
                info.locationRound = route.round;
                info.locationEvidence = arrival.evidence;
            }
            if (route.status !== 'at' && old && info.location === route.destination) {
                info.location = old.location;
                info.locationRound = old.locationRound || 0;
                info.locationEvidence = old.locationEvidence || '';
            }
        }
    }
    return ledger;
}

// The caller supplies the bounded, host-filtered narrative AND the ledger at that same inclusive cutoff.
// In particular, generationEnd is already reduced for continue/impersonate. Never fall back to memory.stateLedger.
export function buildSceneContext({ memory, ledger, ledgerEnd = -1, primaryName, viewerIds = [], messages, continuation, query, generationEnd, settings = {} } = {}) {
    const end = Number.isSafeInteger(generationEnd) ? generationEnd : -1;
    const result = { query: '', people: [], places: [], loaded: [], reasons: {}, reunions: [] };
    if (end < 0) return Object.defineProperties(result, {
        placeContext: { value: null }, currentPlaces: { value: [] }, ambiguousPlaces: { value: [] },
    });
    Object.assign(result, { placeContext: null, currentPlaces: [], ambiguousPlaces: [] });
    result.query = sceneText(query, settings);
    const characters = ledger?.characters || {}, names = new Map(), items = new Map(), locations = new Map();
    const keys = Object.keys(characters).filter(key => characters[key] && !['__proto__', 'prototype', 'constructor'].includes(key));
    const people = new Set(), partners = new Set(), reasons = new Map(), places = new Set(), terms = new Set();
    const add = (key, why) => {
        if (!key) return;
        people.add(key);
        if (!reasons.has(key)) reasons.set(key, why);
    };
    for (const key of keys) {
        const info = characters[key];
        for (const name of [key, info.canonicalName, ...list(info.aliases)]) if (usableName(name)) register(names, name, key);
        if (location(info.location)) register(locations, info.location, info.location.trim());
        if (info.present !== false) {
            add(key, '账本在场');
            partners.add(key);
            if (location(info.location)) places.add(info.location.trim());
        }
        for (const item of [...list(info.inventory), ...list(info.placedItems), ...list(info.removedItemsLock)]) {
            const name = typeof item === 'string' && item.split(/[：:]/, 1)[0].trim();
            if (label(name) && name.length >= 2) register(items, name, key);
        }
    }
    const primary = uniqueOwner(names, primaryName);
    const present = new Set(partners);
    if (primary) partners.add(primary);
    const enabled = settings.sceneMemory !== false, scoped = settings.scopedLedger === true;
    if (enabled || scoped) {
        const archive = sceneArchive(getArchiveReadView(memory, end), end);
        const rows = recentBody(messages, result.query, end, settings), encounters = new Map();
        const text = fold(rows.map(row => row.text).join('\n'));
        const { relationships, placesAt, topicHit } = archiveHints(archive, text, settings, names, locations, terms, characters, end, memory?.archivePool);
        lastSpeakerTerms(rows, names, terms);
        const mentioned = new Set();
        for (const row of rows) {
            const body = fold(row.text);
            for (const hit of matches(names, body)) {
                mentioned.add(hit.key);
                add(hit.key, row.user ? '用户提及' : '近期正文提及');
            }
        }
        const newer = rows.filter(row => row.sourceIndex === undefined || row.sourceIndex > ledgerEnd);
        if (enabled && continuation && !continuation.is_user) {
            newer.push(...recentBody([{ ...continuation, sourceIndex: end + 1 }], '', end + 1, settings));
        }
        sceneLocations(result, places, locations, archive, newer, settings, end, memory?.archivePool,
            { names, primary, characters, present, encounters,
                stored: enabled ? normalizeSceneState(ledger?.sceneState, characters) : undefined });
        if (enabled && result.sceneState) {
            for (const key of people) {
                if (present.has(key) || mentioned.has(key)) continue;
                people.delete(key);
                reasons.delete(key);
            }
            for (const key of present) add(key, '当前镜头在场');
        }
        for (const { key, word } of matches(items, text)) {
            add(key, '正文提及关联物品');
            terms.add(word);
        }
        if (topicHit) for (const { latest, from, to } of relationships().edges.values()) {
            const note = latest.note;
            if (!publicRelationship(latest) || !label(note.topic) || !text.includes(fold(note.topic))) continue;
            terms.add(note.topic);
            for (const id of [from.id, to.id]) if (Object.hasOwn(characters, id)) add(id, '公开关系话题');
        }
        if (enabled) {
            result.directQuery = result.query;
            result.reunions = reunionNotes({ archive, sync: memory?.stateSync, names, characters, encounters,
                partners: result.sceneState ? present : partners, relationships, placesAt, end, viewerIds, storyTime: ledger?.time }).filter(hit => present.has(hit.key));
            for (const { key } of result.reunions) reasons.set(key, '重逢 · 历史离场后再见');
            const context = [...people].map(key => characterDisplayName(key, characters[key])).filter(usableName);
            const userText = fold(result.query);
            const queriedPlaces = new Set(matches(locations, userText).map(hit => hit.key));
            const locationTerms = [...places].filter(place => !queriedPlaces.has(place));
            const extra = [...new Set([...context, ...locationTerms, ...terms])].filter(word => !userText.includes(fold(word)));
            result.query = [result.query, extra.join(' ').slice(0, 500)].filter(Boolean).join('\n');
        }
    }
    // A continuation can introduce an actual arrival after the archive cutoff.
    // Load that participant's earlier card without using the tail as a search query.
    if (enabled && continuation) for (const key of present) add(key, '续写正文在场');
    result.people = [...people];
    result.places = [...places];
    result.present = [...present];
    result.loaded = scoped ? keys.filter(key => people.has(key) || key === primary) : keys;
    for (const key of result.loaded) if (!reasons.has(key)) reasons.set(key, key === primary ? '主视角' : '完整账本');
    result.reasons = Object.fromEntries(reasons);
    return result;
}
