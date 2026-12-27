const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeNode {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.listeners = Object.create(null);
    this.attributes = Object.create(null);
    this.style = Object.create(null);
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.selectionDirection = 'forward';
    this.focusCount = 0;
    this.blurCount = 0;
    this.capturedPointerIds = new Set();
  }

  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    this.children.push(child);
    child.parentNode = this;
    return child;
  }

  insertBefore(child, reference) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    const index = this.children.indexOf(reference);
    if (index < 0) {
      return this.appendChild(child);
    }
    this.children.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) {
      this.children.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  addEventListener(name, listener) {
    (this.listeners[name] || (this.listeners[name] = [])).push(listener);
  }

  removeEventListener(name, listener) {
    const listeners = this.listeners[name] || [];
    const index = listeners.indexOf(listener);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
  }

  dispatch(name, event) {
    const value = event || {};
    value.type = value.type || name;
    value.target = value.target || this;
    const listeners = (this.listeners[name] || []).slice();
    for (const listener of listeners) {
      listener(value);
    }
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  focus() {
    this.focusCount += 1;
    this.ownerDocument.activeElement = this;
  }

  blur() {
    this.blurCount += 1;
    if (this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
  }

  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction || 'forward';
  }

  getBoundingClientRect() {
    const width = Number.parseFloat(this.style.width) || 800;
    const height = Number.parseFloat(this.style.height) || 600;
    return {
      left: 10,
      top: 20,
      right: 10 + width,
      bottom: 20 + height,
      width,
      height
    };
  }

  setPointerCapture(pointerId) {
    this.capturedPointerIds.add(pointerId);
  }

  hasPointerCapture(pointerId) {
    return this.capturedPointerIds.has(pointerId);
  }

}

function createEventTarget() {
  return {
    listeners: Object.create(null),
    addEventListener(name, listener) {
      (this.listeners[name] || (this.listeners[name] = [])).push(listener);
    },
    removeEventListener(name, listener) {
      const listeners = this.listeners[name] || [];
      const index = listeners.indexOf(listener);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    dispatch(name, event) {
      const value = event || {};
      value.type = value.type || name;
      value.target = value.target || this;
      const listeners = (this.listeners[name] || []).slice();
      for (const listener of listeners) {
        listener(value);
      }
    }
  };
}

function createHarness(jslibPath) {
  const document = createEventTarget();
  document.activeElement = null;
  document.fullscreenElement = null;
  document.mozFullScreenElement = null;
  document.msFullscreenElement = null;
  document.webkitFullscreenElement = null;
  document.webkitCurrentFullScreenElement = null;
  document.pointerLockElement = null;
  document.mozPointerLockElement = null;
  document.webkitPointerLockElement = null;
  document.focused = true;
  document.hasFocus = () => document.focused;
  document.exitPointerLockCount = 0;
  document.exitPointerLock = () => {
    document.exitPointerLockCount += 1;
    document.pointerLockElement = null;
    document.mozPointerLockElement = null;
    document.webkitPointerLockElement = null;
  };
  document.createElement = tagName => new FakeNode(tagName, document);
  document.body = new FakeNode('body', document);
  document.documentElement = new FakeNode('html', document);
  document.documentElement.appendChild(document.body);
  document.contains = node => {
    let cursor = node;
    while (cursor) {
      if (cursor === document.documentElement) {
        return true;
      }
      cursor = cursor.parentNode;
    }
    return false;
  };

  const window = createEventTarget();
  window.innerWidth = 1920;
  window.innerHeight = 1080;
  const timers = [];
  let nextTimerId = 1;
  window.setTimeout = (callback, delay) => {
    const id = nextTimerId++;
    timers.push({ callback, delay: Number(delay) || 0, id });
    return id;
  };
  window.clearTimeout = id => {
    const index = timers.findIndex(timer => timer.id === id);
    if (index >= 0) {
      timers.splice(index, 1);
    }
  };
  window.flushTimers = maxDelay => {
    const limit = typeof maxDelay === 'number' ? maxDelay : Number.POSITIVE_INFINITY;
    while (true) {
      const index = timers.findIndex(timer => timer.delay <= limit);
      if (index < 0) {
        break;
      }
      const timer = timers.splice(index, 1)[0];
      timer.callback();
    }
  };
  const animationFrames = [];
  window.requestAnimationFrame = callback => {
    animationFrames.push(callback);
    return animationFrames.length;
  };
  window.flushAnimationFrames = () => {
    while (animationFrames.length > 0) {
      animationFrames.shift()();
    }
  };

  const canvas = new FakeNode('canvas', document);
  document.body.appendChild(canvas);
  const heap = new Uint8Array(8192);
  const dynCalls = [];
  const dynCallHandlers = new Map();
  const freedPointers = [];
  const consoleErrors = [];
  const library = {};
  const context = {
    console: {
      error(...args) {
        consoleErrors.push(args);
      }
    },
    document,
    window,
    Module: { canvas },
    HEAPU8: heap,
    TextDecoder,
    TextEncoder,
    LibraryManager: { library },
    mergeInto(target, source) {
      Object.assign(target, source);
    },
    _malloc() {
      return 256;
    },
    _free(pointer) {
      freedPointers.push(pointer);
    },
    dynCall(signature, callback, args) {
      dynCalls.push({ signature, callback, args: args.slice() });
      const handler = dynCallHandlers.get(callback);
      if (handler) {
        return handler(signature, args);
      }
      return 1;
    }
  };

  vm.runInNewContext(fs.readFileSync(jslibPath, 'utf8'), context, {
    filename: jslibPath
  });
  const runtime = context.YvsimWebGLInputLibrary.$YvsimWebGLInput;
  context.YvsimWebGLInput = runtime;
  return {
    canvas,
    consoleErrors,
    context,
    document,
    dynCallHandlers,
    dynCalls,
    freedPointers,
    heap,
    library,
    runtime,
    window
  };
}

function writeUtf8(harness, pointer, value) {
  const bytes = new harness.context.TextEncoder().encode(value);
  harness.heap.set(bytes, pointer);
  return bytes.length;
}

function createClipboardEvent(target, initialValue) {
  const values = new Map([['text/plain', initialValue || '']]);
  return {
    target,
    clipboardData: {
      getData(type) {
        return values.get(type);
      },
      setData(type, value) {
        values.set(type, value);
      }
    },
    preventDefaultCount: 0,
    stopImmediatePropagationCount: 0,
    preventDefault() {
      this.preventDefaultCount += 1;
    },
    stopImmediatePropagation() {
      this.stopImmediatePropagationCount += 1;
    },
    getValue() {
      return values.get('text/plain');
    }
  };
}

function createBeforeInputEvent(inputType, data) {
  return {
    inputType,
    data,
    preventDefaultCount: 0,
    stopImmediatePropagationCount: 0,
    preventDefault() {
      this.preventDefaultCount += 1;
    },
    stopImmediatePropagation() {
      this.stopImmediatePropagationCount += 1;
    }
  };
}

function createKeyboardEvent(values) {
  return Object.assign({
    key: '',
    code: '',
    keyCode: 0,
    which: 0,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    preventDefaultCount: 0,
    stopImmediatePropagationCount: 0,
    stopPropagationCount: 0,
    preventDefault() {
      this.preventDefaultCount += 1;
    },
    stopImmediatePropagation() {
      this.stopImmediatePropagationCount += 1;
    },
    stopPropagation() {
      this.stopPropagationCount += 1;
    }
  }, values || {});
}

function testUtf8AndSelectionCallback(harness) {
  const { context, dynCalls, heap, runtime } = harness;
  const element = runtime.createTextElement(true);
  const value = '中文😀 !@#$%^&*()\nsecond';
  element.value = value;
  element.setSelectionRange(2, 5, 'backward');
  runtime.activeTextElement = element;
  runtime.textInputCallback = 73;

  runtime.sendTextInputState(element);

  assert.strictEqual(dynCalls.length, 1);
  assert.strictEqual(dynCalls[0].signature, 'viiiiii');
  assert.strictEqual(dynCalls[0].callback, 73);
  assert.strictEqual(dynCalls[0].args[2], 5);
  assert.strictEqual(dynCalls[0].args[3], 2);
  assert.strictEqual(dynCalls[0].args[4], 1);
  const byteLength = dynCalls[0].args[1];
  const actual = new context.TextDecoder().decode(heap.subarray(256, 256 + byteLength));
  assert.strictEqual(actual, value);
}

function testKeydownSelectionSyncAndCompositionGuard(harness) {
  const { runtime, window } = harness;
  const element = runtime.createTextElement(true);
  const snapshots = [];
  let stopped = 0;
  runtime.activeTextElement = element;
  runtime.textInputCallback = 1;
  runtime.sendTextInputState = value => {
    snapshots.push({
      anchor: value.selectionStart,
      focus: value.selectionEnd,
      text: value.value
    });
  };

  element.value = 'AAA\nBBB\nCCC';
  element.setSelectionRange(11, 11, 'forward');
  element.dispatch('keydown', {
    stopPropagation() {
      stopped += 1;
    }
  });
  assert.strictEqual(snapshots.length, 0);
  element.setSelectionRange(7, 7, 'forward');
  window.flushTimers();
  assert.strictEqual(stopped, 1);
  assert.deepStrictEqual(snapshots[0], { anchor: 7, focus: 7, text: 'AAA\nBBB\nCCC' });

  snapshots.length = 0;
  element.dispatch('compositionstart');
  element.dispatch('keydown', { stopPropagation() {} });
  element.setSelectionRange(4, 4, 'forward');
  window.flushTimers();
  assert.strictEqual(snapshots.length, 0);
  element.dispatch('compositionend');
  assert.strictEqual(runtime.isComposing, false);
  assert.deepStrictEqual(snapshots[0], { anchor: 4, focus: 4, text: 'AAA\nBBB\nCCC' });
}

function testArrowNavigationDelegatesToUnity(harness) {
  const { dynCallHandlers, runtime, window } = harness;
  const element = runtime.createTextElement(true);
  const snapshots = [];
  const navigationCalls = [];
  runtime.activeTextElement = element;
  runtime.navigationCallback = 303;
  runtime.textInputCallback = 1;
  runtime.sendTextInputState = value => {
    snapshots.push({
      anchor: value.selectionStart,
      focus: value.selectionEnd
    });
  };
  dynCallHandlers.set(303, (signature, args) => {
    navigationCalls.push({ signature, args: args.slice() });
    return 1;
  });

  const handledKeyDown = {
    key: 'ArrowUp',
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    preventDefaultCount: 0,
    stopImmediatePropagationCount: 0,
    preventDefault() {
      this.preventDefaultCount += 1;
    },
    stopImmediatePropagation() {
      this.stopImmediatePropagationCount += 1;
    },
    stopPropagation() {}
  };
  element.dispatch('keydown', handledKeyDown);
  assert.strictEqual(navigationCalls[0].signature, 'iiii');
  assert.strictEqual(navigationCalls[0].args[0], 2);
  assert.strictEqual(navigationCalls[0].args[1], 1);
  assert.strictEqual(navigationCalls[0].args[2], 0);
  assert.strictEqual(handledKeyDown.preventDefaultCount, 1);
  assert.strictEqual(handledKeyDown.stopImmediatePropagationCount, 1);

  element.dispatch('keyup', {
    key: 'ArrowUp',
    stopPropagation() {}
  });
  window.flushTimers();
  assert.strictEqual(snapshots.length, 0);

  dynCallHandlers.set(303, () => 0);
  element.dispatch('keydown', {
    key: 'ArrowDown',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    preventDefault() {
      throw new Error('Fallback navigation must not be prevented.');
    },
    stopImmediatePropagation() {
      throw new Error('Fallback navigation must not stop immediately.');
    },
    stopPropagation() {}
  });
  element.setSelectionRange(4, 4, 'forward');
  window.flushTimers();
  assert.deepStrictEqual(snapshots[0], { anchor: 4, focus: 4 });

  const callCountBeforeComposition = navigationCalls.length;
  snapshots.length = 0;
  runtime.isComposing = true;
  element.dispatch('keydown', {
    key: 'ArrowLeft',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    stopPropagation() {}
  });
  window.flushTimers();
  assert.strictEqual(navigationCalls.length, callCountBeforeComposition);
  assert.strictEqual(snapshots.length, 0);
}

function testClipboardEventsPreserveExactUnicode(harness) {
  const {
    canvas,
    context,
    dynCallHandlers,
    dynCalls,
    freedPointers,
    heap,
    library,
    runtime
  } = harness;
  const pastedValue = 'paste 中文😀 !@#$%^&*()\n{"key":"值"}';
  let callbackValue = null;
  runtime.pasteCallback = 101;
  dynCallHandlers.set(101, (signature, args) => {
    assert.strictEqual(signature, 'iii');
    callbackValue = new context.TextDecoder().decode(
      heap.subarray(args[0], args[0] + args[1])
    );
    return 1;
  });

  const pasteEvent = createClipboardEvent(canvas, pastedValue);
  runtime.handlePaste(pasteEvent);
  assert.strictEqual(callbackValue, pastedValue);
  assert.strictEqual(pasteEvent.preventDefaultCount, 1);
  assert.strictEqual(pasteEvent.stopImmediatePropagationCount, 1);
  assert.deepStrictEqual(freedPointers, [256]);

  runtime.ensureTextElements();
  const ignoredPaste = createClipboardEvent(runtime.multiLineInput, 'should stay native');
  runtime.handlePaste(ignoredPaste);
  assert.strictEqual(dynCalls.length, 1);
  assert.strictEqual(ignoredPaste.preventDefaultCount, 0);

  const copiedValue = 'copy 中文😀\nsecond line\\';
  runtime.copyCallback = 202;
  dynCallHandlers.set(202, signature => {
    assert.strictEqual(signature, 'i');
    const pointer = 1024;
    const byteLength = writeUtf8(harness, pointer, copiedValue);
    library.YvsimWebGLInput_SetCopyText(pointer, byteLength);
    return 1;
  });

  const copyEvent = createClipboardEvent(canvas, '');
  runtime.handleCopy(copyEvent);
  assert.strictEqual(copyEvent.getValue(), copiedValue);
  assert.strictEqual(copyEvent.preventDefaultCount, 1);
  assert.strictEqual(copyEvent.stopImmediatePropagationCount, 1);
}

function testClipboardIgnoresUnrelatedHtmlControls(harness) {
  const { canvas, document, dynCalls, runtime } = harness;
  runtime.pasteCallback = 111;
  runtime.copyCallback = 222;

  // 页面中与 Unity 无关的普通 HTML 输入控件。
  const externalInput = document.createElement('input');
  document.body.appendChild(externalInput);
  document.activeElement = externalInput;

  const externalPaste = createClipboardEvent(externalInput, 'external paste');
  runtime.handlePaste(externalPaste);
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(externalPaste.preventDefaultCount, 0);
  assert.strictEqual(externalPaste.stopImmediatePropagationCount, 0);

  const externalCopy = createClipboardEvent(externalInput, 'external copy');
  runtime.handleCopy(externalCopy);
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(externalCopy.getValue(), 'external copy');
  assert.strictEqual(externalCopy.preventDefaultCount, 0);
  assert.strictEqual(externalCopy.stopImmediatePropagationCount, 0);

  // Unity Canvas 聚焦时事件仍然必须被桥接处理。
  document.activeElement = canvas;
  const canvasPaste = createClipboardEvent(canvas, 'unity paste');
  runtime.handlePaste(canvasPaste);
  assert.strictEqual(canvasPaste.preventDefaultCount, 1);
}

function testConcurrentFullscreenRequestsOnlyCleanUpOwnWrapper(harness) {
  const { canvas, runtime } = harness;
  runtime.ensureTextElements();
  let rejectFirstRequest = null;
  let requestIndex = 0;
  canvas.requestFullscreen = function () {
    requestIndex += 1;
    if (requestIndex === 1) {
      return new Promise((resolve, reject) => {
        rejectFirstRequest = reject;
      });
    }

    return Promise.resolve();
  };

  runtime.installCanvasAndFullscreenHandlers();
  canvas.requestFullscreen();
  const firstWrapper = runtime.fullscreenWrapper;
  assert.ok(firstWrapper);

  canvas.requestFullscreen();
  const secondWrapper = runtime.fullscreenWrapper;
  assert.ok(secondWrapper);
  assert.strictEqual(secondWrapper, firstWrapper, 'reuse the connected editing host across requests');
  assert.strictEqual(canvas.parentNode, secondWrapper);

  // 旧请求的 reject 迟到，不能拆掉新请求的 wrapper。
  rejectFirstRequest(new Error('first fullscreen request failed'));
  return Promise.resolve()
    .then(() => Promise.resolve())
    .then(() => {
      assert.strictEqual(runtime.fullscreenWrapper, secondWrapper);
      assert.strictEqual(canvas.parentNode, secondWrapper);
    });
}

function testPointerCancelUsesCancelCallbackInsteadOfRelease(harness) {
  const { canvas, document, dynCallHandlers, library, runtime, window } = harness;
  runtime.ensureTextElements();
  runtime.activeTextElement = runtime.multiLineInput;
  let releaseCount = 0;
  let cancelCount = 0;
  dynCallHandlers.set(401, () => {
    releaseCount += 1;
    return 1;
  });
  dynCallHandlers.set(402, (signature, args) => {
    assert.strictEqual(signature, 'i');
    assert.strictEqual(args.length, 0);
    cancelCount += 1;
    return 1;
  });
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(401);
  library.YvsimWebGLInput_RegisterPointerCancelCallback(402);
  runtime.installCanvasAndFullscreenHandlers();
  document.activeElement = canvas;

  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 21 });
  window.dispatch('pointercancel', {
    isPrimary: true,
    pointerId: 21,
    target: canvas
  });
  assert.strictEqual(cancelCount, 1);
  assert.strictEqual(releaseCount, 0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(runtime.canvasPointerReleasePending, true);
  library.YvsimWebGLInput_CompletePointerInteraction();
  window.flushAnimationFrames();
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);

  // 真正的窗口失焦同样走 cancel 语义。
  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 22 });
  window.dispatch('blur', { target: runtime.multiLineInput });
  assert.strictEqual(cancelCount, 1);
  document.focused = false;
  window.dispatch('blur');
  assert.strictEqual(cancelCount, 2);
  assert.strictEqual(releaseCount, 0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  library.YvsimWebGLInput_CompletePointerInteraction();
  window.flushAnimationFrames();
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, canvas);
  document.focused = true;

  // 正常松开仍然走 release 恢复。
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 23
  });
  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 23,
    target: canvas
  });
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(document.activeElement, canvas);
  library.YvsimWebGLInput_CompletePointerInteraction();
  window.flushAnimationFrames();
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, runtime.multiLineInput);
  assert.strictEqual(releaseCount, 1);
  assert.strictEqual(cancelCount, 2);

  library.YvsimWebGLInput_UnregisterCallbacks();
  assert.strictEqual(runtime.pointerCancelCallback, 0);
}

