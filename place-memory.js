import { indexPlaceIdentities, placeMentions, resolvePlace } from './place-identity.js';
import { publicEvidenceText } from './evidence-view.js';
import { compareStoryTime, parseStoryTime, storyTimeMentions } from './story-clock.js';

// Each note belongs to its source L0. The atlas is a view of the surviving sources.
export const PLACE_KINDS = Object.freeze({
    event: '当地旧事', promise: '当时立约', resolved: '约定结果', seen: '当时在场',
    left: '确认离开', home: '当时确认的住处', destination: '当时的行程计划',
    state: '持续状态', change: '地点变迁',
});

export const PLACE_EXTRACTION_RULE = [
    '地点档案开启。placeNotes 数组提取本段公开、对重访有用的地点事实，无则返回 []。只引用剧情正文，省略私密视角、推断和传闻。',
    '每项为 {"name":"地点原名","region":"所属区域","parent":"直接上级地点","aliases":[],"kind":"event","time":"事发故事时间","people":[],"event":"一句话概括事件或变化","thread":"","stateKey":"","state":"","evidence":"本段逐字原文短句","visibility":"public"}。name 只填当前最具体地点原名，上级建筑或场所填 parent，所属大区填 region；禁止把“上级·子地点”或“上级 / 子地点”拼进 name。地名、人物、别名和层级只填本次提取范围内公开正文逐字出现的名称；已有命名仅供辨认，仅在正文明确同一地点时填别名和层级，不照搬未提及的上级、区域或人物，未知留空。同名异地用明确的 region、parent 区分，无法消歧不猜。',
    '只记值得日后回忆的地点变迁、当地重大事件或人生里程碑。例如广场中央新建雕像、房间发生火灾、两人在此第一次约会。没有重要变化就返回 []。人物在场、离开、来访、住处和行程归人物账本。禁止记录谁在或不在、日常开关门、守着睡觉等琐事，不按天重记，也不要换个 kind 重写旧事。',
    'kind 只选 event（当地关键事件）、promise（重要立约）、resolved（重要约定完成或取消）、state（首次确立的持久状态）、change（已发生的变迁）。time 优先写明确年月日或剧情时间，未知留空，不编造日期或填轮次。people 仅列直接当事人，无则 []。event 简述结果，省略已有的地名、日期和人物名单，不照抄引文，最多 120 字。按事情发生的先后排序。',
    'state/change 只记录重访时仍有效、改变了场所本身用途、布局或归属的显著变化，另填 stateKey（同地同事项复用稳定名称，如雕像、通航）与 state（从 evidence 逐字摘取 2~16 字的结果短语，如“永久封闭”“复航”）。不得把人物动作或对已损坏物件的再次触碰记作 state/change。',
    'promise/resolved 的 thread 填含当事人与事项的稳定约定名，同一约定复用原名。结果在异地发生时用实际发生地。每项证据限 180 字，每段最多 24 项。',
].join('\n');

const keyOf = value => value.trim().normalize('NFKC').toLowerCase();
const textField = (value, max) => typeof value === 'string' && value.trim().length <= max
    && !/[<>\u0000-\u001f]/.test(value.trim());
const stringList = (value, max) => Array.isArray(value) && value.length <= max
    && value.every(item => textField(item, 60) && item.trim());
const unique = values => [...new Set(values)];
const personKinds = ['seen', 'left', 'home', 'destination'];
const revisitTypes = new Map([
    ['渡口', /(?:渡口|渡)$/], ['码头', /码头$/], ['客栈', /客栈$/], ['驿站', /驿站$/],
    ['车站', /车站$/], ['酒馆', /酒馆$/], ['神殿', /神殿$/], ['图书馆', /图书馆$/],
    ['茶馆', /(?:茶馆|茶楼|茶肆)$/], ['酒楼', /(?:酒楼|饭庄|餐厅)$/], ['书房', /书房$/],
    ['教堂', /(?:教堂|修道院|圣殿)$/], ['府邸', /(?:府邸|宅邸|府|庄园)$/], ['衙门', /(?:衙门|官府|公堂)$/],
    ['港口', /(?:港口|港)$/], ['仓库', /仓库$/], ['集市', /(?:集市|市集|坊市)$/],
    ['营地', /营地$/], ['医院', /(?:医院|诊所|医馆|药房)$/], ['实验室', /(?:实验室|工坊|炼金室)$/],
    ['公寓', /(?:公寓|宿舍|宅|家)$/], ['广场', /广场$/], ['城门', /城门$/],
]);
const revisitTypePattern = new RegExp('(?:回到|重回|返回|回|重返|再去)(?:上次的|之前的|原来的|那座|那个|那家|那间)?\\s*(' + [...revisitTypes.keys()].map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')');

