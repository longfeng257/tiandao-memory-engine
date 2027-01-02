const LLM_REQUEST_TIMEOUT_MS = 600_000;
const RESPONSE_BODY_TIMEOUT_MS = 600_000;
const MAX_LLM_REQUEST_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const MAX_COMPLETION_RESPONSE_CHARS = 1_000_000;
const MAX_RESPONSE_READ_CHARS = 16_000_000;

export const TIMEOUT_COMPLETION_CODES = new Set(["REQUEST_TIMEOUT", "RESPONSE_TIMEOUT"]);
export const NON_RETRYABLE_COMPLETION_CODES = new Set([
    ...TIMEOUT_COMPLETION_CODES,
    "EMPTY_STREAM_CONTENT",
    "STREAM_PARSE_ERROR",
    "STREAM_INCOMPLETE",
    "RESPONSE_TOO_LARGE",
    "TAVERN_CONNECTION",
    "API_ERROR_RESPONSE",
]);

const jsonModeUnsupported = new Set();
const streamUnsupported = new Set();

export const diagnostics = {
    requests: 0, completed: 0, failed: 0, aborted: 0, summaryRetries: 0,
    durationMs: 0, promptTokens: 0, completionTokens: 0, usageKnown: 0, usageUnknown: 0,
    embeddingRequests: 0, embeddingCacheHits: 0, lastEmbeddingFailure: null,
};

export function getRuntimeDiagnostics() {
    return { ...diagnostics, lastEmbeddingFailure: diagnostics.lastEmbeddingFailure ? { ...diagnostics.lastEmbeddingFailure } : null };
}

export function normalizeTemperature(value) {
    if (value === '' || value === null || value === undefined) return 0.2;
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0.2;
    return Math.min(1.5, Math.max(0, numeric));
}

const numOr = (value, fallback) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
};

export function createAbortError() {
    const error = new Error("总结已停止");
    error.name = "AbortError";
    return error;
}

export function throwIfAborted(signal) {
    if (signal?.aborted) throw createAbortError();
}

// Use the same path for discovery, the connectivity test and actual requests.
// Preserve provider subpaths and query parameters, even on full endpoint URLs.
function apiBase(input) {
    const url = String(input || '').trim().split('#', 1)[0];
    const query = url.indexOf('?');
    const path = (query < 0 ? url : url.slice(0, query)).replace(/\/+$/, '');
    const base = path.replace(/(?<!\/)\/(?:chat\/completions|embeddings|models)$/iu, '');
    return { base, query: query < 0 ? '' : url.slice(query) };
}

export function apiEndpoint(input, resource) {
    const { base, query } = apiBase(input);
    return base + '/' + resource + query;
}

export function apiTransport(value) {
    return value === 'tavern' || value === 'direct' ? value : 'auto';
}

