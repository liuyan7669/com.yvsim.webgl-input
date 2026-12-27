'use strict';

// 在 Unity 工程根目录运行 node Packages/com.yvsim.webgl-input/Tests~/JavaScript/YvsimWebGLInputEdgeTests.cjs
// Node.js 18+，Windows Edge。可用 EDGE_PATH 指定可执行文件，首个参数指定报告目录。
// 仅使用临时本地页面和独立浏览器配置，不读取系统剪贴板或用户的浏览器配置。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');

// 此函数在 Edge 中执行。只模拟 Unity 的内存和回调，撤销栈、选区和焦点由浏览器管理。
async function runInEdge() {
  const report = { userAgent: navigator.userAgent, cases: [], errors: [] };
  const pause = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
  window.addEventListener('error', e => report.errors.push(e.message));
  async function test(name, run) {
    const entry = { name, steps: [], failures: [] };
    report.cases.push(entry);
    try {
      await run((condition, message) => {
        if (!condition) entry.failures.push(message);
      }, entry.steps);
    } catch (error) {
      entry.failures.push(String(error.stack || error));
    }
  }

  try {
    await pause(300);
    window.focus();
    const canvas = document.querySelector('canvas');
    const outside = document.querySelector('#outside');
    const api = LibraryManager.library;
    const bridge = window.YvsimWebGLInput = api.$YvsimWebGLInput;
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const values = new Map();
    const edits = [];
    const callbacks = [];
    const proxies = () => document.querySelectorAll('[data-yvsim-webgl-input]').length;
    document.addEventListener('input', event => {
      edits.push({ owner: event.target.yvsimTextInputOwnerId, type: event.inputType,
        value: event.target.value, trusted: event.isTrusted });
    }, true);
    window.dynCall = (signature, callback, args) => {
      if (callback === 11) {
        const [ptr, size, anchor, focus, authoritative, owner] = args;
        const value = decoder.decode(HEAPU8.subarray(ptr, ptr + size));
        values.set(owner, value);
        callbacks.push({ callback, owner, value, anchor, focus, authoritative });
      } else {
        callbacks.push({ callback });
      }
      return 1;
    };
    function begin(owner, value, mode = 0) {
      const bytes = new TextEncoder().encode(value);
      HEAPU8.set(bytes, 1024);
      api.YvsimWebGLInput_SetTextInputOwner(owner);
      api.YvsimWebGLInput_BeginTextInput(1024, bytes.length, value.length, value.length,
        mode, 0, 0, 100, 30, 640, 480);
      return bridge.activeTextElement;
    }
    api.YvsimWebGLInput_RegisterClipboardCallbacks(13, 14);
    api.YvsimWebGLInput_RegisterTextInputCallback(11);
    api.YvsimWebGLInput_RegisterNavigationCallback(12);
    await test('startup', check => {
      check(document.hasFocus(), 'Edge document is not focused');
      check(proxies() === 0, 'registration created an unused default owner');
    });

    let id = 500;
    for (const [name, mode] of [['single', 0], ['multiline', 2]]) {
      const x = ++id, y = ++id;
      await test(name + ' native undo and redo', async (check, steps) => {
        const a = begin(x, '甲', mode);
        let b;
        async function command(cmd, target, expectedA, expectedB, text = '') {
          await pause();
          edits.length = callbacks.length = 0;
          const ok = document.execCommand(cmd, false, text);
          await pause();
          const owner = target.yvsimTextInputOwnerId;
          const value = target === a ? expectedA : expectedB;
          const type = { insertText: 'insertText', undo: 'historyUndo', redo: 'historyRedo' }[cmd];
          const label = cmd + ' ' + (target === a ? 'A' : 'B');
          steps.push({ label, ok, a: a.value, b: b?.value, focused: document.activeElement.yvsimTextInputOwnerId,
            edits: edits.slice(), callbacks: callbacks.slice() });
          check(ok, label + ' command rejected');
          check(a.value === expectedA && b?.value === expectedB, label + ' changed the wrong text');
          check(edits.some(e => e.trusted && e.owner === owner && e.type === type && e.value === value),
            label + ' missing native input event');
          check(callbacks.some(c => c.owner === owner && c.value === value) &&
            values.get(x) === expectedA && values.get(y) === expectedB, label + ' wrong bridge state');
        }
        await command('insertText', a, '甲11', undefined, '11');
        b = begin(y, '乙', mode);
        check(a !== b && document.activeElement === b, 'B did not take focus');
        await command('insertText', b, '甲11', '乙22', '22');
        await command('undo', b, '甲11', '乙');
        await command('undo', a, '甲', '乙');
        api.YvsimWebGLInput_EnsureTextInputFocus();
        check(document.activeElement === b && bridge.activeTextElement === b, 'B focus not recovered');
        // 模拟 C# 按上次收到的文本切回 A，不直接给 A 赋预期值，也不改代理样式。
        check(begin(x, values.get(x), mode) === a && document.activeElement === a, 'A not restored');
        await command('redo', a, '甲11', '乙');
      });
      api.YvsimWebGLInput_EndTextInput();
      api.YvsimWebGLInput_ReleaseTextInputOwner(x);
      api.YvsimWebGLInput_ReleaseTextInputOwner(y);
    }

    await test('multiline shortcut history across Unity returns and DOM remount', async (check, steps) => {
      const owner = ++id;
      const input = begin(owner, '', 2);
      const baseCall = window.dynCall;
      const key = (key, options = {}) => {
        const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
        check(!input.dispatchEvent(e), key + ' was not consumed');
        steps.push([key, input.value, input.selectionStart]);
      };
      try {
        // Simulate Unity synchronously writing back a MultiLineNewline return.
        window.dynCall = (sig, callback, args) => {
          if (callback !== 15) return baseCall(sig, callback, args);
          const text = input.value + '\n';
          const bytes = new TextEncoder().encode(text);
          HEAPU8.set(bytes, 1024);
          api.YvsimWebGLInput_UpdateTextInput(1024, bytes.length, text.length, text.length,
            2, 0, 0, 100, 30, 640, 480);
          values.set(owner, text);
          return 1;
        };
        api.YvsimWebGLInput_RegisterEnterKeyCallback(15);
        for (const part of ['人', '仍', 'W']) {
          if (input.value) key('Enter');
          check(document.execCommand('insertText', false, part), 'native insert ' + part);
          await pause();
        }
        const other = begin(++id, '其它框', 0);
        check(begin(owner, values.get(owner), 2) === input, 'proxy replaced');
        const host = document.createElement('div');
        document.body.appendChild(host);
        bridge.mountTextElementsToHost(host);
        api.YvsimWebGLInput_EnsureTextInputFocus();
        for (const text of ['人\n仍\n', '人\n仍', '人\n', '人', '', '']) {
          key('z', { ctrlKey: true });
          await pause();
          check(input.value === text && values.get(owner) === text, 'undo to ' + JSON.stringify(text));
        }
        check(other.value === '其它框', 'undo changed another field');
        key('Z', { metaKey: true, shiftKey: true });
        key('y', { ctrlKey: true });
        check(input.value === '人\n', 'redo did not cross line break');
        document.execCommand('insertText', false, '新');
        key('y', { ctrlKey: true });
        check(input.value === '人\n新', 'stale redo survived new edit');
        host.remove();
      } finally {
        window.dynCall = baseCall;
        api.YvsimWebGLInput_RegisterEnterKeyCallback(0);
        api.YvsimWebGLInput_EndTextInput();
        api.YvsimWebGLInput_ReleaseTextInputOwner(owner);
        api.YvsimWebGLInput_ReleaseTextInputOwner(owner + 1);
      }
    });

    await test('external HTML focus and canvas recovery', async (check, steps) => {
      const input = begin(++id, '\uFEFFHello');
      check(input.value === '\uFEFFHello' && input.selectionStart === 6, 'leading U+FEFF lost');
      outside.focus();
      api.YvsimWebGLInput_EnsureTextInputFocus();
      window.dispatchEvent(new Event('resize'));
      await pause(200);
      steps.push({ externalFocused: document.activeElement === outside });
      check(document.activeElement === outside, 'bridge stole external focus');
      canvas.focus();
      api.YvsimWebGLInput_EnsureTextInputFocus();
      steps.push({ recovered: document.activeElement === input });
      check(document.activeElement === input, 'canvas did not restore input focus');
    });

    await test('synthetic IME events', async (check, steps) => {
      const input = begin(++id, '');
      await pause();
      callbacks.length = 0;
      for (const marker of [{ isComposing: true }, { keyCode: 229 }]) {
        const key = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true, ...marker });
        check(input.dispatchEvent(key), 'IME navigation cancelled');
      }
      input.dispatchEvent(new CompositionEvent('compositionstart'));
      input.value = 'ni';
      input.dispatchEvent(new InputEvent('input', { isComposing: true, inputType: 'insertCompositionText' }));
      input.dispatchEvent(new Event('selectionchange'));
      await pause();
      steps.push({ duringComposition: callbacks.slice() });
      check(callbacks.length === 0, 'IME navigation or preedit leaked to Unity');
      input.value = '你';
      input.dispatchEvent(new CompositionEvent('compositionend', { data: '你' }));
      steps.push({ afterCommit: callbacks.slice() });
      check(callbacks.length === 1 && values.get(id) === '你', 'IME commit not sent exactly once');
    });

    await test('IME interrupted by host removal and focus restoration', async (check, steps) => {
      for (const mode of [0, 2]) {
        for (const restore of ['bridge', 'page']) {
          const owner = 8000 + mode;
          const input = begin(owner, 'base', mode);
          try {
            input.setSelectionRange(1, 3, 'backward');
            input.dispatchEvent(new CompositionEvent('compositionstart'));
            input.value = 'bzhonge';
            input.dispatchEvent(new InputEvent('input', { isComposing: true, inputType: 'insertCompositionText' }));
            const host = input.parentNode;
            check(host === bridge.textHost, 'unexpected input host');
            if (host !== bridge.textHost) continue;
            host.remove();
            if (restore === 'page') {
              document.body.appendChild(host);
              input.focus();
            } else {
              api.YvsimWebGLInput_EnsureTextInputFocus();
            }
            input.dispatchEvent(new CompositionEvent('compositionend', { data: '迟到' }));
            check(!bridge.isComposing && input.value === 'base', 'unfinished preedit survived removal');
            check(input.selectionStart === 1 && input.selectionEnd === 3 &&
              input.selectionDirection === 'backward', 'selection was lost on recovery');
            check(document.execCommand('insertText', false, '中') && values.get(owner) === 'b中e',
              'native edit after lost compositionend did not reach Unity');
            steps.push({ mode, restore, value: values.get(owner) });
          } finally {
            api.YvsimWebGLInput_ReleaseTextInputOwner(owner);
          }
        }
      }
    });

    await test('password cut guard and transformed container layout', async (check, steps) => {
      const container = document.createElement('div');
      container.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)';
      canvas.parentNode.insertBefore(container, canvas);
      container.appendChild(canvas);
      const pwdOwner = 9001;
      try {
        bridge.requestFullscreenThroughWrapper(function () {}, 'requestFullscreen', []);
        const bytes = new TextEncoder().encode('Secret123');
        HEAPU8.set(bytes, 1024);
        api.YvsimWebGLInput_SetTextInputOwner(pwdOwner);
        api.YvsimWebGLInput_SetTextInputPassword(1);
        api.YvsimWebGLInput_BeginTextInput(1024, bytes.length, 0, 9, 0, 0, 450, 100, 30, 640, 480);
        const input = bridge.activeTextElement;
        bridge.cleanupFullscreenWrapper();
        api.YvsimWebGLInput_UpdateTextInput(1024, bytes.length, 0, 9, 0, 0, 450, 100, 30, 640, 480);
        await pause();

        const canvasRect = canvas.getBoundingClientRect();
        const inputRect = input.getBoundingClientRect();
        const dx = Math.abs(inputRect.left - canvasRect.left);
        const dy = Math.abs(inputRect.top - canvasRect.top);
        document.execCommand('cut');
        await pause();
        steps.push({ dx, dy, valueAfterCut: input.value, hostParent: bridge.textHost?.parentNode?.tagName });
        check(dx < 1 && dy < 1, 'proxy offset inside transformed container: dx=' + dx + ' dy=' + dy);
        check(input.value === 'Secret123', 'password cut deleted text in native browser');
        check(input.getAttribute('aria-hidden') === 'true', 'password proxy missing aria-hidden');
      } finally {
        api.YvsimWebGLInput_EndTextInput();
        api.YvsimWebGLInput_ReleaseTextInputOwner(pwdOwner);
        if (container.parentNode) {
          container.parentNode.insertBefore(canvas, container);
          container.parentNode.removeChild(container);
        }
      }
    });

    await test('owner release and callback teardown', async (check, steps) => {
      api.YvsimWebGLInput_EndTextInput();
      api.YvsimWebGLInput_ReleaseTextInputOwner(id - 1);
      api.YvsimWebGLInput_ReleaseTextInputOwner(id);
      check(proxies() === 0, 'release left unused proxies');
      function paste() {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', 'test');
        canvas.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
        return callbacks.filter(c => c.callback === 13).length;
      }
      canvas.focus();
      callbacks.length = 0;
      const before = paste();
      begin(++id, 'active');
      window.dispatchEvent(new Event('resize'));
      api.YvsimWebGLInput_UnregisterCallbacks();
      await pause(200);
      canvas.focus();
      const after = paste();
      steps.push({ before, after, proxies: proxies() });
      check(before === 1 && after === 1, 'paste listener missing or still active after teardown');
      check(proxies() === 0 && !bridge.activeTextElement, 'teardown left active or mounted proxies');
    });
  } catch (error) {
    report.errors.push(String(error.stack || error));
  }
  document.querySelector('#result').textContent = encodeURIComponent(JSON.stringify(report));
}

