import test from "node:test";
import assert from "node:assert/strict";
import { paginateArchive } from "../archive-view-ui.js";
import { renderCharacterEmpty } from "../character-archive.js";
import { renderPlaceEmpty } from "../place-empty.js";
import { renderFactionEmpty } from "../faction-empty.js";

test("人物、地点与势力空页共用四角、标题和收录说明入口", () => {
    const pages = [
        ["人物", renderCharacterEmpty(), "sw-character-help"],
        ["地点", renderPlaceEmpty(true, "", ""), "tiandao_places_dialog"],
        ["势力", renderFactionEmpty("grimoire", true), "sw-flag-guide"],
    ];
    for (const [subject, html, dialog] of pages) {
        assert.match(html, /class="sw-archive-empty /);
        assert.deepEqual([...html.matchAll(/sw-empty-corner corner-(\w+)/g)].map(match => match[1]).sort(),
            ["bl", "br", "tl", "tr"]);
        assert.ok(html.includes("尚未收录" + subject));
        const help = html.match(/<button[^>]*class="sw-empty-help"[\s\S]*?<\/button>/)?.[0] ?? "";
        assert.ok(help.includes('aria-controls="' + dialog + '"'));
        assert.ok(help.includes(subject + "如何收录"));
    }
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
