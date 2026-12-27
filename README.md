# WebGL Input

为桌面 Unity WebGL 的 `TMP_InputField` 与 uGUI `InputField` 提供浏览器输入桥，
覆盖中文 IME composition、纯文本剪贴板、选区同步、方向键编辑与全屏输入。
运行时自动初始化，无需在场景挂脚本或修改 WebGL 模板。

在 Package Manager 中导入 **WebGL Input Demo**，打开 `WebGLInputDemo.unity` 体验两列输入框。[查看示例准备步骤](#示例与回归)

![WebGL Input Demo 中的 uGUI 与 TMP 输入框](Documentation~/WebGLInputDemo.png)

## 安装与依赖

WebGL Input 1.0.2 支持 Unity 2021.3 及以上版本。此版本修复了多行回车和切换全屏后撤销中断的问题。升级后需重新构建 WebGL Player。安装本地源码的步骤如下。

1. 在 Package Manager 选择 **Add package from disk**，选择本包 `com.yvsim.webgl-input/package.json`。
2. 等待 Unity 完成依赖解析和编译。也可将本包完整目录放入工程的 `Packages/`，作为 Embedded Package。

本包不依赖 Inspector Groups 或其他 Yvsim 包。所需 Unity 依赖由 `package.json` 声明并由 UPM 解析。
本包提供本地源码、Git 和 OpenUPM 安装方式；固定版本使用 `1.0.2`，具体步骤见下文。

本包通过反射访问 TMP/uGUI，不强制安装这两个 UI 包。项目需自行使用至少一种受支持的输入框，并安装相应 UI 包和字体。
本包最低支持 Unity 2021.3；更高版本仍需检查反射与 WebGL 模板行为。

## 场景条件

1. 使用 TMP_InputField 或 UnityEngine.UI.InputField，并确保文本字体覆盖需要的字符。
2. 场景包含 EventSystem；拖选恢复针对 **StandaloneInputModule**，Active Input Handling 使用 **Input Manager (Old)** 或 **Both**。
3. 构建 WebGL，通过 HTTP/HTTPS 服务器运行，点击输入框后使用系统输入法测试。

输入框必须激活、启用、可交互、非只读并拥有 EventSystem 焦点，自动桥才启用。uGUI 和 TMP 输入框混合嵌套时，从 EventSystem 选中物体开始逐层向上查找，采用最近的可用输入框。同一层仍优先 TMP。
Editor Play Mode 不运行浏览器桥，即使 Build Target 为 WebGL；编辑器输入成功不能证明 WebGL 中文输入已经通过。
仅新 Input System、InputSystemUIInputModule、自定义 InputModule 和移动浏览器未作为完整兼容目标。

## 功能与边界

- 支持 composition 组合输入、候选确认、文本与 UTF-16 选区同步，跨 JS/C# 文本使用 UTF-8。
- 处理 Ctrl/Cmd+A/C/X/V/Z/Y、方向键、Home/End、浏览器纯文本复制/粘贴及三种 Line Type 的 Enter 行为。
- 修正正/反向鼠标框选及释放恢复；页面失焦、拖出 Canvas、pointercancel 也进入恢复逻辑。
- 输入会话临时关闭 `UnityEngine.WebGLInput.captureAllKeyboardInput`，结束后恢复原值；同时退出 Pointer Lock。
- 不支持 UI Toolkit TextField、图片/文件/HTML/RTF 剪贴板，也不提供后台任意读取系统剪贴板的接口。
- 不改变网页其他 HTML 输入框的原生行为。非 WebGL Player 不加载浏览器 JS 桥。
- 每个 Unity 输入框使用独立的浏览器代理，原生撤销/重做按历史所属控件回写，避免把其他输入框的历史文字写入当前框。每帧维护焦点和同步文字时只检查当前输入框对应的代理，切换挂载容器时再处理全部代理。控件销毁后释放对应代理。

### 撤销与重做

普通输入框使用 Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Y 或 Ctrl/Cmd+Shift+Z 重做。快捷键只处理当前框，切换全屏、重新挂载输入容器或重新聚焦同一控件时保留记录。多行回车、粘贴和输入法确认都可撤销，拼音预编辑和单纯移动光标不单独记一步。初始值为空时可退回空白，有预填文字时退回预填值。撤销后继续输入会清除重做分支。

每个代理保留最多 256 步撤销记录。累计超过 1,048,576 个 UTF-16 代码单元时合并较早的步骤，保留起点。业务脚本从外部改写文本后以新值为起点。密码模式不额外保存明文快照。切换单行和多行代理、销毁控件、卸载驱动或刷新页面后，请勿依赖原历史。

浏览器菜单等原生操作若发出可取消的 `beforeinput` 撤销或重做事件，也由当前框处理。无法拦截的原生操作仍由浏览器决定顺序，可能涉及失焦控件，此时按实际收到事件的控件回写。

### 自动编辑规则

| 情况 | 桥接行为 |
| --- | --- |
| IME 与方向键 | 组合期间由输入法处理按键，候选确认后再向 Unity 提交。正常方向键与 Home/End 移动后立即同步光标，支持同帧继续输入。 |
| 输入法期间的业务写入 | 编辑中收到新的 Unity 文本时保留浏览器预编辑，组合结束时恢复最后一次业务写入和对应选区，舍弃过期的输入法结果。仅更新几何信息不会取消正常输入。 |
| 全屏与输入法中断 | 移动已聚焦的代理前，先让浏览器结束组合输入。部分浏览器会在失焦时提交当前拼音，桥接保留浏览器提交的内容。若宿主页移除、重挂输入容器导致浏览器漏发 `compositionend`，恢复最近的业务写入或组合前的文本与选区。尚未确认的预编辑内容可能需要重新输入。 |
| 连按与迟到事件 | Canvas 直接全屏时，按顺序补齐浏览器未处理的连续可打印按键。若先收到对应的抬键事件，或紧接发生粘贴、复制、剪切及组合输入，会先结算挂起的字符。空的插入事件保留选区，明确的删除仍然生效。切框或更换代理后，旧按键和延时任务不应影响新框。 |
| 跨框撤销与拖选 | 拖选期间，浏览器撤销若将焦点移到旧代理，回写历史后立即把后续输入交还当前框。此时仍由 Unity 决定拖选选区。 |
| 选区替换与限长 | 先保留选区外的原文，再按剩余 UTF-16 长度容纳新字符。代理对不能拆开，组合字素仍可能占多个位置。 |
| 字符校验 | 输入和聚焦粘贴按新增内容执行 `onValidateInput`、内置校验或 TMP 自定义校验器。单行过滤换行和制表符。全部拒绝时保留原文及选区，真正的删除操作仍可删除选区。 |
| 多行换行与选区 | Unity 原文可包含 CRLF、CR 或 LF。浏览器按 LF 显示，桥接会双向换算 UTF-16 选区位置，保留编辑范围外原有的换行格式。新输入的换行使用 LF。单个或连续的独立 CR 因编辑而紧邻 LF 时，这段独立 CR 会转为等量 LF，避免合并行。原生撤销或重做仅提供 LF，不能保证恢复被删除换行的原始字节。 |
| 页面焦点和粘贴 | 宿主网页控件主动获焦时不抢焦，包括可编辑的网页正文。空文本、只有文件或图片的剪贴板不会删除选区。父 CanvasGroup 禁止交互时停止自动编辑。 |
| 状态冲突 | 控件校验或业务回调改写结果时，以 Unity 接受的文本和选区为准。业务代码已写入新值时，迟到的旧事件不得覆盖它。 |
| 同帧编辑与切焦 | Canvas 收到粘贴后立即同步文本和选区。文本回调切换密码模式或行模式时立即更新代理。结算按键期间若切框、禁用、销毁或重新打开原框，旧会话不再转发该次复制或粘贴。 |
| 校验期间修改配置 | 回调收紧限长或切到单行时，按新规则检查本次插入。若新规则与已保留的内容冲突，放弃这次写入。拒绝输入时会将位于代理对中间的光标移至字符前，非空选区则向外对齐。 |
| 校验期间切换目标 | 校验回调切换焦点、直接改变控件选区、替换自身或改写原文时，中止本次插入，不继续使用旧校验器。保留业务回调做出的修改。 |
| TMP 自定义校验器 | 可通过 `ref text` 和 `ref pos` 覆盖或缩短原文，包括原文已达到长度上限的情况。按最终候选文字检查容量。直接改动控件选区会中止旧编辑。 |
| 数值框 | 移除选区后若首字符仍为负号，整数和小数校验不会在该负号前插入字符。 |
| 指针终止 | 同一次按下只认第一次匹配的释放或取消，忽略随后的兼容鼠标事件和失焦通知。触摸回退按触点标识匹配，另一根手指抬起不会提前结束当前拖选。两次按下之间未经过 Unity 更新时，旧手势待处理的释放和取消也不会沿用到新手势。 |

字体缺少字形时仍会显示方框，应给 TMP 配置字符覆盖与 fallback。
`InputType.Password`（含 `ContentType.Password`、`Pin` 及自定义密码模式）禁止通过浏览器复制、剪切或 `TryGetSelectedText` 导出明文；密码输入仍经过浏览器代理与 WebGL 内存，业务自行决定存储和传输策略。

## 全屏

从真实按钮点击的同步调用直接使用 Unity 全屏入口：

```csharp
Screen.fullScreen = !Screen.fullScreen;
Screen.SetResolution(Screen.width, Screen.height, true);
Screen.SetResolution(Screen.width, Screen.height, FullScreenMode.FullScreenWindow);
```

支持全屏重定向时，桥在页面上保留零尺寸的输入容器。进入 Unity 全屏时只将 Canvas 移入该容器，按绘制缓冲区宽高比调整 Canvas CSS 盒。退出或请求失败后恢复 Canvas 样式。若宿主页已将 Canvas 移到别处，则保留宿主页的新位置，否则恢复原位置。输入代理保持在原容器中，减少 DOM 移动造成的浏览器撤销历史丢失。宿主网页意外移除输入容器后，桥接在维护焦点时会重新挂接。网页里与 Unity 无关的全屏区域或指针锁保持独立。卸载桥接时移除容器并解除原 Canvas 的事件监听。
不要在等待协程、Task 或下一帧之后才请求全屏。iframe 需允许全屏；自定义模板 CSS、缩放和父节点依赖需单独验收。
直接让任意 HTML 节点全屏不属于本包保证的 Unity 入口。游戏若需恢复 Pointer Lock，应结束文本编辑后从新用户手势申请。

## 公开 API

```csharp
using Yvsim.WebGLInput;

bool browserAvailable = WebGLClipboardPasteBridge.IsAvailable;
bool editing = WebGLClipboardPasteBridge.IsBrowserTextInputActive;
bool inserted = WebGLClipboardPasteBridge.TryPasteIntoFocusedInput("示例文字");
bool selected = WebGLClipboardPasteBridge.TryGetSelectedText(out string selection);
```

`IsAvailable` 仅在 WebGL Player 为 true。纯 C# 的文本插入/选区 API 可在其他平台显式调用：

| API | 行为 |
| --- | --- |
| `TryPasteIntoFocusedInput(value)` | 处理当前 EventSystem 选中、已聚焦且可用的输入框。空文本、无目标或校验回调让本次编辑失效时返回 false。仅因字符校验全部拒绝时返回 true |
| `PasteIntoInput(component, value)` | 强制写入指定 TMP/uGUI 输入框；不要求聚焦/激活/Interactable，拒绝 readOnly/null |
| `TryGetSelectedText(out value)` | 获取当前聚焦非密码输入框的非空选区 |
| `TryGetSelectedText(component, out value)` | 获取指定受支持且非密码输入框的非空选区 |

`PasteIntoInput` 跳过字符校验，包括 uGUI 的 `onValidateInput`。调用前请自行过滤内容。写入会先设置光标再通知 `onValueChanged`，回调中改写的文本或选区会保留。需要按控件规则校验时使用 `TryPasteIntoFocusedInput`。uGUI 有长度限制时，桥接层会保留未选中的后缀。若业务刚刚降低限制，删除整个选区后剩余文本仍超限，则返回 false 并保留原文。

## 示例与回归

1. 在 Package Manager 安装 **Unity UI** 和 **TextMesh Pro**。执行 **Window > TextMeshPro > Import TMP Essential Resources**。示例使用传统输入模块，Active Input Handling 选 **Input Manager (Old)** 或 **Both**。
2. 在 **WebGL Input > Samples** 中导入 **WebGL Input Demo**，双击导入目录中的 `WebGLInputDemo.unity`，点击 **Play**。场景已包含 Camera、Canvas、EventSystem 和按钮，无需手动连线。
3. 左侧是 uGUI，右侧是 TMP。每列依次为单行提交、多行换行、多行提交和密码框。拖选文字时可在底部查看光标位置和选中长度。点击 **Hide fields** 再点击 **Show fields** 检查文本保留，点击 **Clear all** 清空全部输入框。
4. 测试中文时，选中 `Canvas/WebGL Input`，将项目自己的中文字体与 TMP 字体资源分别拖到 WebGL Input Sample 组件的 `uguiFont` 和 `tmpFont` 字段。默认英文界面使用 Unity 内置 Arial 和 TMP 的 LiberationSans SDF，未附带中文字体。
5. 验证浏览器输入时，把示例场景加入 Build Settings 并作为启动场景，构建 WebGL 后通过 HTTP/HTTPS 打开。使用 **Fullscreen** 切换全屏。编辑器可体验界面，浏览器输入桥和全屏切换需要 WebGL Player。

从 1.0.1 升级时，如果已导入旧版 Fullscreen Controls，请先备份自定义修改，避免两份 `WebGLInputFullscreenExample.cs` 同时存在。新版保留原脚本和 GUID。

[示例操作与三个全屏 API 的用法](Samples~/WebGL%20Input%20Demo/README.md)

### 回归测试

在包根目录执行以下回归测试。前两项需要 Node.js 18+，无 npm 依赖。第三项需要 Windows Edge，可通过 `EDGE_PATH` 指定安装位置，输出目录可自行指定。

```powershell
node "Tests~/JavaScript/YvsimWebGLInputJslibTests.cjs"
node "Tests~/JavaScript/YvsimWebGLInputGeneratedTests.cjs"
node "Tests~/JavaScript/YvsimWebGLInputEdgeTests.cjs" "../../Temps/RepairWebInput/EdgeNative"
```

事件测试覆盖 JS 桥接和卸载、快速连按、回调中再次切焦、旧键盘事件、拖选中的跨框撤销、混合换行的选区和替换，以及宿主页移除容器后的恢复。生成测试按文本、选区和操作组合比对参考结果，另枚举 Unicode 标量与事件排列，可用 `--report <新文件.json>` 保存统计。两项都使用模拟 DOM 和 Unity 回调。Edge 测试使用本地页面和独立配置目录，执行原生撤销、重做和焦点切换，输入法事件为合成事件。

Unity EditMode 测试需要 Test Framework、uGUI 和 TMP，并把 `com.yvsim.webgl-input` 加入项目 manifest 的 `testables`。
测试覆盖纯文本编辑、选区、输入事件和桥接边界；真实浏览器仍需检查中文组合、候选确认、复制/粘贴、双向拖选、
拖出释放、Ctrl/Cmd、三种 Line Type，以及窗口/全屏切换。浏览器、Unity 大版本、模板或输入法变化后重新验收。

在 WebGL Player 中，分别对 uGUI 和 TMP 验证以下场景。

| 操作 | 预期结果 |
| --- | --- |
| 在 A 框的 `onValueChanged` 中将焦点移到 B 框。Canvas 直接全屏时，在挂起的字符结算前触发复制或粘贴 | 字符只写入 A，旧操作不能复制 B 的选区或向 B 粘贴 |
| Canvas 收到粘贴后，在下一帧前继续输入，或者在文本回调里改成密码框或多行框 | 继续输入时保留粘贴内容。代理立即应用新模式 |
| 开始中文预编辑，进出全屏或临时移除再挂回输入容器，然后输入新的文字 | 不重复提交旧组合，新输入能继续传入 Unity |
| 分别在 uGUI 和 TMP 多行框输入“人”、回车、“仍”、回车、“W”。撤销时切入全屏，退出后继续撤销，再重做 | 能退回空白并恢复三行原文。多按一次撤销不改动另一列。撤销后输入新字，重做不会恢复旧分支 |

## 故障排查

英文可输入但中文不行：确认实际 WebGL Player、焦点与组件状态、构建包含 YvsimWebGLInput.jslib，并查看浏览器控制台。
中文显示方框：先核对复制出的实际文字，再检查字体。
全屏或框选偏移时，检查 iframe 权限及 Canvas 的 width/height、object-fit、transform、父容器 CSS 和系统 DPI。输入代理按有效根画布和输入框四角的屏幕包围盒定位，跳过已禁用的画布。屏幕空间画布未绑定相机时直接使用屏幕坐标，世界空间画布未绑定时回退到 `Camera.main`。
松开后仍拖选：确认 StandaloneInputModule 与旧输入系统可用，没有透明 HTML 元素截获鼠标事件。

## 许可证

代码使用 MIT License。

## 从 GitHub 安装

仓库：[com.yvsim.webgl-input](https://github.com/liuyan7669/com.yvsim.webgl-input)。仓库名与 UPM 包名一致。

在 Unity Package Manager 选择 Add package from git URL，输入：

```text
https://github.com/liuyan7669/com.yvsim.webgl-input.git#main
```

此地址跟随 main 分支。需要固定 1.0.2 源码时，将 `#main` 改为 `#v1.0.2`；Unity 官方依赖仍按 package.json 解析。

## 从 OpenUPM 安装

在 Unity 的 Project Settings > Package Manager 中添加 Scoped Registry：

- Name：OpenUPM
- URL：`https://package.openupm.com`
- Scope：`com.yvsim`

然后在 Package Manager 中通过 Add package by name 输入 `com.yvsim.webgl-input`，版本填 `1.0.2`。也可从 My Registries 中选择本包。Unity 官方依赖由 Unity 注册表提供。

如果已安装 OpenUPM CLI，可在工程根目录执行：

```sh
openupm add com.yvsim.webgl-input@1.0.2
```

[OpenUPM 包页面](https://openupm.com/packages/com.yvsim.webgl-input/)
