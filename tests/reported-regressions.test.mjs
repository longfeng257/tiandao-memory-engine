import "./fixtures/tavern-host.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStateLedger, normalizeMemoryData, createEmptyMemoryData, normalizeCharacterItems, ledgerItemIdentity, applyStateChanges,
    sanitizeSummaryFlourish, buildInjectedMemoryPrompt, resolveStateLedgerAfterEntry, summarizeSingleTurn, extractStateChanges, backfillExistingChatHistory, DEFAULT_SETTINGS } from '../memory-engine.js';

const SETTINGS = { ...DEFAULT_SETTINGS, apiUrl: 'https://example.invalid/v1', apiKey: 'test-key', model: 'test-model', mergeChunkSize: 20, useEmbeddingApi: false };
const companion = { importance: 'supporting', importanceReason: '保管队伍装备，继续参与后续行动' };
const oldCoat = '黑色毛呢外袍（已脱下搭于门边衣架，当前未穿戴）';
const latestCoat = '黑色毛呢外袍（已脱下，先搭于门边衣架，现由阿斯塔取下捧在手中，维安诺当前未穿戴）';

test('removed clothing updates one physical item instead of accumulating descriptions', () => {
    const previous = { characters: { 维安诺: { removedItemsLock: [oldCoat], inventory: ['铜钥匙', oldCoat] } } };
    const merged = mergeStateLedger(previous, { characters: { 维安诺: {
        removedItemsLock: [oldCoat, latestCoat], inventory: ['铜钥匙', latestCoat],
    } } }, 20);
    assert.deepEqual(merged.characters.维安诺.removedItemsLock, [latestCoat]);
    assert.deepEqual(merged.characters.维安诺.inventory, ['铜钥匙']);
    const unlocked = mergeStateLedger(merged, { characters: { 维安诺: { unlockedItems: ['黑色毛呢外袍'] } } }, 21);
    assert.deepEqual(unlocked.characters.维安诺.removedItemsLock, []);
});

test('legacy duplicate items normalize immediately and idempotently', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = { 维安诺: { removedItemsLock: [oldCoat, latestCoat], inventory: ['铜钥匙', '铜钥匙', latestCoat] } };
    normalizeMemoryData(memory);
    assert.deepEqual(memory.stateLedger.characters.维安诺.removedItemsLock, [latestCoat]);
    assert.deepEqual(memory.stateLedger.characters.维安诺.inventory, ['铜钥匙']);
    const once = JSON.stringify(memory);
    normalizeMemoryData(memory); assert.equal(JSON.stringify(memory), once);
});

test('item identity preserves distinguishing descriptions and separate coloured items', () => {
    const items = normalizeCharacterItems({ inventory: ['戒指（红宝石）', '戒指（蓝宝石）', '黑色外套', '白色外套', '第二件黑色外套'] });
    assert.equal(items.inventory.length, 5);
    assert.equal(normalizeCharacterItems({ inventory: ['戒指（未鉴定的红宝石）', '戒指（未鉴定的蓝宝石）'] }).inventory.length, 2);
    assert.equal(normalizeCharacterItems({ inventory: ['戒指（红宝石镶嵌在戒面上）', '戒指（蓝宝石镶嵌在戒面上）'] }).inventory.length, 2);
    assert.equal(normalizeCharacterItems({ inventory: ['徽章（系在蓝色缎带上的红色银鹰）', '徽章（系在蓝色缎带上的白色银鹰）'] }).inventory.length, 2);
    assert.equal(ledgerItemIdentity('外套（尚未脱下）'), ledgerItemIdentity('外套（已脱下）'));
    assert.equal(ledgerItemIdentity('黄铜提灯：左手提握'), '黄铜提灯');
    assert.equal(ledgerItemIdentity('黄铜提灯：挂于墙柱铁钩'), '黄铜提灯');
    const legacyGemRings = normalizeCharacterItems({ inventory: [
        '戒指：红宝石，系在蓝绸带上', '戒指：蓝宝石，系在蓝绸带上',
    ] }).inventory;
    assert.equal(legacyGemRings.length, 2);
    assert.notEqual(ledgerItemIdentity(legacyGemRings[0]), ledgerItemIdentity(legacyGemRings[1]));
    assert.notEqual(ledgerItemIdentity('戒指（红宝石）：当前随身'), ledgerItemIdentity('戒指（蓝宝石）：当前随身'));
    assert.deepEqual(normalizeCharacterItems({ inventory: ['黄铜提灯：手持', '黄铜提灯：左手提握'] }).inventory,
        ['黄铜提灯：左手提握']);
    assert.notEqual(ledgerItemIdentity('小型脱水机的钥匙'), ledgerItemIdentity('钥匙'));
    assert.equal(normalizeCharacterItems({ removedItemsLock: ['外套（黑色，已脱下）', '外套（白色，已脱下）'] }).removedItemsLock.length, 2);
});

test('inline state inside item parentheses preserves distinguishing identifiers and blocks ambiguous bare-name removal', () => {
    const phone1 = '手机（编号1放在长裤口袋）';
    const phone2 = '手机（编号2放在长裤口袋）';
    const phone1Desk = '手机（编号1放在客厅桌面）';
    assert.notEqual(ledgerItemIdentity(phone1), ledgerItemIdentity(phone2));
    assert.equal(ledgerItemIdentity(phone1), ledgerItemIdentity(phone1Desk));

    let ledger = { time: '十月十四日上午', todosAndPromises: [], characters: {
        甲: { named: true, location: '客厅', wear: '白衬衫', inventory: [phone1, phone2, '批文'], removedItemsLock: [] },
    } };
    // Two phones with different IDs must stay distinct even when both are in the trouser pocket.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { inventoryAdd: [phone1Desk] },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.inventory, [phone1Desk, phone2, '批文']);

    // Bare name "手机" is ambiguous when two phones exist, so neither is deleted.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { inventoryRemove: ['手机'] },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.inventory, [phone1Desk, phone2, '批文']);

    // Specifying the distinguishing identifier removes only phone1; when only phone2 remains, bare name matches uniquely.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 3, changes: { characters: {
        甲: { inventoryRemove: ['手机（编号1）'] },
    } } }, 4);
    assert.deepEqual(ledger.characters.甲.inventory, [phone2, '批文']);

    ledger = applyStateChanges(ledger, { version: 1, baseRound: 4, changes: { characters: {
        甲: { inventoryRemove: ['手机'] },
    } } }, 5);
    assert.deepEqual(ledger.characters.甲.inventory, ['批文']);
});

test('re-wearing an accessory keeps identity attributes and reworded outfits do not wipe locks', () => {
    let ledger = { time: '十月十四日夜', todosAndPromises: [], characters: {
        乙: {
            named: true,
            location: '书房',
            wear: '白色衬衫、黑色长裤，戴着翡翠胸针',
            inventory: [],
            removedItemsLock: ['戒指（红宝石，已摘下放在盒中）', '戒指（蓝宝石，已摘下放在盒中）', '外套（已脱下挂在衣架）'],
        },
    } };
    // Counterexample 1: wearing back only the ruby ring (or vague "戒指") must NOT unlock the sapphire ring.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        乙: { wear: '白色衬衫、黑色长裤，戴着戒指（红宝石）' },
    } } }, 2);
    assert.deepEqual(ledger.characters.乙.removedItemsLock, ['戒指（蓝宝石，已摘下放在盒中）', '外套（已脱下挂在衣架）']);

    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        乙: { wear: '白色衬衫、黑色长裤，戴着戒指' },
    } } }, 3);
    assert.deepEqual(ledger.characters.乙.removedItemsLock, ['戒指（蓝宝石，已摘下放在盒中）', '外套（已脱下挂在衣架）']);

    // Counterexample 2: merely rewording "白色衬衫、黑色长裤" to "白衬衣、黑裤" must NOT retire clothing locks.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 3, changes: { characters: {
        乙: { wear: '白衬衣、黑裤' },
    } } }, 4);
    assert.deepEqual(ledger.characters.乙.removedItemsLock, ['戒指（蓝宝石，已摘下放在盒中）', '外套（已脱下挂在衣架）']);
});