function testPointerSelectionAuthorityWaitsForUnityCompletion(harness) {
  const {
    canvas,
    document,
    dynCalls,
    dynCallHandlers,
    library,
    runtime,
    window
  } = harness;
  const value = '0123456789 中文';
  const pointer = 1700;
  const length = writeUtf8(harness, pointer, value);
  let releaseCount = 0;
  let pointerDownCount = 0;
  dynCallHandlers.set(502, () => {
    releaseCount += 1;
    return 1;
  });
  dynCallHandlers.set(503, (signature, args) => {
    assert.strictEqual(signature, 'iiiii');
    assert.deepStrictEqual(Array.from(args), [480, 300, 0, 1]);
    pointerDownCount += 1;
    return 1;
  });
  library.YvsimWebGLInput_RegisterTextInputCallback(501);
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(502);
  library.YvsimWebGLInput_RegisterPointerDownCallback(503);
  runtime.installCanvasAndFullscreenHandlers();
  canvas.width = 960;
  canvas.height = 600;
  library.YvsimWebGLInput_BeginTextInput(
    pointer,
    length,
    2,
    8,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );

  const input = runtime.multiLineInput;
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 31,
    clientX: 410,
    clientY: 320,
    shiftKey: false,
    detail: 1
  });
  assert.strictEqual(pointerDownCount, 1);
  document.activeElement = canvas;

  // 拖动期间 DOM 仍可报告文字变化，但它保存的旧选区不能覆盖 Unity。
  input.setSelectionRange(0, 1, 'forward');
  input.dispatch('select');
  let textCalls = dynCalls.filter(call => call.callback === 501);
  assert.strictEqual(textCalls.length, 1);
  assert.strictEqual(textCalls[0].signature, 'viiiiii');
  assert.deepStrictEqual(Array.from(textCalls[0].args.slice(2)), [0, 1, 0, 0]);

  // Unity 的最终反向选区要一直保留到 release 握手结束。
  library.YvsimWebGLInput_UpdateTextInput(
    pointer,
    length,
    9,
    3,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(input.selectionStart, 3);
  assert.strictEqual(input.selectionEnd, 9);
  assert.strictEqual(input.selectionDirection, 'backward');
  assert.strictEqual(document.activeElement, canvas);

  const callsBeforeModifiers = dynCalls.length;
  input.dispatch('keydown', createKeyboardEvent({ key: 'Control', ctrlKey: true }));
  input.dispatch('keyup', createKeyboardEvent({ key: 'Control' }));
  window.flushTimers(0);
  assert.strictEqual(dynCalls.length, callsBeforeModifiers);

  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 31,
    target: canvas
  });
  window.flushTimers(0);
  assert.strictEqual(releaseCount, 1);
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(document.activeElement, canvas);

  library.YvsimWebGLInput_CompletePointerInteraction();
  window.flushAnimationFrames();
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, input);
  assert.strictEqual(input.selectionStart, 3);
  assert.strictEqual(input.selectionEnd, 9);
  assert.strictEqual(input.selectionDirection, 'backward');

  input.dispatch('select');
  textCalls = dynCalls.filter(call => call.callback === 501);
  assert.strictEqual(textCalls.length, 2);
  assert.deepStrictEqual(Array.from(textCalls[1].args.slice(2)), [9, 3, 1, 0]);

  library.YvsimWebGLInput_UnregisterCallbacks();
  assert.strictEqual(runtime.pointerDownCallback, 0);
}

