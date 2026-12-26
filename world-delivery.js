import { characterNameIndex, isGenericCharacterAlias } from './character-memory.js';

export const deliveryLabels = Object.freeze({ sent: '已寄出', in_transit: '在途', intercepted: '已截获',
    delivered: '已送达', rumor: '收到传言', corrected: '收到澄清' });
const dispatch = {
    sent: /寄出|发出|发往|寄往|寄给|寄去|送出|托人带/u,
    in_transit: /在途|途中|在路上|送信路上/u,
    intercepted: /截获|拦截|截下|扣下/u,
};
const receipts = ['delivered', 'rumor', 'corrected'];
export const isDispatch = note => Object.hasOwn(dispatch, note.delivery);
const fold = value => value.trim().normalize('NFKC').toLowerCase();
const validLabel = (name, max) => typeof name === 'string' && name.trim() && name.length <= max && !/[<>\x00-\x1f]/u.test(name);

// Typed events never fall back to the legacy, locally observable format on a bad field.
export function messageFields(raw, fromModel) {
    if (raw.messageKey === undefined && raw.delivery === undefined && raw.receivedAs === undefined) return {};
    if (!validLabel(raw.messageKey, 80) || !validLabel(raw.channel, 200) || raw.kind !== 'observed'
        || typeof raw.delivery !== 'string' || !Object.hasOwn(deliveryLabels, raw.delivery)) return null;
    const result = { messageKey: raw.messageKey.trim(), delivery: raw.delivery };
    if (receipts.includes(raw.delivery)) {
        if (raw.visibility !== 'observable' || !validLabel(raw.observable, 120)) return null;
    } else if (fromModel && !raw.evidence.split(/[。；;！!\n]/u).some(line => dispatch[raw.delivery].test(line)
        && line.includes(raw.channel.trim()) && !/如果|假如|将要|打算|计划|预计|据说|可能|[?？]|(?:未|没|没有|并未|不会)(?:被|能)?(?:截获|拦截|寄出|发出|在途)/u.test(line))) return null;
    // A ledger key can differ from the spelling in the receipt. Only the local
    // normalizer writes this aligned list, never the extraction model.
    if (!fromModel && raw.receivedAs !== undefined) {
        if (!Array.isArray(raw.receivedAs) || raw.receivedAs.length !== raw.knownBy?.length
            || !raw.receivedAs.every(name => validLabel(name, 200))) return null;
        result.receivedAs = raw.receivedAs.map(name => name.trim());
    }
    return result;
}

export function normalizeRecipients(fields, characters) {
    if (!fields.knownBy?.length && !fields.unconfirmedBy?.length) return;
    const index = characterNameIndex(characters);
    const names = new Map(), pending = new Set();
    for (const name of fields.unconfirmedBy || []) pending.add(index.get(fold(name)) || name);
    for (const name of fields.knownBy || []) {
        const key = index.get(fold(name));
        if (key === null || (!key && isGenericCharacterAlias(name))) pending.add(name);
        else if (!names.has(key || name)) names.set(key || name, name);
    }
    for (const key of names.keys()) pending.delete(key);
    if (fields.knownBy) fields.knownBy = [...names.keys()];
    if (pending.size || fields.unconfirmedBy) fields.unconfirmedBy = [...pending];
    if (fields.messageKey && [...names].some(([key, name]) => key !== name)) fields.receivedAs = [...names.values()];
    if (!names.size && !fields.knownIn?.length) delete fields.knownAt;
}

