import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createWidgetLauncher } from "../widget-launcher.js";

const source = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const positioning = source.slice(
    source.indexOf("function positionFloatingWidgetCard() {"),
    source.indexOf("function makeDraggable("),
);
const dragging = source.slice(
    source.indexOf("function makeDraggable("),
    source.indexOf("function updateFloatingWidgetUI("),
);

function harness({ width = 320, height = 740, left = 264, top = 60, expanded = true, rightward = false, upward = false, storage = new Map() } = {}) {
    const window = {
        innerWidth: width, innerHeight: height,
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
        },
    };
    const style = values => Object.assign({
        removeProperty(name) { delete this[name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())]; },
    }, values);
    const classes = new Set([
        rightward ? "tiandao-open-rightward" : "tiandao-open-leftward",
        ...(upward ? ["tiandao-open-upward"] : []),
    ]);
    const card = {
        style: style({ width: "372px", height: "610px", maxHeight: "610px" }),
        classList: {
            contains: name => classes.has(name),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
        },
        get offsetWidth() { return Number.parseFloat(this.style.width || "372"); },
        get offsetHeight() { return Number.parseFloat(this.style.height || "610"); },
        get offsetLeft() {
            if (this.style.left) return Number.parseFloat(this.style.left);
            if (this.style.right) return -this.offsetWidth - Number.parseFloat(this.style.right);
            return classes.has("tiandao-open-rightward") ? 0 : -this.offsetWidth;
        },
        get offsetTop() {
            if (this.style.top) return Number.parseFloat(this.style.top);
            if (this.style.bottom) return -this.offsetHeight - Number.parseFloat(this.style.bottom);
            return classes.has("tiandao-open-upward") ? -this.offsetHeight : 0;
        },
        getBoundingClientRect() {
            const origin = widget.getBoundingClientRect();
            const x = origin.left + this.offsetLeft, y = origin.top + this.offsetTop;
            return { left: x, top: y, right: x + this.offsetWidth, bottom: y + this.offsetHeight };
        },
    };
    const listeners = new Map();
    const pill = {
        dataset: {}, style: {},
        closest: selector => selector === ".tiandao-widget-card" ? null : pill,
        addEventListener: (type, callback) => listeners.set(type, callback),
        setPointerCapture() {}, releasePointerCapture() {},
    };
    const select = { addEventListener(type, callback) { this[type] = callback; } };
    const widget = {
        style: style({ left: `${left}px`, top: `${top}px`, right: "auto", bottom: "auto" }),
        getBoundingClientRect() {
            const mobile = window.innerWidth <= 600 && expanded;
            const x = mobile ? 0 : Number.parseFloat(this.style.left);
            const y = mobile ? 0 : Number.parseFloat(this.style.top);
            const w = mobile ? window.innerWidth : expanded ? 0 : pill.dataset.edge ? 28 : 142;
            const h = mobile ? window.innerHeight : expanded ? 0 : pill.dataset.edge ? 44 : 32;
            return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
        },
    };
    const nodes = { tiandao_floating_widget: widget, tiandao_widget_card: card, tiandao_widget_dock: select };
    const document = { defaultView: window, documentElement: {}, getElementById: id => nodes[id], addEventListener() {} };
    widget.ownerDocument = window.document = document;
    const launcher = createWidgetLauncher(widget, pill, () => scope.position());
    const scope = vm.createContext({
        window, setTimeout, document, widgetLauncher: launcher,
        isMobileWidgetViewport: () => window.innerWidth <= 600,
    });
    vm.runInContext(`let isWidgetExpanded = ${expanded};\n${positioning}\n${dragging}\nglobalThis.position = positionFloatingWidgetCard;\nglobalThis.bindDrag = makeDraggable;`, scope);
    scope.bindDrag(widget, pill, { onDragMove: launcher.move, onDragEnd: launcher.finish });
    function fire(type, clientX, clientY, detail = 1) {
        let blocked = false;
        listeners.get(type)({
            target: pill, button: 0, pointerId: 1, clientX, clientY, type, detail,
            preventDefault() {}, stopImmediatePropagation() { blocked = true; },
        });
        return blocked;
    }
    return { window, widget, card, classes, nodes, pill, select, fire, listeners, launcher, position: scope.position, bindDrag: scope.bindDrag };
}

function assertInside(rect, viewport) {
    assert.ok(rect.left >= 9.5, `left edge ${rect.left} is outside the viewport margin`);
    assert.ok(rect.top >= 9.5, `top edge ${rect.top} is outside the viewport margin`);
    assert.ok(rect.right <= viewport.innerWidth - 9.5, `right edge ${rect.right} is outside the viewport margin`);
    assert.ok(rect.bottom <= viewport.innerHeight - 9.5, `bottom edge ${rect.bottom} is outside the viewport margin`);
}