// Old saves keep their original evidence for validation. New entries carry a separate, concise event.
const milestone = /火灾|失火|起火|焚毁|烧毁|遇袭|坍塌|毁坏|重建|新建|落成|永久|封锁|查封|停航|复航|歇业|停业|拆除|迁址|改建|易主|(?:首次|第一次|初次).{0,8}(?:约会|见面|相遇|重逢|告白|牵手|接吻|相识|相爱|相亲|拥吻|演出|举行|开业)|初遇|初吻|订婚|结婚|求婚|诀别|遇害|去世|诞生|签订|结盟/u;
const incident = /政权更迭|政变|遇刺|刺杀|劫案|凶案|爆炸|被盗|盗窃|改造(?:成|为)|发现.{0,12}(?:密室|暗道|遗迹|尸体|证据)/u;
const routine = /(?:守(?:在|着|候|夜|护)|陪(?:着|伴)?|看护|照看|照顾).{0,18}(?:睡|入眠|安寝|休息)|(?:睡觉|睡着|守夜|值夜|入睡|陪睡|守床|守眠|守在床边|轮流守候|在场(?!外)|仍在此|暂离场)|(?:开|关|掩|合|闭|推开|打开|关上|关好|关闭|锁上|带上)(?:了|着|好|上|紧|闭|那扇|房|大|木|屋|室|卧室|窗|的){0,5}门|门(?:被|已|仍|处于|轻轻|重新|是|为|保持)*(?:关|闭|开着|打开|合上|上锁|锁上|带上)/u;
const routineVisit = /(?:走进|走出|步入|走入|进出|进了|出了|离开|来到|到达|回到|进入|返回|抵达|在|守在|住在)(?:了)?(?:此地|这里|当地|原地)(?:门外|门口|内|里|上|中|外)?(?:停留|休息|值守|过夜|度过一夜|守候|静坐|留宿|待命|逗留|驻守|等候|睡觉|醒来)?(?:中|了|着)?$/u;
const routineOccupancy = /^(?:此地|这里|当地)?(?:内|里|中)?(?:依然|仍然|还是|仍)?(?:空无一人|无人(?:在内|居住)?|一切如常|一切照旧|没有变化|只有[^，。！？；,]{1,12}一人)$/u;
function localText(value, note) {
    let text = value || '';
    if (note.time && text.startsWith(note.time)) text = text.slice(note.time.length);
    const places = [note.name, ...(note.aliases || [])].filter(Boolean).sort((a, b) => b.length - a.length);
    for (const name of places) {
        if (name === note.name || name.length > 1) text = text.replaceAll(name, '\u0000');
    }
    return text;
}

function withoutPlace(value, note) {
    return localText(value, note)
        .replace(/(?:在|于)?\u0000(?:内|里|上(?!演|映|任|台|岸|线|报|空|方))?/gu, '')
        .replace(/^(?:这里|此地|当地|的|[，,。·：:\s])+/u, '').trim();
}

export function placeEventText(note) {
    if (note.event && (!note.manualState || note.manualEvent)) return withoutPlace(note.event, note) || note.event;
    if (note.state) {
        const key = withoutPlace(note.stateKey, note);
        return (key && !note.state.includes(key) ? key + ' · ' : '') + (withoutPlace(note.state, note) || note.state);
    }
    if (note.thread) return (note.kind === 'resolved' ? '约定结束 · ' : '立约 · ') + withoutPlace(note.thread, note);
    // Pre-event saves have no other description. Keep the event itself, once.
    return withoutPlace(note.evidence, note) || PLACE_KINDS[note.kind];
}

