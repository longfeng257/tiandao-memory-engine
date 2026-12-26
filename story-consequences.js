import { compareStoryTime, isStoryTimeAtOrAfter, isStoryTimeAtOrBefore, parseStoryTime, storyTimeMentions } from './story-clock.js';

export const consequenceTypes = Object.freeze({
    debt: '欠款', compensation: '补偿', grievance: '不满', trust: '信任',
});

export const CONSEQUENCE_RULES = [
    'consequence 只记正文明确成立或改变的长期后果，和待办分开。例：{"kind":"consequence","effect":"debt","name":"顾言","people":["陆岚"],"topic":"货款","state":"顾言仍欠陆岚货款","status":"active","places":[],"tags":[],"evidence":"顾言仍欠陆岚货款。","visibility":"public"}。',
    'name 是欠款人、赔偿人或持有态度的人，people 只填另一方一人。topic 沿用原文中的具体事项名。state 逐字摘出以主体开头、含对方姓名、事项和结果的完整分句。态度用“因此”等明确承接双方前句时，evidence 同时摘录前句中的事项。引文保留发生日期。方向或依据不明则跳过。',
    '同一方向和事项分开更新 effect：debt 欠款、compensation 补偿、grievance 不满、trust 信任受损。未按约归还、部分偿付、仍未释怀或只恢复部分信任用 active，不计算余额。仅明确还清、赔清、原谅和解、信任恢复时分别用 resolved。不得从到期推断欠款、失信或情绪，从道歉、还款或补偿推断和解，或从和解推断信任恢复。勿复活旧待办。',
    '仅原文明示态度持续到某日可填 until（含当日），不抄约定期限。私下后果只记 private。后果不自动改关系、变量或成长，无需 cause、trigger。',
].join('\n');

const fold = value => value.trim().normalize('NFKC').toLowerCase();
export const consequenceIdentity = note => [note.kind, fold(note.ownerEntityId || note.name),
    fold(note.targetEntityId || note.people[0]), fold(note.topic), note.effect];

export function consequenceStatus(note) {
    if (note.status !== 'resolved') return '持续中';
    return { debt: '已结清', compensation: '已补偿', grievance: '已释怀', trust: '已恢复' }[note.effect];
}

