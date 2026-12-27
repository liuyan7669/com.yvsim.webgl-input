'use strict';

// 在包根目录运行 node Tests~/JavaScript/YvsimWebGLInputGeneratedTests.cjs
// 可附加 --report <新文件.json>。只依赖 Node.js 18+，不改包源码。
// 真实 .jslib + 内存 DOM 和 Emscripten 回调。此测试不验证浏览器默认行为或 Unity 玩家。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--report' || fs.existsSync(args[1]))) {
  throw new Error('Usage: node YvsimWebGLInputGeneratedTests.cjs [--report <new file.json>]');
}
const start = Date.now();
const sourcePath = path.resolve(__dirname, '../../Runtime/Plugins/WebGL/YvsimWebGLInput.jslib');
const source = fs.readFileSync(sourcePath, 'utf8');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const report = {
  node: process.version, platform: process.platform, startedUTC: new Date(start).toISOString(),
  sourceSHA256: sha256(source), testSHA256: sha256(fs.readFileSync(__filename)),
  suites: {}, total: 0, failed: 0
};

// 每个名称标识一种不同操作。只计一次完整输入，不把各项断言分别计数。
function suite(name, expected) {
  assert(!report.suites[name]);
  return report.suites[name] = { name, expected, count: 0, failed: 0, examples: [] };
}
function check(group, ok, details) {
  group.count++;
  if (ok) return;
  group.failed++;
  if (group.examples.length < 3) {
    group.examples.push({ id: group.name + '#' + group.count, ...details });
  }
}

class Element {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.style = {};
    this.value = '';
    this.listeners = {};
    this.setSelectionRange(0, 0, 'forward');
  }
  setAttribute(name, value) { this[name] = value; }
  appendChild(child) { child.parentNode = this; }
  removeChild(child) { assert.equal(child.parentNode, this); child.parentNode = null; }
  focus() { document.activeElement = this; }
  blur() { if (document.activeElement === this) document.activeElement = document.body; }
  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter(listener => listener !== fn);
  }
  hasListeners() { return Object.values(this.listeners).some(list => list.length > 0); }
  emit(type, event) { for (const fn of this.listeners[type]) fn(event); }
}
const canvas = new Element('canvas');
const window = new Element('window');
const document = Object.assign(new Element('document'), {
  body: new Element('body'), fullscreenElement: canvas,
  createElement: tag => new Element(tag), contains: e => !!e.parentNode
});

// 检查原始签名、UTF-8 字节、回调顺序和次数，避免漏发、重发或释放后仍然回调。
const heap = Buffer.alloc(4096);
const callbackId = 123;
const pointer = 256;
let calls, allocations, frees, size, payload, signature, callback, packed, valid;
function resetTrace() {
  calls = allocations = frees = size = 0;
  payload = signature = callback = packed = null;
  valid = true;
}
function malloc(n) {
  allocations++;
  size = n;
  valid &&= calls === 0 && frees === 0 && n > 0 && pointer + n <= heap.length;
  heap.fill(0xff, pointer, pointer + n);
  return pointer;
}
function dynCall(sig, fn, data) {
  calls++;
  valid &&= allocations === 1 && frees === 0 && data[0] === pointer &&
    data[1] >= 0 && data[1] <= size && data.length === 6;
  payload = data;
  signature = sig;
  callback = fn;
  packed = heap.toString('utf8', data[0], data[0] + data[1]);
}
function free(ptr) {
  frees++;
  valid &&= ptr === pointer && calls === 1;
}
function matches(text, anchor, focus, owner, selectionFlag = 1) {
  return valid && calls === 1 && allocations === 1 && frees === 1 &&
    signature === 'viiiiii' && callback === callbackId && packed === text &&
    payload[1] === Buffer.byteLength(text) && payload[2] === anchor &&
    payload[3] === focus && payload[4] === selectionFlag && payload[5] === owner;
}
function silent() { return !calls && !allocations && !frees; }
function trace() {
  return { calls, allocations, frees, signature, callback, payload, packed, valid };
}

const library = {};
// 模拟 Emscripten 链接后 $YvsimWebGLInput 的变量名，执行包中原始方法与事件监听器。
const runtime = new Function(
  'LibraryManager', 'mergeInto', 'Module', 'document', 'window', 'HEAPU8', '_malloc', '_free', 'dynCall',
  source + '\nvar YvsimWebGLInput = LibraryManager.library.$YvsimWebGLInput; return YvsimWebGLInput;'
)({ library }, Object.assign, { canvas }, document, window, heap, malloc, free, dynCall);
runtime.textInputCallback = callbackId;