// Use ST's own OpenAI-compatible routes. A nonempty reverse_proxy makes ST
// use this request's key instead of the host's configured chat credentials.
export function tavernRequest(input, key, completion, context = globalThis.SillyTavern?.getContext?.()) {
    const { base, query } = apiBase(input);
    if (typeof context?.getRequestHeaders !== 'function' || !/^https?:\/\//iu.test(base) || query) return null;
    let url;
    try { url = new URL(base); } catch { return null; }
    if (url.username || url.password) return null;
    const headers = context.getRequestHeaders();
    if (!headers) return null;
    const body = { ...completion, chat_completion_source: 'openai', reverse_proxy: base, proxy_password: key };
    return {
        url: '/api/backends/chat-completions/' + (completion ? 'generate' : 'status'),
        options: { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error' },
    };
}

/**
 * 独立总结 API 的单阶段等待上限（响应头与响应体各一次）。
 * 留空使用内置默认值；0 或负数表示不设超时，由用户在总结进度框里手动停止。
 */
export function resolveLlmRequestTimeoutMs(settings = {}) {
    const raw = String(settings?.requestTimeoutSeconds ?? "").trim();
    if (raw === "") return LLM_REQUEST_TIMEOUT_MS;
    const seconds = Number(raw);
    if (!Number.isFinite(seconds)) return LLM_REQUEST_TIMEOUT_MS;
    if (seconds <= 0) return 0;
    return Math.min(
        MAX_LLM_REQUEST_TIMEOUT_MS,
        Math.max(1000, Math.round(seconds * 1000)),
    );
}

/**
 * 浏览器端带超时的 fetch。SillyTavern 的独立 API 或 Embedding 卡住时，
 * 不能让总结队列永久挂起。
 */
export async function fetchWithTimeout(
    url,
    options = {},
    timeoutMs = LLM_REQUEST_TIMEOUT_MS,
    externalSignal = null,
) {
    throwIfAborted(externalSignal);
    const controller = new AbortController();
    let timedOut = false;
    let rejectExternalAbort = null;
    let rejectTimeout = null;
    const externalAbortPromise = externalSignal
        ? new Promise((_, reject) => {
            rejectExternalAbort = reject;
        })
        : new Promise(() => {});
    const timeoutPromise = timeoutMs > 0
        ? new Promise((_, reject) => {
            rejectTimeout = reject;
        })
        : new Promise(() => {});
    const onExternalAbort = () => {
        controller.abort();
        rejectExternalAbort?.(createAbortError());
    };
    externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
    if (externalSignal?.aborted) onExternalAbort();
    const timer = timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
            rejectTimeout?.(new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`));
        }, timeoutMs)
        : null;
    try {
        return await Promise.race([
            fetch(url, { ...options, signal: controller.signal }),
            externalAbortPromise,
            timeoutPromise,
        ]);
    } catch (error) {
        if (externalSignal?.aborted) {
            throw createAbortError();
        }
        if (timedOut) {
            const error = new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
            error.code = "REQUEST_TIMEOUT";
            throw error;
        }
        throw error;
    } finally {
        if (timer !== null) clearTimeout(timer);
        externalSignal?.removeEventListener?.("abort", onExternalAbort);
    }
}

/**
 * fetch() resolve 只代表响应头已到，部分代理会继续挂住响应体。
 * 这里单独给 text()/json() 的读取过程加超时和外部取消。
 */
export async function readResponseText(
    response,
    timeoutMs = RESPONSE_BODY_TIMEOUT_MS,
    externalSignal = null,
    { maxChars = MAX_COMPLETION_RESPONSE_CHARS } = {},
) {
    throwIfAborted(externalSignal);
    const responseLimit = Number.isSafeInteger(maxChars) && maxChars > 0
        ? Math.min(maxChars, MAX_RESPONSE_READ_CHARS) : MAX_COMPLETION_RESPONSE_CHARS;
    const canReadText = typeof response?.text === "function";
    const canReadStream = typeof response?.body?.getReader === "function";
    if (!response || (!canReadText && !canReadStream)) return "";
    const contentLength = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(contentLength)
        && contentLength > responseLimit * 4) {
        throw createStreamError(
            "独立 API 响应内容过大，已中止；请检查渠道或改用非流式",
            "RESPONSE_TOO_LARGE",
        );
    }
    let reader = null;
    if (canReadStream) {
        try {
            reader = response.body.getReader();
        } catch (_) {
            reader = null;
        }
    }
    const decoder = reader ? new TextDecoder() : null;

    let timedOut = false;
    let rejectExternalAbort = null;
    let rejectTimeout = null;
    const externalAbortPromise = externalSignal
        ? new Promise((_, reject) => {
            rejectExternalAbort = reject;
        })
        : new Promise(() => {});
    const timeoutPromise = new Promise((_, reject) => {
        rejectTimeout = reject;
    });
    const cancelResponseBody = () => {
        try {
            const cancellation = reader
                ? reader.cancel?.()
                : response.body?.cancel?.();
            cancellation?.catch?.(() => {});
        } catch (_) {
            // 流已被读取端锁定时无法取消，仍拒绝等待并让上层结束任务。
        }
    };
    const onExternalAbort = () => {
        cancelResponseBody();
        rejectExternalAbort?.(createAbortError());
    };
    externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
    if (externalSignal?.aborted) onExternalAbort();
    const timer = timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            cancelResponseBody();
            rejectTimeout?.(new Error(`响应体读取超时（${Math.round(timeoutMs / 1000)} 秒）`));
        }, timeoutMs)
        : null;

    try {
        if (reader) {
            let text = "";
            while (true) {
                const chunk = await Promise.race([
                    reader.read(),
                    externalAbortPromise,
                    timeoutPromise,
                ]);
                if (externalSignal?.aborted) throw createAbortError();
                if (timedOut) {
                    throw createStreamError(
                        `响应体读取超时（${Math.round(timeoutMs / 1000)} 秒）`,
                        "RESPONSE_TIMEOUT",
                    );
                }
                if (chunk?.done) break;
                if (chunk?.value?.length) {
                    text += decoder.decode(chunk.value, { stream: true });
                    if (text.length > responseLimit) {
                        throw createStreamError(
                            "独立 API 响应内容过大，已中止；请检查渠道或改用非流式",
                            "RESPONSE_TOO_LARGE",
                        );
                    }
                }
            }
            text += decoder.decode();
            if (text.length > responseLimit) {
                throw createStreamError(
                    "独立 API 响应内容过大，已中止；请检查渠道或改用非流式",
                    "RESPONSE_TOO_LARGE",
                );
            }
            return text;
        }
        if (!canReadText) return "";
        const text = await Promise.race([
            response.text(),
            externalAbortPromise,
            timeoutPromise,
        ]);
        if (String(text || "").length > responseLimit) {
            throw createStreamError(
                "独立 API 响应内容过大，已中止；请检查渠道或改用非流式",
                "RESPONSE_TOO_LARGE",
            );
        }
        return text;
    } catch (error) {
        if (externalSignal?.aborted) throw createAbortError();
        if (timedOut) {
            const error = new Error(`响应体读取超时（${Math.round(timeoutMs / 1000)} 秒）`);
            error.code = "RESPONSE_TIMEOUT";
            throw error;
        }
        throw error;
    } finally {
        if (timer !== null) clearTimeout(timer);
        externalSignal?.removeEventListener?.("abort", onExternalAbort);
        cancelResponseBody();
        try {
            reader?.releaseLock?.();
        } catch (_) {
            // 某些实现不支持 releaseLock，忽略即可。
        }
    }
}

function parseRetryAfterMs(response) {
    const rawMs = response?.headers?.get?.("retry-after-ms");
    if (rawMs && Number.isFinite(Number(rawMs))) return Math.max(0, Number(rawMs));
    const raw = response?.headers?.get?.("retry-after");
    if (!raw) return 0;
    const seconds = Number(raw);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(raw);
    return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

function getErrorProbeText(text) {
    const raw = String(text || "");
    try {
        const data = JSON.parse(raw);
        const candidate = data?.error?.message
            || (typeof data?.error === "string" ? data.error : "")
            || data?.message
            || data?.detail
            || "";
        if (typeof candidate === "string" && candidate.trim()) {
            return candidate;
        }
    } catch (_) {
        // 非 JSON 错误体直接使用原文。
    }
    return raw;
}

export function maskSensitiveText(text, secret = "") {
    let masked = String(text || "");
    const rawSecret = String(secret || "").trim();
    if (rawSecret.length >= 4) {
        const replacement = rawSecret.length > 8
            ? `${rawSecret.slice(0, 3)}...${rawSecret.slice(-2)}`
            : "***";
        masked = masked.split(rawSecret).join(replacement);
    }
    return masked
        .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, match =>
            `${match.slice(0, 3)}...${match.slice(-2)}`
        )
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer ***");
}

function normalizeFinishReason(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_");
}

const OUTPUT_TRUNCATION_REASONS = new Set([
    "length",
    "max_tokens",
    "max_output_tokens",
    "max_completion_tokens",
    "token_limit",
    "model_length",
]);
const OUTPUT_BLOCKED_REASONS = new Set([
    "content_filter",
    "safety",
    "recitation",
    "blocked",
    "sensitive",
]);
const FEATURE_REJECTION_PATTERN = "(?:unsupported|not\\s+support(?:ed)?|does\\s+not\\s+support|invalid|unknown|unavailable|not\\s+allowed|disabled|not\\s+enabled)";
const FORMAT_FEATURE_PATTERN = "(?:response[_ -]?format|json[_ -]?object|structured\\s+output|json\\s+(?:mode|format|output))";
const STREAM_FEATURE_PATTERN = "(?:^|[^a-z])(?:stream(?:ing)?|sse|stream[ _]mode)(?:[^a-z0-9_-]|$)";
const FORMAT_REJECTION_RE = new RegExp(
    `${FORMAT_FEATURE_PATTERN}[\\s\\S]{0,80}${FEATURE_REJECTION_PATTERN}`
    + `|${FEATURE_REJECTION_PATTERN}[\\s\\S]{0,40}${FORMAT_FEATURE_PATTERN}`,
    "i",
);
const STREAM_REJECTION_RE = new RegExp(
    `${STREAM_FEATURE_PATTERN}[\\s\\S]{0,80}${FEATURE_REJECTION_PATTERN}`
    + `|${FEATURE_REJECTION_PATTERN}[\\s\\S]{0,40}${STREAM_FEATURE_PATTERN}`,
    "i",
);

function getResponseFinishReasons(data, choice) {
    return [...new Set([
        choice?.finish_reason,
        choice?.finishReason,
        choice?.native_finish_reason,
        data?.choices?.[0]?.native_finish_reason,
        data?.finish_reason,
        data?.finishReason,
        data?.candidates?.[0]?.finishReason,
        data?.candidates?.[0]?.finish_reason,
    ].map(normalizeFinishReason).filter(Boolean))];
}

function extractCompletionContent(value) {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
        return value
            .map(part => typeof part === "string" ? part : (part?.text || ""))
            .join("");
    }
    if (value && typeof value === "object" && typeof value.text === "string") {
        return value.text;
    }
    return "";
}

function getCompletionChoiceContent(choice) {
    if (!choice || typeof choice !== "object") return "";
    if (choice.delta && typeof choice.delta === "object") {
        const deltaContent = extractCompletionContent(choice.delta.content || choice.delta.text);
        if (deltaContent) return deltaContent;
    }
    if (choice.message && typeof choice.message === "object") {
        const messageContent = extractCompletionContent(choice.message.content || choice.text);
        if (messageContent) return messageContent;
    }
    return extractCompletionContent(choice.text);
}

function pickFinishReason(reasons, fallback = "") {
    return reasons.find(reason => OUTPUT_TRUNCATION_REASONS.has(reason))
        || reasons.find(reason => OUTPUT_BLOCKED_REASONS.has(reason))
        || reasons[0]
        || fallback;
}

function getCompletionResult(data) {
    const choice = data?.choices?.[0];
    return {
        content: getCompletionChoiceContent(choice).trim(),
        finishReason: pickFinishReason(getResponseFinishReasons(data, choice)),
        usage: data?.usage || null,
    };
}

function throwForBadFinishReason(result) {
    if (OUTPUT_TRUNCATION_REASONS.has(result.finishReason)) {
        const error = new Error(
            `模型输出被渠道提前截断（finish_reason=${result.finishReason}）；`
            + "当前未发送 max_tokens，请检查渠道默认输出上限或上下文窗口",
        );
        error.code = "OUTPUT_TRUNCATED";
        error.finishReason = result.finishReason;
        error.usage = result.usage || null;
        throw error;
    }
    if (OUTPUT_BLOCKED_REASONS.has(result.finishReason)) {
        const error = new Error(
            `模型输出被渠道安全策略中止（finish_reason=${result.finishReason}）`,
        );
        error.code = "OUTPUT_BLOCKED";
        error.finishReason = result.finishReason;
        error.usage = result.usage || null;
        throw error;
    }
}

function createStreamError(message, code = "STREAM_PARSE_ERROR") {
    const error = new Error(message);
    error.code = code;
    return error;
}

function assertCompletionResponseSize(text) {
    if (String(text || "").length > MAX_COMPLETION_RESPONSE_CHARS) {
        throw createStreamError(
            "独立 API 响应内容过大，已中止；请检查渠道或改用非流式",
            "RESPONSE_TOO_LARGE",
        );
    }
}

function discardResponseBody(response) {
    try {
        const cancellation = response?.body?.cancel?.();
        cancellation?.catch?.(() => {});
    } catch (_) {
        // 响应体已读完或已锁定时忽略。
    }
}

/**
 * 读取 OpenAI 兼容的 SSE / JSON 混合响应。
 * 标准 SSE 会增量拼接 delta；渠道忽略 stream 并直接返回 JSON 时也能兼容。
 */
async function readStreamingChatCompletion(response, timeoutMs, externalSignal, secret = "") {
    if (!response?.body || typeof response.body.getReader !== "function") {
        return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const state = {
        content: "",
        reasoningChars: 0,
        finishReason: "",
        usage: null,
        done: false,
        sawDeltaContent: false,
    };
    let rawText = "";
    let lineBuffer = "";
    let dataLines = [];
    let sawSseSyntax = false;
    let looksLikeJson = false;
    let timedOut = false;
    let readerCancelled = false;
    let rejectExternalAbort = null;
    let rejectIdleTimeout = null;
    let idleTimer = null;

    const externalAbortPromise = externalSignal
        ? new Promise((_, reject) => {
            rejectExternalAbort = reject;
        })
        : new Promise(() => {});
    const idleTimeoutPromise = timeoutMs > 0
        ? new Promise((_, reject) => {
            rejectIdleTimeout = reject;
        })
        : new Promise(() => {});

    const cancelReader = () => {
        if (readerCancelled) return;
        readerCancelled = true;
        try {
            const cancellation = reader.cancel?.();
            cancellation?.catch?.(() => {});
        } catch (_) {
            // 流已结束或已锁定，忽略取消异常。
        }
    };
    const onExternalAbort = () => {
        cancelReader();
        rejectExternalAbort?.(createAbortError());
    };
    const armIdleTimer = () => {
        if (timeoutMs <= 0) return;
        if (idleTimer !== null) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            timedOut = true;
            cancelReader();
            rejectIdleTimeout?.(new Error(
                `流式响应空闲超时（${Math.round(timeoutMs / 1000)} 秒）`,
            ));
        }, timeoutMs);
    };

    const consumeEventObject = (data) => {
        if (Array.isArray(data)) {
            for (const item of data) consumeEventObject(item);
            return;
        }
        if (!data || typeof data !== "object") return;
        if (data.error) {
            const rawError = data.error;
            let message = typeof rawError === "string" ? rawError : rawError?.message;
            if (!message) {
                try {
                    message = JSON.stringify(rawError);
                } catch (_) {
                    message = "未知错误";
                }
            }
            message = maskSensitiveText(message, secret).slice(0, 300);
            const error = new Error(`独立 API 流式请求失败: ${message}`);
            const status = Number(rawError.status ?? rawError.code);
            if (Number.isFinite(status)) error.status = status;
            throw error;
        }
        if (data.usage) state.usage = data.usage;
        const choice = data.choices?.[0];
        if (!choice) return;
        const reasons = getResponseFinishReasons(data, choice);
        if (reasons.length) {
            const currentSevere = OUTPUT_TRUNCATION_REASONS.has(state.finishReason)
                || OUTPUT_BLOCKED_REASONS.has(state.finishReason);
            const nextSevere = reasons.some(reason =>
                OUTPUT_TRUNCATION_REASONS.has(reason) || OUTPUT_BLOCKED_REASONS.has(reason)
            );
            if (!currentSevere || nextSevere) {
                state.finishReason = pickFinishReason(reasons, state.finishReason);
            }
        }
        const delta = choice.delta;
        const deltaPiece = delta && typeof delta === "object"
            ? extractCompletionContent(delta.content || delta.text)
            : "";
        if (deltaPiece) {
            state.content += deltaPiece;
            state.sawDeltaContent = true;
        } else if (!state.sawDeltaContent) {
            const messagePiece = extractCompletionContent(
                choice.message?.content || choice.text,
            );
            if (messagePiece) state.content += messagePiece;
        }
        const reasoning = extractCompletionContent(
            choice.delta?.reasoning_content
            || choice.delta?.reasoning
            || choice.delta?.thinking
            || choice.message?.reasoning_content
            || choice.message?.thinking,
        );
        if (reasoning) state.reasoningChars += reasoning.length;
    };

    const consumeEventPayload = (payload) => {
        const trimmed = String(payload || "").trim();
        if (!trimmed) return;
        if (trimmed === "[DONE]") {
            state.done = true;
            return;
        }
        let data = null;
        try {
            data = JSON.parse(trimmed);
        } catch (_) {
            throw createStreamError("流式响应返回了无法解析的数据块；请改用非流式，或检查渠道的流式格式");
        }
        consumeEventObject(data);
    };

    const dispatchEvent = () => {
        if (dataLines.length === 0) return;
        const payload = dataLines.join("\n");
        dataLines = [];
        consumeEventPayload(payload);
    };

    const handleSseLine = (line) => {
        if (state.done) return;
        if (line.charCodeAt(0) === 0xFEFF) line = line.slice(1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line.trim() === "[DONE]") {
            state.done = true;
            return;
        }
        if (line === "") {
            dispatchEvent();
            return;
        }
        if (line.startsWith(":")) {
            sawSseSyntax = true;
            return;
        }
        if (line.startsWith("data:")) {
            sawSseSyntax = true;
            let data = line.slice(5);
            if (data.startsWith(" ")) data = data.slice(1);
            if (dataLines.length === 0) {
                const trimmed = data.trim();
                if (trimmed === "[DONE]") {
                    state.done = true;
                    return;
                }
                let parsedData = null;
                try {
                    parsedData = JSON.parse(trimmed);
                } catch (_) {
                    // 可能是跨行 data 事件，继续缓冲。
                }
                if (parsedData !== null) {
                    consumeEventObject(parsedData);
                    return;
                }
            }
            dataLines.push(data);
            return;
        }
        if (/^(event|id|retry):/i.test(line)) {
            sawSseSyntax = true;
            return;
        }
        if (!sawSseSyntax) looksLikeJson = true;
    };

    const processBufferedLines = (flush = false) => {
        let consumed = 0;
        let lineEnd = -1;
        while (!looksLikeJson
            && !state.done
            && (lineEnd = lineBuffer.indexOf("\n", consumed)) !== -1) {
            const line = lineBuffer.slice(consumed, lineEnd);
            consumed = lineEnd + 1;
            handleSseLine(line);
        }
        if (consumed > 0) lineBuffer = lineBuffer.slice(consumed);
        if (flush && !looksLikeJson) {
            if (lineBuffer.length > 0) {
                handleSseLine(lineBuffer);
                lineBuffer = "";
            }
            dispatchEvent();
        }
    };

    const consumeJsonFallback = () => {
        const trimmed = rawText.trim().replace(/^\uFEFF/, "");
        if (!trimmed) return false;
        let data = null;
        try {
            data = JSON.parse(trimmed);
        } catch (_) {
            data = null;
        }
        if (data !== null) {
            consumeEventObject(data);
            return true;
        }
        const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (lines.length <= 1) return false;
        let consumed = false;
        for (const line of lines) {
            if (line === "[DONE]") break;
            let item = null;
            try {
                item = JSON.parse(line);
            } catch (_) {
                return false;
            }
            consumeEventObject(item);
            consumed = true;
        }
        return consumed;
    };

    externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
    if (externalSignal?.aborted) onExternalAbort();
    armIdleTimer();

    try {
        while (!state.done) {
            const chunk = await Promise.race([
                reader.read(),
                externalAbortPromise,
                idleTimeoutPromise,
            ]);
            if (externalSignal?.aborted) throw createAbortError();
            if (timedOut) {
                throw createStreamError(
                    `流式响应空闲超时（${Math.round(timeoutMs / 1000)} 秒）`,
                    "RESPONSE_TIMEOUT",
                );
            }
            if (chunk?.done) break;
            if (chunk?.value?.length) {
                armIdleTimer();
                const text = decoder.decode(chunk.value, { stream: true });
                rawText += text;
                assertCompletionResponseSize(rawText);
                if (!looksLikeJson) {
                    lineBuffer += text;
                    processBufferedLines(false);
                }
            }
        }
        if (!looksLikeJson) {
            if (!state.done) {
                lineBuffer += decoder.decode();
                processBufferedLines(true);
            } else {
                rawText += decoder.decode();
            }
        } else {
            rawText += decoder.decode();
        }
        let fellBackToJson = false;
        if (!state.content.trim() && !sawSseSyntax && rawText.trim()) {
            if (!consumeJsonFallback()) {
                throw createStreamError("流式响应不是有效的 SSE 或 JSON 格式；请改用非流式");
            }
            fellBackToJson = true;
        }
        // SSE stream closed before [DONE] and without an explicit finish_reason (premature EOF).
        // Never treat a truncated mid-stream JSON payload as a successful completion.
        if (sawSseSyntax && !state.done && !state.finishReason && !fellBackToJson) {
            throw createStreamError(
                "流式响应提前中断（未收到 [DONE] 或结束原因），为避免保存截断内容已中止；请重试或改用非流式",
                "STREAM_INCOMPLETE",
            );
        }
        const result = {
            content: state.content.trim(),
            finishReason: state.finishReason,
            usage: state.usage,
            reasoningChars: state.reasoningChars,
        };
        return result;
    } catch (error) {
        if (externalSignal?.aborted) throw createAbortError();
        if (timedOut) {
            throw createStreamError(
                `流式响应空闲超时（${Math.round(timeoutMs / 1000)} 秒）`,
                "RESPONSE_TIMEOUT",
            );
        }
        if (error?.code || error?.status) throw error;
        throw createStreamError(
            `流式响应读取中断：${String(error?.message || error)}`,
            "STREAM_INCOMPLETE",
        );
    } finally {
        if (idleTimer !== null) clearTimeout(idleTimer);
        externalSignal?.removeEventListener?.("abort", onExternalAbort);
        cancelReader();
        try {
            reader.releaseLock?.();
        } catch (_) {
            // 某些实现不支持 releaseLock，忽略即可。
        }
    }
}

export async function callIndependentLLM(settings, messages, options = {}) {
    const started = Date.now();
    try {
        const result = await performIndependentLLM(settings, messages, { ...options, returnMetadata: true });
        diagnostics.completed++;
        const input = Number(result.usage?.prompt_tokens ?? result.usage?.input_tokens);
        const output = Number(result.usage?.completion_tokens ?? result.usage?.output_tokens);
        if (Number.isFinite(input) && input >= 0 && Number.isFinite(output) && output >= 0) {
            diagnostics.promptTokens += input;
            diagnostics.completionTokens += output;
            diagnostics.usageKnown++;
        } else diagnostics.usageUnknown++;
        return options.returnMetadata ? result : result.content;
    } catch (error) {
        if (error?.name === "AbortError") diagnostics.aborted++;
        else diagnostics.failed++;
        throw error;
    } finally {
        diagnostics.durationMs += Math.max(0, Date.now() - started);
    }
}

async function performIndependentLLM(settings, messages, options = {}) {
    const signal = options.signal || null;
    throwIfAborted(signal);
    const baseUrl = (settings.apiUrl || "").trim();
    if (!baseUrl) {
        throw new Error("未配置独立总结 API 地址 (API URL)");
    }
    if (!settings.apiKey || !settings.apiKey.trim()) {
        throw new Error("未配置独立总结 API Key");
    }

    const endpoint = apiEndpoint(baseUrl, 'chat/completions');
    const viaTavern = settings.apiTransport === 'tavern';

    const modelName = (settings.model || "").trim();
    if (!modelName) {
        throw new Error("请在悬浮窗【溯微设置】中填写或选择总结模型 (Model)");
    }
    const requestTimeoutMs = numOr(options.timeoutMs, resolveLlmRequestTimeoutMs(settings));

    const body = {
        model: modelName,
        messages: messages,
        temperature: normalizeTemperature(settings.temperature),
    };
    const capabilityKey = `${viaTavern ? 'tavern' : 'direct'}|${endpoint}|${modelName}`;
    const jsonModeRequested = options.jsonMode === undefined
        ? settings.useJsonMode !== false
        : Boolean(options.jsonMode);
    // ST's OpenAI route constructs its own payload and does not pass response_format through.
    let useJsonMode = !viaTavern && jsonModeRequested && !jsonModeUnsupported.has(capabilityKey);
    let useStreaming = (options.stream === undefined
        ? String(settings.streamMode || "non_stream") === "stream"
        : Boolean(options.stream))
        && !streamUnsupported.has(capabilityKey);

    const buildRequestBody = () => {
        const payload = { ...body };
        if (useJsonMode) payload.response_format = { type: "json_object" };
        if (useStreaming) payload.stream = true;
        return payload;
    };

    const requestOptions = {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${settings.apiKey.trim()}`,
        },
    };
    const sendRequest = () => {
        const payload = buildRequestBody();
        if (viaTavern) {
            const request = tavernRequest(baseUrl, settings.apiKey.trim(), payload);
            if (!request) {
                const error = new Error('酒馆后端不可用或地址含查询参数，请检查 API 地址或切换到浏览器直连');
                error.code = 'TAVERN_CONNECTION';
                throw error;
            }
            diagnostics.requests++;
            return fetchWithTimeout(request.url, request.options, requestTimeoutMs, signal);
        }
        diagnostics.requests++;
        return fetchWithTimeout(endpoint, {
            ...requestOptions,
            body: JSON.stringify(payload),
        }, requestTimeoutMs, signal);
    };

    let response = await sendRequest();

    // 部分 OpenAI 兼容渠道不支持 response_format 或 stream；只有错误正文明确指向
    // 对应参数时才回退，避免模型名错误、鉴权失败或上下文超限被重复请求并重复计费。
    // 每个被拒绝的能力最多触发一轮降级，允许先去掉 JSON 模式、再去掉流式。
    let capabilityRetries = 0;
    while (!response.ok
        && [400, 422].includes(response.status)
        && (useJsonMode || useStreaming)
        && capabilityRetries < 2) {
        let probeText = "";
        try {
            const probe = typeof response.clone === "function" ? response.clone() : null;
            if (probe) {
                probeText = await readResponseText(probe, requestTimeoutMs, signal);
                assertCompletionResponseSize(probeText);
            }
        } catch (error) {
            if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
            if (NON_RETRYABLE_COMPLETION_CODES.has(error?.code)) throw error;
            // 探测失败时保留原错误，交给下面的统一错误处理。
        }
        const featureProbeText = getErrorProbeText(probeText);
        const formatRejected = useJsonMode && FORMAT_REJECTION_RE.test(featureProbeText);
        const streamRejected = useStreaming && STREAM_REJECTION_RE.test(featureProbeText);
        if (!formatRejected && !streamRejected) break;
        if (formatRejected) {
            jsonModeUnsupported.add(capabilityKey);
            useJsonMode = false;
        }
        if (streamRejected) {
            streamUnsupported.add(capabilityKey);
            useStreaming = false;
        }
        discardResponseBody(response);
        response = await sendRequest();
        capabilityRetries++;
    }

    if (!response.ok) {
        let errText = "";
        try {
            errText = await readResponseText(response, requestTimeoutMs, signal);
            assertCompletionResponseSize(errText);
        } catch (error) {
            if (signal?.aborted || error?.name === "AbortError") throw createAbortError();
            if (NON_RETRYABLE_COMPLETION_CODES.has(error?.code)) throw error;
        }
        const error = new Error(
            `独立 API 请求失败 (${response.status}): `
            + `${maskSensitiveText(errText, settings.apiKey).slice(0, 200)}`,
        );
        error.status = response.status;
        error.retryAfterMs = parseRetryAfterMs(response);
        throw error;
    }

    const responseContentType = response.headers?.get?.("content-type") || "";
    const responseLooksStreaming = /text\/event-stream|application\/(?:x-)?ndjson|application\/jsonl|application\/stream\+json/i
        .test(responseContentType);
    let result = null;
    if (useStreaming || responseLooksStreaming) {
        result = await readStreamingChatCompletion(
            response,
            requestTimeoutMs,
            signal,
            settings.apiKey,
        );
    }
    if (!result) {
        const responseText = await readResponseText(response, requestTimeoutMs, signal);
        assertCompletionResponseSize(responseText);
        let data = null;
        try {
            data = JSON.parse(responseText);
        } catch (_) {
            throw new Error("独立 API 返回了无法解析的响应体");
        }
        // ST can wrap an upstream refusal in an HTTP 200 response.
        if (data?.error) {
            const message = typeof data.error === 'string' ? data.error : data.error.message;
            const error = new Error('独立 API 请求失败，' + maskSensitiveText(message || '渠道拒绝请求，请检查地址、Key 和模型', settings.apiKey).slice(0, 160));
            error.code = 'API_ERROR_RESPONSE';
            throw error;
        }
        result = getCompletionResult(data);
    }

    throwForBadFinishReason(result);

    if ((useStreaming || responseLooksStreaming) && !result.content) {
        const error = createStreamError(
            result.reasoningChars > 0
                ? "流式响应只返回了思维链，没有返回最终摘要；请改用非流式，或检查渠道的流式字段"
                : "流式响应没有返回有效内容；请改用非流式或检查渠道",
            "EMPTY_STREAM_CONTENT",
        );
        error.reasoningChars = result.reasoningChars || 0;
        throw error;
    }

    if (options.returnMetadata) {
        return {
            content: result.content,
            finishReason: result.finishReason,
            usage: result.usage,
        };
    }
    return result.content;
}
