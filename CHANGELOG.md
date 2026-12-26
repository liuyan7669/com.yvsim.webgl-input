# Changelog

## 1.0.1 - 2026-12-26

- 修复多个输入框共用浏览器代理造成的撤销历史串写；保留历史所属控件标识，支持原生撤销更新失焦控件，并释放已销毁控件的代理。

## 1.0.0

首次发布。

- 提供 TMP/uGUI 桌面 WebGL IME、纯文本剪贴板、选区与全屏输入桥。
- 提供跨平台 C# 文本插入/选区 API、Fullscreen Controls 示例和 C#/JavaScript 回归测试。
- 根据实际使用移除 Inspector Groups 依赖，支持不安装其他 Yvsim 包的独立使用。
