import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createSummaryTaskGate } from "../task-gate.js";
import { apiEndpoint, apiTransport, tavernRequest, callIndependentLLM } from "../llm-client.js";

// Exercise the widget's handlers without a host, DOM dependency, or network.
const source = readFileSync(new URL("../index.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\r?\n/gm, "")
    .split("(async function initTiandaoMemoryExtension()")[0];

function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

function harness() {
    const nodes = new Map(), status = [], lookups = [], completions = [], embeddingTests = [];
    const settings = { embeddingModelFilterOnly: true };
    const document = {
        activeElement: null,
        createElement: () => element(),
        getElementById: id => nodes.get(id),
        body: { appendChild: el => nodes.set(el.id, el) },
    };
    function element(value = "") {
        const attrs = new Map(), listeners = new Map();
        return {
            value, children: [], style: {}, dataset: {}, disabled: false, textContent: "", dispatched: [],
            getAttribute: name => attrs.get(name),
            setAttribute: (name, value) => attrs.set(name, value),
            removeAttribute: name => attrs.delete(name),
            classList: { toggle() {} },
            appendChild(child) { this.children.push(child); },
            replaceChildren() { this.children = []; },
            querySelectorAll(selector) {
                return this.children.filter(child => selector === `[role="${child.getAttribute("role")}"]`);
            },
            querySelector(selector) {
                return this.children.find(child => selector === "span" ? child.isLabel : child.className?.split(" ").includes(selector.slice(1)));
            },
            getBoundingClientRect: () => ({ left: 20, top: 100, bottom: 132, width: 230 }),
            contains(target) { return target === this || this.children.includes(target); },
            focus() { document.activeElement = this; },
            addEventListener(type, callback) { listeners.set(type, callback); },
            dispatchEvent(event) { this.dispatched.push(event.type); },
            async fire(type, init = {}) {
                const event = {
                    target: this, currentTarget: this, defaultPrevented: false, stopped: false,
                    preventDefault() { this.defaultPrevented = true; },
                    stopPropagation() { this.stopped = true; },
                    ...init,
                };
                await listeners.get(type)?.(event);
                return event;
            },
        };
    }
    const scope = vm.createContext({
        document, window: { innerWidth: 1000, innerHeight: 720 }, Event, AbortController,
        createSummaryTaskGate, settings, apiEndpoint, apiTransport, tavernRequest, recordStatus: text => status.push(text),
        fetchWithTimeout: (url, options, _timeout, signal) => {
            const response = deferred();
            lookups.push({ url, options, signal, timeout: _timeout, ...response });
            return response.promise;
        },
        readResponseText: response => response.text(),
        getEmbeddingVectors: (config, texts, timeout, signal, options) => {
            const response = deferred();
            embeddingTests.push({ config, texts, timeout, signal, options, ...response });
            return response.promise;
        },
        getRuntimeDiagnostics: () => ({ lastEmbeddingFailure: null }),
        callIndependentLLM: (config, messages, options) => {
            const completion = deferred();
            completions.push({ config, messages, options, ...completion });
            return completion.promise;
        },
    });
    vm.runInContext(`${source}
        getSettings = () => settings;
        flushSettingInputs = () => {};
        saveSettings = () => {};
        refreshApiProfileSelect = () => {};
        updateStatusBar = recordStatus;
        globalThis.ui = { bindWidgetTabs, saveCurrentWidgetScroll, restoreCurrentWidgetScroll, bindModelMenu, bindModelLookups, bindApiTest, bindEmbeddingTest, applyApiProfileToForm,
            summaryModels: () => [...fetchedModelNames], embeddingModels: () => [...fetchedEmbeddingModelNames] };
    `, scope);
    const node = (id, value) => {
        const el = element(value);
        el.id = id;
        nodes.set(id, el);
        return el;
    };
    return { document, element, node, settings, status, lookups, completions, embeddingTests, ui: scope.ui, host: scope.window };
}

test("tab arrows, Home/End and click keep one tab stop and exactly one panel visible", async () => {
    const { document, element, node, ui } = harness();
    const list = element();
    const panels = [0, 1, 2].map(i => node(`panel${i}`));
    const tabs = panels.map(panel => {
        const tab = element();
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", panel.id);
        list.appendChild(tab);
        return tab;
    });
    const check = selected => {
        assert.equal(document.activeElement, tabs[selected]);
        assert.deepEqual(tabs.map(tab => tab.tabIndex), tabs.map((_, i) => i === selected ? 0 : -1));
        assert.deepEqual(tabs.map(tab => tab.getAttribute("aria-selected")), tabs.map((_, i) => String(i === selected)));
        assert.deepEqual(panels.map(panel => panel.hidden), panels.map((_, i) => i !== selected));
    };
    ui.bindWidgetTabs(list);
    await tabs[0].fire("click");
    check(0);
    for (const [from, key, to] of [[0, "ArrowLeft", 2], [2, "ArrowDown", 0], [0, "End", 2], [2, "Home", 0], [0, "ArrowRight", 1], [1, "ArrowUp", 0]]) {
        assert.equal((await tabs[from].fire("keydown", { key })).defaultPrevented, true);
        check(to);
    }
    assert.equal((await tabs[0].fire("keydown", { key: "Tab" })).defaultPrevented, false);
    check(0);
});

test('main tabs each reveal only their own panel', async () => {
    const { element, node, ui } = harness();
    const list = element();
    const panels = ['ledger', 'archive', 'story'].map(id => node(id));
    const tabs = panels.map(panel => {
        const tab = element();
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', panel.id);
        list.appendChild(tab);
        return tab;
    });
    ui.bindWidgetTabs(list);
    for (const selected of [0, 1, 2, 0]) {
        await tabs[selected].fire('click');
        assert.deepEqual(panels.map(panel => panel.hidden), panels.map((_, i) => i !== selected));
        assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), tabs.map((_, i) => String(i === selected)));
    }
});