const failedDelivery = /在途|途中|在路上|截获|拦截|退回|遗失|失联|丢失|(?:收[到悉]|接到|获悉|得知)(?:的|了)?(?:并非|不是)|(?:尚未|还没|没有|并未|未能|没能|未|没)(?:能|曾|有|被|及时|顺利|成功|如期){0,3}(?:收|接|送|传|抵达|得知|获悉|到达)/u;
const speculativeDelivery = /[?？]|如果|假如|打算|计划|预计|将要|或许|可能|能否|是否|据说|听说|传闻|传言|谣言|误传|不实|希望|明[天日]|将(?:会|于|在|送|传)|会(?:收|送|传|抵达|获悉|得知)|准备/u;
const deliveryVerb = /收到|签收|收悉|送达|送至|送到|传到|传至|接到|获悉|得知/u;
// A scoped dispatch with a missing audience must not become a local bulletin.
// Legacy observations of a posted public notice still use the original rules.
export function legacyDispatch(note) {
    return Boolean(note.channel && (failedDelivery.test(note.evidence)
        || dispatch.sent.test(note.evidence) || /签收|收到|送达|送至|送到|传到|传至/u.test(note.evidence)));
}
const deliveredTo = /(?:送达|送至|送到|递交给|传到|传至|传遍|传入|抵达|交到|告知|通知)(?:了|给)?$/u;
const receivedBy = /^(?:在[^，,。]{1,12}?)?(?:都|也|均|却|终于|刚刚|已|已经|刚|才|又|顺利|确实|成功|亲自|同时){0,5}(?:收到|收悉|签收|接到|接获|接收|得知|获悉|知晓|听到|见到公告)/u;

// Compare the object of the receipt, including the subject in “开市消息传至南城”.
// Generic references such as “消息” and “这封驿报” can refer back to the dispatch.
function otherMessage(part, before, after, message) {
    if (!message || part.includes(message) || message.includes(part)) return false;
    const subject = deliveredTo.test(before) ? before.replace(deliveredTo, '') : '';
    const object = after.replace(receivedBy, '').replace(/^(?:了|的是|的|这条|这则|那条|那则|一条|一则)*/u, '');
    return /[\p{L}]{2,16}(?:消息|通知|情报|密信|公告)/u.test(subject)
        || /^[\p{L}]{2,16}(?:消息|通知|情报|密信|公告)/u.test(object);
}

// A typed receipt needs the content, the delivery channel and a receipt predicate
// in one clause. Hide only the payload while checking the surrounding assertion.
// The two sentinels cannot occur in validated labels or evidence.
const uncertainReceipt = /[?？]|如果|假如|倘若|要是|假设|听说|据说|据传|好像|似乎|未证实|未经证实|不属实|不实|是假的|并非|不是|并不|谎称|声称|否认|的话|之前|前就|尚待核实/u;
const rumorMarker = /(?:传言|传闻|误传|谣言|流言|谣传)(?:称|说|是|的消息|消息)?(?=\x01)/u;
const correctionMarker = /(?:澄清|更正|纠正|辟谣)(?:说|称|为|了|的消息|消息)?(?=\x01)/u;
const nameList = /[、和与及]/u;
const timePrefix = /^(?:第[\d一二三四五六七八九十两]+[天日]|[早昨今当次那翌近][日天晚晨夜]|后来|随后|最终|此时|这时|只有|仅有|唯有|唯独|原来|其实|最后|直到|终于|刚才|已证实|证实|确实|[ \t\d:：])+/u;

// Context can veto a short quote cut out of a conditional sentence, but
// never supply the missing receipt. Match within a single source sentence.
function receiptContext(quote, source) {
    if (!source || source === quote) return '';
    for (let at = source.indexOf(quote); at >= 0; at = source.indexOf(quote, at + quote.length)) {
        const prefix = source.slice(Math.max(0, at - 120), at).split(/[。；;！？!?\n]/u).at(-1);
        const suffix = /[。；;！!\n]$/u.test(quote) ? '' : source.slice(at + quote.length, at + quote.length + 120).split(/[。；;！!\n]/u)[0];
        if (!uncertainReceipt.test(prefix + suffix) && !/(?:传闻|传言|谣言|有人说|声称|假设|猜测|希望|可能|梦见|谎称|假装|没能|未能|没有|尚未|并未|[不没未])[:：，,「“\s]*$/u.test(prefix)
            && !/^(?:吗|么|的话|就好|的传闻|的传言|的谣言)/u.test(suffix)) return suffix;
    }
    return null;
}

