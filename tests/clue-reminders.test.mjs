import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyMemoryData, DEFAULT_SETTINGS, recordStateLedger, rollbackLiveState } from '../memory-engine.js';
import { buildChatHistoryReplacement } from '../history-builder.js';
import { createMemoryBackup, parseMemoryBackup } from '../memory-backup.js';

const clue = (trigger, fields = {}) => ({ kind: 'clue', name: '木匣', topic: '封条', status: 'active',
    state: '木匣待核验', evidence: '木匣须等到第3天，沈舟在客栈带上玉佩，查清旧信后才可核验。',
    tags: ['朱漆'], people: ['沈舟'], places: ['客栈'], visibility: 'public', ...(trigger && { trigger }), ...fields });
const turn = n => ({ roundNumber: n, roundRange: String(n), startMessageId: 2*n-2, endMessageId: 2*n-1 });
const ledger = (time, fields = {}) => ({ time, characters: {
    阿青: { present: true, location: '客栈' },
    阿舟: { present: true, location: '客栈', canonicalName: '沈舟', inventory: ['玉佩：随身'], ...fields },
}, todosAndPromises: [] });

function story(notes, live = true) {
    const memory = createEmptyMemoryData();
    const lines = [];
    const write = (time, fields, extra) => {
        const n = lines.length / 2 + 1, state = ledger(time, fields);
        const narrativeNotes = extra ?? (n === 1 ? notes : []);
        const entry = { id: 'L0_' + n, level: 0, ...turn(n), narrativeNotes, text: '雨落在窗前。' };
        if (live) assert.ok(recordStateLedger(memory, turn(n), state));
        else {
            entry.postStateSnapshot = state;
            memory.lastProcessedMessageId = entry.endMessageId;
            memory.lastProcessedRound = n;
            memory.stateLedger = state;
        }
        memory.archivePool.push(entry);
        lines.push('坐下。', narrativeNotes.map(note => note.evidence).join('') || entry.text);
    };
    const view = (query = '继续。', { through = lines.length, data = memory, settings, ...options } = {}) => {
        const chat = [...lines.slice(0, through), query].map((mes, i) => ({ mes, is_user: i % 2 === 0 }));
        const plan = buildChatHistoryReplacement(data, chat, chat, { ...DEFAULT_SETTINGS, autoHideOldMessages: false,
            sceneMemory: true, narrativeMemory: true, ...settings }, [], '阿青', { generationType: 'normal', ...options });
        return plan.injections.filter(item => item.kind === 'narrative' && item.text.includes('【伏笔')).map(item => item.text).join('\n');
    };
    return { memory, lines, write, view };
}

for (const live of [false, true]) {
    test('时间先到，同行者带回物品时才开始计时，重复预览与历史截止只读 · ' + live, () => {
        const { memory, write, view } = story([clue({ notBefore: '第3天', people: ['沈舟'], items: ['玉佩'], places: ['客栈'] })], live);
        write('第1天'); write('第3天', { present: false }); write('第4天', { inventory: [] });
        assert.equal(view('木匣呢？'), '');
        write('第5天');
        const before = structuredClone(memory), first = view();
        assert.match(first, /不强推、不预设结果.*木匣/);
        assert.equal(view(), first);
        assert.deepEqual(memory, before);
        write('第5天'); write('第7天');
        assert.equal(view(), '');
        assert.equal(view('看看封条。'), first);
        assert.equal(view('朱漆呢？'), first);
        write('第8天');
        assert.equal(view(), first);
        assert.equal(view('继续。', { through: 8 }), first);
        assert.equal(view('继续。', { through: 10 }), '');
        write('第8天');
        assert.equal(view(), '');
        write('第9天', {}, [clue(null, { status: 'resolved', state: '木匣已开启', evidence: '木匣已开启。' })]);
        write('第20天');
        assert.equal(view('木匣。'), '');
        assert.equal(view(), '');
    });
    test('非时间伏笔不按轮数刷屏，选择间隔或仅首次，跳时不补发 · ' + live, () => {
        const { write, view } = story([clue({ items: ['玉佩'] })], live);
        write('第1天');
        assert.match(view(), /木匣/);
        for (let i = 0; i < 12; i++) { write('第1天'); assert.equal(view(), ''); }
        write('第2天');
        assert.equal(view(), '');
        assert.match(view('继续。', { settings: { clueReminderDays: 1 } }), /木匣/);
        write('第30天');
        assert.equal(view().match(/【伏笔/g)?.length, 1);
        assert.equal(view('继续。', { settings: { clueReminderDays: 0 } }), '');
        assert.match(view('木匣', { settings: { clueReminderDays: 0 } }), /木匣/);
        write('第31天');
        assert.equal(view(), '');
    });
}