export function isPlaceEvent(note) {
    if (personKinds.includes(note.kind)) return false;
    if (note.manualEvent || note.manualState) return true;
    // Classify the event itself. A quotation may also describe unrelated actions.
    const description = note.event || note.evidence || '';
    const text = [description, note.state, note.thread].filter(Boolean).join('。');
    if (milestone.test(text) || incident.test(text)) return true;
    const local = localText(description, note).replaceAll('\u0000', '此地').replace(/[\s。！.]+$/gu, '');
    if (routineVisit.test(local) || routineOccupancy.test(local)
        || /(?:到场|离场|在场|缺席|不在|仍在|留守|守候|值守|留宿|过夜|静坐|门紧闭|推门而入|推门而出|进门|出门)$/u.test(local)
        || /^(?:[^。！？；\n]{1,24})不在[，,、]?(?:此地)?(?:还|只)?剩.{1,16}$/u.test(local)) return false;
    const action = withoutPlace(description.replace(/不在/g, '在'), note);
    if (routine.test(text.replace(/在场(?:见证|目睹)/gu, '')) || routine.test(action.replace(/在场(?:见证|目睹)/gu, ''))) return false;
    if (/^(?:房门|大门|木门)?(?:关闭|打开|关上|上锁|开启|紧闭|关门|开门|合上)[。！.]?$/.test(note.state || '')) return false;
    const residual = (note.people || []).reduce((s, name) => s.split(name).join(''), action)
        .replace(/[\s\p{P}]/gu, '');
    const other = residual.replace(/仍然|依然|继续|一直|还是|仍旧|今天|今日|当天|每天|次日|现在|目前|暂时|一起|二人|两人|有人|无人|没有人|不在|离开|离去|到达|来到|抵达|留在|待在|住在|返回|回到|进入|逗留|停留|停驻|驻留|此地|这里|休息|睡眠|值守|守候|看守|守护|关门|关闭|关上|上锁|开启|打开|第[一二三四五六七八九十\d]+天|[和与都并又还已也仍仅他她内外里在了着中的]/gu, '');
    return Boolean(other)
        && !/^(?:\S{1,10})?(?:仍在|还在|不在|来到|到达|抵达|离开|进入|留在|待在|回到|逗留|停留|在此|在这里|睡觉|守夜|守着|值守)(?:了|中|此地|这里|房间|室内|屋内|休息|过夜|一晚)*$/u.test(residual);
}

// A missing extraction date need not mean "today". Use only the event's
// quotation and, for a unique excerpt, the lead-in to that same sentence.
function placeTimeFromEvidence(evidence, source, fallback) {
    const start = source?.indexOf(evidence) ?? -1;
    const prefix = start > 0 && start === source.lastIndexOf(evidence)
        ? source.slice(Math.max(0, start - 80), start).split(/[。！？!?；;\n]/u).at(-1) : '';
    const context = prefix + evidence;
    const recalled = /回忆|回想|想起|记得|曾经|当年|往年|昔日|以往|上次|那年|此前|昨[日夜天]/u.exec(context);
    const dates = [...new Set(storyTimeMentions(recalled ? context.slice(recalled.index) : evidence))];
    if (dates.length === 1) return dates[0];
    return dates.length || recalled ? '' : fallback;
}