test('chronological item order keeps latest state even across JSON round-trip and import normalization', async () => {
    const { parseMemoryBackup } = await import('../memory-backup.js');
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = {
        甲: {
            named: true,
            inventory: ['手机（放在玄关桌）', '批文', '手机（放回长裤口袋）'],
            removedItemsLock: [],
        },
    };
    const { memory: imported } = parseMemoryBackup(JSON.stringify(memory), 'sig');
    assert.deepEqual(imported.stateLedger.characters.甲.inventory, ['手机（放回长裤口袋）', '批文']);
    // If an older state accidentally appears before a newer one in chronological order, later wins;
    // conversely, out-of-order legacy arrays do not silently duplicate.
    const reversed = normalizeCharacterItems({ inventory: ['手机（放回长裤口袋）', '批文', '手机（放在玄关桌）'] });
    assert.equal(reversed.inventory.length, 2);
});

test('per-reply item changes move named objects between carried and placed states', () => {
    let ledger = { time: '未知时间', todosAndPromises: [], characters: {
        旅人: { named: true, location: '营地', wear: '西装', inventory: [], placedItems: [], removedItemsLock: [] },
    } };
    const step = (round, change) => {
        ledger = applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes: { characters: { 旅人: change } } }, round);
    };
    step(1, { inventoryAdd: ['黄铜提灯：维安诺左手提握'] });
    step(2, { placedItemsAdd: ['黄铜提灯：药剂炼金室盥洗间墙柱铁钩'] });
    assert.deepEqual(ledger.characters.旅人.inventory, []);
    assert.deepEqual(ledger.characters.旅人.placedItems, ['黄铜提灯：药剂炼金室盥洗间墙柱铁钩']);
    step(3, { placedItemsAdd: ['黄铜提灯：药剂炼金室盥洗间桌面'] });
    assert.deepEqual(ledger.characters.旅人.placedItems, ['黄铜提灯：药剂炼金室盥洗间桌面']);
    step(4, { inventoryAdd: ['黄铜提灯：维安诺左手重新提握'] });
    assert.deepEqual(ledger.characters.旅人.inventory, ['黄铜提灯：维安诺左手重新提握']);
    assert.deepEqual(ledger.characters.旅人.placedItems, []);
    step(5, { removedItemsLockAdd: ['深灰色定制西装：挂在主卧衣帽间外侧黄铜衣架上'] });
    step(6, { removedItemsLockAdd: ['深灰色定制西装：搭在二层包厢沙发上'] });
    assert.deepEqual(ledger.characters.旅人.inventory, ['黄铜提灯：维安诺左手重新提握']);
    assert.deepEqual(ledger.characters.旅人.placedItems, []);
    assert.deepEqual(ledger.characters.旅人.removedItemsLock, ['深灰色定制西装：搭在二层包厢沙发上']);
    const distinct = normalizeCharacterItems({ placedItems: [
        '手机（编号1）：书桌上', '手机（编号2）：床头柜上',
    ] });
    assert.equal(distinct.placedItems.length, 2);
});

test('removed clothing ends with the outfit, while accessories stay locked until worn again', () => {
    const coat = '炭黑色双排扣羊绒大衣（挂于门侧衣帽架）';
    let ledger = { time: '夜', todosAndPromises: [], characters: {
        尼古拉: { named: true, location: '议事室', wear: '高领黑衬衣、黑色长裤，佩戴狼首袖扣', inventory: ['钢印'], removedItemsLock: [coat, '银框眼镜（已摘下放在桌上）'] },
    } };
    const step = (round, change) => {
        ledger = applyStateChanges(ledger, { version: 1, baseRound: round - 1, changes: { characters: { 尼古拉: change } } }, round);
        return ledger.characters.尼古拉.removedItemsLock;
    };
    // Rewording or removing one piece is the same outfit; the coat on the rack stays locked.
    assert.deepEqual(step(1, { wear: '黑色高领衬衣，黑色长裤，狼首袖扣' }), [coat, '银框眼镜（已摘下放在桌上）']);
    assert.deepEqual(step(2, { wear: '黑色高领衬衣、黑色长裤（大衣仍挂在门侧）' }), [coat, '银框眼镜（已摘下放在桌上）']);
    // Changing into another outfit retires old clothing but not glasses; a lock written this turn survives.
    assert.deepEqual(step(3, { wear: '深灰色丝绸睡袍', removedItemsLockAdd: ['黑色高领衬衣（已脱下扔在床尾）'] }),
        ['银框眼镜（已摘下放在桌上）', '黑色高领衬衣（已脱下扔在床尾）']);
    assert.deepEqual(step(4, { wear: '白色浴袍' }), ['银框眼镜（已摘下放在桌上）']);
    // Wear naming the item again unlocks it even when the model omits removedItemsLockRemove.
    assert.deepEqual(step(5, { wear: '白色浴袍，戴着银框眼镜' }), []);
    assert.deepEqual(ledger.characters.尼古拉.inventory, ['钢印']);
});

test('full-ledger summaries echoing old locks still retire them after a change of clothes', () => {
    const previous = { time: '上午', todosAndPromises: [], characters: {
        甲: { named: true, location: '客厅', wear: '深灰色定制西装、白衬衫、黑色领带', inventory: [], removedItemsLock: ['西装外套（已脱下搭在沙发上）', '腕表（已摘下放在床头）'] },
    } };
    const kept = mergeStateLedger(previous, { characters: { 甲: {
        wear: '白衬衫（领口解开两颗扣）、深灰色西裤', removedItemsLock: previous.characters.甲.removedItemsLock,
    } } }, 2);
    assert.deepEqual(kept.characters.甲.removedItemsLock, previous.characters.甲.removedItemsLock);
    const changed = mergeStateLedger(kept, { characters: { 甲: {
        wear: '藏青色毛衣、卡其色休闲裤', removedItemsLock: ['西装外套（已脱下挂进衣柜）', '腕表（已摘下放在床头）'],
    } } }, 3);
    assert.deepEqual(changed.characters.甲.removedItemsLock, ['腕表（已摘下放在床头）']);
    const unchangedWear = mergeStateLedger(previous, { characters: { 甲: { statusAndAction: '看文件' } } }, 2);
    assert.deepEqual(unchangedWear.characters.甲.removedItemsLock, previous.characters.甲.removedItemsLock);
});

test('reworded belt/garment removal annotations across model switches stay one item and unlock on re-wear', () => {
    const variants = [
        '黑色皮带（已脱下放在沙发上）',
        '黑色皮带（已解下放在床头）',
        '黑色皮带（解开搭在椅背）',
        '黑色皮带（从腰间抽出放在桌上）',
        '黑色皮带（被他解下扔在地上）',
        '黑色皮带（不在身上）',
        '黑色皮带（未系）',
        '黑色皮带（留在沙发上）',
        '黑色皮带（掉在床边）',
        '黑色皮带（在床头柜上）',
        '黑色皮带（此前系在西裤上，现已解下）',
    ];
    for (const variant of variants) {
        assert.equal(ledgerItemIdentity(variant), '黑色皮带');
    }
    assert.notEqual(ledgerItemIdentity('皮带（黑色，已解下）'), ledgerItemIdentity('皮带（棕色，已解下）'));

    let ledger = { time: '夜', todosAndPromises: [], characters: {
        甲: { named: true, location: '卧室', wear: '白衬衫、西裤、黑色皮带', inventory: [], removedItemsLock: [] },
    } };
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { wear: '白衬衫、西裤', removedItemsLockAdd: ['黑色皮带（已解下放在沙发上）'] },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, ['黑色皮带（已解下放在沙发上）']);

    // Model switch rewords the parenthetical explanation of the same belt.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { removedItemsLockAdd: ['黑色皮带（被他解下扔在床边）'] },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, ['黑色皮带（被他解下扔在床边）']);

    // Mentioning the belt as unfastened/not worn inside wear must NOT unlock it.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 3, changes: { characters: {
        甲: { wear: '白衬衫、西裤（黑色皮带解开未系）' },
    } } }, 4);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, ['黑色皮带（被他解下扔在床边）']);

    // Re-wearing the belt unlocks it cleanly.
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 4, changes: { characters: {
        甲: { wear: '白衬衫、西裤、黑色皮带' },
    } } }, 5);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, []);
});