function begin(owner, mode) {
  library.YvsimWebGLInput_SetTextInputOwner(owner);
  library.YvsimWebGLInput_BeginTextInput(0, 0, 0, 0, mode, 0, 0, 100, 20, 800, 600);
  const field = runtime.activeTextElement;
  assert.equal(field.tagName, mode ? 'TEXTAREA' : 'INPUT');
  assert.equal(field.yvsimTextInputOwnerId, owner);
  assert.equal(field.parentNode, canvas);
  return field;
}
function seed(field, text, anchor, focus) {
  field.value = text;
  if (anchor > focus) field.setSelectionRange(focus, anchor, 'backward');
  else field.setSelectionRange(anchor, focus, 'forward');
  resetTrace();
}
function same(field, text, anchor, focus) {
  return field.value === text && field.selectionStart === Math.min(anchor, focus) &&
    field.selectionEnd === Math.max(anchor, focus) &&
    (anchor === focus || field.selectionDirection === (anchor > focus ? 'backward' : 'forward'));
}
function snapshot(field) {
  return { text: field.value, start: field.selectionStart, end: field.selectionEnd,
    direction: field.selectionDirection, trace: trace() };
}

const alphabet = ['A', '0', '汉', '😀', '𠀀', '\u0301', '\u200d', 'א', 'é'];
const replacements = ['', 'Z', '你好', '👍🏽', 'e\u0301', '👨‍👩‍👧', 'a\rb', 'c\nd',
  '甲\r\n乙', '\u200fשלום', '🇨🇳', '𠀀\u0000末'];
const insertions = ['中', '🚀', '\u0308', 'X\r\nY'];
const pastes = ['', '\r\n', '\ufeff前缀', '一\r二\r\n三\n四', '👩‍💻'];
const maxLength = 4;
report.domain = { alphabet, extraMultiline: '\n', maxLength, replacements, insertions, pastes };
function unique(list) { assert.equal(new Set(list).size, list.length); }
for (const list of [alphabet, replacements, insertions, pastes]) unique(list);

// 独立模型只拼接 Unicode 标量数组，向 DOM 传参时才将标量位置换算为 UTF-16。
// 以基数展开生成所有字符串。字符表中每个符号恰为一个唯一标量，长度决定枚举区间。
function* words(symbols) {
  unique(symbols);
  assert(symbols.every(c => Array.from(c).length === 1));
  for (let n = 0; n <= maxLength; n++) {
    for (let index = 0; index < symbols.length ** n; index++) {
      const chars = [];
      for (let k = 0; k < n; k++) {
        chars.push(symbols[Math.floor(index / symbols.length ** k) % symbols.length]);
      }
      yield chars;
    }
  }
}
function normalize(s, mode) {
  const lf = s.split('\r\n').join('\n').split('\r').join('\n');
  return mode ? lf : lf.split('\n').join('');
}
function eventFor(data, inputType) {
  return {
    data, inputType, prevented: false, stopped: false,
    preventDefault() { this.prevented = true; },
    stopImmediatePropagation() { this.stopped = true; },
    clipboardData: {
      types: data ? ['text/plain'] : ['image/png'], copied: null,
      getData(type) { assert.equal(type, 'text/plain'); return data; },
      setData(type, text) { assert.equal(type, 'text/plain'); this.copied = text; }
    }
  };
}

