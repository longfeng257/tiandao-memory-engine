// Identity is derived from the bounded L0s, never written back to the ledger.
const fold = value => typeof value === 'string' ? value.trim().normalize('NFKC').toLowerCase() : '';
const one = choices => choices?.size === 1 ? choices.values().next().value : undefined;
const idOf = ({ name, region, parent }) => JSON.stringify([fold(name), fold(region), fold(parent)]);
function register(map, word, value) {
    const key = fold(word);
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
}

function compatible(a, b) {
    return (!a.region || !b.region || fold(a.region) === fold(b.region))
        && (!a.parent || !b.parent || fold(a.parent) === fold(b.parent));
}

const EXPLICIT_PATH_SEP = /\s*[\/／>＞→]\s*/;
const COMPOUND_PLACE_SEP = /\s*[·•：:]\s*/;

function stripPrefix(name, prefix) {
    const foldedPrefix = fold(prefix);
    if (!foldedPrefix) return name;
    for (const sep of ['/', '／', '>', '＞', '→', '·', '•', '：', ':']) {
        const match = name.match(new RegExp(`^(.+?)\\s*\\${sep}\\s*(.+)$`));
        if (match && fold(match[1]) === foldedPrefix && match[2].trim()) return match[2].trim();
    }
    return name;
}

function splitNoteIdentity(note, knownScopes) {
    let name = String(note.name || '').trim();
    let region = String(note.region || '').trim();
    let parent = String(note.parent || '').trim();
    if (parent) name = stripPrefix(name, parent);
    else if (region) name = stripPrefix(name, region);

    let parts = EXPLICIT_PATH_SEP.test(name)
        ? name.split(EXPLICIT_PATH_SEP).map(part => part.trim()).filter(Boolean)
        : null;
    if (!parts && COMPOUND_PLACE_SEP.test(name)) {
        const split = name.split(COMPOUND_PLACE_SEP).map(part => part.trim()).filter(Boolean);
        // Only split punctuation-joined names (e.g. 中央大教堂·专属告解室) when a prefix matches
        // a known scope in the atlas, leaving single foreign names like 圣·保罗教堂 intact.
        if (split.length >= 2 && split.length <= 3 && split.at(-1).length >= 2
            && split.slice(0, -1).some(part => knownScopes.has(fold(part)))) {
            parts = split;
        }
    }
    if (parts && parts.length >= 2) {
        const leaf = parts.at(-1);
        if (parts.length === 2) {
            const prefix = parts[0];
            if (!parent && !region && knownScopes.regions.has(fold(prefix)) && !knownScopes.parents.has(fold(prefix))) {
                region = prefix;
                name = leaf;
            } else if (!parent && fold(prefix) !== fold(region)) {
                parent = prefix;
                name = leaf;
            } else if (!region && fold(prefix) !== fold(parent)) {
                region = prefix;
                name = leaf;
            }
        } else if (parts.length === 3) {
            if (!region) region = parts[0];
            if (!parent && fold(parts[1]) !== fold(region)) parent = parts[1];
            name = leaf;
        }
    }
    return { name, region, parent };
}

// Prefer a more specific identity only if there is a unique compatible expansion.
// An old unqualified note stays separate once multiple regions fit it.
function expand(place, candidates) {
    if (!candidates || (place.region && place.parent)) return place;
    const matches = [...candidates].filter(other => compatible(place, other));
    for (const key of ['region', 'parent']) {
        if (place[key]) continue;
        const values = new Map(matches.filter(other => other[key]).map(other => [fold(other[key]), other[key]]));
        if (values.size === 1) place = { ...place, [key]: values.values().next().value };
        else if (values.size > 1) return place;
    }
    return place;
}

function node({ name, region = '', parent = '' }) {
    return { id: idOf({ name, region, parent }), name, region, parent, aliases: new Set([name]),
        records: [], states: new Map(), ancestors: [], path: [name] };
}