test("model list keyboard traversal, selection, Escape and Tab preserve focus order", async () => {
    const { document, node, ui } = harness();
    const input = node("model", ""), toggle = node("toggle");
    ui.bindModelMenu({ inputId: "model", toggleId: "toggle", menuId: "choices", label: "Models", manualLabel: "Manual", getNames: () => ["Alpha", "Zulu"] });
    const menu = document.getElementById("choices");
    assert.equal(menu.hidden, true);
    await toggle.fire("click");
    const [manual, alpha, zulu] = menu.children;
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.ok(menu.children.every(option => option.tabIndex === -1 && option.type === "button"));
    assert.equal(document.activeElement, manual);
    await menu.fire("keydown", { key: "ArrowDown", target: manual });
    assert.equal(document.activeElement, alpha);
    await menu.fire("keydown", { key: "End", target: alpha });
    assert.equal(document.activeElement, zulu);
    await zulu.fire("click");
    assert.equal(input.value, "Zulu");
    assert.deepEqual(input.dispatched, ["change"]);
    assert.equal(document.activeElement, toggle);
    assert.equal(menu.hidden, true);

    await input.fire("keydown", { key: "ArrowUp" });
    assert.equal(document.activeElement.textContent, "Zulu");
    await menu.fire("keydown", { key: "Home", target: document.activeElement });
    assert.equal(document.activeElement.textContent, "Manual");
    const escape = await menu.fire("keydown", { key: "Escape", target: document.activeElement });
    assert.equal(escape.stopped, true);
    assert.equal(document.activeElement, input);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    await toggle.fire("click");
    const tab = await menu.fire("keydown", { key: "Tab", target: document.activeElement });
    assert.equal(tab.defaultPrevented, false);
    assert.equal(document.activeElement, toggle);
    assert.equal(menu.hidden, true);
});

