const parseRange = value => {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(String(value || ''));
    if (!match) return null;
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) && end >= start ? { start, end } : null;
};

function hash64(value) {
    let hash = 14695981039346656037n;
    for (const code of String(value)) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(code.codePointAt(0))) * 1099511628211n);
    }
    return hash.toString(16).padStart(16, '0');
}

/** Build a revision fingerprint only from a complete, ordered L0 source span. */
export function buildSourceProvenance(archive, roundRange) {
    const range = parseRange(roundRange);
    if (!range || !Array.isArray(archive)) return null;
    const sources = archive.filter(item => {
        const sourceRange = parseRange(item?.roundRange);
        return item?.level === 0 && sourceRange && sourceRange.start >= range.start && sourceRange.end <= range.end
            && typeof item.text === 'string' && item.text.trim();
    }).sort((a, b) => parseRange(a.roundRange).start - parseRange(b.roundRange).start
        || parseRange(a.roundRange).end - parseRange(b.roundRange).end);
    let next = range.start;
    for (const item of sources) {
        const sourceRange = parseRange(item.roundRange);
        if (sourceRange.start !== next) return null;
        next = sourceRange.end + 1;
    }
    if (next !== range.end + 1) return null;
    const sourceIds = sources.map((item, index) => String(item.id || `${item.roundRange}:${item.startMessageId ?? index}`));
    const signatureSource = sources.map((item, index) => [sourceIds[index], String(item.roundRange),
        Number.isInteger(item.startMessageId) ? item.startMessageId : null,
        Number.isInteger(item.endMessageId) ? item.endMessageId : null, item.text]);
    return { sourceIds, sourceSignature: `l0-v1:${hash64(JSON.stringify(signatureSource))}` };
}