function testSingleAndMultilineInputLifecycle(harness) {
  const { library, runtime } = harness;
  const singleValue = 'single 中文😀';
  const singlePointer = 1200;
  const singleLength = writeUtf8(harness, singlePointer, singleValue);
  library.YvsimWebGLInput_BeginTextInput(
    singlePointer,
    singleLength,
    5,
    2,
    0,
    100,
    200,
    400,
    80,
    1000,
    500
  );

  const single = runtime.singleLineInput;
  assert.strictEqual(runtime.activeTextElement, single);
  assert.strictEqual(single.value, singleValue);
  assert.strictEqual(single.style.display, 'block');
  assert.strictEqual(single.selectionStart, 2);
  assert.strictEqual(single.selectionEnd, 5);
  assert.strictEqual(single.selectionDirection, 'backward');
  assert.strictEqual(single.style.left, '90px');
  assert.strictEqual(single.style.top, '284px');
  assert.strictEqual(single.style.width, '320px');
  assert.strictEqual(single.style.height, '96px');

  const multilineValue = 'AAA\n中文😀\nCCC';
  const multilinePointer = 1600;
  const multilineLength = writeUtf8(harness, multilinePointer, multilineValue);
  library.YvsimWebGLInput_BeginTextInput(
    multilinePointer,
    multilineLength,
    multilineValue.length,
    multilineValue.length,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );

  const multiline = runtime.multiLineInput;
  assert.strictEqual(single.style.display, 'block', 'inactive editing host must retain native history');
  assert.strictEqual(single.style.left, '-10000px');
  assert.strictEqual(single.style.opacity, '0');
  assert.ok(single.blurCount > 0);
  assert.strictEqual(runtime.activeTextElement, multiline);
  assert.strictEqual(multiline.value, multilineValue);
  assert.strictEqual(multiline.style.display, 'block');

  runtime.isComposing = true;
  const stalePointer = 2000;
  const staleLength = writeUtf8(harness, stalePointer, 'stale C# value');
  library.YvsimWebGLInput_UpdateTextInput(
    stalePointer,
    staleLength,
    0,
    0,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(multiline.value, multilineValue);

  library.YvsimWebGLInput_EndTextInput();
  assert.strictEqual(runtime.activeTextElement, null);
  assert.strictEqual(multiline.style.display, 'block', 'inactive editing host must retain native history');
  assert.strictEqual(multiline.style.left, '-10000px');
  assert.strictEqual(multiline.style.opacity, '0');
  assert.ok(multiline.blurCount > 0);
}

function testCanvasPointerAndWindowEventsRestoreFocus(harness) {
  const {
    canvas,
    consoleErrors,
    document,
    dynCallHandlers,
    library,
    runtime,
    window
  } = harness;
  runtime.ensureTextElements();
  runtime.activeTextElement = runtime.multiLineInput;
  let pointerReleaseRecoveryCount = 0;
  dynCallHandlers.set(303, (signature, args) => {
    assert.strictEqual(signature, 'i');
    assert.strictEqual(args.length, 0);
    pointerReleaseRecoveryCount += 1;
    return 1;
  });
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(303);
  canvas.width = 960;
  canvas.height = 600;
  runtime.installCanvasAndFullscreenHandlers();
  document.activeElement = canvas;

  const focusCountBeforePointerDown = runtime.multiLineInput.focusCount;
  canvas.dispatch('pointerdown', {
    button: 0,
    buttons: 1,
    isPrimary: true,
    pointerId: 7
  });
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(canvas.hasPointerCapture(7), false);

  window.dispatch('mouseup', { button: 2, buttons: 0, target: canvas });
  window.dispatch('pointerup', {
    button: 0,
    buttons: 0,
    isPrimary: false,
    pointerType: 'mouse',
    pointerId: 7,
    target: canvas
  });
  window.dispatch('pointerup', {
    button: 0,
    buttons: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 70,
    target: canvas
  });
  window.dispatch('touchend', { target: canvas });
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  assert.strictEqual(pointerReleaseRecoveryCount, 0);

  runtime.focusActiveTextElement();
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.strictEqual(document.activeElement, canvas);
  assert.strictEqual(runtime.multiLineInput.focusCount, focusCountBeforePointerDown);

  const pointer = 2048;
  const length = writeUtf8(harness, pointer, 'drag selection update');
  library.YvsimWebGLInput_UpdateTextInput(
    pointer,
    length,
    length,
    length,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(document.activeElement, canvas);
  assert.strictEqual(runtime.multiLineInput.focusCount, focusCountBeforePointerDown);

  window.dispatch('pointerup', {
    button: 0,
    buttons: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 7,
    target: canvas
  });
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(pointerReleaseRecoveryCount, 0);
  window.dispatch('mouseup', {
    button: 0,
    buttons: 0,
    target: canvas
  });
  window.flushTimers();
  assert.strictEqual(pointerReleaseRecoveryCount, 1);
  assert.strictEqual(document.activeElement, canvas);
  window.flushAnimationFrames();
  assert.strictEqual(document.activeElement, canvas);
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, runtime.multiLineInput);
  assert.strictEqual(pointerReleaseRecoveryCount, 1);

  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 8 });
  window.dispatch('pointercancel', { pointerId: 8, target: canvas });
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, runtime.multiLineInput);

  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', { button: 2, isPrimary: true, pointerId: 9 });
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);

  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 10 });
  window.dispatch('pointerup', { pointerId: 10, target: canvas });
  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 11 });
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(document.activeElement, canvas);
  assert.strictEqual(pointerReleaseRecoveryCount, 1);
  window.dispatch('pointerup', { pointerId: 11, target: canvas });
  window.flushAnimationFrames();
  window.flushTimers();
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, runtime.multiLineInput);
  assert.strictEqual(pointerReleaseRecoveryCount, 2);

  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', { button: 0, isPrimary: true, pointerId: 12 });
  window.dispatch('blur', { target: runtime.multiLineInput });
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  assert.strictEqual(document.activeElement, canvas);
  window.dispatch('blur');
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  assert.strictEqual(document.activeElement, canvas);

  runtime.multiLineInput.blur();
  window.dispatch('resize');
  window.flushTimers();
  assert.strictEqual(document.activeElement, runtime.multiLineInput);

  runtime.multiLineInput.blur();
  window.dispatch('focus');
  window.flushTimers();
  assert.strictEqual(document.activeElement, runtime.multiLineInput);

  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 13
  });
  // Selecting another Unity control can end the browser text-input session
  // before pointerup. Recovery still belongs to the session that began while
  // the text input was active.
  runtime.activeTextElement = null;
  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 13,
    target: canvas
  });
  window.flushAnimationFrames();
  window.flushTimers();
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  assert.strictEqual(pointerReleaseRecoveryCount, 3);

  document.activeElement = canvas;
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 131
  });
  assert.strictEqual(runtime.canvasPointerInteractionHadTextInput, false);
  library.YvsimWebGLInput_BeginTextInput(
    pointer,
    length,
    length,
    length,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(runtime.canvasPointerInteractionHadTextInput, true);
  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 131,
    target: canvas
  });
  window.flushTimers();
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(pointerReleaseRecoveryCount, 4);

  runtime.activeTextElement = runtime.multiLineInput;
  dynCallHandlers.set(304, () => {
    throw new Error('expected callback failure');
  });
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(304);
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 14
  });
  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 14,
    target: canvas
  });
  window.flushAnimationFrames();
  window.flushTimers();
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, runtime.multiLineInput);
  assert.strictEqual(consoleErrors.length, 1);

  library.YvsimWebGLInput_RegisterPointerReleaseCallback(303);
  runtime.multiLineInput.blur();
  document.activeElement = canvas;
  canvas.dispatch('pointerdown', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 15
  });
  window.dispatch('pointerup', {
    button: 0,
    isPrimary: true,
    pointerType: 'mouse',
    pointerId: 15,
    target: canvas
  });
  library.YvsimWebGLInput_UnregisterCallbacks();
  window.flushAnimationFrames();
  window.flushTimers();
  window.flushAnimationFrames();
  window.flushTimers();
  assert.strictEqual(runtime.pointerReleaseCallback, 0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(document.activeElement, canvas);
  assert.strictEqual(pointerReleaseRecoveryCount, 4);
}

function testFullscreenHostRemountAndRefocus(harness) {
  const { document, runtime, window } = harness;
  runtime.ensureTextElements();
  const input = runtime.multiLineInput;
  runtime.activeTextElement = input;
  assert.strictEqual(input.parentNode, document.body);

  const unityFullscreenContainer = new FakeNode('div', document);
  document.body.appendChild(unityFullscreenContainer);
  unityFullscreenContainer.appendChild(harness.canvas);
  document.fullscreenElement = unityFullscreenContainer;
  runtime.installCanvasAndFullscreenHandlers();
  document.dispatch('fullscreenchange');
  window.flushTimers();
  assert.strictEqual(runtime.singleLineInput.parentNode, unityFullscreenContainer);
  assert.strictEqual(runtime.multiLineInput.parentNode, unityFullscreenContainer);
  assert.ok(input.focusCount > 0);

  document.fullscreenElement = null;
  document.dispatch('fullscreenchange');
  window.flushTimers();
  assert.strictEqual(runtime.singleLineInput.parentNode, document.body);
  assert.strictEqual(runtime.multiLineInput.parentNode, document.body);

  document.fullscreenElement = harness.canvas;
  document.dispatch('fullscreenchange');
  window.flushTimers();
  assert.strictEqual(runtime.singleLineInput.parentNode, harness.canvas);
  assert.strictEqual(runtime.multiLineInput.parentNode, harness.canvas);
  assert.strictEqual(document.activeElement, input);
}

function testCanvasFullscreenRequestUsesSiblingWrapper(harness) {
  const { canvas, document, runtime, window } = harness;
  runtime.ensureTextElements();
  runtime.activeTextElement = runtime.multiLineInput;
  canvas.width = 960;
  canvas.height = 600;
  canvas.style.width = '960px';
  canvas.style.height = '600px';
  canvas.style.display = 'inline-block';
  canvas.style.margin = '7px';
  canvas.style.minWidth = '320px';
  canvas.style.maxWidth = '1280px';
  canvas.style.minHeight = '200px';
  canvas.style.maxHeight = '720px';
  canvas.style.boxSizing = 'content-box';
  canvas.style.objectFit = 'fill';
  let requestedTarget = null;
  let childrenAtRequest = null;
  let canvasStyleAtRequest = null;
  const nativeRequest = function () {
    requestedTarget = this;
    childrenAtRequest = this.children.slice();
    canvasStyleAtRequest = {
      width: canvas.style.width,
      height: canvas.style.height,
      display: canvas.style.display,
      margin: canvas.style.margin,
      minWidth: canvas.style.minWidth,
      maxWidth: canvas.style.maxWidth,
      minHeight: canvas.style.minHeight,
      maxHeight: canvas.style.maxHeight,
      boxSizing: canvas.style.boxSizing,
      objectFit: canvas.style.objectFit
    };
    document.fullscreenElement = this;
    return Promise.resolve();
  };
  canvas.requestFullscreen = nativeRequest;

  runtime.installCanvasAndFullscreenHandlers();
  const wrappedRequest = canvas.requestFullscreen;
  assert.notStrictEqual(wrappedRequest, nativeRequest);
  canvas.requestFullscreen();

  const wrapper = runtime.fullscreenWrapper;
  assert.ok(wrapper);
  assert.strictEqual(requestedTarget, wrapper);
  assert.notStrictEqual(requestedTarget, canvas);
  assert.strictEqual(wrapper.attributes['data-yvsim-webgl-fullscreen-host'], 'true');
  assert.strictEqual(wrapper.style.position, 'fixed');
  assert.strictEqual(wrapper.style.left, '0');
  assert.strictEqual(wrapper.style.top, '0');
  assert.strictEqual(wrapper.style.right, '0');
  assert.strictEqual(wrapper.style.bottom, '0');
  assert.strictEqual(wrapper.style.width, '100%');
  assert.strictEqual(wrapper.style.height, '100%');
  assert.strictEqual(wrapper.style.overflow, 'hidden');
  assert.strictEqual(wrapper.style.display, 'flex');
  assert.strictEqual(wrapper.style.alignItems, 'center');
  assert.strictEqual(wrapper.style.justifyContent, 'center');
  assert.strictEqual(canvas.parentNode, wrapper);
  assert.strictEqual(runtime.singleLineInput.parentNode, wrapper);
  assert.strictEqual(runtime.multiLineInput.parentNode, wrapper);
  assert.ok(childrenAtRequest.includes(canvas));
  assert.ok(childrenAtRequest.includes(runtime.multiLineInput));
  assert.deepStrictEqual(canvasStyleAtRequest, {
    width: '1728px',
    height: '1080px',
    display: 'block',
    margin: '0',
    minWidth: '0',
    maxWidth: 'none',
    minHeight: '0',
    maxHeight: 'none',
    boxSizing: 'border-box',
    objectFit: 'fill'
  });

  canvas.style.width = '640px';
  canvas.style.height = '480px';
  canvas.width = 1920;
  canvas.height = 1080;
  document.dispatch('fullscreenchange');
  assert.strictEqual(canvas.style.width, '1920px');
  assert.strictEqual(canvas.style.height, '1080px');
  assert.strictEqual(canvas.getBoundingClientRect().width, 1920);
  assert.strictEqual(canvas.getBoundingClientRect().height, 1080);

  document.fullscreenElement = null;
  document.dispatch('fullscreenchange');
  window.flushTimers();
  assert.strictEqual(runtime.fullscreenWrapper, null);
  assert.strictEqual(canvas.parentNode, document.body);
  assert.strictEqual(runtime.textHost, wrapper);
  assert.strictEqual(wrapper.parentNode, document.body);
  assert.strictEqual(wrapper.style.width, '0');
  assert.strictEqual(wrapper.style.pointerEvents, 'none');
  assert.strictEqual(runtime.singleLineInput.parentNode, wrapper);
  assert.strictEqual(runtime.multiLineInput.parentNode, wrapper);
  assert.strictEqual(canvas.requestFullscreen, wrappedRequest);
  assert.strictEqual(canvas.style.width, '960px');
  assert.strictEqual(canvas.style.height, '600px');
  assert.strictEqual(canvas.style.display, 'inline-block');
  assert.strictEqual(canvas.style.margin, '7px');
  assert.strictEqual(canvas.style.minWidth, '320px');
  assert.strictEqual(canvas.style.maxWidth, '1280px');
  assert.strictEqual(canvas.style.minHeight, '200px');
  assert.strictEqual(canvas.style.maxHeight, '720px');
  assert.strictEqual(canvas.style.boxSizing, 'content-box');
  assert.strictEqual(canvas.style.objectFit, 'fill');
  assert.strictEqual(canvas.width, 1920);
  assert.strictEqual(canvas.height, 1080);

  runtime.removeHandlers();
  assert.strictEqual(canvas.requestFullscreen, nativeRequest);
}