for (const placement of ['拎在手里', '拿在手里', '捧在手中', '握在手中', '夹在臂弯里', '塞进口袋', '叠在桌上', '摆在桌上', '搁在床头']) {
    test(`item placement ${placement} updates one identity and unlocks on re-wear`, () => {
        const original = '眼镜（编号1，已摘下）';
        const variants = [`眼镜（编号1，${placement}）`, `眼镜（编号1${placement}）`, `眼镜（编号1）：现${placement}`, `眼镜：编号1，现${placement}`];
        for (const variant of variants) assert.equal(ledgerItemIdentity(variant), ledgerItemIdentity(original));
        assert.notEqual(ledgerItemIdentity(`眼镜（编号2${placement}）`), ledgerItemIdentity(original));

        let ledger = mergeStateLedger({}, { characters: { 甲: { ...companion,
            named: true, wear: '白衬衫', inventory: [original], removedItemsLock: [],
        } } }, 1);
        for (const [index, variant] of variants.entries()) {
            ledger = applyStateChanges(ledger, { version: 1, baseRound: index + 1, changes: { characters: {
                甲: { inventoryAdd: [variant] },
            } } }, index + 2);
            assert.deepEqual(ledger.characters.甲.inventory, [variant]);
        }
        ledger = mergeStateLedger(ledger, { characters: { 甲: {
            removedItemsLock: [original, variants[0]],
        } } }, 5);
        assert.deepEqual(ledger.characters.甲.inventory, []);
        assert.deepEqual(ledger.characters.甲.removedItemsLock, [variants[0]]);
        ledger = mergeStateLedger(ledger, { characters: { 甲: { wear: '白衬衫、戴上眼镜（编号1）' } } }, 6);
        assert.deepEqual(ledger.characters.甲.removedItemsLock, []);
    });
}

test('organization-like identity words and state-prefix boundaries remain distinct', () => {
    const organizations = ['归真会', '锁匠协会', '洗星会', '收容局', '先锋会', '现代研究所', '仍光会', '自由港', '自由市', '被遗忘者协会'];
    for (const organization of organizations) {
        assert.equal(ledgerItemIdentity(`徽章（${organization}，已摘下放在桌上）`), `徽章(${organization})`);
    }
    const old = '徽章（编号1，红色，归真会，所有者甲，仪式专用，已摘下放在蓝色盒中）';
    const latest = '徽章（编号1，红色，归真会，所有者甲，仪式专用）：已摘下放在蓝色盒中';
    const legacyLatest = '徽章：已摘下的编号1，红色，归真会，所有者甲，仪式专用';
    assert.equal(ledgerItemIdentity(old), ledgerItemIdentity(latest));
    assert.equal(ledgerItemIdentity(old), ledgerItemIdentity(legacyLatest));
    assert.equal(ledgerItemIdentity('徽章（编号1，红色）：桌面'), ledgerItemIdentity('徽章（编号1，红色）：背包'));
    assert.notEqual(ledgerItemIdentity('徽章（编号1，红色）：桌面'), ledgerItemIdentity('徽章（编号2，红色）：桌面'));
    assert.equal(ledgerItemIdentity('现已解下的徽章（编号1）'), ledgerItemIdentity('徽章（编号1）'));
    assert.equal(ledgerItemIdentity('先放在衣架上的徽章'), '徽章');
    assert.equal(ledgerItemIdentity('徽章（编号1，红色）'), ledgerItemIdentity('徽章（编号1放在桌上的红色）'));
    assert.notEqual(ledgerItemIdentity('徽章（归真会，所有者甲，仪式专用）'), ledgerItemIdentity('徽章（归真会，所有者乙，仪式专用）'));
    assert.notEqual(ledgerItemIdentity('徽章（归真会，所有者甲，仪式专用）'), ledgerItemIdentity('徽章（锁匠协会，所有者甲，仪式专用）'));
    assert.notEqual(ledgerItemIdentity('徽章（归真会，所有者甲，仪式专用）'), ledgerItemIdentity('徽章（归真会，所有者甲，日常佩戴）'));
    assert.notEqual(ledgerItemIdentity('徽章（编号1，红色）'), ledgerItemIdentity('徽章（编号10，深红色）'));

    let ledger = mergeStateLedger({}, { characters: { 甲: { ...companion,
        named: true, wear: '白衬衫', removedItemsLock: [],
        inventory: organizations.map(name => `徽章（${name}）`),
    } } }, 1);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { inventoryAdd: organizations.map(name => `徽章（${name}，现由蓝衣守卫保管）`) },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.inventory, organizations.map(name => `徽章（${name}，现由蓝衣守卫保管）`));
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { inventoryRemove: ['徽章（先锋会）'] },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.inventory, organizations.filter(name => name !== '先锋会').map(name => `徽章（${name}，现由蓝衣守卫保管）`));
});

test('identity text containing 由 or 被 keeps numbered objects separate through updates and reload', () => {
    const items = ['徽章（自由港编号1）', '徽章（自由港编号2）', '钥匙（自由港）', '钥匙（自由市）', '信物（被遗忘者协会）'];
    for (const item of items) assert.equal(ledgerItemIdentity(item), item.replace('（', '(').replace('）', ')'));
    assert.equal(ledgerItemIdentity('徽章（编号1由甲保管）'), ledgerItemIdentity('徽章（编号1）'));
    assert.equal(ledgerItemIdentity('徽章（编号1被甲取下）'), ledgerItemIdentity('徽章（编号1）'));
    let ledger = mergeStateLedger({}, { characters: { 甲: { ...companion,
        named: true, wear: '白衬衫', inventory: items, removedItemsLock: [],
    } } }, 1);
    assert.deepEqual(ledger.characters.甲.inventory, items);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { inventoryAdd: ['徽章（自由港编号1，现由守卫保管）'] },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.inventory, ['徽章（自由港编号1，现由守卫保管）', ...items.slice(1)]);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { removedItemsLockAdd: ['徽章（自由港编号1，已摘下）'] },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.inventory, items.slice(1));
    const memory = createEmptyMemoryData();
    memory.stateLedger = JSON.parse(JSON.stringify(ledger));
    normalizeMemoryData(memory);
    const reloaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
    assert.deepEqual(reloaded.stateLedger.characters.甲.inventory, items.slice(1));
    assert.deepEqual(reloaded.stateLedger.characters.甲.removedItemsLock, ['徽章（自由港编号1，已摘下）']);
    assert.deepEqual(normalizeMemoryData(reloaded), memory);
});

test('state-side color, organization and temporary holder do not become item identity', () => {
    const original = '徽章（编号1，红色，归真会，所有者甲，仪式专用，已摘下放在蓝色盒中）';
    const moved = '徽章（编号1，红色，归真会，所有者甲，仪式专用）：现由收容局的深红色手套守卫保管';
    const legacyMoved = '徽章：仪式专用，所有者甲，归真会，编号1，红色，现由收容局的深红色手套守卫保管';
    assert.equal(ledgerItemIdentity(original), ledgerItemIdentity(moved));
    assert.equal(ledgerItemIdentity(original), ledgerItemIdentity(legacyMoved));
    assert.equal(ledgerItemIdentity('徽章（编号1放在长裤口袋）'), ledgerItemIdentity('徽章（编号1放在客厅桌面）'));
    assert.equal(ledgerItemIdentity('徽章（已摘下的编号1）'), ledgerItemIdentity('徽章（编号1，已摘下）'));

    let ledger = mergeStateLedger({}, { characters: { 甲: { ...companion,
        named: true, wear: '白衬衫', inventory: [original], removedItemsLock: [],
    } } }, 1);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { inventoryAdd: [moved] },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.inventory, [moved]);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { removedItemsLockAdd: [moved] },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.inventory, []);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, [moved]);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 3, changes: { characters: {
        甲: { wear: '白衬衫、戴上徽章（编号1，红色，归真会，所有者甲，仪式专用）' },
    } } }, 4);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, []);
});

