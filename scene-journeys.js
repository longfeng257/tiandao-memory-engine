const safe = text => typeof text === 'string' && text.trim() === text && text.length > 0 && text.length <= 100
    && !/[<>\x00-\x1f\x7f]/u.test(text) && !['__proto__', 'constructor', 'prototype'].includes(text);

export const MAX_PAST_PLACES = 32;

// Store only stable ledger keys and places. A camera cut is separate from
// physical movement. Matching destinations alone never join two travel parties.
export function normalizeSceneState(value, characters, strict = false) {
    const invalid = () => { if (strict) throw Error('行程与镜头记录无效'); };
    if (value === undefined) return;
    const person = key => safe(key) && (!characters || Object.hasOwn(characters, key));
    if (!Array.isArray(value?.routes) || value.routes.length > 200
        || Object.keys(value).some(key => !['routes', 'viewpoint', 'place', 'cutRound', 'occupants', 'pastPlaces'].includes(key))) return invalid();
    const routes = new Map();
    for (const item of value.routes) {
        if (!person(item?.key) || routes.has(item.key) || !['at', 'travel', 'away'].includes(item.status)
            || !Number.isSafeInteger(item.round) || item.round < 0
            || (item.status === 'away' ? item.destination !== undefined : !safe(item.destination))
            || !Array.isArray(item.companions) || item.companions.length > 199
            || item.companions.some(key => !person(key) || key === item.key)
            || new Set(item.companions).size !== item.companions.length
            || (item.origin !== undefined && !safe(item.origin))
            || Object.keys(item).some(key => !['key', 'status', 'round', 'destination', 'origin', 'companions'].includes(key))) {
            invalid();
            continue;
        }
        routes.set(item.key, { key: item.key, status: item.status, round: item.round,
            ...(item.origin ? { origin: item.origin } : {}),
            ...(item.destination ? { destination: item.destination } : {}), companions: item.companions.slice() });
    }
    for (const route of routes.values()) {
        route.companions = route.companions.filter(key => {
            const other = routes.get(key);
            if (other?.status === route.status && other.destination === route.destination
                && other.companions.includes(route.key)) return true;
            invalid();
            return false;
        });
    }
    const result = { routes: [...routes.values()] };
    if (value.pastPlaces !== undefined) {
        const names = value.pastPlaces;
        if (!Array.isArray(names) || names.length > MAX_PAST_PLACES || !names.every(safe)
            || new Set(names).size !== names.length) invalid();
        else if (names.length) result.pastPlaces = names.slice();
    }
    if (value.viewpoint !== undefined) {
        if (value.viewpoint === '' && safe(value.place)) {
            result.viewpoint = '';
            result.place = value.place;
        } else if (person(value.viewpoint) && value.place === undefined) result.viewpoint = value.viewpoint;
        else invalid();
    } else if (value.place !== undefined) invalid();
    if (value.cutRound !== undefined) {
        if (result.viewpoint === undefined || !Number.isSafeInteger(value.cutRound) || value.cutRound < 0) invalid();
        else result.cutRound = value.cutRound;
    }
    // Occupants retain their ledger location across camera cuts. A later
    // explicit route supersedes that fallback and owns the person's location.
    if (value.occupants !== undefined) {
        if (result.viewpoint === undefined || !Array.isArray(value.occupants) || value.occupants.length > 200) invalid();
        else {
            const occupants = new Set();
            for (const key of value.occupants) {
                if (!person(key) || routes.has(key) || occupants.has(key)) invalid();
                else occupants.add(key);
            }
            if (occupants.size) result.occupants = [...occupants];
        }
    }
    return routes.size || result.viewpoint !== undefined ? result : invalid();
}

export function journeyLabel(route, characters, { includeRound = true } = {}) {
    if (!route) return '';
    const group = route.companions.map(key => characters[key]?.canonicalName || key);
    const status = route.status === 'travel' ? '在途，前往' + route.destination + '，尚未确认抵达'
        : route.status === 'at' ? '在' + route.destination : '已离开，去向未明';
    return status + (group.length ? ' · 同行 ' + group.join('、') : '') + (includeRound && route.round ? ' · 第 ' + route.round + ' 轮' : '');
}
