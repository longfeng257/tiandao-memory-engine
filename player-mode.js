import { characterNameIndex, isGenericCharacterAlias } from './character-memory.js';
import { isObserverName, OBSERVER_NAMES, hasDirectorTag, isRelationshipField } from './character-status.js';
import { publicEvidenceText } from './evidence-view.js';

const fold = name => typeof name === 'string' ? name.trim().normalize('NFKC').toLowerCase() : '';
const clean = name => typeof name === 'string' ? name.trim() : '';
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const labels = /^(?:user|player|assistant|char|character|system|npc|我|你|他|她|玩家|用户|主角|系统|对方|未知|角色|路人|未命名|无|\{\{\s*(?:user|char)\s*\}\})$/iu;
const userLabel = /^(?:user|player|玩家|用户|主角|我|你|\{\{\s*user\s*\}\})$/iu;
const direction = /^(?:[（(【\[]\s*)?(?:我(?:是|作为|只当|只做|只想当|只是|仅是)?(?:一个|一名)?(?:旁观者|观测者|读者|场外导演)|我(?:只|仅|先)?(?:在场外)?旁观|我不(?:参与|入场|入局|扮演)|(?:仅|只|纯)?(?:旁观模式|旁观小说|看小说)|(?:请)?(?:继续(?:写|讲|剧情|故事)|续写|切换?镜头|镜头切到|推进剧情|让他们|描写|写一段)(?:[。！!，,：:）)】\]\s]|$))/u;
const action = /^(?:正|又|便|也|已经|立刻|缓缓|随即|轻轻|悄悄|小心地?|主动|决定|试着|想要|要|先|将要|刚|连忙|转身|向前){0,3}(?:走|来|去|进|出|回|到|离开|赶|抵达|站|坐|蹲|躺|停|跑|跟|追|靠近|推|拉|敲|打开|关上|取|拿|放|把|将|接|递|交|给|送|带|拔|握|抬|伸|挥|收|看|听|问|说|回答|答应|回应|喊|叫住|点头|摇头|笑|转头|转过|望|抱|摸|牵|穿|脱|吃|喝|买|卖|救|打|举|骑|登|跳|醒|睁|被|在|向|对|与|和|同|陪|帮|替|选择|拒绝|扮演|控制|参与|加入|接受|签|施|命令|下令|攻击|施展|使用|探索|调查|寻找|踏|迈|跨|迎|请|示意|深吸|俯|低|叫|是|名叫|的手|的脚)/u;

export function resolvePlayerMode(value) {
    return value === 'player' || value === 'observer' ? value : 'auto';
}

export function isObserver(mode, name, userText = '', reply = '') {
    return mode === 'observer' || (mode !== 'player'
        && (isObserverName(name) || direction.test(clean(userText)) || hasDirectorTag(reply)));
}

