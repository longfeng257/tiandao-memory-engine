import { characterDisplayName, isGenericCharacterAlias } from './character-memory.js';
import { publicEvidenceText } from './evidence-view.js';
import { normalizePlaceNotes } from './place-memory.js';
import { placeMentions, resolvePlace } from './place-identity.js';
import { RELATION_KINDS } from './relationship-memory.js';
import { cachedBuildPlaceAtlas, cachedBuildRelationshipIndex } from './archive-index-cache.js';
import { getArchiveReadView } from './live-archive.js';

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
    return typeof value === 'string' ? publicEvidenceText(value, settings) : '';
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

function encounter(text, { start, end }) {
    const before = text.slice(Math.max(0, start - 30), start).split(/[。！？!?\n;]/).at(-1);
    const after = text.slice(end, end + 24).split(/[。！!\n;,]/)[0];
    if (/回忆|想起|提到|谈起|听说|据说|传闻|梦见|曾经|当年|上次|如果|要是|假如|希望|期待|打算|准备|想要|想再|能否|是否|也许|可能|没有|没能|并未|不曾|未曾/.test(before)
        || /^(?:的|没|未|并未|不|会|将|可能|也许|要是)/.test(after) || /[?？]|的话/.test(after)) return false;
    if (/^(?:又|已经|终于|刚刚|再次|重新|突然|也|正|缓缓|从.{1,6}){0,3}(?:离开|离场|走了|走出|告别|离去|离席)/.test(after)) return 'left';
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

function publicContext(key, partners, left, archive, names, relationships, placesAt) {
    const lines = [];
    for (const edge of relationships()?.edges.values() || []) {
        if (!(edge.from.id === key && partners.has(edge.to.id)) && !(edge.to.id === key && partners.has(edge.from.id))) continue;
        const atParting = edge.history.findLast(record => record.endMessageId <= left.endMessageId)?.note;
        if (edge.latest.note.visibility !== 'public' || atParting?.visibility !== 'public' || atParting.status !== 'active') continue;
        lines.push(`当时公开${RELATION_KINDS[atParting.kind]}：${atParting.from} → ${atParting.to} · ${atParting.topic}`);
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

function reunionNotes({ archive, sync, names, characters, encounters, partners, relationships, placesAt, end }) {
    // A newly archived return can be followed by a pronoun-only reply. Check only the latest
    // one-turn window for an explicit arrival before replaying any older state.
    for (const entry of [...archive, ...list(sync?.entries)]) {
        if (entry.endMessageId > end) continue;
        if (entry.endMessageId < end - 1) continue;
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
        if (!short) lines.push(...publicContext(key, partners, left, archive, names, relationships, placesAt));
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
            for (const name of list(note.places)) if (location(name) && text.includes(fold(name))) register(locations, name, name);
        }
        if (settings.relationshipMemory === true) for (const note of list(entry.relationNotes)) {
            if (note?.visibility !== 'public') continue;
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
const nonAction = before => reported.test(before) || negated.test(before.split(/[,，]/).at(-1));
const camera = /(?:镜头|视角|画面)(?:切换|切|转|移)(?:至|向|到|回)\s*$/;

function transition(text, hit, names, focus, user, explicitFocus) {
    const before = text.slice(0, hit.start).split(/[。！？!?;；\n]/).at(-1);
    const after = text.slice(hit.end).split(/[。！!;；\n,]/)[0];
    if (nonAction(before) || /[?？]|的话|之后再|再说/.test(after) || /^(?:吗|么|吧|的消息|的传闻)/.test(after)) return;
    if (camera.test(before)) return { action: 'cut' };
    const verb = before.match(/(?:离开|走出|告别|撤出|回|回到|返回|来到|走进|抵达|进入|到达|重返|赶到|身处|现在在|正在|站在|留在|留守|留宿|位于|^在|我在|我们在|此刻在|就在)了?\s*$/);
    if (!verb) return;
    const subject = before.slice(0, verb.index).split(/[,，:]/).at(-1).trim();
    if (/[没未不想将要拟别会能](?:再|去|过|曾)?$/.test(subject)) return;
    const named = matches(names, subject).map(item => item.key);
    const together = /我们|同行|一同|一起|带着|跟着|[和与同跟]/.test(subject);
    const first = /^我|我$|(?:[和与同跟]|带着|跟着)我(?:们)?(?:一起|一同|同行|并肩)/.test(subject) || /^我(?:们)?在/.test(verb[0]);
    const pronoun = explicitFocus && /^(?:他|她|此人)(?:正|已|刚|随后|独自|此刻|现在)*$/.test(subject);
    const owner = pronoun || (first && (!named.length || together)) ? focus : named.length === 1 ? named[0]
        : named.length && together ? (named.includes(focus) ? focus : named[0])
        : user && /^(?:随即|随后|接着|然后|终于|直接|独自|现在|此刻|再次|快步|慢慢|一同|一起)*$/.test(subject) ? focus : null;
    if (!owner) return;
    return { action: /^(?:离开|走出|告别|撤出)/.test(verb[0]) ? 'leave' : 'arrive',
        owner, companions: together ? named : [], alone: /独自|一个人|单独/.test(subject) };
}

// Explicit departures and party changes are usable even without a destination
// in the atlas. Never promote the unrecognized text to a place or delivery scope.
function unlistedMoves(text, places) {
    const hits = [], known = new Set(places.map(hit => hit.start));
    for (const match of text.matchAll(/(?:离开|走出|撤出|走进|进入|来到|到达|抵达|赶到|重返|回到|返回)了?\s*(?=[\p{L}\d])/gu)) {
        const start = match.index + match[0].length;
        if (known.has(start)) continue;
        if (/^(?:沉思|回忆|思考|梦乡|梦境|睡眠|状态|正题|话题|角色|视野|视线|心里|内心|从前|过去|现实|第[\d一二三四五六七八九十两]+[天日轮章])/u.test(text.slice(start))) continue;
        hits.push({ start, end: start, unlisted: true });
    }
    return hits;
}

function sceneLocations(result, places, locations, archive, rows, settings, end, cacheOwner,
    { names, primary, characters, present, encounters }) {
    const confirmed = new Set(), current = new Set(), ambiguous = new Set();
    let focus = primary || '__scene_primary__';
    let atlas;
    if (settings.placeMemory === true && archive.some(entry => entry.placeNotes?.length)) {
        const context = { confirmed };
        // Keep the cyclic atlas out of serialized scene diagnostics. Don't read old
        // evidence just to add unrelated keywords to the scene query.
        Object.defineProperty(context, 'atlas', { get: () => atlas ??= cachedBuildPlaceAtlas(archive, end, cacheOwner) });
        result.placeContext = context;
        const search = fold([...places, ...rows.map(row => row.text)].join('\n'));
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
        if (!place) { current.add(raw); places.add(raw); return; }
        places.add(place.name);
        for (const part of [place, ...place.ancestors]) {
            confirmed.add(part.id);
            for (const name of part.aliases) if (atlas.terms.get(fold(name))?.size === 1) current.add(name);
        }
    };
    const clear = () => { places.clear(); current.clear(); confirmed.clear(); };
    const ledger = present.has(primary) && location(characters[primary]?.location) ? [characters[primary].location.trim()] : [...places];
    clear();
    for (const name of ledger) add(atlas && resolvePlace(atlas, name), name);
    const positions = new Map();
    const leave = key => { present.delete(key); encounters.delete(key); };
    const samePlace = at => at?.place ? confirmed.has(at.place.id) : current.has(at?.destination);
    const reconcile = (except = focus) => {
        for (const [key, at] of positions) {
            if (key === except || !Object.hasOwn(characters, key)) continue;
            if (!samePlace(at)) leave(key);
            else { present.add(key); encounters.set(key, at.row); }
        }
    };
    const isolate = key => {
        for (const id of present) if (id !== key) leave(id);
        if (Object.hasOwn(characters, key)) present.add(key);
    };
    for (const row of rows) {
        const text = fold(row.text).replace(/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)/g, '。');
        const known = atlas ? placeMentions(atlas, text) : [];
        const other = matches(locations, text).filter(hit => !known.some(k => hit.start < k.end && hit.end > k.start));
        const people = matches(names, text).map(hit => ({ ...hit, person: true }));
        const venues = [...known, ...other];
        const staying = /留在|留守|留宿|留下来/.test(text);
        for (const hit of [...people, ...venues, ...unlistedMoves(text, venues)].sort((a, b) => a.start - b.start)) {
            if (hit.person) {
                const before = text.slice(0, hit.start).split(/[。！？!?;；\n]/).at(-1);
                if (nonAction(before)) continue;
                if (camera.test(before) || /切换到$/.test(before) && /^的?视角/.test(text.slice(hit.end))) {
                    result.viewpoint = focus = hit.key;
                    isolate(focus);
                    clear();
                    const at = positions.get(focus);
                    const name = positions.has(focus) ? at?.destination : characters[focus].location;
                    if (location(name)) add(at?.place || (atlas && resolvePlace(atlas, name)), name);
                    if (at) reconcile();
                    continue;
                }
                const action = encounter(text, hit);
                if (action === 'left') { positions.set(hit.key, null); leave(hit.key); }
                else if (action) { positions.delete(hit.key); encounters.set(hit.key, row); present.add(hit.key); }
                continue;
            }
            const transitionResult = transition(text, hit, names, focus, row.user, result.viewpoint === focus);
            if (!transitionResult) continue;
            const { action, owner, companions, alone } = transitionResult;
            const place = hit.choices ? (hit.choices.size === 1 && hit.choices.values().next().value) : null;
            // A bare, unrecognized destination for the viewpoint is insufficient
            // on its own. A companion's separate trip or a prior stay is a split.
            const split = staying && people.some(person => person.key !== owner)
                || hit.unlisted && (owner !== focus || [...positions.keys()].some(key => key !== owner));
            if ((hit.unlisted || place === false) && !alone && !companions?.length && !split && action !== 'leave') continue;
            const destination = place?.name || hit.key;
            if (action === 'cut') {
                result.viewpoint = '';
                isolate(null);
                clear();
                add(place, destination);
                reconcile(null);
                continue;
            }
            const movers = new Set([owner, ...companions]);
            const at = action === 'arrive' && destination ? { place, destination, row } : null;
            for (const key of movers) positions.set(key, at);
            if (owner !== focus) {
                for (const key of movers) {
                    if (!samePlace(at)) leave(key);
                    else { present.add(key); encounters.set(key, row); }
                }
                continue;
            }
            if (action === 'leave') {
                if (hit.unlisted || (place ? confirmed.has(place.id) : places.has(hit.key))) {
                    clear();
                    reconcile();
                }
                continue;
            }
            clear();
            if (at) add(place, hit.key);
            if (alone || (!at && companions.length)) isolate(focus);
            else reconcile();
            for (const key of companions) present.add(key);
        }
    }
    result.currentPlaces = [...current];
    result.ambiguousPlaces = [...ambiguous];
}

// The caller supplies the bounded, host-filtered narrative AND the ledger at that same inclusive cutoff.
// In particular, generationEnd is already reduced for continue/impersonate. Never fall back to memory.stateLedger.
export function buildSceneContext({ memory, ledger, ledgerEnd = -1, primaryName, messages, continuation, query, generationEnd, settings = {} } = {}) {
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
        const archive = getArchiveReadView(memory, end).filter(entry => publicRecord(entry) && entry.level === 0
            && Number.isSafeInteger(entry.startMessageId) && entry.startMessageId >= 0 && Number.isSafeInteger(entry.endMessageId)
            && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= end
            && (entry.stateMessageId === undefined || (Number.isSafeInteger(entry.stateMessageId) && entry.stateMessageId <= end)));
        const rows = recentBody(messages, result.query, end, settings), encounters = new Map();
        const text = fold(rows.map(row => row.text).join('\n'));
        const { relationships, placesAt, topicHit } = archiveHints(archive, text, settings, names, locations, terms, characters, end, memory?.archivePool);
        lastSpeakerTerms(rows, names, terms);
        for (const row of rows) {
            const body = fold(row.text);
            for (const hit of matches(names, body)) {
                add(hit.key, row.user ? '用户提及' : '近期正文提及');
            }
        }
        const newer = rows.filter(row => row.sourceIndex === undefined || row.sourceIndex > ledgerEnd);
        if (enabled && continuation && !continuation.is_user) {
            newer.push(...recentBody([{ ...continuation, sourceIndex: end + 1 }], '', end + 1, settings));
        }
        sceneLocations(result, places, locations, archive, newer, settings, end, memory?.archivePool,
            { names, primary, characters, present, encounters });
        for (const { key, word } of matches(items, text)) {
            add(key, '正文提及关联物品');
            terms.add(word);
        }
        if (topicHit) for (const { latest, from, to } of relationships().edges.values()) {
            const note = latest.note;
            if (note.visibility !== 'public' || !label(note.topic) || !text.includes(fold(note.topic))) continue;
            terms.add(note.topic);
            for (const id of [from.id, to.id]) if (Object.hasOwn(characters, id)) add(id, '公开关系话题');
        }
        if (enabled) {
            result.directQuery = result.query;
            result.reunions = reunionNotes({ archive, sync: memory?.stateSync, names, characters, encounters,
                partners, relationships, placesAt, end }).filter(hit => present.has(hit.key));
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