function runMode(mode) {
  const symbols = mode ? [...alphabet, '\n'] : alphabet;
  const prefix = mode ? 'textarea/' : 'input/';
  const owner = mode ? -42 : 42;
  const previous = begin(-owner, mode);
  const field = begin(owner, mode);
  const seen = new Set();
  let count = 0, pairs = 0;
  for (let n = 0; n <= maxLength; n++) {
    count += symbols.length ** n;
    pairs += symbols.length ** n * (n + 1) ** 2;
  }
  const make = (name, factor = 1) => suite(prefix + name, pairs * factor);
  const clamp = suite(prefix + 'selectionClamp', count * 4);
  const replace = make('replaceTextRange', replacements.length);
  const backspace = make('deleteContentBackward');
  const del = make('deleteContentForward');
  const insert = make('insertText', insertions.length);
  const paste = make('paste', pastes.length);
  const copy = make('copy');
  const cut = make('cut');
  const ime = make('compositionend');
  const selection = make('select');
  const undo = make('historyUndo');
  const redo = make('historyRedo');
  const stale = make('inactiveInput');
  const normalized = replacements.map(s => normalize(s, mode));
  unique(normalized);

  for (const chars of words(symbols)) {
    const text = chars.join('');
    assert(!seen.has(text));
    seen.add(text);
    const offsets = [0];
    for (const c of chars) offsets.push(offsets.at(-1) + c.length);
    const end = text.length;
    field.value = text;
    for (const [a, f, x, y] of [
      [-1, end + 1, 0, end], [end + 1, -1, end, 0], [-1, -1, 0, 0], [end + 1, end + 1, end, end]
    ]) {
      runtime.setSelection(field, a, f);
      const got = runtime.getSelection(field);
      const ok = same(field, text, x, y) && got.anchor === x && got.focus === y;
      check(clamp, ok, ok ? null : { text, a, f, x, y, got });
    }

    for (let i = 0; i < offsets.length; i++) {
      for (let j = 0; j < offsets.length; j++) {
        const a = offsets[i], f = offsets[j];
        const lo = Math.min(i, j), hi = Math.max(i, j);
        const left = chars.slice(0, lo).join('');
        const right = chars.slice(hi).join('');
        const selected = chars.slice(lo, hi).join('');
        const caret = left.length;
        const failure = (data, expected, anchor, focus) => ({
          text, a, f, data, expected, anchor, focus, actual: snapshot(field)
        });

        for (let k = 0; k < replacements.length; k++) {
          const expected = left + normalized[k] + right;
          const pos = caret + normalized[k].length;
          seed(field, text, a, f);
          runtime.replaceTextRange(field, a, f, replacements[k]);
          const ok = same(field, expected, pos, pos) && silent();
          check(replace, ok, ok ? null : failure(replacements[k], expected, pos, pos));
        }

        function edit(group, type, data, expected, pos) {
          seed(field, text, a, f);
          const event = eventFor(data, type);
          field.emit('beforeinput', event);
          const ok = event.stopped && event.prevented && same(field, expected, pos, pos) &&
            matches(expected, pos, pos, owner, i !== j && expected === text ? 3 : 1);
          check(group, ok, ok ? null : failure(data, expected, pos, pos));
        }
        const before = i === j && lo > 0 ? chars.slice(0, lo - 1).join('') : left;
        const after = i === j ? chars.slice(hi + 1).join('') : right;
        edit(backspace, 'deleteContentBackward', null, before + right, before.length);
        edit(del, 'deleteContentForward', null, left + after, caret);
        for (const data of insertions) {
          const value = normalize(data, mode);
          edit(insert, 'insertText', data, left + value + right, caret + value.length);
        }

        for (const data of pastes) {
          seed(field, text, a, f);
          const event = eventFor(data);
          field.emit('paste', event);
          const value = normalize(data, mode);
          const expected = value ? left + value + right : text;
          const x = value ? caret + value.length : a;
          const y = value ? x : f;
          const ok = event.stopped && event.prevented && same(field, expected, x, y) &&
            (value ? matches(expected, x, y, owner, i !== j && expected === text ? 3 : 1) : silent());
          check(paste, ok, ok ? null : failure(data, expected, x, y));
        }
        for (const group of [copy, cut]) {
          seed(field, text, a, f);
          const event = eventFor('');
          field.emit(group === copy ? 'copy' : 'cut', event);
          const remove = group === cut && a !== f;
          const expected = remove ? left + right : text;
          const x = remove ? caret : a;
          const y = remove ? caret : f;
          const ok = event.stopped === !!selected && event.prevented === !!selected &&
            event.clipboardData.copied === (selected || null) && same(field, expected, x, y) &&
            (remove ? matches(expected, x, y, owner) : silent());
          check(group, ok, ok ? null : {
            ...failure(null, expected, x, y), selected, copied: event.clipboardData.copied
          });
        }

        seed(field, text, a, f);
        field.emit('compositionstart', {});
        const data = '拼音📝';
        const composed = left + data + right;
        const pos = caret + data.length;
        field.emit('compositionend', { data });
        const committed = !runtime.isComposing && same(field, composed, pos, pos) &&
          matches(composed, pos, pos, owner);
        check(ime, committed, committed ? null : failure(data, composed, pos, pos));

        seed(field, text, a, f);
        runtime.canvasPointerInteractionActive = i !== j;
        field.emit('select', {});
        const sent = same(field, text, a, f) && matches(text, a, f, owner, i === j ? 1 : 0);
        runtime.canvasPointerInteractionActive = false;
        check(selection, sent, sent ? null : failure(null, text, a, f));

        // 原生撤销/重做仍归属原控件，其他迟到输入不应影响正在编辑的控件。
        seed(field, 'other', 4, 1);
        for (const group of [undo, redo, stale]) {
          seed(previous, text, a, f);
          const inputType = group === undo ? 'historyUndo' : group === redo ? 'historyRedo' : 'insertText';
          previous.emit('input', { inputType });
          const ok = (group === stale ? silent() : matches(text, a, f, -owner)) &&
            runtime.activeTextElement === field && same(field, 'other', 4, 1);
          check(group, ok, ok ? null : { text, a, f, inputType, owner: -owner,
            actual: snapshot(previous), active: snapshot(field) });
        }
      }
    }
  }
  assert.equal(seen.size, count);
  library.YvsimWebGLInput_ReleaseTextInputOwner(-owner);
  const released = suite(prefix + 'releasedOwner', 3);
  for (const inputType of ['historyUndo', 'historyRedo', 'insertText']) {
    seed(previous, 'late', 0, 4);
    previous.emit('input', { inputType });
    const ok = silent() && !previous.parentNode && runtime.activeTextElement === field;
    check(released, ok, ok ? null : { inputType, actual: snapshot(previous) });
  }
  library.YvsimWebGLInput_ReleaseTextInputOwner(owner);
}