for (const { name, buttonId, urlId, keyId, names, edit, fresh } of [
    { name: "summary key", buttonId: "tiandao_fetch_models_btn", urlId: "tiandao_api_url", keyId: "tiandao_api_key", names: "summaryModels", edit: "key", fresh: "summary-new" },
    { name: "embedding URL", buttonId: "tiandao_fetch_embedding_models_btn", urlId: "tiandao_emb_url", keyId: "tiandao_emb_key", names: "embeddingModels", edit: "url", fresh: "embed-new" },
]) {
    test(`editing the ${name} aborts the previous lookup and an out-of-order response cannot unlock the new one`, async () => {
        const { node, document, ui, lookups, status } = harness();
        const button = node(buttonId);
        const url = node(urlId, "https://example.invalid/v1/chat/completions");
        const key = node(keyId, "fixture-key");
        ui.bindModelLookups();
        const old = button.fire("click");
        await button.fire("click");
        assert.equal(lookups.length, 1);
        assert.equal(lookups[0].url, "https://example.invalid/v1/models");
        assert.equal(lookups[0].options.headers.Authorization, "Bearer fixture-key");
        const input = edit === "key" ? key : url;
        input.value = edit === "key" ? "new-fixture-key" : "https://second.invalid/v1";
        await input.fire("input");
        assert.equal(lookups[0].signal.aborted, true);
        assert.equal(button.getAttribute("aria-disabled"), "false");

        const active = button.fire("click");
        key.focus();
        lookups[0].resolve({ ok: true, text: () => JSON.stringify(["stale-model"]) });
        await old;
        assert.equal(button.getAttribute("aria-disabled"), "true");
        assert.deepEqual(Array.from(ui[names]()), []);
        assert.ok(status.every(message => !message.includes("已拉取")));
        lookups[1].resolve({ ok: true, text: () => JSON.stringify({ data: [{ id: fresh }] }) });
        await active;
        assert.deepEqual(Array.from(ui[names]()), [fresh]);
        assert.equal(button.getAttribute("aria-disabled"), "false");
        assert.equal(document.activeElement, key);
        assert.match(status.at(-1), /已拉取 1 个/);
    });
}

test("changing API profile cancels an already-started response body, even for identical credentials", async () => {
    const { node, ui, lookups, status } = harness();
    const button = node("tiandao_fetch_models_btn");
    const apiUrl = "https://example.invalid/v1", apiKey = "fixture-key";
    node("tiandao_api_url", apiUrl);
    node("tiandao_api_key", apiKey);
    ui.bindModelLookups();
    const work = button.fire("click");
    const bodyStarted = deferred(), body = deferred();
    lookups[0].resolve({ ok: true, text: () => { bodyStarted.resolve(); return body.promise; } });
    await bodyStarted.promise;
    ui.applyApiProfileToForm({ id: "secondary", name: "Other", apiUrl, apiKey });
    assert.equal(lookups[0].signal.aborted, true);
    body.reject(new Error("stale channel error"));
    await work;
    assert.ok(status.every(message => !message.includes("stale channel error")));
    assert.deepEqual(Array.from(ui.summaryModels()), []);
    assert.equal(button.getAttribute("aria-disabled"), "false");
});

test('embedding connectivity test uses fixed synthetic input, rejects double activation and ignores stale results', async () => {
    const { node, element, ui, embeddingTests, completions, settings, document, status } = harness();
    Object.assign(settings, { useEmbeddingApi: true, embeddingApiUrl: 'https://test.invalid/v1', embeddingApiKey: 'mock-key', embeddingModel: 'vector-a' });
    const button = node('tiandao_test_embedding_btn'), label = element(), result = node('tiandao_embedding_test_result');
    label.isLabel = true; label.textContent = '测试 Embedding'; button.appendChild(label);
    ui.bindEmbeddingTest(); button.focus();
    const request = button.fire('click');
    await button.fire('click');
    assert.equal(embeddingTests.length, 1);
    assert.equal(completions.length, 0);
    assert.equal(embeddingTests[0].texts.length, 2);
    assert.ok(embeddingTests[0].texts.every(text => text.startsWith('溯微连接测试：')));
    assert.equal(embeddingTests[0].options.bypassCooldown, true);
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    assert.equal(document.activeElement, button);
    settings.embeddingModel = 'vector-b';
    embeddingTests[0].resolve([[1, 0], [1, 0]]);
    await request;
    assert.ok(status.every(text => !text.includes('测试通过')));
    assert.equal(button.getAttribute('aria-disabled'), undefined);
    assert.equal(label.textContent, '测试 Embedding');
    const retry = button.fire('click');
    embeddingTests[1].resolve([[1, 0, 0], [1, 0, 0]]);
    await retry;
    assert.match(result.textContent, /测试通过.*3 维向量/);
    assert.equal(document.activeElement, button);
});

test('embedding connectivity test never sends an incomplete configuration', async () => {
    const { node, ui, embeddingTests, settings } = harness();
    settings.useEmbeddingApi = true;
    const button = node('tiandao_test_embedding_btn'), result = node('tiandao_embedding_test_result');
    ui.bindEmbeddingTest();
    await button.fire('click');
    assert.equal(embeddingTests.length, 0);
    assert.match(result.textContent, /填写地址与 Key/);
});