test('item identifiers re-wear only on exact number and color, then remain separate through reload', () => {
    let ledger = mergeStateLedger({}, { characters: { 甲: { ...companion,
        named: true, wear: '白衬衫', inventory: [],
        removedItemsLock: ['徽章（编号1，已摘下）', '徽章（编号10，已摘下）', '戒指（红色，已摘下）', '戒指（深红色，已摘下）'],
    } } }, 1);
    ledger = applyStateChanges(ledger, { version: 1, baseRound: 1, changes: { characters: {
        甲: { wear: '白衬衫、戴上徽章（编号10）、戴上深红色戒指' },
    } } }, 2);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, ['徽章（编号1，已摘下）', '戒指（红色，已摘下）']);
    assert.deepEqual(ledger.characters.甲.inventory, []);
    const memory = createEmptyMemoryData();
    memory.stateLedger = JSON.parse(JSON.stringify(ledger));
    normalizeMemoryData(memory);
    const first = JSON.stringify(memory);
    normalizeMemoryData(memory);
    assert.equal(JSON.stringify(memory), first);
    ledger = applyStateChanges(memory.stateLedger, { version: 1, baseRound: 2, changes: { characters: {
        甲: { wear: '白衬衫、戴上徽章（编号1）、戴上红色戒指' },
    } } }, 3);
    assert.deepEqual(ledger.characters.甲.removedItemsLock, []);
});

test('ambiguous state-and-identity boundary keeps its original fragment', () => {
    const fragment = '徽章（已放在会馆的特别纪念款）';
    assert.equal(ledgerItemIdentity(fragment), '徽章(已放在会馆的特别纪念款)');
    assert.notEqual(ledgerItemIdentity(fragment), ledgerItemIdentity('徽章（特别纪念款）'));
});

test('reported unanswered-player and atmosphere endings are stripped without losing actions', () => {
    assert.equal(sanitizeSummaryFlourish('阿斯塔解开外袍第一颗纽扣，维安诺（user）尚未回应。密会在火光中推向更深一层。'), '阿斯塔解开外袍第一颗纽扣。');
    assert.equal(sanitizeSummaryFlourish('守卫询问明日何时出发；旅人仍未答复。张力升腾。'), '守卫询问明日何时出发。');
    assert.equal(sanitizeSummaryFlourish('旅人将钥匙交给守卫。故事停在门前，等待玩家回应。'), '旅人将钥匙交给守卫。');
    assert.equal(sanitizeSummaryFlourish('XX（user）尚未回应。密会在火光中推向更深一层。张力升腾。'), '');
    assert.equal(sanitizeSummaryFlourish('守卫说：“你为何没有回应？”旅人答应明日出发。'), '守卫说：“你为何没有回应？”旅人答应明日出发。');
});

test('remove round annotations but retain a refusal, meaningful silence and quoted dialogue', () => {
    const question = '守卫轻敲两下，问能否进来';
    assert.equal(sanitizeSummaryFlourish('（末轮尚未回应。）'), '');
    for (const ending of ['。（末轮尚未回应）', '（末轮尚未回应）。', '。末轮：旅人尚未作出回应。', '。\n【本回合等待玩家答复】', '，末轮尚未回应。', '。（末轮尚未回应）。', '（末轮尚未回应）']) {
        assert.equal(sanitizeSummaryFlourish(question + ending), question + '。');
    }
    for (const text of ['守卫敲了三次，屋里没有回应，便推门进去。', '旅人仍未答复。守卫转头去问车夫。',
        '旅人拒绝回答。', '守卫说：“末轮尚未回应。”', '旅人喊了几次，屋里没有回应。']) {
        assert.equal(sanitizeSummaryFlourish(text), text);
    }
});

test('legacy summary cleanup occurs on injection without mutating saved archives', () => {
    const item = { id: 'test', roundRange: '1', text: '阿斯塔解开外袍第一颗纽扣，维安诺（user）尚未回应。密会在火光中推向更深一层。' };
    const memory = { levels: { 0: [item] }, archivePool: [] };
    const before = JSON.stringify(memory);
    const prompt = buildInjectedMemoryPrompt(memory, [], '', { omitLedger: true });
    assert.match(prompt, /阿斯塔解开外袍第一颗纽扣/);
    assert.doesNotMatch(prompt, /尚未回应|火光|更深一层/);
    assert.equal(JSON.stringify(memory), before);
});

function response(text = '守卫接过铜钥匙。') {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ l0_summary: text, keywords: [], stateLedger: {} }) } }] }), { headers: { 'Content-Type': 'application/json' } });
}
test('all-fluff model output is rejected and never restored as a summary', async t => {
    const memory = createEmptyMemoryData();
    const before = JSON.stringify(memory);
    const fetch = t.mock.method(globalThis, 'fetch', async () => response('XX（user）尚未回应。张力升腾。'));
    await assert.rejects(summarizeSingleTurn({ ...SETTINGS, summaryRetryCount: 0 }, memory, {
        roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '守卫接过钥匙。', shouldCommit: () => true,
    }), /无效收尾/);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(JSON.stringify(memory), before);
});

test('backfill strips prompt-only content from opening, player and reply before API', async t => {
    const chat = [
        { is_user: false, mes: '开场剧情<options>开场禁发</options>' },
        { is_user: true, mes: '玩家剧情<options>玩家禁发</options>' },
        { is_user: false, mes: '回复剧情<options>回复禁发</options>' },
    ];
    const before = JSON.stringify(chat), prompts = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => { prompts.push(JSON.parse(options.body)); return response(); });
    await backfillExistingChatHistory(SETTINGS, createEmptyMemoryData(), chat, '旅人', '守卫', {
        shouldCommitTurn: () => true,
        processPromptText: text => text.replace(/<options>[\s\S]*?<\/options>/g, ''),
    });
    assert.equal(prompts.length, 1);
    const user = prompts[0].messages.find(item => item.role === 'user').content;
    for (const text of ['开场剧情', '玩家剧情', '回复剧情']) assert.ok(user.includes(text));
    assert.doesNotMatch(user, /禁发|<options>/);
    assert.equal(JSON.stringify(chat), before);
});

