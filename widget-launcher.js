// The launcher's preferred position belongs to this browser, not to a chat.
const STORAGE_KEY = "suwei_widget_position_v1";
const MARGIN = 10;
const SNAP = 8;
const PULL_OUT = 24;
const DEFAULT_POSITION = { side: "free", x: null, y: null };
const clamp = (value, min, max) => Math.min(Math.max(min, value), Math.max(min, max));

function readPosition(win) {
    try {
        const saved = JSON.parse(win.localStorage.getItem(STORAGE_KEY));
        if (["free", "left", "right"].includes(saved?.side)
            && [saved.x, saved.y].every(n => n === null || (Number.isFinite(n) && n >= 0 && n <= 1))) {
            return saved;
        }
    } catch { /* Private browsing can disable storage. */ }
    return DEFAULT_POSITION;
}

function viewport(win) {
    const view = win.visualViewport;
    // After rotating to portrait, a fixed element at the old right edge can keep
    // innerWidth and the visual viewport zoomed out until it moves back inside.
    const root = win.document.documentElement;
    const layoutWidth = root.clientWidth || win.innerWidth;
    const layoutHeight = root.clientHeight || win.innerHeight;
    const width = Math.min(view?.width || layoutWidth, layoutWidth);
    const height = Math.min(view?.height || layoutHeight, layoutHeight);
    const left = clamp(view?.offsetLeft || 0, 0, layoutWidth - width);
    const top = clamp(view?.offsetTop || 0, 0, layoutHeight - height);
    return { left, top, width, height, right: left + width, bottom: top + height };
}

// Keep the user's anchor separate from temporary shifts caused by typing, zoom or the keyboard.
function placeLauncher({ side, x, y }, { width, height }, view, composer, mobile) {
    const preferredLeft = x === null ? view.right - width - (mobile ? 10 : 25) : view.left + x * view.width - width / 2;
    const preferredTop = y === null ? view.top + (mobile ? 60 : 80) : view.top + y * view.height - height / 2;
    const left = side === "left" ? view.left : side === "right" ? view.right - width
        : clamp(preferredLeft, view.left + MARGIN, view.right - width - MARGIN);
    const top = clamp(preferredTop, view.top + MARGIN, view.bottom - height - MARGIN);
    if (!composer || left + width + MARGIN <= composer.left || left >= composer.right + MARGIN
        || top + height + MARGIN <= composer.top || top >= composer.bottom + MARGIN) return { left, top };

    // A floating composer can leave room only below or at the sides. In a very
    // short viewport, give up the gap before giving up the launcher.
    for (const gap of [MARGIN, 0]) {
        const above = composer.top - height - gap;
        const below = composer.bottom + gap;
        if (above >= view.top) return { left, top: above };
        if (below + height <= view.bottom) return { left, top: below };
        if (composer.left - gap - width >= view.left) return { left: composer.left - gap - width, top };
        if (composer.right + gap + width <= view.right) return { left: composer.right + gap, top };
    }
    return null;
}

function composerBounds(nodes, view) {
    const rects = nodes.map(node => node.getBoundingClientRect()).filter(rect =>
        rect.width > 0 && rect.height > 0 && rect.bottom > view.top && rect.top < view.bottom
        && rect.right > view.left && rect.left < view.right);
    if (!rects.length) return null;
    return {
        left: Math.min(...rects.map(rect => rect.left)),
        right: Math.max(...rects.map(rect => rect.right)),
        top: Math.min(...rects.map(rect => rect.top)),
        bottom: Math.max(...rects.map(rect => rect.bottom)),
    };
}

export function createWidgetLauncher(widget, pill, reposition) {
    const doc = widget.ownerDocument;
    const win = doc.defaultView;
    const select = doc.getElementById("tiandao_widget_dock");
    let saved = readPosition(win);
    let dragging = null;
    let observed = [];
    const resize = win.ResizeObserver && new win.ResizeObserver(reposition);
    resize?.observe(pill);
    // SillyTavern's movable chat can change position without changing size.
    // Only watch the containers themselves, never the stream of chat messages.
    const movement = win.MutationObserver && new win.MutationObserver(reposition);
    for (const id of ["sheld", "form_sheld"]) {
        const container = doc.getElementById(id);
        if (!container) continue;
        resize?.observe(container);
        movement?.observe(container, { attributeFilter: ["style", "class"], childList: true });
    }

    function trackComposer() {
        const nodes = ["send_form", "send_textarea", "send_but"].map(id => doc.getElementById(id)).filter(Boolean);
        if (resize) {
            for (const node of observed) if (!nodes.includes(node)) resize.unobserve(node);
            for (const node of nodes) if (!observed.includes(node)) resize.observe(node);
            observed = nodes;
        }
        const fallback = doc.getElementById("form_sheld");
        return !nodes.length && fallback ? [fallback] : nodes;
    }

    function position(mobile) {
        const anchor = dragging || saved;
        if (anchor.side === "free") delete pill.dataset.edge;
        else if (pill.dataset.edge !== anchor.side) pill.dataset.edge = anchor.side;
        const view = viewport(win);
        const bounds = composerBounds(trackComposer(), view);
        const target = placeLauncher(anchor, widget.getBoundingClientRect(), view, bounds, mobile);
        // When the editor fills the entire visible area, let it receive all taps.
        // Restore the sole settings entry on blur even if the host stays fullscreen.
        widget.style.visibility = !target && doc.activeElement?.id === "send_textarea" ? "hidden" : "";
        widget.style.left = (target?.left ?? view.left) + "px";
        widget.style.top = (target?.top ?? view.top) + "px";
        widget.style.right = "auto";
        widget.style.bottom = "auto";
    }

    function save(anchor) {
        saved = anchor;
        select.value = saved.side;
        try { win.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Keep the in-memory position. */ }
    }

    function move(rect, dx, dy) {
        const view = viewport(win);
        const left = rect.left + dx - view.left;
        const right = view.right - rect.right - dx;
        const side = left <= (saved.side === "left" ? PULL_OUT : SNAP) ? "left"
            : right <= (saved.side === "right" ? PULL_OUT : SNAP) ? "right" : "free";
        dragging = {
            side,
            x: clamp((left + rect.width / 2) / view.width, 0, 1),
            y: clamp((rect.top + dy - view.top + rect.height / 2) / view.height, 0, 1),
        };
        position();
    }

    function finish(cancelled) {
        if (dragging && !cancelled) save(dragging);
        dragging = null;
        reposition();
    }

    select.value = saved.side;
    select.addEventListener("change", () => save({ ...saved, side: select.value }));
    const onComposerChange = event => {
        if (event.target.id === "send_textarea") reposition();
    };
    for (const event of ["input", "focusin", "focusout"]) doc.addEventListener(event, onComposerChange);
    return { position, move, finish, reset: () => save(DEFAULT_POSITION) };
}