test("API connectivity test permits only one in-flight paid action and restores the control after failure", async () => {
    const { node, element, ui, completions, settings, status, document } = harness();
    const button = node("tiandao_test_api_btn"), label = element();
    label.isLabel = true;
    label.textContent = "测试独立 API 连通性";
    button.appendChild(label);
    const model = node("tiandao_model", "fixture-model");
    settings.model = model.value;
    ui.bindApiTest();
    button.focus();
    const request = button.fire("click");
    await button.fire("click");
    assert.equal(completions.length, 1);
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.match(label.textContent, /正在测试/);
    assert.equal(document.activeElement, button);
    assert.equal(completions[0].messages.length, 1);
    assert.match(completions[0].messages[0].content, /连接成功/);
    settings.model = model.value = "changed-model";
    assert.equal(completions[0].config.model, "fixture-model");
    completions[0].resolve("old result");
    await request;
    assert.ok(status.every(message => !message.includes("old result")));
    assert.equal(label.textContent, "测试独立 API 连通性");
    assert.equal(button.getAttribute("aria-disabled"), undefined);

    const retry = button.fire("click");
    completions[1].reject(new Error("fixture disconnected"));
    await retry;
    assert.match(status.at(-1), /fixture disconnected/);
    assert.equal(button.getAttribute("aria-disabled"), undefined);
    assert.equal(label.textContent, "测试独立 API 连通性");
});

test('main and nested tabs restore independent positions after layout clamps the hidden panel', async () => {
    const { document, element, node, ui } = harness();
    const body = node('tiandao_widget_body');
    let position = 0;
    Object.defineProperty(body, 'scrollTop', { get: () => position, set: value => { position = Math.min(value, 800); } });
    const group = definitions => {
        const list = element();
        const tabs = definitions.map(([id, panelId], i) => {
            const tab = node(id), panel = node(panelId);
            let hidden = i !== 0;
            Object.defineProperty(panel, 'hidden', { get: () => hidden, set: value => {
                hidden = value;
                if (value) position = 0;
            } });
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', panelId);
            tab.setAttribute('aria-selected', String(i === 0));
            list.appendChild(tab);
            return tab;
        });
        ui.bindWidgetTabs(list, ui.restoreCurrentWidgetScroll, { onBeforeActivate: ui.saveCurrentWidgetScroll });
        return tabs;
    };
    const main = group([['tiandao_tab_ledger_btn', 'overview'], ['tiandao_tab_archive_btn', 'archive'], ['tiandao_tab_settings_btn', 'settings']]);
    const archive = group([['tiandao_book_places', 'places'], ['tiandao_book_characters', 'characters']]);
    const settings = group([['tiandao_settings_run_tab', 'run'], ['tiandao_settings_data_tab', 'data']]);
    document.querySelector = selector => (selector.includes('.tiandao-bookmarks') ? archive
        : selector.includes('.tiandao-subtabs') ? settings : main).find(tab => tab.getAttribute('aria-selected') === 'true');
    ui.restoreCurrentWidgetScroll();
    body.scrollTop = 240;
    await main[1].fire('click');
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 520;
    await archive[0].fire('keydown', { key: 'ArrowRight' });
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 310;
    await main[2].fire('click');
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 110;
    await settings[1].fire('click');
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 430;
    await main[0].fire('click');
    assert.equal(body.scrollTop, 240);
    await main[1].fire('click');
    assert.equal(body.scrollTop, 310);
    await archive[1].fire('keydown', { key: 'Home' });
    assert.equal(body.scrollTop, 520);
    await main[2].fire('click');
    assert.equal(body.scrollTop, 430);
    await settings[0].fire('click');
    assert.equal(body.scrollTop, 110);
});

const waitForLookup = () => new Promise(resolve => setImmediate(resolve));
function mockLookup({ base = 'https://provider.invalid/v1/chat/completions/', route = 'auto', embedding = false } = {}) {
    const h = harness();
    h.host.getRequestHeaders = () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'test-csrf' });
    const button = h.node(embedding ? 'tiandao_fetch_embedding_models_btn' : 'tiandao_fetch_models_btn');
    const url = h.node(embedding ? 'tiandao_emb_url' : 'tiandao_api_url', base);
    const key = h.node(embedding ? 'tiandao_emb_key' : 'tiandao_api_key', 'fixture-key');
    const select = h.node('tiandao_api_transport', route);
    Object.assign(h.settings, { apiTransport: route, apiUrl: base });
    h.ui.bindModelLookups();
    return { ...h, button, url, key, select };
}