export function usablePlayerName(name) {
    return Boolean(name && name.length <= 100 && !labels.test(fold(name))
        && !/^(?:__proto__|prototype|constructor)$/iu.test(fold(name)) && !isGenericCharacterAlias(name)
        && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _·•‧.'’\-]{0,99}$/u.test(name));
}

// Exclude signatures, machine output, status bars and quoted speech from local identity evidence.
function prose(value) {
    return publicEvidenceText(value)
        .replace(/<(details|suwei_state|status(?:[_-]?bar)?|code|pre|script|style|blockquote)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
        .replace(/【状态栏】[\s\S]*?(?:【\/状态栏】|$)|『[^』\n]*』|“[^”\n]*”|「[^」\n]*」|"[^"\n]*"|<[^>]+>/gu, '\n')
        .replace(/^\s*【[^】\n]+】[：:]?\s*/gmu, '').trim();
}

function acts(text, name) {
    if (!name) return false;
    const source = fold(text), word = fold(name);
    for (let pos = source.indexOf(word); pos >= 0; pos = source.indexOf(word, pos + word.length)) {
        if (pos && !/[\s，,。；;：:！？!?、*（(]/u.test(source[pos - 1])) continue;
        const next = source.slice(pos + word.length, pos + word.length + 40).trimStart();
        if (/^(?:对.{1,48}(?:好感|信任|关系|心动|戒备)|是(?:玩家|读者|旁观|导演|观测|观察|天道)|(?:在|站在)(?:场外|幕后|屏幕)|看(?:小说|剧情|他们|她们)|要(?:看|你写)|(?:想|要|请|让).{0,6}(?:续写|继续|描写|旁观))/u.test(next)) continue;
        if (action.test(next)) return true;
    }
    return false;
}

function roundText(row, options, fallback) {
    const single = !options.statusRounds || options.statusRounds.length === 1;
    const sources = options.sceneSources?.filter(item => item.round === row.round || (single && !item.round));
    const user = row.userText ?? sources?.filter(item => item.user).map(item => item.text).join('\n');
    const reply = sources?.filter(item => !item.user).map(item => item.text).join('\n');
    return { user: prose(user), reply: prose(reply ?? row.statusText ?? fallback) };
}

// Resolve the speaker of each reply separately. In a batch the current host persona
// must never replace a recorded older one or reach behind a state checkpoint.
export function playerContext(options = {}, sourceText, round) {
    const mode = options.offstage ? 'observer' : resolvePlayerMode(options.playerMode);
    const primary = clean(options.primaryName);
    const batch = options.statusRounds || [{ round, statusAvatar: options.statusAvatar, statusText: options.statusText, userText: options.userText }];
    const readers = new Set(), participants = new Map(), passages = [];
    const fallback = Array.isArray(sourceText) ? sourceText.join('\n') : sourceText;
    const statusRounds = batch.filter(row => (!round || row.round <= round)
        && (!options.statusBaseRound || row.round > options.statusBaseRound)).sort((a, b) => a.round - b.round).map(row => {
        const name = clean(row.statusAvatar) || primary;
        const { user, reply } = roundText(row, options, batch.length === 1 ? fallback : '');
        const offstage = isObserver(mode, name, user || (!options.sceneSources && batch.length === 1 ? prose(fallback) : ''), row.statusText);
        // A one-reply director cut does not turn an established in-story
        // character into an unrelated reader. Still suppress implicit targets.
        const cutaway = offstage && hasDirectorTag(row.statusText) && !isObserver(mode, name, user)
            && options.existingNames?.get(fold(name));
        if (offstage) {
            if (name && !cutaway) readers.add(fold(name));
            passages.push(reply);
        } else if (name) {
            const active = mode === 'player' || acts(user, '我') || acts(reply, '你') || acts(user, name) || acts(reply, name)
                || (!options.sceneSources && batch.length === 1 && acts(prose(fallback), '我'));
            participants.set(name, participants.get(name) || active);
        }
        return { ...row, statusAvatar: name, offstage, cutaway: Boolean(cutaway) };
    });
    const last = statusRounds.at(-1);
    const observer = last?.offstage ?? isObserver(mode, primary);
    if (mode === 'observer') {
        for (const name of [primary, ...[options.playerNames].flat()]) if (name) readers.add(fold(name));
    }
    for (const name of participants.keys()) readers.delete(fold(name));
    // A signed name can independently be a character in the novel. Require
    // third-person story evidence, not the model's assertion or a score.
    const namesakes = new Set();
    for (const name of new Set([...readers, ...OBSERVER_NAMES])) if (passages.some(text => acts(text, name))) {
        readers.delete(name);
        namesakes.add(name);
    }
    return { mode, observer, readers, participants, namesakes, statusRounds, hasObserver: statusRounds.some(row => row.offstage) || observer,
        primaryName: observer ? '' : last?.statusAvatar || primary };
}

export function readerFilter(context, characters) {
    if (!context?.hasObserver) return () => false;
    const names = new Set(context.readers);
    const index = characterNameIndex(characters);
    const cast = new Set([...context.namesakes, ...[...context.participants.keys()].map(fold)]);
    for (const [key, info] of Object.entries(characters || {})) {
        if (info?.storyNamesake === true) cast.add(fold(key));
    }
    for (const reader of [...context.readers, ...OBSERVER_NAMES]) {
        const key = index.get(reader);
        if (!key) continue;
        const group = cast.has(fold(key)) ? cast : names;
        for (const [alias, id] of index) if (id === key) group.add(alias);
    }
    return name => {
        const key = fold(name);
        return !cast.has(key) && (names.has(key) || userLabel.test(key) || isObserverName(key));
    };
}

const relationRoot = /^(?:relationships?|relations?|attitude|态度|人物关系|人际关系|关系)$/iu;
function filterVariables(value, blocked, depth = 0) {
    if (!record(value) || depth > 8) return value;
    const keep = [];
    for (const [key, cell] of Object.entries(value)) {
        if (relationRoot.test(key) || isRelationshipField(key)) {
            if (!record(cell)) continue;
            const targets = Object.entries(cell).filter(([target]) => !blocked(target) && !isRelationshipField(target)
                && !/^(?:未知|对方|未指定|不明|unknown|undefined|null|\?)$/iu.test(target.trim()));
            if (targets.length) keep.push([key, Object.fromEntries(targets)]);
        } else keep.push([key, filterVariables(cell, blocked, depth + 1)]);
    }
    return Object.fromEntries(keep);
}

function castRecord(info, blocked) {
    const next = { ...info };
    if (blocked(next.canonicalName)) delete next.canonicalName;
    if (Array.isArray(next.aliases)) next.aliases = next.aliases.filter(name => !blocked(name));
    if (next.variables) next.variables = filterVariables(next.variables, blocked);
    if (Array.isArray(next.statusVariablePaths)) {
        next.statusVariablePaths = next.statusVariablePaths.filter(path => !Array.isArray(path) || path.length !== 3 || !blocked(path[1]));
    }
    if (Array.isArray(next.variablesRemove)) next.variablesRemove = next.variablesRemove.filter(key => {
        const path = typeof key === 'string' ? key.split('.') : key;
        return !Array.isArray(path) || path.every((part, i) => !relationRoot.test(part) || (path[i + 1] && !blocked(path[i + 1])));
    });
    for (const field of ['growth', 'growthRemove']) {
        if (Array.isArray(next[field])) next[field] = next[field].filter(row => row?.dimension !== 'relationship' || !blocked(row.target));
    }
    return next;
}

function involvesReader(todo, blocked) {
    return todo && ['ownerId', 'participantIds', 'counterpartyIds', 'awareIds', 'planAwareIds', 'statusAwareIds']
        .some(field => [todo[field]].flat().some(blocked));
}

// Map an explicit user token only if the whole interval has one confirmed
// avatar. Never make the token a permanent alias or a private viewpoint.
export function bindPlayerTokens(patch, id) {
    if (!record(patch.characters)) return patch;
    const isToken = name => /^(?:user|player|玩家|用户|\{\{\s*user\s*\}\})$/iu.test(fold(name));
    const characters = Object.create(null);
    for (const [name, input] of Object.entries(patch.characters)) {
        const target = isToken(name) ? id : name;
        if (!record(input)) {
            characters[target] = input;
            continue;
        }
        const change = { ...input };
        if (isToken(change.canonicalName)) delete change.canonicalName;
        if (Array.isArray(change.aliases)) change.aliases = change.aliases.filter(alias => !isToken(alias));
        for (const root of ['relationships', 'relationship']) {
            const cells = change.variables?.[root];
            if (!record(cells) || !Object.keys(cells).some(isToken)) continue;
            const mapped = Object.fromEntries(Object.entries(cells).filter(([key]) => !isToken(key)));
            const tokens = Object.keys(cells).filter(isToken);
            if (target !== id && tokens.length === 1 && !Object.hasOwn(mapped, id)) mapped[id] = cells[tokens[0]];
            change.variables = { ...change.variables, [root]: mapped };
        }
        for (const field of ['growth', 'growthRemove']) {
            if (Array.isArray(change[field])) change[field] = change[field].map(row =>
                row?.dimension === 'relationship' && isToken(row.target) ? { ...row, target: id } : row);
        }
        if (Object.hasOwn(characters, target) && isToken(name)) continue;
        characters[target] = change;
    }
    return { ...patch, characters };
}

// Filter the new write or a detached prompt projection, never the stored history.
export function castPatch(patch, blocked) {
    const result = { ...patch };
    if (record(patch.characters)) {
        result.characters = Object.fromEntries(Object.entries(patch.characters)
            .filter(([name, info]) => !blocked(name) && !blocked(info?.canonicalName))
            .map(([name, info]) => [name, record(info) ? castRecord(info, blocked) : info]));
    }
    for (const key of ['todosAdd', 'todosAndPromises']) {
        if (Array.isArray(patch[key])) result[key] = patch[key].filter(todo => !involvesReader(todo, blocked));
    }
    return result;
}