// Fail closed per note without retrying an otherwise successful, paid L0 response.
export function normalizePlaceNotes(value, { sourceText, strict = false, fromModel = false, storyTime = '', onSkip } = {}) {
    const invalid = () => { if (strict) throw new Error('地点档案格式无效'); };
    if (!Array.isArray(value) || value.length > 24) { invalid(); return []; }
    const notes = [], seen = new Set();
    const evidenceSource = sourceText === undefined ? undefined : publicEvidenceText(sourceText);
    for (const raw of value) {
        if (!raw || raw.visibility !== 'public' || typeof raw.kind !== 'string' || !Object.hasOwn(PLACE_KINDS, raw.kind)
            || !textField(raw.name, 60) || !raw.name.trim() || !textField(raw.evidence, 180) || !raw.evidence.trim()
            || !textField(raw.parent ?? '', 60) || !textField(raw.region ?? '', 60) || !stringList(raw.aliases ?? [], 6)
            || !textField(raw.time ?? '', 100) || !textField(raw.event ?? '', 120)
            || !textField(raw.stateKey ?? '', 60) || !textField(raw.state ?? '', 120)
            || !stringList(raw.people ?? [], 8) || !textField(raw.thread ?? '', 80)) { invalid(); continue; }
        const name = raw.name.trim(), evidence = raw.evidence.trim(), region = (raw.region ?? '').trim();
        const people = unique((raw.people || []).map(item => item.trim()));
        const aliases = unique((raw.aliases || []).map(item => item.trim())).filter(alias => alias !== name);
        const parent = (raw.parent ?? '').trim();
        const manual = !fromModel && raw.manualState === true;
        const isState = raw.kind === 'state' || raw.kind === 'change';
        const stateKey = (raw.stateKey ?? '').trim(), state = (raw.state ?? '').trim();
        if ((parent && [name, ...aliases].some(alias => keyOf(alias) === keyOf(parent)))
            || (isState && (!stateKey || !state || (!manual && !evidence.includes(state))))) { invalid(); continue; }
        const isPromise = raw.kind === 'promise' || raw.kind === 'resolved';
        const thread = isPromise ? (raw.thread || '').trim() : '';
        if ((isPromise && !thread) || (personKinds.includes(raw.kind) && !people.length)) { invalid(); continue; }
        if (evidenceSource !== undefined && (!evidenceSource.includes(evidence) || !evidenceSource.includes(name)
            || [...people, ...aliases, region, parent].some(term => term && !evidenceSource.includes(term)))) { invalid(); continue; }
        const note = { name, region, aliases, kind: raw.kind, people, thread, evidence, visibility: 'public' };
        const fallback = fromModel && textField(storyTime, 100) && !/未知|不明/.test(storyTime) ? storyTime.trim() : '';
        const time = raw.time?.trim() || (fromModel && isState ? placeTimeFromEvidence(evidence, evidenceSource, fallback) : fallback);
        if (time && !/^(?:第\s*\d+\s*轮|R\d+)$/i.test(time)) note.time = time;
        if (raw.event?.trim()) note.event = raw.event.trim();
        if (!fromModel && raw.manualEvent === true && note.event) note.manualEvent = true;
        if (parent) note.parent = parent;
        if (isState) Object.assign(note, { stateKey, state, ...(manual ? { manualState: true } : {}) });
        if (fromModel && !isPlaceEvent(note)) { onSkip?.(); continue; }
        const signature = JSON.stringify(note);
        if (!seen.has(signature)) { notes.push(note); seen.add(signature); }
        else onSkip?.();
    }
    return notes;
}

function publicSource(entry, end) {
    return entry?.level === 0 && (entry.visibility === undefined || entry.visibility === 'public')
        && Array.isArray(entry.placeNotes) && entry.placeNotes.length
        && Number.isSafeInteger(entry.startMessageId) && entry.startMessageId >= 0
        && Number.isSafeInteger(entry.endMessageId) && entry.endMessageId >= entry.startMessageId && entry.endMessageId <= end
        && (entry.stateMessageId === undefined || (Number.isSafeInteger(entry.stateMessageId) && entry.stateMessageId <= end));
}

// Keep source references for already-normalized L0 notes, including caller-side deduplication.
function validNotes(entry) {
    if (entry.placeNotes.length > 24) return [];
    const notes = [];
    for (const raw of entry.placeNotes) {
        const [clean] = normalizePlaceNotes([raw]);
        if (!clean) continue;
        const same = Object.keys(clean).every(key => clean[key] === raw[key]
            || (Array.isArray(clean[key]) && clean[key].length === raw[key]?.length && clean[key].every((v, i) => raw[key][i] === v)));
        notes.push(same && Object.keys(raw).length === Object.keys(clean).length ? raw : clean);
    }
    return notes;
}

function recordPromise(promises, record) {
    const { note, place } = record;
    const thread = keyOf(note.thread);
    if (!promises.has(thread)) promises.set(thread, new Map());
    const threads = promises.get(thread);
    if (note.kind === 'promise') { threads.set(place.id, record); return; }
    // Cross-place closures need a unique prior promise with a shared participant.
    const candidates = [...threads.values()].filter(prior => prior.note.kind === 'promise'
        && prior.note.people.some(person => note.people.some(other => keyOf(other) === keyOf(person))));
    const target = threads.has(place.id) ? place.id : candidates.length === 1 ? candidates[0].place.id : null;
    if (target) threads.set(target, record);
}

