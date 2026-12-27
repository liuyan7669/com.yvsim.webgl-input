using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using AOT;
using UnityEngine;
using UnityEngine.Scripting;

[assembly: AlwaysLinkAssembly]

namespace Yvsim.WebGLInput
{
    /// <summary>
    /// Unity WebGL 浏览器文本输入桥。
    /// WebGL Player 会自动初始化；Editor 和其他 Player 保持 Unity 原生输入行为。
    /// UGUI InputField 和 TMP_InputField 都使用运行时反射适配，因此不同 Unity 版本未安装其中一个 UI 包时也能编译。
    /// </summary>
    [Preserve]
    public static class WebGLClipboardPasteBridge
    {
        private static readonly UTF8Encoding StrictUtf8 = new UTF8Encoding(false, true);
        private static readonly Vector3[] InputWorldCorners = new Vector3[4];
        private const int SingleLineMode = 0;
        private const int MultiLineSubmitMode = 1;
        private const int MultiLineNewlineMode = 2;
        private const int ShiftModifierFlag = 1 << 0;
        private const int ControlModifierFlag = 1 << 1;
        private const int AltModifierFlag = 1 << 2;
        private const int CommandModifierFlag = 1 << 3;
        private const int MinimumCaretWidth = 3;
#pragma warning disable 0414 // Read only in the WebGL Player branch; Editor tests still inspect the queued state.
        private static bool pointerReleaseRecoveryPending;
        private static bool pointerCancelRecoveryPending;
#pragma warning restore 0414
        private static bool pointerDownAnchorPending;
        private static Vector2 pointerDownScreenPosition;
        // 浏览器 mouseup 通常在下一次 Unity 渲染帧才被 StandaloneInputModule 消费。
        // 补发 Released 前必须留出这个窗口，否则补发会和 Unity 原生释放双重执行：
        // 快速点击会产生两次 PointerClick → ActivateInputField → onFocusSelectAll 全选，
        // 表现为拖选/选区错乱、候选框位置跳动（用户反馈的"框选有问题、不稳定"）。
        private const int DeferredReleaseConfirmFrames = 2;
        private static int pointerReleaseMissedFrameCount;
        // 被插件抬高过 caretWidth 的输入框及其原值，会话结束或切换目标时精确恢复。
        private static Component caretWidthOwner;
        private static int originalCaretWidth;

        internal sealed class BrowserInputOwner
        {
            public TextInputTarget Target;
            public string SyncedText;
        }

        private static readonly Dictionary<int, BrowserInputOwner> BrowserInputOwners =
            new Dictionary<int, BrowserInputOwner>();

#if UNITY_WEBGL && !UNITY_EDITOR
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PasteCallback(IntPtr utf8Bytes, int byteLength);

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int CopyCallback();

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate void TextInputChangedCallback(
            IntPtr utf8Bytes,
            int byteLength,
            int selectionAnchor,
            int selectionFocus,
            int selectionAuthoritative,
            int ownerId);

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int NavigationCallback(int direction, int shift, int controlOrMeta);

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int EnterKeyCallback(int keypadEnter, int modifierFlags);

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PointerReleaseCallback();

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PointerCancelCallback();