for (const code of ['Failed to fetch', 'REQUEST_TIMEOUT', 'RESPONSE_TIMEOUT']) {
    test('模型列表遇到 ' + code + ' 只尝试一次酒馆后端，成功后本次总结跟随连接方式', async () => {
        const h = mockLookup();
        const work = h.button.fire('click');
        const first = h.lookups[0];
        assert.equal(first.url, 'https://provider.invalid/v1/models');
        assert.equal(first.options.headers['X-CSRF-Token'], undefined);
        assert.equal(first.timeout, 8000);
        const error = Object.assign(new TypeError('Failed to fetch fixture-key'), { code });
        if (code === 'RESPONSE_TIMEOUT') first.resolve({ ok: true, text: async () => { throw error; } });
        else first.reject(error);
        await waitForLookup();
        assert.equal(h.lookups.length, 2);
        const second = h.lookups[1];
        assert.equal(second.url, '/api/backends/chat-completions/status');
        assert.equal(second.options.method, 'POST');
        assert.equal(second.options.headers['X-CSRF-Token'], 'test-csrf');
        assert.equal(second.options.headers.Authorization, undefined);
        assert.equal(second.signal, first.signal);
        assert.deepEqual(JSON.parse(second.options.body), {
            chat_completion_source: 'openai', reverse_proxy: 'https://provider.invalid/v1', proxy_password: 'fixture-key',
        });
        second.resolve({ ok: true, text: () => JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-a' }, 'model-b'] }) });
        await work;
        assert.deepEqual(Array.from(h.ui.summaryModels()), ['model-a', 'model-b']);
        assert.equal(h.select.value, 'tavern');
        assert.equal(h.settings.apiTransport, 'tavern');
        assert.match(h.status.at(-1), /酒馆后端已拉取 2 个模型/);
        assert.doesNotMatch(h.status.join('\n'), /fixture-key|test-csrf/);
    });
}

test('换 Key、换连接方式或切配置时取消后端拉取，忽略迟到的成功', async () => {
    for (const field of ['key', 'select', 'profile']) {
        const h = mockLookup();
        const work = h.button.fire('click');
        h.lookups[0].reject(new TypeError('Failed to fetch'));
        await waitForLookup();
        if (field === 'profile') h.ui.applyApiProfileToForm({ id: 'new', name: 'Test', apiUrl: h.url.value, apiKey: h.key.value });
        else {
            h[field].value = field === 'key' ? 'a-different-key' : 'direct';
            await h[field].fire('change');
        }
        assert.equal(h.lookups[1].signal.aborted, true);
        h.lookups[1].resolve({ ok: true, text: () => JSON.stringify(['stale-model']) });
        await work;
        assert.deepEqual(Array.from(h.ui.summaryModels()), []);
        assert.notEqual(h.select.value, 'tavern');
        assert.equal(h.settings.apiTransport, 'auto');
    }
});

test('强制连接方式、酒馆 HTTP 200 错误体和鉴权失败不会触发多余的请求或暴露凭据', async () => {
    for (const [route, reply, message] of [
        ['direct', new TypeError('Failed to fetch fixture-key'), /浏览器直连失败/],
        ['tavern', { ok: true, text: () => '{"error":true,"data":{"data":[]}}' }, /酒馆后端未能获取模型/],
        ['tavern', { ok: false, status: 403 }, /酒馆后端 HTTP 403/],
        ['auto', { ok: false, status: 401 }, /HTTP 401.*Key/],
        ['auto', { ok: false, status: 429 }, /HTTP 429/],
    ]) {
        const h = mockLookup({ route });
        const work = h.button.fire('click');
        if (reply instanceof Error) h.lookups[0].reject(reply);
        else h.lookups[0].resolve(reply);
        await work;
        assert.equal(h.lookups.length, 1);
        assert.equal(h.settings.apiTransport, route);
        assert.match(h.status.at(-1), message);
        assert.doesNotMatch(h.status.join('\n'), /fixture-key|test-csrf/);
    }
});

test('只填域名时仅在确认模型后补全 /v1，向量列表不会切换总结连接', async () => {
    const h = mockLookup({ base: 'https://provider.invalid/', embedding: true });
    const work = h.button.fire('click');
    h.lookups[0].reject(new TypeError('Failed to fetch'));
    await waitForLookup();
    h.lookups[1].resolve({ ok: true, text: () => '{"error":true}' });
    await waitForLookup();
    assert.equal(h.url.value, 'https://provider.invalid/');
    assert.equal(JSON.parse(h.lookups[2].options.body).reverse_proxy, 'https://provider.invalid/v1');
    h.lookups[2].resolve({ ok: true, text: () => '{"models":[{"name":"e5-test"}]}' });
    await work;
    assert.deepEqual(Array.from(h.ui.embeddingModels()), ['e5-test']);
    assert.equal(h.settings.embeddingApiUrl, 'https://provider.invalid/v1');
    assert.equal(h.url.value, 'https://provider.invalid/v1');
    assert.equal(h.settings.apiTransport, 'auto');
});

test('完整地址下保留渠道子路径与查询参数，浏览器直连成功无需请求酒馆', async () => {
    const h = mockLookup({ base: 'https://provider.invalid/custom/api/v2/embeddings/?region=eu#local' });
    const work = h.button.fire('click');
    assert.equal(h.lookups[0].url, 'https://provider.invalid/custom/api/v2/models?region=eu');
    h.lookups[0].resolve({ ok: true, text: () => '["model-a"]' });
    await work;
    assert.equal(h.settings.apiTransport, 'auto');
    assert.equal(h.lookups.length, 1);
});

test('通过酒馆转发普通与流式总结，只给同源接口发送请求头和独立 Key，失败不换路重发', async t => {
    const previous = globalThis.SillyTavern;
    globalThis.SillyTavern = { getContext: () => ({ getRequestHeaders: () => ({ 'X-CSRF-Token': 'fixture' }) }) };
    t.after(() => {
        if (previous === undefined) delete globalThis.SillyTavern;
        else globalThis.SillyTavern = previous;
    });
    const settings = { apiUrl: 'https://provider.invalid/path/v1/models', apiKey: 'fixture-key', model: 'model-a', apiTransport: 'tavern' };
    const messages = [{ role: 'user', content: 'hello' }];
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const payload = JSON.parse(options.body);
        calls.push(payload);
        assert.equal(url, '/api/backends/chat-completions/generate');
        assert.equal(options.headers['X-CSRF-Token'], 'fixture');
        assert.equal(options.redirect, 'error');
        assert.equal(payload.reverse_proxy, 'https://provider.invalid/path/v1');
        assert.equal(payload.proxy_password, 'fixture-key');
        assert.equal(payload.chat_completion_source, 'openai');
        assert.deepEqual(payload.messages, messages);
        assert.equal(payload.model, 'model-a');
        if (calls.length === 3) return Response.json({ error: { message: 'denied fixture-key' } });
        if (calls.length === 4) throw new TypeError('Failed to fetch');
        if (payload.stream) return new Response('data: {"choices":[{"delta":{"content":"stream ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } });
        return Response.json({ choices: [{ message: { content: 'ok' } }] });
    });
    assert.equal(await callIndependentLLM(settings, messages), 'ok');
    assert.equal(await callIndependentLLM(settings, messages, { stream: true }), 'stream ok');
    await assert.rejects(callIndependentLLM(settings, messages), error =>
        error.code === 'API_ERROR_RESPONSE' && !error.message.includes('fixture-key'));
    await assert.rejects(callIndependentLLM(settings, messages), /Failed to fetch/);
    assert.equal(calls.length, 4);
    for (const url of ['https://provider.invalid/v1?region=a', 'file:///example', '/relative/path']) {
        await assert.rejects(callIndependentLLM({ ...settings, apiUrl: url }, messages), { code: 'TAVERN_CONNECTION' });
    }
    assert.equal(calls.length, 4);
});

test('自动模式未选酒馆时，直连保留查询参数、JSON 模式和调用者的 Key', async t => {
    const settings = { apiUrl: 'https://provider.invalid/path/v1/models?region=eu', apiKey: 'fixture-key', model: 'model-b', apiTransport: 'auto' };
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://provider.invalid/path/v1/chat/completions?region=eu');
        assert.equal(options.headers.Authorization, 'Bearer fixture-key');
        assert.equal(options.headers['X-CSRF-Token'], undefined);
        const data = JSON.parse(options.body);
        assert.equal(data.proxy_password, undefined);
        assert.equal(data.response_format.type, 'json_object');
        return Response.json({ choices: [{ message: { content: 'ok' } }] });
    });
    assert.equal(await callIndependentLLM(settings, [{ role: 'user', content: 'test' }]), 'ok');
});
