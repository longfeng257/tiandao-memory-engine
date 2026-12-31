import { characterDisplayName } from './character-memory.js';
import { renderCharacterArt } from './character-art.js';
import { renderEncounterArt } from './character-empty.js';
import { bindArchiveHelp } from './archive-view-ui.js';
import { characterTimeline } from './character-timeline.js';
import { bindCharacterPlans } from './character-plans.js';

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

function characterDirectory(entries, selected, changes, location) {
    const here = entries.filter(([, info]) => info.present !== false).length;
    const rail = entries.map(([key, info]) => {
        const name = characterDisplayName(key, info);
        const aliases = Array.isArray(info.aliases) ? info.aliases : [];
        const away = info.present === false;
        return button(`data-ledger-person="${html(key)}" aria-pressed="${key === selected}" data-present="${!away}" data-changed="${changes.has(key)}"
            data-match="${html([name, key, ...aliases].filter(Boolean).join(' '))}" data-place="${html(location(key, info))}"
            aria-label="${html(name)}，${away ? '暂离场' : '在场'}"`, `<i></i><span>${html(name)}</span>`);
    }).join('');
    return `<div class="sw-cast-directory">
        ${button('data-open-picker aria-haspopup="dialog" aria-label="打开人物名录，搜索姓名或别名"', `${icon('magnifying-glass')}<span>人物名录</span><small>${entries.length}</small>`)}
        ${button('data-cast-pan="-1" aria-label="向前翻人物" hidden', icon('chevron-left'))}
        <div class="sw-cast-rail" role="group" aria-label="当前在场 · ${here}　暂离场 · ${entries.length - here}">${rail}</div>
        ${button('data-cast-pan="1" aria-label="向后翻人物" hidden', icon('chevron-right'))}
    </div>`;
}