        [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
        private delegate int PointerDownCallback(int screenX, int screenY, int shift, int clickCount);

        private static readonly PasteCallback BrowserPasteCallback = OnBrowserPaste;
        private static readonly CopyCallback BrowserCopyCallback = OnBrowserCopy;
        private static readonly TextInputChangedCallback BrowserTextInputChangedCallback = OnBrowserTextInputChanged;
        private static readonly NavigationCallback BrowserNavigationCallback = OnBrowserNavigation;
        private static readonly EnterKeyCallback BrowserEnterKeyCallback = OnBrowserEnterKey;
        private static readonly PointerReleaseCallback BrowserPointerReleaseCallback =
            OnBrowserPointerRelease;
        private static readonly PointerCancelCallback BrowserPointerCancelCallback =
            OnBrowserPointerCancel;
        private static readonly PointerDownCallback BrowserPointerDownCallback = OnBrowserPointerDown;

        private static bool isRegistered;
        private static TextInputTarget activeInput;
        private static readonly List<int> DestroyedBrowserInputOwners = new List<int>();
        private static float nextOwnerCleanupTime;
        private static string lastSyncedText;
        private static int lastSyncedAnchor = -1;
        private static int lastSyncedFocus = -1;
        private static int lastSyncedLineMode = -1;
        private static bool lastSyncedIsPassword;
        private static Rect lastSyncedScreenRect;
        private static int lastScreenWidth;
        private static int lastScreenHeight;

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterClipboardCallbacks(
            PasteCallback pasteCallback,
            CopyCallback copyCallback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterTextInputCallback(TextInputChangedCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterNavigationCallback(NavigationCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterEnterKeyCallback(EnterKeyCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterPointerReleaseCallback(
            PointerReleaseCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterPointerCancelCallback(
            PointerCancelCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_RegisterPointerDownCallback(
            PointerDownCallback callback);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_SetCopyText(byte[] utf8Bytes, int byteLength);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_SetTextInputOwner(int ownerId);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_SetTextInputPassword(int isPassword);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_SyncParkedTextInput(
            int ownerId,
            byte[] utf8Bytes,
            int byteLength,
            int selectionAnchor,
            int selectionFocus,
            int lineMode,
            int isPassword);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_ReleaseTextInputOwner(int ownerId);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_BeginTextInput(
            byte[] utf8Bytes,
            int byteLength,
            int selectionAnchor,
            int selectionFocus,
            int lineMode,
            float screenX,
            float screenY,
            float screenWidth,
            float screenHeight,
            int unityScreenWidth,
            int unityScreenHeight);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_UpdateTextInput(
            byte[] utf8Bytes,
            int byteLength,
            int selectionAnchor,
            int selectionFocus,
            int lineMode,
            float screenX,
            float screenY,
            float screenWidth,
            float screenHeight,
            int unityScreenWidth,
            int unityScreenHeight);

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_EndTextInput();

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_UnregisterCallbacks();

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_EnsureTextInputFocus();

        [DllImport("__Internal")]
        private static extern void YvsimWebGLInput_CompletePointerInteraction();
#endif

        /// <summary>
        /// 当前平台是否启用了浏览器文本输入桥。
        /// </summary>
        public static bool IsAvailable
        {
            get
            {
#if UNITY_WEBGL && !UNITY_EDITOR
                return true;
#else
                return false;
#endif
            }
        }

        /// <summary>
        /// WebGL 中是否正在使用浏览器原生 input/textarea 接收键盘和输入法事件。
        /// </summary>
        public static bool IsBrowserTextInputActive
        {
            get
            {
#if UNITY_WEBGL && !UNITY_EDITOR
                return activeInput != null && activeInput.IsUsable;
#else
                return false;
#endif
            }
        }

#if UNITY_2019_3_OR_NEWER
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
        [Preserve]
        private static void ResetStaticState()
        {
            BrowserInputOwners.Clear();
#if UNITY_WEBGL && !UNITY_EDITOR
            isRegistered = false;
            DestroyedBrowserInputOwners.Clear();
            nextOwnerCleanupTime = 0f;
            pointerReleaseRecoveryPending = false;
            pointerCancelRecoveryPending = false;
            pointerDownAnchorPending = false;
            pointerDownScreenPosition = Vector2.zero;
            pointerReleaseMissedFrameCount = 0;
            WebGLKeyboardCapture.Forget();
            ClearActiveInputState();
#endif
        }
#endif

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        [Preserve]
        private static void Initialize()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            if (isRegistered)
            {
                return;
            }

            YvsimWebGLInput_RegisterClipboardCallbacks(BrowserPasteCallback, BrowserCopyCallback);
            YvsimWebGLInput_RegisterTextInputCallback(BrowserTextInputChangedCallback);
            YvsimWebGLInput_RegisterNavigationCallback(BrowserNavigationCallback);
            YvsimWebGLInput_RegisterEnterKeyCallback(BrowserEnterKeyCallback);
            YvsimWebGLInput_RegisterPointerReleaseCallback(BrowserPointerReleaseCallback);
            YvsimWebGLInput_RegisterPointerCancelCallback(BrowserPointerCancelCallback);
            YvsimWebGLInput_RegisterPointerDownCallback(BrowserPointerDownCallback);
            isRegistered = true;

            GameObject driverObject = new GameObject("Yvsim WebGL Input Runtime");
            driverObject.hideFlags = HideFlags.HideInHierarchy | HideFlags.DontSave;
            UnityEngine.Object.DontDestroyOnLoad(driverObject);
            driverObject.AddComponent<WebGLInputRuntimeDriver>();
            driverObject.AddComponent<WebGLPointerReleaseRuntimeDriver>();
#endif
        }

        private static bool BeginBrowserPointerInteraction(int screenX, int screenY, bool shift, int clickCount)
        {
            // 两次按下之间可能没有 Unity 帧。上一手势的补发或取消不能作用于新手势。
            pointerReleaseRecoveryPending = false;
            pointerCancelRecoveryPending = false;
            pointerReleaseMissedFrameCount = 0;

            // Shift 沿用原锚点，双击保留输入框自己的选词语义。
            pointerDownAnchorPending = !shift && clickCount <= 1;
            if (pointerDownAnchorPending)
            {
                pointerDownScreenPosition = new Vector2(screenX, screenY);
            }
            return pointerDownAnchorPending;
        }

        private static void QueueBrowserPointerReleaseRecovery()
        {
            pointerReleaseRecoveryPending = true;
            pointerReleaseMissedFrameCount = 0;
        }

        private static void QueueBrowserPointerCancelRecovery()
        {
            pointerCancelRecoveryPending = true;
            pointerReleaseMissedFrameCount = 0;
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [MonoPInvokeCallback(typeof(PasteCallback))]
        [Preserve]
        private static int OnBrowserPaste(IntPtr utf8Bytes, int byteLength)
        {
            try
            {
                string value = DecodeUtf8(utf8Bytes, byteLength);
                TextInputTarget target = activeInput;
                try
                {
                    return TryPasteIntoFocusedInput(value) ? 1 : 0;
                }
                finally
                {
                    // Canvas 收到粘贴时 DOM 没有原生插入。同帧的下一个按键必须基于粘贴后的值。
                    FinishBrowserEdit(target, true);
                }
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(CopyCallback))]
        [Preserve]
        private static int OnBrowserCopy()
        {
            try
            {
                string value;
                if (!TryGetSelectedText(out value))
                {
                    return 0;
                }

                byte[] utf8Bytes = Encoding.UTF8.GetBytes(value);
                YvsimWebGLInput_SetCopyText(utf8Bytes, utf8Bytes.Length);
                return 1;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(TextInputChangedCallback))]
        [Preserve]
        private static void OnBrowserTextInputChanged(
            IntPtr utf8Bytes,
            int byteLength,
            int selectionAnchor,
            int selectionFocus,
            int selectionAuthoritative,
            int ownerId)
        {
            try
            {
                string value = DecodeUtf8(utf8Bytes, byteLength);
                ProcessBrowserInputOwnerChanged(
                    ownerId,
                    value,
                    selectionAnchor,
                    selectionFocus,
                    selectionAuthoritative,
                    activeInput,
                    ApplyActiveBrowserTextInputFromCallback,
                    SynchronizeActiveBrowserTextInputFromCallback,
                    SyncParkedBrowserTextInput);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
            }
        }

        private static void ApplyActiveBrowserTextInputFromCallback(
            string value,
            int selectionAnchor,
            int selectionFocus,
            bool selectionAuthoritative,
            bool checkReplacement)
        {
            ApplyBrowserTextInput(
                value,
                selectionAnchor,
                selectionFocus,
                selectionAuthoritative,
                checkReplacement);
        }

        private static void SynchronizeActiveBrowserTextInputFromCallback()
        {
            SynchronizeBrowserTextInput(false);
        }

        private static void SyncParkedBrowserTextInput(int ownerId, TextInputTarget target)
        {
            if (target == null || !target.IsAlive)
            {
                return;
            }

            if (activeInput != null && activeInput.Represents(target.Component))
            {
                return;
            }

            string text = target.Text;
            target.NormalizeSelection(text);
            byte[] utf8Bytes = Encoding.UTF8.GetBytes(text);
            YvsimWebGLInput_SyncParkedTextInput(
                ownerId,
                utf8Bytes,
                utf8Bytes.Length,
                target.SelectionAnchor,
                target.SelectionFocus,
                target.LineMode,
                target.IsPassword ? 1 : 0);
        }

        [MonoPInvokeCallback(typeof(NavigationCallback))]
        [Preserve]
        private static int OnBrowserNavigation(int direction, int shift, int controlOrMeta)
        {
            try
            {
                if (activeInput == null || !activeInput.IsUsable || !activeInput.IsFocused)
                {
                    return 0;
                }

                if (!activeInput.TryMoveCaret(direction, shift != 0, controlOrMeta != 0))
                {
                    return 0;
                }

                // 下一次原生编辑可能早于下一帧，必须先将导航结果写回 DOM。
                SynchronizeBrowserTextInput(false);
                return 1;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(EnterKeyCallback))]
        [Preserve]
        private static int OnBrowserEnterKey(int keypadEnter, int modifierFlags)
        {
            try
            {
                if (activeInput == null || !activeInput.IsUsable || !activeInput.IsFocused)
                {
                    return 0;
                }

                bool finished;
                if (!activeInput.TryProcessEnterKey(keypadEnter != 0, modifierFlags, out finished))
                {
                    return 0;
                }

                if (finished || activeInput == null || !activeInput.IsUsable || !activeInput.IsFocused)
                {
                    EndBrowserTextInput();
                }
                else
                {
                    SynchronizeBrowserTextInput(false);
                }

                return 1;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(PointerReleaseCallback))]
        [Preserve]
        private static int OnBrowserPointerRelease()
        {
            try
            {
                // JavaScript only invokes this callback for a primary-left pointer
                // session that began while browser text input was active. The Unity
                // input field may already have lost focus because this click selected
                // another control, so do not require activeInput here.
                QueueBrowserPointerReleaseRecovery();
                return 1;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(PointerCancelCallback))]
        [Preserve]
        private static int OnBrowserPointerCancel()
        {
            try
            {
                // 手势被中断，浏览器不会补发 click，Unity 只需丢弃残留的按下和拖拽状态。
                QueueBrowserPointerCancelRecovery();
                return 1;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                return 0;
            }
        }

        [MonoPInvokeCallback(typeof(PointerDownCallback))]
        [Preserve]
        private static int OnBrowserPointerDown(
            int screenX,
            int screenY,
            int shift,
            int clickCount)
        {
            try
            {
                return BeginBrowserPointerInteraction(screenX, screenY, shift != 0, clickCount) ? 1 : 0;
            }
            catch (Exception exception)
            {
                pointerDownAnchorPending = false;
                Debug.LogException(exception);
                return 0;
            }
        }

        internal static void UpdateBrowserTextInput()
        {
            if (Time.realtimeSinceStartup >= nextOwnerCleanupTime)
            {
                nextOwnerCleanupTime = Time.realtimeSinceStartup + 1f;
                DestroyedBrowserInputOwners.Clear();
                foreach (KeyValuePair<int, BrowserInputOwner> entry in BrowserInputOwners)
                {
                    if (!entry.Value.Target.IsAlive)
                    {
                        DestroyedBrowserInputOwners.Add(entry.Key);
                    }
                }
                foreach (int ownerId in DestroyedBrowserInputOwners)
                {
                    YvsimWebGLInput_ReleaseTextInputOwner(ownerId);
                    BrowserInputOwners.Remove(ownerId);
                }
            }
            TextInputTarget selectedInput;
            if (!TryResolveSelectedInput(out selectedInput, activeInput) || !selectedInput.IsFocused)
            {
                if (activeInput != null)
                {
                    EndBrowserTextInput();
                }

                return;
            }

            bool inputChanged = activeInput == null || !activeInput.Represents(selectedInput.Component);
            if (inputChanged)
            {
                RestoreOriginalCaretWidth();
                activeInput = selectedInput;
                lastSyncedText = null;
                lastSyncedAnchor = -1;
                lastSyncedFocus = -1;
            }
            else
            {
                activeInput = selectedInput;
            }

            string text = activeInput.Text;
            int anchor = activeInput.SelectionAnchor;
            int focus = activeInput.SelectionFocus;
            activeInput.EnsureVisibleCaret();
            anchor = activeInput.SelectionAnchor;
            focus = activeInput.SelectionFocus;
            int lineMode = activeInput.LineMode;
            bool isPassword = activeInput.IsPassword;
            Rect screenRect = activeInput.GetScreenRect();
            int screenWidth = Mathf.Max(Screen.width, 1);
            int screenHeight = Mathf.Max(Screen.height, 1);

            bool stateChanged = inputChanged || text != lastSyncedText || anchor != lastSyncedAnchor ||
                                focus != lastSyncedFocus || lineMode != lastSyncedLineMode ||
                                isPassword != lastSyncedIsPassword ||
                                !Approximately(screenRect, lastSyncedScreenRect) ||
                                screenWidth != lastScreenWidth || screenHeight != lastScreenHeight;
            if (!stateChanged)
            {
                WebGLKeyboardCapture.Suppress();
                YvsimWebGLInput_EnsureTextInputFocus();
                return;
            }

            SynchronizeBrowserTextInput(inputChanged);
        }

        internal static void RecoverPendingBrowserPointerRelease()
        {
            if (pointerCancelRecoveryPending)
            {
                // 中断优先于释放：手势已经作废，不能再补一次 PointerClick。
                // 浏览器已经确认指针作废，因此这里不看 Input.GetMouseButton(0)。
                pointerCancelRecoveryPending = false;
                pointerReleaseRecoveryPending = false;
                pointerReleaseMissedFrameCount = 0;
                EventSystemReflection.TryCancelPointerPress();
                CompleteBrowserPointerInteraction();
                return;
            }

            if (!pointerReleaseRecoveryPending)
            {
                return;
            }

            if (DeferPointerReleaseRecovery(IsLegacyLeftMouseHeld()))
            {
                // 这一帧先不补发：给 Unity 原生 mouseup 消费留出窗口。
                return;
            }

            pointerReleaseRecoveryPending = false;
            pointerReleaseMissedFrameCount = 0;
            EventSystemReflection.TryRecoverMissedPointerRelease(false);
            CompleteBrowserPointerInteraction();
        }

        internal static void StabilizePendingBrowserPointerDownAnchor()
        {
            if (!pointerDownAnchorPending)
            {
                return;
            }

            if (!IsLegacyLeftMouseHeld() &&
                !pointerReleaseRecoveryPending &&
                !pointerCancelRecoveryPending)
            {
                // 没有文本输入会话的普通 Canvas 手势不会进入 release 握手；
                // 鼠标已松开时在这里清理，避免待处理坐标泄漏到后续手势。
                pointerDownAnchorPending = false;
                return;
            }

            TextInputTarget selectedInput;
            if (!TryResolveSelectedInput(out selectedInput, activeInput) || !selectedInput.IsFocused)
            {
                return;
            }

            // 等 StandaloneInputModule 真正进入 drag 后再修正。普通点击、双击和长按
            // 不会走这里，因此仍完全保留 TMP/UGUI 自己的点击与选词语义。
            if (!selectedInput.TryStabilizePointerDownAnchor(pointerDownScreenPosition))
            {
                return;
            }

            pointerDownAnchorPending = false;
            InvalidateSyncedSelection();
        }

        private static bool IsLegacyLeftMouseHeld()
        {
#if ENABLE_INPUT_SYSTEM && !ENABLE_LEGACY_INPUT_MANAGER
            return false;
#else
            return Input.GetMouseButton(0);
#endif
        }

        private static void CompleteBrowserPointerInteraction()
        {
            pointerDownAnchorPending = false;
            // Unity 已经消费或补齐最终释放状态。先把最终文本和 anchor/focus
            // 单向写回浏览器代理，再允许代理恢复焦点并重新成为键盘选区权威。
            if (activeInput != null && activeInput.IsUsable && activeInput.IsFocused)
            {
                SynchronizeBrowserTextInput(false);
            }

            YvsimWebGLInput_CompletePointerInteraction();
        }

        private static void SynchronizeBrowserTextInput(bool begin)
        {
            if (activeInput == null || !activeInput.IsUsable || !activeInput.IsFocused)
            {
                return;
            }

            string text = activeInput.Text;
            activeInput.NormalizeSelection(text);
            int anchor = activeInput.SelectionAnchor;
            int focus = activeInput.SelectionFocus;
            int lineMode = activeInput.LineMode;
            bool isPassword = activeInput.IsPassword;
            Rect screenRect = activeInput.GetScreenRect();
            int screenWidth = Mathf.Max(Screen.width, 1);
            int screenHeight = Mathf.Max(Screen.height, 1);
            byte[] utf8Bytes = Encoding.UTF8.GetBytes(text);
            int ownerId = activeInput.Component.GetInstanceID();
            BrowserInputOwner owner;
            if (!BrowserInputOwners.TryGetValue(ownerId, out owner))
            {
                owner = new BrowserInputOwner();
                BrowserInputOwners[ownerId] = owner;
            }
            owner.Target = activeInput;
            owner.SyncedText = text;
            if (begin)
            {
                YvsimWebGLInput_SetTextInputOwner(ownerId);
                YvsimWebGLInput_SetTextInputPassword(isPassword ? 1 : 0);
                YvsimWebGLInput_BeginTextInput(
                    utf8Bytes,
                    utf8Bytes.Length,
                    anchor,
                    focus,
                    lineMode,
                    screenRect.x,
                    screenRect.y,
                    screenRect.width,
                    screenRect.height,
                    screenWidth,
                    screenHeight);
            }
            else
            {
                YvsimWebGLInput_SetTextInputPassword(isPassword ? 1 : 0);
                YvsimWebGLInput_UpdateTextInput(
                    utf8Bytes,
                    utf8Bytes.Length,
                    anchor,
                    focus,
                    lineMode,
                    screenRect.x,
                    screenRect.y,
                    screenRect.width,
                    screenRect.height,
                    screenWidth,
                    screenHeight);
            }

            WebGLKeyboardCapture.Suppress();
            RememberSyncedState(text, anchor, focus, lineMode, isPassword, screenRect, screenWidth, screenHeight);
        }

        private static void ApplyBrowserTextInput(
            string value,
            int selectionAnchor,
            int selectionFocus,
            bool selectionAuthoritative,
            bool checkReplacement)
        {
            if (activeInput == null || !activeInput.IsUsable || !activeInput.IsFocused)
            {
                return;
            }

            TextInputTarget target = activeInput;
            try
            {
                ApplyBrowserEdit(target, value, selectionAnchor, selectionFocus,
                    selectionAuthoritative, checkReplacement);
            }
            finally
            {
                // 校验拒绝、回调抛异常或调整选区时，不能让下一次编辑基于未接受的 DOM 文本。
                InvalidateSyncedSelection();
                FinishBrowserEdit(target, false, value, selectionAuthoritative, selectionAnchor, selectionFocus);
            }
        }

        private static void FinishBrowserEdit(TextInputTarget target, bool forceSync, string value = null,
            bool selectionAuthoritative = false, int selectionAnchor = 0, int selectionFocus = 0)
        {
            if (target == null || activeInput != target)
            {
                return;
            }

            // onValidateInput / onValueChanged 可切焦、禁用或销毁控件。立即结束旧会话，
            // 让仍在结算按键的 JS 调用栈停止，不能等到 LateUpdate 再切换。
            if (!target.IsAlive || !target.IsFocused ||
                !TryResolveSelectedInput(out TextInputTarget selected, target) || selected != target)
            {
                EndBrowserTextInput();
                if (target.IsAlive)
                {
                    int ownerId = target.Component.GetInstanceID();
                    if (BrowserInputOwners.TryGetValue(ownerId, out BrowserInputOwner owner))
                    {
                        owner.SyncedText = target.Text;
                        SyncParkedBrowserTextInput(ownerId, target);
                    }
                }
                return;
            }

            if (forceSync || target.Text != value || target.IsPassword != lastSyncedIsPassword ||
                target.LineMode != lastSyncedLineMode || (selectionAuthoritative &&
                (target.SelectionAnchor != selectionAnchor || target.SelectionFocus != selectionFocus)))
            {
                SynchronizeBrowserTextInput(false);
            }
        }

        private static void InvalidateSyncedSelection()
        {
            lastSyncedText = null;
            lastSyncedAnchor = -1;
            lastSyncedFocus = -1;
        }

        private static void RememberSyncedState(
            string text,
            int anchor,
            int focus,
            int lineMode,
            bool isPassword,
            Rect screenRect,
            int screenWidth,
            int screenHeight)
        {
            lastSyncedText = text;
            lastSyncedAnchor = anchor;
            lastSyncedFocus = focus;
            lastSyncedLineMode = lineMode;
            lastSyncedIsPassword = isPassword;
            lastSyncedScreenRect = screenRect;
            lastScreenWidth = screenWidth;
            lastScreenHeight = screenHeight;
        }

        private static void EndBrowserTextInput()
        {
            YvsimWebGLInput_EndTextInput();
            RestoreOriginalCaretWidth();
            WebGLKeyboardCapture.Restore();
            ClearActiveInputState();
        }

        /// <summary>
        /// 驱动对象被销毁（应用退出、桥被卸载）时收尾，确保业务配置不被插件残留改动。
        /// </summary>
        internal static void ShutdownBrowserTextInput()
        {
            if (activeInput != null)
            {
                EndBrowserTextInput();
            }

            RestoreOriginalCaretWidth();
            WebGLKeyboardCapture.Restore();
            if (isRegistered)
            {
                YvsimWebGLInput_UnregisterCallbacks();
            }
            ResetStaticState();
        }

        private static void ClearActiveInputState()
        {
            activeInput = null;
            caretWidthOwner = null;
            originalCaretWidth = 0;
            lastSyncedText = null;
            lastSyncedAnchor = -1;
            lastSyncedFocus = -1;
            lastSyncedLineMode = -1;
            lastSyncedIsPassword = false;
            lastSyncedScreenRect = default(Rect);
            lastScreenWidth = 0;
            lastScreenHeight = 0;
        }
#endif

        /// <summary>
        /// 决定本帧是否延迟浏览器指针释放的补发。
        /// <para>
        /// 返回 true 表示继续等待；返回 false 表示"无需补发"（Unity 已自行消费这次释放）
        /// 或"确认事件丢失，调用方应该补发"。WebGL 下浏览器 mouseup 往往要等下一次
        /// Unity 渲染帧才被 StandaloneInputModule 消费，因此残留状态只持续一帧时不能
        /// 立即补发，否则补发与 Unity 原生释放会双重执行，快速点击产生两次 PointerClick，
        /// 触发 TMP/UGUI 的 ActivateInputField 与 onFocusSelectAll 全选。
        /// </para>
        /// </summary>
        internal static bool DeferPointerReleaseRecovery(bool mouseHeld)
        {
            if (mouseHeld)
            {
                // 鼠标仍按住：不算释放丢失，清零计数并继续等待。
                pointerReleaseMissedFrameCount = 0;
                return true;
            }

            if (!EventSystemReflection.HasResidualLeftMouseReleaseState())
            {
                // Unity 已经（或即将）自行清掉 PointerEventData 残留状态，无需补发。
                pointerReleaseRecoveryPending = false;
                pointerReleaseMissedFrameCount = 0;
                return false;
            }

            pointerReleaseMissedFrameCount += 1;
            return pointerReleaseMissedFrameCount < DeferredReleaseConfirmFrames;
        }

        /// <summary>
        /// 把纯文本插入当前聚焦的 TMP_InputField 或旧版 UGUI InputField，并替换当前选区。
        /// 支持格式正确的 Unicode 文本，包括中文、符号、Emoji 和组合字符。
        /// 按控件校验规则和长度限制处理，仅替换选区。单行输入框忽略回车、换行和制表符。
        /// 返回 true 表示已处理本次粘贴。若全部字符被拒绝，保留原文和选区。
        /// 无可编辑的聚焦控件或传入空文本时返回 false。
        /// 图片、文件、富文本格式和格式错误的 UTF-8 不在此方法的支持范围内。
        /// </summary>
        public static bool TryPasteIntoFocusedInput(string value)
        {
            TextInputTarget target;
            if (string.IsNullOrEmpty(value) || !TryResolveSelectedInput(out target) || !target.IsFocused)
            {
                return false;
            }

            string text = target.Text;
            GetSelectionRange(target, text, out int start, out int end);
            int caret = start + value.Length;
            return ApplyUserEdit(target, text, start, end, value, caret, caret, true);
        }

        /// <summary>
        /// 把纯文本强制写入指定的文本输入组件。可传入 TMP_InputField 或 UGUI InputField。
        /// 跳过字符校验，调用方负责过滤内容。使用 Component 参数以兼容未安装 TMP 或 UGUI 的工程。
        /// <para>
        /// 这是"强制写入"语义，不是模拟用户输入：只要求组件存活且不是 <c>readOnly</c>，
        /// 刻意不检查 <c>interactable</c>、<c>isActiveAndEnabled</c>、GameObject 是否激活和是否聚焦，
        /// 因此可以写入当前未聚焦、未激活甚至不可交互的输入框。
        /// 需要"只写用户真正能编辑的输入框"时请改用 <see cref="TryPasteIntoFocusedInput"/>。
        /// </para>
        /// 返回 true 表示文本已写入并更新了光标位置。组件不受支持、已销毁、只读、输入为 null、
        /// 存在不完整的 UTF-16 代理对或 UGUI 剩余容量不足以插入首字符时返回 false。
        /// </summary>
        public static bool PasteIntoInput(Component input, string value)
        {
            TextInputTarget target;
            return TryCreateTarget(input, out target) && PasteIntoTarget(target, value);
        }

        /// <summary>
        /// 获取当前聚焦输入框中选中的纯文本。没有选区时返回 false。
        /// </summary>
        public static bool TryGetSelectedText(out string value)
        {
            TextInputTarget target;
            if (!TryResolveSelectedInput(out target) || !target.IsFocused)
            {
                value = null;
                return false;
            }

            return TryGetSelectedText(target, out value);
        }

        /// <summary>
        /// 获取指定 TMP_InputField 或 UGUI InputField 的选中文本。
        /// </summary>
        public static bool TryGetSelectedText(Component input, out string value)
        {
            TextInputTarget target;
            if (!TryCreateTarget(input, out target))
            {
                value = null;
                return false;
            }

            return TryGetSelectedText(target, out value);
        }

        private static bool TryApplyBrowserTextInputToComponent(
            Component component, string value, int anchor, int focus, bool selectionAuthoritative)
        {
            TextInputTarget target;
            if (value == null || !TryCreateTarget(component, out target) || !target.IsUsable)
            {
                return false;
            }

            return ApplyBrowserEdit(target, value, anchor, focus, selectionAuthoritative, false);
        }

        private static bool ApplyBrowserEdit(TextInputTarget target, string value, int anchor, int focus,
            bool selectionAuthoritative, bool checkReplacement)
        {
            string text = target.Text;
            if (text == value)
            {
                // 选择 abc 中的 b 再键入 b 也要执行校验。只移动光标时不可重复调用校验器。
                if (checkReplacement && selectionAuthoritative)
                {
                    GetSelectionRange(target, text, out int from, out int to);
                    if (from < to && anchor == to && focus == to)
                    {
                        return ApplyUserEdit(target, text, from, to, text.Substring(from, to - from),
                            anchor, focus, true);
                    }
                }
                if (selectionAuthoritative)
                {
                    target.SetSelection(text, anchor, focus);
                    target.RefreshLabel();
                }
                return true;
            }

            // 优先用实际选区定位替换范围，避免重复字符把插入位置挪到后面。
            // 撤销、自动纠错或失焦控件的历史操作则根据前后文本找出变化区间。
            GetSelectionRange(target, text, out int start, out int end);
            int insertedEnd = value.Length - (text.Length - end);
            if (insertedEnd < start || anchor != insertedEnd || focus != insertedEnd ||
                string.CompareOrdinal(text, 0, value, 0, start) != 0 ||
                string.CompareOrdinal(text, end, value, insertedEnd, text.Length - end) != 0)
            {
                start = 0;
                while (start < text.Length && start < value.Length && text[start] == value[start])
                {
                    start++;
                }
                start = ClampBoundary(text, start, false);
                end = text.Length;
                insertedEnd = value.Length;
                while (end > start && insertedEnd > start && text[end - 1] == value[insertedEnd - 1])
                {
                    end--;
                    insertedEnd--;
                }
                if (ClampBoundary(text, end, true) != end)
                {
                    end++;
                    insertedEnd++;
                }
            }
            return ApplyUserEdit(target, text, start, end, value.Substring(start, insertedEnd - start),
                anchor, focus, selectionAuthoritative);
        }

        // 浏览器传完整文本，Unity 的校验回调却要求「移除选区后的文本、插入点、单字符」。
        // 只验证新增内容，按实际接受量映射两个端点，避免吞掉后缀或重复校验已有文字。
        private static bool ApplyUserEdit(TextInputTarget target, string original, int start, int end,
            string insertion, int anchor, int focus, bool selectionAuthoritative)
        {
            string text = original.Remove(start, end - start);
            int position = start;
            int mappedAnchor = Mathf.Min(anchor, start);
            int mappedFocus = Mathf.Min(focus, start);
            int limit = target.CharacterLimit;
            bool singleLine = target.IsSingleLine;
            var validation = new InputValidation(target);
            // 未设置校验时，长文本粘贴只需要一次构造和一次插入。
            var plain = validation.Enabled ? null : new StringBuilder();
            bool accepted = false;
            for (int i = 0; i < insertion.Length;)
            {
                char first = insertion[i++];
                if (first == '\0' || (singleLine && (first == '\r' || first == '\n' || first == '\t')) ||
                    char.IsLowSurrogate(first))
                {
                    continue;
                }

                bool pair = char.IsHighSurrogate(first);
                if (pair && (i == insertion.Length || !char.IsLowSurrogate(insertion[i])))
                {
                    continue;
                }
                char second = pair ? insertion[i++] : '\0';
                if (plain != null)
                {
                    if (limit > 0 && text.Length + plain.Length + (pair ? 2 : 1) > limit)
                    {
                        break;
                    }
                    plain.Append(first);
                    if (pair) plain.Append(second);
                    position = start + plain.Length;
                }
                else
                {
                    // TMP 的 ref 校验器可以覆盖或缩短文本。须检查变换后的长度。
                    if (!validation.CustomValidator && limit > 0 && text.Length >= limit) break;
                    // UTF-16 代理对整体提交或整体放弃，不能让校验或长度限制留下半个字符。
                    string trial = text;
                    int caret = position;
                    bool inserted = validation.TryInsert(ref trial, ref caret, first, singleLine);
                    if (validation.UsesCallback && !validation.CanContinue(target, original)) return false;
                    if (inserted && pair)
                    {
                        inserted = validation.TryInsert(ref trial, ref caret, second, singleLine);
                        if (validation.UsesCallback && !validation.CanContinue(target, original)) return false;
                    }
                    if (validation.UsesCallback)
                    {
                        // 自定义校验器可以在本次替换中修改限制。不要为满足新规则截掉未选中的后缀。
                        limit = target.CharacterLimit;
                        bool nowSingle = target.IsSingleLine;
                        if (limit > 0 && text.Length > limit &&
                            (!validation.CustomValidator || !inserted || trial.Length > limit)) return false;
                        if (nowSingle && !singleLine)
                        {
                            if (HasSingleLineControl(text)) return false;
                            if (inserted && HasSingleLineControl(trial)) inserted = false;
                        }
                        singleLine = nowSingle;
                    }
                    if (!inserted || ((pair || validation.CustomValidator) && !IsValidUtf16(trial)) ||
                        (validation.CustomValidator && (trial.Contains("\0") ||
                         (singleLine && HasSingleLineControl(trial)))))
                    {
                        continue;
                    }
                    if (limit > 0 && trial.Length > limit) break;
                    text = trial;
                    position = ClampBoundary(text, caret, true);
                }
                accepted = true;
                if (anchor >= start + i) mappedAnchor = position;
                if (focus >= start + i) mappedFocus = position;
            }

            if (!target.IsUsable || target.Text != original) return false;
            // 整次拒绝时保留原选区，但不能保留落在 UTF-16 代理对中间的端点。
            // 真正的删除操作从一开始就没有插入内容。
            if (insertion.Length != 0 && !accepted)
            {
                target.NormalizeSelection(original);
                return true;
            }
            if (plain != null) text = text.Insert(start, plain.ToString());
            int insertedEnd = start + insertion.Length;
            int suffixStart = text.Length - (original.Length - end);
            if (anchor > insertedEnd) mappedAnchor = suffixStart + (anchor - insertedEnd);
            if (focus > insertedEnd) mappedFocus = suffixStart + (focus - insertedEnd);

            if (text != original)
            {
                target.SetAcceptedText(text, selectionAuthoritative ? mappedAnchor : target.SelectionAnchor,
                    selectionAuthoritative ? mappedFocus : target.SelectionFocus);
            }
            else if (selectionAuthoritative)
            {
                target.SetSelection(text, mappedAnchor, mappedFocus);
            }
            if (target.IsUsable && target.Text == text) target.RefreshLabel();
            return true;
        }

        private static int ClampBoundary(string text, int index, bool forward)
        {
            index = Mathf.Clamp(index, 0, text.Length);
            if (index > 0 && index < text.Length && char.IsSurrogatePair(text, index - 1))
            {
                return index + (forward ? 1 : -1);
            }
            return index;
        }

        private static bool HasSingleLineControl(string text)
        {
            return text.IndexOf('\n') >= 0 || text.IndexOf('\r') >= 0 || text.IndexOf('\t') >= 0;
        }

        private static bool IsValidUtf16(string text)
        {
            for (int i = 0; i < text.Length; i++)
            {
                if (!char.IsSurrogate(text[i])) continue;
                if (!char.IsSurrogatePair(text, i)) return false;
                i++;
            }
            return true;
        }

        private static void GetSelectionRange(TextInputTarget target, string text, out int start, out int end)
        {
            int anchor = target.SelectionAnchor;
            int focus = target.SelectionFocus;
            start = ClampBoundary(text, Mathf.Min(anchor, focus), false);
            end = anchor == focus ? start : ClampBoundary(text, Mathf.Max(anchor, focus), true);
        }

        private static bool PasteIntoTarget(TextInputTarget target, string value)
        {
            if (target == null || !target.IsAlive || target.IsReadOnly || value == null)
            {
                return false;
            }

            string pastedText = target.IsSingleLine ? RemoveLineBreaks(value) : value;
            string currentText = target.Text;
            if (!IsValidUtf16(pastedText)) return false;
            pastedText = pastedText.Replace("\0", string.Empty);
            if (target.IsLegacy && target.IsSingleLine) pastedText = pastedText.Replace("\t", string.Empty);
            GetSelectionRange(target, currentText, out int selectionStart, out int selectionEnd);
            if (target.IsLegacy && target.CharacterLimit > 0)
            {
                // 强制写入仍遵守 UGUI 的字符上限，先为未选中的后缀保留空间。
                int available = target.CharacterLimit - (currentText.Length - selectionEnd + selectionStart);
                // 即使清空选区仍超限时，也不能靠截断后缀满足上限。
                if (available < 0) return false;
                int length = ClampBoundary(pastedText, available, false);
                if (length == 0 && pastedText.Length > 0) return false;
                pastedText = pastedText.Substring(0, length);
            }
            string result = currentText.Remove(selectionStart, selectionEnd - selectionStart)
                .Insert(selectionStart, pastedText);
            int caretPosition = selectionStart + pastedText.Length;
            // 先写入选区再发送变更通知，避免覆盖监听器调整的选区或新文本。
            if (result != currentText)
            {
                target.SetAcceptedText(result, caretPosition, caretPosition);
                if (target.IsAlive && target.Text == result) target.RefreshLabel();
            }
            else
            {
                target.SetSelection(result, caretPosition, caretPosition);
            }
            return true;
        }

        internal static void ProcessBrowserInputOwnerChanged(
            int ownerId,
            string value,
            int selectionAnchor,
            int selectionFocus,
            int selectionAuthoritative,
            TextInputTarget currentActiveInput,
            Action<string, int, int, bool, bool> applyActiveEdit,
            Action resyncActiveOwner,
            Action<int, TextInputTarget> resyncParkedOwner)
        {
            BrowserInputOwner owner;
            if (value == null || !BrowserInputOwners.TryGetValue(ownerId, out owner) || !owner.Target.IsAlive)
            {
                return;
            }

            bool active = currentActiveInput != null && currentActiveInput.Represents(owner.Target.Component);
            if (!owner.Target.IsUsable)
            {
                if (!active)
                {
                    owner.SyncedText = owner.Target.Text;
                    resyncParkedOwner?.Invoke(ownerId, owner.Target);
                }
                return;
            }

            // 业务代码已写入新值时，下一帧前到达的旧 select/input 不能覆盖它。
            // 失焦控件的旧撤销记录也只能基于其最后一次同步的值继续编辑，并把代理回写到业务新值。
            string currentText = owner.Target.Text;
            if (currentText != owner.SyncedText)
            {
                owner.SyncedText = currentText;
                if (active)
                {
                    resyncActiveOwner?.Invoke();
                }
                else
                {
                    resyncParkedOwner?.Invoke(ownerId, owner.Target);
                }
                return;
            }

            if (active)
            {
                // 位 0 表示选区由 DOM 决定，位 1 表示插入事件可能用相同内容替换选区。
                applyActiveEdit?.Invoke(
                    value,
                    selectionAnchor,
                    selectionFocus,
                    (selectionAuthoritative & 1) != 0,
                    (selectionAuthoritative & 2) != 0);
                if (owner.Target.IsAlive)
                {
                    owner.SyncedText = owner.Target.Text;
                }
                return;
            }

            // 浏览器原生 undo/redo 可以作用于失焦控件，必须写回历史所属组件。
            TryApplyBrowserTextInputToComponent(owner.Target.Component, value, selectionAnchor, selectionFocus, true);
            if (!owner.Target.IsAlive)
            {
                return;
            }

            string acceptedText = owner.Target.Text;
            owner.SyncedText = acceptedText;
            if (acceptedText != value)
            {
                resyncParkedOwner?.Invoke(ownerId, owner.Target);
            }
        }

        private static bool TryGetSelectedText(TextInputTarget target, out string value)
        {
            if (target == null || !target.IsAlive || target.IsPassword)
            {
                value = null;
                return false;
            }

            string text = target.Text;
            GetSelectionRange(target, text, out int start, out int end);
            if (start == end)
            {
                value = null;
                return false;
            }

            value = text.Substring(start, end - start);
            return true;
        }

        private static bool TryResolveSelectedInput(out TextInputTarget target, TextInputTarget reusableTarget = null)
        {
            target = null;
            GameObject selectedObject = EventSystemReflection.GetCurrentSelectedGameObject();
            if (selectedObject == null)
            {
                return false;
            }

            // 同一层优先 TMP，但不能让父级的 TMP 抢走子级 UGUI 的选区。
            Type tmpType = TmpInputReflection.InputType;
            Type legacyType = LegacyInputReflection.InputType;
            for (Transform cursor = selectedObject.transform; cursor != null; cursor = cursor.parent)
            {
                if (tmpType != null && TryResolveTargetOnTransform(cursor, tmpType, false, reusableTarget, out target))
                {
                    return true;
                }

                if (legacyType != null && TryResolveTargetOnTransform(cursor, legacyType, true, reusableTarget, out target))
                {
                    return true;
                }
            }

            target = null;
            return false;
        }

        private static bool TryResolveTargetOnTransform(
            Transform cursor,
            Type componentType,
            bool isLegacy,
            TextInputTarget reusableTarget,
            out TextInputTarget target)
        {
            target = null;
            Component component = cursor.GetComponent(componentType);
            if (component == null)
            {
                return false;
            }

            if (reusableTarget != null && reusableTarget.Represents(component))
            {
                if (!reusableTarget.HasRequiredApi || !reusableTarget.IsUsable)
                {
                    return false;
                }

                target = reusableTarget;
                return true;
            }

            target = new TextInputTarget(component, isLegacy);
            return target.HasRequiredApi && target.IsUsable;
        }

        private static bool TryCreateTarget(Component component, out TextInputTarget target)
        {
            target = null;
            if (component == null)
            {
                return false;
            }

            if (LegacyInputReflection.IsLegacyInput(component))
            {
                target = new TextInputTarget(component, true);
                return target.HasRequiredApi;
            }

            if (!TmpInputReflection.IsTmpInput(component))
            {
                return false;
            }

            target = new TextInputTarget(component, false);
            return target.HasRequiredApi;
        }

        /// <summary>
        /// 记录被插件抬高 caretWidth 的输入框原值。切换到别的输入框时先恢复上一个。
        /// </summary>
        private static void RememberOriginalCaretWidth(Component input, int width)
        {
            if (caretWidthOwner != null && !ReferenceEquals(caretWidthOwner, input))
            {
                RestoreOriginalCaretWidth();
            }

            caretWidthOwner = input;
            originalCaretWidth = width;
        }

        /// <summary>
        /// 恢复输入框进入浏览器输入会话之前的 caretWidth。输入框已销毁时只清理记录。
        /// </summary>
        private static void RestoreOriginalCaretWidth()
        {
            Component owner = caretWidthOwner;
            int width = originalCaretWidth;
            caretWidthOwner = null;
            originalCaretWidth = 0;
            if (owner == null)
            {
                return;
            }

            TextInputTarget target;
            if (TryCreateTarget(owner, out target))
            {
                target.SetCaretWidth(width);
            }
        }

        internal static Rect ComputeScreenRect(RectTransform rectTransform, ref Canvas cachedCanvas)
        {
            if (rectTransform == null)
            {
                return new Rect(0f, 0f, 1f, 1f);
            }

            if (cachedCanvas == null || !cachedCanvas.isActiveAndEnabled ||
                !rectTransform.IsChildOf(cachedCanvas.transform))
            {
                cachedCanvas = rectTransform.GetComponentInParent<Canvas>();
                // GetComponentInParent 仍会返回禁用的组件，按 uGUI 的规则继续查找有效画布。
                while (cachedCanvas != null && !cachedCanvas.isActiveAndEnabled)
                {
                    Transform parent = cachedCanvas.transform.parent;
                    cachedCanvas = parent != null ? parent.GetComponentInParent<Canvas>() : null;
                }
            }

            Canvas rootCanvas = cachedCanvas != null && cachedCanvas.rootCanvas != null
                ? cachedCanvas.rootCanvas
                : cachedCanvas;
            Camera eventCamera = null;
            if (rootCanvas != null && rootCanvas.renderMode != RenderMode.ScreenSpaceOverlay)
            {
                // 与 GraphicRaycaster 一致，未绑定相机的屏幕空间画布直接使用屏幕坐标。
                eventCamera = rootCanvas.worldCamera;
                if (eventCamera == null && rootCanvas.renderMode == RenderMode.WorldSpace)
                {
                    eventCamera = Camera.main;
                }
            }

            rectTransform.GetWorldCorners(InputWorldCorners);
            Vector2 first = RectTransformUtility.WorldToScreenPoint(eventCamera, InputWorldCorners[0]);
            float minX = first.x;
            float maxX = first.x;
            float minY = first.y;
            float maxY = first.y;
            for (int i = 1; i < 4; i++)
            {
                Vector2 point = RectTransformUtility.WorldToScreenPoint(eventCamera, InputWorldCorners[i]);
                if (point.x < minX) minX = point.x;
                if (point.x > maxX) maxX = point.x;
                if (point.y < minY) minY = point.y;
                if (point.y > maxY) maxY = point.y;
            }

            return Rect.MinMaxRect(minX, minY, maxX, maxY);
        }

        private static bool Approximately(Rect first, Rect second)
        {
            return Mathf.Abs(first.x - second.x) < 0.25f &&
                   Mathf.Abs(first.y - second.y) < 0.25f &&
                   Mathf.Abs(first.width - second.width) < 0.25f &&
                   Mathf.Abs(first.height - second.height) < 0.25f;
        }

        private static string RemoveLineBreaks(string value)
        {
            if (value.IndexOf('\r') < 0 && value.IndexOf('\n') < 0)
            {
                return value;
            }

            return value.Replace("\r", string.Empty).Replace("\n", string.Empty);
        }

        private static string DecodeUtf8(IntPtr utf8Bytes, int byteLength)
        {
            if (byteLength < 0)
            {
                throw new ArgumentOutOfRangeException("byteLength");
            }

            if (byteLength == 0)
            {
                return string.Empty;
            }

            if (utf8Bytes == IntPtr.Zero)
            {
                throw new ArgumentNullException("utf8Bytes");
            }

            byte[] bytes = new byte[byteLength];
            Marshal.Copy(utf8Bytes, bytes, 0, byteLength);
            return StrictUtf8.GetString(bytes);
        }

        // 保持与两种输入框 Append 的校验优先级一致，不引入 UGUI/TMP 程序集硬依赖。
        private sealed class InputValidation
        {
            private readonly Component input;
            private readonly Delegate onValidate;
            private readonly PropertyInfo callback;
            private readonly bool focused;
            private readonly int anchor;
            private readonly int focus;
            private readonly GameObject selected;
            private readonly string mode;
            private readonly MethodInfo validate;
            private readonly UnityEngine.Object validator;

            public InputValidation(TextInputTarget target)
            {
                input = target.Component;
                bool legacy = target.IsLegacy;
                callback = legacy ? LegacyInputReflection.OnValidateProperty : TmpInputReflection.OnValidateProperty;
                PropertyInfo validation = legacy ? LegacyInputReflection.ValidationProperty : TmpInputReflection.ValidationProperty;
                onValidate = callback?.GetValue(input, null) as Delegate;
                mode = onValidate == null ? validation?.GetValue(input, null)?.ToString() : null;
                if (CustomValidator)
                {
                    validator = TmpInputReflection.ValidatorProperty?.GetValue(input, null) as UnityEngine.Object;
                    validate = TmpInputReflection.CustomValidateMethod;
                }
                else
                {
                    validate = legacy ? LegacyInputReflection.ValidateMethod : TmpInputReflection.ValidateMethod;
                }
                if (UsesCallback)
                {
                    focused = target.IsFocused;
                    anchor = target.SelectionAnchor;
                    focus = target.SelectionFocus;
                    selected = EventSystemReflection.GetCurrentSelectedGameObject();
                }
            }

            // 校验器可同步切焦、改写文字、替换自身，甚至销毁组件。每次调用后都要
            // 确认编辑仍属于原会话；原本就失焦的历史撤销不要求输入框重新获得焦点。
            public bool CanContinue(TextInputTarget target, string original)
            {
                if (!target.IsUsable || target.Text != original || target.IsFocused != focused ||
                    target.SelectionAnchor != anchor || target.SelectionFocus != focus ||
                    EventSystemReflection.GetCurrentSelectedGameObject() != selected ||
                    (callback?.GetValue(input, null) as Delegate) != onValidate) return false;

                return !CustomValidator || (validator != null &&
                    TmpInputReflection.ValidationProperty != null &&
                    TmpInputReflection.ValidatorProperty != null &&
                    TmpInputReflection.ValidationProperty.GetValue(input, null)?.ToString() == mode &&
                    (TmpInputReflection.ValidatorProperty.GetValue(input, null) as UnityEngine.Object) == validator);
            }

            public bool CustomValidator => mode == "CustomValidator";
            public bool UsesCallback => onValidate != null || CustomValidator;
            public bool Enabled => onValidate != null || (mode != null && mode != "None");

            public bool TryInsert(ref string text, ref int position, char character, bool singleLine)
            {
                if (input == null) return false;
                object[] args = { text, position, character };
                if (CustomValidator)
                {
                    // TMP_InputField.Validate 会立即改动控件。直接调用 validator，在副本上
                    // 检查 ref text / ref pos 后再提交，避免拒绝或超长时丢失原选区。
                    if (validator == null || validate == null || (char)validate.Invoke(validator, args) == '\0')
                    {
                        return false;
                    }
                    text = (string)args[0];
                    position = (int)args[1];
                    return text != null && position >= 0 && position <= text.Length;
                }

                // text 已移除选中部分。若剩余文本以负号开头，旧选区触及起点也不代表
                // 该负号被选中。不要在它前面插入数字或另一个负号。
                if (mode == "Integer" || mode == "Decimal")
                {
                    if (position == 0 && text.Length > 0 && text[0] == '-') return false;
                    if (character == '-' && position != 0) return false;
                }
                if (onValidate == null && validate == null) return false;
                char result = (char)(onValidate != null ? onValidate.DynamicInvoke(args) : validate.Invoke(input, args));
                if (result == '\0' || (singleLine && (result == '\n' || result == '\r' || result == '\t')) ||
                    (char.IsSurrogate(result) && !char.IsSurrogate(character))) return false;
                text = text.Insert(position, result.ToString());
                position++;
                return true;
            }
        }

        internal sealed class TextInputTarget
        {
            private readonly Component input;
            private readonly bool isLegacy;
            private Canvas cachedCanvas;

            public TextInputTarget(Component input, bool isLegacy)
            {
                this.input = input;
                this.isLegacy = isLegacy;
            }

            public Rect GetScreenRect()
            {
                return ComputeScreenRect(RectTransform, ref cachedCanvas);
            }

            public Component Component
            {
                get { return input; }
            }

            public bool IsLegacy => isLegacy;

            public int CharacterLimit => GetInt(isLegacy
                ? LegacyInputReflection.CharacterLimitProperty
                : TmpInputReflection.CharacterLimitProperty);

            public bool IsAlive
            {
                get { return Component != null; }
            }

            public bool HasRequiredApi
            {
                get { return isLegacy ? LegacyInputReflection.HasRequiredApi : TmpInputReflection.HasRequiredApi; }
            }

            public bool IsUsable
            {
                get
                {
                    Behaviour behaviour = Component as Behaviour;
                    MethodInfo interactable = isLegacy
                        ? LegacyInputReflection.IsInteractableMethod
                        : TmpInputReflection.IsInteractableMethod;
                    return IsAlive && behaviour != null && behaviour.isActiveAndEnabled && !IsReadOnly &&
                           interactable != null && (bool)interactable.Invoke(input, null);
                }
            }

            public bool IsReadOnly
            {
                get
                {
                    return GetBool(ReadOnlyProperty, true);
                }
            }

            public bool IsFocused
            {
                get
                {
                    return GetBool(IsFocusedProperty, false);
                }
            }

            public int LineMode
            {
                get
                {
                    object value = GetValue(LineTypeProperty);
                    string name = value != null ? value.ToString() : null;
                    if (string.Equals(name, "MultiLineSubmit", StringComparison.Ordinal))
                    {
                        return MultiLineSubmitMode;
                    }

                    return string.Equals(name, "MultiLineNewline", StringComparison.Ordinal)
                        ? MultiLineNewlineMode
                        : SingleLineMode;
                }
            }

            public bool IsSingleLine
            {
                get { return LineMode == SingleLineMode; }
            }

            public bool IsPassword
            {
                get
                {
                    object value = GetValue(InputTypeProperty);
                    return value != null &&
                           string.Equals(value.ToString(), "Password", StringComparison.Ordinal);
                }
            }

            public string Text
            {
                get
                {
                    string value = GetValue(TextProperty) as string;
                    return value ?? string.Empty;
                }
            }

            public int SelectionAnchor
            {
                get
                {
                    return GetInt(AnchorProperty);
                }
                set
                {
                    SetValue(AnchorProperty, value);
                }
            }

            public void NormalizeSelection(string text)
            {
                int anchor = SelectionAnchor;
                int focus = SelectionFocus;
                if (anchor != ClampBoundary(text, anchor, anchor > focus) ||
                    focus != ClampBoundary(text, focus, focus > anchor))
                {
                    SetSelection(text, anchor, focus);
                }
            }

            public void SetSelection(string text, int anchor, int focus)
            {
                SelectionAnchor = ClampBoundary(text, anchor, anchor > focus);
                SelectionFocus = ClampBoundary(text, focus, focus > anchor);
            }

            public void SetAcceptedText(string value, int anchor, int focus)
            {
                // UGUI 的 text 和 SetTextWithoutNotify 都会从头校验整串。按原生 Insert
                // 的顺序写入文本和选区，再发一次通知，避免覆盖业务回调设置的新光标。
                if (isLegacy)
                {
                    if (LegacyInputReflection.TextField == null ||
                        LegacyInputReflection.SendOnValueChangedMethod == null)
                    {
                        SetValue(TextProperty, value);
                        SetSelection(value, anchor, focus);
                        return;
                    }

                    LegacyInputReflection.TextField.SetValue(input, value);
                }
                else
                {
                    if (TmpInputReflection.SetTextWithoutNotifyMethod == null ||
                        TmpInputReflection.SendOnValueChangedMethod == null)
                    {
                        SetValue(TextProperty, value);
                        SetSelection(value, anchor, focus);
                        return;
                    }
#if UNITY_EDITOR
                    // TMP 3.0 在非播放模式下即使 SetTextWithoutNotify 也会触发通知。
                    if (!Application.isPlaying && TmpInputReflection.TextField != null)
                        TmpInputReflection.TextField.SetValue(input, value);
                    else
#endif
                        TmpInputReflection.SetTextWithoutNotifyMethod.Invoke(input, new object[] { value });
                }
                SetSelection(value, anchor, focus);
                MethodInfo notify = isLegacy ? LegacyInputReflection.SendOnValueChangedMethod
                                             : TmpInputReflection.SendOnValueChangedMethod;
                notify.Invoke(input, null);
            }

            public int SelectionFocus
            {
                get
                {
                    return GetInt(FocusProperty);
                }
                set
                {
                    SetValue(FocusProperty, value);
                }
            }

            public RectTransform RectTransform
            {
                get { return Component != null ? Component.transform as RectTransform : null; }
            }

            public bool Represents(Component component)
            {
                return Component == component;
            }

            public bool TryStabilizePointerDownAnchor(Vector2 screenPosition)
            {
                if (!IsAlive)
                {
                    return false;
                }

                int dragFocus = SelectionFocus;
                int correctedAnchor;
                if (!EventSystemReflection.TryReplayPointerDownAt(
                        Component,
                        screenPosition,
                        out correctedAnchor))
                {
                    return false;
                }

                SelectionAnchor = correctedAnchor;
                SelectionFocus = dragFocus;
                RefreshLabel();
                return true;
            }

            public bool TryMoveCaret(int direction, bool shift, bool controlOrMeta)
            {
                MethodInfo method;
                object[] arguments;
                switch (direction)
                {
                    case 0:
                        method = MoveLeftMethod;
                        arguments = new object[] { shift, controlOrMeta };
                        break;
                    case 1:
                        method = MoveRightMethod;
                        arguments = new object[] { shift, controlOrMeta };
                        break;
                    case 2:
                        method = MoveUpMethod;
                        arguments = new object[] { shift };
                        break;
                    case 3:
                        method = MoveDownMethod;
                        arguments = new object[] { shift };
                        break;
                    case 4:
                        method = MoveHomeMethod;
                        arguments = isLegacy
                            ? new object[] { shift }
                            : new object[] { shift, controlOrMeta };
                        break;
                    case 5:
                        method = MoveEndMethod;
                        arguments = isLegacy
                            ? new object[] { shift }
                            : new object[] { shift, controlOrMeta };
                        break;
                    default:
                        return false;
                }

                if (!IsUsable)
                {
                    return false;
                }

                int previousAnchor = SelectionAnchor;
                int previousFocus = SelectionFocus;
                bool hasLayout = PrepareNavigationLayout();
                bool canInvokeNative = method != null &&
                                       (hasLayout || (isLegacy && direction != 2 && direction != 3));
                if (canInvokeNative)
                {
                    try
                    {
                        method.Invoke(input, arguments);
                        // UGUI/TMP 移动不能停在 UTF-16 代理对或 CRLF 中间。
                        string text = Text;
                        int anchor = SelectionAnchor;
                        int focus = SelectionFocus;
                        bool forward = direction == 1 || direction == 3 || direction == 5;
                        int clampedAnchor = ClampNavigationBoundary(text, anchor, forward, direction);
                        int clampedFocus = ClampNavigationBoundary(text, focus, forward, direction);
                        if (clampedFocus != focus || clampedAnchor != anchor)
                        {
                            SelectionAnchor = clampedAnchor;
                            SelectionFocus = clampedFocus;
                        }
                        RefreshLabel();
                        return true;
                    }
                    catch (TargetInvocationException)
                    {
                    }
                }

                ApplyFallbackNavigation(direction, shift, controlOrMeta, previousAnchor, previousFocus);
                RefreshLabel();
                return true;
            }

            private static int ClampNavigationBoundary(string text, int index, bool forward, int direction)
            {
                int clamped = ClampBoundary(text, index, forward);
                if (clamped > 0 && clamped < text.Length &&
                    text[clamped - 1] == '\r' && text[clamped] == '\n')
                {
                    clamped += direction == 1 ? 1 : -1;
                }

                return clamped;
            }

            private bool PrepareNavigationLayout()
            {
                RefreshLabel();
                if (isLegacy)
                {
                    UnityEngine.Object legacyText = GetValue(LegacyInputReflection.TextComponentProperty) as UnityEngine.Object;
                    if (legacyText == null || LegacyInputReflection.TextFontProperty == null)
                    {
                        return false;
                    }

                    UnityEngine.Object font = LegacyInputReflection.TextFontProperty.GetValue(legacyText, null) as UnityEngine.Object;
                    return font != null;
                }

                UnityEngine.Object tmpText = GetValue(TmpInputReflection.TextComponentProperty) as UnityEngine.Object;
                if (tmpText == null ||
                    TmpInputReflection.TmpFontProperty == null ||
                    TmpInputReflection.TmpCanvasProperty == null ||
                    TmpInputReflection.TmpTextInfoProperty == null ||
                    TmpInputReflection.TmpForceMeshUpdateMethod == null)
                {
                    return false;
                }

                UnityEngine.Object tmpFont = TmpInputReflection.TmpFontProperty.GetValue(tmpText, null) as UnityEngine.Object;
                UnityEngine.Object tmpCanvas = TmpInputReflection.TmpCanvasProperty.GetValue(tmpText, null) as UnityEngine.Object;
                if (tmpFont == null || tmpCanvas == null)
                {
                    return false;
                }

                try
                {
                    TmpInputReflection.TmpForceMeshUpdateMethod.Invoke(tmpText, new object[] { false, false });
                    object textInfo = TmpInputReflection.TmpTextInfoProperty.GetValue(tmpText, null);
                    if (textInfo == null ||
                        TmpInputReflection.TmpCharacterCountField == null ||
                        TmpInputReflection.TmpLineCountField == null)
                    {
                        return false;
                    }

                    int charCount = (int)TmpInputReflection.TmpCharacterCountField.GetValue(textInfo);
                    int lineCount = (int)TmpInputReflection.TmpLineCountField.GetValue(textInfo);
                    if (charCount <= 0 || lineCount <= 0)
                    {
                        return false;
                    }

                    // TMP 修改 selectionStringAnchorPosition/FocusPosition 后只置 m_IsCaretPositionDirty，
                    // 等渲染阶段才刷新 caretPositionInternal。同帧紧接着按键导航前必须先同步字形索引。
                    if (TmpInputReflection.GetCaretPositionFromStringIndexMethod != null &&
                        TmpInputReflection.InternalCaretProperty != null &&
                        TmpInputReflection.InternalCaretSelectProperty != null)
                    {
                        int anchorCaret = (int)TmpInputReflection.GetCaretPositionFromStringIndexMethod.Invoke(
                            input,
                            new object[] { SelectionAnchor });
                        int focusCaret = (int)TmpInputReflection.GetCaretPositionFromStringIndexMethod.Invoke(
                            input,
                            new object[] { SelectionFocus });
                        TmpInputReflection.InternalCaretProperty.SetValue(input, anchorCaret, null);
                        TmpInputReflection.InternalCaretSelectProperty.SetValue(input, focusCaret, null);
                        TmpInputReflection.CaretPositionDirtyField?.SetValue(input, false);
                    }

                    return true;
                }
                catch (TargetInvocationException)
                {
                    return false;
                }
            }

            public bool TryProcessEnterKey(bool keypadEnter, int modifierFlags, out bool finished)
            {
                finished = false;
                if (!IsUsable || !IsFocused || input == null)
                {
                    return false;
                }

                MethodInfo processEventMethod = ProcessEventMethod;
                bool shouldFinish = LineMode != MultiLineNewlineMode;
                bool hasSeparateSubmitEvent = !isLegacy || LegacyInputReflection.SubmitEventProperty != null;
                MethodInfo sendOnSubmitMethod = SendOnSubmitMethod;
                MethodInfo deactivateInputFieldMethod = DeactivateInputFieldMethod;
                if (processEventMethod == null ||
                    (shouldFinish &&
                     (deactivateInputFieldMethod == null ||
                      (hasSeparateSubmitEvent && sendOnSubmitMethod == null))))
                {
                    return false;
                }

                Event keyEvent = new Event
                {
                    type = EventType.KeyDown,
                    keyCode = keypadEnter ? KeyCode.KeypadEnter : KeyCode.Return,
                    character = '\r',
                    modifiers = GetEventModifiers(modifierFlags)
                };

                try
                {
                    processEventMethod.Invoke(input, new object[] { keyEvent });
                }
                catch (TargetInvocationException exception)
                {
                    Debug.LogException(exception.InnerException ?? exception);
                    return false;
                }

                if (!shouldFinish)
                {
                    RefreshLabel();
                    return true;
                }

                finished = true;
                if (hasSeparateSubmitEvent)
                {
                    try
                    {
                        sendOnSubmitMethod.Invoke(input, null);
                    }
                    catch (TargetInvocationException exception)
                    {
                        Debug.LogException(exception.InnerException ?? exception);
                    }
                }

                try
                {
                    object[] arguments = deactivateInputFieldMethod.GetParameters().Length == 0
                        ? null
                        : new object[] { false };
                    deactivateInputFieldMethod.Invoke(input, arguments);
                }
                catch (TargetInvocationException exception)
                {
                    Debug.LogException(exception.InnerException ?? exception);
                }

                return true;
            }

            private static EventModifiers GetEventModifiers(int modifierFlags)
            {
                EventModifiers modifiers = EventModifiers.None;
                if ((modifierFlags & ShiftModifierFlag) != 0)
                {
                    modifiers |= EventModifiers.Shift;
                }
                if ((modifierFlags & ControlModifierFlag) != 0)
                {
                    modifiers |= EventModifiers.Control;
                }
                if ((modifierFlags & AltModifierFlag) != 0)
                {
                    modifiers |= EventModifiers.Alt;
                }
                if ((modifierFlags & CommandModifierFlag) != 0)
                {
                    modifiers |= EventModifiers.Command;
                }

                return modifiers;
            }

            public void RefreshLabel()
            {
                MethodInfo method = ForceLabelUpdateMethod;
                if (input != null && method != null)
                {
                    try
                    {
                        method.Invoke(input, null);
                    }
                    catch (TargetInvocationException)
                    {
                    }
                }
            }

            /// <summary>
            /// 把过细的光标抬高到可见宽度，并记录原值，供会话结束时恢复。
            /// </summary>
            public void EnsureVisibleCaret()
            {
                PropertyInfo property = CaretWidthProperty;
                if (input == null || property == null || !property.CanRead || !property.CanWrite)
                {
                    return;
                }

                object value = property.GetValue(input, null);
                if (!(value is int))
                {
                    return;
                }

                int width = (int)value;
                if (width >= MinimumCaretWidth)
                {
                    return;
                }

                RememberOriginalCaretWidth(input, width);
                property.SetValue(input, MinimumCaretWidth, null);
            }

            public void SetCaretWidth(int width)
            {
                PropertyInfo property = CaretWidthProperty;
                if (input == null || property == null || !property.CanWrite)
                {
                    return;
                }

                property.SetValue(input, width, null);
            }

            private void ApplyFallbackNavigation(
                int direction,
                bool shift,
                bool controlOrMeta,
                int previousAnchor,
                int previousFocus)
            {
                string value = Text;
                int textLength = value.Length;
                int anchor = Mathf.Clamp(previousAnchor, 0, textLength);
                int focus = Mathf.Clamp(previousFocus, 0, textLength);
                int position;

                if (!shift && anchor != focus && direction <= 3)
                {
                    position = direction == 0 || direction == 2
                        ? Mathf.Min(anchor, focus)
                        : Mathf.Max(anchor, focus);
                }
                else
                {
                    switch (direction)
                    {
                        case 0:
                            position = FindPreviousPosition(value, focus, controlOrMeta);
                            break;
                        case 1:
                            position = FindNextPosition(value, focus, controlOrMeta);
                            break;
                        case 2:
                            position = FindVerticalPosition(value, focus, -1);
                            break;
                        case 3:
                            position = FindVerticalPosition(value, focus, 1);
                            break;
                        case 4:
                            position = controlOrMeta || isLegacy
                                ? 0
                                : FindLineStartPosition(value, focus);
                            break;
                        case 5:
                            position = controlOrMeta || isLegacy
                                ? textLength
                                : FindLineEndPosition(value, focus);
                            break;
                        default:
                            position = focus;
                            break;
                    }
                }

                position = ClampNavigationBoundary(
                    value,
                    position,
                    direction == 1 || direction == 3 || direction == 5,
                    direction);
                if (shift)
                {
                    SelectionAnchor = anchor;
                    SelectionFocus = position;
                }
                else
                {
                    SelectionAnchor = position;
                    SelectionFocus = position;
                }
            }

            private static int FindPreviousPosition(string value, int position, bool byWord)
            {
                if (position <= 0)
                {
                    return 0;
                }

                if (byWord)
                {
                    int index = position;
                    while (index > 0 && char.IsWhiteSpace(value[index - 1]))
                    {
                        index--;
                    }
                    while (index > 0 && !char.IsWhiteSpace(value[index - 1]))
                    {
                        index--;
                    }
                    return index;
                }

                return position >= 2 && char.IsLowSurrogate(value[position - 1]) &&
                       char.IsHighSurrogate(value[position - 2])
                    ? position - 2
                    : position - 1;
            }

            private static int FindNextPosition(string value, int position, bool byWord)
            {
                if (position >= value.Length)
                {
                    return value.Length;
                }

                if (byWord)
                {
                    int index = position;
                    while (index < value.Length && !char.IsWhiteSpace(value[index]))
                    {
                        index++;
                    }
                    while (index < value.Length && char.IsWhiteSpace(value[index]))
                    {
                        index++;
                    }
                    return index;
                }

                return position + 1 < value.Length && char.IsHighSurrogate(value[position]) &&
                       char.IsLowSurrogate(value[position + 1])
                    ? position + 2
                    : position + 1;
            }

            private static int FindLineStartPosition(string value, int position)
            {
                if (position <= 0 || value.Length == 0)
                {
                    return 0;
                }

                int lineStart = value.LastIndexOf('\n', Mathf.Min(position - 1, value.Length - 1));
                return lineStart < 0 ? 0 : lineStart + 1;
            }

            private static int FindLineEndPosition(string value, int position)
            {
                if (value.Length == 0)
                {
                    return 0;
                }

                int lineStart = FindLineStartPosition(value, position);
                int lineEnd = value.IndexOf('\n', Mathf.Clamp(position, 0, value.Length));
                int contentEnd = lineEnd < 0 ? value.Length : lineEnd;
                if (contentEnd > lineStart && value[contentEnd - 1] == '\r')
                {
                    contentEnd--;
                }

                return contentEnd;
            }

            private static int FindVerticalPosition(string value, int position, int direction)
            {
                if (value.Length == 0)
                {
                    return 0;
                }

                int currentLineStart = value.LastIndexOf('\n', Mathf.Max(position - 1, 0));
                currentLineStart = currentLineStart < 0 ? 0 : currentLineStart + 1;
                int column = position - currentLineStart;

                if (direction < 0)
                {
                    if (currentLineStart == 0)
                    {
                        return 0;
                    }

                    int previousLineEnd = currentLineStart - 1;
                    int previousLineStartSearch = previousLineEnd - 1;
                    int previousLineStart = previousLineStartSearch >= 0
                        ? value.LastIndexOf('\n', previousLineStartSearch)
                        : -1;
                    previousLineStart = previousLineStart < 0 ? 0 : previousLineStart + 1;
                    int previousContentEnd = previousLineEnd;
                    if (previousContentEnd > previousLineStart && value[previousContentEnd - 1] == '\r')
                    {
                        previousContentEnd--;
                    }
                    return Mathf.Min(previousLineStart + column, previousContentEnd);
                }

                int currentLineEnd = value.IndexOf('\n', position);
                if (currentLineEnd < 0)
                {
                    return value.Length;
                }

                int nextLineStart = currentLineEnd + 1;
                int nextLineEnd = value.IndexOf('\n', nextLineStart);
                int nextContentEnd = nextLineEnd < 0 ? value.Length : nextLineEnd;
                if (nextContentEnd > nextLineStart && value[nextContentEnd - 1] == '\r')
                {
                    nextContentEnd--;
                }
                return Mathf.Min(nextLineStart + column, nextContentEnd);
            }

            private PropertyInfo TextProperty
            {
                get { return isLegacy ? LegacyInputReflection.TextProperty : TmpInputReflection.TextProperty; }
            }

            private PropertyInfo ReadOnlyProperty
            {
                get { return isLegacy ? LegacyInputReflection.ReadOnlyProperty : TmpInputReflection.ReadOnlyProperty; }
            }

            private PropertyInfo IsFocusedProperty
            {
                get { return isLegacy ? LegacyInputReflection.IsFocusedProperty : TmpInputReflection.IsFocusedProperty; }
            }

            private PropertyInfo LineTypeProperty
            {
                get { return isLegacy ? LegacyInputReflection.LineTypeProperty : TmpInputReflection.LineTypeProperty; }
            }

            private PropertyInfo InputTypeProperty
            {
                get { return isLegacy ? LegacyInputReflection.InputTypeProperty : TmpInputReflection.InputTypeProperty; }
            }

            private PropertyInfo AnchorProperty
            {
                get { return isLegacy ? LegacyInputReflection.AnchorProperty : TmpInputReflection.AnchorProperty; }
            }

            private PropertyInfo FocusProperty
            {
                get { return isLegacy ? LegacyInputReflection.FocusProperty : TmpInputReflection.FocusProperty; }
            }

            private MethodInfo MoveLeftMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveLeftMethod : TmpInputReflection.MoveLeftMethod; }
            }

            private MethodInfo MoveRightMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveRightMethod : TmpInputReflection.MoveRightMethod; }
            }

            private MethodInfo MoveUpMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveUpMethod : TmpInputReflection.MoveUpMethod; }
            }

            private MethodInfo MoveDownMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveDownMethod : TmpInputReflection.MoveDownMethod; }
            }

