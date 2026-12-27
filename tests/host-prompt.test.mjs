import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadHostPromptProcessor, createPromptTextReader, preparePromptHistory, isSubstantiveStoryText } from '../host-prompt.js';

const roles = { USER_INPUT: 1, AI_OUTPUT: 2 };
test('image-only reply markup is not treated as narrative while mixed prose remains usable', () => {
    assert.equal(isSubstantiveStoryText(''), false);
    assert.equal(isSubstantiveStoryText('<img src="/generated.png">'), false);
    assert.equal(isSubstantiveStoryText('![generated](/generated.png)'), false);
    assert.equal(isSubstantiveStoryText('图片已生成：<img src="/generated.png">'), false);
    assert.equal(isSubstantiveStoryText('她把灯笼放到窗边。<img src="/generated.png">'), true);
    assert.equal(isSubstantiveStoryText('图像链接：https://example.invalid/a.png'), false);
    assert.equal(isSubstantiveStoryText('<generated-image src="/generated.png" />'), false);
    assert.equal(isSubstantiveStoryText('![generated][image-1]\n\n[image-1]: /generated.png'), false);
    assert.equal(isSubstantiveStoryText('{"type":"image_generation","url":"/generated.png"}'), false);
    assert.equal(isSubstantiveStoryText('{"type":"image_generation","url":"/generated.png"}\n她把灯笼放到窗边。'), true);
    assert.equal(isSubstantiveStoryText('图片已生成：https://cdn.example.invalid/render.png'), false);
    assert.equal(isSubstantiveStoryText('https://example.invalid/story-note'), true);
});

test('preview applies native prompt regex per role/depth to copies only', async () => {
    const calls = [];
    const process = await loadHostPromptProcessor({ regex_placement: roles,
        getRegexedString(text, placement, options) {
            calls.push({ placement, ...options });
            return text.replace(/<options>[\s\S]*?<\/options>/g, '');
        },
    });
    const chat = [
        { is_user: true, mes: '玩家正文<options>用户选项</options>' },
        { is_system: true, mes: '隐藏', is_user: false },
        { is_user: false, mes: '角色正文<options>秘密选项</options>', extra: { media: ['fixture'] } },
    ];
    const before = JSON.stringify(chat);
    const core = preparePromptHistory(chat, process);
    assert.deepEqual(core.map(item => item.mes), ['玩家正文', '角色正文']);
    assert.deepEqual(calls, [{ placement: 1, isPrompt: true, depth: 1 }, { placement: 2, isPrompt: true, depth: 0 }]);
    assert.equal(JSON.stringify(chat), before);
    assert.equal(core[1].extra, chat[2].extra);
    calls.length = 0;
    preparePromptHistory(chat, process, 'continue');
    assert.deepEqual(calls.map(item => item.depth), [0, -1]);
    calls.length = 0;
    assert.equal(preparePromptHistory(chat, process, 'swipe').length, 1);
    assert.equal(calls[0].depth, 0);
});

test('summary preprocessing includes opening messages and retains legacy hidden depth', () => {
    const chat = [
        { mes: '开场<options>不要发送</options>', is_user: false },
        { mes: '提问', is_user: true },
        { mes: '回答', is_user: false, is_system: true, extra: { tiandao_hidden: true } },
        { mes: '追问', is_user: true },
    ];
    const calls = [];
    const read = createPromptTextReader(chat, (text, message, depth) => {
        calls.push(depth); return text.replace(/<options>.*?<\/options>/g, '');
    });
    assert.equal(read(0), '开场'); assert.equal(read(2), '回答');
    assert.deepEqual(calls, [2, 1]);
});

test('a retained reader rechecks depth filters after a round is appended during pending work', async () => {
    const depths = [];
    const processText = await loadHostPromptProcessor({ regex_placement: roles,
        getRegexedString(text, placement, options) {
            assert.equal(options.isPrompt, true);
            depths.push(options.depth);
            return options.depth >= 2 ? text.replace(/<aside>[\s\S]*?<\/aside>/g, '') : text;
        },
    });
    const chat = [
        { is_user: true, mes: '旧问题<aside>用户旁白</aside>' },
        { is_user: false, mes: '旧回答<aside>角色旁白</aside>' },
    ];
    const read = createPromptTextReader(chat, processText);
    const before = [read(0), read(1)];
    assert.deepEqual(before, chat.map(message => message.mes));
    let resolveEmbedding;
    const pendingEmbedding = new Promise(resolve => { resolveEmbedding = resolve; });
    const commitTexts = pendingEmbedding.then(() => [read(0), read(1)]);
    chat.push({ is_user: true, mes: '新问题' }, { is_user: false, mes: '新回答' });
    resolveEmbedding();
    const after = await commitTexts;
    assert.deepEqual(after, ['旧问题', '旧回答']);
    assert.notDeepEqual(after, before);
    assert.deepEqual(depths, [1, 0, 3, 2]);
    chat.splice(2);
    assert.deepEqual([read(0), read(1)], before);
    assert.deepEqual(depths, [1, 0, 3, 2, 1, 0]);
});