// Give the extractor previously established names only when this passage mentions them or their participants.
export function placeArchiveHints(archive, dialogue, startMessageId) {
    const hints = new Set();
    for (let i = archive.length - 1; i >= 0 && hints.size < 12; i--) {
        const entry = archive[i];
        if (!publicSource(entry, startMessageId - 1)) continue;
        for (const note of validNotes(entry)) {
            if (![note.name, note.parent, note.region, ...note.aliases, ...note.people].some(term => term && dialogue.includes(term))) continue;
            hints.add(JSON.stringify({ name: note.name, region: note.region, parent: note.parent,
                aliases: note.aliases, thread: note.thread, stateKey: note.stateKey }));
            if (hints.size >= 12) break;
        }
    }
    return hints.size ? '\n【先前公开地点与约定名，仅供辨认，证据须取自本段正文】\n' + [...hints].join('\n') : '';
}

export function matchScenePlace(context, location, region = '', { includeAncestors = false } = {}) {
    if (!context?.atlas) return null;
    const target = resolvePlace(context.atlas, location, region);
    if (target === null) return null;
    return !!target && (context.confirmed.has(target.id)
        || includeAncestors && target.ancestors.some(scope => context.confirmed.has(scope.id)));
}

export function formatPlaceHit({ note, place, isCurrent, uncertainTime, archiveOrder }, { omitEvidence = false, compact = false } = {}) {
    const path = place?.path || [note.region, note.parent, note.name].filter(Boolean);
    const people = note.people?.length ? `（${note.people.join('、')}）` : '';
    const status = uncertainTime ? '时间先后未明' : isCurrent ? '最新记录' : '历史状态，已被更新';
    const state = note.stateKey ? ` · ${note.manualState ? '手工修订 · ' : ''}${archiveOrder ? '无日期，按归档顺序 · ' : ''}${status} · ${note.stateKey}：${note.state}` : '';
    const time = note.time ? ' · ' + note.time : '';
    if (compact && isCurrent) return `• ${path.join(' / ')}${time}${state}`;
    if (note.event && (!note.manualState || note.manualEvent)) return `• ${path.join(' / ')} · ${PLACE_KINDS[note.kind]}${time}${people}${state}：${placeEventText(note)}`;
    const duplicateState = Boolean(note.state && note.evidence.trim() === note.state.trim());
    return `• ${path.join(' / ')} · ${PLACE_KINDS[note.kind]}${state ? time : ''}${people}${state}`
        + (omitEvidence || duplicateState || note.manualState ? '' : (state ? '；依据：' : '：') + note.evidence);
}

// A day and a minute on that day may both survive until a later day supersedes
// them. An edit corrects its own record, never the date of a different event.
function resolveStates(place) {
    const groups = new Map();
    for (const record of place.records) {
        if (!record.note.stateKey) continue;
        const key = keyOf(record.note.stateKey);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
        record.isCurrent = false;
    }
    for (const [key, records] of groups) {
        let latest = [];
        const unknown = [];
        if (records.every(record => !record.note.time)) {
            latest.push(records.at(-1));
            if (records.length > 1) for (const record of records) record.archiveOrder = true;
        } else {
            for (const record of records) {
                const time = record.note.time;
                if (!parseStoryTime(time)) { unknown.push(record); continue; }
                const order = latest.map(prior => compareStoryTime(time, prior.note.time));
                if (order.includes('before')) continue;
                latest = latest.filter((_, i) => order[i] === 'incomparable');
                latest.push(record);
            }
        }
        latest.push(...unknown);
        if (latest.length === 1) {
            latest[0].isCurrent = true;
            place.states.set(key, latest[0]);
        } else {
            for (const record of latest) record.uncertainTime = true;
        }
    }
}