// Buffer 与插件使用的 TextEncoder/TextDecoder 独立。遍历所有标量，包括 U+0000、U+FEFF。
// 双向验证合计为一个案例。在堆的不同位置分别读写，避免两边的错误抵消。
function runUtf8() {
  const scalar = suite('utf8/scalar', 0x110000 - 0x800);
  const field = begin(77, 2);
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const text = String.fromCodePoint(cp);
    const size = heap.write(text, 32, 4, 'utf8');
    const decoded = runtime.readUtf8(32, size);
    seed(field, text, text.length, 0);
    runtime.sendTextInputState(field);
    const ok = decoded === text && matches(text, text.length, 0, 77) &&
      heap.compare(heap, 32, 32 + size, pointer, pointer + size) === 0;
    check(scalar, ok, ok ? null : { cp, text, decoded, trace: trace() });
  }
  library.YvsimWebGLInput_ReleaseTextInputOwner(77);
  const invalidBytes = ['80', 'bf', 'c0af', 'c2', 'e08080', 'eda080', 'edbfbf',
    'f0808080', 'f4908080', 'f5808080', 'f09f92', 'e228a1', 'ff'];
  unique(invalidBytes);
  const bad = suite('utf8/invalid', invalidBytes.length);
  for (const hex of invalidBytes) {
    const n = heap.write(hex, 32, 'hex');
    let rejected = false;
    try { runtime.readUtf8(32, n); } catch (error) { rejected = error instanceof TypeError; }
    check(bad, rejected, { hex });
  }
}

runMode(0);
runMode(2);
runUtf8();

