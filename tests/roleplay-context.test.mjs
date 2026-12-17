import test from 'node:test';
import assert from 'node:assert/strict';
import { hostRoleplayNames } from '../roleplay-context.js';

const characters = [{ name: ' 沈舟 ', avatar: 'shen.png' }, { name: '阿绫', avatar: 'ling.png' },
    { data: { name: '林峰' }, avatar: 'lin.png' }];
const group = (extra = {}) => ({ id: 0, members: ['shen.png', 'ling.png'], disabled_members: [], ...extra });

test('single-chat roleplay authorization uses only the active host card, including character id zero', () => {
    const context = { characters, characterId: 0, query: '阿绫和林峰说话', name2: '阿绫' };
    const before = structuredClone(context);
    assert.deepEqual(hostRoleplayNames(context), ['沈舟']);
    assert.deepEqual(context, before);
    assert.deepEqual(hostRoleplayNames({ characters, characterId: 2 }), ['林峰']);
    assert.deepEqual(hostRoleplayNames({ ...context, characterId: 1, groupId: null }), ['阿绫']);
    assert.deepEqual(hostRoleplayNames({ ...context, groupId: '' }), ['沈舟']);
});

test('group authorization requires the current enabled member and handles numeric group id zero', () => {
    for (const groupId of [0, '0']) {
        const context = { characters, characterId: 0, groupId, groups: [group()], query: '提到阿绫' };
        assert.deepEqual(hostRoleplayNames(context), ['沈舟']);
        assert.deepEqual(hostRoleplayNames({ ...context, groups: [group({ disabled_members: ['shen.png'] })] }), []);
        assert.deepEqual(hostRoleplayNames({ ...context, groups: [group({ members: ['ling.png'] })] }), []);
        assert.deepEqual(hostRoleplayNames({ ...context, groups: [] }), []);
        assert.deepEqual(hostRoleplayNames({ ...context, characterId: 2 }), []);
    }
    assert.deepEqual(hostRoleplayNames({ characters, characterId: 1, groupId: 'party', groups: [
        group({ id: 'party', disabled_members: ['shen.png'] }),
    ] }), ['阿绫']);
});

test('impersonation, missing cards and arbitrary mentioned people never grant additional viewpoints', () => {
    const context = { characters, characterId: 0, groupId: 0, groups: [group()],
        roleplayNames: ['阿绫'], query: '阿绫', chat: [{ name: '阿绫' }] };
    assert.deepEqual(hostRoleplayNames(context, 'impersonate'), []);
    for (const missing of [{}, { characters, query: '沈舟' }, { ...context, characterId: -1 },
        { ...context, characterId: 99 }, { ...context, characterId: null }, { ...context, characters: [] },
        { ...context, characters: [{ name: '沈舟' }] },
        { characters: [{ name: '   ' }], characterId: 0 }]) {
        assert.deepEqual(hostRoleplayNames(missing), []);
    }
});
