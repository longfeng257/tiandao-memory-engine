import { placeHistory, placeEventText } from './place-memory.js';
import { paginateArchive } from './archive-view-ui.js';

const fold = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const escape = value => String(value ?? '').replace(/[<>&"']/g, char => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;',
}[char]));
const pathOf = place => place.path.join(' / ');
const aliasesOf = place => [...place.aliases].filter(name =>
    name !== place.name && name !== pathOf(place) && name !== place.path.join('·')).join('、');
const roundOf = record => String(record.roundRange || '').replace('-', '–');
const icons = {
    back: '<path d="m14 5-7 7 7 7"/>',
    next: '<path d="m10 5 7 7-7 7"/>',
    down: '<path d="m5 9 7 7 7-7"/>',
    search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
    book: '<path d="M12 5Q7 2 2 4v15q5-2 10 1 5-3 10-1V4q-5-2-10 1v15"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
const icon = name => `<svg class="sw-place-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const button = (action, text, label, cls, value = '', attrs = '') =>
    `<button type="button" class="sw-place-${cls}" data-place-action="${action}" data-place-value="${escape(value)}" aria-label="${escape(label)}" title="${escape(label)}" ${attrs}>${text}</button>`;

function ornament(theme) {
    const bottom = ['rose', 'emerald', 'threadbook', 'washipaper', 'pudding'];
    const name = bottom.includes(theme) || ['moonveil', 'starglass', 'grimoire'].includes(theme) ? theme : 'rose';
    const src = new URL(`./media/places/${name}.webp`, import.meta.url);
    return `<svg viewBox="0 0 360 160" data-print="${name}" aria-hidden="true" focusable="false"
        preserveAspectRatio="${bottom.includes(name) ? 'xMaxYMax' : 'xMaxYMid'} meet">
        <image y="-56" width="360" height="272" href="${escape(src)}"/></svg>`;
}

function grouped(items, key) {
    const groups = new Map();
    for (const item of items) {
        const name = item[key];
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(item);
    }
    return [...groups];
}

// Only local records contribute to the directory. A promise resolved elsewhere belongs in the reader.
function directoryModel(atlas, query, region) {
    const many = atlas.places.length >= 6;
    const ordered = atlas.places.slice().sort((a, b) => b.records.at(-1).endMessageId - a.records.at(-1).endMessageId);
    const regions = [...new Set(ordered.map(place => place.region).filter(Boolean))];
    if (!many || regions.length < 2 || !regions.includes(region)) region = '';
    const includes = value => fold(value).includes(query);
    const eventMatches = ({ note }) => [note.time, ...note.people, placeEventText(note)].some(includes);
    const entries = [];
    for (const place of ordered) {
        if (region && region !== place.region) continue;
        const byName = !query || [...place.path, ...place.aliases, pathOf(place), place.path.join(''), place.path.join('·')].some(includes);
        const local = byName ? place.records : place.records.filter(eventMatches);
        if (local.length) entries.push({ place, region: place.region, parent: place.parent, local, byName });
    }
    const tree = grouped(entries, 'region').map(([name, items]) => ({
        name, count: items.length, levels: grouped(items, 'parent'),
    }));
    const list = tree.flatMap(group => group.levels.flatMap(([, children]) => children));
    return { tree, list, region, regions, query, many, eventMatches };
}

function directory(model, selected) {
    function leaf({ place, local }) {
        const alias = aliasesOf(place);
        const alternate = alias && model.query && fold(alias).includes(model.query)
            ? `<small class="sw-place-aka">又名 ${escape(alias)}</small>` : '';
        const summary = model.many ? '' : `<span class="sw-place-snippet">${escape(placeEventText(local.at(-1).note))}</span>`;
        const count = local.length > 1 ? `<small>${local.length} 条</small>` : '';
        const text = `<span class="sw-place-leafName"><b>${escape(place.name)}</b>${alternate}</span>${count}${icon('next')}${summary}`;
        return button('detail', text, pathOf(place) + '，查看地点档案', 'leaf', place.id, `aria-current="${place === selected}"`);
    }
    const groups = model.tree.map(({ name, count, levels }) => `<details class="sw-place-tree" open data-group="${escape(name)}">
        <summary>${icon('down')}<strong>${escape(name || '未标区域')}</strong>${model.many ? '<small>' + count + ' 处</small>' : ''}</summary>
        <div class="sw-place-treeBody">${levels.map(([parent, children]) => `<div class="sw-place-twig${parent ? '' : ' sw-place-direct'}">
            ${parent ? `<span class="sw-place-parent">${escape(parent)}</span>` : ''}
            <div class="sw-place-leaves">${children.map(leaf).join('')}</div></div>`).join('')}</div></details>`);
    return `<nav class="sw-place-directory" aria-label="按区域和上级场所查找地点">${groups.join('')}</nav>`;
}

function banner(place, art) {
    const path = place.path.slice(0, -1).join(' / '), alias = aliasesOf(place);
    const wide = place.name.length > 7 || path.length > 16 || alias.length > 12;
    const recent = roundOf(place.records.at(-1));
    return `<div class="sw-place-placeBanner${wide ? ' sw-place-wideName' : ''}">
        <div class="sw-place-intro">
            ${path ? `<small class="sw-place-path">${escape(path)}</small>` : ''}
            <h2>${escape(place.name)}</h2>
            ${alias ? `<small class="sw-place-alias">别名 · ${escape(alias)}</small>` : ''}
            ${recent ? `<small class="sw-place-stamp">此地最近记录 · 第 ${escape(recent)} 轮</small>` : ''}
        </div><div class="sw-place-art sw-place-cover" aria-hidden="true">${art}</div></div>`;
}

function meta(record, compact = false) {
    const { note, isCurrent, uncertainTime, archiveOrder } = record;
    let status = note.stateKey ? (uncertainTime ? '时间先后未明' : isCurrent ? '当前状态' : '此前状态')
        : note.kind === 'promise' ? '重要立约' : note.kind === 'resolved' ? '约定结果' : compact ? '' : '当地要事';
    if (archiveOrder) status += ' · 按归档顺序';
    if (note.manualState || note.manualEvent) status += (status ? ' · ' : '') + '手工修订';
    const type = isCurrent ? 'now' : note.stateKey ? 'past' : note.kind;
    const tag = status ? `<span class="sw-place-tag sw-place-t${escape(type)}">${status}</span>` : '';
    return `<div class="sw-place-notehead"><time>${escape(note.time || '时间不详')}</time><span class="sw-place-person">${escape(note.people.join('、') || '未记名')}</span>${tag}</div>`;
}

function recordHtml(record, place, key, compact = false) {
    const other = record.place === place ? '' : `<small class="sw-place-other">履约地点 · ${escape(pathOf(record.place))}</small>`;
    const label = '核对原文、编辑或删除' + (record.roundRange ? ' · 第 ' + roundOf(record) + ' 轮' : '');
    const tools = button('source', icon('more'), label, 'tools', record.order, `aria-haspopup="dialog" data-archive-key="${escape(key)}"`);
    return `<article class="sw-place-note"><div>${other}${meta(record, compact)}<p>${escape(placeEventText(record.note))}</p></div>${tools}</article>`;
}

function pageControls({ pages, page }) {
    if (pages < 2) return '';
    return `<div class="sw-place-pages">
        ${button('page', icon('back'), '上一页', 'outline', page - 1, page ? '' : 'disabled')}
        <span>${page + 1} / ${pages} 页</span>
        ${button('page', icon('next'), '下一页', 'outline', page + 1, page + 1 < pages ? '' : 'disabled')}</div>`;
}

function navigation(position, count) {
    const steps = count > 1 ? `<div class="sw-place-step">
        ${button('step', icon('back'), '上一处', 'previous', -1, position ? '' : 'disabled')}
        <span>${position + 1} / ${count}</span>
        ${button('step', icon('next'), '下一处', 'next', 1, position + 1 < count ? '' : 'disabled')}</div>` : '';
    return `<div class="sw-place-mobileNav">${button('return', icon('back') + '地点目录', '返回地点目录', 'goBack')}${steps}</div>`;
}

function emptyView(enabled, progress, art) {
    const copy = enabled ? '公开正文里有据可查的场所变化、重要事件、人生里程碑和重要约定，会归到发生地点。日常进出不会生成档案。'
        : '在「设置 → 运行」里打开「启用世界档案 · 地点」，从下一次归档开始记录。';
    return `<div class="sw-place-blankwrap"><section class="sw-place-blank">
        <div class="sw-place-emptyart"><div class="sw-place-art sw-place-blankPrint" aria-hidden="true">${art}</div></div>
        <h2>${enabled ? '还没有地点记录' : '地点档案尚未开启'}</h2>
        <p>${copy}</p>${enabled ? '<small>' + escape(progress) + '</small>' : ''}
        <div>${button('rules', icon('book') + '收录规则', '地点收录规范', 'outline', '', 'aria-haspopup="dialog"')}</div>
    </section></div>`;
}

const noMatches = `<div class="sw-place-zerowrap"><div class="sw-place-blank">
    <div class="sw-place-emptyicon">${icon('search')}</div><h2>没有匹配的地点</h2>
    <p>换个地名、别名、人物或事件关键词试试。</p>${button('reset', '清除筛选', '清除筛选', 'primary')}</div></div>`;
const rules = `<h3>哪些事会记在这里？</h3>
    <p>只收录公开剧情中有原文依据的事实，记在事情发生的具体地点。别名会合并，同名地点按区域和上级场所区分。上级场所没有独立记录时，只显示在路径里。</p>
    <p><strong>地点变迁</strong>　恢复通行、改变用途等持续变化。</p>
    <p><strong>当地要事</strong>　火灾等重大事件，以及初遇、订婚等人生里程碑。</p>
    <p><strong>重要约定</strong>　立约、履约或取消。结果记在实际发生地。</p>
    <p>日常出入、在场、住处、普通行程和例行开关门会略过，私密视角、猜测和传闻也不收录。</p>
    <h3>怎样判断先后？</h3>
    <p>最近归档的记录排在前面。同一事项按故事时间判断现状，先后不明时单独标注。若都缺少日期，则按归档顺序处理。轮次表示归档进度。</p>
    <h3>旧聊天怎样补录？</h3>
    <p>在「重新梳理 · 保留剧情」里勾选「地点」即可按原文核对。实际补录会调用总结 API。</p>`;

function evidence(record, actions) {
    const { note, place } = record;
    const summary = placeEventText(note);
    const context = [pathOf(place), record.roundRange && '第 ' + roundOf(record) + ' 轮'].filter(Boolean).join(' · ');
    const state = note.stateKey ? `<p>${escape(note.stateKey)} · ${escape(note.state)}</p>` : '';
    const thread = note.thread ? `<p>约定 · ${escape(note.thread)}</p>` : '';
    return `<small>${escape(context)}</small>${meta(record)}
        ${summary !== note.evidence ? '<p>' + escape(summary) + '</p>' : ''}${state}${thread}
        <h3>原文依据</h3><blockquote>${escape(note.evidence)}</blockquote>${actions('placeNotes', record)}`;
}

// One controller per mounted panel. Keep the search input and active editor outside the changing list.
export function createPlaceArchiveView(panel, { scopeOf, keyOf, actions, refresh, search }) {
    const node = id => panel.ownerDocument.getElementById('tiandao_places_' + id);
    const input = node('search'), region = node('region'), list = node('list'), dialog = node('dialog');
    const find = name => list.querySelector('.sw-place-' + name);
    let scope, theme, model, selected, page = 0, returnY = 0;
    let previousHtml, previousRegionOptions, dialogKey, records = new Map();

    function closeDialog() {
        if (dialog.open) dialog.close();
        dialogKey = null;
        dialog.innerHTML = '';
    }

    function showDialog(title, html, key) {
        dialogKey = key;
        dialog.innerHTML = `<div class="sw-place-dialogbar"><strong>${title}</strong>
            ${button('close', '×', '关闭', 'close')}</div><div class="sw-place-dialogbody">${html}</div>`;
        dialog.showModal();
        dialog.querySelector('.sw-place-close').focus({ preventScroll: true });
    }

    function setTheme(next) {
        if (next === theme) return;
        theme = next;
        const art = ornament(theme);
        for (const slot of panel.querySelectorAll('.sw-place-art:not(:empty)')) slot.innerHTML = art;
    }

    function header(count, progress, art) {
        const single = count === 1;
        panel.dataset.size = !count ? 'empty' : single ? 'one' : model.many ? 'many' : 'few';
        node('header').hidden = !count;
        node('title').textContent = single ? '地点档案' : '地点目录';
        const prefix = model.region || model.query ? model.list.length + ' / ' : '';
        node('total').textContent = single ? '' : prefix + count + ' 处';
        if (node('progress').textContent !== progress) {
            node('progress').textContent = progress;
            panel.dataset.checked = String(/^地点已检查至第 \d+ 轮$/.test(progress));
        }
        node('clear').hidden = !input.value;
        node('searchbox').hidden = single && !input.value && model.list[0].local.length === 1;
        node('regions').hidden = !model.many || model.regions.length < 2;
        const options = '<option value="">全部区域</option>' + model.regions.map(name =>
            `<option value="${escape(name)}">${escape(name)}</option>`).join('');
        if (options !== previousRegionOptions) region.innerHTML = options;
        previousRegionOptions = options;
        region.value = model.region;
        const print = node('headPrint');
        if (count < 2) print.innerHTML = '';
        else if (!print.firstElementChild) print.innerHTML = art;
    }

    function reader(atlas, entry, position, art) {
        const { place, byName } = entry;
        const hits = placeHistory(atlas, place).filter(record => byName || model.eventMatches(record));
        const newest = hits.find(record => record.place === place && !record.note.stateKey);
        const latest = [], history = [];
        for (const hit of hits) {
            const current = hit === newest || hit.place === place && (hit.isCurrent || hit.uncertainTime);
            (current ? latest : history).push(hit);
        }
        const slice = paginateArchive(history, page);
        page = slice.page;
        function note(record, compact) {
            const key = keyOf(scope, 'placeNotes', record);
            records.set(key, record);
            return recordHtml(record, place, key, compact);
        }
        const now = latest.length ? `<h3>${byName ? '此地近况' : '匹配记录'}</h3>${latest.map(r => note(r, false)).join('')}` : '';
        const past = history.length ? `<details class="sw-place-past" open><summary>${icon('down')}历史留痕 <small>${history.length} 条</small></summary>
            <div class="sw-place-older">${slice.items.map(r => note(r, true)).join('')}</div>${pageControls(slice)}</details>` : '';
        const paper = `<section class="sw-place-paper" tabindex="0" aria-label="${escape(place.name)}的地点档案">
            ${banner(place, art)}<div class="sw-place-history">${now}${past}</div></section>`;
        if (atlas.places.length === 1) return paper;
        return `<div class="sw-place-spread">${directory(model, place)}
            <div class="sw-place-reader">${navigation(position, model.list.length)}${paper}</div></div>`;
    }

    function reset() {
        closeDialog();
        input.value = region.value = '';
        model = selected = previousHtml = undefined;
        records.clear();
        page = returnY = 0;
        panel.dataset.open = 'false';
        list.innerHTML = '';
        node('live').textContent = '';
    }

    function render({ atlas, chat, progress, enabled, skin }) {
        if (scope !== chat) {
            reset();
            scope = chat;
        }
        setTheme(skin);
        const next = directoryModel(atlas, fold(input.value), region.value);
        const filtering = next.query !== model?.query || next.region !== model?.region;
        model = next;
        const position = Math.max(0, model.list.findIndex(entry => entry.place.id === selected));
        const entry = model.list[position];
        const samePlace = previousHtml !== undefined && selected === entry?.place.id && !filtering;
        if (!samePlace) page = 0;
        if (!samePlace || atlas.places.length < 2) panel.dataset.open = 'false';
        if (filtering) returnY = 0;
        selected = entry?.place.id;
        const art = ornament(theme);
        header(atlas.places.length, progress, art);
        records.clear();
        const html = entry ? reader(atlas, entry, position, art)
            : atlas.places.length ? noMatches : emptyView(enabled, progress, art);
        if (dialogKey && !records.has(dialogKey)) closeDialog();
        if (html === previousHtml) return;
        previousHtml = html;
        const oldDirectory = find('directory');
        if (!filtering && oldDirectory?.offsetWidth) returnY = oldDirectory.scrollTop;
        const folded = new Set(filtering ? [] : [...list.querySelectorAll('.sw-place-tree:not([open])')].map(el => el.dataset.group));
        const paperY = samePlace ? find('paper')?.scrollTop : 0;
        const pastOpen = samePlace ? find('past')?.open : undefined;
        list.innerHTML = html;
        for (const section of list.querySelectorAll('.sw-place-tree')) {
            if (folded.has(section.dataset.group)) section.open = false;
        }
        if (find('directory')) find('directory').scrollTop = returnY;
        if (pastOpen === false && find('past')) find('past').open = false;
        if (paperY && find('paper')) find('paper').scrollTop = paperY;
        node('live').textContent = `共 ${model.list.length} 处${entry ? '，' + pathOf(entry.place) : ''}`;
    }

    function activeLeaf() {
        return list.querySelector('.sw-place-leaf[aria-current=true]');
    }

    function openPlace(id, step) {
        const entry = model.list.find(item => item.place.id === id);
        if (!entry) return;
        const directory = find('directory');
        const narrow = !find('reader')?.offsetWidth || find('mobileNav')?.offsetWidth;
        if (directory?.offsetWidth) returnY = directory.scrollTop;
        selected = id;
        page = 0;
        previousHtml = undefined;
        refresh();
        const leaf = activeLeaf();
        if (!leaf || selected !== id) return;
        panel.dataset.open = 'true';
        leaf.closest('details').open = true;
        find('paper').scrollTop = 0;
        const arrow = step && list.querySelector(`[data-place-action="step"][data-place-value="${step}"]:enabled`);
        (narrow ? arrow || find('goBack') : leaf).focus({ preventScroll: true });
    }

    function back() {
        panel.dataset.open = 'false';
        const directory = find('directory'), leaf = activeLeaf();
        if (!directory || !leaf) return;
        directory.scrollTop = returnY;
        leaf.focus({ preventScroll: true });
        const a = leaf.getBoundingClientRect(), b = directory.getBoundingClientRect();
        if (a.top < b.top || a.bottom > b.bottom) leaf.scrollIntoView({ block: 'nearest' });
    }

    function clear(all) {
        input.value = '';
        if (all) region.value = '';
        refresh();
        input.focus();
    }

    input.addEventListener('input', search);
    region.addEventListener('change', () => refresh());
    dialog.addEventListener('close', () => {
        if (!dialog.open) closeDialog();
    });
    panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        if (dialog.open) closeDialog();
        else if (panel.dataset.open === 'true' && find('mobileNav')?.offsetWidth) back();
        else if (input.value || region.value) clear(true);
        else return;
        event.preventDefault();
        event.stopPropagation();
    });
    panel.addEventListener('click', event => {
        const trigger = event.target.closest('[data-place-action]');
        if (!trigger || trigger.disabled) return;
        if (scope !== scopeOf()) return refresh();
        const { placeAction: action, placeValue: value, archiveKey } = trigger.dataset;
        switch (action) {
            case 'rules': showDialog('地点收录规范', rules); break;
            case 'source': {
                const record = records.get(archiveKey);
                if (record) showDialog('记录详情', evidence(record, actions), archiveKey);
                break;
            }
            case 'close': closeDialog(); break;
            case 'clear': clear(false); break;
            case 'reset': clear(true); break;
            case 'detail': openPlace(value); break;
            case 'return': back(); break;
            case 'step': {
                const index = model.list.findIndex(entry => entry.place.id === selected);
                const step = Number(value);
                openPlace(model.list[index + step]?.place.id, step);
                break;
            }
            case 'page': {
                page = Number(value);
                refresh();
                const summary = find('past')?.querySelector('summary');
                summary?.focus({ preventScroll: true });
                summary?.scrollIntoView({ block: 'start' });
                break;
            }
        }
    });
    return { panel, render, setTheme, reset };
}
