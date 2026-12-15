// Only story text from this turn may attest to a change. Keep speakers and hidden
// fragments separate so concatenation cannot manufacture a matching quote.
const compact = value => value.normalize('NFKC').replace(/\s+/gu, '');
const fingerprint = value => compact(value).toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
const privateText = /私下|私密|秘密|隐瞒|内心|心中|心里|心想|暗想|暗自|独白|心声|腹诽|不为人知|不让.{0,12}知道|瞒着|真实动机|暗中|偷偷|不敢告诉|未说出口|\b(?:private|secret|thoughts?|thinking|reasoning)\b/i;

export function isPrivateGrowth(value) {
    return typeof value === 'string' && privateText.test(value);
}

export function growthSource(sourceText) {
    const parts = (Array.isArray(sourceText) ? sourceText : [sourceText])
        .filter(value => typeof value === 'string')
        .flatMap(value => value.split(/<(?:suwei_state|think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/(?:suwei_state|think|thinking|reasoning)\s*>|$)/gi));
    const story = parts.map(compact);
    const publicStory = parts.flatMap(part => part.split(/<private\b[^>]*>[\s\S]*?(?:<\/private\s*>|$)/gi))
        .flatMap(part => part.split(/[。！？\n]/)).filter(sentence => !privateText.test(sentence)).map(compact);
    return {
        verifies(value) {
            const quote = compact(value);
            return fingerprint(quote).length >= 3 && story.some(part => part.includes(quote));
        },
        visible(value) {
            const quote = compact(value).replace(/[。！？]+$/, '');
            return quote.length >= 2 && publicStory.some(part => part.includes(quote));
        },
    };
}

export function independentGrowth(first, second) {
    if (!first?.sourceRound || second.sourceRound <= first.sourceRound || first.state !== second.state) return false;
    const a = fingerprint(first.evidence), b = fingerprint(second.evidence);
    return !a.includes(b) && !b.includes(a);
}

export function safeGrowthCue(value, point) {
    if (typeof value !== 'string' || value.length > 120 || /[<>\x00-\x1f]/.test(value) || privateText.test(value)) return false;
    const cue = fingerprint(value);
    return cue && ![point.state, point.evidence, point.residue].some(field => field && cue.includes(fingerprint(field)));
}

// Inputs have already been stripped of model-supplied phase, support, signal and history.
// Keep a single live counterexample beside a stable baseline. Only the same proposed
// state can corroborate it. Returning to the baseline clears the counterexample.
export function advanceGrowth(old, entry, source, pointOf) {
    if (!source.verifies(entry.evidence)) return old;
    for (const key of ['behavior', 'publicReason']) {
        if (entry[key] && (!safeGrowthCue(entry[key], entry) || !source.visible(entry[key]))) delete entry[key];
    }
    const baseline = old?.phase === 'tentative' ? undefined : old;
    const signal = baseline ? baseline.signal : old;
    if (baseline?.state === entry.state) {
        if (!baseline.signal) return baseline;
        const result = { ...baseline };
        delete result.signal;
        return result;
    }
    if (signal?.state === entry.state && !entry.turningPoint && !independentGrowth(signal, entry)) return old;
    if (!entry.turningPoint && signal?.state !== entry.state) {
        entry.phase = 'tentative';
        delete entry.before;
        return baseline ? { ...baseline, signal: pointOf(entry) } : entry;
    }
    entry.phase = 'stable';
    if (!entry.turningPoint) entry.support = pointOf(signal);
    if (baseline) {
        entry.before = baseline.state;
        entry.history = [...(baseline.history || []), pointOf(baseline)];
    }
    return entry;
}

export function growthSituationMatches(situation, contextText) {
    if (!situation) return true;
    const context = fingerprint([contextText].flat().filter(value => typeof value === 'string').join(' '));
    return situation.split(/[、,，|/]/).some(term => {
        const cue = fingerprint(term).replace(/^(?:每当|遇到|听到|提到|谈及|谈到|面对|当)/, '').replace(/(?:的时候|之时|时)$/, '');
        return cue.length >= 2 && context.includes(cue);
    });
}
