import "./fixtures/tavern-host.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createSummaryTaskGate } from "../task-gate.js";
import { tavernRequest, callIndependentLLM } from "../llm-client.js";
import { DEFAULT_SETTINGS, normalizeTemperature, resolveL0RoundsPerSummary, resolveStateUpdateMode } from "../memory-engine.js";

// Exercise the widget's handlers with a fake host and DOM, without network access.
const source = readFileSync(new URL("../index.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\r?\n/gm, "")
    .split("(async function initTiandaoMemoryExtension()")[0];

function deferred() {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

function harness({ generate, host } = {}) {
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
        document, SillyTavern: host, window: { innerWidth: 1000, innerHeight: 720 }, Event, AbortController,
        DEFAULT_SETTINGS, normalizeTemperature, resolveL0RoundsPerSummary, resolveStateUpdateMode,
        createSummaryTaskGate, settings, tavernRequest, recordStatus: text => status.push(text),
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
        callIndependentLLM: generate ?? ((config, messages, options) => {
            const completion = deferred();
            completions.push({ config, messages, options, ...completion });
            return completion.promise;
        }),
    });
    vm.runInContext(`${source}
        const readStoredSettings = getSettings;
        getSettings = () => settings;
        flushSettingInputs = () => {};
        saveSettings = () => {};
        refreshApiProfileSelect = () => {};
        updateStatusBar = recordStatus;
        globalThis.ui = { readStoredSettings, saveCurrentApiProfile, getSelectableEmbeddingModelNames,
            bindWidgetTabs, saveCurrentWidgetScroll, restoreCurrentWidgetScroll, bindModelMenu, bindModelLookups, bindApiTest, bindEmbeddingTest, applyApiProfileToForm,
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
        checkLookup(lookups[0], "https://example.invalid/v1", document.getElementById(keyId).value);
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

function checkLookup({ url, options, timeout }, base, expected) {
    assert.equal(url, '/api/backends/chat-completions/status');
    assert.equal(options.method, 'POST');
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(options.headers, globalThis.SillyTavern.getContext().getRequestHeaders());
    assert.deepEqual(JSON.parse(options.body), {
        chat_completion_source: 'openai', reverse_proxy: base, proxy_password: expected,
    });
    assert.equal(timeout, 30_000);
}

function mockLookup({ base = 'https://provider.invalid/v1/chat/completions/', route, embedding = false } = {}) {
    const h = harness();
    const button = h.node(embedding ? 'tiandao_fetch_embedding_models_btn' : 'tiandao_fetch_models_btn');
    const url = h.node(embedding ? 'tiandao_emb_url' : 'tiandao_api_url', base);
    const input = h.node(embedding ? 'tiandao_emb_key' : 'tiandao_api_key', embedding ? 'vector-fixture' : 'text-fixture');
    if (route) h.settings.apiTransport = route;
    h.settings.apiUrl = embedding ? 'https://text.invalid/v1' : base;
    if (embedding) h.settings.embeddingApiUrl = base;
    h.ui.bindModelLookups();
    return { ...h, button, url, input };
}

test('两种模型列表对全部旧配置都从酒馆拉取，保留渠道子路径和手填模型', async () => {
    for (const route of [undefined, 'direct', 'tavern', 'auto']) {
        for (const embedding of [false, true]) {
            const base = 'https://provider.invalid/path/v1/' + (embedding ? 'embeddings/' : 'chat/completions/');
            const h = mockLookup({ route, embedding, base });
            h.settings.model = 'manual';
            const work = h.button.fire('click');
            checkLookup(h.lookups[0], 'https://provider.invalid/path/v1', h.input.value);
            h.lookups[0].resolve(Response.json({ data: [{ id: 'chat' }, { id: 'chat' }, 'e5-test'] }));
            await work;
            assert.equal(h.lookups.length, 1);
            assert.equal(h.settings.apiTransport, route);
            assert.equal(h.settings.model, 'manual');
            assert.equal(h.url.value, base);
            if (embedding) {
                assert.deepEqual(Array.from(h.ui.getSelectableEmbeddingModelNames()), ['e5-test']);
                assert.deepEqual(Array.from(h.ui.summaryModels()), []);
            } else {
                assert.deepEqual(Array.from(h.ui.summaryModels()), ['chat', 'e5-test']);
            }
            assert.match(h.status.at(-1), /酒馆后端已拉取/);
        }
    }
});

test('列表请求失败不会换路或重发，也不会在状态栏回显服务端内容', async () => {
    for (const [reply, message] of [
        [new TypeError('Failed to fetch text-fixture'), /酒馆后端请求失败/],
        [Object.assign(new Error(), { code: 'REQUEST_TIMEOUT' }), /超时/],
        [{ ok: true, text: async () => { throw Object.assign(new Error(), { code: 'RESPONSE_TIMEOUT' }); } }, /超时/],
        [Response.json({ error: true, data: { data: [] } }), /酒馆后端未能获取模型/],
        [Response.json({ error: { message: 'text-fixture' }, data: ['wrong'] }), /酒馆后端未能获取模型/],
        [new Response('text-fixture'), /未返回有效 JSON/],
        [new Response('text-fixture', { status: 401 }), /HTTP 401/],
        [new Response(null, { status: 403 }), /HTTP 403/],
        [new Response(null, { status: 404 }), /HTTP 404/],
        [new Response(null, { status: 429 }), /HTTP 429/],
    ]) {
        const h = mockLookup({ route: 'direct' });
        const work = h.button.fire('click');
        checkLookup(h.lookups[0], 'https://provider.invalid/v1', h.input.value);
        if (reply instanceof Error) h.lookups[0].reject(reply);
        else h.lookups[0].resolve(reply);
        await work;
        assert.equal(h.lookups.length, 1);
        assert.match(h.status.at(-1), message);
        assert.doesNotMatch(h.status.join(' '), /fixture/);
    }
});

test('裸域名只有确认取得模型后才补全 /v1，向量配置与总结分开保存', async () => {
    for (const embedding of [false, true]) {
        const h = mockLookup({ base: 'https://provider.invalid/', embedding });
        const work = h.button.fire('click');
        checkLookup(h.lookups[0], 'https://provider.invalid', h.input.value);
        h.lookups[0].resolve(embedding ? Response.json({ error: true, data: { data: [] } }) : new Response(null, { status: 404 }));
        await waitForLookup();
        assert.equal(h.url.value, 'https://provider.invalid/');
        checkLookup(h.lookups[1], 'https://provider.invalid/v1', h.input.value);
        assert.equal(h.lookups[1].signal, h.lookups[0].signal);
        h.lookups[1].resolve(Response.json({ models: [{ name: 'unlabelled' }] }));
        await work;
        assert.equal(h.lookups.length, 2);
        assert.equal(h.url.value, 'https://provider.invalid/v1');
        if (embedding) {
            assert.deepEqual(Array.from(h.ui.getSelectableEmbeddingModelNames()), ['unlabelled']);
            assert.equal(h.settings.embeddingApiUrl, h.url.value);
            assert.equal(h.settings.apiUrl, 'https://text.invalid/v1');
        } else {
            assert.deepEqual(Array.from(h.ui.summaryModels()), ['unlabelled']);
            assert.equal(h.settings.apiUrl, h.url.value);
        }
    }
});

test('取消、列表为空或地址无效均不回填，切换聊天后忽略迟到结果', async () => {
    for (const action of ['cancel', 'empty', 'switch']) {
        const base = 'https://provider.invalid';
        const h = mockLookup({ base });
        const work = h.button.fire('click');
        h.lookups[0].resolve(Response.json([]));
        await waitForLookup();
        if (action === 'cancel') {
            h.input.value = 'changed';
            await h.input.fire('change');
            assert.equal(h.lookups[1].signal.aborted, true);
        }
        if (action === 'switch') h.host.chatId = 'other';
        h.lookups[1].resolve(Response.json(action === 'empty' ? [] : ['late']));
        await work;
        assert.deepEqual(Array.from(h.ui.summaryModels()), []);
        assert.equal(h.url.value, base);
        assert.equal(h.settings.apiUrl, base);
        assert.equal(h.button.getAttribute('aria-disabled'), 'false');
    }
    for (const base of ['file:///tmp', 'invalid', 'https://provider.invalid/path/models?region', 'https:///v1']) {
        const h = mockLookup({ base });
        await h.button.fire('click');
        assert.equal(h.lookups.length, 0);
        assert.match(h.status.at(-1), /查询参数|有效的 HTTP/);
        assert.ok(!h.status.at(-1).includes(base));
    }
});

test('旧配置读取、切换与保存保留有效字段，同一地址切换配置也会中止连通性测试', async () => {
    const h = mockLookup();
    const button = h.node('tiandao_test_api_btn');
    for (const id of ['tiandao_model', 'tiandao_temp', 'tiandao_request_timeout', 'tiandao_stream_mode', 'tiandao_api_profile_name']) h.node(id);
    h.ui.bindApiTest();
    const active = button.fire('click');
    const valid = { apiUrl: h.url.value, apiKey: h.input.value, model: 'manual', temperature: 0,
        requestTimeoutSeconds: 0, streamMode: 'stream' };
    const profiles = [{}, { apiTransport: 'auto' }, { apiTransport: 'direct' }, { apiTransport: 'tavern' }]
        .map((legacy, i) => ({ ...legacy, ...valid, useJsonMode: true, name: 'saved-' + i, id: String(i) }));
    const saved = { ...valid, apiProfiles: profiles, apiTransport: 'direct', useJsonMode: true };
    const main = Object.freeze({ model: 'main-chat' });
    h.host.extensionSettings = { 'tiandao-memory-engine': saved, main };
    Object.assign(h.settings, h.ui.readStoredSettings());
    assert.equal('apiTransport' in h.settings, false);
    assert.equal('useJsonMode' in h.settings, false);
    assert.equal(h.settings.apiProfiles.length, profiles.length);
    for (const profile of h.settings.apiProfiles) {
        const expected = { ...valid, id: profile.id, name: profile.name };
        assert.deepEqual({ ...profile }, expected);
        h.ui.applyApiProfileToForm(profile);
        for (const [field, value] of Object.entries(valid)) assert.equal(h.settings[field], value);
        h.ui.saveCurrentApiProfile();
        assert.deepEqual({ ...h.settings.apiProfiles.find(item => item.id === profile.id) }, expected);
    }
    assert.equal(h.completions[0].options.signal.aborted, true);
    h.completions[0].resolve('stale');
    await active;
    assert.doesNotMatch(h.status.join(' '), /stale/);
    assert.equal(h.host.extensionSettings.main, main);
});

test('手填模型可直接点击测试总结 API，全程只发一次酒馆生成请求', async t => {
    const h = harness({ generate: callIndependentLLM });
    const button = h.node('tiandao_test_api_btn');
    Object.assign(h.settings, { apiUrl: 'https://provider.invalid/v1/', apiKey: 'sample', model: 'manual', apiTransport: 'direct' });
    const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content: '连接成功' } }] }));
    h.ui.bindApiTest();
    await button.fire('click');
    assert.equal(h.lookups.length, 0);
    assert.equal(send.mock.callCount(), 1);
    const [url, options] = send.mock.calls[0].arguments;
    assert.equal(url, '/api/backends/chat-completions/generate');
    assert.equal(JSON.parse(options.body).model, 'manual');
    assert.match(h.status.at(-1), /测试通过/);
});

test('酒馆上下文临时未就绪时，两个按钮都能恢复并再次使用', async () => {
    let ready = false;
    const host = { getContext: () => {
        if (!ready) throw Error('fixture');
        return { chatId: 'same' };
    } };
    const h = harness({ host });
    const testButton = h.node('tiandao_test_api_btn');
    const listButton = h.node('tiandao_fetch_models_btn');
    h.node('tiandao_api_url', 'https://provider.invalid/v1');
    h.node('tiandao_api_key', 'sample');
    h.ui.bindApiTest();
    h.ui.bindModelLookups();
    for (const button of [testButton, listButton]) {
        await button.fire('click');
        assert.notEqual(button.getAttribute('aria-disabled'), 'true');
        assert.match(h.status.at(-1), /酒馆后端不可用/);
    }
    assert.equal(h.lookups.length + h.completions.length, 0);
    ready = true;
    const lookup = listButton.fire('click');
    h.lookups[0].resolve(Response.json(['manual']));
    await lookup;
    const work = testButton.fire('click');
    h.completions[0].resolve('连接成功');
    await work;
    assert.match(h.status.at(-1), /测试通过/);
});

test('裸域名收到明确错误时不会再尝试其他路径', async () => {
    for (const reply of [Response.json({ error: true, status: 401 }), Response.json({ error: { message: 'denied' } }),
        new Response(null, { status: 429 }), new Response(null, { status: 502 })]) {
        const h = mockLookup({ base: 'https://provider.invalid' });
        const work = h.button.fire('click');
        h.lookups[0].resolve(reply);
        await work;
        assert.equal(h.lookups.length, 1);
        assert.equal(h.url.value, 'https://provider.invalid');
        assert.match(h.status.at(-1), /失败/);
    }
});

test('酒馆上下文或请求信息不可用时，模型列表和生成均在本地停止', async t => {
    const previous = globalThis.SillyTavern;
    t.after(() => { globalThis.SillyTavern = previous; });
    const send = t.mock.method(globalThis, 'fetch', async () => assert.fail('unexpected network request'));
    const settings = { apiUrl: 'https://provider.invalid/v1', apiKey: 'sample', model: 'manual' };
    for (const host of [
        undefined, { getContext: () => null }, { getContext: () => { throw Error('fixture'); } },
        { getContext: () => ({}) }, { getContext: () => ({ getRequestHeaders: () => ({}) }) },
        { getContext: () => ({ getRequestHeaders: () => { throw Error('fixture'); } }) },
    ]) {
        globalThis.SillyTavern = host;
        await assert.rejects(callIndependentLLM(settings, []), { code: 'TAVERN_CONNECTION' });
        const h = mockLookup();
        await h.button.fire('click');
        assert.match(h.status.at(-1), /酒馆后端不可用|无法取得酒馆请求头/);
        assert.doesNotMatch(h.status.at(-1), /fixture/);
        assert.equal(h.lookups.length, 0);
    }
    assert.equal(send.mock.callCount(), 0);
});

test('普通与流式总结都使用同源请求，失败不换路重发', async t => {
    const settings = { apiUrl: 'https://provider.invalid/path/v1/models', apiKey: 'fixture-key', model: 'model-a', apiTransport: 'tavern' };
    const messages = [{ role: 'user', content: 'hello' }];
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        const payload = JSON.parse(options.body);
        calls.push(payload);
        assert.equal(url, '/api/backends/chat-completions/generate');
        assert.deepEqual(options.headers, globalThis.SillyTavern.getContext().getRequestHeaders());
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