test('phase and far-history summarizers share facts-only rules and strip the same endings', async t => {
    const { checkAndCascadeMerge, SUMMARY_FACTS_ONLY_RULE } = await import('../memory-engine.js');
    const memory = createEmptyMemoryData(), prompts = [];
    memory.levels[0] = Array.from({ length: 8 }, (_, index) => ({ id: 's'+index, level: 0, roundRange: String(index+1), text: '守卫接过铜钥匙。' }));
    memory.pendingFarHistory = [{ level: 3, roundRange: '1-2', text: '守卫接过铜钥匙。' }];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body); prompts.push(body.messages[0].content);
        return new Response(JSON.stringify({ choices: [{ message: { content: '守卫接过铜钥匙。旅人尚未回应。张力升腾。' } }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    await checkAndCascadeMerge({ ...SETTINGS, mergeChunkSize: 2 }, memory);
    assert.equal(prompts.length, 2);
    assert.ok(prompts.every(prompt => prompt.includes(SUMMARY_FACTS_ONLY_RULE)));
    assert.equal(memory.levels[1][0].text, '守卫接过铜钥匙。');
    assert.equal(memory.farHistory.text, '守卫接过铜钥匙。');
});

test('summary cleanup preserves quoted evidence, dialogue and numeric punctuation', () => {
    const evidence = '甲读到纸条“张力升腾”，随后把纸条交给乙。';
    const dialogue = '甲说：“不要让气氛继续升温。马上离开。”乙锁上门。';
    assert.equal(sanitizeSummaryFlourish(evidence), evidence);
    assert.equal(sanitizeSummaryFlourish(dialogue), dialogue);
    assert.equal(sanitizeSummaryFlourish('甲交付1,200枚金币，乙尚未回应。'), '甲交付1,200枚金币。');
    assert.equal(sanitizeSummaryFlourish('甲报价1,200，乙支付500；丙尚未回应。'), '甲报价1,200，乙支付500。');
    assert.equal(sanitizeSummaryFlourish('甲说：“交付1,200枚金币，明日来取。”气氛逐渐升温。'), '甲说：“交付1,200枚金币，明日来取。”');
    assert.equal(sanitizeSummaryFlourish('“XX（user）尚未回应。”“张力升腾。”'), '');
});

test('large item lists retain every distinct object while updating duplicates', () => {
    const inventory = Array.from({ length: 250 }, (_, i) => '道具编号' + i);
    const locks = Array.from({ length: 180 }, (_, i) => '外套编号' + i + '（已脱下）');
    const updated = '外套编号0（已脱下放于桌上）';
    const info = normalizeCharacterItems({
        inventory: [...inventory, ...inventory, updated],
        removedItemsLock: [...locks, updated],
    });
    assert.deepEqual(info.inventory, inventory);
    assert.equal(info.removedItemsLock.length, 180);
    assert.equal(info.removedItemsLock.at(-1), updated);
    const merged = mergeStateLedger({ characters: { 甲: { inventory, removedItemsLock: locks } } }, {
        characters: { 甲: { inventory: [...inventory, inventory[0]], removedItemsLock: [updated] } },
    }, 11);
    assert.deepEqual(merged.characters.甲.inventory, inventory);
    assert.equal(merged.characters.甲.removedItemsLock.length, 180);
    assert.ok(merged.characters.甲.removedItemsLock.includes(updated));
    const prompt = buildInjectedMemoryPrompt({ stateLedger: merged }, [], '', { ledgerOnly: true, roleplayNames: ['甲'] });
    for (const item of inventory) assert.ok(prompt.includes(item), item);
    const expected = locks.slice(1).map((_, i) => `外套编号${i + 1}：已脱下`);
    assert.ok(prompt.includes([...expected, '外套编号0：已脱下放于桌上'].join('; ')));
});

test('large item lists survive JSON reloads and all state delta replacement shapes', () => {
    const inventory = Array.from({ length: 250 }, (_, i) => '道具编号' + i);
    const locks = Array.from({ length: 180 }, (_, i) => '饰品编号' + i + '（已摘下）');
    const expectedLocks = [...locks.slice(1), locks[0]];
    const character = { inventory: [...inventory, inventory[0]], removedItemsLock: [...locks, locks[0]] };
    const state = { time: '清晨', characters: { 甲: character }, todosAndPromises: [] };
    const value = v => ({ t: 'v', v });
    const object = v => ({ t: 'o', v });
    const patches = [
        value(state),
        object({ characters: value(state.characters) }),
        object({ characters: object({ 甲: value(character) }) }),
        object({ characters: object({ 甲: object({ inventory: value(character.inventory), removedItemsLock: value(character.removedItemsLock) }) }) }),
    ];
    for (const postStateDelta of patches) {
        const memory = createEmptyMemoryData();
        memory.stateLedger = structuredClone(state);
        const first = { id: 'first', level: 0, roundRange: '1', startMessageId: 0, endMessageId: 1, text: '第一轮', postStateSnapshot: state };
        const second = { id: 'second', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '第二轮', postStateDelta };
        memory.archivePool = [first, second]; memory.levels[0] = [first, second];
        const reloaded = JSON.parse(JSON.stringify(memory));
        normalizeMemoryData(reloaded);
        assert.deepEqual(reloaded.stateLedger.characters.甲.inventory, inventory);
        assert.deepEqual(reloaded.stateLedger.characters.甲.removedItemsLock, expectedLocks);
        const restored = resolveStateLedgerAfterEntry(reloaded, reloaded.archivePool.find(item => item.id === 'second'));
        assert.deepEqual(restored.characters.甲.inventory, inventory);
        assert.deepEqual(restored.characters.甲.removedItemsLock, expectedLocks);
        const snapshot = resolveStateLedgerAfterEntry(reloaded, reloaded.archivePool.find(item => item.id === 'first'));
        assert.deepEqual(snapshot.characters.甲.inventory, inventory);
        normalizeMemoryData(reloaded);
        assert.deepEqual(resolveStateLedgerAfterEntry(reloaded, reloaded.archivePool.at(-1)).characters.甲.inventory, inventory);
    }
});

test('summary generation preserves large inventories without asking the model to cap them', async t => {
    const inventory = Array.from({ length: 250 }, (_, i) => '道具编号' + i);
    const locks = Array.from({ length: 180 }, (_, i) => '饰品编号' + i + '（已摘下）');
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters = { 甲: { inventory, removedItemsLock: locks } };
    let body;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            l0_summary: '甲清点全部物品。', keywords: [], stateLedger: { characters: { 甲: { ...companion, inventory: [...inventory, inventory[0]], removedItemsLock: [locks[0]] } } },
        }) } }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    await summarizeSingleTurn(SETTINGS, memory, { roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '甲清点物品。', shouldCommit: () => true });
    assert.doesNotMatch(body.messages[0].content, /随身道具，上限/);
    assert.match(body.messages[0].content, /不要按固定条数裁剪/);
    assert.match(body.messages[0].content, /衣物、鞋袜和佩戴饰品只写入 wear 或 removedItemsLock/);
    assert.ok(JSON.stringify(body.messages).includes(inventory.at(-1)));
    assert.deepEqual(memory.stateLedger.characters.甲.inventory, inventory);
    assert.equal(memory.stateLedger.characters.甲.removedItemsLock.length, 180);
    normalizeMemoryData(memory);
    assert.deepEqual(resolveStateLedgerAfterEntry(memory, memory.archivePool[0]).characters.甲.inventory, inventory);
});

test('L0 bridges only the adjacent public passage and never treats it as fresh place evidence', async t => {
    const prior = { id: 'prior', level: 0, roundRange: '10-12', startMessageId: 18, endMessageId: 23,
        text: '旧段开头。' + '沿路休息。'.repeat(60) + '守卫在城门敲门，问能否进来。（末轮尚未回应）<private>密函内容</private>' };
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages);
        const content = JSON.stringify({ l0_summary: '旅人应声开了门。（末轮尚未回应）', keywords: [],
            stateLedger: {}, stateUpdate: { version: 1, baseRound: 12, changes: {} },
            placeNotes: [{ name: '城门', kind: 'event', evidence: '守卫在城门敲门', visibility: 'public' }] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const run = async (stateUpdateMode, placeArchive) => {
        const memory = createEmptyMemoryData();
        if (!placeArchive) memory.archivePool.push(structuredClone(prior));
        const entry = await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode, placeMemory: true, customSummaryInstruction: '定制回顾' }, memory, {
            roundNumber: 13, startMessageId: 24, endMessageId: 25, dialogueText: '旅人应声开了门。', placeArchive, shouldCommit: () => true,
        });
        assert.equal(entry.text, '旅人应声开了门。');
        assert.equal(entry.placeNotes, undefined);
        assert.match(requests.at(-1)[0].content, /定制回顾/);
        return requests.at(-1)[1].content;
    };
    for (const mode of ['with_summary', 'main_response', 'independent']) {
        const user = await run(mode);
        assert.match(user, /上一段公开摘要[\s\S]*守卫在城门敲门，问能否进来。/);
        assert.doesNotMatch(user, /旧段开头|密函内容|末轮尚未回应/);
    }
    assert.match(await run('main_response', [prior]), /守卫在城门敲门/);
    for (const change of [{ visibility: 'private' }, { roundRange: '10-11' }, { endMessageId: 22 }, { endMessageId: 25 }, { stateMessageId: 26 }]) {
        assert.doesNotMatch(await run('main_response', [{ ...prior, ...change }]), /上一段公开摘要|守卫在城门敲门/);
    }
    assert.equal(requests.length, 9);
});

test('all three L0 modes inherit facts selection and length goals without tail truncation', async t => {
    const prompts = [];
    const fiveRoundSummary = '十月十四日上午，在码头仓库里，' + '甲核对货物清单并记录船期变化。'.repeat(42) + '末轮甲与乙最终拍板周五前必须发货。';
    assert.ok(fiveRoundSummary.length > 600 && fiveRoundSummary.length < 1000);
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        prompts.push(body.messages[0].content);
        const isIncremental = /stateUpdate/.test(body.messages[0].content);
        const payload = isIncremental
            ? { l0_summary: fiveRoundSummary, keywords: ['码头', '发货'], stateUpdate: { version: 1, baseRound: 0, changes: {} } }
            : { l0_summary: fiveRoundSummary, keywords: ['码头', '发货'], stateLedger: { time: '十月十四日上午', characters: {}, todosAndPromises: [] } };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }), {
            headers: { 'Content-Type': 'application/json' },
        });
    });

    for (const mode of ['with_summary', 'main_response', 'independent']) {
        const memory = createEmptyMemoryData();
        await summarizeSingleTurn({ ...SETTINGS, stateUpdateMode: mode }, memory, {
            roundNumber: 5, startRound: 1, endRound: 5, startMessageId: 0, endMessageId: 9,
            dialogueText: '十月十四日上午，甲递水，乙喝了。随后甲在递水时将密信交给乙，乙答应周五前送达，末轮决定周五前发货。',
            shouldCommit: () => true,
        });
        assert.equal(memory.archivePool[0].text, fiveRoundSummary);
        assert.ok(memory.archivePool[0].text.endsWith('末轮甲与乙最终拍板周五前必须发货。'));
        normalizeMemoryData(memory);
        assert.equal(memory.archivePool[0].text, fiveRoundSummary);
    }
    assert.equal(prompts.length, 3);
    for (const prompt of prompts) {
        assert.match(prompt, /180~320字/);
        assert.match(prompt, /实际结果与明确决定/);
        assert.match(prompt, /同一场景/);
        assert.doesNotMatch(prompt, /末轮结果/);
        assert.match(prompt, /甲递水/);
    }
});

