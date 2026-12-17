import test from 'node:test';
import assert from 'node:assert/strict';
import { selectLexicalArchiveCandidates } from '../archive-retrieval-index.js';
import { extractBigramsAndTokens } from '../raw-vectors.js';

const entry = (text, keywords = []) => ({ level: 0, text, keywords });
const ids = matches => [...matches].map(item => item.id).sort();

test('ephemeral postings match current L0 text and keywords after in-place edits', () => {
    const old = { id: 'a', ...entry('守卫把铜钥匙留在渡口。') };
    const other = { id: 'b', ...entry('城门已经关闭。') };
    const archive = [old, other];
    const query = text => selectLexicalArchiveCandidates(archive, extractBigramsAndTokens(text));
    assert.deepEqual(ids(query('铜钥匙')), ['a']);
    old.text = '守卫把铜印交给旅人。';
    old.keywords = ['北城银印'];
    assert.deepEqual(ids(query('铜钥匙')), []);
    assert.deepEqual(ids(query('北城银印')), ['a']);
});

test('postings omit deleted and replaced records, preserve stable ordering semantics and do not mutate sources', () => {
    const first = { id: 'a', ...entry('沈舟找到密信。') };
    const second = { id: 'b', ...entry('沈舟读完密信。') };
    const archive = [first, second];
    const terms = extractBigramsAndTokens('密信');
    assert.deepEqual(ids(selectLexicalArchiveCandidates(archive, terms)), ['a', 'b']);
    archive.splice(0, 1, { id: 'c', ...entry('沈舟找到铜印。') });
    assert.deepEqual(ids(selectLexicalArchiveCandidates(archive, terms)), ['b']);
    archive.splice(0, 1);
    assert.deepEqual(ids(selectLexicalArchiveCandidates(archive, terms)), ['b']);
    assert.deepEqual(archive.map(item => item.id), ['b']);
});

test('an empty or unrelated query returns no postings candidates', () => {
    const archive = [{ id: 'a', ...entry('沈舟找到密信。') }];
    assert.equal(selectLexicalArchiveCandidates(archive, new Set()).size, 0);
    assert.deepEqual(ids(selectLexicalArchiveCandidates(archive, extractBigramsAndTokens('北城商会'))), []);
});
