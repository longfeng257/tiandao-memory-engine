import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceView, containsEvidence, containsPublicEvidence, publicEvidenceText } from '../evidence-view.js';
import { normalizeRelationNotes } from '../relationship-memory.js';
import { normalizePlaceNotes } from '../place-memory.js';
import { normalizeNarrativeNotes } from '../narrative-memory.js';
import { normalizeWorldNotes } from '../world-story.js';

test('public evidence view removes private, reasoning and machine-state fragments without mutating source', () => {
    const source = '公开：沈舟抵达北城。<private>阿绫私下收到密信。</private><think>沈舟其实是假身份。</think><reasoning>秘密推断。</reasoning><suwei_state>{"version":1}</suwei_state>';
    const view = buildEvidenceView(source);
    assert.equal(view.publicText, '公开：沈舟抵达北城。');
    assert.ok(view.text.includes('阿绫私下收到密信。'));
    assert.ok(view.text.includes('沈舟其实是假身份。'));
    assert.ok(!view.text.includes('"version"'));
    assert.equal(source.includes('<private>'), true);
});

test('public evidence must be contained by one source and never assembled across separate messages', () => {
    const sources = ['沈舟在北城。', '阿绫收到密信。'];
    assert.equal(containsEvidence(sources, '沈舟在北城。阿绫收到密信。'), false);
    assert.equal(containsPublicEvidence(sources, '阿绫收到密信。'), true);
});

test('public verification rejects quotations available only in hidden fragments', () => {
    const source = '公开：渡口仍开。<private>渡口已经封闭。</private><think>准备撒谎。</think>';
    assert.equal(containsEvidence(source, '渡口已经封闭。'), true);
    assert.equal(containsPublicEvidence(source, '渡口已经封闭。'), false);
    assert.equal(containsPublicEvidence(source, '渡口仍开。'), true);
});

test('configured host content selection and excluded tags apply before evidence verification', () => {
    const source = '<story>白鹭商会到达渡口。</story><aside>不可公开的旁白。</aside>';
    const options = { targetContentTags: 'story', customStripTags: 'aside' };
    assert.equal(publicEvidenceText(source, options), '白鹭商会到达渡口。');
    assert.equal(containsPublicEvidence(source, '白鹭商会到达渡口。', options), true);
    assert.equal(containsPublicEvidence(source, '不可公开的旁白。', options), false);
});

test('an unterminated hidden block fails closed through the end of the source', () => {
    assert.equal(publicEvidenceText('公开句。<private>后续密文。'), '公开句。');
});

test('public relationship and place records cannot be attested by private-only quotations', () => {
    const source = '公开：阿绫在集市对沈舟说“我信你”。<private>阿绫背地里认定沈舟是卧底。</private>';
    const relation = { from: '阿绫', to: '沈舟', kind: 'attitude', topic: '信任', state: '信任', status: 'active',
        visibility: 'public', knownBy: ['阿绫'], evidence: '阿绫背地里认定沈舟是卧底。' };
    assert.deepEqual(normalizeRelationNotes([relation], { sourceText: source, fromModel: true,
        characters: { 阿绫: {}, 沈舟: {} } }), []);
    assert.equal(normalizeRelationNotes([{ ...relation, evidence: '阿绫在集市对沈舟说“我信你”。' }], {
        sourceText: source, fromModel: true, characters: { 阿绫: {}, 沈舟: {} },
    }).length, 1);

    const place = { name: '北城', region: '', aliases: [], kind: 'event', people: ['沈舟'], thread: '',
        evidence: '北城已经封闭。', visibility: 'public' };
    assert.deepEqual(normalizePlaceNotes([place], { sourceText: '公开：北城仍开放。<private>北城已经封闭。</private>' }), []);
});

test('public narrative state and world evidence must be supported by public source text', () => {
    const source = '公开：沈舟抵达北城。<private>沈舟在暗处找到密信。</private>';
    const narrative = { kind: 'clue', name: '密信', topic: '内容', state: '沈舟找到密信', status: 'active',
        people: ['沈舟'], places: [], tags: [], evidence: '沈舟在暗处找到密信。', visibility: 'public' };
    assert.deepEqual(normalizeNarrativeNotes([narrative], { sourceText: source }), []);
    assert.deepEqual(normalizeNarrativeNotes([{ ...narrative, name: '北城', topic: '到达', state: '北城里藏着太子',
        evidence: '沈舟抵达北城。' }], { sourceText: source }), []);

    const world = { actor: '沈舟', thread: '修船', activity: '封闭渡口', location: '北城', time: '第3天',
        stage: 'active', kind: 'observed', impact: 'routine', visibility: 'observable', observable: '北城已经封闭',
        evidence: '北城已经封闭。' };
    assert.deepEqual(normalizeWorldNotes([world], { sourceText: '公开：北城仍开放。<private>北城已经封闭。</private>',
        characters: { 沈舟: { present: false } }, storyTime: '第3天', mode: 'review', fromModel: true }), []);
});
