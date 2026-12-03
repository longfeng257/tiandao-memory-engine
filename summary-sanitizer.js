const MAX_JSON_SCAN_CHARS = 2_000_000;
const MAX_JSON_CANDIDATES = 20;

function tryParseJsonObject(candidate) {
    const attempts = [candidate];
    // 兼容模型常见的轻微 JSON 瑕疵：尾逗号、中文引号包裹的键。
    attempts.push(candidate
        .replace(/,\s*([}\]])/g, "$1")
        .replace(/[“”]([^“”\n]+)[“”]\s*:/g, '"$1":'));
    for (const attempt of attempts) {
        try {
            const parsed = JSON.parse(attempt);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch (_) { /* 尝试下一种修复方式 */ }
    }
    return null;
}

/**
 * 从独立 API 返回文本中安全解析 JSON。
 * 兼容 Markdown 代码块、前后说明文字以及少量尾逗号等常见格式漂移。
 */
export function safeParseJSON(text) {
    if (!text) return null;
    const source = String(text).trim();
    const cleaned = source.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

    const direct = tryParseJsonObject(cleaned);
    if (direct) return direct;

    let firstBrace = cleaned.indexOf("{");
    let scanBudget = MAX_JSON_SCAN_CHARS;
    let candidateCount = 0;
    while (firstBrace !== -1 && scanBudget > 0 && candidateCount < MAX_JSON_CANDIDATES) {
        candidateCount++;
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = firstBrace; i < cleaned.length; i++) {
            if (--scanBudget < 0) return null;
            const ch = cleaned[i];
            if (inString) {
                if (escaped) {
                    escaped = false;
                } else if (ch === "\\") {
                    escaped = true;
                } else if (ch === '"') {
                    inString = false;
                }
                continue;
            }
            if (ch === '"') {
                inString = true;
            } else if (ch === "{") {
                depth++;
            } else if (ch === "}") {
                depth--;
                if (depth === 0) {
                    const candidate = cleaned.slice(firstBrace, i + 1);
                    const parsed = tryParseJsonObject(candidate);
                    if (parsed) return parsed;
                    break;
                }
            }
        }
        firstBrace = cleaned.indexOf("{", firstBrace + 1);
    }

    console.error(`[Tiandao Memory] JSON parse failed (${String(text).length} chars)`);
    return null;
}

export const SUMMARY_FACTS_ONLY_RULE = '只总结已经发生的剧情事实；全程只用中性直述的白描，不评价、不升华、不写氛围、张力、隐喻、意象、心理猜测或任何修辞性形容，不添加原文没有的修饰词。最后一项事实写完立即停止。即使原文结尾包含这些内容也不要照搬：XX（user）尚未回应、等待玩家回应、故事停在/定格于、张力升腾、密会在火光中推向更深一层。已提出的问题和明确约定可以保留，但不要补充未回应、等待答复、下一步会怎样等收尾。';

const SUMMARY_FLOURISH_PATTERNS = [
    /(?:两人|二人|双方|彼此|他们|她们)[^。！？!?\n]{0,40}(?:情感|情愫|暧昧|张力|火花)[^。！？!?\n]{0,30}(?:升腾|升温|蔓延|流动|发酵|暗涌|弥漫)/,
    /空气中(?:似乎|仿佛|好像)?(?:弥漫|充斥)[^。！？!?\n]{0,40}(?:暧昧|旖旎|微妙|难言|说不清|氛围)/,
    /(?:暧昧|情感张力|情愫|旖旎|微妙)的(?:氛围|气息|张力)[^。！？!?\n]{0,30}(?:弥漫|升腾|流动|蔓延|发酵)/,
    /(?:这一刻|此时|此刻)[^。！？!?\n]{0,20}(?:仿佛|似乎)[^。！？!?\n]{0,40}(?:定格|凝固|静止)/,
    /(?:张力|暧昧|情愫|氛围|气氛)[^。！？!?\n]{0,24}(?:升腾|升温|蔓延|流动|发酵|暗涌|弥漫|加深|浓烈)/,
    /(?:密会|会面|关系|故事|剧情|气氛|氛围)[^。！？!?\n]{0,36}(?:推向|走向|迈向|进入)[^。！？!?\n]{0,14}(?:更深|新阶段|高潮|未知)/,
    /^(?:而|但|此时|此刻|目前|仍然|依然)?[^“”「」『』"\n]{0,35}?(?:尚未|还未|仍未|未曾|暂未|并未|没有)(?:作出|做出|给出|进行)?(?:回应|回答|答复|表态)[。！？!?]*$/,
    /^(?:而|但)?[^“”「」『』"\n]{0,30}(?:等待|等候|等着)[^“”「」『』"\n]{0,20}(?:回应|回答|答复|表态|下一步行动)[。！？!?]*$/,
    /^(?:故事|剧情|画面|场景|本轮|这一幕)[^。！？!?\n]{0,12}(?:停在|停留在|停留于|定格|结束于|戛然而止)/,
    /^(?:接下来|下一步|之后会|究竟会|至于[^。！？!?\n]{0,20}如何)[^。！？!?\n]{0,50}(?:如何|怎样|何去何从|有待|等待|未知|未完|继续)/,
];

// Keep dialogue/evidence intact and ignore punctuation inside balanced quotes.
function splitSummaryOutsideQuotes(text, separators) {
    const closing = { '“': '”', '「': '」', '『': '』', '‘': '’', '"': '"' };
    const quotes = [];
    const parts = [];
    let start = 0, probe = '';
    for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (char === quotes.at(-1) && text[index - 1] !== '\\') {
            quotes.pop();
            // A quoted sentence can end before the next narrator sentence without an extra full stop.
            if (!quotes.length && separators.includes('。')
                && /[。！？!?][”」』’"]+$/.test(text.slice(start, index + 1))
                && !/[，,；;。！？!?：:]/.test(text[index + 1] || '')) {
                parts.push({ text: text.slice(start, index + 1), separator: '', probe });
                start = index + 1;
                probe = '';
            }
            continue;
        }
        if (closing[char] && text[index - 1] !== '\\') {
            quotes.push(closing[char]);
            if (quotes.length === 1) probe += ' ';
            continue;
        }
        if (quotes.length) continue;
        const numericComma = char === ',' && /\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || '');
        if (separators.includes(char) && !numericComma) {
            parts.push({ text: text.slice(start, index), separator: char, probe });
            start = index + 1;
            probe = '';
        } else probe += char;
    }
    if (start < text.length) parts.push({ text: text.slice(start), separator: '', probe });
    return parts;
}

/** Delete narrative filler without rewriting adjacent facts, quotes or numbers. */
export function sanitizeSummaryFlourish(text) {
    const raw = String(text ?? "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return "";
    const kept = [];
    for (const sentence of splitSummaryOutsideQuotes(raw, '。！？!?\n')) {
        const clauses = splitSummaryOutsideQuotes(sentence.text, '，,；;');
        const factual = clauses.filter(clause => {
            if (!clause.text.trim()) return false;
            // Quoted evidence has an attribution outside quotes. Bare quoted filler is still filler.
            const probe = clause.probe.trim()
                || clause.text.trim().replace(/^["“「『‘]+|["”」』’]+$/g, '').trim();
            return !SUMMARY_FLOURISH_PATTERNS.some(pattern => pattern.test(probe));
        });
        if (!factual.length) continue;
        if (factual.length === clauses.length) kept.push(sentence.text + sentence.separator);
        else kept.push(factual.map((clause, index) => clause.text.trim()
            + (index < factual.length - 1 ? clause.separator : sentence.separator)).join(''));
    }
    return kept.join('').trim();
}
