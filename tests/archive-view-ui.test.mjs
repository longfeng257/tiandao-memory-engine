import test from "node:test";
import assert from "node:assert/strict";
import { paginateArchive } from "../archive-view-ui.js";
import { renderCharacterEmpty } from "../character-archive.js";
import { renderEncounterArt } from "../character-empty.js";
import { renderPlaceEmpty, renderPlaceMap } from "../place-empty.js";
import { renderFactionEmpty } from "../faction-empty.js";
import { renderWorldEmpty } from "../world-empty.js";

test("人物、地点、势力和支线空页共用页框、标题和收录说明入口", () => {
    const pages = [
        ["人物", renderCharacterEmpty(), "sw-character-help"],
        ["地点", renderPlaceEmpty(true, "", ""), "tiandao_places_dialog"],
        ["势力", renderFactionEmpty("grimoire", true), "sw-flag-guide"],
        ["支线", renderWorldEmpty("grimoire"), "sw-world-guide"],
    ];
    for (const [subject, html, dialog] of pages) {
        assert.match(html, /class="sw-archive-empty /);
        assert.deepEqual([...html.matchAll(/sw-empty-corner corner-(\w+)/g)].map(match => match[1]).sort(),
            ["bl", "br", "tl", "tr"]);
        assert.equal(html.match(/class="sw-trim-bar /g)?.length, 2);
        assert.equal(html.match(/class="sw-trim-side /g)?.length, 2);
        assert.ok(html.includes("尚未收录" + subject));
        const help = html.match(/<button[^>]*class="sw-empty-help"[\s\S]*?<\/button>/)?.[0] ?? "";
        assert.ok(help.includes('aria-controls="' + dialog + '"'));
        assert.ok(help.includes(subject + "如何收录"));
    }
});

test("八套主题的四卷空页可同时挂载，边框图稿一致且 SVG 引用不跨页", () => {
    const themes = ["rose", "moonveil", "emerald", "threadbook", "starglass", "washipaper", "pudding", "grimoire"];
    const designs = new Set();
    for (const theme of themes) {
        const ids = new Set();
        const pages = [
            renderCharacterEmpty() + renderEncounterArt(theme),
            renderPlaceEmpty(true, "", renderPlaceMap(theme, "map.webp")),
            renderFactionEmpty(theme, true),
            renderWorldEmpty(theme),
        ];
        const frames = new Set();
        for (const html of pages) {
            const local = new Set();
            for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) {
                assert.ok(!ids.has(id), theme + " 重复 ID " + id);
                ids.add(id);
                local.add(id);
            }
            for (const [, id] of html.matchAll(/(?:href="|url\()#([\w-]+)/g)) {
                assert.ok(local.has(id), theme + " 缺少本页定义 " + id);
            }
            const paths = html.match(/<g id="[^"]+-frame-edge"([\s\S]+?)<g id="[^"]+-frame-crest"/)?.[1];
            assert.ok(paths, theme);
            frames.add(paths.replaceAll(/sw-\w+-frame-/g, "frame-"));
        }
        assert.equal(frames.size, 1, theme);
        designs.add([...frames][0]);
    }
    assert.equal(designs.size, themes.length);
});

test("支线空页只提供原推进方式的挂载位置和说明，不复制设置控件", () => {
    const html = renderWorldEmpty("rose");
    assert.equal(renderWorldEmpty("__proto__"), html);
    assert.match(html, /sw-hour-art/);
    assert.match(html, /开启剧情推进后，这里会记录[\s\S]*随着剧情推进，这里会记录[\s\S]*你未参与的场外事件/);
    assert.match(html, /data-world-mode-slot[\s\S]*aria-controls="sw-world-guide"[\s\S]*<dialog id="sw-world-guide"/);
    assert.doesNotMatch(html, /<select|data-world-action|<image\b/);
});

test("archive pagination clamps stale pages and returns stable empty-page metadata", () => {
    assert.deepEqual(paginateArchive([], 99), { page: 0, pages: 1, items: [] });
    assert.deepEqual(paginateArchive([0, 1, 2], -4, 2), { page: 0, pages: 2, items: [0, 1] });
    assert.deepEqual(paginateArchive([0, 1, 2], 99, 2), { page: 1, pages: 2, items: [2] });
    assert.deepEqual(paginateArchive([0, 1, 2], 0.9, 2), { page: 0, pages: 2, items: [0, 1] });
});

test("archive pagination rejects invalid page sizes and inputs", () => {
    assert.throws(() => paginateArchive({}, 0), /items/);
    assert.throws(() => paginateArchive([], 0, 0), /pageSize/);
});
