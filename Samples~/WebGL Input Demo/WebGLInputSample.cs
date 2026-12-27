using TMPro;
using UnityEngine;
using UnityEngine.UI;

namespace Yvsim.WebGLInput.Samples
{
    public sealed class WebGLInputSample : MonoBehaviour
    {
        [Tooltip("同时开关两列输入框，保留已经输入的文字。")]
        public GameObject panel;
        [Tooltip("输入面板关闭时显示的提示。")]
        public GameObject closedHint;
        [Tooltip("显示打开面板或关闭面板的按钮文字。")]
        public Text toggleLabel;
        [Tooltip("根据当前全屏状态显示进入或退出全屏。")]
        public Text fullscreenLabel;
        [Tooltip("显示面板重开次数、焦点、文本长度及选区，不显示输入内容。")]
        public Text status;
        [Tooltip("左列的四个原生 uGUI 输入框，按界面顺序排列。")]
        public InputField[] legacy;
        [Tooltip("右列的四个 TMP 输入框，按界面顺序排列。")]
        public TMP_InputField[] advanced;

        [Tooltip("可选。运行时统一替换左侧输入文字的字体。测试中文时指定包含中文字形的动态字体。")]
        public Font uguiFont;
        [Tooltip("可选。运行时统一替换右侧输入文字的字体和材质。测试中文时指定包含中文字形的 TMP 字体资源。")]
        public TMP_FontAsset tmpFont;

        void Awake()
        {
            if (uguiFont)
                foreach (var field in legacy) field.textComponent.font = uguiFont;
            if (tmpFont)
                foreach (var field in advanced)
                {
                    field.fontAsset = tmpFont;
                    field.textComponent.fontSharedMaterial = tmpFont.material;
                }
        }

        int cycles;
        int lastCycles = -1, lastLength, lastAnchor, lastFocus;
        Component lastField;

        public void TogglePanel()
        {
            bool show = !panel.activeSelf;
            panel.SetActive(show);
            closedHint.SetActive(!show);
            if (show) cycles++;
            toggleLabel.text = show ? "Hide fields" : "Show fields";
        }

        public void ClearText()
        {
            foreach (var field in legacy) field.text = "";
            foreach (var field in advanced) field.text = "";
        }

        public void ToggleFullscreen()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            Screen.fullScreen = !Screen.fullScreen;
#else
            status.text = "Build for WebGL to test fullscreen in a desktop browser.";
#endif
        }

        void LateUpdate()
        {
            string label = Screen.fullScreen ? "Exit fullscreen" : "Fullscreen";
            if (fullscreenLabel.text != label) fullscreenLabel.text = label;

            foreach (var field in legacy)
                if (field.isFocused)
                {
                    Show(field, field.text.Length, field.selectionAnchorPosition, field.selectionFocusPosition);
                    return;
                }
            foreach (var field in advanced)
                if (field.isFocused)
                {
                    Show(field, field.text.Length, field.selectionStringAnchorPosition, field.selectionStringFocusPosition);
                    return;
                }
            Show(null, 0, 0, 0);
        }

        void Show(Component field, int length, int anchor, int focus)
        {
            if (lastField == field && lastCycles == cycles && lastLength == length &&
                lastAnchor == anchor && lastFocus == focus) return;

            lastField = field;
            lastCycles = cycles;
            lastLength = length;
            lastAnchor = anchor;
            lastFocus = focus;
            string info = field
                ? $"{field.name}     Length {length}     Caret {focus}     Selected {Mathf.Abs(focus - anchor)}"
                : "Click a field to begin";
            status.text = $"Reopened {cycles}     |     {info}";
        }
    }
}
