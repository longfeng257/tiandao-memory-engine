import { overviewArtwork } from './ledger-art.js';

// The ledger supplies the filtered rows. Only the layout changes between views.
const sections = {
    cast: ['人物', '人物变化'],
    archive: ['动态', '剧情动态'],
    review: ['待审', '待审阅'],
    todo: ['待办', '待办与约定'],
};

const icons = {
    archive: '<rect x="2.5" y="3" width="19" height="5" rx="1"/><path d="M4 8v11q0 2 2 2h12q2 0 2-2V8M10 12h4"/>',
    cast: '<circle cx="10" cy="7.5" r="4"/><path d="M2 21a8 7 0 0116 0M16 4a4 4 0 010 7m2 3q4 1 4 6"/>',
    review: '<path d="m8 12 10-10 4 4-10 10-5 1 1-5Zm8-8 4 4M10 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5"/>',
    todo: '<rect x="4" y="4" width="16" height="18" rx="2"/><rect x="8" y="2" width="8" height="4" rx="1.5" fill="var(--sw-panel-bg)"/><path d="m8 13 3 3 5-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    page: '<path d="m5 9 7 7 7-7"/>',
    expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
    restore: '<path d="M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5"/>',
};

function icon(name) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${icons[name]}</svg>`;
}

function banner(delta, place, escapeHTML) {
    const range = delta.from ? `R${delta.from} → R${delta.round}` : delta.round ? `R${delta.round}` : '尚未同步';
    const changes = delta.count ? `${delta.count} 项变化` : delta.from ? '无变动' : '';
    const time = delta.time === '未知时间' ? '' : delta.time;
    const previous = delta.oldTime === '未知时间' ? '' : delta.oldTime;
    const title = place || '剧情总览';
    return `<div class="sw-overview-banner">
        <svg class="sw-overview-art" viewBox="0 0 600 120" aria-hidden="true" focusable="false"></svg>
        <strong title="${escapeHTML(title)}">${escapeHTML(title)}</strong>
        <div class="sw-overview-stamp" aria-label="${escapeHTML([range, changes].filter(Boolean).join(' · '))}">
            <span>${escapeHTML(range)}</span>
            ${time ? `<span class="sw-overview-time" title="快照故事时间 · ${escapeHTML([previous, time].filter(Boolean).join(' → '))}">${icon('clock')}<span>${previous ? `<s>${escapeHTML(previous)}</s> → ` : ''}<strong>${escapeHTML(time)}</strong></span></span>` : ''}
            ${changes ? `<b>${changes}</b>` : ''}
        </div>
    </div>`;
}

export function buildLedgerOverview(delta, place, groups, freshness, escapeHTML) {
    const tabs = Object.keys(sections).map(key => `<button type="button" data-read="${key}" role="tab" id="sw-read-${key}"
        aria-controls="sw-pane-${key}" aria-selected="${key === 'cast'}" tabindex="${key === 'cast' ? 0 : -1}">${sections[key][0]} <b>${groups[key].count}</b></button>`);
    const panes = ['archive', 'review', 'cast', 'todo'].map(key => {
        const title = sections[key][1];
        const { count, html } = groups[key];
        const amount = key === 'todo' ? `${count} 未完成` : key === 'cast' ? `${count} 项` : count;
        return `<section id="sw-pane-${key}" class="sw-pane" data-pane="${key}" aria-labelledby="sw-heading-${key}">
            <div class="sw-pane-heading">
                <h3 id="sw-heading-${key}">${icon(key)}${title}</h3>
                <span class="sw-pane-count"${key === 'todo' ? ' aria-live="polite" title="勾选后自动保存，已完成条目会在下一轮总结后移除"' : ''}>${amount}</span>
                <button type="button" data-page="${key}" hidden>${icon('page')}</button>
                <button type="button" data-expand="${key}" aria-expanded="false" title="放大${title}" aria-label="放大${title}">${icon('expand')}</button>
            </div>
            <div class="sw-pane-body" role="region" aria-label="${title}"><div class="sw-pane-content">${html}</div></div>
        </section>`;
    });
    return `<section class="sw-ledger-overview" aria-label="总览">
        ${banner(delta, place, escapeHTML)}${freshness}
        <div class="sw-overview-tabs" role="tablist" aria-label="总览分类" hidden>${tabs.join('')}</div>
        <div class="sw-ledger-grid">${panes.join('')}</div>
    </section>`;
}

// Keep navigation and scroll offsets local to the currently mounted chat. Hidden
// tabs have zero layout dimensions, so only sample bodies that are on screen.
export function bindLedgerOverview(root, bindTabs) {
    let scope, overview, tabs, compact, panes = [];
    let selected = 'cast', expanded = '';
    const positions = new Map();
    const remember = () => {
        for (const { key, body } of panes) {
            if (body.clientHeight) positions.set(expanded ? 'expanded' : key, body.scrollTop);
        }
    };

    function updatePage({ body, page, key }) {
        if (!body.clientHeight) return;
        const overflow = body.scrollHeight > body.clientHeight + 1;
        body.tabIndex = overflow || compact ? 0 : -1;
        page.hidden = compact || !overflow;
        if (page.hidden) return;
        const end = body.scrollTop + body.clientHeight >= body.scrollHeight - 2;
        page.classList.toggle('is-end', end);
        page.title = end ? '回到顶部' : '向下翻阅';
        page.setAttribute('aria-label', page.title + ' · ' + sections[key][1]);
    }

    function display() {
        overview.classList.toggle('is-reader', compact);
        overview.classList.toggle('is-expanded', Boolean(expanded));
        tabs.hidden = !compact;
        for (const { key, pane, tab, expand } of panes) {
            const active = key === selected;
            const large = key === expanded;
            tab.tabIndex = active ? 0 : -1;
            tab.setAttribute('aria-selected', String(active));
            tab.classList.toggle('active', active);
            pane.hidden = compact ? !active : Boolean(expanded) && !large;
            pane.setAttribute('role', compact ? 'tabpanel' : 'region');
            pane.setAttribute('aria-labelledby', compact ? tab.id : 'sw-heading-' + key);
            expand.hidden = compact;
            expand.setAttribute('aria-expanded', String(large));
            expand.title = large ? '还原分区（Esc）' : '放大' + sections[key][1];
            expand.setAttribute('aria-label', expand.title);
            expand.innerHTML = icon(large ? 'restore' : 'expand');
        }
        for (const item of panes) {
            if (item.pane.hidden) continue;
            item.body.scrollTop = positions.get(expanded ? 'expanded' : item.key) || 0;
            updatePage(item);
        }
    }

    function layout() {
        if (!root.clientWidth || !root.clientHeight) return;
        const reader = root.clientWidth < 740 || root.clientHeight < 400;
        if (reader !== compact) {
            const focus = root.ownerDocument.activeElement;
            const current = panes.find(item => item.pane.contains(focus));
            if (compact !== undefined) remember();
            if (reader) {
                selected = expanded || current?.key || selected;
                expanded = '';
            }
            compact = reader;
            display();
            if (reader && current && focus.closest('.sw-pane-heading')) current.tab.focus({ preventScroll: true });
            if (!reader && tabs.contains(focus)) panes.find(item => item.key === selected).expand.focus({ preventScroll: true });
        } else {
            panes.forEach(updatePage);
        }
    }

    function toggle(item) {
        remember();
        expanded = expanded ? '' : item.key;
        if (expanded) positions.set('expanded', positions.get(expanded) || 0);
        display();
        item.expand.focus({ preventScroll: true });
    }

    function setTheme(theme) {
        const art = overview?.querySelector('.sw-overview-art');
        if (!Object.hasOwn(overviewArtwork, theme)) theme = 'rose';
        if (!art || art.dataset.theme === theme) return;
        art.dataset.theme = theme;
        art.innerHTML = overviewArtwork[theme];
    }

    const view = root.ownerDocument.defaultView;
    const observer = new view.ResizeObserver(layout);
    function mount(nextScope) {
        observer.disconnect();
        if (scope !== nextScope) {
            scope = nextScope;
            selected = 'cast';
            expanded = '';
            positions.clear();
        }
        compact = undefined;
        overview = root.querySelector('.sw-ledger-overview');
        setTheme(root.ownerDocument.documentElement.dataset.swTheme);
        tabs = overview.querySelector('.sw-overview-tabs');
        panes = [...overview.querySelectorAll('[data-pane]')].map(pane => {
            const key = pane.dataset.pane;
            const body = pane.querySelector('.sw-pane-body');
            const item = { key, pane, body, tab: tabs.querySelector(`[data-read="${key}"]`),
                page: pane.querySelector('[data-page]'), expand: pane.querySelector('[data-expand]') };
            item.expand.addEventListener('click', () => toggle(item));
            item.page.addEventListener('click', () => body.scrollTo({
                top: item.page.classList.contains('is-end') ? 0 : body.scrollTop + Math.max(1, body.clientHeight - 24),
                behavior: view.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
            }));
            body.addEventListener('scroll', () => updatePage(item), { passive: true });
            observer.observe(body);
            observer.observe(body.firstElementChild);
            return item;
        });
        bindTabs(tabs, tab => {
            selected = tab.dataset.read;
            display();
        }, { onBeforeActivate: remember });
        observer.observe(root);
        layout();
    }

    function collapse() {
        if (!expanded || !root.clientHeight) return false;
        toggle(panes.find(item => item.key === expanded));
        return true;
    }
    return { remember, mount, collapse, setTheme };
}