test('a retained reader refreshes in-place native and legacy hidden visibility', () => {
    const chat = [
        { is_user: true, mes: 'question' },
        { is_user: false, is_system: true, mes: 'legacy', extra: { tiandao_hidden: true } },
        { is_user: false, is_system: true, mes: 'hidden' },
        { is_user: false, mes: 'answer' },
        { is_user: false, mes: 'latest' },
    ];
    const processText = (text, message, depth) => `${depth}:${text}`;
    const read = createPromptTextReader(chat, processText);
    const readHidden = createPromptTextReader(chat, processText, '', true);
    const texts = reader => chat.map((_, index) => reader(index));
    assert.deepEqual(texts(read), ['2:question', '2:legacy', '', '1:answer', '0:latest']);
    assert.deepEqual(texts(readHidden), ['2:question', '3:legacy', '2:hidden', '1:answer', '0:latest']);
    chat[4].is_system = true;
    assert.deepEqual(texts(read), ['1:question', '1:legacy', '', '0:answer', '']);
    assert.deepEqual(texts(readHidden), ['1:question', '3:legacy', '2:hidden', '0:answer', '0:latest']);
    chat[2].extra = { tiandao_hidden: true };
    assert.deepEqual(texts(read), ['1:question', '2:legacy', '1:hidden', '0:answer', '']);
    assert.deepEqual(texts(readHidden), ['1:question', '3:legacy', '2:hidden', '0:answer', '0:latest']);
    delete chat[2].extra.tiandao_hidden;
    assert.deepEqual(texts(read), ['1:question', '1:legacy', '', '0:answer', '']);
    chat[4].is_system = false;
    assert.deepEqual(texts(read), ['2:question', '2:legacy', '', '1:answer', '0:latest']);
});

test('a retained reader refreshes tool visibility while preserving disabled-tool fallback depth', () => {
    const chat = [
        { is_user: false, is_system: true, mes: 'legacy', extra: { tiandao_hidden: true } },
        { is_user: true, mes: 'question' },
        { is_user: false, is_system: true, mes: 'tool', extra: { tool_invocations: [] } },
        { is_user: false, mes: 'answer' },
    ];
    const processText = (text, message, depth) => `${depth}:${text}`;
    const read = createPromptTextReader(chat, processText);
    const readWithoutTools = createPromptTextReader(chat, processText, '', false, false);
    const texts = reader => chat.map((_, index) => reader(index));
    assert.deepEqual(texts(read), ['3:legacy', '2:question', '1:tool', '0:answer']);
    assert.deepEqual(texts(readWithoutTools), ['3:legacy', '1:question', '1:tool', '0:answer']);
    chat[2].extra.tool_invocations = {};
    assert.deepEqual(texts(read), ['2:legacy', '1:question', '', '0:answer']);
    assert.deepEqual(texts(readWithoutTools), ['2:legacy', '1:question', '', '0:answer']);
    chat[2].extra.tool_invocations = [];
    assert.deepEqual(texts(read), ['3:legacy', '2:question', '1:tool', '0:answer']);
    assert.deepEqual(texts(readWithoutTools), ['3:legacy', '1:question', '1:tool', '0:answer']);
    chat[2].is_user = true;
    assert.equal(read(2), '');
    assert.equal(readWithoutTools(2), '');
});

test('retained continue and swipe readers update depth and the discarded index', () => {
    for (const includeNativeHidden of [false, true]) {
        for (const [generationType, initial, appended, hidden] of [
            ['continue', ['0:question', '-1:answer'], ['2:question', '1:answer', '0:next', '-1:latest'],
                ['1:question', '0:answer', '-1:next']],
            ['swipe', ['0:question', ''], ['2:question', '1:answer', '0:next', ''],
                ['1:question', '0:answer', '']],
        ]) {
            const chat = [{ is_user: true, mes: 'question' }, { is_user: false, mes: 'answer' }];
            const read = createPromptTextReader(chat, (text, message, depth) => `${depth}:${text}`,
                generationType, includeNativeHidden);
            const texts = () => chat.map((_, index) => read(index));
            assert.deepEqual(texts(), initial);
            chat.push({ is_user: true, mes: 'next' }, { is_user: false, mes: 'latest' });
            assert.deepEqual(texts(), appended);
            chat[3].is_system = true;
            assert.deepEqual(texts(), [...hidden, includeNativeHidden ? '0:latest' : '']);
            chat[3].is_system = false;
            assert.deepEqual(texts(), appended);
        }
    }
});