const edge = process.env.EDGE_PATH || [process.env['ProgramFiles(x86)'], process.env.ProgramFiles,
  process.env.LOCALAPPDATA].filter(Boolean).map(dir => path.join(dir, 'Microsoft/Edge/Application/msedge.exe'))
  .find(file => fs.existsSync(file));
if (!edge) throw new Error('Edge not found. Set EDGE_PATH to msedge.exe.');
const source = fs.readFileSync(path.resolve(__dirname, '../../Runtime/Plugins/WebGL/YvsimWebGLInput.jslib'), 'utf8');
const out = path.resolve(process.argv[2] || 'Temps/RepairWebInput/EdgeNative');
fs.mkdirSync(out, { recursive: true });
const run = fs.mkdtempSync(path.join(out, 'run-'));
const page = path.join(run, 'Edge.html');
const json = path.join(run, 'Edge.json');
const html = [
  '<!doctype html><meta charset="utf-8"><canvas tabindex="0"></canvas><input id="outside"><pre id="result"></pre>',
  '<script>const Module={canvas:document.querySelector("canvas")},LibraryManager={library:{}},mergeInto=Object.assign;',
  'const HEAPU8=new Uint8Array(65536),_malloc=()=>8192,_free=()=>{};</script>',
  '<script>', source, '</script>', '<script>(', runInEdge.toString(), ')();</script>'
].join('\n');
fs.writeFileSync(page, html, { flag: 'wx' });
const result = spawnSync(edge, [
  '--headless', '--dump-dom', '--virtual-time-budget=6000', '--user-data-dir=' + path.join(run, 'profile'),
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync',
  '--disable-component-update', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND', pathToFileURL(page).href
], { windowsHide: true, timeout: 45000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
if (result.error) throw result.error;
const data = result.stdout.match(/<pre id="result">([^<]+)<\/pre>/);
if (result.status !== 0 || !data) throw new Error('Edge failed to finish ' + page + '\n' + result.stderr.slice(-1500));
const report = JSON.parse(decodeURIComponent(data[1]));
const hash = data => createHash('sha256').update(data).digest('hex');
report.sourceSHA256 = hash(source);
report.testSHA256 = hash(fs.readFileSync(__filename));
report.total = report.cases.length;
report.failed = report.cases.filter(entry => entry.failures.length).length;
fs.writeFileSync(json, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
for (const entry of report.cases) {
  console.log(entry.failures.length ? 'FAIL' : 'PASS', entry.name, entry.failures.join(', '));
}
console.log('Report', json);
if (report.errors.length) console.error(report.errors);
if (report.errors.length || report.failed || !report.total) process.exitCode = 1;
