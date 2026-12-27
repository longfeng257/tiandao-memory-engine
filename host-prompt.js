import { stripStateUpdateBlocks } from "./state-protocol.js";

/**
 * 提取与清理模型输出的正文
 */
export function cleanMessageText(rawText, targetContentTagsStr = "", customStripTagsStr = "") {
    if (!rawText) return "";
    let text = stripStateUpdateBlocks(rawText);

    const targetTags = String(targetContentTagsStr || "")
        .split(/[,，\s]+/)
        .map(t => t.trim().replace(/^<|>$/g, ""))
        .filter(Boolean);

    if (targetTags.length > 0) {
        for (const tag of targetTags) {
            const safeTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const reg = new RegExp(`<${safeTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${safeTag}>`, "i");
            const match = text.match(reg);
            if (match && match[1] && match[1].trim()) {
                return match[1].trim();
            }
        }
    }

    const customTags = String(customStripTagsStr || "")
        .split(/[,，\s]+/)
        .map(t => t.trim().replace(/^<|>$/g, ""))
        .filter(Boolean);
    const allTags = Array.from(new Set(customTags));

    for (const tag of allTags) {
        const safeTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const reg = new RegExp(`<${safeTag}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${safeTag}>`, "gi");
        text = text.replace(reg, "");
    }

    return text.trim();
}

/**
 * 判断清理后的角色回复是否还包含可用于剧情归档的正文。
 *
 * 文生图插件有时会把图片标签、Markdown 图片或生成结果提示写进正文，
 * 这些内容不能单独构成一轮剧情。若同时存在自然语言，只移除媒体标记后
 * 仍会返回 true，避免误伤正常叙事。
 */
