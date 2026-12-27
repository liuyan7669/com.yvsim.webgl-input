using Yvsim.WebGLInput;
using NUnit.Framework;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using TMPro;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

public sealed class WebGLInputTextEditingTests
{
    [TestCase(true, true)]
    [TestCase(true, false)]
    [TestCase(false, true)]
    [TestCase(false, false)]
    public void Clipboard_UsesNearestInputAcrossNestedTypes(bool legacyChild, bool selectGraphic)
    {
        List<EventSystem> previous = CaptureEventSystems();
        var events = new GameObject("EventSystem", typeof(EventSystem));
        Component parent = CreateEditingInput(!legacyChild, "OUTER", 0);
        Component child = CreateEditingInput(legacyChild, "[123]", 0);
        try
        {
            child.transform.SetParent(parent.transform, false);
            var system = events.GetComponent<EventSystem>();
            MakeCurrentEventSystem(system);
            system.SetSelectedGameObject(selectGraphic ? child.transform.GetChild(0).gameObject : child.gameObject);
            SetFocused(child);
            Assert.That(ApplyOwnedBrowserText(child, "[123]", 4, 1), Is.True);
            Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(out string copied), Is.True);
            Assert.That(copied, Is.EqualTo("123"));
            Assert.That(WebGLClipboardPasteBridge.TryPasteIntoFocusedInput("X"), Is.True);
            AssertInputState(child, "[X]", 2, 2);
            Assert.That(parent.GetType().GetProperty("text").GetValue(parent, null), Is.EqualTo("OUTER"));
        }
        finally
        {
            Object.DestroyImmediate(child.gameObject);
            Object.DestroyImmediate(parent.gameObject);
            Object.DestroyImmediate(events);
            RestoreEventSystems(previous);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserHistory_UpdatesTheUnfocusedOwnerWithoutChangingTheFocusedControl(bool legacyOwner)
    {
        GameObject legacyObject = CreateLegacyInput(out InputField legacy);
        GameObject tmpObject = CreateTmpInput(out TMP_InputField tmp);
        try
        {
            Component owner = legacyOwner ? (Component)legacy : tmp;
            Component focused = legacyOwner ? (Component)tmp : legacy;
            owner.GetType().GetProperty("text").SetValue(owner, "乙222", null);
            focused.GetType().GetProperty("text").SetValue(focused, "甲111", null);
            SetFocused(focused);
            Assert.That(ApplyOwnedBrowserText(owner, "乙22", 3, 3), Is.True);
            Assert.That(owner.GetType().GetProperty("text").GetValue(owner, null), Is.EqualTo("乙22"));
            Assert.That(focused.GetType().GetProperty("text").GetValue(focused, null), Is.EqualTo("甲111"));
            Assert.That(focused.GetType().GetProperty("isFocused").GetValue(focused, null), Is.True);
            Assert.That(owner.GetType().GetProperty("isFocused").GetValue(owner, null), Is.False);
        }
        finally
        {
            Object.DestroyImmediate(legacyObject);
            Object.DestroyImmediate(tmpObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserHistory_RejectsReadOnlyAndDestroyedOwners(bool legacyOwner)
    {
        GameObject gameObject;
        Component owner;
        if (legacyOwner)
        {
            gameObject = CreateLegacyInput(out InputField input);
            owner = input;
        }
        else
        {
            gameObject = CreateTmpInput(out TMP_InputField input);
            owner = input;
        }
        try
        {
            owner.GetType().GetProperty("text").SetValue(owner, "保持原文", null);
            owner.GetType().GetProperty("readOnly").SetValue(owner, true, null);
            Assert.That(ApplyOwnedBrowserText(owner, "不应写入", 0, 0), Is.False);
            Assert.That(owner.GetType().GetProperty("text").GetValue(owner, null), Is.EqualTo("保持原文"));
            Object.DestroyImmediate(gameObject);
            Assert.That(ApplyOwnedBrowserText(owner, "不应写入", 0, 0), Is.False);
        }
        finally
        {
            if (gameObject != null) Object.DestroyImmediate(gameObject);
        }
    }

    private static bool ApplyOwnedBrowserText(Component owner, string text, int anchor, int focus,
        bool authoritative = true)
    {
        MethodInfo method = typeof(WebGLClipboardPasteBridge).GetMethod(
            "TryApplyBrowserTextInputToComponent", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(null, new object[] { owner, text, anchor, focus, authoritative });
    }

    private static Component CreateEditingInput(bool legacy, string text = "", int limit = 0)
    {
        if (legacy)
        {
            CreateLegacyInput(out InputField input);
            input.text = text;
            input.characterLimit = limit;
            return input;
        }
        CreateTmpInput(out TMP_InputField tmp);
        tmp.text = text;
        tmp.characterLimit = limit;
        return tmp;
    }

    private static void AssertInputState(Component input, string text, int anchor, int focus)
    {
        if (input is InputField legacy)
        {
            Assert.That(legacy.text, Is.EqualTo(text));
            Assert.That(legacy.selectionAnchorPosition, Is.EqualTo(anchor));
            Assert.That(legacy.selectionFocusPosition, Is.EqualTo(focus));
            return;
        }
        var tmp = (TMP_InputField)input;
        Assert.That(tmp.text, Is.EqualTo(text));
        Assert.That(tmp.selectionStringAnchorPosition, Is.EqualTo(anchor));
        Assert.That(tmp.selectionStringFocusPosition, Is.EqualTo(focus));
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_IntegerValidationRejectsLettersAndMisplacedSignsBeforeLimiting(bool legacy)
    {
        Component input = CreateEditingInput(legacy, "", 3);
        try
        {
            if (legacy) ((InputField)input).contentType = InputField.ContentType.IntegerNumber;
            else ((TMP_InputField)input).contentType = TMP_InputField.ContentType.IntegerNumber;
            Assert.That(ApplyOwnedBrowserText(input, "12a-45", 6, 6), Is.True);
            AssertInputState(input, "124", 3, 3);
            Assert.That(ApplyOwnedBrowserText(input, "124", 2, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "1字4", 2, 2), Is.True);
            AssertInputState(input, "124", 2, 1);
            Assert.That(ApplyOwnedBrowserText(input, "14", 1, 1), Is.True);
            AssertInputState(input, "14", 1, 1);
        }
        finally
        {
            Object.DestroyImmediate(input.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_CharacterLimitProtectsSuffixAndRejectsPartialEmoji(bool legacy)
    {
        Component input = CreateEditingInput(legacy, "abcd", 4);
        try
        {
            Assert.That(ApplyOwnedBrowserText(input, "abcd", 1, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "aXbcd", 2, 2), Is.True);
            AssertInputState(input, "abcd", 1, 1);
            Assert.That(ApplyOwnedBrowserText(input, "abcd", 2, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "a😀cd", 3, 3), Is.True);
            AssertInputState(input, "abcd", 2, 1);
            Assert.That(ApplyOwnedBrowserText(input, "abcd", 3, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "a😀尾d", 4, 4), Is.True);
            AssertInputState(input, "a😀d", 3, 3);
            Assert.That(ApplyOwnedBrowserText(input, "a😁d", 3, 3), Is.True);
            AssertInputState(input, "a😁d", 3, 3);
        }
        finally
        {
            Object.DestroyImmediate(input.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_ValidatesOnlyReplacementAndRaisesOneChange(bool legacy)
    {
        Component input = CreateEditingInput(legacy, "aQz");
        try
        {
            var calls = new List<string>();
            var changes = new List<string>();
            char Validate(string value, int index, char ch)
            {
                calls.Add(value + "/" + index + "/" + ch);
                return ch == '#' ? '\0' : char.ToUpperInvariant(ch);
            }
            if (legacy)
            {
                ((InputField)input).onValidateInput = Validate;
                ((InputField)input).onValueChanged.AddListener(changes.Add);
            }
            else
            {
                ((TMP_InputField)input).onValidateInput = Validate;
                ((TMP_InputField)input).onValueChanged.AddListener(changes.Add);
            }
            Assert.That(ApplyOwnedBrowserText(input, "aQz", 2, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "ab#cz", 4, 4), Is.True);
            AssertInputState(input, "aBCz", 3, 3);
            Assert.That(calls, Is.EqualTo(new[] { "az/1/b", "aBz/2/#", "aBz/2/c" }));
            Assert.That(changes, Is.EqualTo(new[] { "aBCz" }));
        }
        finally
        {
            Object.DestroyImmediate(input.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_MapsBackwardSelectionAndIgnoresStalePointerSelection(bool legacy)
    {
        Component input = CreateEditingInput(legacy, "az");
        try
        {
            Assert.That(ApplyOwnedBrowserText(input, "a\r\n中\t文z", 7, 3), Is.True);
            AssertInputState(input, "a中文z", 4, 1);
            Assert.That(ApplyOwnedBrowserText(input, "a中文z", 0, 0, false), Is.True);
            AssertInputState(input, "a中文z", 4, 1);
        }
        finally
        {
            Object.DestroyImmediate(input.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_DisabledControlBlocksInputAndHistoryButStillAllowsExplicitPaste(bool legacy)
    {
        Component input = CreateEditingInput(legacy, "A");
        var parent = new GameObject("Group", typeof(RectTransform), typeof(CanvasGroup));
        try
        {
            input.transform.SetParent(parent.transform, false);
            var selectable = (Selectable)input;
            parent.GetComponent<CanvasGroup>().interactable = false;
            Assert.That(selectable.interactable, Is.True);
            Assert.That(selectable.IsInteractable(), Is.False);
            Assert.That(ApplyOwnedBrowserText(input, "B", 1, 1), Is.False);
            parent.GetComponent<CanvasGroup>().interactable = true;
            selectable.interactable = false;
            Assert.That(ApplyOwnedBrowserText(input, "B", 1, 1), Is.False);
            selectable.interactable = true;
            selectable.enabled = false;
            Assert.That(ApplyOwnedBrowserText(input, "B", 1, 1), Is.False);
            input.gameObject.SetActive(false);
            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(input, "Z"), Is.True);
            AssertInputState(input, "ZA", 1, 1);
        }
        finally
        {
            Object.DestroyImmediate(parent);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void FocusedPaste_RespectsValidationAndLimitWithoutErasingSelectionForEmptyText(bool legacy)
    {
        List<EventSystem> previous = CaptureEventSystems();
        var eventObject = new GameObject("EventSystem", typeof(EventSystem));
        Component input = CreateEditingInput(legacy, "123", 4);
        try
        {
            var system = eventObject.GetComponent<EventSystem>();
            MakeCurrentEventSystem(system);
            system.SetSelectedGameObject(input.gameObject);
            SetFocused(input);
            if (legacy) ((InputField)input).characterValidation = InputField.CharacterValidation.Integer;
            else ((TMP_InputField)input).characterValidation = TMP_InputField.CharacterValidation.Integer;
            Assert.That(ApplyOwnedBrowserText(input, "123", 2, 1), Is.True);
            Assert.That(WebGLClipboardPasteBridge.TryPasteIntoFocusedInput(""), Is.False);
            AssertInputState(input, "123", 2, 1);
            Assert.That(WebGLClipboardPasteBridge.TryPasteIntoFocusedInput("abc"), Is.True);
            AssertInputState(input, "123", 2, 1);
            Assert.That(WebGLClipboardPasteBridge.TryPasteIntoFocusedInput("4a56"), Is.True);
            AssertInputState(input, "1453", 3, 3);
        }
        finally
        {
            Object.DestroyImmediate(input.gameObject);
            Object.DestroyImmediate(eventObject);
            RestoreEventSystems(previous);
        }
    }

    [Test]
    public void LegacyInput_MovementCopyAndPasteDoNotSplitEmoji()
    {
        GameObject gameObject = CreateLegacyInput(out InputField input);
        try
        {
            input.text = "A😀B";
            input.caretPosition = 3;
            Assert.That(MoveCaret(input, true, 0), Is.True);
            AssertInputState(input, "A😀B", 1, 1);
            Assert.That(MoveCaret(input, true, 1), Is.True);
            AssertInputState(input, "A😀B", 3, 3);
            input.selectionAnchorPosition = 2;
            Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string result), Is.True);
            Assert.That(result, Is.EqualTo("😀"));
            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(input, "中"), Is.True);
            AssertInputState(input, "A中B", 2, 2);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void Validation_AdoptsLimitChangedByCallbackWithoutSplittingText(bool legacy)
    {
        Component field = CreateEditingInput(legacy);
        try
        {
            if (legacy)
            {
                var input = (InputField)field;
                input.onValidateInput = (_, __, ch) => { input.characterLimit = 2; return ch; };
            }
            else
            {
                var input = (TMP_InputField)field;
                input.onValidateInput = (_, __, ch) => { input.characterLimit = 2; return ch; };
            }
            Assert.That(ApplyOwnedBrowserText(field, "1😀2", 4, 4), Is.True);
            AssertInputState(field, "1", 1, 1);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void Validation_AdoptsSingleLineChangedByCallback(bool legacy)
    {
        Component field = CreateEditingInput(legacy);
        try
        {
            if (legacy)
            {
                var input = (InputField)field;
                input.lineType = InputField.LineType.MultiLineNewline;
                input.onValidateInput = (_, __, ch) => { input.lineType = InputField.LineType.SingleLine; return ch; };
            }
            else
            {
                var input = (TMP_InputField)field;
                input.lineType = TMP_InputField.LineType.MultiLineNewline;
                input.onValidateInput = (_, __, ch) => { input.lineType = TMP_InputField.LineType.SingleLine; return ch; };
            }
            Assert.That(ApplyOwnedBrowserText(field, "\nA\tB", 4, 4), Is.True);
            AssertInputState(field, "AB", 2, 2);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true, false)]
    [TestCase(true, true)]
    [TestCase(false, false)]
    [TestCase(false, true)]
    public void NumericEdit_ReverseSelectionBeforeRemainingMinus(bool legacy, bool decimalMode)
    {
        Component field = CreateEditingInput(legacy, "a-9");
        try
        {
            if (legacy) ((InputField)field).characterValidation = decimalMode
                ? InputField.CharacterValidation.Decimal : InputField.CharacterValidation.Integer;
            else ((TMP_InputField)field).characterValidation = decimalMode
                ? TMP_InputField.CharacterValidation.Decimal : TMP_InputField.CharacterValidation.Integer;
            Assert.That(ApplyOwnedBrowserText(field, "a-9", 1, 0), Is.True);
            Assert.That(ApplyOwnedBrowserText(field, "-29-9", 3, 3), Is.True);
            AssertInputState(field, "a-9", 1, 0);
            // 选区真正包含负号时，仍然可以替换它。
            Assert.That(ApplyOwnedBrowserText(field, "a-9", 2, 0), Is.True);
            Assert.That(ApplyOwnedBrowserText(field, "89", 1, 1), Is.True);
            AssertInputState(field, "89", 1, 1);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [Test]
    public void LegacyForcedPaste_SkipsValidationThatWouldSplitEmoji()
    {
        var field = (InputField)CreateEditingInput(true, "AxxB", 4);
        try
        {
            field.selectionAnchorPosition = 3;
            field.selectionFocusPosition = 1;
            int changes = 0;
            field.onValueChanged.AddListener(_ => changes++);
            field.onValidateInput = (_, __, c) => char.IsLowSurrogate(c) ? '\0' : c;
            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(field, "😀"), Is.True);
            AssertInputState(field, "A😀B", 3, 3);
            Assert.That(changes, Is.EqualTo(1));
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true, true)]
    [TestCase(true, false)]
    [TestCase(false, true)]
    [TestCase(false, false)]
    public void FocusedPaste_AbortsIfValidatorChangesOwnerOrReplacesItself(bool legacy, bool switchOwner)
    {
        List<EventSystem> previous = CaptureEventSystems();
        var eventObject = new GameObject("EventSystem", typeof(EventSystem));
        Component field = CreateEditingInput(legacy, "42");
        Component other = CreateEditingInput(!legacy, "other");
        try
        {
            var system = eventObject.GetComponent<EventSystem>();
            MakeCurrentEventSystem(system);
            system.SetSelectedGameObject(field.gameObject);
            SetFocused(field);
            Assert.That(ApplyOwnedBrowserText(field, "42", 2, 0), Is.True);
            int calls = 0;
            char Filter(string text, int position, char c)
            {
                calls++;
                if (switchOwner)
                {
                    system.SetSelectedGameObject(other.gameObject);
                }
                else if (legacy)
                {
                    var input = (InputField)field;
                    input.onValidateInput = null;
                    input.characterValidation = InputField.CharacterValidation.Integer;
                }
                else
                {
                    var input = (TMP_InputField)field;
                    input.onValidateInput = null;
                    input.characterValidation = TMP_InputField.CharacterValidation.Integer;
                }
                return c;
            }
            if (legacy) ((InputField)field).onValidateInput = Filter;
            else ((TMP_InputField)field).onValidateInput = Filter;
            Assert.That(WebGLClipboardPasteBridge.TryPasteIntoFocusedInput("1ab"), Is.False);
            Assert.That(calls, Is.EqualTo(1));
            Assert.That(field.GetType().GetProperty("text").GetValue(field), Is.EqualTo("42"));
            Assert.That(other.GetType().GetProperty("text").GetValue(other), Is.EqualTo("other"));
            Assert.That(system.currentSelectedGameObject, Is.EqualTo(switchOwner ? other.gameObject : field.gameObject));
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
            Object.DestroyImmediate(other.gameObject);
            Object.DestroyImmediate(eventObject);
            RestoreEventSystems(previous);
        }
    }

    [Test]
    public void LegacyForcedPaste_AfterLoweringLimitRejectsDeletionThatWouldSplitSuffix()
    {
        var field = (InputField)CreateEditingInput(true, "AB😀C", 2);
        try
        {
            field.selectionAnchorPosition = 0;
            field.selectionFocusPosition = 1;
            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(field, ""), Is.False);
            AssertInputState(field, "AB😀C", 0, 1);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true,  2, 2, 1, 1)]
    [TestCase(false, 2, 2, 1, 1)]
    [TestCase(true,  2, 0, 3, 0)]
    [TestCase(false, 2, 0, 3, 0)]
    [TestCase(true,  0, 2, 0, 3)]
    [TestCase(false, 0, 2, 0, 3)]
    public void RejectedInput_RepairsOnlySplitSurrogateEndpoints(bool legacy, int a, int b, int expectedA, int expectedB)
    {
        Component field = CreateEditingInput(legacy, "X😀Y");
        try
        {
            if (legacy)
            {
                var input = (InputField)field;
                input.selectionAnchorPosition = a;
                input.selectionFocusPosition = b;
                input.onValidateInput = (_, __, ___) => '\0';
            }
            else
            {
                var input = (TMP_InputField)field;
                input.selectionStringAnchorPosition = a;
                input.selectionStringFocusPosition = b;
                input.onValidateInput = (_, __, ___) => '\0';
            }
            string candidate = a == b ? "X#😀Y" : "#Y";
            int caret = a == b ? 2 : 1;
            Assert.That(ApplyOwnedBrowserText(field, candidate, caret, caret), Is.True);
            AssertInputState(field, "X😀Y", expectedA, expectedB);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_ValidatorCannotSplitEmojiOrAddLineBreaks(bool legacy)
    {
        Component field = CreateEditingInput(legacy, "", 1);
        try
        {
            char Filter(string value, int pos, char c) => c == '!' ? '\n' : c;
            if (legacy) ((InputField)field).onValidateInput = Filter;
            else ((TMP_InputField)field).onValidateInput = Filter;
            Assert.That(ApplyOwnedBrowserText(field, "😀A", 3, 3), Is.True);
            AssertInputState(field, "", 0, 0);
            Assert.That(ApplyOwnedBrowserText(field, "!x", 2, 2), Is.True);
            AssertInputState(field, "x", 1, 1);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_ListenerSeesNewSelectionAndCanMoveIt(bool legacy)
    {
        Component field = CreateEditingInput(legacy, "a");
        try
        {
            Assert.That(ApplyOwnedBrowserText(field, "a", 1, 1), Is.True);
            int seen = -1;
            if (legacy)
            {
                var input = (InputField)field;
                input.onValueChanged.AddListener(_ => {
                    seen = input.selectionFocusPosition;
                    input.caretPosition = 0;
                });
            }
            else
            {
                var input = (TMP_InputField)field;
                input.onValueChanged.AddListener(_ => {
                    seen = input.selectionStringFocusPosition;
                    input.selectionStringAnchorPosition = input.selectionStringFocusPosition = 0;
                });
            }
            Assert.That(ApplyOwnedBrowserText(field, "ab", 2, 2), Is.True);
            Assert.That(seen, Is.EqualTo(2));
            AssertInputState(field, "ab", 0, 0);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_ValidationStopsWhenCallbackDisablesField(bool legacy)
    {
        Component field = CreateEditingInput(legacy, "a");
        try
        {
            int calls = 0;
            char Filter(string value, int pos, char c)
            {
                calls++;
                ((Selectable)field).interactable = false;
                return c;
            }
            if (legacy) ((InputField)field).onValidateInput = Filter;
            else ((TMP_InputField)field).onValidateInput = Filter;
            Assert.That(ApplyOwnedBrowserText(field, "abcd", 4, 4), Is.False);
            Assert.That(calls, Is.EqualTo(1));
            Assert.That(field.GetType().GetProperty("text").GetValue(field, null), Is.EqualTo("a"));
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserEdit_AllOrderedSelectionsPreserveUnselectedText(bool legacy)
    {
        // 独立参考模型按 Unicode 标量枚举，只有传递给组件的选区和容量使用 UTF-16。
        Component field = CreateEditingInput(legacy);
        var limitProperty = field.GetType().GetProperty("characterLimit");
        var textProperty = field.GetType().GetProperty("text");
        var inputs = new[]
        {
            new[] { "a", "a", "a", "a" }, new[] { "甲", "😀", "乙", "😁" },
            new[] { "e", "\u0301", "中", "e" }, new[] { "1", "2", "3", "4" }
        };
        var edits = new[]
        {
            new string[0], new[] { "X" }, new[] { "a" }, new[] { "😀" },
            new[] { "😁", "X" }, new[] { "中", "😀", "文" },
            new[] { "\n", "\t" }, new[] { "\t", "2", "\n", "3" }
        };
        int count = 0;
        try
        {
            foreach (var input in inputs)
            {
                string original = string.Concat(input);
                var endpoints = new int[input.Length + 1];
                for (int i = 0; i < input.Length; i++) endpoints[i + 1] = endpoints[i] + input[i].Length;
                foreach (int limit in new[] { 0, original.Length, original.Length + 1, original.Length + 2 })
                foreach (int anchor in endpoints)
                foreach (int focus in endpoints)
                foreach (var edit in edits)
                {
                    // EditMode 中 UGUI.text 的 setter 会在截短旧光标位置之前刷新标签。
                    if (legacy) ((InputField)field).caretPosition = 0;
                    limitProperty.SetValue(field, 0);
                    textProperty.SetValue(field, original);
                    limitProperty.SetValue(field, limit);
                    Assert.That(ApplyOwnedBrowserText(field, original, anchor, focus), Is.True);
                    int left = Mathf.Min(anchor, focus);
                    string prefix = original.Substring(0, left);
                    string suffix = original.Substring(Mathf.Max(anchor, focus));
                    string accepted = "";
                    foreach (string part in edit)
                    {
                        if (part == "\n" || part == "\t") continue;
                        if (limit != 0 && prefix.Length + accepted.Length + part.Length + suffix.Length > limit) break;
                        accepted += part;
                    }
                    string replacement = string.Concat(edit);
                    int caret = left + replacement.Length;
                    Assert.That(ApplyOwnedBrowserText(field, prefix + replacement + suffix, caret, caret), Is.True);
                    if (edit.Length > 0 && accepted.Length == 0) AssertInputState(field, original, anchor, focus);
                    else AssertInputState(field, prefix + accepted + suffix, left + accepted.Length, left + accepted.Length);
                    count++;
                }
            }
            Assert.That(count, Is.EqualTo(3200));
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void Validation_RespectsSelectionMovedByBusinessCode(bool legacy)
    {
        Component field = CreateEditingInput(legacy, "1234");
        try
        {
            int calls = 0;
            char Filter(string text, int index, char c)
            {
                calls++;
                if (legacy) ((InputField)field).caretPosition = 4;
                else ((TMP_InputField)field).stringPosition = 4;
                return c;
            }
            if (legacy) ((InputField)field).onValidateInput = Filter;
            else ((TMP_InputField)field).onValidateInput = Filter;
            Assert.That(ApplyOwnedBrowserText(field, "1234", 3, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(field, "1894", 3, 3), Is.False);
            Assert.That(calls, Is.EqualTo(1));
            AssertInputState(field, "1234", 4, 4);
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void ForcedPaste_ListenerSeesUpdatedCaretAndKeepsSelection(bool legacy)
    {
        Component field = CreateEditingInput(legacy, "1234");
        try
        {
            int changes = 0;
            void Changed(string value)
            {
                changes++;
                AssertInputState(field, "1x4", 2, 2);
                if (legacy)
                {
                    ((InputField)field).selectionAnchorPosition = 3;
                    ((InputField)field).selectionFocusPosition = 0;
                }
                else
                {
                    ((TMP_InputField)field).selectionStringAnchorPosition = 3;
                    ((TMP_InputField)field).selectionStringFocusPosition = 0;
                }
            }
            if (legacy) ((InputField)field).onValueChanged.AddListener(Changed);
            else ((TMP_InputField)field).onValueChanged.AddListener(Changed);
            Assert.That(ApplyOwnedBrowserText(field, "1234", 3, 1), Is.True);
            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(field, "x"), Is.True);
            AssertInputState(field, "1x4", 3, 0);
            Assert.That(changes, Is.EqualTo(1));
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
        }
    }

    [TestCase(4, 1, "1934")]
    [TestCase(3, 2, "194")]
    public void TmpValidator_CanOverwriteAtCapacity(int limit, int replaced, string expected)
    {
        GameObject go = CreateTmpInput(out TMP_InputField input);
        var validator = ScriptableObject.CreateInstance<WebGLTestInputValidator>();
        try
        {
            input.text = "1234";
            input.characterLimit = limit;
            validator.ReplaceCount = replaced;
            input.inputValidator = validator;
            input.characterValidation = TMP_InputField.CharacterValidation.CustomValidator;
            Assert.That(ApplyOwnedBrowserText(input, "1234", 1, 1), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "19234", 2, 2), Is.True);
            AssertInputState(input, expected, 2, 2);
        }
        finally
        {
            Object.DestroyImmediate(go);
            Object.DestroyImmediate(validator);
        }
    }

    [Test]
    public void TmpInput_CustomValidatorCommitsRefTextAndCaretOnlyWhenAccepted()
    {
        GameObject gameObject = CreateTmpInput(out TMP_InputField input);
        var validator = ScriptableObject.CreateInstance<WebGLTestInputValidator>();
        try
        {
            input.text = "aQz";
            input.characterLimit = 4;
            input.inputValidator = validator;
            input.characterValidation = TMP_InputField.CharacterValidation.CustomValidator;
            Assert.That(ApplyOwnedBrowserText(input, "aQz", 1, 2), Is.True);
            Assert.That(ApplyOwnedBrowserText(input, "a!z", 2, 2), Is.True);
            AssertInputState(input, "aQz", 1, 2);
            Assert.That(ApplyOwnedBrowserText(input, "aBz", 2, 2), Is.True);
            AssertInputState(input, "a-Bz", 3, 3);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
            Object.DestroyImmediate(validator);
        }
    }

    [Test]
    public void TmpInput_PasteReplacesSelectionAndPreservesUnicode()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();
            input.lineType = TMP_InputField.LineType.MultiLineNewline;
            input.text = "A中文Z";
            input.selectionStringAnchorPosition = 1;
            input.selectionStringFocusPosition = 3;

            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(input, "😀&\n第二行"), Is.True);
            Assert.That(input.text, Is.EqualTo("A😀&\n第二行Z"));
            Assert.That(input.selectionStringAnchorPosition, Is.EqualTo(8));
            Assert.That(input.selectionStringFocusPosition, Is.EqualTo(8));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void TmpInput_SingleLinePasteRemovesLineBreaks()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();
            input.lineType = TMP_InputField.LineType.SingleLine;
            input.text = string.Empty;

            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(input, "第一行\r\n第二行\n第三行"), Is.True);
            Assert.That(input.text, Is.EqualTo("第一行第二行第三行"));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void TmpInput_CopyReturnsExactSelectedText()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();
            input.text = "前缀😀中文&符号后缀";
            input.selectionStringAnchorPosition = 2;
            input.selectionStringFocusPosition = 8;

            Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string value), Is.True);
            Assert.That(value, Is.EqualTo("😀中文&符"));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void LegacyInput_PasteAndCopyUseCurrentSelection()
    {
        GameObject gameObject = new GameObject("Legacy Input", typeof(RectTransform), typeof(InputField));
        try
        {
            InputField input = gameObject.GetComponent<InputField>();
            input.lineType = InputField.LineType.MultiLineNewline;
            input.text = "left-right";
            input.selectionAnchorPosition = 4;
            input.selectionFocusPosition = 5;

            Assert.That(WebGLClipboardPasteBridge.PasteIntoInput(input, "中文\n"), Is.True);
            Assert.That(input.text, Is.EqualTo("left中文\nright"));

            input.selectionAnchorPosition = 3;
            input.selectionFocusPosition = 8;
            Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string value), Is.True);
            Assert.That(value, Is.EqualTo("t中文\nr"));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void CopyWithoutSelectionReturnsFalse()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();
            input.text = "text";
            input.selectionStringAnchorPosition = 2;
            input.selectionStringFocusPosition = 2;

            Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string value), Is.False);
            Assert.That(value, Is.Null);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void TmpInput_FallbackNavigationPreservesLogicalLineColumn()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();
            input.lineType = TMP_InputField.LineType.MultiLineNewline;
            input.text = "12345\n12\n12345";
            input.selectionStringAnchorPosition = 4;
            input.selectionStringFocusPosition = 4;

            Assert.That(MoveCaret(input, false, 3), Is.True);
            Assert.That(input.selectionStringFocusPosition, Is.EqualTo(8));

            Assert.That(MoveCaret(input, false, 3), Is.True);
            Assert.That(input.selectionStringFocusPosition, Is.EqualTo(11));

            Assert.That(MoveCaret(input, false, 2), Is.True);
            Assert.That(input.selectionStringFocusPosition, Is.EqualTo(8));
        }
        finally
        {
            UnityEngine.Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void ActiveInput_CaretWidthIsRaisedToThreePixels()
    {
        RestoreOriginalCaretWidth();
        GameObject tmpObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        GameObject legacyObject = new GameObject("Legacy Input", typeof(RectTransform), typeof(InputField));
        try
        {
            TMP_InputField tmpInput = tmpObject.GetComponent<TMP_InputField>();
            InputField legacyInput = legacyObject.GetComponent<InputField>();
            tmpInput.caretWidth = 1;
            legacyInput.caretWidth = 2;

            // 同一时刻只有一个活动输入框，因此逐个验证抬高行为。
            EnsureVisibleCaret(tmpInput, false);
            Assert.That(tmpInput.caretWidth, Is.EqualTo(3));

            RestoreOriginalCaretWidth();
            EnsureVisibleCaret(legacyInput, true);
            Assert.That(legacyInput.caretWidth, Is.EqualTo(3));
        }
        finally
        {
            RestoreOriginalCaretWidth();
            UnityEngine.Object.DestroyImmediate(tmpObject);
            UnityEngine.Object.DestroyImmediate(legacyObject);
        }
    }

    [Test]
    public void ActiveInput_CaretWidthIsRestoredWhenSessionEndsOrSwitchesInput()
    {
        RestoreOriginalCaretWidth();
        GameObject tmpObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        GameObject legacyObject = new GameObject("Legacy Input", typeof(RectTransform), typeof(InputField));
        try
        {
            TMP_InputField tmpInput = tmpObject.GetComponent<TMP_InputField>();
            InputField legacyInput = legacyObject.GetComponent<InputField>();
            tmpInput.caretWidth = 1;
            legacyInput.caretWidth = 2;

            EnsureVisibleCaret(tmpInput, false);
            Assert.That(tmpInput.caretWidth, Is.EqualTo(3));

            // 切换到另一个输入框时先恢复上一个输入框的原值。
            EnsureVisibleCaret(legacyInput, true);
            Assert.That(tmpInput.caretWidth, Is.EqualTo(1));
            Assert.That(legacyInput.caretWidth, Is.EqualTo(3));

            RestoreOriginalCaretWidth();
            Assert.That(legacyInput.caretWidth, Is.EqualTo(2));

            // 本来就足够宽的光标既不会被改写，也不会被记录。
            tmpInput.caretWidth = 5;
            EnsureVisibleCaret(tmpInput, false);
            Assert.That(tmpInput.caretWidth, Is.EqualTo(5));
            RestoreOriginalCaretWidth();
            Assert.That(tmpInput.caretWidth, Is.EqualTo(5));
        }
        finally
        {
            RestoreOriginalCaretWidth();
            UnityEngine.Object.DestroyImmediate(tmpObject);
            UnityEngine.Object.DestroyImmediate(legacyObject);
        }
    }

    [Test]
    public void TmpInput_LineModesMapToAllUnityOptions()
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        try
        {
            TMP_InputField input = gameObject.GetComponent<TMP_InputField>();

            input.lineType = TMP_InputField.LineType.SingleLine;
            Assert.That(GetLineMode(input, false), Is.EqualTo(0));

            input.lineType = TMP_InputField.LineType.MultiLineSubmit;
            Assert.That(GetLineMode(input, false), Is.EqualTo(1));

            input.lineType = TMP_InputField.LineType.MultiLineNewline;
            Assert.That(GetLineMode(input, false), Is.EqualTo(2));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void LegacyInput_LineModesMapToAllUnityOptions()
    {
        GameObject gameObject = new GameObject("Legacy Input", typeof(RectTransform), typeof(InputField));
        try
        {
            InputField input = gameObject.GetComponent<InputField>();

            input.lineType = InputField.LineType.SingleLine;
            Assert.That(GetLineMode(input, true), Is.EqualTo(0));

            input.lineType = InputField.LineType.MultiLineSubmit;
            Assert.That(GetLineMode(input, true), Is.EqualTo(1));

            input.lineType = InputField.LineType.MultiLineNewline;
            Assert.That(GetLineMode(input, true), Is.EqualTo(2));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void TmpInput_SubmitModesMatchUnityEventOrderAndDeactivate()
    {
        AssertTmpSubmitMode(TMP_InputField.LineType.SingleLine, false);
        AssertTmpSubmitMode(TMP_InputField.LineType.MultiLineSubmit, true);
    }

    [Test]
    public void LegacyInput_SubmitModesMatchUnityEventOrderAndDeactivate()
    {
        AssertLegacySubmitMode(InputField.LineType.SingleLine, false);
        AssertLegacySubmitMode(InputField.LineType.MultiLineSubmit, true);
    }

    [Test]
    public void TmpInput_MultiLineNewlineKeepsEditingAndUsesUnityShiftEnter()
    {
        GameObject gameObject = CreateTmpInput(out TMP_InputField input);
        try
        {
            List<string> events = new List<string>();
            input.lineType = TMP_InputField.LineType.MultiLineNewline;
            input.text = "A";
            input.selectionStringAnchorPosition = 1;
            input.selectionStringFocusPosition = 1;
            input.onSubmit.AddListener(value => events.Add("submit"));
            input.onEndEdit.AddListener(value => events.Add("end"));
            SetFocused(input);

            Assert.That(ProcessEnter(input, false, false, 0, out bool finished), Is.True);
            Assert.That(finished, Is.False);
            Assert.That(input.text, Is.EqualTo("A\n"));
            Assert.That(input.isFocused, Is.True);

            Assert.That(ProcessEnter(input, false, false, 1, out finished), Is.True);
            Assert.That(finished, Is.False);
            Assert.That(input.text, Is.EqualTo("A\n\v"));
            Assert.That(input.isFocused, Is.True);
            Assert.That(events, Is.Empty);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void LegacyInput_MultiLineNewlineKeepsEditingForShiftEnter()
    {
        GameObject gameObject = CreateLegacyInput(out InputField input);
        try
        {
            List<string> events = new List<string>();
            input.lineType = InputField.LineType.MultiLineNewline;
            input.text = "A";
            input.selectionAnchorPosition = 1;
            input.selectionFocusPosition = 1;
#if UNITY_2021_1_OR_NEWER
            input.onSubmit.AddListener(value => events.Add("submit"));
#endif
            input.onEndEdit.AddListener(value => events.Add("end"));
            SetFocused(input);

            Assert.That(ProcessEnter(input, true, false, 1, out bool finished), Is.True);
            Assert.That(finished, Is.False);
            Assert.That(input.text, Is.EqualTo("A\n"));
            Assert.That(input.isFocused, Is.True);
            Assert.That(events, Is.Empty);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [Test]
    public void PointerReleaseRecovery_ClearsClickStateExactlyOnce()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = true;
            pointerData.dragging = false;
            SetLeftPointerData(inputModule, pointerData);

            PointerReleaseRecorder recorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(RecoverPointerRelease(true), Is.False);
            Assert.That(recorder.PointerUpCount, Is.Zero);

            Assert.That(RecoverPointerRelease(false), Is.True);
            Assert.That(recorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(recorder.PointerClickCount, Is.EqualTo(1));
            Assert.That(pointerData.eligibleForClick, Is.False);
            Assert.That(pointerData.pointerPress, Is.Null);
#if UNITY_2021_1_OR_NEWER
            Assert.That(pointerData.pointerClick, Is.Null);
#endif
            Assert.That(pointerData.pointerDrag, Is.Null);
            Assert.That(pointerData.dragging, Is.False);

            Assert.That(RecoverPointerRelease(false), Is.False);
            Assert.That(recorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(recorder.PointerClickCount, Is.EqualTo(1));
        }
        finally
        {
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [Test]
    public void PointerReleaseRecovery_EndsDragAndDropsWithoutClick()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        GameObject dropObject = new GameObject("Drop", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = false;
            pointerData.dragging = true;
            pointerData.pointerCurrentRaycast = new RaycastResult { gameObject = dropObject };
            SetLeftPointerData(inputModule, pointerData);

            Assert.That(RecoverPointerRelease(false), Is.True);
            PointerReleaseRecorder inputRecorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            PointerReleaseRecorder dropRecorder =
                dropObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(inputRecorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(inputRecorder.PointerClickCount, Is.Zero);
            Assert.That(inputRecorder.EndDragCount, Is.EqualTo(1));
            Assert.That(dropRecorder.DropCount, Is.EqualTo(1));
            Assert.That(pointerData.pointerDrag, Is.Null);
            Assert.That(pointerData.dragging, Is.False);
        }
        finally
        {
            Object.DestroyImmediate(dropObject);
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [Test]
    public void PointerReleaseRecovery_DraggedGestureNeverSynthesizesClick()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        GameObject dropObject = new GameObject("Drop", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            // 拖选场景：Unity 漏掉了松开边沿，此时 eligibleForClick 仍然是 true。
            // 补发的释放绝不能产生 PointerClick，否则输入框会重新激活并全选。
            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = true;
            pointerData.dragging = true;
            pointerData.pointerCurrentRaycast = new RaycastResult { gameObject = dropObject };
            SetLeftPointerData(inputModule, pointerData);

            Assert.That(RecoverPointerRelease(false), Is.True);

            PointerReleaseRecorder inputRecorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            PointerReleaseRecorder dropRecorder =
                dropObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(inputRecorder.PointerClickCount, Is.Zero);
            Assert.That(inputRecorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(inputRecorder.EndDragCount, Is.EqualTo(1));
            // 真实的松开（不是中断）仍然要保留拖放语义。
            Assert.That(dropRecorder.DropCount, Is.EqualTo(1));
            Assert.That(pointerData.dragging, Is.False);
            Assert.That(pointerData.pointerPress, Is.Null);
        }
        finally
        {
            Object.DestroyImmediate(dropObject);
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [Test]
    public void PointerCancel_ClearsPressAndDragWithoutClickOrDrop()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        GameObject dropObject = new GameObject("Drop", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = true;
            pointerData.dragging = true;
            pointerData.pointerCurrentRaycast = new RaycastResult { gameObject = dropObject };
            SetLeftPointerData(inputModule, pointerData);

            Assert.That(CancelPointerPress(), Is.True);

            PointerReleaseRecorder inputRecorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            PointerReleaseRecorder dropRecorder =
                dropObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(inputRecorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(inputRecorder.EndDragCount, Is.EqualTo(1));
            // 中断的手势没有产生浏览器 click，也不应该产生 drop。
            Assert.That(inputRecorder.PointerClickCount, Is.Zero);
            Assert.That(dropRecorder.DropCount, Is.Zero);
            Assert.That(pointerData.eligibleForClick, Is.False);
            Assert.That(pointerData.pointerPress, Is.Null);
            Assert.That(pointerData.rawPointerPress, Is.Null);
#if UNITY_2021_1_OR_NEWER
            Assert.That(pointerData.pointerClick, Is.Null);
#endif
            Assert.That(pointerData.pointerDrag, Is.Null);
            Assert.That(pointerData.dragging, Is.False);

            Assert.That(CancelPointerPress(), Is.False);
            Assert.That(inputRecorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(inputRecorder.EndDragCount, Is.EqualTo(1));
        }
        finally
        {
            Object.DestroyImmediate(dropObject);
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [TestCase(false, 1)]
    [TestCase(true, 1)]
    [TestCase(false, 2)]
    public void NewPointerDown_DiscardsOnlyPreviousGestureRecovery(bool shift, int clickCount)
    {
        const BindingFlags flags = BindingFlags.Static | BindingFlags.NonPublic;
        var type = typeof(WebGLClipboardPasteBridge);
        var cancel = type.GetField("pointerCancelRecoveryPending", flags);
        var release = type.GetField("pointerReleaseRecoveryPending", flags);
        var missed = type.GetField("pointerReleaseMissedFrameCount", flags);
        var anchor = type.GetField("pointerDownAnchorPending", flags);
        var position = type.GetField("pointerDownScreenPosition", flags);
        var fields = new[] { cancel, release, missed, anchor, position };
        var saved = System.Array.ConvertAll(fields, field => field.GetValue(null));
        try
        {
            type.GetMethod("QueueBrowserPointerReleaseRecovery", flags).Invoke(null, null);
            type.GetMethod("QueueBrowserPointerCancelRecovery", flags).Invoke(null, null);
            missed.SetValue(null, 1);
            var begin = type.GetMethod("BeginBrowserPointerInteraction", flags);
            bool track = (bool)begin.Invoke(null, new object[] { 12, 34, shift, clickCount });
            Assert.That(track, Is.EqualTo(!shift && clickCount == 1));
            Assert.That(anchor.GetValue(null), Is.EqualTo(track));
            if (track) Assert.That(position.GetValue(null), Is.EqualTo(new Vector2(12, 34)));
            Assert.That(missed.GetValue(null), Is.EqualTo(0));
            Assert.That(release.GetValue(null), Is.False);
            type.GetMethod("QueueBrowserPointerReleaseRecovery", flags).Invoke(null, null);
            Assert.That(cancel.GetValue(null), Is.False);
            Assert.That(release.GetValue(null), Is.True);
        }
        finally
        {
            for (int i = 0; i < fields.Length; i++) fields[i].SetValue(null, saved[i]);
        }
    }

    [Test]
    public void BrowserPointerCancelQueue_TakesPriorityOverPendingRelease()
    {
        FieldInfo releaseField = typeof(WebGLClipboardPasteBridge).GetField(
            "pointerReleaseRecoveryPending",
            BindingFlags.Static | BindingFlags.NonPublic);
        FieldInfo cancelField = typeof(WebGLClipboardPasteBridge).GetField(
            "pointerCancelRecoveryPending",
            BindingFlags.Static | BindingFlags.NonPublic);
        MethodInfo queueCancel = typeof(WebGLClipboardPasteBridge).GetMethod(
            "QueueBrowserPointerCancelRecovery",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(releaseField, Is.Not.Null);
        Assert.That(cancelField, Is.Not.Null);
        Assert.That(queueCancel, Is.Not.Null);

        releaseField.SetValue(null, false);
        cancelField.SetValue(null, false);
        try
        {
            queueCancel.Invoke(null, null);
            Assert.That((bool)cancelField.GetValue(null), Is.True);
            Assert.That((bool)releaseField.GetValue(null), Is.False);
        }
        finally
        {
            releaseField.SetValue(null, false);
            cancelField.SetValue(null, false);
        }
    }

    [Test]
    public void BrowserPointerReleaseQueue_DoesNotRequireActiveInput()
    {
        FieldInfo pendingField = typeof(WebGLClipboardPasteBridge).GetField(
            "pointerReleaseRecoveryPending",
            BindingFlags.Static | BindingFlags.NonPublic);
        MethodInfo queueRecovery = typeof(WebGLClipboardPasteBridge).GetMethod(
            "QueueBrowserPointerReleaseRecovery",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(pendingField, Is.Not.Null);
        Assert.That(queueRecovery, Is.Not.Null);

        pendingField.SetValue(null, false);
        try
        {
            queueRecovery.Invoke(null, null);
            Assert.That((bool)pendingField.GetValue(null), Is.True);
        }
        finally
        {
            pendingField.SetValue(null, false);
        }
    }

    [Test]
    public void DeferredPointerRelease_WaitsForUnityToConsumeMouseUpFirst()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            // 浏览器 mouseup 已派发但 Unity 尚未消费：PointerEventData 残留按下状态。
            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = true;
            pointerData.dragging = false;
            SetLeftPointerData(inputModule, pointerData);
            ResetDeferredReleaseMissedCount();

            // 第一帧：残留存在，补发必须延迟，给 Unity 原生 mouseup 消费留窗口。
            Assert.That(DeferPointerReleaseRecovery(false), Is.True);
            // 残留被 Unity 清掉（下一帧 StandaloneInputModule 已处理 mouseup）。
            pointerData.eligibleForClick = false;
            pointerData.pointerPress = null;
#if UNITY_2021_1_OR_NEWER
            pointerData.pointerClick = null;
#endif
            pointerData.pointerDrag = null;
            Assert.That(DeferPointerReleaseRecovery(false), Is.False);
            Assert.That(RecoverPointerRelease(false), Is.False);

            PointerReleaseRecorder recorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(recorder.PointerUpCount, Is.Zero);
            Assert.That(recorder.PointerClickCount, Is.Zero);
        }
        finally
        {
            ResetDeferredReleaseMissedCount();
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [Test]
    public void DeferredPointerRelease_StillRecoversWhenUnityDropsMouseUp()
    {
        List<EventSystem> previousEventSystems = CaptureEventSystems();
        GameObject eventSystemObject = new GameObject(
            "EventSystem",
            typeof(EventSystem),
            typeof(StandaloneInputModule));
        GameObject inputObject = new GameObject("Input", typeof(PointerReleaseRecorder));
        try
        {
            EventSystem eventSystem = eventSystemObject.GetComponent<EventSystem>();
            StandaloneInputModule inputModule =
                eventSystemObject.GetComponent<StandaloneInputModule>();
            MakeCurrentEventSystem(eventSystem);
            SetCurrentInputModule(eventSystem, inputModule);

            // 事件真实丢失：残留按下状态持续存在，鼠标已松开。
            PointerEventData pointerData = CreatePointerData(eventSystem, inputObject);
            pointerData.eligibleForClick = true;
            pointerData.dragging = false;
            SetLeftPointerData(inputModule, pointerData);
            ResetDeferredReleaseMissedCount();

            // 连续两帧都残留：第一帧延迟，第二帧确认丢失后补发。
            Assert.That(DeferPointerReleaseRecovery(false), Is.True);
            Assert.That(DeferPointerReleaseRecovery(false), Is.False);

            // DeferPointerReleaseRecovery 返回 false 后，调用方（RecoverPendingBrowserPointerRelease）
            // 会执行补发；这里模拟该路径。
            Assert.That(RecoverPointerRelease(false), Is.True);

            PointerReleaseRecorder recorder =
                inputObject.GetComponent<PointerReleaseRecorder>();
            Assert.That(recorder.PointerUpCount, Is.EqualTo(1));
            Assert.That(recorder.PointerClickCount, Is.EqualTo(1));
            Assert.That(pointerData.eligibleForClick, Is.False);
            Assert.That(pointerData.pointerPress, Is.Null);
        }
        finally
        {
            ResetDeferredReleaseMissedCount();
            Object.DestroyImmediate(inputObject);
            Object.DestroyImmediate(eventSystemObject);
            RestoreEventSystems(previousEventSystems);
        }
    }

    [Test]
    public void DeferredPointerRelease_ResetsMissCountWhenMouseStillHeld()
    {
        FieldInfo missedField = typeof(WebGLClipboardPasteBridge).GetField(
            "pointerReleaseMissedFrameCount",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(missedField, Is.Not.Null);
        missedField.SetValue(null, 0);
        try
        {
            // 鼠标仍按住：不累计丢失帧，继续等待。
            Assert.That(DeferPointerReleaseRecovery(true), Is.True);
            Assert.That((int)missedField.GetValue(null), Is.EqualTo(0));
        }
        finally
        {
            missedField.SetValue(null, 0);
        }
    }

    private static bool DeferPointerReleaseRecovery(bool mouseHeld)
    {
        MethodInfo method = typeof(WebGLClipboardPasteBridge).GetMethod(
            "DeferPointerReleaseRecovery",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(null, new object[] { mouseHeld });
    }

    private static void ResetDeferredReleaseMissedCount()
    {
        FieldInfo missedField = typeof(WebGLClipboardPasteBridge).GetField(
            "pointerReleaseMissedFrameCount",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(missedField, Is.Not.Null);
        missedField.SetValue(null, 0);
    }

    private static List<EventSystem> CaptureEventSystems()
    {
        IList systems = GetEventSystems();
        List<EventSystem> snapshot = new List<EventSystem>(systems.Count);
        for (int i = 0; i < systems.Count; i++)
        {
            snapshot.Add((EventSystem)systems[i]);
        }

        return snapshot;
    }

    private static void MakeCurrentEventSystem(EventSystem eventSystem)
    {
        IList systems = GetEventSystems();
        int existingIndex = systems.IndexOf(eventSystem);
        if (existingIndex >= 0)
        {
            systems.RemoveAt(existingIndex);
        }

        systems.Insert(0, eventSystem);
        Assert.That(EventSystem.current, Is.SameAs(eventSystem));
    }

    private static void RestoreEventSystems(List<EventSystem> snapshot)
    {
        IList systems = GetEventSystems();
        systems.Clear();
        for (int i = 0; i < snapshot.Count; i++)
        {
            if (snapshot[i] != null)
            {
                systems.Add(snapshot[i]);
            }
        }
    }

    private static IList GetEventSystems()
    {
        FieldInfo field = typeof(EventSystem).GetField(
            "m_EventSystems",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(field, Is.Not.Null);
        IList systems = field.GetValue(null) as IList;
        Assert.That(systems, Is.Not.Null);
        return systems;
    }

    private static PointerEventData CreatePointerData(
        EventSystem eventSystem,
        GameObject inputObject)
    {
        return new PointerEventData(eventSystem)
        {
            pointerId = -1,
            button = PointerEventData.InputButton.Left,
            pointerPress = inputObject,
            rawPointerPress = inputObject,
#if UNITY_2021_1_OR_NEWER
            pointerClick = inputObject,
#endif
            pointerDrag = inputObject,
            pointerEnter = inputObject,
            pointerCurrentRaycast = new RaycastResult { gameObject = inputObject }
        };
    }

    private static bool RecoverPointerRelease(bool mouseHeld)
    {
        System.Type reflectionType = typeof(WebGLClipboardPasteBridge).GetNestedType(
            "EventSystemReflection",
            BindingFlags.NonPublic);
        Assert.That(reflectionType, Is.Not.Null);
        MethodInfo method = reflectionType.GetMethod(
            "TryRecoverMissedPointerRelease",
            BindingFlags.Static | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(null, new object[] { mouseHeld });
    }

    private static bool CancelPointerPress()
    {
        System.Type reflectionType = typeof(WebGLClipboardPasteBridge).GetNestedType(
            "EventSystemReflection",
            BindingFlags.NonPublic);
        Assert.That(reflectionType, Is.Not.Null);
        MethodInfo method = reflectionType.GetMethod(
            "TryCancelPointerPress",
            BindingFlags.Static | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(null, null);
    }

    private static void RestoreOriginalCaretWidth()
    {
        MethodInfo method = typeof(WebGLClipboardPasteBridge).GetMethod(
            "RestoreOriginalCaretWidth",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(method, Is.Not.Null);
        method.Invoke(null, null);
    }

    private static void SetCurrentInputModule(
        EventSystem eventSystem,
        StandaloneInputModule inputModule)
    {
        FieldInfo field = typeof(EventSystem).GetField(
            "m_CurrentInputModule",
            BindingFlags.Instance | BindingFlags.NonPublic);
        Assert.That(field, Is.Not.Null);
        field.SetValue(eventSystem, inputModule);
    }

    private static void SetLeftPointerData(
        StandaloneInputModule inputModule,
        PointerEventData pointerData)
    {
        FieldInfo field = typeof(PointerInputModule).GetField(
            "m_PointerData",
            BindingFlags.Instance | BindingFlags.NonPublic);
        Assert.That(field, Is.Not.Null);
        IDictionary values = field.GetValue(inputModule) as IDictionary;
        Assert.That(values, Is.Not.Null);
        values[-1] = pointerData;
    }

    private static bool MoveCaret(Component input, bool isLegacy, int direction)
    {
        object target = CreateTextInputTarget(input, isLegacy);
        MethodInfo method = target.GetType().GetMethod("TryMoveCaret", BindingFlags.Instance | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(target, new object[] { direction, false, false });
    }

    private static int GetLineMode(Component input, bool isLegacy)
    {
        object target = CreateTextInputTarget(input, isLegacy);
        PropertyInfo property = target.GetType().GetProperty("LineMode", BindingFlags.Instance | BindingFlags.Public);
        Assert.That(property, Is.Not.Null);
        return (int)property.GetValue(target, null);
    }

    private static bool ProcessEnter(
        Component input,
        bool isLegacy,
        bool keypadEnter,
        int modifierFlags,
        out bool finished)
    {
        object target = CreateTextInputTarget(input, isLegacy);
        MethodInfo method = target.GetType().GetMethod(
            "TryProcessEnterKey",
            BindingFlags.Instance | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        object[] arguments = { keypadEnter, modifierFlags, false };
        bool handled = (bool)method.Invoke(target, arguments);
        finished = (bool)arguments[2];
        return handled;
    }

    private static void AssertTmpSubmitMode(TMP_InputField.LineType lineType, bool keypadEnter)
    {
        GameObject gameObject = CreateTmpInput(out TMP_InputField input);
        try
        {
            List<string> events = new List<string>();
            input.lineType = lineType;
            input.resetOnDeActivation = false;
            input.text = "提交中文😀";
            input.onSubmit.AddListener(value => events.Add("submit:" + input.isFocused + ":" + value));
            input.onEndEdit.AddListener(value => events.Add("end:" + input.isFocused + ":" + value));
            SetFocused(input);

            Assert.That(ProcessEnter(input, false, keypadEnter, 1, out bool finished), Is.True);
            Assert.That(finished, Is.True);
            Assert.That(input.isFocused, Is.False);
            Assert.That(events, Is.EqualTo(new[]
            {
                "submit:True:提交中文😀",
                "end:False:提交中文😀"
            }));
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    private static void AssertLegacySubmitMode(InputField.LineType lineType, bool keypadEnter)
    {
        GameObject gameObject = CreateLegacyInput(out InputField input);
        try
        {
            List<string> events = new List<string>();
            input.lineType = lineType;
            input.text = "提交中文😀";
#if UNITY_2021_1_OR_NEWER
            input.onSubmit.AddListener(value => events.Add("submit:" + input.isFocused + ":" + value));
#endif
            input.onEndEdit.AddListener(value => events.Add("end:" + input.isFocused + ":" + value));
            SetFocused(input);

            Assert.That(ProcessEnter(input, true, keypadEnter, 1, out bool finished), Is.True);
            Assert.That(finished, Is.True);
            Assert.That(input.isFocused, Is.False);
#if UNITY_2021_1_OR_NEWER
            Assert.That(events, Is.EqualTo(new[]
            {
                "submit:True:提交中文😀",
                "end:False:提交中文😀"
            }));
#else
            // Unity 2019.4 的 UGUI InputField 没有公开 onSubmit 事件，
            // 提交只通过 OnSubmit 后的 onEndEdit 对业务可见。
            Assert.That(events, Is.EqualTo(new[]
            {
                "end:False:提交中文😀"
            }));
#endif
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    private static GameObject CreateTmpInput(out TMP_InputField input)
    {
        GameObject gameObject = new GameObject("TMP Input", typeof(RectTransform), typeof(TMP_InputField));
        GameObject textObject = new GameObject(
            "Text",
            typeof(RectTransform),
            typeof(CanvasRenderer),
            typeof(TextMeshProUGUI));
        textObject.transform.SetParent(gameObject.transform, false);
        input = gameObject.GetComponent<TMP_InputField>();
        input.textViewport = gameObject.GetComponent<RectTransform>();
        input.textComponent = textObject.GetComponent<TextMeshProUGUI>();
        return gameObject;
    }

    private static GameObject CreateLegacyInput(out InputField input)
    {
        GameObject gameObject = new GameObject("Legacy Input", typeof(RectTransform), typeof(InputField));
        GameObject textObject = new GameObject(
            "Text",
            typeof(RectTransform),
            typeof(CanvasRenderer),
            typeof(Text));
        textObject.transform.SetParent(gameObject.transform, false);
        input = gameObject.GetComponent<InputField>();
        input.textComponent = textObject.GetComponent<Text>();
        return gameObject;
    }

    private static void SetFocused(Component input)
    {
        FieldInfo field = input.GetType().GetField("m_AllowInput", BindingFlags.Instance | BindingFlags.NonPublic);
        Assert.That(field, Is.Not.Null);
        field.SetValue(input, true);
    }

    private static void EnsureVisibleCaret(Component input, bool isLegacy)
    {
        object target = CreateTextInputTarget(input, isLegacy);
        MethodInfo method = target.GetType().GetMethod("EnsureVisibleCaret", BindingFlags.Instance | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        method.Invoke(target, null);
    }

    [TestCase(true)]
    [TestCase(false)]
    public void PasswordInputs_RejectSelectedTextExportAcrossModesUntilUnmasked(bool legacy)
    {
        List<EventSystem> previous = CaptureEventSystems();
        GameObject eventObject = new GameObject("EventSystem", typeof(EventSystem));
        Component field = CreateEditingInput(legacy, "Secret123");
        try
        {
            EventSystem system = eventObject.GetComponent<EventSystem>();
            MakeCurrentEventSystem(system);
            system.SetSelectedGameObject(field.gameObject);
            SetFocused(field);

            if (legacy)
            {
                InputField input = (InputField)field;
                input.contentType = InputField.ContentType.Password;
                input.selectionAnchorPosition = 0;
                input.selectionFocusPosition = 9;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string copied), Is.False);
                Assert.That(copied, Is.Null);
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(out copied), Is.False);

                input.contentType = InputField.ContentType.Pin;
                input.text = "1234";
                input.selectionAnchorPosition = 0;
                input.selectionFocusPosition = 4;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.False);

                input.contentType = InputField.ContentType.Custom;
                input.characterValidation = InputField.CharacterValidation.None;
                input.lineType = InputField.LineType.MultiLineNewline;
                input.inputType = InputField.InputType.Password;
                input.text = "line1\nline2";
                input.selectionAnchorPosition = 0;
                input.selectionFocusPosition = 5;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.False);

                // 切换显示明文后恢复正常选区读取。
                input.inputType = InputField.InputType.Standard;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.True);
                Assert.That(copied, Is.EqualTo("line1"));
            }
            else
            {
                TMP_InputField input = (TMP_InputField)field;
                input.contentType = TMP_InputField.ContentType.Password;
                input.selectionStringAnchorPosition = 0;
                input.selectionStringFocusPosition = 9;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out string copied), Is.False);
                Assert.That(copied, Is.Null);
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(out copied), Is.False);

                input.contentType = TMP_InputField.ContentType.Pin;
                input.text = "1234";
                input.selectionStringAnchorPosition = 0;
                input.selectionStringFocusPosition = 4;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.False);

                input.contentType = TMP_InputField.ContentType.Custom;
                input.lineType = TMP_InputField.LineType.MultiLineNewline;
                input.inputType = TMP_InputField.InputType.Password;
                input.text = "line1\nline2";
                input.selectionStringAnchorPosition = 0;
                input.selectionStringFocusPosition = 5;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.False);

                input.inputType = TMP_InputField.InputType.Standard;
                Assert.That(WebGLClipboardPasteBridge.TryGetSelectedText(input, out copied), Is.True);
                Assert.That(copied, Is.EqualTo("line1"));
            }
        }
        finally
        {
            Object.DestroyImmediate(field.gameObject);
            Object.DestroyImmediate(eventObject);
            RestoreEventSystems(previous);
        }
    }

    [Test]
    public void TmpInput_SameFrameEditThenNavigationSyncsDirtyCaretAndMesh()
    {
        GameObject canvasObject = new GameObject("Canvas", typeof(Canvas));
        GameObject inputObject = CreateTmpInput(out TMP_InputField input);
        try
        {
            inputObject.transform.SetParent(canvasObject.transform, false);
            input.lineType = TMP_InputField.LineType.MultiLineNewline;
            input.text = "";
            SetFocused(input);

            // 模拟浏览器同帧先提交文字再按左方向键，此时尚未经过 LatePreRender 重建。
            Assert.That(ApplyOwnedBrowserText(input, "ABCD", 4, 4), Is.True);
            Assert.That(MoveCaretWithModifiers(input, false, 0, false, false), Is.True);
            AssertInputState(input, "ABCD", 3, 3);

            Assert.That(MoveCaretWithModifiers(input, false, 4, true, false), Is.True);
            AssertInputState(input, "ABCD", 3, 0);

            Assert.That(MoveCaretWithModifiers(input, false, 5, false, false), Is.True);
            AssertInputState(input, "ABCD", 4, 4);

            // 含 CRLF 的多行框在导航时不能把光标落到 \r 和 \n 中间。
            Assert.That(ApplyOwnedBrowserText(input, "甲乙\r\n丙丁", 0, 0), Is.True);
            Assert.That(MoveCaretWithModifiers(input, false, 5, false, false), Is.True);
            AssertInputState(input, "甲乙\r\n丙丁", 2, 2);
            Assert.That(MoveCaretWithModifiers(input, false, 1, false, false), Is.True);
            AssertInputState(input, "甲乙\r\n丙丁", 4, 4);
            Assert.That(MoveCaretWithModifiers(input, false, 0, false, false), Is.True);
            AssertInputState(input, "甲乙\r\n丙丁", 2, 2);
        }
        finally
        {
            Object.DestroyImmediate(canvasObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void HomeAndEndNavigation_SupportsLogicalLinesAndModifiers(bool legacy)
    {
        GameObject gameObject = new GameObject(
            "Bare Input",
            typeof(RectTransform),
            legacy ? typeof(InputField) : typeof(TMP_InputField));
        try
        {
            Component input = legacy
                ? (Component)gameObject.GetComponent<InputField>()
                : gameObject.GetComponent<TMP_InputField>();
            if (legacy)
            {
                InputField field = (InputField)input;
                field.lineType = InputField.LineType.MultiLineNewline;
                field.text = "ab\r\ncd";
                field.selectionAnchorPosition = 1;
                field.selectionFocusPosition = 5;
            }
            else
            {
                TMP_InputField field = (TMP_InputField)input;
                field.lineType = TMP_InputField.LineType.MultiLineNewline;
                field.text = "ab\r\ncd";
                field.selectionStringAnchorPosition = 1;
                field.selectionStringFocusPosition = 5;
            }

            Assert.That(MoveCaretWithModifiers(input, legacy, 4, false, false), Is.True);
            AssertInputState(input, "ab\r\ncd", legacy ? 0 : 4, legacy ? 0 : 4);

            Assert.That(MoveCaretWithModifiers(input, legacy, 4, false, true), Is.True);
            AssertInputState(input, "ab\r\ncd", 0, 0);

            Assert.That(MoveCaretWithModifiers(input, legacy, 5, true, false), Is.True);
            AssertInputState(input, "ab\r\ncd", 0, legacy ? 6 : 2);

            Assert.That(MoveCaretWithModifiers(input, legacy, 5, false, true), Is.True);
            AssertInputState(input, "ab\r\ncd", 6, 6);
        }
        finally
        {
            Object.DestroyImmediate(gameObject);
        }
    }

    [TestCase(true)]
    [TestCase(false)]
    public void BrowserOwnerSync_ResyncsParkedOwnerOnlyWhenRejectedTransformedOrOverwritten(bool legacy)
    {
        const BindingFlags flags = BindingFlags.Static | BindingFlags.NonPublic;
        FieldInfo ownersField = typeof(WebGLClipboardPasteBridge).GetField("BrowserInputOwners", flags);
        MethodInfo processMethod = typeof(WebGLClipboardPasteBridge).GetMethod("ProcessBrowserInputOwnerChanged", flags);
        System.Type ownerType = typeof(WebGLClipboardPasteBridge).GetNestedType("BrowserInputOwner", flags);
        Assert.That(ownersField, Is.Not.Null);
        Assert.That(processMethod, Is.Not.Null);
        Assert.That(ownerType, Is.Not.Null);

        IDictionary owners = (IDictionary)ownersField.GetValue(null);
        Component parked = CreateEditingInput(legacy, "ab");
        int ownerId = 8801;
        int resyncCalls = 0;
        try
        {
            object target = CreateTextInputTarget(parked, legacy);
            object entry = System.Activator.CreateInstance(ownerType);
            ownerType.GetField("Target").SetValue(entry, target);
            ownerType.GetField("SyncedText").SetValue(entry, "ab");
            owners[ownerId] = entry;

            System.Type targetType = target.GetType();
            System.Type resyncDelegateType = typeof(System.Action<,>).MakeGenericType(typeof(int), targetType);
            MethodInfo counterMethod = typeof(WebGLInputTextEditingTests).GetMethod(
                nameof(RecordParkedOwnerResync),
                BindingFlags.Static | BindingFlags.NonPublic);
            parResyncCount = 0;
            System.Delegate resyncDelegate = System.Delegate.CreateDelegate(resyncDelegateType, counterMethod);

            // 1. 正常接受的失焦撤销不应改写代理 DOM，从而保留浏览器原生重做栈。
            processMethod.Invoke(null, new object[] { ownerId, "a", 1, 1, 1, null, null, null, resyncDelegate });
            resyncCalls = parResyncCount;
            AssertInputState(parked, "a", 1, 1);
            Assert.That(ownerType.GetField("SyncedText").GetValue(entry), Is.EqualTo("a"));
            Assert.That(resyncCalls, Is.Zero);

            // 2. 校验转换了文本时，必须更新 SyncedText 并回写代理，确保后续历史不失效。
            if (legacy) ((InputField)parked).onValidateInput = (_, __, ch) => char.ToUpperInvariant(ch);
            else ((TMP_InputField)parked).onValidateInput = (_, __, ch) => char.ToUpperInvariant(ch);
            processMethod.Invoke(null, new object[] { ownerId, "az", 2, 2, 1, null, null, null, resyncDelegate });
            AssertInputState(parked, "aZ", 2, 2);
            Assert.That(ownerType.GetField("SyncedText").GetValue(entry), Is.EqualTo("aZ"));
            Assert.That(parResyncCount, Is.EqualTo(1));

            // 转换后继续撤销仍可正常生效。
            processMethod.Invoke(null, new object[] { ownerId, "a", 1, 1, 1, null, null, null, resyncDelegate });
            AssertInputState(parked, "a", 1, 1);
            Assert.That(parResyncCount, Is.EqualTo(1));

            // 3. 业务代码已直接覆盖失焦框文本时，拒绝过期撤销并回写代理。
            parked.GetType().GetProperty("text").SetValue(parked, "BUSINESS", null);
            processMethod.Invoke(null, new object[] { ownerId, "", 0, 0, 1, null, null, null, resyncDelegate });
            Assert.That(parked.GetType().GetProperty("text").GetValue(parked, null), Is.EqualTo("BUSINESS"));
            Assert.That(ownerType.GetField("SyncedText").GetValue(entry), Is.EqualTo("BUSINESS"));
            Assert.That(parResyncCount, Is.EqualTo(2));

            // 4. 失焦框变为只读时，拒绝撤销并回写代理恢复源状态。
            parked.GetType().GetProperty("readOnly").SetValue(parked, true, null);
            processMethod.Invoke(null, new object[] { ownerId, "X", 1, 1, 1, null, null, null, resyncDelegate });
            Assert.That(parked.GetType().GetProperty("text").GetValue(parked, null), Is.EqualTo("BUSINESS"));
            Assert.That(parResyncCount, Is.EqualTo(3));
        }
        finally
        {
            owners.Remove(ownerId);
            parResyncCount = 0;
            Object.DestroyImmediate(parked.gameObject);
        }
    }

    private static int parResyncCount;

    private static void RecordParkedOwnerResync(int ownerId, object target)
    {
        if (ownerId != 0 && target != null)
        {
            parResyncCount += 1;
        }
    }

    [TestCase(RenderMode.ScreenSpaceOverlay, true)]
    [TestCase(RenderMode.ScreenSpaceCamera, false)]
    [TestCase(RenderMode.ScreenSpaceCamera, true)]
    [TestCase(RenderMode.WorldSpace, false)]
    [TestCase(RenderMode.WorldSpace, true)]
    public void ScreenRect_WithMainCameraMatchesGraphicRaycaster(RenderMode mode, bool bindCamera)
    {
        GameObject main = new GameObject("Main", typeof(Camera));
        GameObject other = new GameObject("Bound", typeof(Camera));
        GameObject root = new GameObject("Root", typeof(Canvas), typeof(GraphicRaycaster));
        try
        {
            main.tag = "MainCamera";
            main.transform.position = new Vector3(10f, 20f, -50f);
            main.GetComponent<Camera>().orthographic = true;
            other.transform.position = new Vector3(4f, 7f, -100f);
            Assert.That(Camera.main, Is.Not.Null);

            Canvas canvas = root.GetComponent<Canvas>();
            canvas.renderMode = mode;
            canvas.worldCamera = bindCamera ? other.GetComponent<Camera>() : null;
            GameObject nested = new GameObject("Nested", typeof(Canvas));
            nested.transform.SetParent(root.transform, false);
            RectTransform rect = new GameObject("Input", typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(nested.transform, false);
            rect.sizeDelta = new Vector2(80f, 30f);
            rect.anchoredPosition = new Vector2(12f, 23f);

            GraphicRaycaster raycaster = root.GetComponent<GraphicRaycaster>();
            object[] args = { rect, null };
            if (bindCamera)
            {
                AssertScreenRect(args, raycaster.eventCamera);
                canvas.worldCamera = null;
            }

            // Unity 2021.3 未绑定相机时可能将 ScreenSpaceCamera 报告为 Overlay。
            // 按实际事件相机验证，避免把引擎返回的模式名称当成输入桥行为。
            Assert.That(raycaster.eventCamera, Is.SameAs(mode == RenderMode.WorldSpace ? Camera.main : null),
                $"Requested {mode}, effective {canvas.renderMode}");
            AssertScreenRect(args, raycaster.eventCamera);
        }
        finally
        {
            Object.DestroyImmediate(root);
            Object.DestroyImmediate(other);
            Object.DestroyImmediate(main);
        }
    }

    [Test]
    public void ScreenRect_TracksReparentingAndCanvasLifetime()
    {
        GameObject first = new GameObject("Overlay", typeof(Canvas));
        GameObject second = new GameObject("World", typeof(Canvas));
        GameObject cameraObject = new GameObject("Bound", typeof(Camera));
        try
        {
            first.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            Camera camera = cameraObject.GetComponent<Camera>();
            camera.transform.position = new Vector3(4f, 7f, -100f);
            Canvas world = second.GetComponent<Canvas>();
            world.renderMode = RenderMode.WorldSpace;
            world.worldCamera = camera;
            RectTransform rect = new GameObject("Input", typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(first.transform, false);
            object[] args = { rect, null };
            AssertScreenRect(args, null);

            rect.SetParent(second.transform, false);
            AssertScreenRect(args, camera);
            world.enabled = false;
            AssertScreenRect(args, null);
            world.enabled = true;
            AssertScreenRect(args, camera);
            Object.DestroyImmediate(world);
            AssertScreenRect(args, null);
            second.AddComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            AssertScreenRect(args, null);
            rect.SetParent(first.transform, false);
            AssertScreenRect(args, null);

            Canvas nested = new GameObject("Disabled", typeof(Canvas)).GetComponent<Canvas>();
            nested.transform.SetParent(second.transform, false);
            nested.enabled = false;
            rect.SetParent(nested.transform, false);
            AssertScreenRect(args, null);
            Assert.That(args[1], Is.SameAs(second.GetComponent<Canvas>()));
        }
        finally
        {
            Object.DestroyImmediate(first);
            Object.DestroyImmediate(second);
            Object.DestroyImmediate(cameraObject);
        }
    }

    private static void AssertScreenRect(object[] args, Camera expectedCamera)
    {
        MethodInfo method = typeof(WebGLClipboardPasteBridge).GetMethod(
            "ComputeScreenRect", BindingFlags.Static | BindingFlags.NonPublic);
        Assert.That(method, Is.Not.Null);
        Rect actual = (Rect)method.Invoke(null, args);
        Vector3[] corners = new Vector3[4];
        ((RectTransform)args[0]).GetWorldCorners(corners);
        Vector2 min = Vector2.positiveInfinity;
        Vector2 max = Vector2.negativeInfinity;
        foreach (Vector3 corner in corners)
        {
            Vector2 point = RectTransformUtility.WorldToScreenPoint(expectedCamera, corner);
            min = Vector2.Min(min, point);
            max = Vector2.Max(max, point);
        }

        Assert.That(actual.xMin, Is.EqualTo(min.x).Within(0.01f));
        Assert.That(actual.yMin, Is.EqualTo(min.y).Within(0.01f));
        Assert.That(actual.xMax, Is.EqualTo(max.x).Within(0.01f));
        Assert.That(actual.yMax, Is.EqualTo(max.y).Within(0.01f));
    }

    [Test]
    public void ScreenRect_RotatedAndFlippedRectTransformProducesPositiveBounds()
    {
        GameObject rootCanvasObject = new GameObject("RootCanvas", typeof(Canvas));
        GameObject childCanvasObject = new GameObject("SubCanvas", typeof(Canvas));
        GameObject rectObject = new GameObject("InputRect", typeof(RectTransform));
        try
        {
            Canvas rootCanvas = rootCanvasObject.GetComponent<Canvas>();
            rootCanvas.renderMode = RenderMode.ScreenSpaceOverlay;
            childCanvasObject.transform.SetParent(rootCanvasObject.transform, false);
            rectObject.transform.SetParent(childCanvasObject.transform, false);

            RectTransform rectTransform = rectObject.GetComponent<RectTransform>();
            rectTransform.sizeDelta = new Vector2(120f, 40f);
            rectTransform.localEulerAngles = new Vector3(0f, 0f, 180f);

            MethodInfo method = typeof(WebGLClipboardPasteBridge).GetMethod(
                "ComputeScreenRect",
                BindingFlags.Static | BindingFlags.NonPublic);
            Assert.That(method, Is.Not.Null);

            object[] args = { rectTransform, null };
            Rect screenRect = (Rect)method.Invoke(null, args);
            Assert.That(screenRect.width, Is.EqualTo(120f).Within(0.01f));
            Assert.That(screenRect.height, Is.EqualTo(40f).Within(0.01f));
            Assert.That(args[1], Is.SameAs(childCanvasObject.GetComponent<Canvas>()));

            rectTransform.localEulerAngles = new Vector3(0f, 0f, 90f);
            screenRect = (Rect)method.Invoke(null, args);
            Assert.That(screenRect.width, Is.EqualTo(40f).Within(0.01f));
            Assert.That(screenRect.height, Is.EqualTo(120f).Within(0.01f));
        }
        finally
        {
            Object.DestroyImmediate(rootCanvasObject);
        }
    }

    private static bool MoveCaretWithModifiers(
        Component input,
        bool isLegacy,
        int direction,
        bool shift,
        bool controlOrMeta)
    {
        object target = CreateTextInputTarget(input, isLegacy);
        MethodInfo method = target.GetType().GetMethod("TryMoveCaret", BindingFlags.Instance | BindingFlags.Public);
        Assert.That(method, Is.Not.Null);
        return (bool)method.Invoke(target, new object[] { direction, shift, controlOrMeta });
    }

    private static object CreateTextInputTarget(Component input, bool isLegacy)
    {
        System.Type targetType = typeof(WebGLClipboardPasteBridge).GetNestedType(
            "TextInputTarget",
            BindingFlags.NonPublic);
        Assert.That(targetType, Is.Not.Null);
        return System.Activator.CreateInstance(targetType, new object[] { input, isLegacy });
    }
}

internal sealed class WebGLTestInputValidator : TMP_InputValidator
{
    public int ReplaceCount { get; set; }

    public override char Validate(ref string text, ref int pos, char ch)
    {
        if (ReplaceCount > 0)
        {
            text = text.Remove(pos, ReplaceCount).Insert(pos, ch.ToString());
            pos++;
            return ch;
        }
        text = text.Insert(pos, "-" + ch);
        pos += 2;
        return ch == '!' ? '\0' : ch;
    }
}

internal sealed class PointerReleaseRecorder : MonoBehaviour,
    IPointerUpHandler,
    IPointerClickHandler,
    IEndDragHandler,
    IDropHandler
{
    public int PointerUpCount { get; private set; }
    public int PointerClickCount { get; private set; }
    public int EndDragCount { get; private set; }
    public int DropCount { get; private set; }

    public void OnPointerUp(PointerEventData eventData)
    {
        PointerUpCount += 1;
    }

    public void OnPointerClick(PointerEventData eventData)
    {
        PointerClickCount += 1;
    }

    public void OnEndDrag(PointerEventData eventData)
    {
        EndDragCount += 1;
    }

    public void OnDrop(PointerEventData eventData)
    {
        DropCount += 1;
    }
}