export function indexPlaceIdentities(rows) {
    const knownScopes = new Set();
    knownScopes.regions = new Set();
    knownScopes.parents = new Set();
    for (const { note } of rows) {
        if (note.region) { knownScopes.add(fold(note.region)); knownScopes.regions.add(fold(note.region)); }
        if (note.parent) { knownScopes.add(fold(note.parent)); knownScopes.parents.add(fold(note.parent)); }
        if (note.name) {
            if (EXPLICIT_PATH_SEP.test(note.name)) {
                const parts = note.name.split(EXPLICIT_PATH_SEP).map(part => part.trim()).filter(Boolean);
                if (parts.length === 2) { knownScopes.add(fold(parts[0])); knownScopes.parents.add(fold(parts[0])); }
                else if (parts.length === 3) {
                    knownScopes.add(fold(parts[0])); knownScopes.regions.add(fold(parts[0]));
                    knownScopes.add(fold(parts[1])); knownScopes.parents.add(fold(parts[1]));
                }
            } else if (!COMPOUND_PLACE_SEP.test(note.name)) {
                knownScopes.add(fold(note.name));
            }
        }
    }
    const resolvedNotes = new Map();
    const names = new Map(), aliases = new Map(), definitions = new Map();
    for (const { note } of rows) {
        const parsed = splitNoteIdentity(note, knownScopes);
        resolvedNotes.set(note, parsed);
        const id = idOf(parsed);
        if (!definitions.has(id)) {
            definitions.set(id, { name: parsed.name, region: parsed.region, parent: parsed.parent || '' });
            register(names, parsed.name, definitions.get(id));
        }
        for (const alias of note.aliases) register(aliases, alias, definitions.get(id));
    }
    function canonical(place) {
        const owners = aliases.get(fold(place.name));
        if (!owners) return place;
        const matches = [...owners].filter(other => compatible(place, other));
        const owner = one(new Set(matches.map(other => fold(other.name))));
        if (!owner || aliases.has(owner)) return place;
        // A unique alias can qualify an otherwise shared canonical name. Never
        // transfer the alias to a namesake outside its original scope.
        return expand({ ...place, name: names.get(owner).values().next().value.name }, matches);
    }
    const scoped = new Map();
    for (const def of definitions.values()) {
        const own = canonical(def);
        register(scoped, own.name, own);
    }
    const places = new Map(), terms = new Map();
    for (const row of rows) {
        const own = canonical(definitions.get(idOf(resolvedNotes.get(row.note))));
        const identity = expand(own, scoped.get(fold(own.name)));
        const id = idOf(identity);
        if (!places.has(id)) places.set(id, node(identity));
        row.place = places.get(id);
        for (const alias of [row.note.name, identity.name, ...row.note.aliases]) row.place.aliases.add(alias);
    }
    for (const place of places.values()) for (const alias of place.aliases) register(terms, alias, place);

    // A named parent/region may have no L0 of its own. Such a scope participates
    // in disambiguation and delivery, but never appears as an empty UI card.
    const scopes = new Map();
    function lookup(name, region = '') {
        const candidates = terms.get(fold(name));
        if (candidates) {
            const matches = new Set([...candidates].filter(other => !region || !other.region || fold(other.region) === fold(region)));
            if (matches.size) return one(matches);
        }
        const id = idOf({ name, region });
        if (!scopes.has(id)) scopes.set(id, node({ name, region }));
        return scopes.get(id);
    }
    const parents = new Map();
    for (const place of places.values()) {
        const region = place.region && lookup(place.region);
        const parent = place.parent && fold(place.parent) !== fold(place.region) && lookup(place.parent, place.region);
        parents.set(place, [parent, region].filter(Boolean));
    }
    for (const scope of scopes.values()) {
        register(terms, scope.name, scope);
        if (scope.region) parents.set(scope, [lookup(scope.region)].filter(Boolean));
    }
    // Drop edges inside a cycle. A visited set alone would still turn both sides
    // of a contradictory relationship into delivery scopes for each other.
    function reaches(start, target, seen = new Set()) {
        if (start === target) return true;
        if (seen.has(start) || seen.size >= 24) return false;
        seen.add(start);
        return (parents.get(start) || []).some(next => reaches(next, target, seen));
    }
    const safeParents = new Map([...parents].map(([place, links]) => [place, links.filter(link => !reaches(link, place))]));
    for (const place of [...places.values(), ...scopes.values()]) {
        const visited = new Set([place]);
        function visit(current) {
            if (visited.size >= 24 || visited.has(current)) return;
            visited.add(current);
            place.ancestors.push(current);
            for (const next of safeParents.get(current) || []) visit(next);
        }
        for (const next of safeParents.get(place) || []) visit(next);
        place.path = [...place.ancestors].reverse().map(scope => scope.name).concat(place.name);
    }
    return { places: [...places.values()], terms };
}

// Match the longest non-overlapping tokens, including ambiguous ones. A qualifier
// must be adjacent to its venue, not merely mentioned somewhere else in the query.
export function placeMentions(atlas, text) {
    const words = [...atlas.terms.keys()].filter(word => text.includes(word)).sort((a, b) => b.length - a.length);
    const spans = [], taken = new Uint8Array(text.length);
    for (const word of words) {
        for (let start = text.indexOf(word); start >= 0; start = text.indexOf(word, start + word.length)) {
            const end = start + word.length;
            if ((/^[a-z0-9_]/.test(word) && /[a-z0-9_]/.test(text[start - 1] || ''))
                || (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(text[end] || ''))
                || taken.subarray(start, end).some(Boolean)) continue;
            taken.fill(1, start, end);
            spans.push({ start, end, word, choices: atlas.terms.get(word) });
        }
    }
    const hits = [];
    for (const span of spans.sort((a, b) => a.start - b.start)) {
        const last = hits.at(-1);
        if (last && /^[ \t的/·>＞→:：-]*$/.test(text.slice(last.end, span.start))) {
            const choices = new Set([...span.choices].filter(place => place.ancestors.some(scope => last.choices.has(scope))));
            if (choices.size || [...span.choices].some(place => place.ancestors.length)) {
                span.start = last.start;
                span.choices = choices;
                hits.pop();
            }
        }
        hits.push(span);
    }
    return hits;
}

// Structured ledger/world locations require an exact name or a complete qualified path.
export function resolvePlace(atlas, location, region = '') {
    const text = fold(location), area = fold(region);
    if (!text) return null;
    let choices = atlas.terms.get(text);
    if (!choices) {
        const hits = placeMentions(atlas, text);
        if (hits.length !== 1 || hits[0].start !== 0 || hits[0].end !== text.length) return null;
        choices = hits[0].choices;
    }
    if (area) {
        const scope = atlas.terms.get(area);
        choices = new Set([...choices].filter(place => place.ancestors.some(ancestor => scope?.has(ancestor))));
    }
    return one(choices) || false;
}