// A due date is never a receipt. Match explicit outcomes in one directed clause,
// and check the surrounding sentence even if the model clipped its quotation.
const speculative = /如果|假如|要是|倘若|假设|若(?:是|能|已|有|还|不|未)|一旦|只要|除非|要么|能否|是否|可否|准备|打算|计划|约好|答应|承诺|希望|想要|应该|必须|将要|将会|将于|明天|明日|下周|下月|月底|或许|可能|也许|似乎|猜测|据说|据称|据传|听说|听闻|传言|传闻|谣言|误传|谎称|声称|宣称|自称|以为|梦见|假装|并非|不是|而非|不实|不属实|没有这回事|证实并没有|否认|的话|才怪|之前|才[可能会]|未证实|[?？]/u;
const privateWords = /私下|不公开|悄悄|偷偷|瞒着|保密|未公开|心想|暗想|内心|心里|秘密|暗自|未说出口|不知情|不让.{0,12}知道/u;
const indirect = /告诉|听到|看见|听见|提到|看着|旁观|目睹|转述|通知|要求|提醒|询问|催促|劝说|据悉|说|得知|知道|记得|觉得|认为|担心|发现|承认|建议|商量|亲眼|看出|差点|险些|几乎|本该|本应|愿意|正在|[吗么]|[“”「」『』"]/u;
const negated = /(?:未|没|不曾|无法|不能|不会|不愿|不肯|不敢|不再)(?:能|曾|有|向|给|对|与|和|就|将|把|再|如期|按约定?|按期|按时|及时|全部|完全|真正|已|成功|正式|足额|有所|重新|彻底|顺利|了|的|\x01)*$/u;
const deniedHarm = /(?:尚未|未曾|从未|并未|未|没有|并没有|从没|并不|不曾|没|并无|毫无|不再|不)(?:因|为|就|对|与|和|有|产生|表示|感到|心存|向|失约|拖欠|的|一事|而|还款|还|迟付|拖|过|\x01)*$/u;
const partial = /部分|一半|半数|尚余|还剩|还差|只还|只付|只赔|仅还|仅付|仅赔|分之|[%％]/u;
const settled = /还清|付清|结清|清偿|偿清|还完|付完|两清|一笔勾销|(?:如数|全部|全数|全额)(?:归还|偿还|还上|付讫|还给|付给)|(?:归还|偿还)了?.{0,15}全部/u;
const compensated = /赔清|赔完|赔付完毕|补偿完毕|赔偿完毕|(?:足额|全额)(?:赔付|补偿|赔偿)|(?:补偿|赔偿|赔付)了|已(?:经)?(?:补偿|赔偿|赔付)|付清|结清/u;
const healed = /原谅|谅解|和解|释怀|冰释前嫌|消除(?:了)?(?:对.+的)?(?:不满|怨气|芥蒂)|(?:不满|怨气|芥蒂)(?:已|已经|终于)?(?:消除|消解|消散)|不再.{0,12}(?:不满|生气|生的气|介意|埋怨|怨恨|计较|追究)/u;
const trusted = /(?:重新|再度|又)(?:开始)?信任|恢复(?:了)?(?:对.*?的)?信任|信任.{0,16}?恢复/u;

// The subject must be the debtor or the holder of an attitude. Keep the
// indirect object in place until the direction has been checked.
function moneyOutcome(clause, damages) {
    if (damages !== /赔偿|赔付|赔款|赔清|赔完|补偿/u.test(clause)) return '';
    if (/(?:替|代|帮|和|与|让|请|因|由|被|从|见到)\x02|(?:向|给)(?!\x02)|收到|索要|讨回|讨要|催还|[但却]|第[一二三四五六七八九十\d]+[笔期]|首[笔期]|定金|利息/u.test(clause)) return '';
    // The recipient must be an object of the actual payment or debt, not a
    // witness or another creditor named later in the sentence.
    const lead = clause.slice(0, clause.indexOf('\x02'));
    if (!/(?:向|给|欠|差|还|归还|偿还|清偿|结清|还清|付清|补偿|赔偿|赔付|还完|付完|赔清|付)(?:了|着|过)?$/u.test(lead)) return '';
    clause = clause.replace('\x02', '');
    const payment = (damages ? compensated : settled).exec(clause);
    if (payment) {
        const before = clause.slice(0, payment.index);
        if (negated.test(before)) return 'active';
        if (/会|要|愿|须|想|盼|等到|等着/u.test(before)) return '';
        if (!partial.test(clause)) return 'resolved';
        return damages && /只(?:赔|补)|仅(?:赔|补)/u.test(clause) ? 'active' : '';
    }
    const debt = /欠/u.exec(clause);
    if (debt && deniedHarm.test(clause.slice(0, debt.index))) return '';
    if (partial.test(clause) && /还|付|赔|偿|欠|尚余/u.test(clause)) return 'active';
    return debt || /拖着未付|未付|未还|(?:未|未能|没有|没能)(?:按期|按时|如期|按约|及时)?(?:把\x01|将\x01)?(?:归还|偿还|支付|还给|赔付|赔偿|补偿)|(?:尚|仍)需(?:赔偿|补偿)/u.test(clause) ? 'active' : '';
}

function attitudeOutcome(clause, trust) {
    if (/(?:被|求得|请求|得到|获得|赢回|赢得|重获|失去(?:了)?)\x02(?:的|原谅|谅解)|求得原谅|请求原谅|自己/u.test(clause)) return '';
    clause = clause.replace('\x02', '');
    if (trust && /信任/u.test(clause) && /部分|一点|逐渐|慢慢|有所|只恢复|尚未完全|并未完全/u.test(clause)
        && /恢复|重建|重拾/u.test(clause)) return 'active';
    const repair = (trust ? trusted : healed).exec(clause);
    if (repair) {
        const before = clause.slice(0, repair.index);
        if (negated.test(before) || /(?:未|没有|无法|不能).{0,4}恢复/u.test(repair[0])) return 'active';
        return /将要|会|要|愿|想|盼|求/u.test(before) ? '' : 'resolved';
    }
    const harm = (trust
        ? /失去(?:了)?(?:对.*?的)?信任|不再信任|不信任|难以信任|无法信任|信任.{0,14}(?:受损|动摇|下降|降低|减弱|破裂|大打折扣)|(?:不太|不敢再|不再)相信/u
        : /不满|怨恨|耿耿于怀|心存芥蒂|心怀芥蒂|心[怀生]怨气|仍在生气|仍然生气|仍有怨言|仍在生的气/u).exec(clause);
    return harm && !deniedHarm.test(clause.slice(0, harm.index).replace(/未还\x01/gu, '')) ? 'active' : '';
}

function outcome({ effect, name, people: [target], state, topic, evidence }) {
    const clause = state.slice(name.length).replace(target, '\x02').replace(topic, '\x01');
    if (!clause.includes('\x02') || indirect.test(state)) return '';
    if (!clause.includes('\x01')) {
        if (!['grievance', 'trust'].includes(effect) || !/^(?:因此|为此|对此|就此|由此)/u.test(clause)) return '';
        const lead = evidence.slice(0, evidence.indexOf(state)).match(/([^，,。！？；;\n]+)[，,]\s*$/u)?.[1];
        if (!lead || ![name, target, topic].every(term => lead.includes(term)) || indirect.test(lead)) return '';
    }
    return ['debt', 'compensation'].includes(effect)
        ? moneyOutcome(clause, effect === 'compensation') : attitudeOutcome(clause, effect === 'trust');
}

function sourceSentence(evidence, source) {
    if (source === undefined) return evidence;
    if (typeof source !== 'string' || !source.includes(evidence)) return '';
    const start = source.indexOf(evidence);
    const before = source.slice(Math.max(0, start - 180), start).split(/[。；;！!？?\n]|<private\b[^>]*>/iu).at(-1);
    const after = /[。；;！!]$/u.test(evidence) ? '' : source.slice(start + evidence.length, start + evidence.length + 180)
        .split(/[。；;！!\n]|<\/private\s*>/iu)[0];
    return before + evidence + after;
}

function namedParty(name, key, index) {
    // Stored keys were resolved when this event was written. A subsequent
    // reuse of the alias must not unmask a superseded public record.
    if (key) return key;
    const match = index?.get(fold(name));
    return match === null ? null : match || name;
}

const recollection = /回忆|回想|想起|记起|曾经|当年|往年|昔日|以往|上次|那年|此前|昨[日夜天]/u;
const deadline = /期限|截止|原定|到期|应还|承诺|约定|本应/u;

function consequenceTime(note, sentence, at, singleRoundTime) {
    const before = sentence.slice(0, at).normalize('NFKC');
    const recall = recollection.exec(before);
    const context = recall ? before.slice(recall.index) : before;
    const times = [...new Set(storyTimeMentions(context))];
    const start = times.length === 1 && !deadline.test(context) ? times[0] : '';
    if (recall && !start) return false;
    if (note.occurredAt && (deadline.test(context) && times.includes(note.occurredAt)
        || start && note.occurredAt.normalize('NFKC') !== start)) return false;

    // Expand a clipped quote only to include an adjacent, unambiguous time.
    // Reading the saved note must be able to verify that same time again.
    const after = sentence.slice(at + note.state.length);
    const duration = /^(?:[，,]\s*)?(?:(?:这(?:种|份|股)?|该)?(不满|怨气|芥蒂|不信任|戒备|态度))?(?:持续|延续|保持)(?:到|至)\s*(.+)/u.exec(after);
    const through = duration && storyTimeMentions(duration[2])[0];
    if (note.until && note.until.normalize('NFKC') !== through) return false;
    if (through) {
        if (!['grievance', 'trust'].includes(note.effect) || note.status !== 'active'
            || !duration[2].normalize('NFKC').startsWith(through)) return false;
        if (duration[1] && duration[1] !== '态度' && /不信任|戒备/u.test(duration[1]) !== (note.effect === 'trust')) return false;
        note.until = through;
    }
    if ([start, through].some(value => value && !note.evidence.normalize('NFKC').includes(value))) {
        if (sentence.length > 180 || /[<>\x00-\x1f]/u.test(sentence)) return false;
        note.evidence = sentence.trim();
    }
    if (start) note.occurredAt = start;
    if (note.occurredAt && note.recordedAt) return false;
    // A clock attached to one turn is a fallback, never a date for an entire
    // summary interval or an undated flashback.
    if (!note.occurredAt && !times.length && parseStoryTime(singleRoundTime)) note.recordedAt = singleRoundTime.trim();
    return !note.occurredAt || !note.until || isStoryTimeAtOrBefore(note.occurredAt, note.until);
}

export function normalizeConsequence(note, source, nameIndex, singleRoundTime) {
    if (!Object.hasOwn(consequenceTypes, note.effect) || note.people.length !== 1) return null;
    note.state = note.state.replace(/[。！!]$/u, '').trim();
    const { name, people: [target], state, topic, evidence } = note;
    const owner = namedParty(name, note.ownerEntityId, nameIndex);
    const other = namedParty(target, note.targetEntityId, nameIndex);
    if (!owner || !other || fold(owner) === fold(other) || fold(name) === fold(target)) return null;
    if (source && nameIndex) {
        const quote = fold(state), subject = fold(name), recipient = fold(target);
        for (const [word, id] of nameIndex) {
            if (word.length < 2 || id === owner || id === other || subject.includes(word) || recipient.includes(word)) continue;
            if (quote.includes(word)) return null;
        }
    }
    if (nameIndex?.get(fold(name))) note.ownerEntityId = owner;
    if (nameIndex?.get(fold(target))) note.targetEntityId = other;
    const sentence = sourceSentence(evidence, source);
    if (!sentence || speculative.test(sentence) || (note.visibility === 'public' && privateWords.test(sentence))
        || !state.startsWith(name) || !state.slice(name.length).includes(target) || !evidence.includes(topic)
        || !evidence.includes(state) || /[。；;，,！？!?]/u.test(state)
        || ![...note.tags, ...note.places].every(value => evidence.includes(value))
        || outcome(note) !== note.status) return null;
    const at = sentence.indexOf(state);
    const tail = sentence.slice(at + state.length);
    if (/猜想|猜测|猜疑|一场梦|做梦|谣传|并不是真的|说法有误|事实上没有/u.test(sentence)
        || note.status === 'resolved' && /^(?:[，,]\s*)(?:但|其实|可|然而|后来|实际上|最终|仍|还|却|经核实|证实|原来|并)*(?:未|没|没有|不曾|尚未|还欠|欠着)/u.test(tail)) return null;
    const prefix = sentence.slice(0, at).split(/[，,]/u).at(-1).trim().normalize('NFKC');
    const suffix = sentence.slice(at + state.length).split(/[，,。；;！!\n]/u)[0];
    if (/(?:比如|例如|设想|想象|假定|倘使|若是?|假若|假使|传闻|传言|传说|谣传|谎言)/u.test(sentence.slice(0, at))
        || (prefix && !parseStoryTime(prefix) && !/^(?:此时|当时|如今|现在|随后|后来|最终|其实|终于|今天|那天|原来|然而|但是?|可|而|但此时)$/u.test(prefix))
        || !/^(?:了|的)?[。！!]?$/.test(suffix)) return null;
    return consequenceTime(note, sentence, at, singleRoundTime) ? note : null;
}

const eventTime = note => note.occurredAt || note.recordedAt;

// In a rewind, ignore later occurrences before comparing candidates. A private
// or not-yet-disclosed change still supersedes the old public version.
export function currentConsequence(records, before = Infinity, storyTime) {
    let current, conflict;
    for (const record of records) {
        if (record.endMessageId >= before) continue;
        const time = eventTime(record.note);
        if (storyTime && time && compareStoryTime(time, storyTime) === 'after') continue;
        const previous = current && eventTime(current.note);
        if (previous && time) {
            const order = compareStoryTime(time, previous);
            if (order === 'before') continue;
            if (order === 'incomparable') conflict ??= previous;
            if (order === 'after' && conflict && compareStoryTime(time, conflict) === 'after') conflict = undefined;
        }
        current = record;
    }
    return conflict ? { ...current, uncertainTime: true } : current;
}

export function consequenceAvailable(record, storyTime) {
    if (!record || record.uncertainTime) return false;
    const { knownAt, until } = record.note;
    const time = eventTime(record.note);
    return (!time || isStoryTimeAtOrAfter(storyTime, time))
        && (!knownAt || isStoryTimeAtOrAfter(storyTime, knownAt))
        && (!until || isStoryTimeAtOrBefore(storyTime, until));
}

export function consequenceTitle(note) {
    return note.name + ' → ' + note.people[0] + ' · ' + note.topic + ' · ' + consequenceTypes[note.effect];
}

export function describeConsequence(note) {
    return '【行为后果 · ' + consequenceTypes[note.effect] + ' · ' + consequenceStatus(note) + '】'
        + (note.state.includes(note.topic) ? '' : note.topic + '一事，') + note.state
        + (note.until ? '（记录持续至' + note.until + '）' : '')
        + '。只沿用这项结果，不推断其他后果、他人知情或后续选择。';
}