// 从 A 反向选中 "😀" 且正在组合开始，穷举 8 种事件的完整排列。按整条序列计数。
// restart 复用 A 的 ownerId，检验卸载前遗留的元素无法把事件送入新的会话。
function* permutations(remaining, order = []) {
  if (!remaining.length) yield order;
  for (const step of remaining) {
    yield* permutations(remaining.filter(x => x !== step), [...order, step]);
  }
}
function runOrders() {
  const events = ['preeditA', 'commitA', 'switchB', 'pointerDown', 'externalFocus',
    'end', 'undoA', 'restart'];
  report.domain.orderedEvents = events;
  const group = suite('orderedEvents', 40320);
  const seen = new Set();
  const host = new Element('input');

  function register() {
    library.YvsimWebGLInput_RegisterClipboardCallbacks(0, 0);
    library.YvsimWebGLInput_RegisterTextInputCallback(callbackId);
  }
  function unload() {
    const proxies = Object.values(runtime.textInputOwners).flatMap(pair => [pair.single, pair.multi]);
    library.YvsimWebGLInput_UnregisterCallbacks();
    return !runtime.activeTextElement && !runtime.isComposing && !runtime.textInputCallback &&
      !runtime.canvasPointerInteractionActive && Object.keys(runtime.textInputOwners).length === 0 &&
      proxies.every(e => !e.parentNode && !e.yvsimManagedTextInput) &&
      ![canvas, window, document].some(e => e.hasListeners());
  }
  for (const order of permutations(events)) {
    const key = order.join(',');
    assert(!seen.has(key));
    seen.add(key);
    document.activeElement = document.body;
    resetTrace();
    register();
    const a = begin(101, 0);
    a.value = '甲😀乙';
    a.setSelectionRange(1, 3, 'backward');
    a.emit('compositionstart', {});

    // 期望值仅根据事件前缀计算，不从被测运行时推导后续状态。
    let pending = true, committed = false, pointerDown = false, outside = false, retired = false;
    let active = a, b = null, c = null;
    let failure = silent() && runtime.isComposing ? null : { order, step: 'setup', actual: trace() };
    for (const step of order) {
      resetTrace();
      let expectCallback = false, clean = true;
      switch (step) {
        case 'preeditA':
          a.emit('input', { inputType: 'insertCompositionText', data: 'pin', isComposing: true });
          break;
        case 'commitA':
          a.emit('compositionend', { data: '拼' });
          committed = expectCallback = pending;
          pending = false;
          break;
        case 'switchB':
          active = b = begin(202, 2);
          b.value = 'B\n框';
          b.setSelectionRange(0, 1, 'forward');
          pending = false;
          break;
        case 'pointerDown':
          canvas.emit('pointerdown', { type: 'pointerdown', pointerType: 'mouse', pointerId: 7, button: 0 });
          pointerDown = true;
          break;
        case 'externalFocus':
          host.focus();
          library.YvsimWebGLInput_EnsureTextInputFocus();
          outside = true;
          break;
        case 'end':
          library.YvsimWebGLInput_EndTextInput();
          active = null;
          pending = false;
          break;
        case 'undoA':
          a.emit('input', { inputType: 'historyUndo' });
          expectCallback = !pending && !retired;
          break;
        case 'restart':
          clean = unload();
          register();
          active = c = begin(101, 0);
          c.value = '重启';
          c.setSelectionRange(2, 2, 'forward');
          retired = true;
          pending = pointerDown = false;
          break;
      }
      const text = committed ? '甲拼乙' : '甲😀乙';
      const x = committed ? 2 : 3, y = committed ? 2 : 1;
      const ok = clean && (expectCallback ? matches(text, x, y, 101, pointerDown ? 0 : 1) : silent()) &&
        runtime.isComposing === pending && runtime.activeTextElement === active &&
        runtime.canvasPointerInteractionActive === pointerDown &&
        (!outside || document.activeElement === host) &&
        same(a, text, x, y) && (!b || same(b, 'B\n框', 0, 1)) && (!c || same(c, '重启', 2, 2)) &&
        (!retired || (!a.parentNode && a !== c && !a.yvsimManagedTextInput));
      if (!ok && !failure) {
        failure = { order, step, clean, expectCallback, pending, retired, committed, pointerDown,
          outside, actualA: snapshot(a), focusOnHost: document.activeElement === host,
          activeOwner: runtime.activeTextElement?.yvsimTextInputOwnerId };
      }
    }
    resetTrace();
    if ((!unload() || !silent()) && !failure) failure = { order, step: 'teardown', actual: trace() };
    check(group, !failure, failure);
  }
  assert.equal(seen.size, group.expected);
}

runOrders();
for (const group of Object.values(report.suites)) {
  assert.equal(group.count, group.expected, group.name);
  report.total += group.count;
  report.failed += group.failed;
  if (group.failed) console.error(JSON.stringify(group));
}
assert(report.total >= 10_000_000);
report.passed = report.total - report.failed;
report.elapsedMS = Date.now() - start;
report.sourceUnchanged = sha256(fs.readFileSync(sourcePath)) === report.sourceSHA256;
if (args.length) {
  fs.mkdirSync(path.dirname(args[1]), { recursive: true });
  fs.writeFileSync(args[1], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
console.log(JSON.stringify({ total: report.total, passed: report.passed, failed: report.failed,
  elapsedMS: report.elapsedMS, sourceSHA256: report.sourceSHA256, sourceUnchanged: report.sourceUnchanged }));
if (report.failed || !report.sourceUnchanged) process.exitCode = 1;