function measures(rows) {
    return `<div class="sw-cast-values">${rows.map(({ label, value }) =>
        `<div><span>${html(label)}</span><code>${html(value)}</code></div>`).join('')}</div>`;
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

function characterRelations(name, chars, records, values, enabled, lane) {
    const display = key => Object.hasOwn(chars, key) ? characterDisplayName(key, chars[key]) : key;
    const edges = new Map();
    for (const { path: [, target, ...keys], value } of values) {
        if (target === name) continue;
        if (!edges.has(target)) edges.set(target, { target, fields: [] });
        const edge = edges.get(target);
        const label = keys.join(' › ') || '关系';
        if (['关系', '关系阶段', '关系状态'].includes(label) && typeof value === 'string' && !/^[-+]?\d/.test(value)) edge.stage = value;
        else edge.fields.push({ label, value });
    }
    for (const { target, public: open, private: limited, interaction = [], anniversary = [] } of records) {
        if (target.id === name) continue;
        const edge = edges.get(target.id) || { target: target.id, fields: [] };
        edge.label = target.name;
        edge.detail = lane('公开关系', open) + lane('私下关系', limited)
            + lane('相处过程', interaction) + lane('纪念日', anniversary);
        edges.set(target.id, edge);
    }
    // Use the owner's recorded address, never an identity learned by somebody else.
    const targetName = edge => html(edge.label || edge.target);
    const direction = edge => `<span class="sw-cast-direction"><span>${html(display(name))}</span> → <strong>${targetName(edge)}</strong>${edge.stage ? `<em>${html(edge.stage)}</em>` : ''}</span>`;
    const rows = [...edges.values()];
    const list = rows.map(edge => {
        const link = Object.hasOwn(chars, edge.target) ? button(`data-ledger-jump="${html(edge.target)}" aria-label="看${targetName(edge)}的视角"`, `看对方视角 ${icon('chevron-right')}`) : '';
        return `<article class="sw-cast-edge" data-towards="${html(edge.target)}">
            <div class="sw-cast-row">${direction(edge)}${link}</div>
            ${edge.fields.length ? measures(edge.fields) : ''}${edge.detail || ''}</article>`;
    }).join('');
    const first = rows[0];
    const primary = first?.fields[0];
    const score = primary ? `<span class="sw-cast-score">${html(primary.label)} <strong>${html(primary.value)}</strong></span>` : '';
    const lead = first ? `<div class="sw-cast-lead">${button('data-cast-open="relations"', direction(first) + score + icon('chevron-right'))}</div>` : '';
    return { count: rows.length, lead, content: `<section aria-label="人物关系">${title('link', html(display(name)) + '的视角')}
        ${list || empty(enabled ? '暂无明确的关系变化' : '暂无关系数值，关系档案未开启')}</section>` };
}

function characterCard({ key, displayName = key, selected, away, expanded, bodyId, identity, place, action, actionLabel, fields, variables,
    wearHtml, clothing, relations, tasks, taskCount, quickTasks, experience, growth, progress }) {
    const tabs = [['now', '近况', 'user'], ['wear', '衣物', 'shirt'], ['relations', '关系', 'link', relations.count],
        ['tasks', '待办', 'list-check', taskCount], ['timeline', '时间线', 'clock']];
    const nav = tabs.map(([id, label, symbol, count]) => button(`data-cast-tab="${id}" aria-pressed="${id === 'now'}" aria-controls="${bodyId}-${id}"`,
        `${icon(symbol)}${label}${count || id === 'tasks' ? `<small>${count}</small>` : ''}`)).join('');
    const pane = (id, content) => `<section id="${bodyId}-${id}" data-cast-pane="${id}" ${id === 'now' ? '' : 'hidden'}>${content}</section>`;
    const timeline = `<div class="sw-cast-tools">
        <div class="sw-cast-filters" role="group" aria-label="筛选时间线">${categories.map((c,i) => button(`data-event-category="${c}" aria-pressed="${i === 0}"`, c)).join('')}</div>
        ${button('data-order aria-label="切换时间顺序" aria-pressed="false"', '最新在前')}${button('data-find-event aria-label="搜索时间和地点" aria-expanded="false"',icon('magnifying-glass'))}
        <input type="search" class="tiandao-input" data-event-search placeholder="搜索时间、地点或经历" aria-label="搜索时间、地点或经历" hidden>
        </div><div class="sw-cast-log" aria-label="个人时间线"></div>`;
    const heading = `<span data-portrait-art aria-hidden="true"></span>${identity}
        <span class="tiandao-char-chevron${expanded ? ' expanded' : ''}" aria-hidden="true">${icon('chevron-down')}</span>`;
    const longName = Array.from(displayName).length >= 9;
    return `<article class="tiandao-char-card sw-cast-card${away ? ' tiandao-char-away' : ''}${expanded ? ' tiandao-char-expanded' : ''}" data-ledger-card="${html(key)}" ${selected ? '' : 'hidden'}>
        <aside class="sw-cast-side" aria-label="人物与近期安排">
            ${button(`class="sw-cast-identity${longName ? ' is-long' : ''}" data-char-toggle="${html(key)}" aria-expanded="${expanded}" aria-controls="${bodyId}-bio"`, heading)}
            <div class="sw-cast-side-extra">
                <div id="${bodyId}-bio" class="sw-cast-bio" ${expanded ? '' : 'hidden'}>
                    <div class="sw-cast-place">${icon('location-dot')}${html(place)}</div>
                    <p class="sw-cast-action">${actionLabel && actionLabel !== '当前行动' ? `<small>${html(actionLabel)}</small>` : ''}${html(action)}</p>
                </div>
                ${quickTasks ? `<section>${button('data-cast-open="tasks"',`${icon('list-check')}人物待办 <small>${taskCount} 未完成</small>${icon('chevron-right')}`)}${quickTasks}</section>` : ''}
                <section data-last-event hidden></section>
            </div>
        </aside>
        <div id="${bodyId}" class="tiandao-char-body">
            <div class="sw-cast-tabs" role="group" aria-label="人物资料">${nav}</div>
            <div class="sw-cast-scroll" tabindex="0" role="region" aria-label="人物详情">
                ${pane('now', title('feather-pointed', '当前状态') + fields + (variables.length ? `<section class="sw-cast-stats">${title('chart-simple','状态数值')}${measures(variables)}</section>` : '')
                    + relations.lead + progress + '<div data-mvu-slot></div>' + experience + growth)}
                ${pane('wear', title('shirt', '当前穿着') + wearHtml + clothing)}
                ${pane('relations',relations.content)}${pane('tasks',tasks)}${pane('timeline',timeline)}
            </div>
        </div>
    </article>`;
}

function eventHtml(row) {
    const time = html(row.time).replace(/^(.*)\s+(\d{1,2}:\d{2}|\S+时(?:初|末)?)$/u, '$1 <span>$2</span>')
        .replace(/^(\d{4}年)(\d{1,2}月\d{1,2}日)/u, '$1<wbr><b>$2</b>');
    return `<article data-category="${html(row.category)}">
        <time>${time}</time><div>
            ${row.place ? `<div class="sw-cast-location">${icon('location-dot')}${html(row.place)}</div>` : ''}
            <span class="sw-cast-badge">${html(row.badge)}</span> <strong>${html(row.title)}</strong>
            ${row.body ? `<p>${html(row.body)}</p>` : ''}
            ${row.meta ? `<small class="sw-cast-note">${html(row.meta)}</small>` : ''}
        </div></article>`;
}

function renderEvents(card, events) {
    const pane = card.querySelector('[data-cast-pane="timeline"]');
    const category = pane.querySelector('[data-event-category][aria-pressed=true]').dataset.eventCategory;
    const query = fold(pane.querySelector('[data-event-search]').value);
    const ascending = pane.querySelector('[data-order]').getAttribute('aria-pressed') === 'true';
    const filtered = events.filter(row => (category === '全部' || row.category === category || row.categories?.includes(category))
        && (!query || fold([row.title, row.time, row.place, row.badge, row.body, row.meta].join(' ')).includes(query)));
    if (ascending) filtered.reverse();
    pane.querySelector('.sw-cast-log').innerHTML = filtered.map(eventHtml).join('')
        || empty(events.length ? '没有符合条件的经历' : '暂无个人经历');
    const last = card.querySelector('[data-last-event]');
    const recent = events.find(row => row.category === '经历');
    last.hidden = !recent;
    if (!recent) {
        last.replaceChildren();
        return;
    }
    const caption = [recent.time, recent.place, recent.title !== recent.body && recent.title].filter(Boolean).join(' · ');
    last.innerHTML = button('data-cast-open="timeline"', `${icon('clock')}最近经历${icon('chevron-right')}`)
        + `<small>${html(caption)}</small><span>${html(recent.body || recent.title)}</span>`;
}

export function renderCharacterEmpty() {
    const flourish = `<svg viewBox="0 0 110 22" aria-hidden="true" fill="currentColor">
        <path d="M1 11H93M58 11Q69 11 78 6M63 11Q74 11 82 16" fill="none" stroke="currentColor"/>
        <circle cx="5" cy="11" r="1.6"/>
        <path d="M73 8Q78 1 88 4Q82 8 73 8M80 15Q87 21 94 19Q87 14 80 15M102 3Q103 10 108 11Q103 12 102 19Q101 12 96 11Q101 10 102 3"/>
    </svg>`;
    return `<div class="sw-character-empty" data-character-empty>
        <div data-encounter-art aria-hidden="true"></div>
        <h3>${flourish}<span>尚未收录人物</span>${flourish}</h3>
        <p><span>随着剧情推进，这里会陆续记录</span><span>人物的近况、关系与经历。</span></p>
        <button type="button" class="sw-character-empty-help" data-character-empty-help aria-haspopup="dialog" aria-controls="sw-character-help">
            ${icon('book')}人物如何收录${icon('chevron-right')}
        </button>
        <dialog id="sw-character-help" class="sw-character-empty-dialog" data-character-empty-dialog aria-labelledby="sw-character-empty-title">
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
        </dialog>
    </div>`;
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
    let scope, memory, planning, returnTo, active = 'now', filter = 'all';
    const views = new Map(), events = new Map();
    function state(card) {
        const key = card.dataset.ledgerCard;
        if (!views.has(key)) views.set(key, { y: {}, category: '全部', query: '', oldest: false });
        return views.get(key);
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
            if (side.parentElement !== target) {
                const focused = side.contains(document.activeElement) && document.activeElement;
                target.prepend(side);
                if (focused) (target.hidden ? card.querySelector('[data-cast-tab][aria-pressed=true]') : focused)?.focus({ preventScroll: true });
            }
        }
        const arrows = root.querySelectorAll('[data-cast-pan]');
        for (const arrow of arrows) arrow.hidden = true;
        if (list.scrollWidth > list.clientWidth + 1) for (const arrow of arrows) arrow.hidden = false;
        const selected = list.querySelector('[aria-pressed=true]');
        if (selected) list.scrollLeft = selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2;
    }
    function theme(theme = document.documentElement.dataset.swTheme || 'rose') {
        const encounter = root.querySelector('[data-encounter-art]');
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
    function updateEvents(card) {
        const id = card.dataset.ledgerCard;
        if (!events.has(id)) events.set(id, characterTimeline(planning, id, memory));
        renderEvents(card, events.get(id));
    }
    function show(card, tab) {
        const view = state(card), scroller = card.querySelector('.sw-cast-scroll');
        const previous = card.dataset.tab;
        if (previous && previous !== tab) view.y[previous] = scroller.scrollTop;
        card.dataset.tab = tab;
        for (const item of card.querySelectorAll('[data-cast-tab]')) item.setAttribute('aria-pressed', String(item.dataset.castTab === tab));
        for (const pane of card.querySelectorAll('[data-cast-pane]')) pane.hidden = pane.dataset.castPane !== tab;
        if (previous !== tab) scroller.scrollTop = view.y[tab] || 0;
    }
    function mount(chat, data, archive) {
        if (scope !== chat) {
            scope = chat;
            returnTo = null;
            active = 'now';
            filter = 'all';
            views.clear();
            if (picker.open) picker.close();
        }
        memory = data;
        planning = archive;
        events.clear();
        const help = root.querySelector('[data-character-empty-dialog]');
        if (help) {
            if (picker.open) picker.close();
            bindArchiveHelp(root.querySelector('[data-character-empty-help]'), help);
        }
        select(null, true);
        plans.mount(chat);
        if (picker.open) lookup();
    }
    // Archive notes can change without changing a card's HTML. Leave the focused
    // controls, relationship return button and MVU reader in place on that path.
    function refresh(data, archive) {
        memory = data;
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
        if (mvu && mvu.parentElement !== slot) slot.append(mvu);
        for (const card of cards) {
            const s = state(card);
            const mounting = !card.dataset.tab;
            if (mounting) {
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
        align();
        root.querySelectorAll('[data-cast-return]').forEach(el => el.remove());
        if (returnTo && selected) {
            const section = selected.querySelector('[data-cast-pane="relations"]');
            const reverse = [...section.querySelectorAll('[data-towards]')].find(row => row.dataset.towards === returnTo.key);
            const message = reverse ? '' : '暂无反向记录　';
            const anchor = reverse || section;
            anchor.insertAdjacentHTML('afterbegin', button(`data-cast-return="${html(returnTo.key)}"`, message + icon('arrow-left') + ' 返回上一视角'));
            if (remount) return;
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
            `<span>${html(item.textContent)}<small>${item.dataset.present === 'true' ? '在场' : '暂离场'}</small></span>${item.getAttribute('aria-pressed') === 'true' ? `<small>${html(item.dataset.place)}</small>` : ''}`)).join('') || empty('没有匹配的人物');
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
        if (e.key === 'Enter' && e.target === search && !e.isComposing) matches.querySelector('button')?.click();
    });
    root.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        const d = b.dataset, card = b.closest('[data-ledger-card]');
        if ('openPicker' in d) {
            search.value = ''; filter = 'all'; lookup(); picker.showModal();
            if (root.clientWidth > 640) search.focus();
        }
        if (d.castPan) rail().scrollLeft += Number(d.castPan) * rail().clientWidth * .8;
        if (d.castReturn) buttons().find(t => t.dataset.ledgerPerson === d.castReturn)?.click();
        if (!card) return;
        if (d.castTab || d.castOpen) {
            active = d.castTab || d.castOpen;
            for (const item of visible()) show(item, active);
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
    root.addEventListener('input', e => {
        if (!e.target.matches('[data-event-search]')) return;
        const card = e.target.closest('[data-ledger-card]');
        state(card).query = e.target.value;
        updateEvents(card);
        card.querySelector('.sw-cast-scroll').scrollTop = 0;
    });
    root.addEventListener('keydown', e => {
        if (e.isComposing) return;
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
            view.y[card.dataset.tab] = card.querySelector('.sw-cast-scroll').scrollTop;
            view.sideY = card.querySelector('.sw-cast-side').scrollTop;
        }
        if (mvu && root.contains(mvu)) panel.append(mvu);
    } };
}

export { characterCard, characterDirectory, characterItems, characterRelations, bindCharacterArchive, icon as characterIcon };