test("an expanded mobile widget returns inside tablet and desktop viewports without moving on repeated renders", () => {
    const h = harness();
    h.position();
    assert.equal(h.card.style.width, undefined);
    assert.equal(h.widget.style.left, "264px");
    for (const [width, height] of [[768, 1024], [1440, 1000], [700, 400]]) {
        Object.assign(h.window, { innerWidth: width, innerHeight: height });
        h.position();
        const rect = h.card.getBoundingClientRect();
        assertInside(rect, h.window);
        for (let i = 0; i < 5; i++) h.position();
        assert.deepEqual(h.card.getBoundingClientRect(), rect);
    }
});

for (const rightward of [false, true]) {
    test(`a dragged ${rightward ? "rightward" : "leftward"} card keeps its direction and stays reachable after desktop resize`, () => {
        const h = harness({ width: 1440, height: 1000, left: rightward ? 1100 : 1400, top: 950, rightward, upward: true });
        h.position();
        Object.assign(h.window, { innerWidth: 768, innerHeight: 480 });
        h.position();
        assertInside(h.card.getBoundingClientRect(), h.window);
        assert.equal(h.classes.has("tiandao-open-rightward"), rightward);
        assert.equal(h.classes.has("tiandao-open-upward"), true);
    });
}

test("a collapsed launcher dragged on desktop stays reachable when the viewport shrinks to mobile", () => {
    const h = harness({ width: 1440, height: 1000, left: 1200, top: 900, expanded: false });
    h.fire("pointerdown", 1210, 910);
    h.fire("pointermove", 1250, 950);
    h.fire("pointerup", 1250, 950);
    Object.assign(h.window, { innerWidth: 320, innerHeight: 480 });
    h.position();
    assertInside(h.widget.getBoundingClientRect(), h.window);
});

for (const side of ["left", "right"]) {
    test(`dragging to the ${side} edge tucks the launcher until pulled out, including after reload`, () => {
        const storage = new Map();
        const h = harness({ left: 80, top: 120, expanded: false, storage });
        const x = side === "left" ? 5 : 315;
        h.fire("pointerdown", 150, 130);
        h.fire("pointermove", x, 340);
        h.fire("pointerup", x, 340);
        assert.equal(h.fire("click", x, 340), true, "suppress the drag click");
        assert.equal(h.fire("click", x, 340, 0), false, "preserve keyboard activation");
        assert.equal(h.pill.dataset.edge, side);
        assert.equal(h.select.value, side);
        const rect = h.widget.getBoundingClientRect();
        assert.equal(rect[side], side === "left" ? 0 : 320);
        const restored = harness({ expanded: false, storage });
        restored.position();
        assert.deepEqual(restored.widget.getBoundingClientRect(), rect);
        restored.fire("pointerdown", x, 340);
        restored.fire("pointermove", 160, 340);
        restored.fire("pointerup", 160, 340);
        assert.equal(restored.pill.dataset.edge, undefined);
        assert.equal(restored.select.value, "free");
        assertInside(restored.widget.getBoundingClientRect(), restored.window);
    });
}

test("a tap or cancelled drag never changes the saved side, and reset restores the initial anchor", () => {
    const h = harness({ expanded: false });
    h.select.value = "right";
    h.select.change();
    h.position();
    const initial = h.widget.getBoundingClientRect();
    h.fire("pointerdown", 310, 80);
    h.fire("pointermove", 308, 82);
    h.fire("pointerup", 308, 82);
    assert.equal(h.fire("click", 308, 82), false);
    for (const cancel of ["pointercancel", "lostpointercapture"]) {
        h.fire("pointerdown", 310, 80);
        h.fire("pointermove", 40, 440);
        h.fire(cancel, 40, 440);
        assert.deepEqual(h.widget.getBoundingClientRect(), initial);
    }
    h.launcher.reset();
    h.position();
    assert.equal(h.select.value, "free");
    assert.equal(h.widget.getBoundingClientRect().right, 310);
});

test("a touch drag consumes the swipe but leaves the next tap and keyboard activation intact", () => {
    const h = harness({ expanded: false, left: 80 });
    let prevented = 0;
    const move = () => h.listeners.get("touchmove")({ cancelable: true, preventDefault() { prevented++; } });
    h.fire("pointerdown", 130, 78);
    move();
    assert.equal(prevented, 0);
    h.fire("pointermove", 5, 530);
    move();
    assert.equal(prevented, 1);
    h.fire("pointerup", 5, 530);
    assert.equal(h.fire("click", 5, 530, 0), false);
    h.fire("pointerdown", 12, 530);
    h.fire("pointerup", 12, 530);
    assert.equal(h.fire("click", 12, 530), false);
});

test("the full launcher follows the growing input only when overlapping, then restores its preferred position", () => {
    const h = harness({ width: 1200, height: 850, left: 500, top: 500, expanded: false });
    h.fire("pointerdown", 550, 510);
    h.fire("pointermove", 550, 810);
    h.fire("pointerup", 550, 810);
    const preferred = h.widget.getBoundingClientRect();
    const rect = { left: 100, right: 1100, width: 1000, top: 760, bottom: 850, height: 90 };
    h.nodes.send_form = { getBoundingClientRect: () => rect };
    h.position();
    assert.equal(h.widget.getBoundingClientRect().bottom, 750);
    Object.assign(rect, { top: 540, height: 310 });
    h.position();
    assert.equal(h.widget.getBoundingClientRect().bottom, 530);
    Object.assign(rect, { left: 800, width: 300 });
    h.position();
    assert.deepEqual(h.widget.getBoundingClientRect(), preferred);
    delete h.nodes.send_form;
    h.position();
    assert.deepEqual(h.widget.getBoundingClientRect(), preferred);
});