function contradictsReceipt(tail, target, channel) {
    for (const part of tail.split(/[，,。；;！!\n]|但是?|然而/u)) {
        if (!failedDelivery.test(part)) continue;
        const clause = part.replace(/^(?:后来|随后|不过|其实|最终|却|实际|证实|确认|发现)*/u, '');
        const subject = [target, channel, '这封信', '这则消息'].find(name => clause.startsWith(name));
        if (!subject) continue;
        const rest = clause.slice(subject.length);
        if (/^(?:却|仍|还|其实|实际|尚|并|被|在|未|没|已)/u.test(rest)
            && !/另一|其他|(?:收到|送达)[\p{L}]{2,12}(?:消息|通知|公告)/u.test(rest)) return true;
    }
    return false;
}

function receiptClauses(note, source) {
    const statements = [];
    const suffix = receiptContext(note.evidence, source);
    if (suffix === null) return statements;
    const template = note.evidence.replaceAll(note.observable, '\x01').replaceAll(note.channel, '\x02')
        .replace(/「\x01」|“\x01”|『\x01』|"\x01"/gu, '\x01')
        .replace(/\x02[，,](?:得知|获悉|内容是|上面写着|上写着|称)/gu, '\x02')
        .replace(/[：:\s]+(?=\x01)/gu, '');
    for (const line of template.matchAll(/[^。；;！!\n]+/gu)) {
        const sentence = line[0];
        if (uncertainReceipt.test(sentence) || /(?:后来|随后|其实|实际|最终)?(?:证实|确认|发现)(?:并未|尚未|未能|没能|没有)(?:收到|送达)/u.test(sentence)) continue;
        for (const match of sentence.matchAll(/[^，,但而]+/gu)) {
            let part = match[0];
            if (!part.includes('\x02') || part.split('\x01').length !== 2 || failedDelivery.test(part)) continue;
            part = part.replace(/(?:通过|从|经由?|在)\x02(?:中|里|上)?(?=得知|获悉|听到|知晓)/u, '').replaceAll('\x02', '');
            const marker = note.delivery === 'rumor' ? rumorMarker : note.delivery === 'corrected' ? correctionMarker : null;
            if (marker && !marker.test(part)) continue;
            if (marker) part = part.replace(marker, '');
            if (speculativeDelivery.test(part) || /流言|谣传|澄清|更正|纠正|辟谣|提到|说起|另一|另外|谈及/u.test(part)) continue;
            const tail = template.slice(line.index + match.index + match[0].length).replaceAll('\x02', () => note.channel) + suffix;
            statements.push({ part, tail, channel: note.channel });
        }
    }
    return statements;
}

function versionReceived(statements, target, regional) {
    return statements.some(({ part, tail, channel }) => {
        if (contradictsReceipt(tail, target, channel)) return false;
        const [before, after] = part.split('\x01');
        if (/(?:送达|送到|送至|传到|传至|传入|传遍|交到|递交给)/u.test(after)) {
            const recipients = after.replace(/^(?:已|已经|也|均|终于|顺利|成功)*(?:送达|送到|送至|传到|传至|传入|传遍|交到|递交给)(?:了|给)?/u, '');
            return recipients !== after && !recipients.includes('的')
                && recipients.replace(/(?:手中|本人|手里)$/u, '').split(nameList).includes(target);
        }
        // A person taking a letter in a town is not a bulletin reaching the town.
        if (regional || !/^(?:消息|通知|公告)?$/u.test(after)) return false;
        const subject = before.replace(timePrefix, '');
        const at = subject.indexOf(target);
        if (at < 0 || (at && !nameList.test(subject[at-1]))) return false;
        const predicate = subject.slice(at + target.length).replace(/^[、和与及][\p{L}\d·、]{1,120}?(?=都|均|也|已|终于|收|接|得知|获悉|听到|签收)/u, '')
            .replace(/^(?:终于|已经|刚刚|随后)(?=在)/u, '');
        if (/看到|看见|亲眼|听到.+收|目睹|在场|见证|旁观|听见|得知.+收/u.test(predicate)) return false;
        if (!receivedBy.test(predicate)) return false;
        return /^(?:了|的|中|发来的|传来的|内容是|称|说|写着|上写着|通知|消息|关于|有关|是|一则|一条|一封){0,6}$/u.test(predicate.replace(receivedBy, ''));
    });
}

