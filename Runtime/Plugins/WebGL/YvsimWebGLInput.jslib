var YvsimWebGLInputLibrary = {
  $YvsimWebGLInput: {
    pasteCallback: 0,
    copyCallback: 0,
    textInputCallback: 0,
    navigationCallback: 0,
    enterKeyCallback: 0,
    pointerReleaseCallback: 0,
    pointerCancelCallback: 0,
    pointerDownCallback: 0,
    pasteHandler: null,
    copyHandler: null,
    keyHandler: null,
    listenerCanvas: null,
    canvasPointerDownHandler: null,
    canvasPointerHandler: null,
    windowBlurHandler: null,
    canvasPointerInteractionActive: false,
    canvasPointerInteractionSessionId: 0,
    canvasPointerInteractionSource: '',
    canvasPointerInteractionPointerId: null,
    canvasPointerInteractionPointerType: '',
    canvasPointerInteractionHadTextInput: false,
    canvasPointerReleasePending: false,
    canvasMouseReleaseRecoveryPending: false,
    canvasMouseReleaseRecoveredSessionId: -1,
    canvasPointerCompletionTimer: null,
    fullscreenHandler: null,
    pointerLockHandler: null,
    resizeHandler: null,
    windowFocusHandler: null,
    fullscreenRequestPatches: [],
    textHost: null,
    fullscreenRequestId: 0,
    fullscreenWrapper: null,
    fullscreenCanvasParent: null,
    fullscreenCanvasNextSibling: null,
    fullscreenCanvasStyleSnapshot: null,
    singleLineInput: null,
    multiLineInput: null,
    textInputOwnerId: 0,
    textInputIsPassword: false,
    textInputOwners: {},
    activeTextElement: null,
    activeLineMode: 0,
    textInputSessionId: 0,
    lineBreakHandledOnKeyDown: false,
    isComposing: false,
    compositionElement: null,
    compositionSessionId: 0,
    compositionStartValue: '',
    compositionUpdate: null,
    compositionStartAnchor: 0,
    compositionStartFocus: 0,
    inputMutationSerial: 0,
    suppressDomEvents: false,
    copyText: '',
    copyTextReady: false,
    textDecoder: null,
    textEncoder: null,

    getCanvas: function () {
      return typeof Module !== 'undefined' ? Module.canvas : null;
    },

    getFullscreenElement: function () {
      return document.fullscreenElement ||
        document.mozFullScreenElement ||
        document.msFullscreenElement ||
        document.webkitFullscreenElement ||
        document.webkitCurrentFullScreenElement ||
        null;
    },

    isManagedTextElement: function (element) {
      return !!element && element.yvsimManagedTextInput === true;
    },

    isCanvasFullscreenTextElement: function (element) {
      var canvas = YvsimWebGLInput.getCanvas();
      return !!canvas &&
        element === YvsimWebGLInput.activeTextElement &&
        YvsimWebGLInput.getFullscreenElement() === canvas &&
        element.parentNode === canvas;
    },

    readUtf8: function (utf8Bytes, byteLength) {
      if (byteLength <= 0) {
        return '';
      }

      if (!YvsimWebGLInput.textDecoder) {
        // Each buffer is user text. Preserve a leading U+FEFF as part of the value.
        YvsimWebGLInput.textDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      }

      return YvsimWebGLInput.textDecoder.decode(
        HEAPU8.subarray(utf8Bytes, utf8Bytes + byteLength)
      );
    },

    focusActiveTextElement: function (historyOwner) {
      var element = YvsimWebGLInput.activeTextElement;
      var focused = document.activeElement;
      // An undo can move focus to a parked input while Unity owns a drag.
      // Only reclaim that exact proxy. Never steal focus from the canvas or host.
      var undoMovedFocus = historyOwner && focused === historyOwner &&
        YvsimWebGLInput.isManagedTextElement(historyOwner);
      if ((YvsimWebGLInput.canvasPointerInteractionActive && !undoMovedFocus) ||
          (typeof document.hasFocus === 'function' && !document.hasFocus()) ||
          !element ||
          !document.contains(element) ||
          focused === element) {
        return;
      }

      // The Unity selection can outlive a click on another control on the host page.
      if (focused && focused.isContentEditable &&
          (focused === document.body || focused === document.documentElement)) return;
      if (focused && focused !== document.body && focused !== document.documentElement &&
          focused !== YvsimWebGLInput.getCanvas() && focused !== YvsimWebGLInput.fullscreenWrapper &&
          !YvsimWebGLInput.isManagedTextElement(focused)) {
        return;
      }

      // A host framework may detach and reattach the same subtree between frames.
      // Its parent looks unchanged, but the lost focus ended the native preedit.
      YvsimWebGLInput.cancelInterruptedComposition(element);
      try {
        element.focus({ preventScroll: true });
      } catch (exception) {
        element.focus();
      }
    },

    shouldTrackCanvasPointerDown: function (event) {
      if (!event || event.isPrimary === false) {
        return false;
      }

      if (event.type === 'pointerdown' || event.type === 'mousedown') {
        return typeof event.button === 'undefined' || event.button === 0;
      }

      return event.type === 'touchstart';
    },

    getStartingTouch: function (event) {
      // touches may start with a finger already held outside this Canvas.
      var list = event.changedTouches && event.changedTouches.length ?
        event.changedTouches : event.touches;
      return list && list.length ? list[0] : null;
    },

    beginCanvasPointerInteraction: function (event) {
      if (!YvsimWebGLInput.shouldTrackCanvasPointerDown(event)) {
        return;
      }

      if (YvsimWebGLInput.canvasPointerInteractionActive &&
          !YvsimWebGLInput.canvasPointerReleasePending) {
        // pointerdown can have detail=0. Its compatibility mousedown carries the
        // actual click count needed to cancel Unity's single-click drag correction.
        if (event.type === 'mousedown' && event.detail > 1 &&
            YvsimWebGLInput.canvasPointerInteractionSource === 'pointer' &&
            (!YvsimWebGLInput.canvasPointerInteractionPointerType ||
             YvsimWebGLInput.canvasPointerInteractionPointerType === 'mouse')) {
          YvsimWebGLInput.notifyCanvasPointerDown(event);
        }
        return;
      }

      YvsimWebGLInput.clearCanvasPointerCompletionTimer();
      YvsimWebGLInput.canvasPointerInteractionSessionId += 1;
      YvsimWebGLInput.canvasPointerInteractionActive = true;
      YvsimWebGLInput.canvasPointerInteractionSource =
        event.type === 'pointerdown' ? 'pointer' :
        (event.type === 'mousedown' ? 'mouse' : 'touch');
      var touch = event.type === 'touchstart' ? YvsimWebGLInput.getStartingTouch(event) : null;
      YvsimWebGLInput.canvasPointerInteractionPointerId =
        event.type === 'pointerdown' && typeof event.pointerId !== 'undefined'
          ? event.pointerId
          : (touch && typeof touch.identifier === 'number' ? touch.identifier : null);
      YvsimWebGLInput.canvasPointerInteractionPointerType =
        event.type === 'pointerdown' && typeof event.pointerType === 'string'
          ? event.pointerType
          : '';
      YvsimWebGLInput.canvasPointerInteractionHadTextInput =
        !!YvsimWebGLInput.activeTextElement;
      YvsimWebGLInput.canvasPointerReleasePending = false;
      YvsimWebGLInput.canvasMouseReleaseRecoveryPending = false;
      YvsimWebGLInput.notifyCanvasPointerDown(event);
    },

    getCanvasPointerScreenPosition: function (event) {
      var canvas = YvsimWebGLInput.getCanvas();
      if (!canvas || !event || !canvas.getBoundingClientRect) {
        return null;
      }

      var point = event;
      if (event.type === 'touchstart') {
        point = YvsimWebGLInput.getStartingTouch(event);
      }
      if (!point || typeof point.clientX !== 'number' ||
          typeof point.clientY !== 'number') {
        return null;
      }

      var rect = canvas.getBoundingClientRect();
      var width = Number(canvas.width);
      var height = Number(canvas.height);
      if (!rect || rect.width <= 0 || rect.height <= 0 ||
          !isFinite(width) || !isFinite(height) || width <= 0 || height <= 0) {
        return null;
      }

      return {
        x: Math.round(Math.max(0, Math.min(width,
          (point.clientX - rect.left) * width / rect.width))),
        y: Math.round(Math.max(0, Math.min(height,
          (rect.bottom - point.clientY) * height / rect.height)))
      };
    },

    notifyCanvasPointerDown: function (event) {
      if (!YvsimWebGLInput.pointerDownCallback) {
        return false;
      }

      var position = YvsimWebGLInput.getCanvasPointerScreenPosition(event);
      if (!position) {
        return false;
      }

      try {
        var clickCount = typeof event.detail === 'number' && event.detail > 0
          ? Math.round(event.detail)
          : 1;
        return !!dynCall('iiiii', YvsimWebGLInput.pointerDownCallback, [
          position.x,
          position.y,
          event.shiftKey ? 1 : 0,
          clickCount
        ]);
      } catch (exception) {
        if (typeof console !== 'undefined' && console.error) {
          console.error('Yvsim WebGL pointer down callback failed.', exception);
        }
        return false;
      }
    },

    isMatchingCanvasPointerRelease: function (event) {
      // Until Unity acknowledges the first terminal event, ignore compatibility
      // mouse events and subsequent cancellation attempts for the same gesture.
      if (!YvsimWebGLInput.canvasPointerInteractionActive ||
          YvsimWebGLInput.canvasPointerReleasePending || !event) {
        return false;
      }

      var source = YvsimWebGLInput.canvasPointerInteractionSource;
      if (source === 'pointer') {
        if (event.type === 'pointerup' || event.type === 'pointercancel') {
          if (event.isPrimary === false) {
            return false;
          }

          var pointerId = YvsimWebGLInput.canvasPointerInteractionPointerId;
          if (pointerId !== null && typeof event.pointerId !== 'undefined' &&
              event.pointerId !== pointerId) {
            return false;
          }

          var pointerType = YvsimWebGLInput.canvasPointerInteractionPointerType;
          if (pointerType && event.pointerType && event.pointerType !== pointerType) {
            return false;
          }

          return event.type === 'pointercancel' ||
            typeof event.button === 'undefined' || event.button === 0;
        }

        return (YvsimWebGLInput.canvasPointerInteractionPointerType === '' ||
                YvsimWebGLInput.canvasPointerInteractionPointerType === 'mouse') &&
          event.type === 'mouseup' &&
          (typeof event.button === 'undefined' || event.button === 0);
      }

      if (source === 'mouse') {
        return event.type === 'mouseup' &&
          (typeof event.button === 'undefined' || event.button === 0);
      }

      if (source !== 'touch' || (event.type !== 'touchend' && event.type !== 'touchcancel')) {
        return false;
      }
      var touchId = YvsimWebGLInput.canvasPointerInteractionPointerId;
      if (touchId === null) return true;
      var changed = event.changedTouches;
      if (changed && changed.length) {
        for (var i = 0; i < changed.length; ++i) {
          if (changed[i].identifier === touchId) return true;
        }
        return false;
      }
      // A minimal legacy event may supply only the remaining touches.
      var remaining = event.touches;
      for (var j = 0; remaining && j < remaining.length; ++j) {
        if (remaining[j].identifier === touchId) return false;
      }
      return true;
    },

    shouldRecoverCanvasMouseRelease: function (event) {
      if (!event) {
        return false;
      }

      if (event.type === 'mouseup') {
        return typeof event.button === 'undefined' || event.button === 0;
      }

      return event.type === 'pointerup' &&
        event.isPrimary !== false &&
        (typeof event.pointerType === 'undefined' || event.pointerType === 'mouse') &&
        (typeof event.button === 'undefined' || event.button === 0);
    },

    clearCanvasPointerCompletionTimer: function () {
      if (YvsimWebGLInput.canvasPointerCompletionTimer === null) {
        return;
      }

      if (typeof window.clearTimeout === 'function') {
        window.clearTimeout(YvsimWebGLInput.canvasPointerCompletionTimer);
      }
      YvsimWebGLInput.canvasPointerCompletionTimer = null;
    },

    scheduleCanvasPointerInteractionFallback: function (sessionId) {
      YvsimWebGLInput.clearCanvasPointerCompletionTimer();
      YvsimWebGLInput.canvasPointerCompletionTimer = window.setTimeout(function () {
        YvsimWebGLInput.canvasPointerCompletionTimer = null;
        if (sessionId !== YvsimWebGLInput.canvasPointerInteractionSessionId ||
            !YvsimWebGLInput.canvasPointerInteractionActive) {
          return;
        }

        // The managed callback normally completes the handshake after Unity has
        // consumed pointer-up. This timeout only prevents a permanently frozen
        // input proxy when an unsupported input module or callback failure blocks it.
        YvsimWebGLInput.scheduleCanvasPointerInteractionCompletion(sessionId);
      }, 1000);
    },

    scheduleCanvasMouseReleaseRecovery: function (event) {
      if (!YvsimWebGLInput.canvasPointerInteractionActive ||
          !YvsimWebGLInput.canvasPointerInteractionHadTextInput ||
          !YvsimWebGLInput.pointerReleaseCallback ||
          !YvsimWebGLInput.shouldRecoverCanvasMouseRelease(event)) {
        return false;
      }

      var sessionId = YvsimWebGLInput.canvasPointerInteractionSessionId;
      if (YvsimWebGLInput.canvasMouseReleaseRecoveryPending ||
          YvsimWebGLInput.canvasMouseReleaseRecoveredSessionId === sessionId) {
        return true;
      }

      YvsimWebGLInput.canvasMouseReleaseRecoveryPending = true;

      var recoverAfterBrowserRelease = function () {
        if (sessionId !== YvsimWebGLInput.canvasPointerInteractionSessionId ||
            !YvsimWebGLInput.canvasPointerInteractionActive) {
          return;
        }

        YvsimWebGLInput.canvasMouseReleaseRecoveryPending = false;
        YvsimWebGLInput.canvasMouseReleaseRecoveredSessionId = sessionId;
        var callbackHandled = false;
        try {
          if (YvsimWebGLInput.canvasPointerInteractionHadTextInput &&
              YvsimWebGLInput.pointerReleaseCallback) {
            callbackHandled = !!dynCall(
              'i',
              YvsimWebGLInput.pointerReleaseCallback,
              []
            );
          }
        } catch (exception) {
          if (typeof console !== 'undefined' && console.error) {
            console.error('Yvsim WebGL pointer release callback failed.', exception);
          }
        }

        if (!callbackHandled && sessionId === YvsimWebGLInput.canvasPointerInteractionSessionId) {
          YvsimWebGLInput.completeCanvasPointerInteractionFromUnity();
        }
      };
      // Leave the capture listener first so Unity/Emscripten can consume the
      // native event, but notify C# before the next Unity frame processes a
      // buttonless move against stale PointerEventData.
      window.setTimeout(recoverAfterBrowserRelease, 0);
      return true;
    },

    isCanvasPointerCancelEvent: function (event) {
      return !!event &&
        (event.type === 'pointercancel' || event.type === 'touchcancel');
    },

    // An interrupted gesture (pointercancel, touchcancel, real window blur) never
    // produces a browser click, so C# uses cancel semantics here and only drops the
    // residual Unity press/drag state.
    terminateCancelledGesture: function (windowBlur) {
      // A managed callback can acknowledge, blur, or start a new gesture synchronously.
      // Publish the terminal state before crossing into Unity, never after returning.
      var session = YvsimWebGLInput.canvasPointerInteractionSessionId;
      YvsimWebGLInput.finishCanvasPointerInteraction(true);
      if (YvsimWebGLInput.notifyCanvasPointerCancel() ||
          session !== YvsimWebGLInput.canvasPointerInteractionSessionId) {
        return;
      }
      if (windowBlur) YvsimWebGLInput.cancelCanvasPointerInteraction();
      else YvsimWebGLInput.completeCanvasPointerInteractionFromUnity();
    },

    notifyCanvasPointerCancel: function () {
      if (!YvsimWebGLInput.canvasPointerInteractionActive ||
          !YvsimWebGLInput.canvasPointerInteractionHadTextInput ||
          !YvsimWebGLInput.pointerCancelCallback) {
        return false;
      }

      try {
        return !!dynCall('i', YvsimWebGLInput.pointerCancelCallback, []);
      } catch (exception) {
        if (typeof console !== 'undefined' && console.error) {
          console.error('Yvsim WebGL pointer cancel callback failed.', exception);
        }
        return false;
      }
    },

    scheduleCanvasPointerInteractionCompletion: function (sessionId) {
      YvsimWebGLInput.clearCanvasPointerCompletionTimer();
      var completeRelease = function () {
        if (sessionId !== YvsimWebGLInput.canvasPointerInteractionSessionId) {
          return;
        }

        YvsimWebGLInput.canvasPointerInteractionActive = false;
        YvsimWebGLInput.canvasPointerInteractionSource = '';
        YvsimWebGLInput.canvasPointerInteractionPointerId = null;
        YvsimWebGLInput.canvasPointerInteractionPointerType = '';
        YvsimWebGLInput.canvasPointerInteractionHadTextInput = false;
        YvsimWebGLInput.canvasPointerReleasePending = false;
        YvsimWebGLInput.canvasMouseReleaseRecoveryPending = false;
        if (!YvsimWebGLInput.activeTextElement) {
          return;
        }

        YvsimWebGLInput.exitPointerLockForTextInput();
        YvsimWebGLInput.mountTextElements();
        YvsimWebGLInput.focusActiveTextElement();
      };
      var scheduleAfterUnityFrame = function () {
        // Restore DOM focus only after Unity has consumed the recovered release.
        window.setTimeout(completeRelease, 0);
      };

      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(scheduleAfterUnityFrame);
      } else {
        scheduleAfterUnityFrame();
      }
    },

    finishCanvasPointerInteraction: function (waitForUnityCompletion) {
      if (!YvsimWebGLInput.canvasPointerInteractionActive) {
        return;
      }

      var sessionId = YvsimWebGLInput.canvasPointerInteractionSessionId;
      if (YvsimWebGLInput.canvasPointerReleasePending) {
        return;
      }

      YvsimWebGLInput.canvasPointerReleasePending = true;
      if (waitForUnityCompletion) {
        YvsimWebGLInput.scheduleCanvasPointerInteractionFallback(sessionId);
      } else {
        YvsimWebGLInput.scheduleCanvasPointerInteractionCompletion(sessionId);
      }
    },

    completeCanvasPointerInteractionFromUnity: function () {
      if (!YvsimWebGLInput.canvasPointerInteractionActive ||
          !YvsimWebGLInput.canvasPointerReleasePending) {
        return;
      }

      YvsimWebGLInput.scheduleCanvasPointerInteractionCompletion(
        YvsimWebGLInput.canvasPointerInteractionSessionId
      );
    },

    cancelCanvasPointerInteraction: function () {
      YvsimWebGLInput.clearCanvasPointerCompletionTimer();
      YvsimWebGLInput.canvasPointerInteractionSessionId += 1;
      YvsimWebGLInput.canvasPointerInteractionActive = false;
      YvsimWebGLInput.canvasPointerInteractionSource = '';
      YvsimWebGLInput.canvasPointerInteractionPointerId = null;
      YvsimWebGLInput.canvasPointerInteractionPointerType = '';
      YvsimWebGLInput.canvasPointerInteractionHadTextInput = false;
      YvsimWebGLInput.canvasPointerReleasePending = false;
      YvsimWebGLInput.canvasMouseReleaseRecoveryPending = false;
    },

    exitPointerLockForTextInput: function () {
      if (!YvsimWebGLInput.activeTextElement) {
        return;
      }

      var lockedElement = document.pointerLockElement ||
        document.mozPointerLockElement ||
        document.webkitPointerLockElement ||
        null;
      if (!lockedElement || (lockedElement !== YvsimWebGLInput.getCanvas() &&
          lockedElement !== YvsimWebGLInput.fullscreenWrapper)) {
        return;
      }

      var exitPointerLock = document.exitPointerLock ||
        document.mozExitPointerLock ||
        document.webkitExitPointerLock;
      if (exitPointerLock) {
        exitPointerLock.call(document);
      }
    },

    getTextElementHost: function () {
      var fullscreenElement = YvsimWebGLInput.getFullscreenElement();

      // Moving an editable node (even its parent) drops Chromium's native undo stack.
      // Only reparent for a fullscreen subtree that actually contains the player.
      var root = document.body || document.documentElement;
      var host = YvsimWebGLInput.fullscreenWrapper || YvsimWebGLInput.textHost;
      if (host && !document.contains(host)) {
        var composing = YvsimWebGLInput.compositionElement;
        if (composing && composing.parentNode === host) {
          YvsimWebGLInput.cancelInterruptedComposition(composing);
        }
        root.appendChild(host);
      }
      if (fullscreenElement && fullscreenElement !== document.body &&
          fullscreenElement !== document.documentElement) {
        for (var node = YvsimWebGLInput.getCanvas(); node; node = node.parentNode) {
          if (node === fullscreenElement) {
            return host && node.contains && node.contains(host) ? host : node;
          }
        }
      }
      if (host) return host;
      if (YvsimWebGLInput.fullscreenRequestPatches.length && YvsimWebGLInput.singleLineInput) {
        host = document.createElement('div');
        YvsimWebGLInput.resetTextHostStyle(host);
        root.appendChild(host);
        YvsimWebGLInput.textHost = host;
        return host;
      }
      return document.body || document.documentElement;
    },

    resetTextHostStyle: function (host) {
      var style = host.style;
      style.cssText = '';
      style.position = 'fixed';
      style.left = style.top = style.width = style.height = '0';
      style.overflow = 'visible';
      style.pointerEvents = 'none';
      if (host.removeAttribute) {
        host.removeAttribute('data-yvsim-webgl-fullscreen-host');
        host.removeAttribute('data-yvsim-webgl-fullscreen-request');
      }
    },

    restoreCompositionValue: function (element, update) {
      var suppressed = YvsimWebGLInput.suppressDomEvents;
      YvsimWebGLInput.suppressDomEvents = true;
      try {
        element.value = update ? update.value : YvsimWebGLInput.compositionStartValue;
        YvsimWebGLInput.setSelection(element,
          update ? update.anchor : YvsimWebGLInput.compositionStartAnchor,
          update ? update.focus : YvsimWebGLInput.compositionStartFocus);
        if (update) YvsimWebGLInput.rememberEdit(element, false);
      } finally {
        YvsimWebGLInput.suppressDomEvents = suppressed;
      }
    },

    cancelInterruptedComposition: function (element) {
      if (element !== YvsimWebGLInput.compositionElement ||
          element !== YvsimWebGLInput.activeTextElement) return;
      // Detaching a focused input can abort its IME without compositionend.
      // Never publish phonetic preedit text as a committed user edit.
      var update = YvsimWebGLInput.compositionUpdate;
      YvsimWebGLInput.compositionUpdate = null;
      YvsimWebGLInput.compositionElement = null;
      YvsimWebGLInput.isComposing = false;
      YvsimWebGLInput.restoreCompositionValue(element, update);
    },

    mountTextElement: function (element, host) {
      if (!element || element.parentNode === host || !element.yvsimManagedTextInput ||
          YvsimWebGLInput.mountedTextHost !== host) return;
      // Let the browser finish its IME before the DOM move. Both compositionend
      // and blur can synchronously release owners, change host or unload Unity.
      var session = YvsimWebGLInput.textInputSessionId;
      if (document.activeElement === element) element.blur();
      if (!element.yvsimManagedTextInput || element.parentNode === host ||
          YvsimWebGLInput.mountedTextHost !== host) return;
      if (session === YvsimWebGLInput.textInputSessionId) {
        YvsimWebGLInput.cancelInterruptedComposition(element);
      }
      host.appendChild(element);
    },

    mountTextElementsToHost: function (host) {
      if (!host) {
        return;
      }

      YvsimWebGLInput.mountedTextHost = host;
      var owners = YvsimWebGLInput.textInputOwners;
      var keys = Object.keys(owners);
      for (var i = 0; i < keys.length; i += 1) {
        var pair = owners[keys[i]];
        if (!pair) continue;
        YvsimWebGLInput.mountTextElement(pair.single, host);
        YvsimWebGLInput.mountTextElement(pair.multi, host);
      }
    },

    mountTextElements: function (currentOnly) {
      var host = YvsimWebGLInput.getTextElementHost();
      // Per-frame synchronization only needs the current pair. Move every
      // retained history owner together when the host actually changes.
      if (currentOnly && host && host === YvsimWebGLInput.mountedTextHost) {
        var single = YvsimWebGLInput.singleLineInput;
        var multi = YvsimWebGLInput.multiLineInput;
        YvsimWebGLInput.mountTextElement(single, host);
        YvsimWebGLInput.mountTextElement(multi, host);
        return;
      }
      YvsimWebGLInput.mountTextElementsToHost(host);
    },

    getNextSibling: function (element) {
      if (!element || !element.parentNode) {
        return null;
      }

      if (typeof element.nextSibling !== 'undefined') {
        return element.nextSibling;
      }

      var children = element.parentNode.children;
      if (!children) {
        return null;
      }

      for (var i = 0; i < children.length - 1; i += 1) {
        if (children[i] === element) {
          return children[i + 1];
        }
      }

      return null;
    },

    captureFullscreenCanvasStyle: function (canvas) {
      if (!canvas || !canvas.style) {
        return null;
      }

      var style = canvas.style;
      return {
        width: style.width,
        height: style.height,
        display: style.display,
        margin: style.margin,
        minWidth: style.minWidth,
        maxWidth: style.maxWidth,
        minHeight: style.minHeight,
        maxHeight: style.maxHeight,
        boxSizing: style.boxSizing,
        objectFit: style.objectFit
      };
    },

    applyFullscreenCanvasStyle: function (canvas) {
      if (!canvas || !canvas.style) {
        return;
      }

      var sourceWidth = Number(canvas.width);
      var sourceHeight = Number(canvas.height);
      if (!(sourceWidth > 0) || !(sourceHeight > 0)) {
        var currentRect = canvas.getBoundingClientRect
          ? canvas.getBoundingClientRect()
          : null;
        sourceWidth = sourceWidth > 0
          ? sourceWidth
          : (currentRect && currentRect.width > 0 ? currentRect.width : 1);
        sourceHeight = sourceHeight > 0
          ? sourceHeight
          : (currentRect && currentRect.height > 0 ? currentRect.height : 1);
      }

      var host = YvsimWebGLInput.fullscreenWrapper || canvas.parentNode;
      var hostRect = host && host.getBoundingClientRect
        ? host.getBoundingClientRect()
        : null;
      var availableWidth = typeof window.innerWidth === 'number' && window.innerWidth > 0
        ? window.innerWidth
        : (hostRect && hostRect.width > 0 ? hostRect.width : sourceWidth);
      var availableHeight = typeof window.innerHeight === 'number' && window.innerHeight > 0
        ? window.innerHeight
        : (hostRect && hostRect.height > 0 ? hostRect.height : sourceHeight);
      var scale = Math.min(availableWidth / sourceWidth, availableHeight / sourceHeight);
      var fittedWidth = Math.max(sourceWidth * scale, 1);
      var fittedHeight = Math.max(sourceHeight * scale, 1);

      var style = canvas.style;
      // The Canvas CSS box must be the exact visible game rectangle. A full-screen
      // box plus object-fit:contain leaves letterbox pixels inside the bounding rect,
      // while Unity maps pointer coordinates across that entire rect.
      style.width = fittedWidth + 'px';
      style.height = fittedHeight + 'px';
      style.display = 'block';
      style.margin = '0';
      style.minWidth = '0';
      style.maxWidth = 'none';
      style.minHeight = '0';
      style.maxHeight = 'none';
      style.boxSizing = 'border-box';
      style.objectFit = 'fill';
    },

    maintainFullscreenCanvasStyle: function () {
      if (YvsimWebGLInput.fullscreenWrapper &&
          YvsimWebGLInput.getFullscreenElement() ===
            YvsimWebGLInput.fullscreenWrapper) {
        YvsimWebGLInput.applyFullscreenCanvasStyle(
          YvsimWebGLInput.listenerCanvas || YvsimWebGLInput.getCanvas()
        );
      }
    },

    restoreFullscreenCanvasStyle: function (canvas) {
      var snapshot = YvsimWebGLInput.fullscreenCanvasStyleSnapshot;
      YvsimWebGLInput.fullscreenCanvasStyleSnapshot = null;
      if (!canvas || !canvas.style || !snapshot) {
        return;
      }

      var style = canvas.style;
      style.width = snapshot.width;
      style.height = snapshot.height;
      style.display = snapshot.display;
      style.margin = snapshot.margin;
      style.minWidth = snapshot.minWidth;
      style.maxWidth = snapshot.maxWidth;
      style.minHeight = snapshot.minHeight;
      style.maxHeight = snapshot.maxHeight;
      style.boxSizing = snapshot.boxSizing;
      style.objectFit = snapshot.objectFit;
    },

    // expectedWrapper is the wrapper a specific fullscreen request created. When it
    // is passed, cleanup only runs while that wrapper is still the current one, so a
    // late reject from an older request cannot tear down a newer request's wrapper
    // and style snapshot. Omitting it cleans up the current wrapper unconditionally.
    cleanupFullscreenWrapper: function (expectedWrapper) {
      var wrapper = YvsimWebGLInput.fullscreenWrapper;
      if (expectedWrapper && expectedWrapper !== wrapper) {
        return;
      }

      var canvas = YvsimWebGLInput.listenerCanvas || YvsimWebGLInput.getCanvas();
      var parent = YvsimWebGLInput.fullscreenCanvasParent;
      var nextSibling = YvsimWebGLInput.fullscreenCanvasNextSibling;
      if (!wrapper) {
        YvsimWebGLInput.restoreFullscreenCanvasStyle(canvas);
        return;
      }

      if (wrapper === YvsimWebGLInput.textHost) {
        YvsimWebGLInput.resetTextHostStyle(wrapper);
      } else {
        YvsimWebGLInput.mountTextElementsToHost(document.body || document.documentElement);
      }
      YvsimWebGLInput.restoreFullscreenCanvasStyle(canvas);

      // A host may have moved the canvas elsewhere while fullscreen was active.
      if (canvas && parent && canvas.parentNode === wrapper) {
        if (nextSibling && nextSibling.parentNode === parent && parent.insertBefore) {
          parent.insertBefore(canvas, nextSibling);
        } else {
          parent.appendChild(canvas);
        }
      }

      if (wrapper !== YvsimWebGLInput.textHost && wrapper.parentNode) {
        wrapper.parentNode.removeChild(wrapper);
      }

      YvsimWebGLInput.fullscreenWrapper = null;
      YvsimWebGLInput.fullscreenCanvasParent = null;
      YvsimWebGLInput.fullscreenCanvasNextSibling = null;
    },

    requestFullscreenThroughWrapper: function (nativeRequest, requestName, args) {
      var canvas = YvsimWebGLInput.getCanvas();
      if (typeof nativeRequest !== 'function') {
        return undefined;
      }
      if (!canvas || !canvas.parentNode) {
        return nativeRequest.apply(canvas, args);
      }

      if (YvsimWebGLInput.fullscreenWrapper) {
        YvsimWebGLInput.cleanupFullscreenWrapper();
      }

      var parent = canvas.parentNode;
      var requestId = ++YvsimWebGLInput.fullscreenRequestId;
      var wrapper = YvsimWebGLInput.textHost || document.createElement('div');
      if (YvsimWebGLInput.singleLineInput) YvsimWebGLInput.textHost = wrapper;
      wrapper.style.pointerEvents = 'auto';
      wrapper.setAttribute('data-yvsim-webgl-fullscreen-host', 'true');
      wrapper.setAttribute('data-yvsim-webgl-fullscreen-request', requestName);
      wrapper.style.position = 'fixed';
      wrapper.style.left = '0';
      wrapper.style.top = '0';
      wrapper.style.right = '0';
      wrapper.style.bottom = '0';
      wrapper.style.width = '100%';
      wrapper.style.height = '100%';
      wrapper.style.margin = '0';
      wrapper.style.padding = '0';
      wrapper.style.boxSizing = 'border-box';
      wrapper.style.overflow = 'hidden';
      wrapper.style.display = 'flex';
      wrapper.style.alignItems = 'center';
      wrapper.style.justifyContent = 'center';
      wrapper.style.backgroundColor = canvas.style.backgroundColor || '#000';

      YvsimWebGLInput.fullscreenCanvasParent = parent;
      YvsimWebGLInput.fullscreenCanvasNextSibling =
        YvsimWebGLInput.getNextSibling(canvas);
      YvsimWebGLInput.fullscreenCanvasStyleSnapshot =
        YvsimWebGLInput.captureFullscreenCanvasStyle(canvas);
      YvsimWebGLInput.fullscreenWrapper = wrapper;

      if (!wrapper.parentNode) {
        // Keep the fixed-position editing host outside transformed ancestors
        // such as Unity's default #unity-container.unity-desktop template.
        var root = document.body || document.documentElement || parent;
        root.appendChild(wrapper);
      }
      wrapper.appendChild(canvas);
      YvsimWebGLInput.applyFullscreenCanvasStyle(canvas);
      YvsimWebGLInput.mountTextElementsToHost(wrapper);
      YvsimWebGLInput.focusActiveTextElement();

      var result;
      try {
        result = nativeRequest.apply(wrapper, args);
      } catch (exception) {
        if (requestId === YvsimWebGLInput.fullscreenRequestId) YvsimWebGLInput.cleanupFullscreenWrapper(wrapper);
        throw exception;
      }

      if (result && typeof result.catch === 'function') {
        result.catch(function () {
          if (requestId === YvsimWebGLInput.fullscreenRequestId &&
              YvsimWebGLInput.getFullscreenElement() !== wrapper) {
            YvsimWebGLInput.cleanupFullscreenWrapper(wrapper);
          }
        });
      }

      return result;
    },

    installCanvasFullscreenRedirect: function () {
      if (YvsimWebGLInput.fullscreenRequestPatches.length > 0) {
        return;
      }

      var canvas = YvsimWebGLInput.getCanvas();
      if (!canvas) {
        return;
      }

      var names = [
        'requestFullscreen',
        'mozRequestFullScreen',
        'msRequestFullscreen',
        'webkitRequestFullscreen',
        'webkitRequestFullScreen'
      ];
      for (var i = 0; i < names.length; i += 1) {
        var name = names[i];
        var nativeRequest = canvas[name];
        if (typeof nativeRequest !== 'function') {
          continue;
        }

        var hadOwnProperty = Object.prototype.hasOwnProperty.call(canvas, name);
        var wrappedRequest = (function (request, requestName) {
          return function () {
            return YvsimWebGLInput.requestFullscreenThroughWrapper(
              request,
              requestName,
              arguments
            );
          };
        })(nativeRequest, name);

        try {
          canvas[name] = wrappedRequest;
        } catch (ignored) {
          continue;
        }

        if (canvas[name] === wrappedRequest) {
          YvsimWebGLInput.fullscreenRequestPatches.push({
            name: name,
            nativeRequest: nativeRequest,
            wrappedRequest: wrappedRequest,
            hadOwnProperty: hadOwnProperty
          });
        }
      }
    },

    restoreCanvasFullscreenRedirect: function () {
      var canvas = YvsimWebGLInput.listenerCanvas || YvsimWebGLInput.getCanvas();
      for (var i = 0; canvas && i < YvsimWebGLInput.fullscreenRequestPatches.length; i += 1) {
        var patch = YvsimWebGLInput.fullscreenRequestPatches[i];
        if (canvas[patch.name] !== patch.wrappedRequest) {
          continue;
        }

        try {
          if (patch.hadOwnProperty) {
            canvas[patch.name] = patch.nativeRequest;
          } else {
            delete canvas[patch.name];
          }
        } catch (ignored) {
        }
      }

      YvsimWebGLInput.fullscreenRequestPatches = [];
      if (YvsimWebGLInput.fullscreenWrapper) {
        YvsimWebGLInput.cleanupFullscreenWrapper();
      }
    },

    applyBaseStyle: function (element) {
      element.setAttribute('autocomplete', 'off');
      element.setAttribute('autocorrect', 'off');
      element.setAttribute('autocapitalize', 'off');
      element.setAttribute('spellcheck', 'false');
      element.setAttribute('data-yvsim-webgl-input', 'true');
      element.tabIndex = -1;

      var style = element.style;
      style.position = 'fixed';
      style.display = 'none';
      style.boxSizing = 'border-box';
      style.padding = '0';
      style.margin = '0';
      style.border = '0';
      style.outline = 'none';
      style.background = 'transparent';
      style.color = 'transparent';
      style.caretColor = 'transparent';
      style.opacity = '0.02';
      style.pointerEvents = 'none';
      style.zIndex = '2147483647';
      style.fontSize = '16px';
      style.fontFamily = 'sans-serif';
      style.lineHeight = '1';
      style.resize = 'none';
      style.overflow = 'hidden';
      style.whiteSpace = 'pre-wrap';
      style.transform = 'none';
      style.webkitTransform = 'none';
    },

    normalizeReplacementText: function (element, replacement) {
      replacement = typeof replacement === 'string' ? replacement : '';
      if (element.tagName === 'INPUT') {
        return replacement.replace(/[\r\n]+/g, '');
      }

      return replacement.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    },

    replaceTextRange: function (element, anchor, focus, replacement) {
      var value = element.value || '';
      var start = Math.max(0, Math.min(Math.min(anchor, focus), value.length));
      var end = Math.max(start, Math.min(Math.max(anchor, focus), value.length));
      var text = YvsimWebGLInput.normalizeReplacementText(element, replacement);
      if (element.yvsimSourceText) element.yvsimSourceSelection = { anchor: start, focus: end };
      element.value = value.substring(0, start) + text + value.substring(end);
      var position = start + text.length;
      YvsimWebGLInput.setSelection(element, position, position);
      YvsimWebGLInput.inputMutationSerial += 1;
      return start !== end && element.value === value;
    },

    previousCodePointStart: function (value, position) {
      var start = Math.max(0, position - 1);
      if (start > 0) {
        var current = value.charCodeAt(start);
        var previous = value.charCodeAt(start - 1);
        if (current >= 0xDC00 && current <= 0xDFFF &&
            previous >= 0xD800 && previous <= 0xDBFF) {
          start -= 1;
        }
      }

      return start;
    },

    nextCodePointEnd: function (value, position) {
      var end = Math.min(value.length, position + 1);
      if (position + 1 < value.length) {
        var current = value.charCodeAt(position);
        var next = value.charCodeAt(position + 1);
        if (current >= 0xD800 && current <= 0xDBFF &&
            next >= 0xDC00 && next <= 0xDFFF) {
          end += 1;
        }
      }

      return end;
    },

    stopHandledEvent: function (event) {
      if (event.preventDefault) {
        event.preventDefault();
      }
      if (event.stopImmediatePropagation) {
        event.stopImmediatePropagation();
      } else if (event.stopPropagation) {
        event.stopPropagation();
      }
    },

    isEnterEvent: function (event) {
      if (!event) {
        return false;
      }

      var key = typeof event.key === 'string' ? event.key : '';
      var code = typeof event.code === 'string' ? event.code : '';
      return key === 'Enter' || key === 'Return' || key === 'NumpadEnter' ||
        code === 'Enter' || code === 'NumpadEnter' ||
        event.keyCode === 13 || event.which === 13;
    },

    isCompositionEvent: function (event) {
      return YvsimWebGLInput.isComposing || !!(event && event.isComposing) ||
        !!(event && (event.keyCode === 229 || event.which === 229));
    },

    getModifierFlags: function (event) {
      if (!event) {
        return 0;
      }

      return (event.shiftKey ? 1 : 0) |
        (event.ctrlKey ? 2 : 0) |
        (event.altKey ? 4 : 0) |
        (event.metaKey ? 8 : 0);
    },

    // Unity processes Enter and some pastes itself. Assigning the result to
    // .value and moving an editing host can both break the browser's undo chain.
    // Keep accepted values per proxy, with DOM offsets and original line breaks.
    rememberEdit: function (element, userEdit) {
      if (!element || !element.yvsimManagedTextInput || element.yvsimIsPassword ||
          element === YvsimWebGLInput.compositionElement) return;
      var history = element.yvsimHistory;
      var value = element.yvsimSourceText || element.value;
      var selection = YvsimWebGLInput.getSelection(element);
      if (history && history.current.value === value) {
        history.current.anchor = selection.anchor;
        history.current.focus = selection.focus;
        return;
      }
      if (!history || !userEdit) {
        // A script replaced the value (e.g. Clear). Never resurrect stale data.
        history = element.yvsimHistory = { undo: [], redo: [], size: 0 };
      } else {
        history.redo.length = 0;
        history.undo.push(history.current);
        history.size += history.current.value.length;
        // Keep the initial state reachable even after coalescing older edits.
        while (history.undo.length > 256 || (history.size > 1048576 && history.undo.length > 1)) {
          history.size -= history.undo.splice(1, 1)[0].value.length;
        }
      }
      history.current = { value: value, anchor: selection.anchor, focus: selection.focus };
    },

    historyCommand: function (event) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return 0;
      var key = (event.key || '').toLowerCase();
      if (key === 'z' || event.code === 'KeyZ') return event.shiftKey ? 1 : -1;
      return key === 'y' || event.code === 'KeyY' ? 1 : 0;
    },

    restoreEdit: function (element, target) {
      var suppressed = YvsimWebGLInput.suppressDomEvents;
      try {
        YvsimWebGLInput.suppressDomEvents = true;
        element.value = YvsimWebGLInput.normalizeReplacementText(element, target.value);
        element.yvsimSourceText = target.value.indexOf('\r') < 0 ? null : target.value;
        element.yvsimSourceSelection = null;
        YvsimWebGLInput.setSelection(element, target.anchor, target.focus);
      } finally {
        YvsimWebGLInput.suppressDomEvents = suppressed;
      }
    },

    applyHistory: function (element, event, command) {
      if (!command || !element || element !== YvsimWebGLInput.activeTextElement ||
          element.yvsimIsPassword || YvsimWebGLInput.isCompositionEvent(event)) return false;
      // Even an empty stack must consume the shortcut: native document undo
      // could otherwise change an unfocused field or repeat a replayed edit.
      YvsimWebGLInput.stopHandledEvent(event);
      if (!YvsimWebGLInput.flushPendingKey(element, YvsimWebGLInput.textInputSessionId)) return true;
      var history = element.yvsimHistory;
      if (!history || element.yvsimEditing) return true;
      var from = command < 0 ? history.undo : history.redo;
      var to = command < 0 ? history.redo : history.undo;
      if (!from.length) return true;
      var target = from[from.length - 1];
      var current = history.current;
      YvsimWebGLInput.restoreEdit(element, target);
      YvsimWebGLInput.inputMutationSerial += 1;
      // Use the normal owner/validation path. Only advance the cursor when
      // Unity accepted this exact state, including a possible synchronous resync.
      var sent = false;
      try {
        sent = YvsimWebGLInput.sendTextInputState(element, false, false, true);
      } finally {
        if (!sent && element.yvsimHistory === history) YvsimWebGLInput.restoreEdit(element, current);
      }
      if (element.yvsimHistory !== history) return true;
      if ((element.yvsimSourceText || element.value) === target.value) {
        from.pop();
        to.push(current);
        history.size += command < 0 ? -target.value.length : current.value.length;
        history.current = target;
      }
      YvsimWebGLInput.rememberEdit(element, false);
      return true;
    },

    tryProcessEnterKey: function (element, event, forceEnter) {
      if (element !== YvsimWebGLInput.activeTextElement ||
          !YvsimWebGLInput.enterKeyCallback ||
          YvsimWebGLInput.isCompositionEvent(event) ||
          (!forceEnter && !YvsimWebGLInput.isEnterEvent(event))) {
        return false;
      }

      var session = YvsimWebGLInput.textInputSessionId;
      YvsimWebGLInput.sendTextInputState(element);
      if (element !== YvsimWebGLInput.activeTextElement ||
          session !== YvsimWebGLInput.textInputSessionId) {
        YvsimWebGLInput.stopHandledEvent(event);
        return true;
      }

      var keypadEnter = !!(event &&
        (event.key === 'NumpadEnter' || event.code === 'NumpadEnter'));
      var handled = YvsimWebGLInput.callEdit(element, 'iii', YvsimWebGLInput.enterKeyCallback, [
        keypadEnter ? 1 : 0, YvsimWebGLInput.getModifierFlags(event)
      ]);
      if (!handled && session === YvsimWebGLInput.textInputSessionId) {
        return false;
      }

      YvsimWebGLInput.stopHandledEvent(event);
      return true;
    },

    handleCanvasBeforeInput: function (element, event) {
      if (!YvsimWebGLInput.isCanvasFullscreenTextElement(element) ||
          YvsimWebGLInput.isComposing) {
        return false;
      }

      var selection = YvsimWebGLInput.getEditingSelection(element);
      var value = element.value || '';
      var replacement = null;
      var anchor = selection.anchor;
      var focus = selection.focus;
      switch (event.inputType) {
        case 'insertText':
        case 'insertReplacementText':
          if (typeof event.data !== 'string') {
            return false;
          }
          if (!YvsimWebGLInput.normalizeReplacementText(element, event.data)) {
            YvsimWebGLInput.stopHandledEvent(event);
            return true;
          }
          replacement = event.data;
          break;
        case 'insertLineBreak':
        case 'insertParagraph':
          if (YvsimWebGLInput.activeLineMode !== 2) {
            YvsimWebGLInput.stopHandledEvent(event);
            return true;
          }
          replacement = '\n';
          break;
        case 'deleteContentBackward':
          replacement = '';
          if (anchor === focus) {
            anchor = YvsimWebGLInput.previousCodePointStart(value, anchor);
          }
          break;
        case 'deleteContentForward':
          replacement = '';
          if (anchor === focus) {
            focus = YvsimWebGLInput.nextCodePointEnd(value, focus);
          }
          break;
        default:
          return false;
      }

      var same = YvsimWebGLInput.replaceTextRange(element, anchor, focus, replacement);
      YvsimWebGLInput.stopHandledEvent(event);
      YvsimWebGLInput.sendTextInputState(element, false, same);
      return true;
    },

    flushPendingKey: function (element, expectedSessionId) {
      while (element && element.yvsimPendingKey) {
        element.yvsimPendingKey();
        if (expectedSessionId !== YvsimWebGLInput.textInputSessionId ||
            element !== YvsimWebGLInput.activeTextElement ||
            YvsimWebGLInput.isComposing) {
          return false;
        }
      }
      return element === YvsimWebGLInput.activeTextElement &&
        expectedSessionId === YvsimWebGLInput.textInputSessionId &&
        !YvsimWebGLInput.isComposing;
    },

    handleCanvasPaste: function (element, event) {
      if (element !== YvsimWebGLInput.activeTextElement) {
        return;
      }

      var session = YvsimWebGLInput.textInputSessionId;
      if (!YvsimWebGLInput.flushPendingKey(element, session)) {
        return;
      }

      var clipboardData = event.clipboardData || window.clipboardData;
      if (!clipboardData) {
        return;
      }

      var value = clipboardData.getData('text/plain');
      // An image-only clipboard returns an empty string. Pasting it must not
      // replace the selection, including when a single-line proxy strips newlines.
      if (typeof value !== 'string' ||
          !YvsimWebGLInput.normalizeReplacementText(element, value)) {
        YvsimWebGLInput.stopHandledEvent(event);
        return;
      }
      if (!YvsimWebGLInput.isCanvasFullscreenTextElement(element)) {
        return;
      }

      var selection = YvsimWebGLInput.getEditingSelection(element);
      var same = YvsimWebGLInput.replaceTextRange(
        element,
        selection.anchor,
        selection.focus,
        value
      );
      YvsimWebGLInput.stopHandledEvent(event);
      YvsimWebGLInput.sendTextInputState(element, false, same);
    },

    handleCanvasCopyOrCut: function (element, event, cut) {
      if (element !== YvsimWebGLInput.activeTextElement) {
        if (element && element.yvsimIsPassword) {
          YvsimWebGLInput.stopHandledEvent(event);
        }
        return;
      }

      var session = YvsimWebGLInput.textInputSessionId;
      if (!YvsimWebGLInput.flushPendingKey(element, session)) {
        if (element && element.yvsimIsPassword) {
          YvsimWebGLInput.stopHandledEvent(event);
        }
        return;
      }

      if (element.yvsimIsPassword) {
        YvsimWebGLInput.stopHandledEvent(event);
        return;
      }

      if (!YvsimWebGLInput.isCanvasFullscreenTextElement(element) ||
          !event.clipboardData) {
        return;
      }

      var selection = YvsimWebGLInput.getEditingSelection(element);
      var start = Math.min(selection.anchor, selection.focus);
      var end = Math.max(selection.anchor, selection.focus);
      if (start === end) {
        return;
      }

      event.clipboardData.setData('text/plain', element.value.substring(start, end));
      if (cut) {
        YvsimWebGLInput.replaceTextRange(element, start, end, '');
        YvsimWebGLInput.sendTextInputState(element);
      }
      YvsimWebGLInput.stopHandledEvent(event);
    },

    createTextElement: function (multiline) {
      var element = document.createElement(multiline ? 'textarea' : 'input');
      element.yvsimManagedTextInput = true;
      element.yvsimTextInputOwnerId = YvsimWebGLInput.textInputOwnerId;
      if (!multiline) {
        element.type = 'text';
      }

      YvsimWebGLInput.applyBaseStyle(element);

      // A page framework can move, then refocus, the same node before Unity's
      // next frame. Window deactivation alone keeps the DOM focus and its IME.
      var lostCompositionFocus = false;
      element.addEventListener('blur', function () {
        lostCompositionFocus = document.activeElement !== element &&
          YvsimWebGLInput.compositionElement === element;
      }, false);
      element.addEventListener('focus', function () {
        if (lostCompositionFocus) YvsimWebGLInput.cancelInterruptedComposition(element);
        lostCompositionFocus = false;
      }, false);

      element.addEventListener('compositionstart', function () {
        if (element !== YvsimWebGLInput.activeTextElement) {
          return;
        }

        // Invalidate any queued fallback for the key that started the IME,
        // even if composition is cancelled before the timeout runs.
        lostCompositionFocus = false;
        YvsimWebGLInput.inputMutationSerial += 1;
        YvsimWebGLInput.isComposing = true;
        YvsimWebGLInput.compositionElement = element;
        YvsimWebGLInput.compositionSessionId = YvsimWebGLInput.textInputSessionId;
        var selection = YvsimWebGLInput.getEditingSelection(element);
        YvsimWebGLInput.compositionUpdate = null;
        YvsimWebGLInput.compositionStartValue = element.value || '';
        YvsimWebGLInput.compositionStartAnchor = selection.anchor;
        YvsimWebGLInput.compositionStartFocus = selection.focus;
        if (element.yvsimHistory) {
          element.yvsimHistory.current.anchor = selection.anchor;
          element.yvsimHistory.current.focus = selection.focus;
        }
      }, false);

      element.addEventListener('compositionend', function (event) {
        if (element !== YvsimWebGLInput.activeTextElement ||
            element !== YvsimWebGLInput.compositionElement ||
            YvsimWebGLInput.compositionSessionId !== YvsimWebGLInput.textInputSessionId) {
          return;
        }

        YvsimWebGLInput.isComposing = false;
        YvsimWebGLInput.compositionElement = null;
        var update = YvsimWebGLInput.compositionUpdate;
        if (update) {
          // Unity changed the value while the browser owned a preedit. Restore its
          // latest edit now, without publishing the obsolete composition result.
          YvsimWebGLInput.compositionUpdate = null;
          YvsimWebGLInput.restoreCompositionValue(element, update);
          return;
        }
        if (YvsimWebGLInput.isCanvasFullscreenTextElement(element) &&
            element.value === YvsimWebGLInput.compositionStartValue &&
            event && typeof event.data === 'string' && event.data.length > 0) {
          YvsimWebGLInput.replaceTextRange(
            element,
            YvsimWebGLInput.compositionStartAnchor,
            YvsimWebGLInput.compositionStartFocus,
            event.data
          );
        }
        var same = event && event.data && element.value === YvsimWebGLInput.compositionStartValue &&
          YvsimWebGLInput.compositionStartAnchor !== YvsimWebGLInput.compositionStartFocus;
        YvsimWebGLInput.sendTextInputState(element, false, same);
      }, false);

      element.addEventListener('input', function (event) {
        // A parked owner's history event is valid, but cannot consume the current key.
        if (element === YvsimWebGLInput.activeTextElement) {
          YvsimWebGLInput.inputMutationSerial += 1;
        }
        if (event && event.isComposing) {
          return;
        }
        // Native undo is document-wide and can edit a currently unfocused control.
        var history = event && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo');
        // Some native edits dispatch input without beforeinput. The managed side
        // compares the previous value and selection to detect an equal replacement.
        var inserted = event && event.inputType && event.inputType.indexOf('insert') === 0;
        YvsimWebGLInput.sendTextInputState(element, history, inserted);
        if (history && element !== YvsimWebGLInput.activeTextElement &&
            document.activeElement === element) {
          // Native history can focus the old owner. Keep subsequent typing in Unity's selection.
          if (YvsimWebGLInput.activeTextElement) YvsimWebGLInput.focusActiveTextElement(element);
          else element.blur();
        }
      }, false);

      element.addEventListener('beforeinput', function (event) {
        if (element !== YvsimWebGLInput.activeTextElement) return;
        if (YvsimWebGLInput.isCompositionEvent(event)) {
          return;
        }
        var command = event.inputType === 'historyUndo' ? -1 : event.inputType === 'historyRedo' ? 1 : 0;
        if (event.cancelable && YvsimWebGLInput.applyHistory(element, event, command)) return;
        if (!command && !element.yvsimEditing) YvsimWebGLInput.rememberEdit(element, false);
        if (element.yvsimSourceText) element.yvsimSourceSelection = YvsimWebGLInput.getSelection(element);
        var lineBreak = event &&
          (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph');
        if (lineBreak && YvsimWebGLInput.lineBreakHandledOnKeyDown) {
          YvsimWebGLInput.lineBreakHandledOnKeyDown = false;
          YvsimWebGLInput.stopHandledEvent(event);
          return;
        }
        if (lineBreak && YvsimWebGLInput.tryProcessEnterKey(element, event, true)) {
          return;
        }

        YvsimWebGLInput.handleCanvasBeforeInput(element, event);
      }, false);

      element.addEventListener('paste', function (event) {
        YvsimWebGLInput.handleCanvasPaste(element, event);
      }, false);

      element.addEventListener('copy', function (event) {
        YvsimWebGLInput.handleCanvasCopyOrCut(element, event, false);
      }, false);

      element.addEventListener('cut', function (event) {
        YvsimWebGLInput.handleCanvasCopyOrCut(element, event, true);
      }, false);

      element.addEventListener('select', function () {
        YvsimWebGLInput.sendTextInputState(element);
      }, false);

      element.addEventListener('selectionchange', function () {
        YvsimWebGLInput.sendTextInputState(element);
      }, false);

      element.addEventListener('keyup', function (event) {
        if (element !== YvsimWebGLInput.activeTextElement) return;
        if (YvsimWebGLInput.isEnterEvent(event)) {
          YvsimWebGLInput.lineBreakHandledOnKeyDown = false;
        }

        var key = event && typeof event.key === 'string' ? event.key : '';
        if (YvsimWebGLInput.suppressedNavigationKeys[key]) {
          delete YvsimWebGLInput.suppressedNavigationKeys[key];
          event.stopPropagation();
          return;
        }

        if (YvsimWebGLInput.isModifierKey(key) || YvsimWebGLInput.isCompositionEvent(event)) {
          event.stopPropagation();
          return;
        }

        var code = event && typeof event.code === 'string' ? event.code : '';
        var pending = element.yvsimPendingKey;
        if (pending &&
            ((code && code !== 'Unidentified' && pending.code === code) ||
             pending.key === key ||
             (key.length === 1 && pending.key.length === 1 &&
              pending.key.toLowerCase() === key.toLowerCase()))) {
          pending();
          return;
        }
        YvsimWebGLInput.sendTextInputState(element);
      }, false);

      element.addEventListener('keydown', function (event) {
        if (element !== YvsimWebGLInput.activeTextElement) return;
        // On the first and last IME key, compositionstart/end can be out of
        // phase with the keyboard event. Leave navigation and text to the IME.
        if (YvsimWebGLInput.isCompositionEvent(event)) {
          event.stopPropagation();
          return;
        }
        var inputSessionId = YvsimWebGLInput.textInputSessionId;
        if (YvsimWebGLInput.applyHistory(element, event, YvsimWebGLInput.historyCommand(event))) return;
        // In direct Canvas fullscreen the next key may arrive before the zero-delay
        // fallback. Finish the previous key first unless a native edit consumed it.
        // A text callback may dispatch another printable key while we flush.
        // Drain it before installing this key, so its pending edit is never overwritten.
        if (!YvsimWebGLInput.flushPendingKey(element, inputSessionId)) {
          return;
        }
        if (YvsimWebGLInput.tryProcessEnterKey(element, event, false)) {
          if (inputSessionId === YvsimWebGLInput.textInputSessionId &&
              element === YvsimWebGLInput.activeTextElement) {
            YvsimWebGLInput.lineBreakHandledOnKeyDown = true;
            window.setTimeout(function () {
              if (inputSessionId === YvsimWebGLInput.textInputSessionId) {
                YvsimWebGLInput.lineBreakHandledOnKeyDown = false;
              }
            }, 0);
          }
          return;
        }

        var direction = YvsimWebGLInput.getNavigationDirection(event.key);
        if (direction >= 0 &&
            YvsimWebGLInput.navigationCallback) {
          var handled = dynCall('iiii', YvsimWebGLInput.navigationCallback, [
            direction,
            event.shiftKey ? 1 : 0,
            event.ctrlKey || event.metaKey ? 1 : 0
          ]);
          if (handled) {
            if (inputSessionId === YvsimWebGLInput.textInputSessionId) {
              YvsimWebGLInput.suppressedNavigationKeys[event.key] = true;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
          }
        }

        var key = typeof event.key === 'string' ? event.key : '';
        if (YvsimWebGLInput.isModifierKey(key)) {
          event.stopPropagation();
          return;
        }

        var serial = YvsimWebGLInput.inputMutationSerial;
        var valueBeforeKey = element.value;
        var selectionBeforeKey = YvsimWebGLInput.getEditingSelection(element);
        var manualPrintableFallback =
          YvsimWebGLInput.isCanvasFullscreenTextElement(element) &&
          key.length === 1 &&
          !event.ctrlKey && !event.metaKey && !event.altKey;
        event.stopPropagation();
        var finishKey = function () {
          if (manualPrintableFallback) {
            if (element.yvsimPendingKey !== finishKey) return;
            element.yvsimPendingKey = null;
          }
          if (inputSessionId === YvsimWebGLInput.textInputSessionId &&
              element === YvsimWebGLInput.activeTextElement &&
              !YvsimWebGLInput.isComposing) {
            var currentSelection = YvsimWebGLInput.getEditingSelection(element);
            var same = false;
            if (manualPrintableFallback &&
                serial === YvsimWebGLInput.inputMutationSerial &&
                element.value === valueBeforeKey &&
                currentSelection.anchor === selectionBeforeKey.anchor &&
                currentSelection.focus === selectionBeforeKey.focus) {
              same = YvsimWebGLInput.replaceTextRange(
                element,
                selectionBeforeKey.anchor,
                selectionBeforeKey.focus,
                key
              );
            }
            YvsimWebGLInput.sendTextInputState(element, false, same);
          }
        };
        if (manualPrintableFallback) {
          finishKey.key = key;
          finishKey.code = typeof event.code === 'string' ? event.code : '';
          element.yvsimPendingKey = finishKey;
        }
        window.setTimeout(finishKey, 0);
      }, false);

      return element;
    },

    suppressedNavigationKeys: {},

    getNavigationDirection: function (key) {
      switch (key) {
        case 'ArrowLeft':
          return 0;
        case 'ArrowRight':
          return 1;
        case 'ArrowUp':
          return 2;
        case 'ArrowDown':
          return 3;
        case 'Home':
          return 4;
        case 'End':
          return 5;
        default:
          return -1;
      }
    },

    isModifierKey: function (key) {
      return key === 'Control' || key === 'Shift' || key === 'Alt' ||
        key === 'Meta' || key === 'AltGraph';
    },

    ensureTextElements: function () {
      var key = '$' + YvsimWebGLInput.textInputOwnerId;
      var pair = YvsimWebGLInput.textInputOwners[key];
      if (!pair) {
        if (YvsimWebGLInput.fullscreenWrapper && !YvsimWebGLInput.textHost) {
          YvsimWebGLInput.textHost = YvsimWebGLInput.fullscreenWrapper;
        }
        pair = {
          single: YvsimWebGLInput.createTextElement(false),
          multi: YvsimWebGLInput.createTextElement(true)
        };
        YvsimWebGLInput.textInputOwners[key] = pair;
      }
      YvsimWebGLInput.singleLineInput = pair.single;
      YvsimWebGLInput.multiLineInput = pair.multi;
      YvsimWebGLInput.mountTextElements(true);
    },

    getSelection: function (element) {
      var start = typeof element.selectionStart === 'number' ? element.selectionStart : 0;
      var end = typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
      return element.selectionDirection === 'backward' ?
        { anchor: end, focus: start } : { anchor: start, focus: end };
    },

    getEditingSelection: function (element) {
      var start = typeof element.selectionStart === 'number' ? element.selectionStart : 0;
      var end = typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
      // Align a split caret to the preceding Unicode scalar boundary. Expand a
      // nonempty selection outwards so copying/deleting cannot split a pair.
      var value = element.value || '';
      if (start > 0 && start < value.length &&
          YvsimWebGLInput.previousCodePointStart(value, start + 1) < start) {
        if (start === end) end -= 1;
        start -= 1;
      }
      if (end > 0 && end < value.length &&
          YvsimWebGLInput.previousCodePointStart(value, end + 1) < end) end += 1;
      if (element.selectionDirection === 'backward') {
        return { anchor: end, focus: start };
      }

      return { anchor: start, focus: end };
    },

    setSelection: function (element, anchor, focus) {
      var textLength = element.value.length;
      anchor = Math.max(0, Math.min(anchor, textLength));
      focus = Math.max(0, Math.min(focus, textLength));

      var start = Math.min(anchor, focus);
      var end = Math.max(anchor, focus);
      var direction = anchor > focus ? 'backward' : 'forward';
      try {
        element.setSelectionRange(start, end, direction);
      } catch (exception) {
        try {
          element.setSelectionRange(start, end);
        } catch (ignored) {
        }
      }
    },

    // Textarea exposes LF, whereas Unity offsets refer to the original UTF-16 string.
    // Map only ranges with CRLF. A lone CR consumes one position on both sides.
    sourceTextOffset: function (source, offset) {
      for (var i = source.indexOf('\r\n'); i >= 0 && i < offset; i = source.indexOf('\r\n', i + 2)) {
        offset += 1;
      }
      return offset;
    },

    restoreTextLineBreaks: function (element, value, selection, history, inserted) {
      var source = element.yvsimSourceText;
      var previous = YvsimWebGLInput.normalizeReplacementText(element, source);
      var offset = YvsimWebGLInput.sourceTextOffset;
      var edit = !history && element.yvsimSourceSelection;
      var start = edit ? Math.min(edit.anchor, edit.focus) : 0;
      var oldEnd = edit ? Math.max(edit.anchor, edit.focus) : 0;
      var newEnd = oldEnd + value.length - previous.length;
      // The selected range, when available, disambiguates repeated text and
      // replacing a CRLF with newly typed LF. Verify both unchanged sides.
      var exact = edit && selection.anchor === newEnd && selection.focus === newEnd &&
        start <= newEnd && oldEnd <= previous.length &&
        previous.slice(0, start) === value.slice(0, start) && previous.slice(oldEnd) === value.slice(newEnd);
      if (value !== previous || (exact && inserted && oldEnd > start)) {
        if (!exact) {
          // History, unselected deletions and edits without beforeinput may
          // leave no usable range. Match from the end up to the new caret first.
          start = 0;
          oldEnd = previous.length;
          newEnd = value.length;
          var caret = Math.max(selection.anchor, selection.focus);
          while (oldEnd > 0 && newEnd > caret && previous[oldEnd - 1] === value[newEnd - 1]) {
            oldEnd--;
            newEnd--;
          }
          while (start < oldEnd && start < newEnd && previous[start] === value[start]) start++;
          while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === value[newEnd - 1]) {
            oldEnd--;
            newEnd--;
          }
        }
        var left = source.slice(0, offset(source, start));
        var right = value.slice(start, newEnd) + source.slice(offset(source, oldEnd));
        // Removing the character in CR + X + LF must leave two visible lines.
        if (left.slice(-1) === '\r' && right[0] === '\n') {
          // Changing just the last CR would merge its predecessor with the new LF.
          var run = left.length;
          while (run > 0 && left[run - 1] === '\r') run--;
          left = left.slice(0, run) + left.slice(run).replace(/\r/g, '\n');
        }
        source = left + right;
        element.yvsimSourceText = source.indexOf('\r') < 0 ? null : source;
      }
      element.yvsimSourceSelection = { anchor: selection.anchor, focus: selection.focus };
      selection.anchor = offset(source, selection.anchor);
      selection.focus = offset(source, selection.focus);
      return source;
    },

    // The callback can synchronously normalize, reject or replace the edit.
    // Record the final synchronized value once, never an intermediate preedit.
    callEdit: function (element, signature, callback, args, replay) {
      if (!element) return dynCall(signature, callback, args);
      var outer = element.yvsimEditing;
      element.yvsimEditing = true;
      try {
        return dynCall(signature, callback, args);
      } finally {
        element.yvsimEditing = outer;
        if (!outer && !replay) YvsimWebGLInput.rememberEdit(element, true);
      }
    },

    sendTextInputState: function (element, nativeHistory, checkReplacement, replay) {
      // Selection events can also expose the IME preedit text. Only publish
      // this element's committed value once compositionend validates its session.
      if (YvsimWebGLInput.suppressDomEvents ||
          (YvsimWebGLInput.isComposing && element === YvsimWebGLInput.compositionElement) ||
          !YvsimWebGLInput.isManagedTextElement(element) ||
          (nativeHistory && !element.yvsimCurrentLineMode) ||
          (element !== YvsimWebGLInput.activeTextElement && !nativeHistory) ||
          !YvsimWebGLInput.textInputCallback) {
        return;
      }

      if (!YvsimWebGLInput.textEncoder) {
        YvsimWebGLInput.textEncoder = new TextEncoder();
      }

      var selection = YvsimWebGLInput.getSelection(element);
      var value = element.value;
      var previousSourceText = element.yvsimSourceText;
      var previousSourceSelection = element.yvsimSourceSelection;
      if (element.yvsimSourceText) {
        value = YvsimWebGLInput.restoreTextLineBreaks(element, value, selection, nativeHistory, checkReplacement);
      }
      var bytes = YvsimWebGLInput.textEncoder.encode(value);
      var pointer = _malloc(Math.max(bytes.length, 1));
      if (!pointer) {
        element.yvsimSourceText = previousSourceText;
        element.yvsimSourceSelection = previousSourceSelection;
        console.error('YvsimWebGLInput failed to allocate UTF-8 memory.');
        return;
      }

      try {
        if (bytes.length > 0) {
          HEAPU8.set(bytes, pointer);
        }

        YvsimWebGLInput.callEdit(element, 'viiiiii', YvsimWebGLInput.textInputCallback, [
          pointer,
          bytes.length,
          selection.anchor,
          selection.focus,
          YvsimWebGLInput.canvasPointerInteractionActive ? 0 : (checkReplacement ? 3 : 1),
          element.yvsimTextInputOwnerId
        ], replay);
        return true;
      } catch (exception) {
        element.yvsimSourceText = previousSourceText;
        element.yvsimSourceSelection = previousSourceSelection;
        throw exception;
      } finally {
        _free(pointer);
      }
    },

    updateElementGeometry: function (
      element,
      screenX,
      screenY,
      screenWidth,
      screenHeight,
      unityScreenWidth,
      unityScreenHeight
    ) {
      var canvas = YvsimWebGLInput.getCanvas();
      if (!canvas || !canvas.getBoundingClientRect) {
        return;
      }

      var canvasRect = canvas.getBoundingClientRect();
      var safeUnityWidth = Math.max(unityScreenWidth, 1);
      var safeUnityHeight = Math.max(unityScreenHeight, 1);
      var left = canvasRect.left + screenX / safeUnityWidth * canvasRect.width;
      var top = canvasRect.top +
        (safeUnityHeight - screenY - screenHeight) / safeUnityHeight * canvasRect.height;
      var width = Math.max(screenWidth / safeUnityWidth * canvasRect.width, 1);
      var height = Math.max(screenHeight / safeUnityHeight * canvasRect.height, 1);

      element.style.left = left + 'px';
      element.style.top = top + 'px';
      element.style.width = width + 'px';
      element.style.height = height + 'px';
    },

    parkTextElement: function (element) {
      // Chromium consumes undo without editing an input with display:none.
      // Keep its editing host laid out, outside the viewport and tab order.
      element.yvsimPendingKey = null;
      element.setAttribute('aria-hidden', 'true');
      element.style.left = '-10000px';
      element.style.top = '0px';
      element.style.width = '1px';
      element.style.height = '1px';
      element.style.opacity = '0';
      // blur can synchronously reopen this field, change owner, or unload the player.
      element.blur();
    },

    beginOrUpdateTextInput: function (
      utf8Bytes,
      byteLength,
      selectionAnchor,
      selectionFocus,
      lineMode,
      screenX,
      screenY,
      screenWidth,
      screenHeight,
      unityScreenWidth,
      unityScreenHeight,
      begin
    ) {
      if (YvsimWebGLInput.unregistering) return;
      var initialSession = YvsimWebGLInput.textInputSessionId;
      YvsimWebGLInput.ensureTextElements();
      if (initialSession !== YvsimWebGLInput.textInputSessionId) return;
      var element = lineMode === 0 ?
        YvsimWebGLInput.singleLineInput :
        YvsimWebGLInput.multiLineInput;
      if (!element) {
        return;
      }

      YvsimWebGLInput.maintainFullscreenCanvasStyle();
      YvsimWebGLInput.exitPointerLockForTextInput();
      YvsimWebGLInput.updateElementGeometry(
        element,
        screenX,
        screenY,
        screenWidth,
        screenHeight,
        unityScreenWidth,
        unityScreenHeight
      );

      if (begin || YvsimWebGLInput.activeTextElement !== element) {
        var previousElement = YvsimWebGLInput.activeTextElement;
        var session = ++YvsimWebGLInput.textInputSessionId;
        YvsimWebGLInput.lineBreakHandledOnKeyDown = false;
        YvsimWebGLInput.activeTextElement = null;
        YvsimWebGLInput.isComposing = false;
        YvsimWebGLInput.compositionElement = null;
        YvsimWebGLInput.compositionUpdate = null;
        if (previousElement && previousElement !== element) {
          YvsimWebGLInput.parkTextElement(previousElement);
          if (session !== YvsimWebGLInput.textInputSessionId ||
              !YvsimWebGLInput.isManagedTextElement(element) ||
              element.yvsimTextInputOwnerId !== YvsimWebGLInput.textInputOwnerId) return;
        }

        YvsimWebGLInput.activeTextElement = element;
        element.yvsimPendingKey = null;
        YvsimWebGLInput.suppressedNavigationKeys = {};
        // An old input/textarea for the same owner must not overwrite its new mode.
        YvsimWebGLInput.singleLineInput.yvsimCurrentLineMode = element === YvsimWebGLInput.singleLineInput;
        YvsimWebGLInput.multiLineInput.yvsimCurrentLineMode = element === YvsimWebGLInput.multiLineInput;
        element.style.opacity = '0.02';
        element.style.display = 'block';
      }

      element.yvsimIsPassword = !!YvsimWebGLInput.textInputIsPassword;
      if (element.yvsimIsPassword) {
        YvsimWebGLInput.singleLineInput.yvsimHistory = YvsimWebGLInput.multiLineInput.yvsimHistory = null;
      }
      element.setAttribute('aria-hidden', element.yvsimIsPassword ? 'true' : 'false');

      // A pointer session can begin on an unfocused Unity input field and
      // activate browser text input before pointerup. Keep this flag monotonic
      // for the session so its release receives the same recovery guarantee.
      if (YvsimWebGLInput.canvasPointerInteractionActive) {
        YvsimWebGLInput.canvasPointerInteractionHadTextInput = true;
      }

      YvsimWebGLInput.activeLineMode = lineMode;

      var value = YvsimWebGLInput.readUtf8(utf8Bytes, byteLength);
      element.yvsimSourceText = lineMode !== 0 && value.indexOf('\r') >= 0 ? value : null;
      if (element.yvsimSourceText || (lineMode === 0 && /[\r\n]/.test(value))) {
        var normalize = YvsimWebGLInput.normalizeReplacementText;
        selectionAnchor = normalize(element, value.slice(0, Math.max(selectionAnchor, 0))).length;
        selectionFocus = normalize(element, value.slice(0, Math.max(selectionFocus, 0))).length;
        value = normalize(element, value);
      }
      element.yvsimSourceSelection = element.yvsimSourceText ?
        { anchor: selectionAnchor, focus: selectionFocus } : null;
      if (YvsimWebGLInput.isComposing) {
        if (value !== YvsimWebGLInput.compositionStartValue || YvsimWebGLInput.compositionUpdate) {
          YvsimWebGLInput.compositionUpdate = {
            value: value, anchor: selectionAnchor, focus: selectionFocus
          };
        }
      } else {
        YvsimWebGLInput.suppressDomEvents = true;
        try {
          if (element.value !== value) {
            element.value = value;
          }
          var currentSelection = YvsimWebGLInput.getSelection(element);
          if (currentSelection.anchor !== selectionAnchor ||
              currentSelection.focus !== selectionFocus) {
            YvsimWebGLInput.setSelection(element, selectionAnchor, selectionFocus);
          }
        } finally {
          YvsimWebGLInput.suppressDomEvents = false;
        }
      }

      if (!element.yvsimEditing) YvsimWebGLInput.rememberEdit(element, false);
      YvsimWebGLInput.exitPointerLockForTextInput();
      YvsimWebGLInput.focusActiveTextElement();
    },

    syncParkedTextInput: function (
      ownerId,
      utf8Bytes,
      byteLength,
      selectionAnchor,
      selectionFocus,
      lineMode,
      isPassword
    ) {
      if (YvsimWebGLInput.unregistering) return;
      var pair = YvsimWebGLInput.textInputOwners['$' + ownerId];
      if (!pair) return;
      var element = lineMode === 0 ? pair.single : pair.multi;
      if (!element || element === YvsimWebGLInput.activeTextElement) return;

      pair.single.yvsimCurrentLineMode = element === pair.single;
      pair.multi.yvsimCurrentLineMode = element === pair.multi;
      element.yvsimIsPassword = !!isPassword;
      if (element.yvsimIsPassword) pair.single.yvsimHistory = pair.multi.yvsimHistory = null;
      var value = YvsimWebGLInput.readUtf8(utf8Bytes, byteLength);
      element.yvsimSourceText = lineMode !== 0 && value.indexOf('\r') >= 0 ? value : null;
      if (element.yvsimSourceText || (lineMode === 0 && /[\r\n]/.test(value))) {
        var normalize = YvsimWebGLInput.normalizeReplacementText;
        selectionAnchor = normalize(element, value.slice(0, Math.max(selectionAnchor, 0))).length;
        selectionFocus = normalize(element, value.slice(0, Math.max(selectionFocus, 0))).length;
        value = normalize(element, value);
      }
      element.yvsimSourceSelection = element.yvsimSourceText ?
        { anchor: selectionAnchor, focus: selectionFocus } : null;
      YvsimWebGLInput.suppressDomEvents = true;
      try {
        if (element.value !== value) {
          element.value = value;
        }
        var currentSelection = YvsimWebGLInput.getSelection(element);
        if (currentSelection.anchor !== selectionAnchor ||
            currentSelection.focus !== selectionFocus) {
          YvsimWebGLInput.setSelection(element, selectionAnchor, selectionFocus);
        }
      } finally {
        YvsimWebGLInput.suppressDomEvents = false;
      }
      if (!element.yvsimEditing) YvsimWebGLInput.rememberEdit(element, false);
    },

    endTextInput: function () {
      var element = YvsimWebGLInput.activeTextElement;
      YvsimWebGLInput.activeTextElement = null;
      YvsimWebGLInput.activeLineMode = 0;
      YvsimWebGLInput.textInputSessionId += 1;
      YvsimWebGLInput.lineBreakHandledOnKeyDown = false;
      YvsimWebGLInput.isComposing = false;
      YvsimWebGLInput.compositionElement = null;
      YvsimWebGLInput.compositionUpdate = null;
      YvsimWebGLInput.compositionStartValue = '';
      YvsimWebGLInput.compositionStartAnchor = 0;
      YvsimWebGLInput.compositionStartFocus = 0;
      YvsimWebGLInput.inputMutationSerial = 0;
      YvsimWebGLInput.suppressedNavigationKeys = {};
      if (element) {
        YvsimWebGLInput.parkTextElement(element);
      }
    },

    releaseTextInputOwner: function (ownerId) {
      var key = '$' + ownerId;
      var pair = YvsimWebGLInput.textInputOwners[key];
      if (!pair) return;
      // Retire this pair before blur so a reentrant begin creates a new pair.
      delete YvsimWebGLInput.textInputOwners[key];
      pair.single.yvsimHistory = pair.multi.yvsimHistory = null;
      pair.single.yvsimManagedTextInput = pair.multi.yvsimManagedTextInput = false;
      if (YvsimWebGLInput.textInputOwnerId === ownerId) {
        YvsimWebGLInput.singleLineInput = null;
        YvsimWebGLInput.multiLineInput = null;
        YvsimWebGLInput.textInputIsPassword = false;
      }
      if (YvsimWebGLInput.activeTextElement === pair.single ||
          YvsimWebGLInput.activeTextElement === pair.multi) YvsimWebGLInput.endTextInput();
      if (pair.single.parentNode) pair.single.parentNode.removeChild(pair.single);
      if (pair.multi.parentNode) pair.multi.parentNode.removeChild(pair.multi);
    },

    removeTextElements: function () {
      YvsimWebGLInput.endTextInput();
      var keys = Object.keys(YvsimWebGLInput.textInputOwners);
      for (var i = 0; i < keys.length; i += 1) {
        YvsimWebGLInput.releaseTextInputOwner(Number(keys[i].substring(1)));
      }
      YvsimWebGLInput.textInputOwnerId = 0;
      YvsimWebGLInput.textInputIsPassword = false;
      YvsimWebGLInput.singleLineInput = null;
      YvsimWebGLInput.multiLineInput = null;
    },

    unregisterCallbacks: function () {
      if (YvsimWebGLInput.unregistering) return;
      YvsimWebGLInput.unregistering = true;
      try {
        YvsimWebGLInput.removeTextElements();
        // Remove listeners last, including registrations from synchronous blur.
        YvsimWebGLInput.removeHandlers();
      } finally {
        YvsimWebGLInput.unregistering = false;
      }
      var host = YvsimWebGLInput.textHost;
      if (host && host.parentNode) host.parentNode.removeChild(host);
      YvsimWebGLInput.textHost = null;
      YvsimWebGLInput.mountedTextHost = null;
      YvsimWebGLInput.pasteCallback = 0;
      YvsimWebGLInput.copyCallback = 0;
      YvsimWebGLInput.textInputCallback = 0;
      YvsimWebGLInput.navigationCallback = 0;
      YvsimWebGLInput.enterKeyCallback = 0;
      YvsimWebGLInput.pointerReleaseCallback = 0;
      YvsimWebGLInput.pointerCancelCallback = 0;
      YvsimWebGLInput.pointerDownCallback = 0;
      YvsimWebGLInput.copyText = '';
      YvsimWebGLInput.copyTextReady = false;
    },

    removeHandlers: function (keepClipboard) {
      if (!keepClipboard && YvsimWebGLInput.pasteHandler) {
        document.removeEventListener('paste', YvsimWebGLInput.pasteHandler, true);
        YvsimWebGLInput.pasteHandler = null;
      }

      if (!keepClipboard && YvsimWebGLInput.copyHandler) {
        document.removeEventListener('copy', YvsimWebGLInput.copyHandler, true);
        YvsimWebGLInput.copyHandler = null;
      }

      if (!keepClipboard && YvsimWebGLInput.keyHandler) {
        window.removeEventListener('keydown', YvsimWebGLInput.keyHandler, true);
        YvsimWebGLInput.keyHandler = null;
      }

      var canvas = YvsimWebGLInput.listenerCanvas;
      if (canvas && YvsimWebGLInput.canvasPointerDownHandler) {
        canvas.removeEventListener('pointerdown', YvsimWebGLInput.canvasPointerDownHandler, true);
        canvas.removeEventListener('mousedown', YvsimWebGLInput.canvasPointerDownHandler, true);
        canvas.removeEventListener('touchstart', YvsimWebGLInput.canvasPointerDownHandler, true);
      }
      YvsimWebGLInput.canvasPointerDownHandler = null;

      if (YvsimWebGLInput.canvasPointerHandler) {
        window.removeEventListener('pointerup', YvsimWebGLInput.canvasPointerHandler, true);
        window.removeEventListener('mouseup', YvsimWebGLInput.canvasPointerHandler, true);
        window.removeEventListener('touchend', YvsimWebGLInput.canvasPointerHandler, true);
        window.removeEventListener('pointercancel', YvsimWebGLInput.canvasPointerHandler, true);
        window.removeEventListener('touchcancel', YvsimWebGLInput.canvasPointerHandler, true);
      }
      YvsimWebGLInput.canvasPointerHandler = null;

      if (YvsimWebGLInput.windowBlurHandler) {
        window.removeEventListener('blur', YvsimWebGLInput.windowBlurHandler, true);
        YvsimWebGLInput.windowBlurHandler = null;
      }
      YvsimWebGLInput.cancelCanvasPointerInteraction();

      if (YvsimWebGLInput.fullscreenHandler) {
        document.removeEventListener('fullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.removeEventListener('mozfullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.removeEventListener('webkitfullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.removeEventListener('MSFullscreenChange', YvsimWebGLInput.fullscreenHandler, false);
        YvsimWebGLInput.fullscreenHandler = null;
      }

      if (YvsimWebGLInput.pointerLockHandler) {
        document.removeEventListener('pointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
        document.removeEventListener('mozpointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
        document.removeEventListener('webkitpointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
        YvsimWebGLInput.pointerLockHandler = null;
      }

      if (YvsimWebGLInput.resizeHandler) {
        window.removeEventListener('resize', YvsimWebGLInput.resizeHandler, false);
        window.removeEventListener('orientationchange', YvsimWebGLInput.resizeHandler, false);
        YvsimWebGLInput.resizeHandler = null;
      }

      if (YvsimWebGLInput.windowFocusHandler) {
        window.removeEventListener('focus', YvsimWebGLInput.windowFocusHandler, false);
        YvsimWebGLInput.windowFocusHandler = null;
      }

      YvsimWebGLInput.restoreCanvasFullscreenRedirect();
      YvsimWebGLInput.listenerCanvas = null;
    },

    isUnityCanvasTarget: function (event) {
      var canvas = YvsimWebGLInput.getCanvas();
      return !!canvas && (event.target === canvas || document.activeElement === canvas);
    },

    handleKeyDown: function (event) {
      if (YvsimWebGLInput.isManagedTextElement(event.target) ||
          YvsimWebGLInput.isCompositionEvent(event)) {
        return;
      }

      if ((!event.ctrlKey && !event.metaKey) || event.altKey ||
          !YvsimWebGLInput.isUnityCanvasTarget(event)) {
        return;
      }

      var key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
      if (YvsimWebGLInput.applyHistory(YvsimWebGLInput.activeTextElement, event,
          YvsimWebGLInput.historyCommand(event))) return;
      if (key === 'c' || key === 'v') {
        event.stopImmediatePropagation();
      }
    },

    flushCanvasClipboardKey: function () {
      var element = YvsimWebGLInput.activeTextElement;
      // A value-changed listener may have replaced or ended the input session.
      return !element || !element.yvsimPendingKey ||
        YvsimWebGLInput.flushPendingKey(element, YvsimWebGLInput.textInputSessionId);
    },

    handlePaste: function (event) {
      if (YvsimWebGLInput.isManagedTextElement(event.target)) {
        return;
      }

      // Unrelated HTML controls on the page must keep native clipboard behaviour, so
      // only clipboard events that belong to the Unity Canvas reach the bridge.
      if (!YvsimWebGLInput.pasteCallback ||
          !YvsimWebGLInput.isUnityCanvasTarget(event)) {
        return;
      }

      if (!YvsimWebGLInput.flushCanvasClipboardKey()) return;

      var clipboardData = event.clipboardData || window.clipboardData;
      if (!clipboardData) {
        return;
      }

      var value = clipboardData.getData('text/plain');
      if (typeof value !== 'string' || value.length === 0) {
        return;
      }

      if (!YvsimWebGLInput.textEncoder) {
        YvsimWebGLInput.textEncoder = new TextEncoder();
      }

      var bytes = YvsimWebGLInput.textEncoder.encode(value);
      var pointer = _malloc(Math.max(bytes.length, 1));
      if (!pointer) {
        console.error('YvsimWebGLInput failed to allocate UTF-8 memory.');
        return;
      }

      var handled = 0;
      try {
        if (bytes.length > 0) {
          HEAPU8.set(bytes, pointer);
        }

        handled = YvsimWebGLInput.callEdit(YvsimWebGLInput.activeTextElement, 'iii', YvsimWebGLInput.pasteCallback, [
          pointer,
          bytes.length
        ]);
      } finally {
        _free(pointer);
      }

      if (handled) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },

    handleCopy: function (event) {
      if (YvsimWebGLInput.isManagedTextElement(event.target)) {
        return;
      }

      // Same rule as handlePaste: copying from an external HTML control stays native.
      if (!YvsimWebGLInput.copyCallback || !event.clipboardData ||
          !YvsimWebGLInput.isUnityCanvasTarget(event)) {
        return;
      }

      if (!YvsimWebGLInput.flushCanvasClipboardKey()) return;

      YvsimWebGLInput.copyText = '';
      YvsimWebGLInput.copyTextReady = false;
      var handled = dynCall('i', YvsimWebGLInput.copyCallback, []);
      if (!handled || !YvsimWebGLInput.copyTextReady) {
        return;
      }

      event.clipboardData.setData('text/plain', YvsimWebGLInput.copyText);
      event.preventDefault();
      event.stopImmediatePropagation();
    },

    scheduleFocusRecovery: function (layout, unlock) {
      // A delayed resize/fullscreen task may outlive the player that queued it.
      var handler = YvsimWebGLInput.windowFocusHandler;
      var session = YvsimWebGLInput.textInputSessionId;
      var recover = function () {
        if (handler !== YvsimWebGLInput.windowFocusHandler ||
            session !== YvsimWebGLInput.textInputSessionId) return;
        if (layout) YvsimWebGLInput.maintainFullscreenCanvasStyle();
        if (unlock) YvsimWebGLInput.exitPointerLockForTextInput();
        YvsimWebGLInput.mountTextElements();
        YvsimWebGLInput.focusActiveTextElement();
      };
      window.setTimeout(recover, 0);
      if (layout) window.setTimeout(recover, 150);
    },

    installCanvasAndFullscreenHandlers: function () {
      var canvas = YvsimWebGLInput.getCanvas();
      if (YvsimWebGLInput.listenerCanvas && YvsimWebGLInput.listenerCanvas !== canvas) {
        YvsimWebGLInput.removeHandlers(true);
      }
      YvsimWebGLInput.listenerCanvas = canvas;
      YvsimWebGLInput.installCanvasFullscreenRedirect();
      if (canvas && !YvsimWebGLInput.canvasPointerDownHandler) {
        YvsimWebGLInput.canvasPointerDownHandler = function (event) {
          YvsimWebGLInput.beginCanvasPointerInteraction(event);
        };
        canvas.addEventListener('pointerdown', YvsimWebGLInput.canvasPointerDownHandler, true);
        canvas.addEventListener('mousedown', YvsimWebGLInput.canvasPointerDownHandler, true);
        canvas.addEventListener('touchstart', YvsimWebGLInput.canvasPointerDownHandler, true);
      }

      if (!YvsimWebGLInput.canvasPointerHandler) {
        YvsimWebGLInput.canvasPointerHandler = function (event) {
          if (!YvsimWebGLInput.isMatchingCanvasPointerRelease(event)) {
            return;
          }

          if (YvsimWebGLInput.isCanvasPointerCancelEvent(event)) {
            YvsimWebGLInput.terminateCancelledGesture(false);
            return;
          }

          var mouseReleaseRecoveryScheduled =
            YvsimWebGLInput.scheduleCanvasMouseReleaseRecovery(event);
          YvsimWebGLInput.finishCanvasPointerInteraction(mouseReleaseRecoveryScheduled);
        };
        window.addEventListener('pointerup', YvsimWebGLInput.canvasPointerHandler, true);
        window.addEventListener('mouseup', YvsimWebGLInput.canvasPointerHandler, true);
        window.addEventListener('touchend', YvsimWebGLInput.canvasPointerHandler, true);
        window.addEventListener('pointercancel', YvsimWebGLInput.canvasPointerHandler, true);
        window.addEventListener('touchcancel', YvsimWebGLInput.canvasPointerHandler, true);
      }

      if (!YvsimWebGLInput.windowBlurHandler) {
        YvsimWebGLInput.windowBlurHandler = function (event) {
          // This capture listener also sees blur events from the hidden text
          // element and Canvas. Only a real window blur ends the pointer session.
          if ((event && event.target !== window) || YvsimWebGLInput.canvasPointerReleasePending) {
            return;
          }

          YvsimWebGLInput.terminateCancelledGesture(true);
        };
        window.addEventListener('blur', YvsimWebGLInput.windowBlurHandler, true);
      }

      if (!YvsimWebGLInput.fullscreenHandler) {
        YvsimWebGLInput.fullscreenHandler = function () {
          if (YvsimWebGLInput.fullscreenWrapper &&
              YvsimWebGLInput.getFullscreenElement() !==
                YvsimWebGLInput.fullscreenWrapper) {
            YvsimWebGLInput.cleanupFullscreenWrapper();
          }
          YvsimWebGLInput.maintainFullscreenCanvasStyle();
          YvsimWebGLInput.exitPointerLockForTextInput();
          YvsimWebGLInput.mountTextElements();
          YvsimWebGLInput.scheduleFocusRecovery(true, true);
        };
        document.addEventListener('fullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.addEventListener('mozfullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.addEventListener('webkitfullscreenchange', YvsimWebGLInput.fullscreenHandler, false);
        document.addEventListener('MSFullscreenChange', YvsimWebGLInput.fullscreenHandler, false);
      }

      if (!YvsimWebGLInput.pointerLockHandler) {
        YvsimWebGLInput.pointerLockHandler = function () {
          if (!YvsimWebGLInput.activeTextElement) {
            return;
          }

          YvsimWebGLInput.exitPointerLockForTextInput();
          YvsimWebGLInput.scheduleFocusRecovery(false, false);
        };
        document.addEventListener('pointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
        document.addEventListener('mozpointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
        document.addEventListener('webkitpointerlockchange', YvsimWebGLInput.pointerLockHandler, false);
      }

      if (!YvsimWebGLInput.resizeHandler) {
        YvsimWebGLInput.resizeHandler = function () {
          YvsimWebGLInput.scheduleFocusRecovery(true, false);
        };
        window.addEventListener('resize', YvsimWebGLInput.resizeHandler, false);
        window.addEventListener('orientationchange', YvsimWebGLInput.resizeHandler, false);
      }

      if (!YvsimWebGLInput.windowFocusHandler) {
        YvsimWebGLInput.windowFocusHandler = function () {
          YvsimWebGLInput.scheduleFocusRecovery(false, false);
        };
        window.addEventListener('focus', YvsimWebGLInput.windowFocusHandler, false);
      }
    }
  },

  YvsimWebGLInput_RegisterClipboardCallbacks__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterClipboardCallbacks: function (pasteCallback, copyCallback) {
    YvsimWebGLInput.installCanvasAndFullscreenHandlers();
    // Some hosts unload a Player via Quit() without running managed OnDestroy.
    if (typeof Module !== 'undefined' && Array.isArray(Module.deinitializers) &&
        Module.deinitializers.indexOf(YvsimWebGLInput.unregisterCallbacks) === -1) {
      Module.deinitializers.push(YvsimWebGLInput.unregisterCallbacks);
    }
    YvsimWebGLInput.pasteCallback = pasteCallback;
    YvsimWebGLInput.copyCallback = copyCallback;
    if (YvsimWebGLInput.pasteHandler) return;
    YvsimWebGLInput.pasteHandler = YvsimWebGLInput.handlePaste;
    YvsimWebGLInput.copyHandler = YvsimWebGLInput.handleCopy;
    YvsimWebGLInput.keyHandler = YvsimWebGLInput.handleKeyDown;
    document.addEventListener('paste', YvsimWebGLInput.pasteHandler, true);
    document.addEventListener('copy', YvsimWebGLInput.copyHandler, true);
    window.addEventListener('keydown', YvsimWebGLInput.keyHandler, true);
  },

  YvsimWebGLInput_RegisterTextInputCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterTextInputCallback: function (callback) {
    YvsimWebGLInput.textInputCallback = callback;
    YvsimWebGLInput.installCanvasAndFullscreenHandlers();
  },

  YvsimWebGLInput_RegisterNavigationCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterNavigationCallback: function (callback) {
    YvsimWebGLInput.navigationCallback = callback;
  },

  YvsimWebGLInput_RegisterEnterKeyCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterEnterKeyCallback: function (callback) {
    YvsimWebGLInput.enterKeyCallback = callback;
  },

  YvsimWebGLInput_RegisterPointerReleaseCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterPointerReleaseCallback: function (callback) {
    YvsimWebGLInput.pointerReleaseCallback = callback;
  },

  YvsimWebGLInput_RegisterPointerCancelCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterPointerCancelCallback: function (callback) {
    YvsimWebGLInput.pointerCancelCallback = callback;
  },

  YvsimWebGLInput_RegisterPointerDownCallback__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_RegisterPointerDownCallback: function (callback) {
    YvsimWebGLInput.pointerDownCallback = callback;
    YvsimWebGLInput.installCanvasAndFullscreenHandlers();
  },

  YvsimWebGLInput_UnregisterCallbacks__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_UnregisterCallbacks: function () {
    YvsimWebGLInput.unregisterCallbacks();
  },

  YvsimWebGLInput_SetCopyText__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_SetCopyText: function (utf8Bytes, byteLength) {
    YvsimWebGLInput.copyText = YvsimWebGLInput.readUtf8(utf8Bytes, byteLength);
    YvsimWebGLInput.copyTextReady = true;
  },

  YvsimWebGLInput_SetTextInputOwner__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_SetTextInputOwner: function (ownerId) {
    // BeginTextInput parks the previous owner inside its guarded session.
    if (YvsimWebGLInput.textInputOwnerId !== ownerId) {
      YvsimWebGLInput.textInputIsPassword = false;
    }
    YvsimWebGLInput.textInputOwnerId = ownerId;
  },

  YvsimWebGLInput_SetTextInputPassword__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_SetTextInputPassword: function (isPassword) {
    YvsimWebGLInput.textInputIsPassword = !!isPassword;
  },

  YvsimWebGLInput_SyncParkedTextInput__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_SyncParkedTextInput: function (
    ownerId,
    utf8Bytes,
    byteLength,
    selectionAnchor,
    selectionFocus,
    lineMode,
    isPassword
  ) {
    YvsimWebGLInput.syncParkedTextInput(
      ownerId,
      utf8Bytes,
      byteLength,
      selectionAnchor,
      selectionFocus,
      lineMode,
      isPassword
    );
  },

  YvsimWebGLInput_ReleaseTextInputOwner__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_ReleaseTextInputOwner: function (ownerId) {
    YvsimWebGLInput.releaseTextInputOwner(ownerId);
  },

  YvsimWebGLInput_BeginTextInput__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_BeginTextInput: function (
    utf8Bytes,
    byteLength,
    selectionAnchor,
    selectionFocus,
    lineMode,
    screenX,
    screenY,
    screenWidth,
    screenHeight,
    unityScreenWidth,
    unityScreenHeight
  ) {
    YvsimWebGLInput.beginOrUpdateTextInput(
      utf8Bytes,
      byteLength,
      selectionAnchor,
      selectionFocus,
      lineMode,
      screenX,
      screenY,
      screenWidth,
      screenHeight,
      unityScreenWidth,
      unityScreenHeight,
      true
    );
  },

  YvsimWebGLInput_UpdateTextInput__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_UpdateTextInput: function (
    utf8Bytes,
    byteLength,
    selectionAnchor,
    selectionFocus,
    lineMode,
    screenX,
    screenY,
    screenWidth,
    screenHeight,
    unityScreenWidth,
    unityScreenHeight
  ) {
    YvsimWebGLInput.beginOrUpdateTextInput(
      utf8Bytes,
      byteLength,
      selectionAnchor,
      selectionFocus,
      lineMode,
      screenX,
      screenY,
      screenWidth,
      screenHeight,
      unityScreenWidth,
      unityScreenHeight,
      false
    );
  },

  YvsimWebGLInput_EndTextInput__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_EndTextInput: function () {
    YvsimWebGLInput.endTextInput();
  },

  YvsimWebGLInput_CompletePointerInteraction__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_CompletePointerInteraction: function () {
    YvsimWebGLInput.completeCanvasPointerInteractionFromUnity();
  },

  YvsimWebGLInput_EnsureTextInputFocus__deps: ['$YvsimWebGLInput'],
  YvsimWebGLInput_EnsureTextInputFocus: function () {
    YvsimWebGLInput.maintainFullscreenCanvasStyle();
    YvsimWebGLInput.exitPointerLockForTextInput();
    YvsimWebGLInput.mountTextElements(true);
    if (document.activeElement !== YvsimWebGLInput.activeTextElement) {
      YvsimWebGLInput.focusActiveTextElement();
    }
  }
};

mergeInto(LibraryManager.library, YvsimWebGLInputLibrary);