test("a docked launcher avoids the send button and textarea inside an offset visual viewport", () => {
    const h = harness({ expanded: false });
    h.select.value = "right";
    h.select.change();
    h.position();
    h.fire("pointerdown", 300, 80);
    h.fire("pointermove", 300, 680);
    h.fire("pointerup", 300, 680);
    const preferred = h.widget.getBoundingClientRect();
    h.window.visualViewport = { width: 270, height: 340, offsetTop: 110, offsetLeft: 20 };
    h.nodes.send_textarea = { getBoundingClientRect: () => ({ left: 20, top: 355, bottom: 450, right: 240, width: 220, height: 95 }) };
    h.nodes.send_but = { getBoundingClientRect: () => ({ left: 240, top: 390, bottom: 450, right: 290, width: 50, height: 60 }) };
    h.position();
    assert.equal(h.widget.getBoundingClientRect().right, 290);
    assert.equal(h.widget.getBoundingClientRect().bottom, 345);
    delete h.window.visualViewport;
    delete h.nodes.send_textarea;
    delete h.nodes.send_but;
    h.position();
    assert.deepEqual(h.widget.getBoundingClientRect(), preferred);
});

test("a right docked launcher cannot keep the page zoomed out at the previous landscape width", () => {
    const h = harness({ expanded: false, width: 844, height: 390 });
    h.select.value = "right";
    h.select.change();
    h.position();
    assert.equal(h.widget.getBoundingClientRect().right, 844);
    h.window.visualViewport = { width: 844, height: 790, scale: 390 / 844 };
    Object.assign(h.window.document.documentElement, { clientWidth: 390, clientHeight: 365 });
    h.position();
    assert.equal(h.widget.getBoundingClientRect().right, 390);
});

test("on a short screen the launcher clears the input before temporarily yielding to a fullscreen editor", () => {
    const h = harness({ expanded: false, left: 80, height: 140 });
    const rect = { left: 0, right: 320, width: 320, top: 35, height: 105, bottom: 140 };
    h.nodes.send_textarea = { id: "send_textarea", getBoundingClientRect: () => rect };
    h.widget.ownerDocument.activeElement = h.nodes.send_textarea;
    h.position();
    assert.equal(h.widget.getBoundingClientRect().bottom, 35);
    assert.notEqual(h.widget.style.visibility, "hidden");
    Object.assign(rect, { top: 0, height: 140 });
    h.position();
    assert.equal(h.widget.style.visibility, "hidden");
    h.widget.ownerDocument.activeElement = null;
    h.position();
    assert.notEqual(h.widget.style.visibility, "hidden");
});

test("disabled browser storage does not block repositioning", () => {
    const blocked = () => { throw new Error("Storage disabled"); };
    const h = harness({ expanded: false, storage: { get: blocked, set: blocked } });
    h.select.value = "left";
    h.select.change();
    h.position();
    assert.equal(h.widget.getBoundingClientRect().left, 0);
    assert.equal(h.pill.dataset.edge, "left");
});

for (const rightward of [false, true]) {
    for (const upward of [false, true]) {
        test(`dragging a ${rightward ? "rightward" : "leftward"}/${upward ? "upward" : "downward"} card follows the pointer and clamps the visible surface`, () => {
            const h = harness({ width: 1440, height: 1000, left: rightward ? 120 : 1200, top: upward ? 850 : 100, rightward, upward });
            h.position();
            const listeners = new Map();
            const handle = {
                style: {},
                closest: selector => selector === ".tiandao-widget-card" ? h.card : null,
                addEventListener: (type, callback) => listeners.set(type, callback),
                setPointerCapture() {},
                releasePointerCapture() {},
            };
            h.bindDrag(h.widget, handle, { onDragMove: h.position });
            const fire = (type, clientX, clientY) => listeners.get(type)({
                target: handle, button: 0, pointerId: 1, clientX, clientY,
                preventDefault() {}, stopImmediatePropagation() {},
            });
            const before = h.card.getBoundingClientRect();
            fire("pointerdown", 500, 250);
            fire("pointermove", 620, 315);
            const moved = h.card.getBoundingClientRect();
            assert.equal(moved.left, before.left + 120);
            assert.equal(moved.top, before.top + 65);
            fire("pointermove", 9999, 9999);
            assertInside(h.card.getBoundingClientRect(), h.window);
            assert.equal(h.card.getBoundingClientRect().right, 1430);
            assert.equal(h.card.getBoundingClientRect().bottom, 990);
            fire("pointermove", -9999, -9999);
            assert.equal(h.card.getBoundingClientRect().left, 10);
            assert.equal(h.card.getBoundingClientRect().top, 10);
            fire("pointerup", -9999, -9999);
        });
    }
}
