import { renderArchiveFrame } from './archive-frame.js';

/** Pure pagination model shared by the archive panels. DOM rendering stays in the host UI. */
export function paginateArchive(items, requestedPage = 0, pageSize = 8) {
    if (!Array.isArray(items)) throw new TypeError("items must be an array");
    if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new RangeError("pageSize must be a positive integer");
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    const page = Math.max(0, Math.min(Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 0, pages - 1));
    return { page, pages, items: items.slice(page * pageSize, (page + 1) * pageSize) };
}

const flourish = `<svg viewBox="0 0 110 22" aria-hidden="true" fill="currentColor">
    <path d="M1 11H93M58 11Q69 11 78 6M63 11Q74 11 82 16" fill="none" stroke="currentColor"/>
    <circle cx="5" cy="11" r="1.6"/>
    <path d="M73 8Q78 1 88 4Q82 8 73 8M80 15Q87 21 94 19Q87 14 80 15M102 3Q103 10 108 11Q103 12 102 19Q101 12 96 11Q101 10 102 3"/>
</svg>`;

// 共用空页允许分卷在收录说明旁放置一个已有的操作控件。
export function renderArchiveEmpty({ subject, className, art = '', frame, description, disabledSetting,
    intro = '', action = '', status = '', helpId, helpAttrs = '', dialog = '' }) {
    const lead = disabledSetting ? `在「设置 → 运行」中开启${disabledSetting}后，` : '随着剧情推进，这里会记录';
    const help = `<button type="button" class="sw-empty-help" aria-haspopup="dialog" aria-controls="${helpId}"${helpAttrs}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20"/></svg>
        <span>${subject}如何收录</span>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
    </button>`;
    return `<section class="sw-archive-empty ${className}" aria-labelledby="${helpId}-heading">
        <div class="sw-empty-art" aria-hidden="true">${art}</div>
        <div class="sw-empty-copy">
            <h3 id="${helpId}-heading">${flourish}<span>尚未收录${subject}</span>${flourish}</h3>
            <p${intro ? ' aria-live="polite"' : ''}>${intro || `<span>${lead}</span>`}<span>${disabledSetting ? '这里会记录' : ''}${description}。</span></p>${status}
            ${action ? `<div class="sw-empty-actions">${action}<i aria-hidden="true"></i>${help}</div>` : help}
        </div>
        ${dialog}${renderArchiveFrame(frame)}
    </section>`;
}

// 让原生对话框处理焦点和 Escape，避免同时关掉看板。
export function bindArchiveHelp(trigger, dialog) {
    trigger.addEventListener('click', () => {
        dialog.showModal();
        dialog.scrollTop = 0;
    });
    dialog.querySelector('header button').addEventListener('click', () => dialog.close());
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') event.stopPropagation();
    });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
}
