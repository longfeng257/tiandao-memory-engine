import { characterDisplayName, characterNameIndex } from './character-memory.js';
import { renderCharacterArt } from './character-art.js';
import { renderEncounterArt } from './character-empty.js';
import { bindArchiveHelp, renderArchiveEmpty } from './archive-view-ui.js';
import { characterTimeline, characterSummary, characterStamp } from './character-timeline.js';
import { bindCharacterPlans } from './character-plans.js';
import { characterDetailValue } from './character-details.js';
import { parseStoryTime } from './story-clock.js';
import { stableArchiveId } from './archive-events.js';

// All actions address stable keys, even after a name is revealed.
const html = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const button = (attrs, text) => `<button type="button" ${attrs}>${text}</button>`;
const paths = {
    book: 'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
    close: 'M6 6l12 12M6 18 18 6',
    'magnifying-glass': 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5',
    'chevron-left': 'm15 5-7 7 7 7',
    'chevron-right': 'm9 5 7 7-7 7',
    'chevron-down': 'm5 9 7 7 7-7',
    'arrow-left': 'm15 5-7 7 7 7',
    'chart-simple': 'M4 19v-5m5 5V9m5 10v-8m5 8V4',
    'feather-pointed': 'm3 21 12-12M6 18v-6L15 3a4.3 4.3 0 0 1 6 6l-4 4h-5l2 2-3 3Z',
    'location-dot': 'M20 10q0 5-8 12-8-7-8-12a8 8 0 0 1 16 0ZM15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
    'list-check': 'M4 4h16v17H4ZM8 2v4m8-4v4M8 13l3 3 5-6',
    'user': 'M16 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM3.5 21a8.5 7 0 0 1 17 0',
    'link': 'M10 13a5 5 0 0 1 0-7l3-3a5 5 0 0 1 7 7l-2 2m-4-2a5 5 0 0 1 0 7l-3 3a5 5 0 0 1-7-7l2-2',
    'shirt': 'M8 3 2 6l1 5 3-1v11h12V10l3 1 1-5-6-3q-4 7-8 0Z',
    'bag': 'M4 7h16l1 14H3L4 7Zm4 3V6a4 4 0 0 1 8 0v4',
    'box': 'M3 4h18v5H3zM5 9v11h14V9m-9 4h4',
    'package': 'm3 7 9-5 9 5v10l-9 5-9-5V7Zm0 0 9 5 9-5m-9 5v10M7.5 4.5l9 5',
    'edit': 'M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1 1-5Zm10-10 4 4M13 21h8',
    'delete': 'M3 6h18M9 6V3h6v3M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13m-9 4v7m4-7v7',
    'clock': 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
};
const icon = name => `<svg class="sw-cast-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const title = (symbol, text) => `<h4>${icon(symbol)}${text}</h4>`;
const empty = message => `<div class="sw-cast-empty">${message}</div>`;
const categories = ['全部', '经历', '成长'];
const fold = value => value.trim().normalize('NFKC').toLowerCase();

function characterDirectory(entries, selected, changes, location, match) {
    const here = entries.filter(([, info]) => info.present !== false).length;
    const counts = new Map();
    for (const [id, info] of entries) {
        const name = fold(characterDisplayName(id, info));
        counts.set(name, (counts.get(name) || 0) + 1);
    }
    const rail = entries.map(([key, info]) => {
        const name = characterDisplayName(key, info);
        const aliases = Array.isArray(info.aliases) ? info.aliases : [];
        const repeated = counts.get(fold(name)) > 1;
        const hint = repeated && (key !== name ? key : aliases.find(alias => alias !== name) || location(key, info));
        const title = hint ? name + ' · ' + hint : name;
        const away = info.present === false;
        return button(`data-ledger-person="${html(key)}" aria-pressed="${key === selected}" data-present="${!away}" data-changed="${changes.has(key)}"
            data-match="${html(match ? match(key, info) : [name, key, ...aliases, location(key, info)].join(' '))}" data-place="${html(location(key, info))}"
            aria-label="${html(title)}，${away ? '暂离场' : '在场'}"`, `<i></i><span>${html(title)}</span>`);
    }).join('');
    return `<div class="sw-cast-directory">
        ${button('data-open-picker aria-haspopup="dialog" aria-label="打开人物名录，搜索姓名、别名或地点"', `${icon('magnifying-glass')}<span>人物名录</span><small>${entries.length}</small>`)}
        ${button('data-cast-pan="-1" aria-label="向前翻人物" hidden', icon('chevron-left'))}
        <div class="sw-cast-rail" role="group" aria-label="当前在场 · ${here}　暂离场 · ${entries.length - here}">${rail}</div>
        ${button('data-cast-pan="1" aria-label="向后翻人物" hidden', icon('chevron-right'))}
    </div>`;
}

const measureId = change => change ? ` data-value-id="${stableArchiveId('value', change.key)}"` : '';

function measures(rows) {
    return `<div class="sw-cast-values">${rows.map(({ label, value, change }) =>
        `<div${measureId(change)}><span>${html(label)}</span><code>${html(value)}</code></div>`).join('')}</div>`;
}

// The archive restores native disclosures by character and data-fold after a save.
export function characterSection(label, symbol, content, count = '') {
    if (Array.isArray(content)) {
        const entries = content.filter(Boolean);
        count = entries.length + ' 条';
        content = entries.join('');
    }
    if (!content) return '';
    if (label === '知情范围') content = '<input type="search" data-knowledge-search class="tiandao-input" placeholder="搜索知情内容、时间或地点" aria-label="搜索知情内容、时间或地点">'
        + '<div data-knowledge-saved hidden><span role="status">已保存，当前筛选未显示这条记录。</span><button type="button" class="tiandao-btn tiandao-btn-sm" data-show-saved>查看刚保存的记录</button></div>'
        + '<small data-knowledge-empty role="status" hidden>没有匹配的知情记录</small>' + content;
    return `<details class="sw-cast-block" data-fold="now:${html(label)}">
        <summary><h4>${icon(symbol)}${html(label)}${count ? '<small>' + html(count) + '</small>' : ''}${icon('chevron-down')}</h4></summary>
        ${content}</details>`;
}

const itemHeadings = {
    removed: ['shirt', '已脱下 / 摘下'],
    inventory: ['bag', '随身道具'],
    placed: ['package', '放置物品'],
};

function characterItems({ key, bodyId, groups, busy }) {
    return '<section class="tiandao-char-items" aria-label="衣物与物品">' + groups.map(([kind, items, open]) => {
        const [symbol, heading] = itemHeadings[kind];
        const id = html(bodyId + '-' + kind);
        const chips = items.map((item, index) => {
            const label = html(item);
            const hint = busy ? '总结进行中，完成后再删除记录' : '删除这条记录';
            return `<span class="tiandao-item-chip"><span class="tiandao-item-text">${label}</span>
                <button type="button" class="tiandao-item-delete" data-char-name="${html(key)}" data-delete-item="${kind}"
                    data-item-index="${index}" title="${hint}" aria-label="删除${heading}，${label}" ${busy ? 'disabled' : ''}>${icon('delete')}</button></span>`;
        }).join('');
        return `<div class="tiandao-char-item-section" data-group="${kind}">
            <button type="button" class="tiandao-item-toggle" data-item-toggle="${kind}:${html(key)}" aria-expanded="${open}" aria-controls="${id}">
                <span class="tiandao-item-heading">${icon(symbol)}<b>${heading}</b><span class="tiandao-item-count">${items.length} 件</span></span>
                <span class="tiandao-item-chevron${open ? ' expanded' : ''}">${icon('chevron-down')}</span>
            </button>
            <div id="${id}" class="tiandao-item-list" ${open ? '' : 'hidden'}>${chips || empty('暂无记录')}</div>
        </div>`;
    }).join('') + '</section>';
}

function contactAudience(state, key, isOwner) {
    if (state.audience.visibility === 'public') return '<span data-audience="public">公开</span>';
    // Retain the names and audience from this revision. Neither the addressee
    // nor a character's later identity implies that they knew about it.
    const others = state.audience.knownBy.filter(person => !isOwner(person, state.record?.note));
    const message = others.length ? '另有' + others.map(html).join('、') + '知情' : '未记录其他知情人';
    return `<details class="sw-contact-audience" data-fold="${html(key)}">
        <summary data-audience="limited">限定知情${icon('chevron-down')}</summary>
        <div class="sw-contact-known">${message}</div>
    </details>`;
}

function correspondenceGroup(label, items, expanded, actions, isOwner, latest, interactionIds) {
    const body = items.map(item => {
        const { states, kind, audience, origin } = item;
        const topic = characterSummary(item.topic);
        const interactionId = !origin && interactionIds.get(fold(item.topic));
        const key = JSON.stringify([label, kind, topic, audience.visibility]);
        const describe = (state, index) => {
            const { record, status, time, place } = state;
            const text = characterSummary(state.text);
            const stamp = [time, place].map(characterStamp).filter(Boolean).map(value => `<span>${html(value)}</span>`).join('');
            const scope = contactAudience(state, key + ':' + index, isOwner);
            const change = state.audienceChanged ? '<small>知情范围有变</small>' : '';
            const link = kind === 'anniversary' && interactionId && index === states.length - 1
                ? button(`data-contact-interaction="${interactionId}"`, '查看相处经历' + icon('chevron-right')) : '';
            const heading = topic && index === states.length - 1 && topic !== text ? `<h6>${html(topic)}</h6>` : '';
            const category = origin && index === states.length - 1 ? `<small class="sw-contact-origin">${origin === '当前关系' ? '原有关系' : origin}</small>` : '';
            return `<article class="sw-cast-entry">
                <div class="sw-contact-meta">${category}${heading}${scope}${change}${status === 'ended' && !category ? '<small>已结束</small>' : ''}</div>
                ${actions(record, state.growthRecord)}
                ${stamp ? `<div class="sw-cast-stamp">${stamp}</div>` : ''}
                ${text ? `<p>${html(text)}</p>` : ''}${link}</article>`;
        };
        const previous = states.slice(0, -1);
        const history = previous.length ? `<details class="sw-contact-history" data-fold="${html(key)}">
            <summary>${icon('chevron-down')}此前记录 · ${previous.length} 条</summary>
            ${previous.map(describe).reverse().join('')}</details>` : '';
        const anchor = (item === latest ? ' data-contact-latest' : '')
            + (kind === 'interaction' && interactionId ? ` data-interaction-id="${interactionId}"` : '');
        return `<div class="sw-relation-state"${anchor ? anchor + ' tabindex="-1"' : ''}>${describe(states.at(-1), states.length - 1)}${history}</div>`;
    }).join('');
    return `<details class="sw-contact-group" data-fold="${label}"${expanded ? ' open' : ''}>
        <summary><h5>${label}<small>${items.length} 条</small>${icon('chevron-down')}</h5></summary>
        ${body}</details>`;
}

// Use the last archived turn, not a story date that may refer to a flashback.
function recentContact(a, b) {
    const round = state => Number(String(state?.roundRange).split('-').at(-1)) || 0;
    return round(b) - round(a) || (b.record?.endMessageId ?? -1) - (a.record?.endMessageId ?? -1);
}

function characterRelations(name, chars, records, values, enabled, actions) {
    const display = key => Object.hasOwn(chars, key) ? characterDisplayName(key, chars[key]) : key;
    let names;
    const isOwner = (person, note) => {
        const value = fold(person);
        if (value === fold(name) || value === fold(note?.from || '')) return true;
        names ||= characterNameIndex(chars);
        return names.get(value) === name;
    };
    const edges = new Map();
    for (const { path: [, target, ...keys], value, change } of values) {
        if (target === name) continue;
        if (!edges.has(target)) edges.set(target, { target, fields: [] });
        const edge = edges.get(target);
        const label = keys.join(' › ') || '关系';
        const field = { label, value, change };
        if (!edge.stage && ['关系', '关系阶段', '关系状态'].includes(label) && typeof value === 'string' && !/^[-+]?\d/.test(value)) edge.stage = field;
        else edge.fields.push(field);
    }
    for (const { target, public: open, private: limited, interaction = [], anniversary = [] } of records) {
        if (target.id === name) continue;
        const edge = edges.get(target.id) || { target: target.id, fields: [] };
        edge.label = target.name;
        const states = [...open, ...limited];
        const attitude = row => row.kind === 'attitude' || row.kind === 'growth';
        const rows = [['当前关系', states.filter(row => !attitude(row))], ['态度与情感', states.filter(attitude)],
            ['相处经历', interaction], ['纪念日', anniversary]];
        const groups = [], ended = [];
        let latest;
        for (const [label, items] of rows) {
            const active = [];
            for (const item of items) {
                const state = item.states.at(-1);
                if (state.status === 'ended') {
                    ended.push({ ...item, origin: label });
                    continue;
                }
                active.push(item);
                if (!latest || recentContact(state, edge.latest) < 0) {
                    latest = item;
                    edge.latest = state;
                }
            }
            if (active.length) groups.push([label, active]);
        }
        const firstShort = groups.findIndex(([, items]) => items.length <= 2);
        if (ended.length) groups.push(['已结束的往来', ended]);
        // Match only visible, current records in this direction. Use local numbers, never raw topics, in the DOM.
        const visible = row => row.status === 'active' && characterSummary(row.topic) && characterSummary(row.states.at(-1).text);
        const topics = new Set(anniversary.filter(visible).map(row => fold(row.topic)));
        const interactionIds = new Map();
        for (const [index, row] of interaction.entries()) {
            const topic = fold(row.topic);
            if (!topics.has(topic) || !visible(row)) continue;
            interactionIds.set(topic, interactionIds.has(topic) ? null : index + 1);
        }
        edge.detail = groups.map(([label, items], i) => correspondenceGroup(label, items, i === firstShort, actions, isOwner, latest, interactionIds)).join('');
        edges.set(target.id, edge);
    }
    // Use the owner's recorded address, never an identity learned by somebody else.
    const targetName = edge => html(edge.label || edge.target);
    const direction = edge => `<span class="sw-cast-direction"><span>${html(display(name))}</span> → <strong>${targetName(edge)}</strong>${edge.stage ? `<em>${html(edge.stage.value)}</em>` : ''}</span>`;
    // Keep score-only cards as a fallback, but don't promote stale scores on a closed contact.
    const priority = edge => edge.latest ? 0 : edge.detail ? 2 : 1;
    const rows = [...edges.values()].sort((a, b) => priority(a) - priority(b)
        || (a.latest && b.latest ? recentContact(a.latest, b.latest) : 0));
    const changedValues = [];
    const list = rows.map((edge, index) => {
        for (const field of [edge.stage, ...edge.fields]) {
            if (field?.change) changedValues.push({ ...field, label: '对' + (edge.label || edge.target) + '的' + field.label });
        }
        const link = Object.hasOwn(chars, edge.target) ? button(`data-ledger-jump="${html(edge.target)}" aria-label="看${targetName(edge)}的视角"`, `看对方视角 ${icon('chevron-right')}`) : '';
        const fields = edge.fields.length ? measures(edge.fields) : '';
        return `<article class="sw-cast-edge" data-towards="${html(edge.target)}">
            <details data-fold="contact"${index === 0 ? ' open' : ''}>
                <summary${measureId(edge.stage?.change)}><h4>${direction(edge)}${icon('chevron-down')}</h4></summary>
                ${fields || link ? `<div class="sw-cast-row">${fields}${link}</div>` : ''}
                ${edge.detail || ''}
            </details></article>`;
    }).join('');
    const first = rows.find(edge => edge.latest || !edge.detail);
    const primary = first?.fields[0];
    const score = primary ? `<span class="sw-cast-score">${html(primary.label)} <strong>${html(primary.value)}</strong></span>` : '';
    const latest = characterSummary(first?.latest?.text).split(/(?<=[。！？!?])/u, 1)[0];
    const summary = latest ? `<span class="sw-contact-preview"><small>${first.latest.audience?.visibility === 'public' ? '公开' : '限定知情'}</small>${html(latest)}</span>` : '';
    const lead = first ? `<div class="sw-cast-lead">${button(`data-cast-open="relations" data-contact-target="${html(first.target)}"`,
        direction(first) + score + icon('chevron-right') + summary)}</div>` : '';
    return { count: rows.length, lead, changedValues, contact: first ? first.label || first.target : '', content: `<section aria-label="人物往来 · ${html(display(name))}的视角">
        ${list || empty(enabled ? '暂无往来记录' : '暂无关系数值，人物往来未开启')}</section>` };
}

function statusChanges(changes, variables, relations, removedPlans) {
    const targets = { '身体状态': 'body', '行动': 'identity', '位置': 'identity', '在场状态': 'identity',
        '衣着': 'wear', '姓名': 'identity', '别名': 'identity', '称呼': 'identity',
        '随身道具': 'inventory', '放置物品': 'placed', '卸装锁定': 'removed' };
    const items = [], removed = new Map();
    for (const { label, after, before, detail, variableKey, growthKey } of changes || []) {
        if (after === undefined && (detail || variableKey || growthKey)) {
            const kind = variableKey ? '数值' : label === '知情范围' ? '知情' : label;
            removed.set(kind, (removed.get(kind) || 0) + 1);
        }
        const target = targets[label];
        if (!target) continue;
        const value = after || (['inventory', 'placed', 'removed'].includes(target) ? '已移除 ' + before : '已清除');
        items.push(button(`data-status-target="${target}"`, `<b>${label}</b><span>${html(value)}</span>${icon('chevron-right')}`));
    }
    if (removedPlans) removed.set('待办', removedPlans);
    for (const { change, label, value } of [...variables, ...(relations.changedValues || [])]) {
        if (!change) continue;
        const text = change.before === undefined ? '新增 ' + value : change.before + ' → ' + value;
        items.push(button(`data-value-target="${stableArchiveId('value', change.key)}"`, `<b>${html(label)}</b><span>${html(text)}</span>${icon('chevron-right')}`));
    }
    // A removed record has no destination. Do not put its old body or label in the card.
    const notice = removed.size ? '<small data-removed-changes>已移除 · '
        + [...removed].map(([kind, count]) => kind + ' ' + count).join('、') + '</small>' : '';
    if (!items.length) return notice;
    const extra = items.length > 1 ? `<details class="sw-more-changes" data-fold="now:更多变化"><summary>另有 ${items.length - 1} 项</summary>${items.slice(1).join('')}</details>` : '';
    return '<div class="sw-status-changes">' + items[0] + extra + '</div>' + notice;
}

function characterCard({ key, displayName = key, selected, away, bodyId, identity, place, action, actionLabel, fields, variables, changes, removedPlans,
    wearHtml, clothing, relations, tasks, taskCount, quickTasks, experience, growth, progress }) {
    const tabs = [['now', '近况', 'user'], ['wear', '衣物', 'shirt'], ['relations', '往来', 'link', relations.count],
        ['tasks', '待办', 'list-check', taskCount], ['timeline', '时间线', 'clock']];
    const nav = tabs.map(([id, label, symbol, count]) => button(`data-cast-tab="${id}" aria-pressed="${id === 'now'}" aria-controls="${bodyId}-${id}"`,
        `${icon(symbol)}${label}${count || id === 'tasks' ? `<small>${count}</small>` : ''}`)).join('');
    const pane = (id, content) => `<section id="${bodyId}-${id}" data-cast-pane="${id}" ${id === 'now' ? '' : 'hidden'}>${content}</section>`;
    const timeline = `<div class="sw-cast-tools">
        <div class="sw-cast-filters" role="group" aria-label="筛选时间线">${categories.map((c,i) => button(`data-event-category="${c}" aria-pressed="${i === 0}"`, c)).join('')}</div>
        <select data-event-basis class="tiandao-select" aria-label="时间线排序依据"><option value="record">记录顺序</option><option value="story">剧情时间</option></select>
        ${button('data-order aria-label="切换时间顺序" aria-pressed="false"', '最新在前')}${button('data-find-event aria-label="搜索时间线" aria-expanded="false"',icon('magnifying-glass'))}
        <input type="search" class="tiandao-input" data-event-search placeholder="搜索时间、地点、经历或成长" aria-label="搜索时间、地点、经历或成长" hidden>
        </div><div class="sw-cast-log" aria-label="个人时间线"></div>`;
    const location = characterStamp(place);
    const activity = action && action !== '无持续行动' ? (actionLabel && actionLabel !== '当前行动' ? '上次记录 · ' : '') + action : '';
    const brief = location || activity ? `<span class="sw-cast-brief">${location ? '<span>' + html(location) + '</span>' : ''}${location && activity ? ' · ' : ''}${activity ? '<span>' + html(activity) + '</span>' : ''}</span>` : '';
    const heading = `<span data-portrait-art aria-hidden="true"></span>${identity}${brief}
        <span class="tiandao-char-chevron" aria-hidden="true">${icon('chevron-down')}</span>`;
    const longName = Array.from(displayName).length >= 9;
    return `<article class="tiandao-char-card sw-cast-card${away ? ' tiandao-char-away' : ''}" data-ledger-card="${html(key)}" ${selected ? '' : 'hidden'}>
        <aside class="sw-cast-side" aria-label="人物与近期安排">
            ${button(`class="sw-cast-identity${longName ? ' is-long' : ''}" data-char-toggle="${html(key)}" aria-expanded="false" aria-controls="${bodyId}-bio"`, heading)}
            <div id="${bodyId}-bio" class="sw-cast-side-extra" hidden>
                <div class="sw-cast-place">${icon('location-dot')}${html(place)}</div>
                <p class="sw-cast-action">${actionLabel && actionLabel !== '当前行动' ? `<small>${html(actionLabel)}</small>` : ''}${html(action)}</p>
                ${quickTasks ? `<section>${button('data-cast-open="tasks"',`${icon('list-check')}人物待办 <small>${taskCount} 未完成</small>${icon('chevron-right')}`)}${quickTasks}</section>` : ''}
                <section data-last-event hidden></section>
            </div>
        </aside>
        <div id="${bodyId}" class="tiandao-char-body">
            <div class="sw-cast-tabs" role="group" aria-label="人物资料">${nav}</div>
            <div class="sw-cast-scroll" tabindex="0" role="region" aria-label="人物详情">
                ${pane('now', '<div class="sw-cast-updates" hidden>' + statusChanges(changes, variables, relations, removedPlans) + '</div>' + characterSection('当前状态', 'feather-pointed', fields)
                    + characterSection('状态数值', 'chart-simple', variables.length ? measures(variables) : '', variables.length + ' 项')
                    + characterSection('最近往来', 'link', relations.lead, relations.contact)
                    + progress + '<div data-mvu-slot></div>' + experience + growth)}
                ${pane('wear', title('shirt', '当前穿着') + wearHtml + clothing)}
                ${pane('relations',relations.content)}${pane('tasks',tasks)}${pane('timeline',timeline)}
            </div>
        </div>
    </article>`;
}

function eventHtml(row, recent) {
    const links = (row.links || []).map(([kind, key], i) =>
        button(`data-event-target="${html(key)}"`, '查看' + kind + (i > 0 && row.links.length > 2 ? i : '') + icon('chevron-right'))).join('');
    const time = html(row.time).replace(/^(.*)\s+(\d{1,2}:\d{2}|\S+时(?:初|末)?)$/u, '$1 <span>$2</span>')
        .replace(/^(\d{4}年)(\d{1,2}月\d{1,2}日)/u, '$1<wbr><b>$2</b>');
    return `<article data-category="${html(row.category)}"${row === recent ? ' data-recent-event tabindex="-1"' : ''}>
        <time>${time}</time><div>
            ${row.place ? `<div class="sw-cast-location">${icon('location-dot')}${html(row.place)}</div>` : ''}
            <span class="sw-cast-badge">${html(row.badge)}</span> <strong>${html(row.title)}</strong>
            ${row.body ? `<p>${html(row.body)}</p>` : ''}
            ${row.meta ? `<small class="sw-cast-note">${html(row.meta)}</small>` : ''}
            ${links ? '<div class="sw-event-links">' + links + '</div>' : ''}
        </div></article>`;
}

export function timelineEmpty(category, hasQuery, unlisted, hasEvents = false) {
    const reset = button('data-clear-events', '清除筛选');
    if (hasQuery) return empty('没有符合筛选条件的记录。' + reset);
    if (category !== '经历' && unlisted) {
        return empty(`${unlisted} 条成长记录尚无明确转折或稳定变化，未列入时间线。`
            + button('data-open-growth', '查看成长轨迹' + icon('chevron-right')) + (hasEvents ? reset : ''));
    }
    const message = { '全部': '暂无可列入时间线的经历或成长', '成长': '暂无可列入时间线的成长记录', '经历': '暂无个人经历' };
    return empty(message[category] + (hasEvents ? reset : ''));
}

function renderEvents(card, events, view, locateRecent) {
    const pane = card.querySelector('[data-cast-pane="timeline"]');
    const recent = events.find(row => row.category === '经历');
    const matchesCategory = row => view.category === '全部' || row.category === view.category || row.categories?.includes(view.category);
    let query = fold(view.query);
    const matchesSearch = row => !query || fold([row.title, row.time, row.place, row.badge, row.body, row.meta].join(' ')).includes(query);
    // A shortcut may relax conflicting filters. Normal tab changes keep the reader's choices.
    if (locateRecent && recent) {
        if (!matchesCategory(recent)) {
            view.category = '经历';
            for (const tag of pane.querySelectorAll('[data-event-category]')) tag.setAttribute('aria-pressed', String(tag.dataset.eventCategory === view.category));
        }
        if (!matchesSearch(recent)) {
            const input = pane.querySelector('[data-event-search]');
            query = view.query = input.value = '';
            input.hidden = true;
            pane.querySelector('[data-find-event]').setAttribute('aria-expanded', 'false');
        }
    }
    const filtered = events.filter(row => matchesCategory(row) && matchesSearch(row));
    if (view.oldest) filtered.reverse();
    if (view.basis === 'story') {
        // Compare dates only inside a single calendar. Never invent a date for an undated memory.
        const groups = new Map(), undated = [];
        for (const row of filtered) {
            const date = parseStoryTime(row.time);
            if (!date) { undated.push(row); continue; }
            if (!groups.has(date.calendar)) groups.set(date.calendar, []);
            groups.get(date.calendar).push({ date, row });
        }
        filtered.length = 0;
        const direction = view.oldest ? 1 : -1;
        for (const group of groups.values()) {
            group.sort((a, b) => direction * (a.date.day - b.date.day || (a.date.minute ?? -1) - (b.date.minute ?? -1)));
            for (const item of group) filtered.push(item.row);
        }
        filtered.push(...undated);
    }
    pane.querySelector('.sw-cast-log').innerHTML = filtered.map(row => eventHtml(row, recent)).join('')
        || timelineEmpty(view.category, !!query, card.querySelectorAll('[data-growth-unlisted]').length, events.length > 0);
    const last = card.querySelector('[data-last-event]');
    last.hidden = !recent;
    if (!recent) {
        last.replaceChildren();
        return;
    }
    const caption = [recent.time, recent.place, recent.title !== recent.body && recent.title].filter(Boolean).join(' · ');
    last.innerHTML = button('data-cast-open="timeline"', `${icon('clock')}最近经历${icon('chevron-right')}`)
        + `<small>${html(caption)}</small><span>${html(recent.body || recent.title)}</span>`;
}

export function renderCharacterEmpty(relationshipMemory = false) {
    return renderArchiveEmpty({
        subject: '人物', className: 'sw-character-empty', frame: 'sw-meet',
        description: relationshipMemory ? '人物的近况、往来与经历' : '人物的近况与经历', helpId: 'sw-character-help',
        dialog: `<dialog id="sw-character-help" class="sw-character-empty-dialog" data-character-empty-dialog aria-labelledby="sw-character-empty-title">
            <header>
                <span data-encounter-emblem aria-hidden="true"></span>
                <h4 id="sw-character-empty-title">人物如何收录</h4>
                <button type="button" data-character-empty-close aria-label="关闭说明" autofocus>${icon('close')}</button>
            </header>
            <p>继续和角色对话即可。溯微更新状态时，会把识别到的重要人物收进名录。</p>
            <h5>已经聊了几轮，为什么还是空的？</h5>
            <p>在「设置 → 运行 → 层级与状态」里查看<strong>状态更新方式</strong>。</p>
            <p>「随 L0 总结更新」会在剧情合并后更新人物。手动模式下，请在「剧情」里选择连续轮次合并。</p>
            <p>使用「独立 API 逐轮更新」或「主模型随正文返回状态」时，可到「总览」查看同步情况。</p>
            <p>${relationshipMemory ? '已开启人物往来记录。' : '如需记录人物往来，请在「设置 → 运行」中打开「启用世界档案 · 人物往来」。'}</p>
        </dialog>`,
    });
}

// A redraw replaces all cards. Remember stable record keys, never an array index
// or the text being edited, when returning focus or resuming a second action.
function recordFocus(row) {
    const pane = row.closest('[data-cast-pane]');
    if (!pane) return () => {};
    const owner = row.closest('[data-ledger-card]').dataset.ledgerCard;
    const paneName = pane.dataset.castPane;
    const group = row.closest('[data-plan-group]') || row.closest('details') || pane;
    const fold = group.dataset.fold;
    const siblings = [...group.querySelectorAll('[data-archive-key]')];
    const index = siblings.indexOf(row);
    const nearby = [siblings[index + 1], siblings[index - 1]].map(item => item?.dataset.archiveKey);
    return (root, updatedKey) => {
        const card = root.querySelector('[data-ledger-card]:not([hidden])');
        if (card?.dataset.ledgerCard !== owner) return;
        const current = card.querySelector('[data-cast-pane]:not([hidden])');
        if (current?.dataset.castPane !== paneName) return;
        const records = [...current.querySelectorAll('[data-archive-key]')];
        const saved = updatedKey && records.find(node => node.dataset.archiveKey === updatedKey && node.dataset.archiveField === 'knowledge');
        if (saved?.closest('article[hidden]')) {
            const notice = saved.closest('details').querySelector('[data-knowledge-saved]');
            notice.hidden = false;
            const reveal = notice.querySelector('button');
            reveal.dataset.showSaved = updatedKey;
            reveal.focus({ preventScroll: true });
            reveal.scrollIntoView({ block: 'nearest' });
            return;
        }
        const match = [updatedKey, ...nearby].filter(Boolean)
            .map(key => records.find(node => node.dataset.archiveKey === key && !node.closest('[hidden]'))).find(Boolean);
        for (let item = match?.closest('details'); item; item = item.parentElement.closest('details')) item.open = true;
        const control = match?.querySelector('[data-archive-action=edit]')
            || (fold && [...current.querySelectorAll('details')].find(node => node.dataset.fold === fold)?.querySelector('summary'))
            || current.querySelector('[data-plan-list]:not([hidden]) [data-plan-status][aria-pressed=true]')
            || current.querySelector('summary') || card.querySelector('[data-cast-tab][aria-pressed=true]');
        control?.focus({ preventScroll: true });
        control?.scrollIntoView({ block: 'nearest' });
    };
}

function resumeControl(root, control) {
    if (!control) return;
    const identity = node => JSON.stringify([node.tagName, node.id,
        node.dataset.ledgerPerson ? { ledgerPerson: node.dataset.ledgerPerson } : node.dataset,
        node.closest('[data-ledger-card]')?.dataset.ledgerCard, node.closest('[data-archive-key]')?.dataset.archiveKey,
        node.closest('[data-plan-list]')?.dataset.planList, node.closest('details')?.dataset.fold]);
    const key = identity(control);
    return () => {
        const next = control.isConnected ? control : [...root.querySelectorAll('button, input, summary')]
            .find(node => identity(node) === key && !node.closest('[hidden]'));
        if (!next || next.disabled) return;
        next.focus({ preventScroll: true });
        next.click();
    };
}

// Keep the draft in its original controls. Only a confirmed save or discard may
// replace it. A different chat never inherits a pending click or a draft.
export function bindCharacterEditors(root, widget, scopeOf, refresh) {
    if (!root || !widget) return;
    let active, dialog;
    const fields = form => [...form.querySelectorAll('[data-archive-input], [data-relation-scope]')];
    const values = form => JSON.stringify(fields(form).map(input => input.value));
    const current = () => {
        if (active && (!active.form.isConnected || active.scope !== scopeOf())) {
            active = null;
            dialog?.close();
        }
        return active;
    };
    function resume(draft) {
        for (let fold = draft.form.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
        draft.input.focus({ preventScroll: true });
        draft.input.scrollIntoView({ block: 'nearest' });
    }
    function leave(event, control) {
        const draft = current();
        if (!draft || dialog?.open || draft.form.contains(control)) return;
        const cancel = () => draft.form.querySelector('[data-archive-action=cancel]').click();
        if (!draft.saving && values(draft.form) === draft.initial) {
            cancel();
            if (control) return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!active || draft.saving) return;
        const proceed = resumeControl(root, control);
        dialog = document.createElement('dialog');
        dialog.className = 'sw-draft-dialog';
        dialog.setAttribute('aria-labelledby', 'sw-draft-title');
        dialog.innerHTML = `<strong id="sw-draft-title"></strong><div>
            <button type="button" class="tiandao-btn" data-draft="stay" autofocus>继续编辑</button>
            <button type="button" class="tiandao-btn" data-draft="discard">放弃修改</button>
            <button type="button" class="tiandao-btn tiandao-btn-primary" data-draft="save">保存并继续</button></div>`;
        dialog.querySelector('strong').textContent = '这条' + draft.label + '有未保存的修改';
        const prompt = dialog;
        prompt.addEventListener('click', e => {
            const action = e.target.closest('[data-draft]')?.dataset.draft;
            if (action) prompt.close(action);
        });
        prompt.addEventListener('close', () => {
            prompt.remove();
            if (dialog === prompt) dialog = null;
            if (current() !== draft) return;
            if (prompt.returnValue === 'discard') {
                cancel();
                proceed?.();
            } else if (prompt.returnValue === 'save') {
                draft.proceed = proceed;
                draft.form.querySelector('[data-archive-action=save]').click();
            } else resume(draft);
        }, { once: true });
        widget.append(prompt);
        prompt.showModal();
    }
    widget.addEventListener('click', event => {
        if (!active || dialog?.open) return;
        const control = event.target.closest('button, .tiandao-todo-check, summary');
        if (!control || active.form.contains(control)) return;
        if (control.matches('summary') && !control.parentElement.contains(active.form)) return;
        if (root.contains(control) || control.matches('[role=tab], #tiandao_widget_close_btn')) leave(event, control);
    }, true);
    widget.addEventListener('keydown', event => {
        if (!active || event.defaultPrevented || event.isComposing) return;
        if (event.key === 'Escape' && !event.repeat && !dialog?.open) leave(event);
        // Let the native dialog handle Escape without also closing the widget.
        else if (event.key === 'Escape' && dialog?.open) event.stopPropagation();
    }, true);
    return {
        beforeTabChange: leave,
        open(form, label) {
            if (!root.contains(form)) return;
            const draft = active = { form, label, scope: scopeOf(), initial: values(form), input: fields(form)[0] };
            const preview = form.querySelector('[data-detail-preview]');
            form.addEventListener('input', event => {
                draft.input = event.target;
                if (!preview) return;
                const raw = Object.fromEntries(fields(form).map(input => [input.dataset.archiveInput, input.value.trim()]));
                const clean = characterDetailValue(raw);
                preview.hidden = Boolean(clean.body) && Object.keys(raw).every(key => clean[key] === raw[key]);
                preview.textContent = clean.body ? '将保存　' + [clean.time, clean.place, clean.body].filter(Boolean).join(' · ')
                    : '请填写概述，不能只保存来源或引文';
            });
        },
        defer() {
            const draft = current();
            if (!draft || (!draft.saving && values(draft.form) === draft.initial)) return false;
            draft.deferred = true;
            return true;
        },
        cancel(form) {
            if (active?.form !== form) return;
            const deferred = active.deferred;
            active = null;
            if (deferred) refresh();
        },
        beginSave(row) {
            if (!root.contains(row)) return;
            const draft = current(), scope = scopeOf(), focus = recordFocus(row);
            const controls = draft ? [...fields(draft.form), draft.form.querySelector('[data-archive-action=cancel]')]
                .filter(input => !input.disabled) : [];
            if (draft) draft.saving = true;
            for (const input of controls) input.disabled = true;
            return result => {
                if (scope !== scopeOf()) return;
                if (!result) {
                    for (const input of controls) input.disabled = false;
                    if (draft) {
                        draft.saving = false;
                        draft.proceed = null;
                        resume(draft);
                    }
                    return;
                }
                active = null;
                if (draft?.deferred) refresh();
                requestAnimationFrame(() => {
                    if (scope !== scopeOf() || active) return;
                    focus(root, result.updatedKey);
                    draft?.proceed?.();
                });
            };
        },
    };
}

function bindCharacterArchive(root, themeIcons) {
    if (!root) return;
    const plans = bindCharacterPlans(root);
    const panel = root.closest('#tiandao_characters_panel');
    const picker = panel.querySelector('#tiandao_character_picker');
    const search = picker.querySelector('input');
    const matches = picker.querySelector('#tiandao_character_matches');
    const mvu = panel.querySelector('#tiandao_mvu_reader');
    const rail = () => root.querySelector('.sw-cast-rail');
    const buttons = () => [...root.querySelectorAll('[data-ledger-person]')];
    const visible = () => [...root.querySelectorAll('[data-ledger-card]:not([hidden])')];
    let scope, planning, returnTo, active = 'now', filter = 'all';
    const views = new Map(), events = new Map();
    function state(card) {
        const key = card.dataset.ledgerCard;
        if (!views.has(key)) views.set(key, { y: {}, category: '全部', query: '', oldest: false });
        return views.get(key);
    }
    function showSummary(card, expanded) {
        const toggle = card.querySelector('[data-char-toggle]');
        if (toggle.getAttribute('aria-expanded') === String(expanded)) return;
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.querySelector('.tiandao-char-chevron').classList.toggle('expanded', expanded);
        card.querySelector('.sw-cast-side-extra').hidden = !expanded;
    }
    function align() {
        const list = rail();
        if (!list?.clientWidth) return;
        // The same controls and scrollable content are re-used at both widths.
        // Keep the narrow card inside 'now' so its contents never cover another tab.
        const narrow = root.clientWidth <= 760;
        for (const card of visible()) {
            const side = card.querySelector('.sw-cast-side');
            const target = narrow ? card.querySelector('[data-cast-pane=now]') : card;
            const expanded = state(card).summaryExpanded ?? !narrow;
            if (side.parentElement !== target) {
                const focused = side.contains(document.activeElement) && document.activeElement;
                target.prepend(side);
                if (focused) {
                    const next = target.hidden ? card.querySelector('[data-cast-tab][aria-pressed=true]')
                        : expanded ? focused : side.querySelector('[data-char-toggle]');
                    next?.focus({ preventScroll: true });
                }
            }
            showSummary(card, expanded);
        }
        const arrows = root.querySelectorAll('[data-cast-pan]');
        for (const arrow of arrows) arrow.hidden = true;
        if (list.scrollWidth > list.clientWidth + 1) for (const arrow of arrows) arrow.hidden = false;
        const selected = list.querySelector('[aria-pressed=true]');
        if (selected) list.scrollLeft = selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
    }
    function theme(theme = document.documentElement.dataset.swTheme || 'rose') {
        const encounter = root.querySelector('.sw-empty-art');
        if (encounter && encounter.dataset.encounterArt !== theme) {
            encounter.dataset.encounterArt = theme;
            encounter.innerHTML = renderEncounterArt(theme);
            root.querySelector('[data-encounter-emblem]').innerHTML = themeIcons?.[theme] || icon('book');
        }
        for (const card of visible()) {
            const art = card.querySelector('[data-portrait-art]');
            if (art.dataset.portraitArt === theme) continue;
            art.dataset.portraitArt = theme;
            art.innerHTML = renderCharacterArt(theme);
        }
    }
    function updateEvents(card, locateRecent = false) {
        const id = card.dataset.ledgerCard;
        if (!events.has(id)) events.set(id, characterTimeline(planning, id, scope));
        renderEvents(card, events.get(id), state(card), locateRecent);
    }
    function filterKnowledge(card, value) {
        const input = card.querySelector('[data-knowledge-search]');
        if (!input) return;
        const query = fold(value);
        input.value = state(card).knowledge = value;
        input.parentElement.querySelector('[data-knowledge-saved]').hidden = true;
        let found = false;
        for (const row of input.parentElement.querySelectorAll('article')) {
            row.hidden = !!query && !row.querySelector('.sw-record-fields') && !fold(row.firstElementChild.textContent).includes(query);
            if (!row.hidden) found = true;
        }
        input.parentElement.querySelector('[data-knowledge-empty]').hidden = found;
    }
    const changeField = row => row.dataset.archiveField === 'growth' && row.closest('[data-towards]') ? 'relationshipGrowth' : row.dataset.archiveField;
    function showChanges(card) {
        const area = card.querySelector('.sw-cast-updates');
        const labels = { experiences: '经历', knowledge: '知情', growth: '成长', relationshipGrowth: '关系成长', relationNotes: '往来', todo: '待办' };
        const counts = new Map();
        for (const row of card.querySelectorAll('[data-this-round]')) {
            const field = changeField(row);
            if (labels[field]) counts.set(field, (counts.get(field) || 0) + 1);
        }
        area.hidden = !counts.size && !area.childElementCount;
        if (!area.hidden) area.insertAdjacentHTML('afterbegin', '<small>本轮变化</small>' + [...counts].map(([field, n]) =>
            button(`data-change-field="${field}"`, labels[field] + ' ' + n)).join(''));
    }
    function locate(card, row) {
        if (!row) return;
        if (row.dataset.archiveField === 'knowledge') filterKnowledge(card, '');
        active = row.closest('[data-cast-pane]').dataset.castPane;
        show(card, active);
        const plan = row.closest('[data-plan-row]');
        if (plan) plans.selectRow(card, plan);
        for (let fold = row.closest('details'); fold; fold = fold.parentElement.closest('details')) fold.open = true;
        const entry = plan ? plan.querySelector('summary') : row.hasAttribute('data-value-id') ? row : row.closest('article') || row;
        if (!entry.matches('summary')) entry.tabIndex = -1;
        entry.focus({ preventScroll: true });
        entry.scrollIntoView({ block: 'center' });
    }
    const foldId = el => JSON.stringify([el.closest('[data-towards]')?.dataset.towards, el.dataset.fold]);
    function show(card, tab) {
        const view = state(card), scroller = card.querySelector('.sw-cast-scroll');
        const previous = card.dataset.tab;
        if (previous && previous !== tab) view.y[previous] = scroller.scrollTop;
        card.dataset.tab = tab;
        for (const item of card.querySelectorAll('[data-cast-tab]')) item.setAttribute('aria-pressed', String(item.dataset.castTab === tab));
        for (const pane of card.querySelectorAll('[data-cast-pane]')) pane.hidden = pane.dataset.castPane !== tab;
        if (previous !== tab) scroller.scrollTop = view.y[tab] || 0;
    }
    function mount(chat, _data, archive) {
        if (scope !== chat) {
            scope = chat;
            returnTo = null;
            active = 'now';
            filter = 'all';
            views.clear();
            if (picker.open) picker.close();
        }
        planning = archive;
        events.clear();
        const help = root.querySelector('[data-character-empty-dialog]');
        if (help) {
            if (picker.open) picker.close();
            bindArchiveHelp(root.querySelector('.sw-empty-help'), help);
        }
        select(null, true);
        plans.mount(chat);
        if (picker.open) lookup();
    }
    // Archive notes can change without changing a card's HTML. Leave the focused
    // controls, relationship return button and MVU reader in place on that path.
    function refresh(_data, archive) {
        planning = archive;
        events.clear();
        for (const card of visible()) updateEvents(card);
    }
    function select(origin, remount = false) {
        const cards = visible();
        if (origin) active = 'relations';
        const selected = cards[0];
        if (!remount) returnTo = origin && selected ? { key: origin.key, target: selected.dataset.ledgerCard } : null;
        if (returnTo && (returnTo.target !== selected?.dataset.ledgerCard || !buttons().some(b => b.dataset.ledgerPerson === returnTo.key))) returnTo = null;
        const slot = selected?.querySelector('[data-mvu-slot]') || panel;
        if (mvu && mvu.parentElement !== slot) {
            const previous = mvu.closest('[data-ledger-card]');
            if (previous) state(previous).mvuOpen = mvu.open;
            slot.append(mvu);
            mvu.open = selected ? Boolean(state(selected).mvuOpen) : false;
        }
        align();
        for (const card of cards) {
            const s = state(card);
            const mounting = !card.dataset.tab;
            if (mounting) {
                for (const el of card.querySelectorAll('details[data-fold]')) {
                    const open = s.folds?.get(foldId(el));
                    if (open !== undefined) el.open = open;
                }
                filterKnowledge(card, s.knowledge || '');
                showChanges(card);
                card.querySelector('[data-event-basis]').value = s.basis || 'record';
                const input = card.querySelector('[data-event-search]');
                input.value = s.query;
                input.hidden = !s.query;
                card.querySelector('[data-find-event]').setAttribute('aria-expanded', String(!input.hidden));
                for (const tag of card.querySelectorAll('[data-event-category]')) tag.setAttribute('aria-pressed', String(tag.dataset.eventCategory === s.category));
                const order = card.querySelector('[data-order]');
                order.setAttribute('aria-pressed', String(s.oldest));
                order.textContent = s.oldest ? '最早在前' : '最新在前';
            }
            updateEvents(card);
            show(card, active);
            if (mounting) card.querySelector('.sw-cast-side').scrollTop = s.sideY || 0;
        }
        theme();
        root.querySelectorAll('[data-cast-return]').forEach(el => el.remove());
        if (returnTo && selected) {
            const section = selected.querySelector('[data-cast-pane="relations"]');
            const reverse = [...section.querySelectorAll('[data-towards]')].find(row => row.dataset.towards === returnTo.key);
            const message = reverse ? '' : '暂无反向记录　';
            const anchor = reverse || section;
            anchor.insertAdjacentHTML('afterbegin', button(`data-cast-return="${html(returnTo.key)}"`, message + icon('arrow-left') + ' 返回上一视角'));
            if (remount) return;
            if (reverse) reverse.querySelector('details').open = true;
            const back = anchor.firstElementChild;
            back.focus({ preventScroll: true });
            back.scrollIntoView({ block: 'nearest' });
        }
    }
    function lookup() {
        const q = fold(search.value);
        const items = buttons().filter(item => {
            const { present, changed, match } = item.dataset;
            return (!q || fold(match).includes(q)) && (filter === 'all' || (filter === 'changed' ? changed === 'true' : (filter === 'here') === (present === 'true')));
        });
        matches.innerHTML = items.map(item => button(`data-pick="${html(item.dataset.ledgerPerson)}" aria-pressed="${item.getAttribute('aria-pressed')}"`,
            `<span>${html(item.textContent)}<small>${item.dataset.present === 'true' ? '在场' : '暂离场'}</small></span><small>${html(item.dataset.place)}</small>`)).join('') || empty('没有匹配的人物');
        for (const tag of picker.querySelectorAll('[data-cast-filter]')) tag.setAttribute('aria-pressed', String(tag.dataset.castFilter === filter));
    }
    picker.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.castFilter) { filter = b.dataset.castFilter; lookup(); }
        else {
            picker.close();
            const match = buttons().find(t => t.dataset.ledgerPerson === b.dataset.pick);
            match?.click();
            match?.focus({ preventScroll: true });
        }
    });
    search.addEventListener('input', lookup);
    picker.addEventListener('keydown', e => {
        if (e.key === 'Escape') e.stopPropagation();
        if (e.key === 'Enter' && e.target === search && !e.isComposing) {
            e.preventDefault();
            const results = matches.querySelectorAll('[data-pick]');
            if (results.length === 1) results[0].click();
            else results[0]?.focus();
        }
    });
    root.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset, card = b.closest('[data-ledger-card]');
        if (card && 'openGrowth' in d) {
            locate(card, card.querySelector('[data-growth-unlisted]'));
            return;
        }
        if (card && 'clearEvents' in d) {
            const view = state(card), pane = card.querySelector('[data-cast-pane="timeline"]');
            const input = pane.querySelector('[data-event-search]');
            view.query = input.value = '';
            view.category = '全部';
            input.hidden = true;
            pane.querySelector('[data-find-event]').setAttribute('aria-expanded', 'false');
            for (const tag of pane.querySelectorAll('[data-event-category]')) tag.setAttribute('aria-pressed', String(tag.dataset.eventCategory === view.category));
            updateEvents(card);
            card.querySelector('.sw-cast-scroll').scrollTop = 0;
            pane.querySelector('[data-event-category="全部"]').focus({ preventScroll: true });
            return;
        }
        if (card && d.showSaved) {
            locate(card, [...card.querySelectorAll('[data-archive-field=knowledge]')].find(row => row.dataset.archiveKey === d.showSaved));
            return;
        }
        if (card && d.openPlan) {
            locate(card, [...card.querySelectorAll('[data-plan-row]')].find(item => item.dataset.planRow === d.openPlan));
            return;
        }
        if (card && d.valueTarget) {
            locate(card, [...card.querySelectorAll('[data-value-id]')].find(item => item.dataset.valueId === d.valueTarget));
            return;
        }
        if (card && d.statusTarget) {
            const name = d.statusTarget;
            let target;
            if (name === 'identity') {
                state(card).summaryExpanded = true;
                showSummary(card, true);
                target = card.querySelector('[data-char-toggle]');
            } else if (name === 'body' || name === 'wear') {
                target = card.querySelector('[data-status-field="' + name + '"]');
                target.closest('details').open = true;
                target.tabIndex = -1;
            } else {
                active = 'wear';
                show(card, active);
                target = card.querySelector('[data-group="' + name + '"] [data-item-toggle]');
                if (target.getAttribute('aria-expanded') === 'false') target.click();
            }
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'nearest' });
            return;
        }
        if (card && (d.eventTarget || d.changeField)) {
            const targets = [...card.querySelectorAll('[data-archive-key]')].filter(item => d.eventTarget
                ? item.dataset.archiveKey === d.eventTarget
                : item.hasAttribute('data-this-round') && changeField(item) === d.changeField);
            const position = Number(b.dataset.position) || 0;
            if (targets.length > 1) b.dataset.position = String((position + 1) % targets.length);
            locate(card, targets[position] || targets[0]);
            return;
        }
        if (card && d.contactInteraction) {
            const edge = b.closest('[data-towards]');
            const item = [...edge.querySelectorAll('[data-interaction-id]')].find(row => row.dataset.interactionId === d.contactInteraction);
            if (item) {
                item.closest('.sw-contact-group').open = true;
                item.focus({ preventScroll: true });
                item.scrollIntoView({ block: 'nearest' });
            }
            return;
        }
        if ('openPicker' in d) {
            search.value = ''; filter = 'all'; lookup(); picker.showModal();
            if (root.clientWidth > 640) search.focus();
        }
        if (d.castPan) rail().scrollLeft += Number(d.castPan) * rail().clientWidth * .8;
        if (d.castReturn) buttons().find(t => t.dataset.ledgerPerson === d.castReturn)?.click();
        if (!card) return;
        if ('charToggle' in d) {
            const expanded = b.getAttribute('aria-expanded') !== 'true';
            state(card).summaryExpanded = expanded;
            showSummary(card, expanded);
            return;
        }
        if (d.castTab || d.castOpen) {
            active = d.castTab || d.castOpen;
            for (const item of visible()) show(item, active);
            if (d.castOpen === 'timeline') {
                updateEvents(card, true);
                const recent = card.querySelector('[data-recent-event]');
                if (recent) {
                    recent.focus({ preventScroll: true });
                    recent.scrollIntoView({ block: 'nearest' });
                    return;
                }
            }
            if (d.contactTarget) {
                const edge = [...card.querySelectorAll('[data-towards]')].find(row => row.dataset.towards === d.contactTarget);
                if (edge) {
                    edge.querySelector('details').open = true;
                    const item = edge.querySelector('[data-contact-latest]');
                    if (item) item.closest('.sw-contact-group').open = true;
                    const target = item || edge.querySelector('summary');
                    target.focus({ preventScroll: true });
                    target.scrollIntoView({ block: 'nearest' });
                    return;
                }
            }
            if (d.castOpen) {
                card.querySelector('.sw-cast-scroll').scrollTop = 0;
                card.querySelector('[data-cast-tab][aria-pressed=true]').focus({ preventScroll: true });
            }
        }
        if (d.eventCategory || 'order' in d || 'findEvent' in d) {
            const s = state(card);
            if (d.eventCategory) {
                s.category = d.eventCategory;
                for (const tag of b.parentElement.children) tag.setAttribute('aria-pressed', String(tag === b));
            } else if ('order' in d) {
                s.oldest = !s.oldest;
                b.setAttribute('aria-pressed', String(s.oldest));
                b.textContent = s.oldest ? '最早在前' : '最新在前';
            } else {
                const input = card.querySelector('[data-event-search]');
                input.hidden = !input.hidden;
                b.setAttribute('aria-expanded', String(!input.hidden));
                if (!input.hidden) input.focus();
                else s.query = input.value = '';
            }
            updateEvents(card);
            card.querySelector('.sw-cast-scroll').scrollTop = 0;
        }
    });
    root.addEventListener('change', e => {
        if (!e.target.matches('[data-event-basis]')) return;
        const card = e.target.closest('[data-ledger-card]');
        state(card).basis = e.target.value;
        updateEvents(card);
        card.querySelector('.sw-cast-scroll').scrollTop = 0;
    });
    root.addEventListener('input', e => {
        if (e.target.matches('[data-knowledge-search]')) {
            filterKnowledge(e.target.closest('[data-ledger-card]'), e.target.value);
            return;
        }
        if (!e.target.matches('[data-event-search]')) return;
        const card = e.target.closest('[data-ledger-card]');
        state(card).query = e.target.value;
        updateEvents(card);
        card.querySelector('.sw-cast-scroll').scrollTop = 0;
    });
    root.addEventListener('keydown', e => {
        if (e.isComposing) return;
        if (e.key === 'Escape' && e.target.matches('[data-knowledge-search]')) {
            e.preventDefault();
            filterKnowledge(e.target.closest('[data-ledger-card]'), '');
            e.target.parentElement.querySelector('summary').focus();
            return;
        }
        if (e.key === 'Escape' && e.target.matches('[data-event-search]')) {
            e.preventDefault();
            const btn = e.target.parentElement.querySelector('[data-find-event]');
            btn.click(); btn.focus();
        }
        const group = e.target.closest('.sw-cast-rail,.sw-cast-tabs');
        if (!group || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const items = [...group.children];
        const index = items.indexOf(e.target) + (e.key === 'ArrowLeft' ? -1 : 1);
        const item = items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + items.length) % items.length];
        item.click(); item.focus({ preventScroll: true });
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(align).observe(root);
    return { mount, refresh, select, theme, remember() {
        for (const card of visible()) {
            const view = state(card);
            view.folds = new Map([...card.querySelectorAll('details[data-fold]')].map(el => [foldId(el), el.open]));
            view.y[card.dataset.tab] = card.querySelector('.sw-cast-scroll').scrollTop;
            view.sideY = card.querySelector('.sw-cast-side').scrollTop;
            if (mvu) view.mvuOpen = mvu.open;
        }
        if (mvu && root.contains(mvu)) panel.append(mvu);
    } };
}

export { characterCard, characterDirectory, characterItems, characterRelations, characterSummary, characterStamp, bindCharacterArchive, icon as characterIcon };