export function isSubstantiveStoryText(value) {
    let text = String(value ?? "")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, " ")
        .replace(/<img\b[^>]*>/gi, " ")
        .replace(/<image\b[^>]*>[\s\S]*?<\/image>/gi, " ")
        .replace(/<image\b[^>]*\/?\s*>/gi, " ")
        .replace(/<(?:generated-image|image-generation|image_result|image-result)\b[^>]*>[\s\S]*?<\/(?:generated-image|image-generation|image_result|image-result)>/gi, " ")
        .replace(/<(?:generated-image|image-generation|image_result|image-result)\b[^>]*\/?\s*>/gi, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/!\[[^\]]*\]\[[^\]]*\]/g, " ")
        .replace(/(?:^|\n)\s*\[[^\]]+\]:\s*(?:<[^>]+>|\S+)\s*(?=\n|$)/gim, " ")
        .replace(/(?:^|\n)\s*(?:data:image\/[^\s]+|image_url\s*[:：].*|image(?:_generation)?\s*[:：].*)\s*(?=\n|$)/gim, " ")
        .replace(/\{[^{}\r\n]*["']?(?:type|kind|format)["']?\s*[:：]\s*["']?(?:image|image_generation|generated_image)["']?[^{}\r\n]*\}/gim, " ")
        .replace(/\{[^{}\r\n]*(?:data:image\/|image_url\s*[:：]|generated[_-]?image\s*[:：])[^{}\r\n]*\}/gim, " ")
        .replace(/(?:^|\n)\s*(?:图片已生成|已生成图片|图像已生成|生成完成|出图完成)\s*[：:]\s*(?:https?:\/\/\S+|data:image\/\S+)\s*(?=\n|$)/gim, " ")
        .replace(/(?:^|\n)\s*(?:图片已生成|已生成图片|图像已生成|生成完成|出图完成)[。.!！]?\s*(?=\n|$)/gim, " ")
        .replace(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|svg)(?:\?[^\s]*)?/gi, " ")
        .replace(/^(?:(?:图片|图像)\s*(?:链接|地址)|出图链接|image(?:_url)?)[：:。.!！\s]*$/iu, "")
        .replace(/^(?:图片已生成|已生成图片|图像已生成|生成完成|出图完成)[：:。.!！\s]*$/iu, "")
        .trim();
    return text.length > 1 && /[\p{L}\p{N}]/u.test(text);
}
// Use the host engine so global, character and preset regex scopes stay native.
let hostRegexModule;
export async function loadHostPromptProcessor(ctx = {}) {
    let engine = ctx;
    if (typeof engine.getRegexedString !== 'function') {
        // Standalone/node consumers do not have a SillyTavern regex engine.
        if (typeof window === 'undefined') return text => String(text ?? '');
        hostRegexModule ||= import('../../regex/engine.js').catch(error => {
            hostRegexModule = null;
            throw new Error('无法加载酒馆发出正则，已停止以避免发送未过滤原文：' + error.message);
        });
        engine = await hostRegexModule;
    }
    const placement = engine.regex_placement || { USER_INPUT: 1, AI_OUTPUT: 2 };
    return (text, message, depth) => engine.getRegexedString(String(text ?? ''),
        message.is_user ? placement.USER_INPUT : placement.AI_OUTPUT, { isPrompt: true, depth });
}

// Shared summary visibility rule; legacy plugin-hidden story remains recoverable.
export function isStoryMessage(message, includeNativeHidden = false) {
    return Boolean(message && (!message.is_system || message.extra?.tiandao_hidden || includeNativeHidden));
}

export function createPromptTextReader(chat, processText, generationType = '', includeNativeHidden = false, canUseTools = true) {
    // Cache native prompt membership (1) and chronological fallback membership (2), not text.
    const visibilityFlags = message => {
        const hasTools = Array.isArray(message?.extra?.tool_invocations);
        return (message && (!message.is_system || (canUseTools && hasTools)) ? 1 : 0)
            | (isStoryMessage(message, includeNativeHidden) || hasTools ? 2 : 0);
    };
    let visibilitySnapshot = [];
    let depthByIndex = new Map();
    let fallbackDepths = new Map();
    let excludedIndex;
    const refreshDepths = () => {
        if (visibilitySnapshot.length === chat.length
            && visibilitySnapshot.every((flags, index) => flags === visibilityFlags(chat[index]))) return;
        visibilitySnapshot = Array.from(chat, visibilityFlags);
        const visible = [];
        for (let index = 0; index < visibilitySnapshot.length; index++) {
            if (visibilitySnapshot[index] & 1) visible.push(index);
        }
        excludedIndex = generationType === 'swipe' ? visible.pop() : undefined;
        depthByIndex = new Map(visible.map((index, position) =>
            [index, visible.length - position - (generationType === 'continue' ? 2 : 1)]));
        fallbackDepths = new Map();
        let following = 0;
        for (let index = chat.length - 1; index >= 0; index--) {
            fallbackDepths.set(index, following);
            if (visibilitySnapshot[index] & 2) following++;
        }
    };
    return index => {
        refreshDepths();
        const message = chat[index];
        const visibleToolMessage = !message?.is_user && Array.isArray(message?.extra?.tool_invocations);
        if ((!isStoryMessage(message, includeNativeHidden) && !visibleToolMessage) || index === excludedIndex) return '';
        // Legacy plugin-hidden turns remain valid summary input, retaining chronological depth.
        const depth = depthByIndex.get(index) ?? fallbackDepths.get(index);
        return processText(message.is_user ? message.mes : stripStateUpdateBlocks(message.mes), message, depth);
    };
}

export function preparePromptHistory(chat, processText, generationType = '', canUseTools = true) {
    const read = createPromptTextReader(chat, processText, generationType, false, canUseTools);
    const visible = chat.map((message, sourceIndex) => ({ message, sourceIndex }))
        .filter(({ message }) => message && (!message.is_system || (canUseTools && Array.isArray(message.extra?.tool_invocations))));
    if (generationType === 'swipe') visible.pop();
    return visible.map(({ message, sourceIndex }, index) => ({ ...message, index, mes: read(sourceIndex) }));
}
