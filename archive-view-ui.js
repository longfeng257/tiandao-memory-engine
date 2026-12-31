/** Pure pagination model shared by the archive panels. DOM rendering stays in the host UI. */
export function paginateArchive(items, requestedPage = 0, pageSize = 8) {
    if (!Array.isArray(items)) throw new TypeError("items must be an array");
    if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new RangeError("pageSize must be a positive integer");
    const pages = Math.max(1, Math.ceil(items.length / pageSize));
    const page = Math.max(0, Math.min(Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 0, pages - 1));
    return { page, pages, items: items.slice(page * pageSize, (page + 1) * pageSize) };
}

// 人物和势力的收录说明。让原生对话框处理焦点和 Escape，避免同时关掉看板。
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