export function buildPlaceAtlas(archive = [], generationEnd = Infinity) {
    const sources = archive.filter(entry => publicSource(entry, generationEnd)).sort((a, b) => a.endMessageId - b.endMessageId);
    const rows = sources.flatMap(entry => validNotes(entry).map(note => ({ entry, note })));
    const index = indexPlaceIdentities(rows), whereabouts = new Map(), promises = new Map();
    let order = 0;
    for (const { entry, note, place } of rows) {
        const record = { note, place, sourceId: entry.id, roundRange: entry.roundRange, endMessageId: entry.endMessageId, startMessageId: entry.startMessageId,
            order: order++ };
        place.records.push(record);
        if (personKinds.includes(note.kind)) for (const person of note.people) {
            const key = keyOf(person);
            if (!whereabouts.has(key)) whereabouts.set(key, new Map());
            whereabouts.get(key).set(note.kind === 'left' ? 'seen' : note.kind, record);
        }
        if (note.thread) recordPromise(promises, record);
    }
    for (const place of index.places) resolveStates(place);
    return { ...index, whereabouts, promises };
}

function matchPlaces(atlas, query, context) {
    const text = keyOf(query), mentions = placeMentions(atlas, text);
    const revisit = text.match(revisitTypePattern);
    if (revisit && !mentions.some(hit => hit.word === revisit[1])) {
        const type = revisit[1];
        mentions.push({ word: type, choices: new Set(atlas.places.filter(place =>
            [...place.aliases].some(term => revisitTypes.get(type).test(term)))) });
    }
    const matches = [], used = new Set();
    for (const { word, choices } of mentions) {
        let candidates = [...choices];
        if (candidates.length > 1 && context) {
            const current = candidates.filter(place => context.confirmed.has(place.id));
            candidates = current.length ? current : candidates.filter(place => place.ancestors.some(scope => context.confirmed.has(scope.id)));
        }
        if (candidates.length !== 1 || used.has(candidates[0].id)) continue;
        const place = candidates[0];
        used.add(place.id);
        matches.push({ place, reason: revisit?.[1] === word
            ? `重访「${word}」匹配到「${place.name}」` : `提到地点「${word}」` });
        if (matches.length >= 4) break;
    }
    return matches;
}

// A promise made here may have been settled elsewhere. Show the original evidence for both.
export function placeHistory(atlas, place) {
    const history = new Set(place.records);
    for (const { note } of place.records) {
        if (note.kind !== 'promise') continue;
        const result = atlas.promises.get(keyOf(note.thread))?.get(place.id);
        if (result?.note.kind === 'resolved') history.add(result);
    }
    return [...history].sort((a, b) => b.endMessageId - a.endMessageId || b.order - a.order);
}

export function recallPlaces(atlas, query, context = null) {
    const hits = new Map();
    for (const { place, reason } of matchPlaces(atlas, query, context)) {
        const newest = [...place.records].reverse();
        const local = new Set();
        const add = record => { if (record && local.size < 8) local.add(record); };
        const states = [...place.states.values()].sort((a, b) => b.order - a.order);
        for (const record of states.slice(0, 4)) add(record);
        for (const record of newest.filter(hit => hit.uncertainTime).slice(0, 4)) add(record);
        for (const ancestor of place.ancestors) {
            const latest = [...ancestor.states.values()].sort((a, b) => b.order - a.order)[0];
            if (latest && local.size < 6) add(latest);
        }
        const threads = unique(newest.filter(({ note }) => note.thread).map(({ note }) => keyOf(note.thread)));
        for (const thread of threads.slice(0, 2)) {
            add(newest.find(({ note }) => note.kind === 'promise' && keyOf(note.thread) === thread));
            add(atlas.promises.get(thread)?.get(place.id));
        }
        add(newest[0]);
        const participants = unique([...local, ...newest].flatMap(({ note }) => note.people).map(keyOf));
        for (const kind of ['seen', 'home', 'destination']) for (const person of participants.slice(0, 3)) {
            add(atlas.whereabouts.get(person)?.get(kind));
        }
        for (const record of newest) add(record);
        for (const record of local) if (!hits.has(record)) hits.set(record, reason);
    }
    // Per-place caps can omit a current state. Its superseded version is then
    // unsafe to recall on its own, even if the host reports unlimited space.
    return [...hits].filter(([record]) => !record.note.stateKey || record.isCurrent || record.uncertainTime
        || hits.has(record.place.states.get(keyOf(record.note.stateKey))))
        .map(([record, reason]) => ({ ...record, reason }))
        .sort((a, b) => a.endMessageId - b.endMessageId || a.order - b.order);
}