function testCanvasFullscreenManualEditingAndClipboard(harness) {
  const { canvas, document, runtime, window } = harness;
  const snapshots = [];
  runtime.ensureTextElements();
  document.fullscreenElement = canvas;
  runtime.mountTextElements();
  const input = runtime.multiLineInput;
  runtime.activeTextElement = input;
  runtime.textInputCallback = 1;
  runtime.sendTextInputState = element => {
    snapshots.push({
      text: element.value,
      anchor: runtime.getSelection(element).anchor,
      focus: runtime.getSelection(element).focus
    });
  };

  input.value = 'A\uD83D\uDE00B\nCD';
  input.setSelectionRange(1, 1, 'forward');
  const insertEvent = createBeforeInputEvent('insertText', '\u4E2D\u6587');
  input.dispatch('beforeinput', insertEvent);
  assert.strictEqual(input.value, 'A\u4E2D\u6587\uD83D\uDE00B\nCD');
  assert.strictEqual(runtime.getSelection(input).anchor, 3);
  assert.strictEqual(runtime.getSelection(input).focus, 3);
  assert.strictEqual(insertEvent.preventDefaultCount, 1);
  assert.strictEqual(insertEvent.stopImmediatePropagationCount, 1);

  input.setSelectionRange(5, 5, 'forward');
  const deleteEvent = createBeforeInputEvent('deleteContentBackward', null);
  input.dispatch('beforeinput', deleteEvent);
  assert.strictEqual(input.value, 'A\u4E2D\u6587B\nCD');
  assert.strictEqual(runtime.getSelection(input).anchor, 3);
  assert.strictEqual(runtime.getSelection(input).focus, 3);

  input.dispatch('compositionstart', {});
  input.dispatch('compositionend', { data: '\u8F93\u5165' });
  assert.strictEqual(input.value, 'A\u4E2D\u6587\u8F93\u5165B\nCD');
  assert.strictEqual(runtime.getSelection(input).anchor, 5);
  assert.strictEqual(runtime.getSelection(input).focus, 5);

  const pasteEvent = createClipboardEvent(input, '\u7C98\u8D34\n\u884C');
  input.dispatch('paste', pasteEvent);
  assert.strictEqual(input.value, 'A\u4E2D\u6587\u8F93\u5165\u7C98\u8D34\n\u884CB\nCD');
  assert.strictEqual(pasteEvent.preventDefaultCount, 1);
  assert.strictEqual(pasteEvent.stopImmediatePropagationCount, 1);

  input.setSelectionRange(0, 3, 'forward');
  const copyEvent = createClipboardEvent(input, '');
  input.dispatch('copy', copyEvent);
  assert.strictEqual(copyEvent.getValue(), 'A\u4E2D\u6587');
  assert.strictEqual(copyEvent.preventDefaultCount, 1);

  const cutStart = input.value.indexOf('\u8F93\u5165');
  input.setSelectionRange(cutStart, cutStart + 2, 'forward');
  const cutEvent = createClipboardEvent(input, '');
  input.dispatch('cut', cutEvent);
  assert.strictEqual(cutEvent.getValue(), '\u8F93\u5165');
  assert.strictEqual(input.value, 'A\u4E2D\u6587\u7C98\u8D34\n\u884CB\nCD');

  input.setSelectionRange(input.value.length, input.value.length, 'forward');
  input.dispatch('keydown', {
    key: 'x',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    stopPropagation() {}
  });
  window.flushTimers();
  assert.strictEqual(input.value, 'A\u4E2D\u6587\u7C98\u8D34\n\u884CB\nCDx');
  assert.ok(snapshots.length >= 6);
}