test('non-5-round groups scale nonlinearly, trigger compression only on severe bloat, and reject above hard cap', async t => {
    const prompts = [];
    const overThreshold = '十月十四日上午，' + '甲整理账目并核对港口清单。'.repeat(65) + '末轮确认签约。';
    assert.ok(overThreshold.length > 700 && overThreshold.length <= 4000);
    let callCount = 0;
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        callCount++;
        const body = JSON.parse(options.body);
        prompts.push(body.messages.map(m => m.content).join('\n'));
        const text = callCount === 1 ? overThreshold : '十月十四日上午，甲核对清单后，末轮确认签约。';
        return response(text);
    });

    const memory = createEmptyMemoryData();
    await summarizeSingleTurn({ ...SETTINGS, summaryRetryCount: 1 }, memory, {
        roundNumber: 3, startRound: 1, endRound: 3, startMessageId: 0, endMessageId: 5,
        dialogueText: '十月十四日上午，甲核对清单并决定签约。', shouldCommit: () => true,
    });
    assert.equal(callCount, 2);
    assert.match(prompts[0], /132~249字/);
    assert.match(prompts[1], /长度压缩要求/);
    assert.equal(memory.archivePool[0].text, '十月十四日上午，甲核对清单后，末轮确认签约。');

    // Above hard cap (4000 chars): fail instead of silently slicing and saving.
    const memoryFail = createEmptyMemoryData();
    const tooLong = '十月十四日上午，' + '甲'.repeat(4005);
    callCount = 0;
    t.mock.method(globalThis, 'fetch', async () => response(tooLong));
    await assert.rejects(
        summarizeSingleTurn({ ...SETTINGS, summaryRetryCount: 0 }, memoryFail, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '测试超限。', shouldCommit: () => true,
        }),
        /拒绝静默截断/,
    );
    assert.equal(memoryFail.archivePool.length, 0);
});

test('streaming premature EOF and read error abort without saving truncated JSON, while finish_reason stop without [DONE] succeeds', async t => {
    const { callIndependentLLM } = await import('../memory-engine.js');
    const encoder = new TextEncoder();
    const sse = chunks => new Response(new ReadableStream({
        start(controller) {
            for (const c of chunks) controller.enqueue(encoder.encode(c));
            controller.close();
        },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

    // Premature EOF without [DONE] and without finish_reason even if accumulated content is valid JSON.
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls++;
        return sse(['data: {"choices":[{"delta":{"content":"{\\"l0_summary\\":\\"半截\\"}"}}]}\n\n']);
    });
    const memory = createEmptyMemoryData();
    await assert.rejects(
        summarizeSingleTurn({ ...SETTINGS, streamMode: 'stream', summaryRetryCount: 2 }, memory, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '测试提前EOF。', shouldCommit: () => true,
        }),
        error => error.code === 'STREAM_INCOMPLETE',
    );
    // Must not auto-retry incomplete stream to avoid double billing, and must keep memory clean.
    assert.equal(calls, 1);
    assert.equal(memory.archivePool.length, 0);

    // Mid-stream read error is normalized to STREAM_INCOMPLETE instead of raw TypeError retry.
    calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls++;
        return new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"部分"}}]}\n\n'));
                controller.error(new TypeError('network dropped'));
            },
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    await assert.rejects(
        summarizeSingleTurn({ ...SETTINGS, streamMode: 'stream', summaryRetryCount: 2 }, memory, {
            roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '测试读流抛错。', shouldCommit: () => true,
        }),
        error => error.code === 'STREAM_INCOMPLETE',
    );
    assert.equal(calls, 1);

    // Channel sending finish_reason="stop" without [DONE] remains valid.
    t.mock.method(globalThis, 'fetch', async () => sse([
        'data: {"choices":[{"delta":{"content":"完整文本"},"finish_reason":"stop"}]}\n\n',
    ]));
    const out = await callIndependentLLM({ ...SETTINGS, streamMode: 'stream' }, [{ role: 'user', content: 'hi' }]);
    assert.equal(out, '完整文本');
});

test('end-to-end generate -> save -> reload preserves long summaries across L0, L1 and farHistory without slicing', async t => {
    const { checkAndCascadeMerge } = await import('../memory-engine.js');
    const { parseMemoryBackup } = await import('../memory-backup.js');
    const longL0 = '十月十四日上午，' + '甲在码头清点货物与账册。'.repeat(70) + '末轮甲决定次日启航。';
    const longL1 = '十月十四日至十八日，' + '甲乙完成港口交接并确认船期。'.repeat(65) + '最终双方按约启航。';
    const longFar = '十月上旬，' + '各方完成前期筹备并签署契约。'.repeat(120) + '远期约定继续有效。';
    assert.ok(longL0.length > 600 && longL0.length < 4000);
    assert.ok(longL1.length > 600 && longL1.length < 4000);
    assert.ok(longFar.length > 1400 && longFar.length < 8000);

    const memory = createEmptyMemoryData();
    let mode = 'l0';
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        const sys = body.messages[0].content;
        if (/编年史整理器/.test(sys)) {
            return new Response(JSON.stringify({ choices: [{ message: { content: longFar } }] }), { headers: { 'Content-Type': 'application/json' } });
        }
        if (/故事脉络时间线/.test(sys)) {
            return new Response(JSON.stringify({ choices: [{ message: { content: longL1 } }] }), { headers: { 'Content-Type': 'application/json' } });
        }
        return response(longL0);
    });

    await summarizeSingleTurn(SETTINGS, memory, {
        roundNumber: 1, startMessageId: 0, endMessageId: 1, dialogueText: '甲清点货物并决定启航。', shouldCommit: () => true,
    });
    memory.levels[0].push({ id: 'l0_2', level: 0, roundRange: '2', startMessageId: 2, endMessageId: 3, text: '十月十五日，乙送来回执。' });
    memory.levels[0].push({ id: 'l0_3', level: 0, roundRange: '3', startMessageId: 4, endMessageId: 5, text: '十月十六日，货物装船。' });
    memory.levels[0].push({ id: 'l0_4', level: 0, roundRange: '4', startMessageId: 6, endMessageId: 7, text: '十月十七日，检查封条。' });
    memory.levels[0].push({ id: 'l0_5', level: 0, roundRange: '5', startMessageId: 8, endMessageId: 9, text: '十月十八日，确认启航。' });
    memory.levels[0].push({ id: 'l0_6', level: 0, roundRange: '6', startMessageId: 10, endMessageId: 11, text: '十月十九日，船队离港。' });
    memory.levels[0].push({ id: 'l0_7', level: 0, roundRange: '7', startMessageId: 12, endMessageId: 13, text: '十月二十日，抵达中转站。' });
    memory.levels[0].push({ id: 'l0_8', level: 0, roundRange: '8', startMessageId: 14, endMessageId: 15, text: '十月二十一日，完成报关。' });
    memory.archivePool.push(...memory.levels[0].slice(1));
    memory.pendingFarHistory = [{ level: 3, roundRange: '1-2', text: longL0 }];

    await checkAndCascadeMerge({ ...SETTINGS, mergeChunkSize: 2 }, memory);
    const { memory: reloaded } = parseMemoryBackup(JSON.stringify(memory), 'sig');
    assert.equal(reloaded.archivePool[0].text, longL0);
    assert.equal(reloaded.levels[1][0].text, longL1);
    assert.equal(reloaded.farHistory.text, longFar);
});

