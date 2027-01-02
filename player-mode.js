import { characterNameIndex, isGenericCharacterAlias } from './character-memory.js';
import { isObserverName, OBSERVER_NAMES, hasDirectorTag, isRelationshipField } from './character-status.js';
import { sceneEvidenceText } from './evidence-view.js';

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
    return sceneEvidenceText(value)
        .replace(/<(details|suwei_state|offstage_director)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
        .replace(/『[^』]*(?:』|$)|“[^”]*(?:”|$)|「[^」]*(?:」|$)|‘[^’]*(?:’|$)|"[^"]*(?:"|$)|<[^>]+>/gu, '\n')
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

// Identifying the role is weaker evidence than seeing them in this shot.
// Keep the two voices separate: an NPC's first-person narration isn't the user.
const notLive = /假如|如果|要是|倘若|是否|能否|的话|[?？]|回忆|想起|梦见|梦中|当年|从前|上次|曾经|昨[天夜日]|明[天日]|听说|据说|提到|转述|传闻|的消息|希望|想象|打算|计划|准备|也许|可能|电话|通话|视频|屏幕|远程|通讯|传音|来信|信中|信里|消息里|照片|录像|投影|(?:说|道|问):\s*\S/u;
const physical = /^(?:站|坐|蹲|躺|走进|走到|走来|走上|走近|走过去|来到|进门|进屋|进来|回到|回来|返回|抵达|赶到|迈|踏|上船|登船|下车|推开|推门|敲门|接过|接住|拿起|拿出|放下|递给|递出|握|牵|抱|拉住|伸手|伸出|抬|点头|点了点头|点点头|摇头|摇了摇头|转身|转过|回头|看向|看着[他她你]|望向|靠近|俯身|弯腰|起身|行礼|鞠躬|睁开|穿上|脱下|开口|轻声说|低声说)/u;
const nearby = /^(?:到场|在(?:场|现场|这里|.{0,12}(?:身边|身旁|面前|眼前|旁边|坐着|站着|坐下)))/u;
const together = /^(?:与|和|跟|同)[\p{L}·]{1,10}?(?:面对面|并肩|并排|坐[在着下]|站[在着]|相拥|牵手)/u;
const departure = /^(?:不在(?:场|现场|这里)|离开|离场|离去|离席|走出|走远|退场|退出|不见了|(?:没有|没|未)(?:出现|到场|来|到达))/u;
const laterDeparture = /(?:随后|随即|然后|转身|接着|之后|后)(?:就|便|又)?(?:离开|离场|离席|退场|走远)/u;
function playerAction(text, word) {
    const at = text.indexOf(word);
    if (at < 0) return;
    const before = text.slice(0, at), after = text.slice(at + word.length).trimStart();
    if (/^\(?\s*(?:随后|接着|然后|此刻|现在|这时|此时|终于|于是|片刻后)*$/u.test(before)) {
        const verb = after.replace(/^(?:此时|此刻|现在|一直|仍然|仍|依旧|还|正|已经|已|又|才|便|也|就|随后|接着|轻轻|缓缓|慢慢|微微|笑着|顺手|随手|立刻|随即|终于|重新|刚刚|刚|直接|主动|转身|快步){0,4}/u, '');
        if (departure.test(verb) || laterDeparture.test(after)) return false;
        if (/^(?:站|坐)?在(?:场外|幕后)|^(?:回到|走进|进入)了?(?:回忆|梦境|过去|现实|正题|话题)/u.test(verb)) return;
        if (physical.test(verb) || /^笑着(?:对.{1,10})?(?:说|问)/u.test(after)) return true;
        if (!/没|未|不|想|将要|会|让|请|试图|等/u.test(verb)
            && (nearby.test(verb) || together.test(verb) || /^(?:把|将).{1,16}(?:递给|放在|交到|塞进)/u.test(verb))) return true;
        return;
    }
    // The avatar can also be the recipient of a hand-off or physical contact.
    if (/没|未|不|想|要|会|将要|让|请|试图|等/u.test(before)) return;
    if (/[把将]$/u.test(before) && /^(?:拉到|拉进|扶起|抱住|抱进|推开)/u.test(after)) return true;
    if (/(?:递给|握住|拉住|抱住|牵住|扶住|拍了拍|靠近|迎向)了?$/u.test(before)) return true;
    if (/(?:交到|走到|来到|在|站到|坐到|向|朝|对)了?$/u.test(before)
        && /^(?:的)?(?:面前|身边|身旁|眼前|旁边|手里|手中|招手|挥手|伸出手|点(?:了点|点)?头|走来)/u.test(after)) return true;
}

function onScreen(user, reply, name, identities, allowStageAction) {
    const names = new Set([fold(name)]);
    const id = identities?.get(fold(name));
    if (id) for (const [alias, key] of identities) if (key === id && usablePlayerName(alias)) names.add(alias);
    let here = false;
    for (const [body, pronoun] of [[user, '我'], [reply, '你']]) {
        const subjects = [pronoun, ...names];
        for (const line of fold(body).split(/[。!;\n]/u)) {
            if (!line || notLive.test(line)) continue;
            for (const clause of line.split(',')) {
                // Only explicitly signed player input can omit "我" in a stage direction.
                const stage = allowStageAction && pronoun === '我' && /^\s*[*(_]/u.test(clause);
                const text = clause.replace(/[*_]/g, '').trim();
                if (/(?:镜头|视角|画面)(?:切|转|移|留在)/u.test(text) || text.search(laterDeparture) === 0) here = false;
                if (stage) here = playerAction('我' + text.replace(/^\(\s*/u, ''), '我') ?? here;
                for (const word of subjects) here = playerAction(text, word) ?? here;
            }
        }
    }
    return here;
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
    const unlabelled = !options.sceneSources && batch.length === 1 ? prose(fallback) : '';
    let playerOnScreen = false;
    const statusRounds = batch.filter(row => (!round || row.round <= round)
        && (!options.statusBaseRound || row.round > options.statusBaseRound)).sort((a, b) => a.round - b.round).map(row => {
        const name = clean(row.statusAvatar) || primary;
        const { user, reply } = roundText(row, options, batch.length === 1 ? fallback : '');
        const offstage = isObserver(mode, name, user || unlabelled, row.statusText);
        // A one-reply director cut does not turn an established in-story
        // character into an unrelated reader. Still suppress implicit targets.
        const cutaway = offstage && hasDirectorTag(row.statusText) && !isObserver(mode, name, user)
            && options.existingNames?.get(fold(name));
        if (offstage) {
            if (name && !cutaway) readers.add(fold(name));
            passages.push(reply);
        } else if (name) {
            // Only the last signed turn can correct the final roster. Earlier
            // actions in a batch may predate a cut, a departure or a persona swap.
            // Older callers pass the whole exchange and the reply separately.
            // Don't read a known reply twice as both the player and the NPC.
            const hasReply = row.statusText && reply && unlabelled.endsWith(reply);
            const first = user || (hasReply ? unlabelled.slice(0, -reply.length) : unlabelled);
            const second = !user && row.statusText && unlabelled && !hasReply ? unlabelled + '\n' + reply : reply;
            playerOnScreen = row.round === round && round > 0
                && onScreen(direction.test(first) ? '' : first, second, name, options.existingNames, mode === 'player' && Boolean(user));
            const active = mode === 'player' || playerOnScreen || acts(first, '我') || acts(second, '你') || acts(first, name) || acts(second, name);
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
    return { mode, observer, readers, participants, namesakes, statusRounds, playerOnScreen: !observer && playerOnScreen,
        hasObserver: statusRounds.some(row => row.offstage) || observer,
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
