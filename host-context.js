// Read-only bounded projection of SillyTavern persona, character card(s), and activated world info
// for summary/state disambiguation. Never mutates host objects or overrides current ledger state.

const MAX_SCOPES = 12;
const MAX_ENTRIES_PER_SCOPE = 60;
const MAX_PERSONA_CHARS = 1000;
const MAX_CARDS_CHARS = 2400;
const MAX_WORLD_INFO_CHARS = 2200;
const MAX_ENTRY_CHARS = 550;

const activatedWorldInfoByScope = new Map();

function cleanText(value) {
    return String(value ?? '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<\/?\s*(?:tiandao_memory_system|suwei_state)\b[^>]*>/gi, '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function substituteMacros(text, userName = '', charName = '') {
    let result = cleanText(text);
    if (!result) return '';
    if (userName) result = result.replace(/\{\{user\}\}/gi, userName);
    if (charName) result = result.replace(/\{\{char\}\}/gi, charName);
    return result;
}

function truncateText(text, maxChars) {
    if (!text || text.length <= maxChars) return text;
    return text.slice(0, Math.max(0, maxChars - 1)).trimEnd() + '…';
}

function normalizeKeys(value) {
    if (Array.isArray(value)) return value.map(item => String(item ?? '').trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(/[,，\n]+/).map(item => item.trim()).filter(Boolean);
    return [];
}

function normalizeWorldInfoEntry(raw) {
    if (!raw || typeof raw !== 'object' || raw.disable === true || raw.disabled === true) return null;
    const content = cleanText(raw.content ?? raw.text ?? '');
    if (!content) return null;
    const keys = normalizeKeys(raw.key ?? raw.keys);
    const secondaryKeys = normalizeKeys(raw.keysecondary ?? raw.secondaryKeys);
    const comment = cleanText(raw.comment ?? raw.name ?? raw.title ?? '');
    const world = cleanText(raw.world ?? '');
    const uid = raw.uid !== undefined && raw.uid !== null ? String(raw.uid) : '';
    const signature = `${world}::${uid}::${comment}::${content.slice(0, 80)}`;
    return {
        signature,
        world,
        uid,
        comment,
        keys,
        secondaryKeys,
        constant: raw.constant === true,
        content,
    };
}

export function recordActivatedWorldInfo(scopeKey, payload) {
    if (!scopeKey || typeof scopeKey !== 'string') return 0;
    const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.entries) ? payload.entries : []);
    if (!list.length) return 0;
    let store = activatedWorldInfoByScope.get(scopeKey);
    if (!store) {
        if (activatedWorldInfoByScope.size >= MAX_SCOPES) {
            const oldest = activatedWorldInfoByScope.keys().next().value;
            activatedWorldInfoByScope.delete(oldest);
        }
        store = new Map();
        activatedWorldInfoByScope.set(scopeKey, store);
    } else {
        activatedWorldInfoByScope.delete(scopeKey);
        activatedWorldInfoByScope.set(scopeKey, store);
    }
    let added = 0;
    const now = Date.now();
    for (const raw of list) {
        const entry = normalizeWorldInfoEntry(raw);
        if (!entry) continue;
        if (store.has(entry.signature)) store.delete(entry.signature);
        store.set(entry.signature, { ...entry, seenAt: now });
        added++;
        while (store.size > MAX_ENTRIES_PER_SCOPE) {
            const oldestEntry = store.keys().next().value;
            store.delete(oldestEntry);
        }
    }
    return added;
}

export function clearActivatedWorldInfo(scopeKey = '') {
    if (!scopeKey) activatedWorldInfoByScope.clear();
    else activatedWorldInfoByScope.delete(scopeKey);
}

function readCharacterFields(char, userName) {
    if (!char || typeof char !== 'object') return null;
    const name = cleanText(char.name ?? char.data?.name ?? '');
    const data = char.data && typeof char.data === 'object' ? char.data : {};
    const description = substituteMacros(char.description ?? data.description ?? '', userName, name);
    const personality = substituteMacros(char.personality ?? data.personality ?? '', userName, name);
    const scenario = substituteMacros(char.scenario ?? data.scenario ?? '', userName, name);
    if (!name && !description && !personality && !scenario) return null;
    return { name, description, personality, scenario };
}

function resolveCharactersForContext(ctx, dialogueText = '', knownNames = []) {
    const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
    const userName = cleanText(ctx?.name1 ?? '');
    if (ctx?.groupId) {
        const groups = Array.isArray(ctx?.groups) ? ctx.groups : [];
        const group = groups.find(item => item && item.id === ctx.groupId);
        if (group) {
            const disabled = new Set(Array.isArray(group.disabled_members) ? group.disabled_members : []);
            const members = Array.isArray(group.members) ? group.members : [];
            const matched = [];
            const seen = new Set();
            for (const member of members) {
                if (disabled.has(member)) continue;
                const found = characters.find(item => item && (item.avatar === member || item.name === member));
                if (!found || seen.has(found)) continue;
                seen.add(found);
                const parsed = readCharacterFields(found, userName);
                if (parsed) matched.push(parsed);
            }
            const haystack = `${dialogueText}\n${knownNames.join('\n')}`.toLowerCase();
            matched.sort((a, b) => {
                const aHit = a.name && haystack.includes(a.name.toLowerCase()) ? 1 : 0;
                const bHit = b.name && haystack.includes(b.name.toLowerCase()) ? 1 : 0;
                return bHit - aHit;
            });
            if (matched.length) return matched.slice(0, 6);
        }
    }
    const active = ctx?.characterId !== undefined && ctx?.characterId !== null
        ? characters[ctx.characterId]
        : null;
    const parsed = readCharacterFields(active, userName);
    return parsed ? [parsed] : [];
}

function formatCharacterCards(cards) {
    if (!cards.length) return '';
    const perCardBudget = Math.max(450, Math.floor(MAX_CARDS_CHARS / cards.length));
    const blocks = [];
    let used = 0;
    for (const card of cards) {
        if (used >= MAX_CARDS_CHARS) break;
        const parts = [];
        if (card.name) parts.push(`角色名：${card.name}`);
        if (card.description) parts.push(`设定：${truncateText(card.description, Math.floor(perCardBudget * 0.65))}`);
        if (card.personality) parts.push(`性格：${truncateText(card.personality, Math.floor(perCardBudget * 0.3))}`);
        if (card.scenario) parts.push(`场景：${truncateText(card.scenario, Math.floor(perCardBudget * 0.25))}`);
        const block = truncateText(parts.join('\n'), Math.min(perCardBudget, MAX_CARDS_CHARS - used));
        if (block) {
            blocks.push(block);
            used += block.length + 2;
        }
    }
    return blocks.join('\n\n');
}

function selectRelevantWorldInfo(scopeKey, ctx, options, userName, charName) {
    const rawCached = scopeKey && activatedWorldInfoByScope.has(scopeKey)
        ? [...activatedWorldInfoByScope.get(scopeKey).values()]
        : [];
    const direct = (Array.isArray(options.worldInfoEntries) ? options.worldInfoEntries
        : Array.isArray(ctx?.worldInfoEntries) ? ctx.worldInfoEntries : [])
        .map(normalizeWorldInfoEntry)
        .filter(Boolean);
    const merged = new Map();
    for (const entry of [...rawCached, ...direct]) {
        if (merged.has(entry.signature)) merged.delete(entry.signature);
        merged.set(entry.signature, entry);
    }
    if (!merged.size) return '';
    const haystack = [
        options.dialogueText || '',
        userName,
        charName,
        ...(Array.isArray(options.knownCharacterNames) ? options.knownCharacterNames : []),
    ].join('\n').toLowerCase();
    const candidates = [...merged.values()].reverse().map(entry => {
        const keywords = [...entry.keys, ...entry.secondaryKeys, entry.comment]
            .map(term => substituteMacros(term, userName, charName).toLowerCase())
            .filter(term => term.length >= 2);
        const keywordHit = keywords.some(term => haystack.includes(term));
        const unkeyed = keywords.length === 0;
        return { entry, keywordHit, unkeyed, score: (entry.constant ? 2 : 0) + (keywordHit ? 3 : 0) + (unkeyed ? 1 : 0) };
    }).filter(item => item.score > 0);
    candidates.sort((a, b) => b.score - a.score);
    const lines = [];
    const seenContent = new Set();
    let used = 0;
    for (const { entry } of candidates) {
        if (lines.length >= 8 || used >= MAX_WORLD_INFO_CHARS) break;
        const text = substituteMacros(entry.content, userName, charName);
        if (!text) continue;
        const dedupeKey = text.replace(/\s+/g, '').toLowerCase();
        if (seenContent.has(dedupeKey)) continue;
        seenContent.add(dedupeKey);
        const title = entry.comment || entry.keys.slice(0, 3).join('、') || (entry.constant ? '常驻设定' : '世界书条目');
        const snippet = truncateText(text, Math.min(MAX_ENTRY_CHARS, MAX_WORLD_INFO_CHARS - used));
        const line = `[${title}] ${snippet}`;
        lines.push(line);
        used += line.length + 1;
    }
    return lines.join('\n');
}

export function collectHostBackgroundContext(ctx, settings = {}, options = {}) {
    if (!ctx || typeof ctx !== 'object' || settings?.includeHostContext === false) return '';
    const userName = cleanText(ctx.name1 ?? '');
    const cards = resolveCharactersForContext(ctx, options.dialogueText, options.knownCharacterNames);
    const primaryCharName = cleanText(options.charName || cards[0]?.name || ctx.name2 || '');

    const rawPersona = options.personaDescription
        ?? ctx.personaDescription
        ?? ctx.persona
        ?? ctx.powerUserSettings?.persona_description
        ?? globalThis.power_user?.persona_description
        ?? '';
    const personaText = substituteMacros(rawPersona, userName, primaryCharName);

    const sections = [];
    if (personaText) {
        const heading = userName ? `【用户角色设定（${userName}）】` : '【用户角色设定】';
        sections.push(`${heading}\n${truncateText(personaText, MAX_PERSONA_CHARS)}`);
    }
    const cardsText = formatCharacterCards(cards);
    if (cardsText) {
        sections.push(`【角色卡设定参考】\n${cardsText}`);
    }
    const worldText = selectRelevantWorldInfo(options.scopeKey || '', ctx, options, userName, primaryCharName);
    if (worldText) {
        sections.push(`【本次相关世界书条目】\n${worldText}`);
    }
    return sections.join('\n\n');
}