            private MethodInfo MoveHomeMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveTextStartMethod : TmpInputReflection.MoveToStartOfLineMethod; }
            }

            private MethodInfo MoveEndMethod
            {
                get { return isLegacy ? LegacyInputReflection.MoveTextEndMethod : TmpInputReflection.MoveToEndOfLineMethod; }
            }

            private MethodInfo ForceLabelUpdateMethod
            {
                get
                {
                    return isLegacy
                        ? LegacyInputReflection.ForceLabelUpdateMethod
                        : TmpInputReflection.ForceLabelUpdateMethod;
                }
            }

            private MethodInfo ProcessEventMethod
            {
                get { return isLegacy ? LegacyInputReflection.ProcessEventMethod : TmpInputReflection.ProcessEventMethod; }
            }

            private MethodInfo SendOnSubmitMethod
            {
                get { return isLegacy ? LegacyInputReflection.SendOnSubmitMethod : TmpInputReflection.SendOnSubmitMethod; }
            }

            private MethodInfo DeactivateInputFieldMethod
            {
                get
                {
                    return isLegacy
                        ? LegacyInputReflection.DeactivateInputFieldMethod
                        : TmpInputReflection.DeactivateInputFieldMethod;
                }
            }

            private PropertyInfo CaretWidthProperty
            {
                get { return isLegacy ? LegacyInputReflection.CaretWidthProperty : TmpInputReflection.CaretWidthProperty; }
            }

            private object GetValue(PropertyInfo property)
            {
                return input != null && property != null ? property.GetValue(input, null) : null;
            }

            private int GetInt(PropertyInfo property)
            {
                object value = GetValue(property);
                return value is int ? (int)value : 0;
            }

            private bool GetBool(PropertyInfo property, bool fallback)
            {
                object value = GetValue(property);
                return value is bool ? (bool)value : fallback;
            }

            private void SetValue(PropertyInfo property, object value)
            {
                if (input != null && property != null && property.CanWrite)
                {
                    property.SetValue(input, value, null);
                }
            }
        }

        private static class WebGLKeyboardCapture
        {
            private static readonly PropertyInfo CaptureProperty = FindCaptureProperty();
            private static readonly Func<bool> CaptureGetter = CreateGetter(CaptureProperty);
            private static readonly Action<bool> CaptureSetter = CreateSetter(CaptureProperty);
            private static bool hasProjectValue;
            private static bool projectValue;

            /// <summary>
            /// 进入浏览器输入会话。首次进入时保存业务原值，之后才关闭 Unity 的键盘捕获。
            /// </summary>
            public static void Suppress()
            {
                if (CaptureProperty == null || !CaptureProperty.CanWrite)
                {
                    return;
                }

                bool current = Read();
                if (!hasProjectValue)
                {
                    projectValue = current;
                    hasProjectValue = true;
                }

                if (current)
                {
                    Write(false);
                }
            }

            /// <summary>
            /// 退出浏览器输入会话，精确恢复业务原值。没有保存过原值时不写入任何值。
            /// </summary>
            public static void Restore()
            {
                if (!hasProjectValue || CaptureProperty == null || !CaptureProperty.CanWrite)
                {
                    return;
                }

                hasProjectValue = false;
                Write(projectValue);
            }

            /// <summary>
            /// 丢弃保存的原值，用于域重置这类"业务值本来就要重新初始化"的路径。
            /// </summary>
            public static void Forget()
            {
                hasProjectValue = false;
            }

            private static bool Read()
            {
                if (CaptureGetter != null)
                {
                    return CaptureGetter();
                }

                if (CaptureProperty == null || !CaptureProperty.CanRead)
                {
                    // 读不到时按 Unity 自身的默认值 true 处理。
                    return true;
                }

                object value = CaptureProperty.GetValue(null, null);
                return !(value is bool) || (bool)value;
            }

            private static void Write(bool value)
            {
                if (CaptureSetter != null)
                {
                    CaptureSetter(value);
                    return;
                }

                CaptureProperty.SetValue(null, value, null);
            }

            private static Func<bool> CreateGetter(PropertyInfo property)
            {
                MethodInfo getter = property != null ? property.GetGetMethod() : null;
                if (getter == null)
                {
                    return null;
                }

                try
                {
                    return (Func<bool>)Delegate.CreateDelegate(typeof(Func<bool>), getter, false);
                }
                catch
                {
                    return null;
                }
            }

            private static Action<bool> CreateSetter(PropertyInfo property)
            {
                MethodInfo setter = property != null ? property.GetSetMethod() : null;
                if (setter == null)
                {
                    return null;
                }

                try
                {
                    return (Action<bool>)Delegate.CreateDelegate(typeof(Action<bool>), setter, false);
                }
                catch
                {
                    return null;
                }
            }

            private static PropertyInfo FindCaptureProperty()
            {
                Type type = Type.GetType("UnityEngine.WebGLInput, UnityEngine.WebGLModule", false);
                if (type == null)
                {
                    type = Type.GetType("UnityEngine.WebGLInput, UnityEngine", false);
                }

                if (type == null)
                {
                    Assembly[] assemblies = AppDomain.CurrentDomain.GetAssemblies();
                    for (int i = 0; i < assemblies.Length; i++)
                    {
                        type = assemblies[i].GetType("UnityEngine.WebGLInput", false);
                        if (type != null)
                        {
                            break;
                        }
                    }
                }

                return type != null
                    ? type.GetProperty("captureAllKeyboardInput", BindingFlags.Static | BindingFlags.Public)
                    : null;
            }
        }

        private static class EventSystemReflection
        {
            private static readonly Type EventSystemType = FindType(
                "UnityEngine.EventSystems.EventSystem",
                "UnityEngine.UI");
            private static readonly Type StandaloneInputModuleType = FindType(
                "UnityEngine.EventSystems.StandaloneInputModule",
                "UnityEngine.UI");
            private static readonly PropertyInfo CurrentProperty = EventSystemType != null
                ? EventSystemType.GetProperty("current", BindingFlags.Static | BindingFlags.Public)
                : null;
            private static readonly PropertyInfo SelectedObjectProperty = EventSystemType != null
                ? EventSystemType.GetProperty("currentSelectedGameObject", BindingFlags.Instance | BindingFlags.Public)
                : null;
            private static readonly PropertyInfo CurrentInputModuleProperty = EventSystemType != null
                ? EventSystemType.GetProperty("currentInputModule", BindingFlags.Instance | BindingFlags.Public)
                : null;
            private static readonly Type ExecuteEventsType = FindType(
                "UnityEngine.EventSystems.ExecuteEvents",
                "UnityEngine.UI");
            private static readonly object PointerUpHandler = FindEventFunction("pointerUpHandler");
            private static readonly object EndDragHandler = FindEventFunction("endDragHandler");
            private static readonly MethodInfo PointerUpExecuteMethod = FindExecuteMethod(PointerUpHandler);
            private static readonly MethodInfo EndDragExecuteMethod = FindExecuteMethod(EndDragHandler);

            public static GameObject GetCurrentSelectedGameObject()
            {
                if (CurrentProperty == null || SelectedObjectProperty == null)
                {
                    return null;
                }

                object current = CurrentProperty.GetValue(null, null);
                return current != null
                    ? SelectedObjectProperty.GetValue(current, null) as GameObject
                    : null;
            }

            public static bool HasResidualLeftMouseReleaseState()
            {
                object inputModule;
                object pointerEventData = TryGetLeftMousePointerEventData(out inputModule);
                return pointerEventData != null && HasPendingReleaseState(pointerEventData);
            }

            public static bool TryRecoverMissedPointerRelease(bool mouseHeld)
            {
                if (mouseHeld)
                {
                    return false;
                }

                object inputModule;
                object pointerEventData = TryGetLeftMousePointerEventData(out inputModule);
                if (pointerEventData == null || !HasPendingReleaseState(pointerEventData))
                {
                    return false;
                }

                // 拖拽过的手势不能补 PointerClick：补出来的 click 会让 TMP_InputField 和
                // UGUI InputField 重新执行 OnPointerClick -> ActivateInputField，
                // 在 onFocusSelectAll 为 true 时把用户刚拖出来的选区改成全选。
                // 清零 eligibleForClick 后交给 Unity 自己的释放流程，它会跳过 Click，
                // 但仍然正确派发 Drop 和 EndDrag，拖放类 UI 的语义不受影响。
                if (GetBoolMemberValue(pointerEventData, "dragging"))
                {
                    SetInstanceMemberValue(pointerEventData, "eligibleForClick", false);
                }

                return TryProcessMousePressReleased(inputModule, pointerEventData);
            }

            public static bool TryReplayPointerDownAt(
                Component target,
                Vector2 screenPosition,
                out int correctedAnchor)
            {
                correctedAnchor = 0;
                if (target == null)
                {
                    return false;
                }

                object inputModule;
                object pointerEventData = TryGetLeftMousePointerEventData(out inputModule);
                if (pointerEventData == null || !GetBoolMemberValue(pointerEventData, "dragging"))
                {
                    return false;
                }

                GameObject pressed =
                    GetInstanceMemberValue(pointerEventData, "pointerPress") as GameObject;
                if (pressed == null || pressed != target.gameObject)
                {
                    return false;
                }

                MethodInfo pointerDownMethod = FindInstanceMethod(
                    target.GetType(),
                    "OnPointerDown",
                    1);
                if (pointerDownMethod == null)
                {
                    return false;
                }

                object originalPosition = GetInstanceMemberValue(pointerEventData, "position");
                object pressRaycast = GetInstanceMemberValue(
                    pointerEventData,
                    "pointerPressRaycast");
                object originalRaycastScreenPosition = GetInstanceMemberValue(
                    pressRaycast,
                    "screenPosition");
                FieldInfo usedField = FindInstanceField(
                    pointerEventData.GetType(),
                    "m_Used");
                object originalUsed = usedField != null
                    ? usedField.GetValue(pointerEventData)
                    : null;
                FieldInfo clickTimeField = FindInstanceField(
                    target.GetType(),
                    "m_PointerDownClickStartTime");
                object originalClickTime = clickTimeField != null
                    ? clickTimeField.GetValue(target)
                    : null;

                try
                {
                    if (!SetInstanceMemberValue(pointerEventData, "position", screenPosition))
                    {
                        return false;
                    }

                    // TMP 读取 PointerEventData.position；UGUI InputField 读取
                    // pointerPressRaycast.screenPosition。两处必须使用同一个原始按下点。
                    if (pressRaycast != null &&
                        !SetInstanceMemberValue(pressRaycast, "screenPosition", screenPosition))
                    {
                        return false;
                    }
                    if (pressRaycast != null &&
                        !SetInstanceMemberValue(
                            pointerEventData,
                            "pointerPressRaycast",
                            pressRaycast))
                    {
                        return false;
                    }

                    // 这是同一次物理 pointerdown 的坐标校正，不是第二次点击。
                    // 暂时清掉双击时间戳，避免校正过程触发 TMP 的选词分支。
                    if (clickTimeField != null)
                    {
                        clickTimeField.SetValue(target, float.NegativeInfinity);
                    }

                    pointerDownMethod.Invoke(target, new[] { pointerEventData });
                    TextInputTarget correctedTarget = new TextInputTarget(
                        target,
                        LegacyInputReflection.IsLegacyInput(target));
                    correctedAnchor = correctedTarget.SelectionFocus;
                    return true;
                }
                catch (TargetInvocationException)
                {
                    return false;
                }
                finally
                {
                    SetInstanceMemberValue(pointerEventData, "position", originalPosition);
                    if (pressRaycast != null)
                    {
                        SetInstanceMemberValue(
                            pressRaycast,
                            "screenPosition",
                            originalRaycastScreenPosition);
                        SetInstanceMemberValue(
                            pointerEventData,
                            "pointerPressRaycast",
                            pressRaycast);
                    }
                    if (usedField != null)
                    {
                        usedField.SetValue(pointerEventData, originalUsed);
                    }
                    if (clickTimeField != null)
                    {
                        clickTimeField.SetValue(target, originalClickTime);
                    }
                }
            }

            /// <summary>
            /// 手势中断路径（pointercancel、touchcancel、真正的窗口失焦）的状态清理。
            /// 浏览器不会为中断的手势补发 click，因此这里只派发 PointerUp 和 EndDrag，
            /// 绝不派发 PointerClick，也不派发 Drop。
            /// </summary>
            public static bool TryCancelPointerPress()
            {
                object inputModule;
                object pointerEventData = TryGetLeftMousePointerEventData(out inputModule);
                if (pointerEventData == null || !HasPendingReleaseState(pointerEventData))
                {
                    return false;
                }

                // 先关闭点击资格，两条清理路径都不会再产生 PointerClick。
                SetInstanceMemberValue(pointerEventData, "eligibleForClick", false);
                if (!TryExecuteCancelEvents(pointerEventData))
                {
                    // ExecuteEvents 反射不可用时退回 Unity 自身的释放流程：
                    // eligibleForClick 已为 false，不会有 PointerClick，
                    // 但拖拽中的手势仍会走 Unity 的 Drop 分支。
                    return TryProcessMousePressReleased(inputModule, pointerEventData);
                }

                SetInstanceMemberValue(pointerEventData, "pointerPress", null);
                SetInstanceMemberValue(pointerEventData, "rawPointerPress", null);
                // pointerClick 只存在于 Unity 2021.1 及以上，失败可忽略。
                SetInstanceMemberValue(pointerEventData, "pointerClick", null);
                SetInstanceMemberValue(pointerEventData, "pointerDrag", null);
                SetInstanceMemberValue(pointerEventData, "dragging", false);
                return !HasPendingReleaseState(pointerEventData);
            }

            private static object TryGetLeftMousePointerEventData(out object inputModule)
            {
                inputModule = null;
                if (CurrentProperty == null ||
                    CurrentInputModuleProperty == null ||
                    StandaloneInputModuleType == null)
                {
                    return null;
                }

                object current = CurrentProperty.GetValue(null, null);
                object module = current != null
                    ? CurrentInputModuleProperty.GetValue(current, null)
                    : null;
                if (module == null || module.GetType() != StandaloneInputModuleType)
                {
                    return null;
                }

                FieldInfo pointerDataField = FindInstanceField(
                    module.GetType(),
                    "m_PointerData");
                IDictionary pointerData = pointerDataField != null
                    ? pointerDataField.GetValue(module) as IDictionary
                    : null;
                object pointerEventData = pointerData != null && pointerData.Contains(-1)
                    ? pointerData[-1]
                    : null;
                if (pointerEventData == null || !IsLeftMousePointer(pointerEventData))
                {
                    return null;
                }

                inputModule = module;
                return pointerEventData;
            }

            private static bool TryProcessMousePressReleased(
                object inputModule,
                object pointerEventData)
            {
                MethodInfo processMousePressMethod = FindInstanceMethod(
                    inputModule.GetType(),
                    "ProcessMousePress",
                    1);
                if (processMousePressMethod == null)
                {
                    return false;
                }

                Type mouseButtonEventDataType =
                    processMousePressMethod.GetParameters()[0].ParameterType;
                object mouseButtonEventData = Activator.CreateInstance(mouseButtonEventDataType);
                if (!SetInstanceMemberValue(
                        mouseButtonEventData,
                        "buttonData",
                        pointerEventData) ||
                    !SetEnumMemberValue(
                        mouseButtonEventData,
                        "buttonState",
                        "Released"))
                {
                    return false;
                }

                processMousePressMethod.Invoke(inputModule, new[] { mouseButtonEventData });
                return !HasPendingReleaseState(pointerEventData);
            }

            private static bool TryExecuteCancelEvents(object pointerEventData)
            {
                if (PointerUpExecuteMethod == null || PointerUpHandler == null)
                {
                    return false;
                }

                GameObject pressed =
                    GetInstanceMemberValue(pointerEventData, "pointerPress") as GameObject;
                GameObject dragged =
                    GetInstanceMemberValue(pointerEventData, "pointerDrag") as GameObject;
                bool dragging = GetBoolMemberValue(pointerEventData, "dragging");
                if (dragging && dragged != null &&
                    (EndDragExecuteMethod == null || EndDragHandler == null))
                {
                    return false;
                }

                if (pressed != null)
                {
                    PointerUpExecuteMethod.Invoke(
                        null,
                        new object[] { pressed, pointerEventData, PointerUpHandler });
                }

                if (dragging && dragged != null)
                {
                    EndDragExecuteMethod.Invoke(
                        null,
                        new object[] { dragged, pointerEventData, EndDragHandler });
                }

                return true;
            }

            private static object FindEventFunction(string name)
            {
                if (ExecuteEventsType == null)
                {
                    return null;
                }

                PropertyInfo property = ExecuteEventsType.GetProperty(
                    name,
                    BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                if (property != null && property.CanRead)
                {
                    return property.GetValue(null, null);
                }

                FieldInfo field = ExecuteEventsType.GetField(
                    name,
                    BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
                return field != null ? field.GetValue(null) : null;
            }

            private static MethodInfo FindExecuteMethod(object eventFunction)
            {
                if (ExecuteEventsType == null || eventFunction == null)
                {
                    return null;
                }

                Type functionType = eventFunction.GetType();
                if (!functionType.IsGenericType)
                {
                    return null;
                }

                Type handlerInterface = functionType.GetGenericArguments()[0];
                MethodInfo[] methods = ExecuteEventsType.GetMethods(
                    BindingFlags.Static | BindingFlags.Public);
                for (int i = 0; i < methods.Length; i++)
                {
                    MethodInfo method = methods[i];
                    if (method.Name != "Execute" ||
                        !method.IsGenericMethodDefinition ||
                        method.GetParameters().Length != 3)
                    {
                        continue;
                    }

                    try
                    {
                        return method.MakeGenericMethod(handlerInterface);
                    }
                    catch (ArgumentException)
                    {
                        return null;
                    }
                }

                return null;
            }

            private static bool IsLeftMousePointer(object pointerEventData)
            {
                object pointerId = GetInstanceMemberValue(pointerEventData, "pointerId");
                object button = GetInstanceMemberValue(pointerEventData, "button");
                return pointerId is int && (int)pointerId == -1 &&
                    button != null && Convert.ToInt32(button) == 0;
            }

            private static bool HasPendingReleaseState(object pointerEventData)
            {
                return GetInstanceMemberValue(pointerEventData, "pointerPress") != null ||
                    GetInstanceMemberValue(pointerEventData, "pointerClick") != null ||
                    GetInstanceMemberValue(pointerEventData, "pointerDrag") != null ||
                    GetBoolMemberValue(pointerEventData, "dragging") ||
                    GetBoolMemberValue(pointerEventData, "eligibleForClick");
            }

            private static bool GetBoolMemberValue(object instance, string name)
            {
                object value = GetInstanceMemberValue(instance, name);
                return value is bool && (bool)value;
            }

            private static object GetInstanceMemberValue(object instance, string name)
            {
                if (instance == null)
                {
                    return null;
                }

                Type type = instance.GetType();
                PropertyInfo property = type.GetProperty(
                    name,
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (property != null)
                {
                    return property.GetValue(instance, null);
                }

                FieldInfo field = FindInstanceField(type, name);
                return field != null ? field.GetValue(instance) : null;
            }

            private static bool SetEnumMemberValue(
                object instance,
                string name,
                string enumValueName)
            {
                Type memberType = GetInstanceMemberType(instance, name);
                if (memberType == null || !memberType.IsEnum)
                {
                    return false;
                }

                return SetInstanceMemberValue(
                    instance,
                    name,
                    Enum.Parse(memberType, enumValueName, false));
            }

            private static Type GetInstanceMemberType(object instance, string name)
            {
                if (instance == null)
                {
                    return null;
                }

                Type type = instance.GetType();
                PropertyInfo property = type.GetProperty(
                    name,
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (property != null)
                {
                    return property.PropertyType;
                }

                FieldInfo field = FindInstanceField(type, name);
                return field != null ? field.FieldType : null;
            }

            private static bool SetInstanceMemberValue(
                object instance,
                string name,
                object value)
            {
                if (instance == null)
                {
                    return false;
                }

                Type type = instance.GetType();
                PropertyInfo property = type.GetProperty(
                    name,
                    BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
                if (property != null && property.CanWrite)
                {
                    property.SetValue(instance, value, null);
                    return true;
                }

                FieldInfo field = FindInstanceField(type, name);
                if (field == null)
                {
                    return false;
                }

                field.SetValue(instance, value);
                return true;
            }

            private static FieldInfo FindInstanceField(Type type, string name)
            {
                while (type != null)
                {
                    FieldInfo field = type.GetField(
                        name,
                        BindingFlags.Instance |
                        BindingFlags.Public |
                        BindingFlags.NonPublic |
                        BindingFlags.DeclaredOnly);
                    if (field != null)
                    {
                        return field;
                    }

                    type = type.BaseType;
                }

                return null;
            }

            private static MethodInfo FindInstanceMethod(
                Type type,
                string name,
                int parameterCount)
            {
                while (type != null)
                {
                    MethodInfo[] methods = type.GetMethods(
                        BindingFlags.Instance |
                        BindingFlags.Public |
                        BindingFlags.NonPublic |
                        BindingFlags.DeclaredOnly);
                    for (int i = 0; i < methods.Length; i++)
                    {
                        MethodInfo method = methods[i];
                        if (method.Name == name &&
                            method.GetParameters().Length == parameterCount)
                        {
                            return method;
                        }
                    }

                    type = type.BaseType;
                }

                return null;
            }
        }

        private static class LegacyInputReflection
        {
            private static readonly Type CachedInputType = FindType(
                "UnityEngine.UI.InputField",
                "UnityEngine.UI");

            public static readonly PropertyInfo TextProperty = GetProperty("text");
            public static readonly PropertyInfo ReadOnlyProperty = GetProperty("readOnly");
            public static readonly PropertyInfo IsFocusedProperty = GetProperty("isFocused");
            public static readonly MethodInfo IsInteractableMethod = GetPublicMethod("IsInteractable");
            public static readonly PropertyInfo CharacterLimitProperty = GetProperty("characterLimit");
            public static readonly PropertyInfo OnValidateProperty = GetProperty("onValidateInput");
            public static readonly PropertyInfo ValidationProperty = GetProperty("characterValidation");
            public static readonly MethodInfo ValidateMethod = GetNavigationMethod("Validate", typeof(string), typeof(int), typeof(char));
            public static readonly FieldInfo TextField = CachedInputType?.GetField("m_Text", BindingFlags.Instance | BindingFlags.NonPublic);
            public static readonly MethodInfo SendOnValueChangedMethod = GetNonPublicMethod("SendOnValueChanged");
            public static readonly PropertyInfo LineTypeProperty = GetProperty("lineType");
            public static readonly PropertyInfo InputTypeProperty = GetProperty("inputType");
            public static readonly PropertyInfo TextComponentProperty = GetProperty("textComponent");
            public static readonly PropertyInfo TextFontProperty = TextComponentProperty?.PropertyType.GetProperty("font", BindingFlags.Instance | BindingFlags.Public);
            public static readonly PropertyInfo AnchorProperty = GetProperty("selectionAnchorPosition");
            public static readonly PropertyInfo FocusProperty = GetProperty("selectionFocusPosition");
            public static readonly PropertyInfo CaretWidthProperty = GetProperty("caretWidth");
            public static readonly PropertyInfo SubmitEventProperty = GetProperty("onSubmit");
            public static readonly MethodInfo MoveLeftMethod = GetNavigationMethod("MoveLeft", typeof(bool), typeof(bool));
            public static readonly MethodInfo MoveRightMethod = GetNavigationMethod("MoveRight", typeof(bool), typeof(bool));
            public static readonly MethodInfo MoveUpMethod = GetNavigationMethod("MoveUp", typeof(bool));
            public static readonly MethodInfo MoveDownMethod = GetNavigationMethod("MoveDown", typeof(bool));
            public static readonly MethodInfo MoveTextStartMethod = GetPublicMethod("MoveTextStart", typeof(bool));
            public static readonly MethodInfo MoveTextEndMethod = GetPublicMethod("MoveTextEnd", typeof(bool));
            public static readonly MethodInfo ForceLabelUpdateMethod = GetPublicMethod("ForceLabelUpdate");
            public static readonly MethodInfo ProcessEventMethod = GetPublicMethod("ProcessEvent", typeof(Event));
            public static readonly MethodInfo SendOnSubmitMethod = GetNonPublicMethod("SendOnSubmit");
            public static readonly MethodInfo DeactivateInputFieldMethod = GetPublicMethod("DeactivateInputField");

            public static Type InputType
            {
                get { return CachedInputType; }
            }

            public static bool HasRequiredApi
            {
                get
                {
                    return CachedInputType != null && TextProperty != null && ReadOnlyProperty != null &&
                           IsFocusedProperty != null && IsInteractableMethod != null && LineTypeProperty != null &&
                           AnchorProperty != null && FocusProperty != null;
                }
            }

            public static bool IsLegacyInput(Component component)
            {
                return component != null && CachedInputType != null && CachedInputType.IsInstanceOfType(component);
            }

            private static PropertyInfo GetProperty(string name)
            {
                return CachedInputType != null
                    ? CachedInputType.GetProperty(name, BindingFlags.Instance | BindingFlags.Public)
                    : null;
            }

            private static MethodInfo GetNavigationMethod(string name, params Type[] parameterTypes)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.NonPublic,
                        null,
                        parameterTypes,
                        null)
                    : null;
            }

            private static MethodInfo GetPublicMethod(string name, params Type[] parameterTypes)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.Public,
                        null,
                        parameterTypes,
                        null)
                    : null;
            }

            private static MethodInfo GetNonPublicMethod(string name)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.NonPublic,
                        null,
                        Type.EmptyTypes,
                        null)
                    : null;
            }
        }

        private static class TmpInputReflection
        {
            private static readonly Type CachedInputType = FindInputType();

            public static readonly PropertyInfo TextProperty = GetProperty("text");
            public static readonly PropertyInfo ReadOnlyProperty = GetProperty("readOnly");
            public static readonly PropertyInfo IsFocusedProperty = GetProperty("isFocused");
            public static readonly MethodInfo IsInteractableMethod = GetPublicMethod("IsInteractable");
            public static readonly PropertyInfo CharacterLimitProperty = GetProperty("characterLimit");
            public static readonly PropertyInfo OnValidateProperty = GetProperty("onValidateInput");
            public static readonly PropertyInfo ValidationProperty = GetProperty("characterValidation");
            public static readonly MethodInfo ValidateMethod = GetNavigationMethod("Validate", typeof(string), typeof(int), typeof(char));
            public static readonly PropertyInfo ValidatorProperty = GetProperty("inputValidator");
            public static readonly MethodInfo CustomValidateMethod = ValidatorProperty?.PropertyType.GetMethod(
                "Validate", new[] { typeof(string).MakeByRefType(), typeof(int).MakeByRefType(), typeof(char) });
            public static readonly PropertyInfo LineTypeProperty = GetProperty("lineType");
            public static readonly PropertyInfo InputTypeProperty = GetProperty("inputType");
            public static readonly PropertyInfo TextComponentProperty = GetProperty("textComponent");
            public static readonly PropertyInfo TmpFontProperty = TextComponentProperty?.PropertyType.GetProperty("font", BindingFlags.Instance | BindingFlags.Public);
            public static readonly PropertyInfo TmpCanvasProperty = TextComponentProperty?.PropertyType.GetProperty("canvas", BindingFlags.Instance | BindingFlags.Public);
            public static readonly PropertyInfo TmpTextInfoProperty = TextComponentProperty?.PropertyType.GetProperty("textInfo", BindingFlags.Instance | BindingFlags.Public);
            public static readonly MethodInfo TmpForceMeshUpdateMethod = TextComponentProperty?.PropertyType.GetMethod(
                "ForceMeshUpdate",
                BindingFlags.Instance | BindingFlags.Public,
                null,
                new[] { typeof(bool), typeof(bool) },
                null);
            public static readonly FieldInfo TmpCharacterCountField = TmpTextInfoProperty?.PropertyType.GetField("characterCount", BindingFlags.Instance | BindingFlags.Public);
            public static readonly FieldInfo TmpLineCountField = TmpTextInfoProperty?.PropertyType.GetField("lineCount", BindingFlags.Instance | BindingFlags.Public);
            public static readonly FieldInfo CaretPositionDirtyField = CachedInputType?.GetField("m_IsCaretPositionDirty", BindingFlags.Instance | BindingFlags.NonPublic);
            public static readonly PropertyInfo InternalCaretProperty = CachedInputType?.GetProperty("caretPositionInternal", BindingFlags.Instance | BindingFlags.NonPublic);
            public static readonly PropertyInfo InternalCaretSelectProperty = CachedInputType?.GetProperty("caretSelectPositionInternal", BindingFlags.Instance | BindingFlags.NonPublic);
            public static readonly MethodInfo GetCaretPositionFromStringIndexMethod = GetNavigationMethod("GetCaretPositionFromStringIndex", typeof(int));
            public static readonly PropertyInfo AnchorProperty = GetFirstProperty(
                "selectionStringAnchorPosition",
                "selectionAnchorPosition");
            public static readonly PropertyInfo FocusProperty = GetFirstProperty(
                "selectionStringFocusPosition",
                "selectionFocusPosition");
            public static readonly PropertyInfo CaretWidthProperty = GetProperty("caretWidth");
            public static readonly MethodInfo MoveLeftMethod = GetNavigationMethod("MoveLeft", typeof(bool), typeof(bool));
            public static readonly MethodInfo MoveRightMethod = GetNavigationMethod("MoveRight", typeof(bool), typeof(bool));
            public static readonly MethodInfo MoveUpMethod = GetNavigationMethod("MoveUp", typeof(bool));
            public static readonly MethodInfo MoveDownMethod = GetNavigationMethod("MoveDown", typeof(bool));
            public static readonly MethodInfo MoveToStartOfLineMethod = GetPublicMethod("MoveToStartOfLine", typeof(bool), typeof(bool));
            public static readonly MethodInfo MoveToEndOfLineMethod = GetPublicMethod("MoveToEndOfLine", typeof(bool), typeof(bool));
            public static readonly MethodInfo ForceLabelUpdateMethod = GetPublicMethod("ForceLabelUpdate");
            public static readonly MethodInfo ProcessEventMethod = GetPublicMethod("ProcessEvent", typeof(Event));
            public static readonly MethodInfo SendOnSubmitMethod = GetNonPublicMethod("SendOnSubmit");
#if UNITY_EDITOR
            public static readonly FieldInfo TextField = CachedInputType?.GetField("m_Text", BindingFlags.Instance | BindingFlags.NonPublic);
#endif
            public static readonly MethodInfo SetTextWithoutNotifyMethod = GetPublicMethod("SetTextWithoutNotify", typeof(string));
            public static readonly MethodInfo SendOnValueChangedMethod = GetNonPublicMethod("SendOnValueChanged");
            public static readonly MethodInfo DeactivateInputFieldMethod = GetPublicMethod(
                "DeactivateInputField",
                typeof(bool));

            public static Type InputType
            {
                get { return CachedInputType; }
            }

            public static bool HasRequiredApi
            {
                get
                {
                    return CachedInputType != null && TextProperty != null && ReadOnlyProperty != null &&
                           IsFocusedProperty != null && IsInteractableMethod != null && LineTypeProperty != null &&
                           AnchorProperty != null && FocusProperty != null;
                }
            }

            public static bool IsTmpInput(Component component)
            {
                return component != null && CachedInputType != null && CachedInputType.IsInstanceOfType(component);
            }

            public static object GetValue(Component component, PropertyInfo property)
            {
                return component != null && property != null ? property.GetValue(component, null) : null;
            }

            public static string GetString(Component component, PropertyInfo property)
            {
                return GetValue(component, property) as string;
            }

            public static int GetInt(Component component, PropertyInfo property)
            {
                object value = GetValue(component, property);
                return value is int ? (int)value : 0;
            }

            public static bool GetBool(Component component, PropertyInfo property, bool fallback)
            {
                object value = GetValue(component, property);
                return value is bool ? (bool)value : fallback;
            }

            public static void SetValue(Component component, PropertyInfo property, object value)
            {
                if (component != null && property != null && property.CanWrite)
                {
                    property.SetValue(component, value, null);
                }
            }

            private static Type FindInputType()
            {
                return FindType("TMPro.TMP_InputField", "Unity.TextMeshPro");
            }

            private static PropertyInfo GetProperty(string name)
            {
                return CachedInputType != null
                    ? CachedInputType.GetProperty(name, BindingFlags.Instance | BindingFlags.Public)
                    : null;
            }

            private static PropertyInfo GetFirstProperty(string firstName, string secondName)
            {
                PropertyInfo property = GetProperty(firstName);
                return property ?? GetProperty(secondName);
            }

            private static MethodInfo GetNavigationMethod(string name, params Type[] parameterTypes)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.NonPublic,
                        null,
                        parameterTypes,
                        null)
                    : null;
            }

            private static MethodInfo GetPublicMethod(string name, params Type[] parameterTypes)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.Public,
                        null,
                        parameterTypes,
                        null)
                    : null;
            }

            private static MethodInfo GetNonPublicMethod(string name)
            {
                return CachedInputType != null
                    ? CachedInputType.GetMethod(
                        name,
                        BindingFlags.Instance | BindingFlags.NonPublic,
                        null,
                        Type.EmptyTypes,
                        null)
                    : null;
            }
        }

        private static Type FindType(string fullName, string assemblyName)
        {
            Type type = Type.GetType(fullName + ", " + assemblyName, false);
            if (type != null)
            {
                return type;
            }

            Assembly[] assemblies = AppDomain.CurrentDomain.GetAssemblies();
            for (int i = 0; i < assemblies.Length; i++)
            {
                type = assemblies[i].GetType(fullName, false);
                if (type != null)
                {
                    return type;
                }
            }

            return null;
        }
    }

    internal sealed class WebGLInputRuntimeDriver : MonoBehaviour
    {
        private void Update()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            WebGLClipboardPasteBridge.UpdateBrowserTextInput();
#endif
        }

        private void OnDestroy()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            WebGLClipboardPasteBridge.ShutdownBrowserTextInput();
#endif
        }
    }

    [DefaultExecutionOrder(32000)]
    internal sealed class WebGLPointerReleaseRuntimeDriver : MonoBehaviour
    {
        private void LateUpdate()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            WebGLClipboardPasteBridge.StabilizePendingBrowserPointerDownAnchor();
            WebGLClipboardPasteBridge.RecoverPendingBrowserPointerRelease();
#endif
        }
    }
}