test('removed garments with layering prefixes, unworn parentheses and misplaced placedItems deduplicate into removedItemsLock', () => {
    const removed = [
        '贴身亵裤（已褪下搭于浴房木凳边缘，当前未穿）',
        '贴身亵裤：已由阿斯塔从浴房木凳边缘收拢，与黑色丝绸常服、黑色银纹腰带整齐叠放在高背椅旁扶手与椅面上，当前未穿',
        '内衬黑色丝绸常服：已由阿斯塔从浴房胡桃木衣架收拢，与贴身亵裤、黑色银纹腰带整齐叠放在高背椅旁扶手与椅面上，当前未穿',
        '黑色银纹腰带：已由阿斯塔从浴房胡桃木衣架收拢，与贴身亵裤、黑色丝绸常服整齐叠放在高背椅旁扶手与椅面上，当前未系',
    ];
    const placed = [
        '浸湿的深色锦褥：床尾脚踏处，被掀卷推下床尾',
        '染污软亚麻布：床脚铜盆内，擦拭后随手掷入',
        '贴身亵裤：与黑色丝绸常服、黑色银纹腰带一同整齐叠放在卧房高背椅旁扶手与椅面上，当前未穿',
        '黑色丝绸常服：与贴身亵裤、黑色银纹腰带一同整齐叠放在卧房高背椅旁扶手与椅面上，当前未穿',
        '黑色银纹腰带：与贴身亵裤、黑色丝绸常服一同整齐叠放在卧房高背椅旁扶手与椅面上，当前未系',
    ];
    assert.equal(ledgerItemIdentity(removed[0]), '贴身亵裤');
    assert.equal(ledgerItemIdentity(removed[1]), '贴身亵裤');
    assert.equal(ledgerItemIdentity(removed[2]), '黑色丝绸常服');
    assert.equal(ledgerItemIdentity(placed[3]), '黑色丝绸常服');

    const normalized = normalizeCharacterItems({
        wear: '赤裸',
        removedItemsLock: removed,
        placedItems: placed,
        inventory: ['铜钥匙', placed[2]],
    });
    assert.deepEqual(normalized.removedItemsLock, removed.slice(1));
    assert.deepEqual(normalizeCharacterItems({ placedItems: [placed[2]] }).removedItemsLock, [placed[2]]);
    assert.deepEqual(normalized.placedItems, [
        '浸湿的深色锦褥：床尾脚踏处，被掀卷推下床尾',
        '染污软亚麻布：床脚铜盆内，擦拭后随手掷入',
    ]);
    assert.deepEqual(normalized.inventory, ['铜钥匙']);
});

test('an undressing mention cannot move unrelated objects or accessories into the outfit', () => {
    const placedItems = ['毛巾：与已脱下的外套一起放在椅子上', '领带夹：已摘下放在盒中', '备用外套：与已脱下的衬衫一起叠放'];
    const info = { wear: '白衬衫、黑裤', placedItems };
    const normalized = normalizeCharacterItems(info);
    assert.deepEqual(normalized.removedItemsLock, []);
    assert.deepEqual(normalized.placedItems, placedItems);
    const changed = mergeStateLedger({ characters: { 阿斯塔: { ...info, ...normalized } } },
        { characters: { 阿斯塔: { wear: '蓝色浴袍' } } }, 2);
    assert.deepEqual(changed.characters.阿斯塔.placedItems, placedItems);
});

test('unpierced pearls and wool-lined coats keep their distinct identities', () => {
    const inventory = ['珍珠（未穿孔的白色海水珠）', '珍珠（未穿孔的黑色淡水珠）'];
    const removedItemsLock = ['内衬羊毛的大衣：已脱下放在椅背', '羊毛的大衣：已脱下挂在门后'];
    const normalized = normalizeCharacterItems({ inventory, removedItemsLock });
    assert.deepEqual(normalized.inventory, inventory);
    assert.deepEqual(normalized.removedItemsLock, removedItemsLock);
    assert.notEqual(ledgerItemIdentity('未穿孔珍珠'), ledgerItemIdentity('孔珍珠'));
});

test('material differences survive cross-list matching and consecutive loads', () => {
    const memory = createEmptyMemoryData();
    memory.stateLedger.characters.阿斯塔 = { wear: '围巾：羊绒、白色衬衫',
        placedItems: ['围巾：真丝，已脱下放在椅背', '衬衫：已脱下放在椅子上', '围巾：羊绒'] };
    normalizeMemoryData(memory);
    const once = structuredClone(memory.stateLedger);
    const info = once.characters.阿斯塔;
    assert.equal(info.wear, '围巾：羊绒、白色衬衫');
    assert.deepEqual(info.removedItemsLock, ['围巾：真丝，已脱下放在椅背']);
    assert.deepEqual(info.placedItems, ['衬衫：已脱下放在椅子上']);
    normalizeMemoryData(memory);
    assert.deepEqual(memory.stateLedger, once);
});

test('inferred removed clothes keep the latest known placement, without displacing an explicit lock', () => {
    const placedItems = ['黑色外套：已脱下放在卧室椅背', '黑色外套：搭在门口衣架上'];
    const normalized = normalizeCharacterItems({ placedItems });
    assert.deepEqual(normalized.removedItemsLock, [placedItems[1]]);
    assert.deepEqual(normalized.placedItems, []);
    const removedItemsLock = ['黑色外套：已由阿斯塔收好'];
    assert.deepEqual(normalizeCharacterItems({ placedItems, removedItemsLock }).removedItemsLock, removedItemsLock);
});

test('parenthesized garment names retain colon materials through first load, removal and exact re-wear', () => {
    const worn = '围巾（红色）：羊绒';
    const silk = '围巾（红色）：真丝，已摘下放在椅背';
    const blue = '围巾（蓝色）：羊绒，已摘下放在盒中';
    const darkRed = '围巾（深红色）：羊绒，已摘下放在盒中';
    assert.notEqual(ledgerItemIdentity(worn), ledgerItemIdentity(silk));
    assert.notEqual(ledgerItemIdentity(worn), ledgerItemIdentity(blue));
    assert.notEqual(ledgerItemIdentity(worn), ledgerItemIdentity(darkRed));
    for (const equivalent of ['围巾（红色，羊绒）', '围巾（羊绒）（红色）', '围巾：红色，羊绒，戴在颈上']) {
        assert.equal(ledgerItemIdentity(equivalent), ledgerItemIdentity(worn));
    }

    const memory = createEmptyMemoryData();
    memory.stateLedger.characters.林舟 = { wear: '白衬衫、' + worn, removedItemsLock: [silk, blue, darkRed],
        inventory: ['围巾（红色，羊绒）：戴在颈上', '铜钥匙'], placedItems: [silk, blue, darkRed] };
    normalizeMemoryData(memory);
    const once = structuredClone(memory);
    const info = memory.stateLedger.characters.林舟;
    assert.equal(info.wear, '白衬衫、' + worn);
    assert.deepEqual(info.removedItemsLock, [silk, blue, darkRed]);
    assert.deepEqual(info.inventory, ['铜钥匙']);
    assert.deepEqual(info.placedItems, []);
    normalizeMemoryData(memory);
    assert.deepEqual(memory, once);

    const nextWear = '白衬衫、围巾（红色）：真丝';
    const updates = [
        mergeStateLedger(memory.stateLedger, { characters: { 林舟: { wear: nextWear } } }, 1),
        applyStateChanges(memory.stateLedger, { version: 1, baseRound: 0, changes: { characters: { 林舟: { wear: nextWear } } } }, 1),
    ];
    for (const ledger of updates) {
        assert.equal(ledger.characters.林舟.wear, nextWear);
        assert.deepEqual(ledger.characters.林舟.removedItemsLock, [blue, darkRed]);
    }
    const stripped = applyStateChanges({ characters: { 林舟: { wear: worn + '、围巾（红色）：真丝' } } },
        { version: 1, baseRound: 0, changes: { characters: { 林舟: { removedItemsLockAdd: [silk] } } } }, 1);
    assert.equal(stripped.characters.林舟.wear, worn);
});