function testEnterKeysDelegateToUnityForEveryLineMode(harness) {
  const { dynCallHandlers, library, runtime, window } = harness;
  const valuePointer = 2600;
  const valueLength = writeUtf8(harness, valuePointer, '中文 input');
  const callbackCalls = [];
  const order = [];
  let callbackResult = 1;

  library.YvsimWebGLInput_RegisterEnterKeyCallback(909);
  runtime.sendTextInputState = element => {
    order.push('sync:' + element.value);
  };
  dynCallHandlers.set(909, (signature, args) => {
    order.push('enter');
    callbackCalls.push({ signature, args: Array.from(args) });
    return callbackResult;
  });

  function begin(lineMode) {
    library.YvsimWebGLInput_BeginTextInput(
      valuePointer,
      valueLength,
      8,
      8,
      lineMode,
      0,
      0,
      500,
      200,
      1000,
      500
    );
    order.length = 0;
    return runtime.activeTextElement;
  }

  let element = begin(0);
  let enter = createKeyboardEvent({ key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
  element.dispatch('keydown', enter);
  assert.deepStrictEqual(order, ['sync:中文 input', 'enter']);
  assert.deepStrictEqual(callbackCalls[0], { signature: 'iii', args: [0, 0] });
  assert.strictEqual(enter.preventDefaultCount, 1);
  assert.strictEqual(enter.stopImmediatePropagationCount, 1);
  window.flushTimers();

  element = begin(1);
  enter = createKeyboardEvent({
    key: 'Enter',
    code: 'NumpadEnter',
    shiftKey: true,
    ctrlKey: true,
    altKey: true,
    metaKey: true
  });
  element.dispatch('keydown', enter);
  assert.deepStrictEqual(callbackCalls[1], { signature: 'iii', args: [1, 15] });
  assert.strictEqual(enter.preventDefaultCount, 1);
  window.flushTimers();

  element = begin(2);
  enter = createKeyboardEvent({ keyCode: 13 });
  element.dispatch('keydown', enter);
  assert.deepStrictEqual(callbackCalls[2], { signature: 'iii', args: [0, 0] });
  assert.strictEqual(enter.preventDefaultCount, 1);
  window.flushTimers();

  const callsBeforeRejected = callbackCalls.length;
  callbackResult = 0;
  enter = createKeyboardEvent({ which: 13 });
  element.dispatch('keydown', enter);
  assert.strictEqual(callbackCalls.length, callsBeforeRejected + 1);
  assert.strictEqual(enter.preventDefaultCount, 0);
  assert.strictEqual(enter.stopImmediatePropagationCount, 0);
  window.flushTimers();

  callbackResult = 1;
  const callsBeforeComposition = callbackCalls.length;
  runtime.isComposing = true;
  element.dispatch('keydown', createKeyboardEvent({ key: 'Enter', keyCode: 13 }));
  runtime.isComposing = false;
  element.dispatch('keydown', createKeyboardEvent({ key: 'Enter', isComposing: true }));
  element.dispatch('keydown', createKeyboardEvent({ key: 'Enter', keyCode: 229 }));
  window.flushTimers();
  assert.strictEqual(callbackCalls.length, callsBeforeComposition);

  const callsBeforeFallback = callbackCalls.length;
  const beforeInput = createBeforeInputEvent('insertParagraph', null);
  element.dispatch('beforeinput', beforeInput);
  assert.strictEqual(callbackCalls.length, callsBeforeFallback + 1);
  assert.strictEqual(beforeInput.preventDefaultCount, 1);

  const callsBeforeDeduplication = callbackCalls.length;
  enter = createKeyboardEvent({ key: 'Enter' });
  element.dispatch('keydown', enter);
  const duplicateBeforeInput = createBeforeInputEvent('insertLineBreak', null);
  element.dispatch('beforeinput', duplicateBeforeInput);
  assert.strictEqual(callbackCalls.length, callsBeforeDeduplication + 1);
  assert.strictEqual(duplicateBeforeInput.preventDefaultCount, 1);
  window.flushTimers();

  const textarea = begin(1);
  library.YvsimWebGLInput_UpdateTextInput(
    valuePointer,
    valueLength,
    8,
    8,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(runtime.activeTextElement, textarea);
  assert.strictEqual(runtime.activeLineMode, 2);
}

function testEndedInputSessionIgnoresOldKeydownFallback(harness) {
  const { canvas, document, library, runtime, window } = harness;
  const valuePointer = 3000;
  const valueLength = writeUtf8(harness, valuePointer, 'A');
  runtime.ensureTextElements();
  document.fullscreenElement = canvas;
  runtime.mountTextElements();
  runtime.activeTextElement = runtime.multiLineInput;
  runtime.activeLineMode = 2;
  runtime.textInputCallback = 1;
  runtime.multiLineInput.value = 'A';
  runtime.multiLineInput.setSelectionRange(1, 1, 'forward');

  runtime.multiLineInput.dispatch('keydown', createKeyboardEvent({ key: 'x' }));
  runtime.endTextInput();
  library.YvsimWebGLInput_BeginTextInput(
    valuePointer,
    valueLength,
    1,
    1,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  window.flushTimers();
  assert.strictEqual(runtime.multiLineInput.value, 'A');
}

function testStaleCompositionCannotWriteNewInputSession(harness) {
  const { library, runtime } = harness;
  const oldPointer = 3200;
  const newPointer = 3300;
  const oldLength = writeUtf8(harness, oldPointer, 'old');
  const newLength = writeUtf8(harness, newPointer, 'new');
  const snapshots = [];

  runtime.sendTextInputState = element => {
    snapshots.push(element.value);
  };

  library.YvsimWebGLInput_BeginTextInput(
    oldPointer,
    oldLength,
    3,
    3,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  const oldElement = runtime.activeTextElement;
  oldElement.dispatch('compositionstart', {});
  const originalBlur = oldElement.blur.bind(oldElement);
  oldElement.blur = () => {
    originalBlur();
    oldElement.value = 'old composition';
    oldElement.dispatch('compositionend', { data: 'old composition' });
  };

  library.YvsimWebGLInput_BeginTextInput(
    newPointer,
    newLength,
    3,
    3,
    0,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(runtime.activeTextElement, runtime.singleLineInput);
  assert.deepStrictEqual(snapshots, []);

  const reusedElement = runtime.activeTextElement;
  reusedElement.dispatch('compositionstart', {});
  const previousSessionId = runtime.textInputSessionId;
  library.YvsimWebGLInput_BeginTextInput(
    newPointer,
    newLength,
    3,
    3,
    0,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.ok(runtime.textInputSessionId > previousSessionId);
  reusedElement.dispatch('compositionend', { data: 'stale' });
  assert.deepStrictEqual(snapshots, []);
  assert.strictEqual(runtime.isComposing, false);
}

function testTextInputReleasesPointerLock(harness) {
  const { canvas, document, library, runtime, window } = harness;
  const valuePointer = 2400;
  const valueLength = writeUtf8(harness, valuePointer, 'pointer lock test');
  document.pointerLockElement = canvas;

  library.YvsimWebGLInput_BeginTextInput(
    valuePointer,
    valueLength,
    0,
    0,
    2,
    0,
    0,
    500,
    200,
    1000,
    500
  );
  assert.strictEqual(document.pointerLockElement, null);
  assert.strictEqual(document.exitPointerLockCount, 1);

  runtime.installCanvasAndFullscreenHandlers();
  document.pointerLockElement = canvas;
  document.dispatch('pointerlockchange');
  assert.strictEqual(document.pointerLockElement, null);
  assert.strictEqual(document.exitPointerLockCount, 2);
  window.flushTimers();
  assert.strictEqual(document.activeElement, runtime.multiLineInput);
}

function beginOwnedInput(harness, owner, value, lineMode) {
  const pointer = 1024;
  const length = writeUtf8(harness, pointer, value);
  if (typeof harness.library.YvsimWebGLInput_SetTextInputOwner === 'function') {
    harness.library.YvsimWebGLInput_SetTextInputOwner(owner);
  }
  harness.library.YvsimWebGLInput_BeginTextInput(
    pointer, length, value.length, value.length, lineMode || 0,
    0, 0, 500, 200, 1000, 500
  );
  return harness.runtime.activeTextElement;
}

function testInputOwnersRetainIndependentNativeEditingElements(harness) {
  const { runtime, library, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const first = beginOwnedInput(harness, 101, 'UGUI 起点', 0);
  first.value = 'UGUI 中文😀';
  first.setSelectionRange(5, 7, 'backward');
  library.YvsimWebGLInput_EndTextInput();
  const second = beginOwnedInput(harness, 202, 'TMP 起点', 0);
  assert.notStrictEqual(second, first, 'native undo must retain distinct DOM targets for different Unity controls');
  second.value = 'TMP 已修改';
  const beforeStaleEvent = dynCalls.length;
  first.dispatch('input');
  assert.strictEqual(dynCalls.length, beforeStaleEvent, 'inactive owner cannot write to the current control');
  first.value = 'UGUI 撤销';
  first.dispatch('input', { inputType: 'historyUndo' });
  assert.strictEqual(dynCalls.length, beforeStaleEvent + 1);
  assert.strictEqual(dynCalls[dynCalls.length - 1].args[5], 101, 'native history callback keeps its actual owner');
  assert.strictEqual(runtime.activeTextElement, second);
  assert.strictEqual(second.value, 'TMP 已修改');
  first.value = 'UGUI 中文😀';
  first.dispatch('input', { inputType: 'historyRedo' });
  library.YvsimWebGLInput_EndTextInput();
  const returned = beginOwnedInput(harness, 101, 'UGUI 中文😀', 0);
  assert.strictEqual(returned, first, 'refocusing keeps the native element and its browser editing history');
  assert.strictEqual(returned.value, 'UGUI 中文😀');
  const multiline = beginOwnedInput(harness, 303, '多行\n起点', 2);
  beginOwnedInput(harness, 404, '其他多行', 1);
  assert.strictEqual(beginOwnedInput(harness, 303, '多行\n起点', 2), multiline);
  assert.strictEqual(runtime.activeTextElement, multiline);
}

function testInputOwnerHistorySurvivesFullscreenHostAndOwnerCleanup(harness) {
  const { runtime, library, document } = harness;
  const first = beginOwnedInput(harness, 101, '第一个', 0);
  const second = beginOwnedInput(harness, 202, '第二个', 2);
  runtime.requestFullscreenThroughWrapper(function () { document.fullscreenElement = this; }, 'requestFullscreen', []);
  assert.strictEqual(first.parentNode, runtime.fullscreenWrapper, 'inactive input stays mounted during fullscreen');
  assert.strictEqual(second.parentNode, runtime.fullscreenWrapper);
  document.fullscreenElement = null;
  runtime.cleanupFullscreenWrapper();
  assert.strictEqual(runtime.textHost.parentNode, document.body);
  assert.strictEqual(first.parentNode, runtime.textHost, 'cleanup must not discard inactive native history elements');
  assert.strictEqual(second.parentNode, runtime.textHost);
  library.YvsimWebGLInput_ReleaseTextInputOwner(101);
  assert.strictEqual(first.parentNode, null);
  assert.strictEqual(runtime.activeTextElement, second, 'destroyed inactive owner must not end the active session');
  library.YvsimWebGLInput_ReleaseTextInputOwner(202);
  assert.strictEqual(second.parentNode, null);
  assert.strictEqual(runtime.activeTextElement, null);
  runtime.removeTextElements();
  assert.strictEqual(Object.keys(runtime.textInputOwners).length, 0);
}

function testLeadingUnicodeBomIsText(harness) {
  const { library, runtime } = harness;
  const value = '\uFEFF中文';
  const input = beginOwnedInput(harness, 101, value, 0);
  assert.strictEqual(input.value, value);
  assert.strictEqual(input.selectionStart, value.length);
  library.YvsimWebGLInput_SetCopyText(1024, writeUtf8(harness, 1024, value));
  assert.strictEqual(runtime.copyText, value);
}

function testHostPageKeepsFocusDuringUnityRecovery(harness) {
  const { canvas, document, library, window } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const input = beginOwnedInput(harness, 101, 'abc', 0);
  const external = document.createElement('input');
  document.body.appendChild(external);
  external.focus();
  library.YvsimWebGLInput_EnsureTextInputFocus();
  window.dispatch('resize', {});
  window.flushTimers();
  assert.ok(document.activeElement === external, 'Unity must not steal focus from the host page');
  canvas.focus();
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.ok(document.activeElement === input, 'returning to the canvas restores Unity input');
}

function testMouseDownCorrectsPointerDoubleClickCount(harness) {
  const { canvas, dynCalls, library, runtime } = harness;
  canvas.width = 1000;
  canvas.height = 500;
  library.YvsimWebGLInput_RegisterPointerDownCallback(603);
  const point = { button: 0, clientX: 72, clientY: 300 };
  canvas.dispatch('pointerdown', { ...point, pointerId: 1, pointerType: 'mouse', detail: 0 });
  const session = runtime.canvasPointerInteractionSessionId;
  canvas.dispatch('mousedown', { ...point, detail: 2 });
  assert.strictEqual(dynCalls[dynCalls.length - 1].args[3], 2);
  assert.strictEqual(runtime.canvasPointerInteractionSessionId, session);
}

function testEmptyPastePreservesSelection(harness) {
  const { canvas, document, dynCalls, library, runtime } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const input = beginOwnedInput(harness, 101, 'abcdef', 0);
  input.setSelectionRange(1, 4, 'forward');
  const nativePaste = createClipboardEvent(input, 'text');
  input.dispatch('paste', nativePaste);
  assert.strictEqual(nativePaste.preventDefaultCount, 0);
  for (const host of [null, canvas]) {
    document.fullscreenElement = host;
    runtime.mountTextElements();
    for (const value of ['', '\r\n']) {
      const event = createClipboardEvent(input, value);
      event.clipboardData.types = value ? ['text/plain'] : ['Files'];
      input.dispatch('paste', event);
      assert.strictEqual(event.preventDefaultCount, 1);
      assert.strictEqual(input.value, 'abcdef');
      assert.strictEqual(input.selectionStart, 1);
      assert.strictEqual(input.selectionEnd, 4);
    }
  }
  runtime.pasteCallback = 777;
  runtime.handlePaste(createClipboardEvent(canvas, ''));
  assert.strictEqual(dynCalls.length, 0);
}

function testImeBoundaryKeysStayNative(harness) {
  const { canvas, document, dynCalls, library, window } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  library.YvsimWebGLInput_RegisterNavigationCallback(602);
  document.fullscreenElement = canvas;
  const input = beginOwnedInput(harness, 101, 'abc', 0);
  for (const marker of [{ isComposing: true }, { keyCode: 229 }, { which: 229 }]) {
    for (const key of ['ArrowLeft', 'x']) {
      const event = createKeyboardEvent({ key, ...marker });
      input.dispatch('keydown', event);
      input.dispatch('keyup', createKeyboardEvent({ key, ...marker }));
      window.flushTimers();
      assert.strictEqual(event.preventDefaultCount, 0);
    }
    const before = Object.assign(createBeforeInputEvent('insertText', 'x'), marker);
    input.dispatch('beforeinput', before);
    assert.strictEqual(before.preventDefaultCount, 0);
  }
  assert.strictEqual(input.value, 'abc');
  assert.strictEqual(dynCalls.length, 0);
}

function testImeOnlyPublishesCommittedText(harness) {
  const { canvas, context, document, dynCalls, heap, library, window } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const input = beginOwnedInput(harness, 101, 'abc', 0);
  input.dispatch('input', { isComposing: true });
  input.dispatch('compositionstart');
  input.value = 'abcni';
  input.dispatch('input', { isComposing: true, inputType: 'insertCompositionText' });
  input.dispatch('input', {});
  input.dispatch('selectionchange');
  input.dispatch('select');
  assert.strictEqual(dynCalls.length, 0);
  input.value = 'abc你';
  input.setSelectionRange(4, 4);
  input.dispatch('compositionend', { data: '你' });
  assert.strictEqual(dynCalls.length, 1);
  const [pointer, length] = dynCalls[0].args;
  assert.strictEqual(new context.TextDecoder().decode(heap.subarray(pointer, pointer + length)), 'abc你');

  document.fullscreenElement = canvas;
  input.dispatch('keydown', createKeyboardEvent({ key: 'n' }));
  input.dispatch('compositionstart');
  input.dispatch('compositionend', { data: '' });
  window.flushTimers();
  assert.strictEqual(input.value, 'abc你', 'a cancelled IME must not replay the original key');
}

function testTouchOwnerSurvivesOtherFingers(harness) {
  const { canvas, window, runtime, library, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterPointerDownCallback(41);
  library.YvsimWebGLInput_RegisterPointerCancelCallback(42);
  beginOwnedInput(harness, 12, 'abc', 0);
  canvas.width = 800;
  canvas.height = 600;
  const outside = { identifier: 9, clientX: 25, clientY: 34 };
  const owner = { identifier: 0, clientX: 110, clientY: 120 };
  const other = { identifier: 7, clientX: 230, clientY: 210 };
  canvas.dispatch('touchstart', { touches: [outside, owner], changedTouches: [owner] });
  assert.deepStrictEqual(Array.from(dynCalls[0].args), [100, 500, 0, 1]);
  canvas.dispatch('touchstart', { touches: [owner, other], changedTouches: [other] });
  window.dispatch('touchend', { changedTouches: [other], touches: [owner] });
  window.dispatch('touchcancel', { changedTouches: [outside], touches: [owner] });
  window.dispatch('touchend', { touches: [owner] });
  assert.strictEqual(dynCalls.length, 1);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  window.dispatch('touchcancel', { changedTouches: [other, owner], touches: [] });
  assert.deepStrictEqual(dynCalls.map(call => call.callback), [41, 42]);
  assert.strictEqual(runtime.canvasPointerReleasePending, true);
}

function testOnlyFirstTerminalEventIsDelivered(harness) {
  const { canvas, window, library, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterPointerCancelCallback(102);
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(101);
  harness.runtime.installCanvasAndFullscreenHandlers();
  beginOwnedInput(harness, 1, 'abc', 0);
  for (const end of ['pointercancel', 'pointerup', 'blur']) {
    const id = { pointerId: 9, pointerType: 'mouse', button: 0 };
    canvas.dispatch('pointerdown', { ...id });
    window.dispatch(end, { ...id });
    window.dispatch('blur');
    window.dispatch('pointercancel', { ...id });
    window.dispatch('mouseup', { button: 0 });
    window.flushTimers(0);
    assert.deepStrictEqual(dynCalls.map(call => call.callback), [end === 'pointerup' ? 101 : 102]);
    library.YvsimWebGLInput_CompletePointerInteraction();
    window.flushAnimationFrames();
    window.flushTimers(0);
    dynCalls.length = 0;
  }
}

function testEqualReplacementDiffersFromSelectionMove(harness) {
  const { library, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const field = beginOwnedInput(harness, 99, 'aaa', 0);
  field.setSelectionRange(1, 2);
  field.dispatch('select');
  field.dispatch('beforeinput', { inputType: 'insertText', data: 'a' });
  field.setSelectionRange(2, 2);
  field.dispatch('input', { inputType: 'insertText', data: 'a' });
  field.dispatch('selectionchange');
  assert.deepStrictEqual(dynCalls.map(c => c.args[4]), [1, 3, 1]);
}

function testUnityQuitAndReregistration(harness) {
  const { context, document, dynCalls, library, runtime } = harness;
  const cleanup = context.Module.deinitializers = [];
  for (let i = 0; i < 2; ++i) {
    library.YvsimWebGLInput_RegisterClipboardCallbacks(602, 603);
    library.YvsimWebGLInput_RegisterTextInputCallback(601);
    assert.strictEqual(Object.keys(runtime.textInputOwners).length, 0);
    const old = beginOwnedInput(harness, 99, 'abc', 0);
    assert.strictEqual(cleanup.length, 1);
    if (i === 0) library.YvsimWebGLInput_UnregisterCallbacks();
    else cleanup[0]();
    assert.strictEqual(Object.keys(runtime.textInputOwners).length, 0);
    assert.strictEqual(document.contains(old), false);
    assert.strictEqual(runtime.activeTextElement, null);
    assert.strictEqual(runtime.pasteHandler, null);
    assert.strictEqual(runtime.textInputCallback, 0);
    old.dispatch('input', { inputType: 'historyUndo' });
    assert.strictEqual(dynCalls.length, 0);
  }
}

function testStaleLineModeCannotOverwriteNewText(harness) {
  const { dynCalls, library, runtime } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const old = beginOwnedInput(harness, 5, 'old', 0);
  const current = beginOwnedInput(harness, 5, 'new text', 2);
  old.dispatch('input', { inputType: 'historyUndo' });
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(current.value, 'new text');
  assert.strictEqual(runtime.activeTextElement, current);
  current.dispatch('input', { inputType: 'historyRedo' });
  assert.strictEqual(dynCalls.length, 1);
}

function testCanvasRapidKeysSurviveParkedInputAndNativeEdits(harness) {
  const { canvas, document, library, runtime, window, dynCallHandlers } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const old = beginOwnedInput(harness, 1, 'A', 0);
  const field = beginOwnedInput(harness, 2, 'B', 2);
  runtime.mountTextElements();
  let reentered = false;
  dynCallHandlers.set(601, () => {
    if (!reentered && field.value === 'Bx') {
      reentered = true;
      field.dispatch('keydown', createKeyboardEvent({ key: 'z' }));
    }
  });
  field.dispatch('keydown', createKeyboardEvent({ key: 'x' }));
  old.dispatch('input', { inputType: 'insertText' });
  field.dispatch('keydown', createKeyboardEvent({ key: 'y' }));
  assert.strictEqual(field.value, 'Bxz');
  field.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertText', data: 'y' }));
  window.flushTimers(0);
  assert.strictEqual(field.value, 'Bxzy');
  assert.strictEqual(field.selectionStart, 4);
  assert.strictEqual(old.value, 'A');
}

function testParkedKeysCannotConsumeCurrentSession(harness) {
  const { library, runtime, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterNavigationCallback(602);
  library.YvsimWebGLInput_RegisterEnterKeyCallback(603);
  const old = beginOwnedInput(harness, 11, 'inactive', 0);
  const field = beginOwnedInput(harness, 12, 'active', 2);
  runtime.suppressedNavigationKeys.ArrowLeft = true;
  runtime.lineBreakHandledOnKeyDown = true;
  old.dispatch('keydown', createKeyboardEvent({ key: 'ArrowLeft' }));
  old.dispatch('keyup', createKeyboardEvent({ key: 'ArrowLeft' }));
  old.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertParagraph' }));
  old.dispatch('keyup', createKeyboardEvent({ key: 'Enter' }));
  old.dispatch('keydown', createKeyboardEvent({ key: 'Enter' }));
  assert.strictEqual(runtime.suppressedNavigationKeys.ArrowLeft, true);
  assert.strictEqual(runtime.lineBreakHandledOnKeyDown, true);
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(runtime.activeTextElement, field);
}

function testCallbackOwnerChangeDoesNotSuppressNewKeys(harness) {
  const { library, runtime, dynCallHandlers, window } = harness;
  library.YvsimWebGLInput_RegisterEnterKeyCallback(603);
  library.YvsimWebGLInput_RegisterNavigationCallback(602);
  dynCallHandlers.set(603, () => { beginOwnedInput(harness, 2, 'B', 0); return 1; });
  dynCallHandlers.set(602, () => { beginOwnedInput(harness, 3, 'C', 0); return 1; });
  const old = beginOwnedInput(harness, 1, 'A', 0);
  old.dispatch('keydown', createKeyboardEvent({ key: 'Enter' }));
  assert.strictEqual(runtime.activeTextElement.value, 'B');
  assert.strictEqual(runtime.lineBreakHandledOnKeyDown, false);
  runtime.activeTextElement.dispatch('keydown', createKeyboardEvent({ key: 'ArrowLeft' }));
  window.flushTimers(0);
  assert.strictEqual(runtime.activeTextElement.value, 'C');
  assert.strictEqual(runtime.suppressedNavigationKeys.ArrowLeft, undefined);
}

function testCancelCallbackCanBeginAnotherGesture(harness) {
  const { canvas, window, library, runtime, dynCalls, dynCallHandlers } = harness;
  library.YvsimWebGLInput_RegisterPointerCancelCallback(102);
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(101);
  runtime.installCanvasAndFullscreenHandlers();
  beginOwnedInput(harness, 1, 'A', 0);
  const pointer = { pointerId: 1, pointerType: 'mouse', button: 0 };
  dynCallHandlers.set(102, () => {
    assert.strictEqual(runtime.canvasPointerReleasePending, true);
    window.dispatch('blur');
    library.YvsimWebGLInput_CompletePointerInteraction();
    canvas.dispatch('pointerdown', { ...pointer, pointerId: 2 });
  });
  canvas.dispatch('pointerdown', { ...pointer });
  window.dispatch('pointercancel', { ...pointer });
  window.flushAnimationFrames();
  window.flushTimers(0);
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.strictEqual(runtime.canvasPointerReleasePending, false);
  window.dispatch('pointerup', { ...pointer, pointerId: 2 });
  window.flushTimers(0);
  assert.deepStrictEqual(dynCalls.map(call => call.callback), [102, 101]);
}

function testUndoOnParkedFieldDuringDragRestoresTypingImmediately(harness) {
  const { canvas, document, library, runtime, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  runtime.installCanvasAndFullscreenHandlers();
  document.fullscreenElement = canvas;
  const old = beginOwnedInput(harness, 1, 'A', 0);
  const active = beginOwnedInput(harness, 2, 'B', 2);
  runtime.mountTextElements();
  canvas.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0 });
  old.focus();
  old.value = 'undo';
  old.dispatch('input', { inputType: 'historyUndo' });
  assert.strictEqual(document.activeElement, active);
  document.activeElement.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertText', data: 'Z' }));
  assert.strictEqual(active.value, 'BZ');
  assert.strictEqual(old.value, 'undo');
  assert.strictEqual(runtime.canvasPointerInteractionActive, true);
  assert.deepStrictEqual(dynCalls.map(call => [call.args[5], call.args[4]]), [[1, 0], [2, 0]]);
}

function testKeyUpCommitsBeforeNextGesture(harness) {
  const { document, canvas, library, window } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 9, 'A12', 0);
  el.setSelectionRange(1, 2, 'backward');
  el.dispatch('keydown', createKeyboardEvent({ key: 'x' }));
  el.dispatch('keyup', createKeyboardEvent({ key: 'x' }));
  el.dispatch('compositionstart');
  el.dispatch('compositionend', { data: '你' });
  window.flushTimers(0);
  assert.strictEqual(el.value, 'Ax你2');
  assert.strictEqual(el.selectionStart, 3);
}

function testIncompleteSelectionCannotSplitScalar(harness) {
  const { document, canvas, library } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 9, 'A😀B', 0);
  el.setSelectionRange(2, 2);
  el.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertText', data: 'X' }));
  assert.strictEqual(el.value, 'AX😀B');
  el.setSelectionRange(1, 3, 'backward');
  el.dispatch('beforeinput', createKeyboardEvent({ inputType: 'deleteContentBackward' }));
  assert.strictEqual(el.value, 'AB');
}

function testEmptyInsertionKeepsSelection(harness) {
  const { document, canvas, library } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 9, 'A😀B', 0);
  el.setSelectionRange(1, 3, 'backward');
  for (const type of ['insertText', 'insertReplacementText']) {
    for (const data of ['', '\r\n']) {
      el.dispatch('beforeinput', createKeyboardEvent({ inputType: type, data }));
      assert.strictEqual(el.value, 'A😀B');
      assert.strictEqual(el.selectionDirection, 'backward');
      assert.strictEqual(el.selectionEnd, 3);
    }
  }
}

function testUnityRewriteDuringComposition(harness) {
  const { library, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 9, 'abc', 0);
  el.dispatch('compositionstart');
  el.value = 'abczhong';
  for (const text of ['abc', 'new1', 'new2']) {
    const length = writeUtf8(harness, 1024, text);
    library.YvsimWebGLInput_UpdateTextInput(1024, length, 3, 1, 0, 0, 0, 100, 40, 800, 600);
    assert.strictEqual(el.value, 'abczhong');
  }
  el.value = 'abc中';
  el.dispatch('compositionend', { data: '中' });
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(el.value, 'new2');
  assert.strictEqual(el.selectionStart, 1);
  assert.strictEqual(el.selectionEnd, 3);
  assert.strictEqual(el.selectionDirection, 'backward');
  el.dispatch('compositionstart');
  el.value = 'n你2';
  el.dispatch('compositionend', { data: '你' });
  assert.strictEqual(dynCalls.length, 1);
  assert.strictEqual(el.value, 'n你2');
}

function testRepeatedRegistrationKeepsGesture(harness) {
  const { library, canvas, window, dynCalls } = harness;
  library.YvsimWebGLInput_RegisterClipboardCallbacks(1, 2);
  library.YvsimWebGLInput_RegisterPointerReleaseCallback(3);
  beginOwnedInput(harness, 12, 'P', 0);
  const event = { pointerId: 10, pointerType: 'mouse', button: 0, isPrimary: true };
  canvas.dispatch('pointerdown', { ...event });
  library.YvsimWebGLInput_RegisterClipboardCallbacks(4, 5);
  window.dispatch('pointerup', { ...event });
  library.YvsimWebGLInput_RegisterClipboardCallbacks(6, 7);
  window.flushTimers(0);
  assert.deepStrictEqual(dynCalls.map(call => call.callback), [3]);
}

function testOldCanvasAndDeferredCallbacksAreDetached(harness) {
  const { library, canvas, document, context, runtime, window } = harness;
  const request = () => {};
  canvas.requestFullscreen = request;
  library.YvsimWebGLInput_RegisterClipboardCallbacks(1, 2);
  beginOwnedInput(harness, 11, 'P', 0);
  window.dispatch('resize');
  window.dispatch('focus');
  document.dispatch('fullscreenchange');
  const next = document.createElement('canvas');
  document.body.appendChild(next);
  context.Module.canvas = next;
  library.YvsimWebGLInput_UnregisterCallbacks();
  library.YvsimWebGLInput_RegisterClipboardCallbacks(4, 5);
  beginOwnedInput(harness, 12, 'Q', 0);
  next.focus();
  window.flushTimers();
  assert.strictEqual(document.activeElement, next);
  canvas.dispatch('pointerdown', { pointerId: 4, pointerType: 'mouse', button: 0 });
  assert.strictEqual(runtime.canvasPointerInteractionActive, false);
  assert.strictEqual(canvas.requestFullscreen, request);
}

function testUnityRepairsPhysicalSelectionInsideSurrogate(harness) {
  const el = beginOwnedInput(harness, 26, 'a😀', 0);
  el.setSelectionRange(0, 2, 'forward');
  const size = writeUtf8(harness, 1024, 'a😀');
  harness.library.YvsimWebGLInput_UpdateTextInput(1024, size, 0, 3, 0, 0, 0, 100, 40, 800, 600);
  assert.strictEqual(el.selectionEnd, 3);
  el.setSelectionRange(2, 2);
  harness.library.YvsimWebGLInput_UpdateTextInput(1024, size, 1, 1, 0, 0, 0, 100, 40, 800, 600);
  assert.strictEqual(el.selectionStart, 1);
  assert.strictEqual(el.selectionEnd, 1);
}

function testPersistentHistoryHostAfterCurrentOwnerReleased(harness) {
  const { canvas, document, runtime, library, window } = harness;
  canvas.requestFullscreen = function () { document.fullscreenElement = this; };
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const parked = beginOwnedInput(harness, 91, 'first', 2);
  const host = parked.parentNode;
  assert.strictEqual(host.parentNode, document.body);
  beginOwnedInput(harness, 92, 'second', 0);
  canvas.requestFullscreen();
  assert.strictEqual(canvas.parentNode, host);
  document.fullscreenElement = null;
  document.dispatch('fullscreenchange');
  library.YvsimWebGLInput_ReleaseTextInputOwner(92);
  window.dispatch('resize');
  window.flushTimers();
  assert.strictEqual(parked.parentNode, host);
  assert.strictEqual(runtime.activeTextElement, null);
  library.YvsimWebGLInput_UnregisterCallbacks();
  assert.strictEqual(host.parentNode, null);
  assert.strictEqual(document.contains(parked), false);
}

function testSavedMultilineSelectionPreservesUnityLineBreaks(harness) {
  const { library, runtime, dynCalls, heap } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const original = 'A\r\nB🚀\rC';
  const length = writeUtf8(harness, 1024, original);
  library.YvsimWebGLInput_BeginTextInput(1024, length, 6, 3, 2, 0, 0, 100, 20, 200, 100);
  const el = runtime.activeTextElement;
  assert.strictEqual(el.value, 'A\nB🚀\nC');
  assert.deepStrictEqual([el.selectionStart, el.selectionEnd, el.selectionDirection], [2, 5, 'backward']);
  const verify = (text, anchor, focus) => {
    const [p, n, a, f] = dynCalls[dynCalls.length - 1].args;
    assert.strictEqual(new TextDecoder().decode(heap.subarray(p, p + n)), text);
    assert.deepStrictEqual([a, f], [anchor, focus]);
  };
  el.dispatch('select');
  verify(original, 6, 3);
  el.value = 'A\nX\nC';
  el.setSelectionRange(3, 3);
  el.dispatch('input', { inputType: 'insertText' });
  verify('A\r\nX\rC', 4, 4);
  el.dispatch('selectionchange');
  verify('A\r\nX\rC', 4, 4);
}

function testAdjacentLineBreaksAndSelectedReplacement(harness) {
  const { library, dynCalls, heap } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  for (const [original, start, end, changed, caret, expected] of [
    ['A\r\nB', 1, 1, 'A\n\nB', 2, 'A\n\r\nB'],
    ['A\n\r\nB', 1, 2, 'A\nB', 1, 'A\r\nB'],
    ['A\rX\nB', 2, 3, 'A\n\nB', 2, 'A\n\nB'],
    ['A\r\rB', 3, 3, 'A\n\n\nB', 4, 'A\n\n\nB'],
    ['A\r\nB', 1, 2, 'A\nZB', 3, 'A\nZB'],
    ['A\r\nB', 1, 2, 'AZ\nB', 3, 'AZ\nB']
  ]) {
    const el = beginOwnedInput(harness, 101, original, 1);
    el.setSelectionRange(start, end, 'backward');
    el.dispatch('select');
    el.value = changed;
    el.setSelectionRange(caret, caret);
    el.dispatch('input', { inputType: caret > start ? 'insertText' : 'deleteContentForward' });
    const [p, n, anchor, focus] = dynCalls[dynCalls.length - 1].args;
    assert.strictEqual(new TextDecoder().decode(heap.subarray(p, p + n)), expected);
    assert.deepStrictEqual([anchor, focus], [caret, caret]);
  }
}

function testSynchronousBlurCannotOverwriteNewOwner(harness) {
  const { library, runtime, document } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 7, 'old');
  el.blur = () => {
    document.activeElement = document.body;
    beginOwnedInput(harness, 9, 'nested');
  };
  beginOwnedInput(harness, 8, 'outer', 2);
  assert.strictEqual(runtime.activeTextElement.yvsimTextInputOwnerId, 9);
  assert.strictEqual(runtime.activeTextElement.value, 'nested');
  const old = runtime.activeTextElement;
  old.blur = () => {
    document.activeElement = document.body;
    beginOwnedInput(harness, 9, 'reused');
  };
  library.YvsimWebGLInput_ReleaseTextInputOwner(9);
  assert.notStrictEqual(runtime.activeTextElement, old);
  assert.strictEqual(runtime.activeTextElement.value, 'reused');
  assert.strictEqual(document.contains(old), false);
  runtime.activeTextElement.blur = () => library.YvsimWebGLInput_UnregisterCallbacks();
  beginOwnedInput(harness, 9, 'new mode', 1);
  assert.strictEqual(runtime.activeTextElement, null);
  assert.strictEqual(runtime.textInputCallback, 0);
}

function testDetachedHostAndForeignPageOwnership(harness) {
  const { library, runtime, document, canvas } = harness;
  canvas.requestFullscreen = function () {};
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 5, 'keep');
  const host = el.parentNode;
  assert.notStrictEqual(host, document.body);
  host.parentNode.removeChild(host);
  document.activeElement = document.body;
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.ok(document.contains(el));
  assert.strictEqual(document.activeElement, el);
  const outside = document.createElement('section');
  document.body.appendChild(outside);
  document.activeElement = document.body;
  document.body.isContentEditable = true;
  document.pointerLockElement = outside;
  document.fullscreenElement = outside;
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.strictEqual(el.parentNode, host);
  assert.strictEqual(document.activeElement, document.body);
  assert.strictEqual(document.pointerLockElement, outside);
  document.fullscreenElement = null;
  runtime.requestFullscreenThroughWrapper(function () {}, 'requestFullscreen', []);
  outside.appendChild(canvas);
  runtime.cleanupFullscreenWrapper();
  assert.strictEqual(canvas.parentNode, outside);
}

function testRoutineSyncSkipsParkedOwnersButHostChangesMoveAll(harness) {
  const { document, library, runtime, canvas } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const parked = beginOwnedInput(harness, 1, 'history', 0);
  const active = beginOwnedInput(harness, 2, 'editing', 2);
  const owners = runtime.textInputOwners;
  let scans = 0;
  runtime.textInputOwners = new Proxy(owners, {
    ownKeys(target) { scans++; return Reflect.ownKeys(target); }
  });
  active.parentNode.removeChild(active);
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.strictEqual(document.contains(active), true);
  const n = writeUtf8(harness, 1024, 'next');
  library.YvsimWebGLInput_UpdateTextInput(1024, n, 2, 1, 2, 0, 0, 500, 200, 1000, 500);
  assert.strictEqual(scans, 0, 'per-frame maintenance must not enumerate parked controls');
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.strictEqual(active.parentNode, canvas);
  assert.strictEqual(parked.parentNode, canvas);
  document.fullscreenElement = null;
  library.YvsimWebGLInput_EnsureTextInputFocus();
  assert.strictEqual(parked.parentNode, active.parentNode);
  assert.strictEqual(parked.value, 'history');
  library.YvsimWebGLInput_UnregisterCallbacks();
  assert.strictEqual(document.contains(parked), false);
}

function testPasswordModeBlocksCopyAndCutAndHidesAria(harness) {
  const { canvas, document, library, runtime } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  for (const mode of [0, 2]) {
    library.YvsimWebGLInput_SetTextInputOwner(700 + mode);
    library.YvsimWebGLInput_SetTextInputPassword(1);
    const len = writeUtf8(harness, 1024, 's3cr3t密码');
    library.YvsimWebGLInput_BeginTextInput(1024, len, 0, 8, mode, 0, 0, 120, 30, 800, 600);
    const element = runtime.activeTextElement;
    assert.strictEqual(element.yvsimIsPassword, true);
    assert.strictEqual(element.attributes['aria-hidden'], 'true');

    for (const fullscreen of [null, canvas]) {
      document.fullscreenElement = fullscreen;
      runtime.mountTextElements();
      const copyEvent = createClipboardEvent(element, 'keep-existing');
      element.dispatch('copy', copyEvent);
      assert.strictEqual(copyEvent.preventDefaultCount, 1);
      assert.strictEqual(copyEvent.stopImmediatePropagationCount, 1);
      assert.strictEqual(copyEvent.getValue(), 'keep-existing');

      const cutEvent = createClipboardEvent(element, 'keep-existing');
      element.dispatch('cut', cutEvent);
      assert.strictEqual(cutEvent.preventDefaultCount, 1);
      assert.strictEqual(cutEvent.stopImmediatePropagationCount, 1);
      assert.strictEqual(cutEvent.getValue(), 'keep-existing');
      assert.strictEqual(element.value, 's3cr3t密码');
    }

    document.fullscreenElement = null;
    library.YvsimWebGLInput_SetTextInputPassword(0);
    library.YvsimWebGLInput_UpdateTextInput(1024, len, 0, 8, mode, 0, 0, 120, 30, 800, 600);
    assert.strictEqual(element.yvsimIsPassword, false);
    assert.strictEqual(element.attributes['aria-hidden'], 'false');
  }

  library.YvsimWebGLInput_SetTextInputPassword(1);
  library.YvsimWebGLInput_SetTextInputOwner(999);
  assert.strictEqual(runtime.textInputIsPassword, false);
}

function testCanvasFullscreenPendingKeyFlushesBeforeClipboardAndMismatchedKeyUp(harness) {
  const { canvas, document, dynCallHandlers, library, runtime, window } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  runtime.pasteCallback = 701;
  let canvasPasteSeen = '';
  dynCallHandlers.set(701, () => {
    canvasPasteSeen = runtime.activeTextElement.value;
    return 1;
  });

  const el = beginOwnedInput(harness, 11, 'hi', 0);
  runtime.mountTextElements();
  el.dispatch('keydown', createKeyboardEvent({ key: 'a', code: 'KeyA' }));
  el.dispatch('paste', createClipboardEvent(el, 'X'));
  window.flushTimers(0);
  assert.strictEqual(el.value, 'hiaX');

  el.value = '';
  el.setSelectionRange(0, 0, 'forward');
  el.dispatch('keydown', createKeyboardEvent({ key: 'a', code: 'KeyA' }));
  el.dispatch('keyup', createKeyboardEvent({ key: 'A', code: 'KeyA', shiftKey: true }));
  el.dispatch('paste', createClipboardEvent(el, 'Z'));
  window.flushTimers(0);
  assert.strictEqual(el.value, 'aZ');

  el.value = '';
  el.setSelectionRange(0, 0, 'forward');
  el.dispatch('keydown', createKeyboardEvent({ key: '1', code: 'Digit1' }));
  el.dispatch('keyup', createKeyboardEvent({ key: '!', code: 'Digit1', shiftKey: true }));
  el.dispatch('paste', createClipboardEvent(el, 'Z'));
  window.flushTimers(0);
  assert.strictEqual(el.value, '1Z');

  el.value = 'hi';
  el.setSelectionRange(0, 2, 'forward');
  el.dispatch('keydown', createKeyboardEvent({ key: 'q', code: 'KeyQ' }));
  const cutEvent = createClipboardEvent(el, '');
  el.dispatch('cut', cutEvent);
  window.flushTimers(0);
  assert.strictEqual(el.value, 'q');
  assert.strictEqual(cutEvent.getValue(), '');

  el.dispatch('keydown', createKeyboardEvent({ key: 'm', code: 'KeyM' }));
  document.activeElement = canvas;
  runtime.handlePaste(createClipboardEvent(canvas, 'P'));
  window.flushTimers(0);
  assert.strictEqual(canvasPasteSeen, 'qm');
}

function testCanvasClipboardChecksSessionAfterPendingKey() {
  for (const event of ['copy', 'paste']) {
    for (const mode of [0, 1, 2]) {
      for (const action of ['same', 'switch', 'reopen', 'end', 'release', 'unregister', 'compose']) {
        const h = createHarness(jslibPath);
        const { library, document, canvas, window, runtime, dynCalls, dynCallHandlers } = h;
        document.fullscreenElement = canvas;
        library.YvsimWebGLInput_RegisterClipboardCallbacks(701, 702);
        library.YvsimWebGLInput_RegisterTextInputCallback(601);
        const el = beginOwnedInput(h, 11, 'A', mode);
        dynCallHandlers.set(601, () => {
          assert.strictEqual(el.value, 'Aa');
          if (action === 'switch') beginOwnedInput(h, 22, 'B', mode);
          if (action === 'reopen') beginOwnedInput(h, 11, 'new', mode);
          if (action === 'end') library.YvsimWebGLInput_EndTextInput();
          if (action === 'release') library.YvsimWebGLInput_ReleaseTextInputOwner(11);
          if (action === 'unregister') library.YvsimWebGLInput_UnregisterCallbacks();
          if (action === 'compose') el.dispatch('compositionstart');
        });
        el.dispatch('keydown', createKeyboardEvent({ key: 'a', code: 'KeyA' }));
        document.activeElement = canvas;
        document.dispatch(event, createClipboardEvent(canvas, 'P'));
        window.flushTimers();
        const expected = action === 'same' ? [601, event === 'paste' ? 701 : 702] : [601];
        assert.deepStrictEqual(dynCalls.map(call => call.callback), expected, [event, mode, action].join('/'));
        if (action === 'switch') assert.strictEqual(runtime.activeTextElement.value, 'B');
        if (action === 'reopen') assert.strictEqual(runtime.activeTextElement.value, 'new');
      }
    }
  }
}

function testFullscreenMoveCanReleaseOwnersDuringBlur() {
  for (const mode of [0, 2]) {
    for (const action of ['switch', 'release', 'releaseNext', 'unregister']) {
      const h = createHarness(jslibPath);
      const { document, canvas, library, runtime, window } = h;
      library.YvsimWebGLInput_RegisterTextInputCallback(601);
      beginOwnedInput(h, 2, 'other', mode);
      const el = beginOwnedInput(h, 1, 'old', mode);
      const blur = el.blur.bind(el);
      let calls = 0;
      el.blur = () => {
        blur();
        if (calls++) return;
        if (action === 'release') library.YvsimWebGLInput_ReleaseTextInputOwner(1);
        if (action === 'releaseNext') library.YvsimWebGLInput_ReleaseTextInputOwner(2);
        if (action === 'switch') beginOwnedInput(h, 3, 'new', mode);
        if (action === 'unregister') library.YvsimWebGLInput_UnregisterCallbacks();
      };
      document.fullscreenElement = canvas;
      document.dispatch('fullscreenchange');
      window.flushTimers();
      assert.ok(calls > 0);
      assert.ok(canvas.children.every(child => child.yvsimManagedTextInput));
      assert.strictEqual(canvas.children.length, action === 'unregister' ? 0 : action === 'switch' ? 6 : 2);
      if (action === 'switch') assert.strictEqual(runtime.activeTextElement.value, 'new');
    }
  }
}

function testFullscreenMoveWithMissingCompositionEnd() {
  for (const mode of [0, 2]) {
    for (const rewrite of [false, true]) {
      const h = createHarness(jslibPath);
      const { document, canvas, library, runtime, window, dynCalls } = h;
      library.YvsimWebGLInput_RegisterTextInputCallback(601);
      const el = beginOwnedInput(h, 1, 'abc', mode);
      el.setSelectionRange(0, 2, 'backward');
      el.dispatch('compositionstart');
      el.value = 'zhongc';
      el.dispatch('input', { isComposing: true });
      if (rewrite) {
        const size = writeUtf8(h, 1024, 'saved');
        library.YvsimWebGLInput_UpdateTextInput(1024, size, 3, 3, mode, 0, 0, 120, 30, 800, 600);
      }
      document.fullscreenElement = canvas;
      document.dispatch('fullscreenchange');
      window.flushTimers();
      assert.strictEqual(runtime.isComposing, false);
      assert.strictEqual(el.value, rewrite ? 'saved' : 'abc');
      assert.strictEqual(el.selectionStart, rewrite ? 3 : 0);
      assert.strictEqual(el.selectionEnd, rewrite ? 3 : 2);
      if (!rewrite) assert.strictEqual(el.selectionDirection, 'backward');
      el.dispatch('compositionend', { data: '迟到的结果' });
      assert.strictEqual(dynCalls.length, 0);
      el.value += 'X';
      el.dispatch('input', { inputType: 'insertText' });
      assert.strictEqual(dynCalls.length, 1);
    }
  }
}

function testCanvasFullscreenRejectedEnterBeforeInputPreservesSelection(harness) {
  const { canvas, document, dynCallHandlers, library, runtime } = harness;
  document.fullscreenElement = canvas;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  library.YvsimWebGLInput_RegisterEnterKeyCallback(603);
  dynCallHandlers.set(603, () => 0);

  for (const mode of [0, 1]) {
    const el = beginOwnedInput(harness, 20 + mode, 'HELLO', mode);
    runtime.mountTextElements();
    el.setSelectionRange(0, 5, 'backward');
    const paragraph = createBeforeInputEvent('insertParagraph', null);
    el.dispatch('beforeinput', paragraph);
    assert.strictEqual(paragraph.preventDefaultCount, 1);
    assert.strictEqual(el.value, 'HELLO');
    assert.strictEqual(el.selectionStart, 0);
    assert.strictEqual(el.selectionEnd, 5);
    assert.strictEqual(el.selectionDirection, 'backward');
  }
}

function testCompositionEndBusinessRewriteSuppressesSynchronousSelectEvents(harness) {
  const { dynCalls, library } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  const el = beginOwnedInput(harness, 31, 'abc', 0);
  const baseSetRange = el.setSelectionRange.bind(el);
  el.setSelectionRange = (start, end, dir) => {
    baseSetRange(start, end, dir);
    el.dispatch('select');
    el.dispatch('selectionchange');
  };
  el.dispatch('compositionstart');
  el.value = 'abcni';
  const len = writeUtf8(harness, 1024, 'XYZ');
  library.YvsimWebGLInput_UpdateTextInput(1024, len, 1, 3, 0, 0, 0, 100, 30, 800, 600);
  dynCalls.length = 0;
  el.dispatch('compositionend', { data: '你' });
  assert.strictEqual(dynCalls.length, 0);
  assert.strictEqual(el.value, 'XYZ');
  assert.strictEqual(el.selectionStart, 1);
  assert.strictEqual(el.selectionEnd, 3);
}

function testSyncParkedTextInputAndHomeEndNavigation(harness) {
  const { context, dynCallHandlers, dynCalls, heap, library } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  library.YvsimWebGLInput_RegisterNavigationCallback(602);
  const navCalls = [];
  dynCallHandlers.set(602, (sig, args) => {
    navCalls.push(Array.from(args));
    return 1;
  });

  const parked = beginOwnedInput(harness, 1, 'line1\r\nline2', 2);
  const active = beginOwnedInput(harness, 2, 'active', 0);

  // 失焦代理发生撤销，若 C# 拒绝编辑，调用 SyncParkedTextInput 恢复源 CRLF 与文本。
  parked.value = 'line1';
  parked.setSelectionRange(5, 5, 'forward');
  parked.dispatch('input', { inputType: 'historyUndo' });
  const restoredLen = writeUtf8(harness, 1024, 'line1\r\nline2');
  library.YvsimWebGLInput_SyncParkedTextInput(1, 1024, restoredLen, 12, 12, 2, 0);
  assert.strictEqual(parked.value, 'line1\nline2');
  assert.strictEqual(parked.yvsimSourceText, 'line1\r\nline2');
  assert.strictEqual(active.value, 'active');

  dynCalls.length = 0;
  parked.value = 'line1\nLINE2';
  parked.setSelectionRange(11, 11, 'forward');
  parked.dispatch('input', { inputType: 'historyRedo' });
  assert.strictEqual(dynCalls.length, 1);
  const [ptr, size] = dynCalls[0].args;
  assert.strictEqual(
    new context.TextDecoder().decode(heap.subarray(ptr, ptr + size)),
    'line1\r\nLINE2'
  );

  const homeKey = createKeyboardEvent({ key: 'Home', shiftKey: true, ctrlKey: false });
  active.dispatch('keydown', homeKey);
  const endKey = createKeyboardEvent({ key: 'End', shiftKey: false, ctrlKey: true });
  active.dispatch('keydown', endKey);
  assert.deepStrictEqual(navCalls, [
    [4, 1, 0],
    [5, 0, 1]
  ]);
  assert.strictEqual(homeKey.preventDefaultCount, 1);
  assert.strictEqual(endKey.preventDefaultCount, 1);
}

function testFullscreenWrapperMountsOutsideTransformedCanvasContainer(harness) {
  const { canvas, document, library, runtime, window } = harness;
  const container = document.createElement('div');
  container.style.transform = 'translate(-50%, -50%)';
  document.body.appendChild(container);
  container.appendChild(canvas);
  canvas.requestFullscreen = function () {
    document.fullscreenElement = this;
    return Promise.resolve();
  };

  library.YvsimWebGLInput_RegisterTextInputCallback(601);
  // 模拟 Unity 默认模板下先进入全屏，再首次聚焦输入框，最后退出全屏。
  canvas.requestFullscreen();
  assert.strictEqual(runtime.fullscreenWrapper.parentNode, document.body);
  assert.strictEqual(canvas.parentNode, runtime.fullscreenWrapper);

  const input = beginOwnedInput(harness, 88, '默认模板全屏', 0);
  assert.strictEqual(input.parentNode, runtime.fullscreenWrapper);

  document.fullscreenElement = null;
  document.dispatch('fullscreenchange');
  window.flushTimers();
  assert.strictEqual(canvas.parentNode, container);
  assert.strictEqual(runtime.textHost.parentNode, document.body);
  assert.strictEqual(input.parentNode, runtime.textHost);
}

function testCommittedHistory(harness) {
  const { library, dynCallHandlers, runtime, document, canvas } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(701);
  library.YvsimWebGLInput_RegisterEnterKeyCallback(702);
  const field = beginOwnedInput(harness, 41, '', 2);
  const sync = value => {
    const size = writeUtf8(harness, 1024, value);
    library.YvsimWebGLInput_UpdateTextInput(1024, size, value.length, value.length, 2, 0, 0, 400, 80, 800, 600);
  };
  dynCallHandlers.set(702, () => { sync(field.value + '\n'); return 1; });
  function key(name, options = {}) {
    const event = createKeyboardEvent({ key: name, ...options });
    field.dispatch('keydown', event);
    assert.strictEqual(event.preventDefaultCount, 1);
  }
  const undo = () => key('z', { ctrlKey: true });
  const redo = () => key('Z', { metaKey: true, shiftKey: true });
  function commit(value) {
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatch('input', { inputType: 'insertText' });
  }
  field.dispatch('compositionstart');
  field.value = 'ren';
  field.dispatch('input', { inputType: 'insertCompositionText', isComposing: true });
  field.value = '人';
  field.setSelectionRange(1, 1);
  field.dispatch('compositionend', { data: '人' });
  field.dispatch('input', { inputType: 'insertCompositionText' });
  key('Enter');
  commit('人\n仍');
  key('Enter');
  library.YvsimWebGLInput_EndTextInput();
  assert.strictEqual(beginOwnedInput(harness, 41, '人\n仍\n', 2), field);
  document.fullscreenElement = canvas;
  runtime.mountTextElements();
  field.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertText', data: 'W' }));
  assert.strictEqual(field.value, '人\n仍\nW');
  undo();
  document.fullscreenElement = null;
  runtime.mountTextElements();
  for (const value of ['人\n仍', '人\n', '人', '', '']) {
    undo();
    assert.strictEqual(field.value, value, 'undo through Unity line breaks and IME');
  }
  for (const value of ['人', '人\n', '人\n仍', '人\n仍\n', '人\n仍\nW']) {
    redo();
    assert.strictEqual(field.value, value);
  }
  undo();
  commit('人\n仍\n新');
  redo();
  assert.strictEqual(field.value, '人\n仍\n新', 'branch invalidates redo');
  sync('业务覆盖');
  undo();
  assert.strictEqual(field.value, '业务覆盖', 'external writes reset the baseline');
  library.YvsimWebGLInput_SetTextInputPassword(1);
  sync('密码');
  assert.strictEqual(field.yvsimHistory, null, 'no password snapshots');
}

function testHistorySelectionLimitsAndValidation(harness) {
  const { library, dynCallHandlers, runtime, canvas, heap } = harness;
  library.YvsimWebGLInput_RegisterTextInputCallback(703);
  const field = beginOwnedInput(harness, 42, 'a\r\n😀b', 2);
  const history = type => {
    const e = createKeyboardEvent({ inputType: type, cancelable: true });
    field.dispatch('beforeinput', e);
    assert.strictEqual(e.preventDefaultCount, 1);
  };
  field.setSelectionRange(2, 4, 'backward');
  field.dispatch('beforeinput', createKeyboardEvent({ inputType: 'insertText' }));
  field.value = 'a\n中b';
  field.setSelectionRange(3, 3);
  field.dispatch('input', { inputType: 'insertText' });
  let result;
  dynCallHandlers.set(703, (_, [ptr, count, anchor, focus]) => {
    result = [Buffer.from(heap.subarray(ptr, ptr + count)).toString('utf8'), anchor, focus];
  });
  history('historyUndo');
  assert.deepStrictEqual(result, ['a\r\n😀b', 5, 3]);
  assert.strictEqual(field.selectionDirection, 'backward');
  history('historyRedo');
  assert.deepStrictEqual(result, ['a\r\n中b', 4, 4]);
  const reject = () => {
    const size = writeUtf8(harness, 1024, 'a\r\n中b');
    library.YvsimWebGLInput_UpdateTextInput(1024, size, 4, 4, 2, 0, 0, 400, 80, 800, 600);
  };
  dynCallHandlers.set(703, reject);
  history('historyUndo');
  assert.strictEqual(field.value, 'a\n中b');
  dynCallHandlers.delete(703);
  runtime.handleKeyDown(createKeyboardEvent({ target: canvas, ctrlKey: true, key: 'z' }));
  assert.strictEqual(field.value, 'a\n😀b', 'rejected undo stays retryable');
  for (let i = 0; i < 300; i++) {
    field.value = '第' + i;
    field.dispatch('input', { inputType: 'insertText' });
  }
  assert.strictEqual(field.yvsimHistory.undo.length, 256);
  for (let i = 0; i < 256; i++) history('historyUndo');
  assert.strictEqual(field.value, 'a\n😀b', 'initial value survives history compaction');
  library.YvsimWebGLInput_ReleaseTextInputOwner(42);
  assert.strictEqual(field.yvsimHistory, null);
}

const jslibPath = path.resolve(
  __dirname,
  '..',
  '..',
  'Runtime',
  'Plugins',
  'WebGL',
  'YvsimWebGLInput.jslib'
);

const tests = [
  testCommittedHistory,
  testHistorySelectionLimitsAndValidation,
  testCanvasClipboardChecksSessionAfterPendingKey,
  testFullscreenMoveCanReleaseOwnersDuringBlur,
  testFullscreenMoveWithMissingCompositionEnd,
  testPasswordModeBlocksCopyAndCutAndHidesAria,
  testCanvasFullscreenPendingKeyFlushesBeforeClipboardAndMismatchedKeyUp,
  testCanvasFullscreenRejectedEnterBeforeInputPreservesSelection,
  testCompositionEndBusinessRewriteSuppressesSynchronousSelectEvents,
  testSyncParkedTextInputAndHomeEndNavigation,
  testFullscreenWrapperMountsOutsideTransformedCanvasContainer,
  testRoutineSyncSkipsParkedOwnersButHostChangesMoveAll,
  testSavedMultilineSelectionPreservesUnityLineBreaks,
  testAdjacentLineBreaksAndSelectedReplacement,
  testSynchronousBlurCannotOverwriteNewOwner,
  testDetachedHostAndForeignPageOwnership,
  testUnityRepairsPhysicalSelectionInsideSurrogate,
  testPersistentHistoryHostAfterCurrentOwnerReleased,
  testKeyUpCommitsBeforeNextGesture,
  testIncompleteSelectionCannotSplitScalar,
  testEmptyInsertionKeepsSelection,
  testUnityRewriteDuringComposition,
  testRepeatedRegistrationKeepsGesture,
  testOldCanvasAndDeferredCallbacksAreDetached,
  testCanvasRapidKeysSurviveParkedInputAndNativeEdits,
  testParkedKeysCannotConsumeCurrentSession,
  testCallbackOwnerChangeDoesNotSuppressNewKeys,
  testCancelCallbackCanBeginAnotherGesture,
  testUndoOnParkedFieldDuringDragRestoresTypingImmediately,
  testTouchOwnerSurvivesOtherFingers,
  testOnlyFirstTerminalEventIsDelivered,
  testEqualReplacementDiffersFromSelectionMove,
  testUnityQuitAndReregistration,
  testStaleLineModeCannotOverwriteNewText,
  testLeadingUnicodeBomIsText,
  testHostPageKeepsFocusDuringUnityRecovery,
  testMouseDownCorrectsPointerDoubleClickCount,
  testEmptyPastePreservesSelection,
  testImeBoundaryKeysStayNative,
  testImeOnlyPublishesCommittedText,
  testUtf8AndSelectionCallback,
  testKeydownSelectionSyncAndCompositionGuard,
  testArrowNavigationDelegatesToUnity,
  testClipboardEventsPreserveExactUnicode,
  testClipboardIgnoresUnrelatedHtmlControls,
  testSingleAndMultilineInputLifecycle,
  testCanvasPointerAndWindowEventsRestoreFocus,
  testPointerCancelUsesCancelCallbackInsteadOfRelease,
  testPointerSelectionAuthorityWaitsForUnityCompletion,
  testFullscreenHostRemountAndRefocus,
  testCanvasFullscreenRequestUsesSiblingWrapper,
  testConcurrentFullscreenRequestsOnlyCleanUpOwnWrapper,
  testCanvasFullscreenManualEditingAndClipboard,
  testEnterKeysDelegateToUnityForEveryLineMode,
  testEndedInputSessionIgnoresOldKeydownFallback,
  testStaleCompositionCannotWriteNewInputSession,
  testTextInputReleasesPointerLock,
  testInputOwnersRetainIndependentNativeEditingElements,
  testInputOwnerHistorySurvivesFullscreenHostAndOwnerCleanup
];

(async () => {
  for (const test of tests) {
    // 部分用例需要真实微任务来复现异步 Promise 竞态，因此逐个 await。
    await test(createHarness(jslibPath));
    process.stdout.write('PASS ' + test.name + '\n');
  }
})();
