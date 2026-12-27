# WebGL Input Demo

## 打开场景

1. 在 Package Manager 安装 **Unity UI** 和 **TextMesh Pro**。执行 **Window > TextMeshPro > Import TMP Essential Resources**。示例使用传统输入模块，Active Input Handling 选 **Input Manager (Old)** 或 **Both**。
2. 在 **WebGL Input > Samples** 中导入 **WebGL Input Demo**，双击导入目录中的 `WebGLInputDemo.unity`，点击 **Play**。场景已包含 Camera、Canvas、EventSystem 和按钮，无需手动连线。
3. 左侧是 uGUI，右侧是 TMP。每列依次为单行提交、多行换行、多行提交和密码框。拖选文字时可在底部查看光标位置和选中长度。点击 **Hide fields** 再点击 **Show fields** 检查文本保留，点击 **Clear all** 清空全部输入框。
4. 测试中文时，选中 `Canvas/WebGL Input`，将项目自己的中文字体与 TMP 字体资源分别拖到 WebGL Input Sample 组件的 `uguiFont` 和 `tmpFont` 字段。默认英文界面使用 Unity 内置 Arial 和 TMP 的 LiberationSans SDF，未附带中文字体。
5. 验证浏览器输入时，把示例场景加入 Build Settings 并作为启动场景，构建 WebGL 后通过 HTTP/HTTPS 打开。使用 **Fullscreen** 切换全屏。编辑器可体验界面，浏览器输入桥和全屏切换需要 WebGL Player。

从 1.0.1 升级时，如果已导入旧版 Fullscreen Controls，请先备份自定义修改，避免两份 `WebGLInputFullscreenExample.cs` 同时存在。新版保留原脚本和 GUID。

## 在桌面浏览器中试一试

- 在左侧第二个输入框逐行键入 A、B、C，再到右侧输入其他文字。切换全屏，点回左侧原框，反复按 Ctrl/Cmd+Z。退出全屏后继续撤销至空白，再用 Ctrl/Cmd+Shift+Z 重做。右侧文字应保持不变。
- 配置中文字体后，依次输入“人”、回车、“仍”、回车、“W”，再重复上述操作。试试从右向左拖选、粘贴覆盖和重新打开面板。
- 将多行文字粘贴到第三个框，按 Enter 提交，对比第二个框的换行行为。密码框只使用模拟文本，不要输入真实密码。

## 在自己的场景中切换全屏

示例场景已绑定全屏按钮。如需比较其他全屏入口，可在自己的场景挂载 `WebGLInputFullscreenExample`，将 Button 的 OnClick 直接绑定到以下任一方法。

- `ToggleFullscreen()` 使用 Screen.fullScreen。
- `ToggleFullscreenWithSetResolution()` 使用布尔值切换分辨率和全屏。
- `ToggleFullscreenWithSetResolutionMode()` 使用 FullScreenMode 切换。

浏览器要求在用户点击时请求全屏，避免延迟到协程、定时器或下一帧。
