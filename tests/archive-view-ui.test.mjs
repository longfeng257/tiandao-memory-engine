import test from "node:test";
import assert from "node:assert/strict";
import { paginateArchive } from "../archive-view-ui.js";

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