test('garment colon materials preserve color and numbered differences without merging unrelated objects', () => {
    const distinct = ['外套：黑色皮革', '外套：棕色皮革', '围巾：棉质', '围巾：涤纶',
        '衬衫（编号1）：纯棉', '衬衫（编号2）：纯棉', '衬衫（编号1）：亚麻'];
    assert.equal(new Set(distinct.map(ledgerItemIdentity)).size, distinct.length);
    const objects = ['外披白色围巾的钥匙', '白色围巾的钥匙', '内搭衬衫图样徽章', '衬衫图样徽章',
        '珍珠（未穿孔的白色海水珠）', '珍珠（未穿孔的黑色淡水珠）'];
    const removedItemsLock = ['内衬羊毛的大衣：已脱下', '羊毛的大衣：已脱下',
        '内衬羊毛大衣：已脱下', '羊毛大衣：已脱下', '内衬（羊毛）大衣：已脱下'];
    const normalized = normalizeCharacterItems({ inventory: [...distinct, ...objects], removedItemsLock });
    assert.deepEqual(normalized.inventory, [...distinct, ...objects]);
    assert.deepEqual(normalized.removedItemsLock, removedItemsLock);
});

test('short garment and scarf layering prefixes deduplicate worn items and removed locks on first load', () => {
    for (const [layered, bare] of [['内搭衬衫', '衬衫'], ['内穿亵裤', '亵裤'], ['内搭的衬衫', '衬衫'],
        ['外披围巾', '围巾'], ['外披白色围巾', '白色围巾'], ['内搭衬衫（编号1，红色）', '衬衫（编号1，红色）']]) {
        assert.equal(ledgerItemIdentity(layered), ledgerItemIdentity(bare));
        for (const [wear, duplicate] of [[layered, bare], [bare, layered]]) {
            const memory = createEmptyMemoryData();
            memory.stateLedger.characters.林舟 = { wear, inventory: [duplicate, '铜钥匙'], placedItems: [duplicate + '：穿在身上'] };
            normalizeMemoryData(memory);
            const once = structuredClone(memory);
            assert.equal(memory.stateLedger.characters.林舟.wear, wear);
            assert.deepEqual(memory.stateLedger.characters.林舟.inventory, ['铜钥匙']);
            assert.deepEqual(memory.stateLedger.characters.林舟.placedItems, []);
            assert.deepEqual(memory.stateLedger.characters.林舟.removedItemsLock, []);
            normalizeMemoryData(memory);
            assert.deepEqual(memory, once);
        }
        const latest = bare + '：已脱下放在床尾';
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters.林舟 = { wear: '赤裸',
            removedItemsLock: [layered + '：已脱下放在椅背', latest], placedItems: [layered + '：当前未穿'] };
        normalizeMemoryData(memory);
        assert.deepEqual(memory.stateLedger.characters.林舟.removedItemsLock, [latest]);
        assert.deepEqual(memory.stateLedger.characters.林舟.placedItems, []);
    }
});

test('first legacy load deduplicates worn items after migrating bodily notes and remains idempotent', () => {
    for (const field of ['inventory', 'placedItems']) {
        const memory = createEmptyMemoryData();
        memory.stateLedger.characters.林舟 = { wear: '白衬衫（胸口有红痕）', inventory: ['铜钥匙'], placedItems: ['黄铜提灯'] };
        memory.stateLedger.characters.林舟[field].push('白衬衫');
        const source = structuredClone(memory);
        const loaded = normalizeMemoryData(JSON.parse(JSON.stringify(memory)));
        assert.deepEqual(memory, source);
        const info = loaded.stateLedger.characters.林舟;
        assert.equal(info.wear, '白衬衫');
        assert.equal(info.bodyStatus, '胸口有红痕');
        assert.deepEqual(info.inventory, ['铜钥匙']);
        assert.deepEqual(info.placedItems, ['黄铜提灯']);
        assert.deepEqual(info.removedItemsLock, []);
        const once = structuredClone(loaded);
        normalizeMemoryData(loaded);
        assert.deepEqual(loaded, once);
        assert.deepEqual(normalizeMemoryData(JSON.parse(JSON.stringify(loaded))), once);
    }
});

test('host background context injects bounded persona, card and activated world info while honoring setting and conflict guard', async t => {
    const { collectHostBackgroundContext, recordActivatedWorldInfo, clearActivatedWorldInfo } = await import('../host-context.js');
    const { buildStateUpdateInstruction } = await import('../state-protocol.js');
    clearActivatedWorldInfo();
    const ctx = {
        name1: '维安诺',
        name2: '阿斯塔',
        characterId: 0,
        characters: [{
            name: '阿斯塔',
            description: '{{user}}与{{char}}均为男性神职人员。初始穿着：黑袍。',
            personality: '克制而敏锐',
            scenario: '圣伊莱尔大修道院',
        }],
        powerUserSettings: { persona_description: '{{user}}是男性异端审判官，{{char}}称其为大人。' },
    };
    recordActivatedWorldInfo('scope-1', [
        { uid: '1', key: ['大修道院', '告解室'], comment: '专属告解室', content: '中央大教堂内的私密告解室，平时禁止外人入内。' },
        { uid: '2', key: ['港口码头'], comment: '无关条目', content: '遥远港口的货物清单。' },
        { uid: '3', disable: true, key: ['告解室'], content: '已禁用条目不应注入。' },
    ]);
    recordActivatedWorldInfo('other-scope', [
        { uid: '9', key: ['告解室'], content: '其他聊天的条目不应串入。' },
    ]);

    const contextText = collectHostBackgroundContext(ctx, { includeHostContext: true }, {
        scopeKey: 'scope-1',
        dialogueText: '维安诺与阿斯塔走进专属告解室。',
    });
    assert.match(contextText, /维安诺是男性异端审判官/);
    assert.match(contextText, /均为男性神职人员/);
    assert.match(contextText, /专属告解室/);
    assert.doesNotMatch(contextText, /遥远港口|已禁用条目|其他聊天的条目/);
    assert.equal(collectHostBackgroundContext(ctx, { includeHostContext: false }, { scopeKey: 'scope-1', dialogueText: '专属告解室' }), '');

    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requests.push(JSON.parse(options.body).messages);
        const content = requests.length === 1
            ? {
                l0_summary: '维安诺与阿斯塔在告解室交谈。',
                keywords: ['告解室'],
                stateLedger: {
                    characters: {
                        维安诺: { location: '专属告解室', importance: 'core', importanceReason: '用户角色入场' },
                        阿斯塔: { location: '专属告解室', addressing: '阿斯塔称维安诺「大人」', addressingEvidence: '阿斯塔道：「大人。」' },
                    },
                },
            }
            : {
                version: 1,
                baseRound: 1,
                changes: { characters: { 维安诺: { removedItemsLockAdd: ['黑色外套：搭在门边'] } } },
            };
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
    });
    const memory = createEmptyMemoryData();
    await summarizeSingleTurn(SETTINGS, memory, {
        roundNumber: 1,
        startMessageId: 0,
        endMessageId: 1,
        userName: '维安诺',
        charName: '阿斯塔',
        dialogueText: '【维安诺】：我推门走进专属告解室。\n【阿斯塔】：他低声道：「大人。」',
        hostContext: contextText,
        shouldCommit: () => true,
    });
    assert.equal(requests.length, 1);
    const [systemMsg, userMsg] = requests[0];
    assert.match(systemMsg.content, /实际参与并有持续作用的玩家角色也要收录/);
    assert.match(systemMsg.content, /纯旁白、系统、导演、场外观察者不建档/);
    assert.match(systemMsg.content, /禁止写出“称主角为……”/);
    assert.match(systemMsg.content, /严格依照背景设定或剧情原文明示的性别/);
    assert.match(userMsg.content, /维安诺是男性异端审判官/);
    assert.match(userMsg.content, /一律以账本和剧情原文为准/);
    assert.match(buildStateUpdateInstruction(1), /实际参与并有持续作用的玩家角色也要收录/);
    assert.match(buildStateUpdateInstruction(1), /严禁使用“主角”“玩家”“对方”“他\/她”/);

    await extractStateChanges(SETTINGS, memory.stateLedger, {
        roundNumber: 2,
        dialogueText: '维安诺脱下外套。',
        hostContext: contextText,
    }, { baseRound: 1 });
    assert.equal(requests.length, 2);
    assert.match(requests[1][1].content, /维安诺是男性异端审判官/);
    assert.match(requests[1][1].content, /不得用设定里的初始穿着/);
    clearActivatedWorldInfo();
});