test('a retained reader always processes edited and replaced message bodies', () => {
    const chat = [{ is_user: true, mes: 'question' }, { is_user: false, mes: 'answer' }];
    const read = createPromptTextReader(chat, (text, message, depth) =>
        `${depth}:${message.is_user ? 'user' : 'assistant'}:${text}`);
    assert.equal(read(0), '1:user:question');
    assert.equal(read(1), '0:assistant:answer');
    chat[1].mes = 'edited<suwei_state>{"version":1}</suwei_state>';
    assert.equal(read(1), '0:assistant:edited');
    chat[0] = { is_user: false, mes: 'replacement<suwei_state>{"version":1}</suwei_state>' };
    assert.equal(read(0), '1:assistant:replacement');
    chat[1].is_user = true;
    assert.equal(read(1), '0:user:edited<suwei_state>{"version":1}</suwei_state>');
});

const root = process.env.SILLYTAVERN_ROOT || fileURLToPath(new URL('../../../SillyTavern/', import.meta.url));
let nativeSource;
try { nativeSource = (await readFile(root + '/public/scripts/extensions/regex/engine.js', 'utf8')).replace(/\r\n/g, '\n'); }
catch (error) { if (!['ENOENT', 'EACCES'].includes(error.code)) throw error; }
test('actual host regex respects prompt-only/display-only, disabled and depth rules', { skip: !nativeSource }, async () => {
    const start = nativeSource.indexOf('export function getRegexedString(');
    assert.ok(start >= 0);
    const end = nativeSource.indexOf('\n}\n', start);
    const scripts = [
        { scriptName: 'preset prompt', promptOnly: true, placement: [2], find: /<options>.*?<\/options>/g, replacement: '' },
        { scriptName: 'display only', markdownOnly: true, placement: [2], find: /正文/g, replacement: '不应发生' },
        { scriptName: 'disabled', promptOnly: true, disabled: true, placement: [2], find: /正文/g, replacement: '不应发生' },
        { scriptName: 'old only', promptOnly: true, minDepth: 2, placement: [2], find: /旧/g, replacement: '过滤' },
    ];
    const scope = vm.createContext({ console: { ...console, debug() {} }, extension_settings: { disabledExtensions: [] },
        getRegexScripts: ({ allowedOnly }) => { assert.equal(allowedOnly, true); return scripts; },
        runRegexScript: (script, text) => script.disabled ? text : text.replace(script.find, script.replacement) });
    vm.runInContext(nativeSource.slice(start, end + 3).replace(/^export /, '') + '\nglobalThis.run = getRegexedString;', scope);
    const processText = await loadHostPromptProcessor({ getRegexedString: scope.run, regex_placement: roles });
    assert.equal(processText('正文旧<options>选项</options>', { is_user: false }, 0), '正文旧');
    assert.equal(processText('正文旧<options>选项</options>', { is_user: false }, 3), '正文过滤');
    assert.equal(processText('正文<options>用户选项保留</options>', { is_user: true }, 0), '正文<options>用户选项保留</options>');
    scope.extension_settings.disabledExtensions.push('regex');
    assert.equal(processText('正文<options>保留</options>', { is_user: false }, 0), '正文<options>保留</options>');
});

test('a source reader excludes the discarded swipe reply even when read directly', () => {
    const chat = [{ is_user: true, mes: '保留的问题' }, { is_user: false, mes: '被丢弃的回复' }];
    const read = createPromptTextReader(chat, text => text, 'swipe');
    assert.equal(read(0), '保留的问题');
    assert.equal(read(1), '');
});


test('preview preserves visible host tool messages even when their system flag is set', () => {
    const chat = [{ is_user: true, mes: 'question' },
        { is_user: false, is_system: true, mes: 'tool result', extra: { tool_invocations: [{ id: 'call-1' }] } },
        { is_user: false, mes: 'answer' }];
    assert.deepEqual(preparePromptHistory(chat, text => text).map(message => message.mes), ['question', 'tool result', 'answer']);
});
