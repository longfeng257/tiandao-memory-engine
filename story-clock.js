const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();

function ordinalDay(value) {
    const match = value.match(/^第?\s*(\d{1,7}|[一二三四五六七八九两]?十[一二三四五六七八九]?|[一二三四五六七八九两])\s*[天日]$/u);
    if (!match) return null;
    const digits = match[1].replace(/两/g, '二').replace(/[一二三四五六七八九]/g,
        digit => '一二三四五六七八九'.indexOf(digit) + 1);
    const [tens, units] = digits.split('十');
    const day = units === undefined ? Number(tens) : Number(tens || 1) * 10 + Number(units);
    return Number.isSafeInteger(day) && day > 0 ? day : null;
}

export function parseStoryTime(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const stamp = fold(value);
    const clock = stamp.match(/(?:\s+|t|(?<=[日天]))([01]?\d|2[0-3]):([0-5]\d)$/u);
    const date = clock ? stamp.slice(0, clock.index).trim() : stamp;
    const minute = clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
    const ordinal = ordinalDay(date);
    if (ordinal !== null) return { calendar: 'ordinal', day: ordinal, minute, precision: minute === null ? 'day' : 'minute' };

    const calendar = date.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/u)
        ?? date.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/u);
    if (!calendar) return null;
    const [, yearText, monthText, dayText] = calendar;
    const year = Number(yearText), month = Number(monthText), day = Number(dayText);
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
    return { calendar: 'gregorian', day: Date.UTC(year, month - 1, day) / 86400000,
        minute, precision: minute === null ? 'day' : 'minute' };
}

// Include an attached clock so separate times on the same day stay distinct.
export function storyTimeMentions(text) {
    const pattern = /(?:第\s*[\d一二三四五六七八九十两]+\s*[天日]|(?<!\d)\d{4}(?:年\d{1,2}月\d{1,2}日|[-/.]\d{1,2}[-/.]\d{1,2}))(?:[ \tTt]*\d{1,2}:\d{2})?(?!\d)/gu;
    return [...text.normalize('NFKC').matchAll(pattern)].map(([value]) => value).filter(parseStoryTime);
}

export function compareStoryTime(left, right) {
    return compareParsedStoryTime(parseStoryTime(left), parseStoryTime(right));
}

export function compareParsedStoryTime(a, b) {
    if (!a || !b || a.calendar !== b.calendar) return 'incomparable';
    if (a.day !== b.day) return a.day < b.day ? 'before' : 'after';
    if (a.minute === b.minute) return 'same';
    if (a.minute === null || b.minute === null) return 'incomparable';
    return a.minute < b.minute ? 'before' : 'after';
}

export function isStoryTimeAtOrBefore(left, right) {
    const order = compareStoryTime(left, right);
    return order === 'before' || order === 'same';
}

export function isStoryTimeAtOrAfter(left, right) {
    const order = compareStoryTime(left, right);
    return order === 'after' || order === 'same';
}