test('只有前置事项的伏笔，解决前后和重新打开按有效历史重算', () => {
    const ref = { kind: 'clue', name: '旧信', topic: '出处' };
    const prior = status => clue(null, { ...ref, status, state: '旧信出处待查', evidence: '旧信出处待查。' });
    const { write, view } = story([clue({ resolved: [ref] }), prior('active')]);
    write('第1天'); assert.equal(view('木匣'), '');
    write('第2天', {}, [prior('resolved')]); assert.match(view(), /木匣/);
    write('第3天'); assert.equal(view(), '');
    write('第5天', {}, [prior('active')]); assert.equal(view('木匣'), '');
    write('第6天', {}, [prior('resolved')]); assert.match(view(), /木匣/);
});

test('同一时点最多一项轻提示，主动询问优先，私密、未获知与安静模式不自动提醒', () => {
    const notes = ['木匣', '密匣', '银匣'].map(name => clue({ items: ['玉佩'] }, { name, evidence: name + '须带上玉佩。' }));
    const { write, view } = story([...notes, clue({ items: ['玉佩'] }, { name: '暗格', visibility: 'private' }),
        clue({ items: ['玉佩'] }, { name: '缎带', evidence: '第7天缎带须带上玉佩。', knownAt: '第7天' })]);
    write('第1天');
    assert.equal(view().match(/【伏笔/g)?.length, 1);
    for (const type of ['quiet', 'impersonate']) assert.equal(view('继续。', { generationType: type }), '');
    assert.doesNotMatch(view('银匣呢？'), /木匣|密匣|暗格|缎带/);
    assert.equal(view('木匣和银匣。').match(/【伏笔/g)?.length, 2);
    assert.doesNotMatch(view('暗格、缎带。'), /暗格|缎带/);
    assert.equal(view('继续。', { settings: { narrativeMemory: false } }), '');
    assert.equal(view('继续。', { settings: { sceneMemory: false } }), '');
});

test('同一地点多次经过、倒退、跨历法均不绕过间隔，回滚只按当前分支计算', () => {
    const { write, view, memory, lines } = story([clue({ notBefore: '第3天' })]);
    write('第1天'); write('第3天');
    assert.match(view(), /木匣/);
    for (const time of ['第2天', '第4天', '冬至', '2026-12-26', '第5天']) {
        write(time); assert.equal(view(), '');
    }
    write('第6天');
    assert.match(view(), /木匣/);
    assert.ok(rollbackLiveState(memory, 4));
    memory.archivePool.splice(2);
    lines.splice(4);
    write('第6天');
    assert.match(view(), /木匣/);
    const restored = parseMemoryBackup(JSON.stringify(createMemoryBackup(memory, 'clue')), 'clue').memory;
    assert.equal(view('继续。', { data: restored }), view());
});

test('缺失日期只提醒一次，真正询问仍需有资格且满足条件', () => {
    const { write, view } = story([clue({ people: ['沈舟'] })]);
    write('冬日'); assert.match(view(), /木匣/);
    write('冬日'); assert.equal(view(), '');
    write('第1天'); assert.equal(view(), '');
    assert.match(view('木匣'), /木匣/);
    write('第5天', { present: false }); assert.equal(view('木匣'), '');
    write('第9天', {}, [clue(null, { visibility: 'private' })]);
    assert.equal(view('木匣'), '');
});

test('同日到期的两项在下个间隔轮换，重复的 L0 快照不抢占逐轮状态', () => {
    const notes = ['木匣', '密匣'].map(name => clue({ notBefore: '第3天' }, { name, evidence: name + '须等到第3天。' }));
    const { write, view, memory } = story(notes);
    write('第1天'); write('第2天'); write('第3天');
    memory.archivePool[1].postStateSnapshot = ledger('第9天');
    const first = view();
    assert.match(first, /木匣/);
    write('第6天'); assert.match(view(), /密匣/);
    write('第9天'); assert.equal(view(), first);
});

test('跨年、闰日和时分阈值用同一种剧情历法，条件不满足时不能仅凭间隔提前提示', () => {
    const note = clue({ notBefore: '2024-02-29 14:00', items: ['玉佩'] },
        { evidence: '木匣须等到2024-02-29 14:00带上玉佩才可核验。' });
    const { write, view } = story([note]);
    write('2024-02-28'); write('2024-02-29 13:59');
    assert.equal(view(), '');
    write('2024-02-29 14:00'); assert.match(view(), /木匣/);
    write('2024-03-01'); assert.equal(view(), '');
    write('2024-03-03', { present: false }); assert.equal(view('木匣'), '');
    write('2024-03-04'); assert.match(view(), /木匣/);
    write('2025-01-01'); assert.match(view(), /木匣/);
});