// Legacy notes often quote the dispatch and a separate acknowledgement.
function received(quote, target, audience, regional, message, channel) {
    let confirmed = false;
    for (const part of quote.split(/[，,。；;！!\n]|但是?|然而|而非?/u)) {
        if (speculativeDelivery.test(part)) continue;
        if (!part.includes(target)) {
            // A later contradiction about the dispatch itself also matters.
            // Do not transfer another named recipient's failure to this one.
            const subject = [message, channel].find(term => term && part.startsWith(term));
            if (confirmed && subject && failedDelivery.test(part)
                && /^(?:却|仍|还|其实|实际|尚|并|被|在|未|没)/u.test(part.slice(subject.length))
                && !audience.some(name => part.includes(name))) confirmed = false;
            continue;
        }
        const start = part.indexOf(target);
        let before = part.slice(0, start);
        let after = part.slice(start + target.length);
        // Lists can occur on either side of a shared delivery predicate.
        while (/[、和与及]$/u.test(before)) {
            const name = audience.find(other => before.endsWith(other, before.length - 1));
            if (!name) break;
            before = before.slice(0, -name.length - 1);
        }
        while (/^[、和与及]/u.test(after)) {
            const name = audience.find(other => after.startsWith(other, 1));
            if (!name) break;
            after = after.slice(name.length + 1);
        }
        const direct = deliveredTo.test(before);
        const receipt = receivedBy.test(after);
        if (otherMessage(part, before, after, message)) continue;
        if (failedDelivery.test(part)) { confirmed = false; continue; }
        if (!direct && !(receipt && (!regional || before.endsWith('在') || /收到|接获|接到/u.test(after)))) continue;
        confirmed = true;
    }
    return confirmed;
}

export function checkDelivery(note, fromModel = false, source) {
    if (!note.knownBy?.length && !note.knownIn?.length) return note;
    const quote = note.evidence || '';
    // Old records may lack the original receipt language. Retain their explicit
    // scope unless their own evidence contradicts it or only describes dispatch.
    const failed = failedDelivery.test(quote);
    const otherTitle = /消息|通知|情报|密信|公告/u.test(quote) && !quote.includes(note.observable);
    const disputed = deliveryVerb.test(quote) && (speculativeDelivery.test(quote) || otherTitle);
    if (!note.delivery && !fromModel && !failed && !disputed && !/寄出|发出|寄往|发往|寄给/u.test(quote)) return note;
    const fields = { ...note };
    const statements = note.delivery && receipts.includes(note.delivery) && note.kind === 'observed'
        && note.observable && quote.includes(note.observable) && quote.includes(note.channel) ? receiptClauses(note, source) : [];
    const relevant = !fromModel || (!note.delivery && receiptContext(quote, source) !== null && quote.includes(note.channel)
        && (!note.observable || quote.includes(note.observable) || quote.includes(note.thread)));
    for (const [key, pending] of [['knownBy', 'unconfirmedBy'], ['knownIn', 'unconfirmedIn']]) {
        const names = note[key];
        if (!names?.length) continue;
        const originals = key === 'knownBy' && !fromModel && note.receivedAs?.length === names.length ? note.receivedAs : names;
        const verified = names.filter((name, index) => {
            if (note.delivery) return versionReceived(statements, originals[index], key === 'knownIn');
            // A previously normalized ledger key may differ from the name in
            // the quote. A contradicting legacy record still fails closed.
            if (!fromModel && !quote.includes(name) && (!failed || note[pending]?.length)) {
                return deliveryVerb.test(quote) && !speculativeDelivery.test(quote);
            }
            return relevant && received(quote, name, names, key === 'knownIn', note.observable, note.channel);
        });
        if (verified.length === names.length) continue;
        fields[key] = verified;
        if (key === 'knownBy' && fields.receivedAs) fields.receivedAs = originals.filter((_, i) => verified.includes(names[i]));
        fields[pending] = [...new Set([...(fields[pending] || []), ...names.filter(name => !verified.includes(name))])];
    }
    if (!fields.knownBy?.length && !fields.knownIn?.length) delete fields.knownAt;
    return fields;
}
