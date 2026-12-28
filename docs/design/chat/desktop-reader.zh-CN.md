# 本机文档阅读

[English](desktop-reader.md) · [交互原型](desktop-reader.html) · [原版文件预览](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/features/in-app-preview.md) · [桌面授权](tools.zh-CN.md)

## 范围

在 Pierre 源码查看器旁恢复排版阅读，参考 [VS Code Markdown 预览](https://github.com/microsoft/vscode/tree/main/extensions/markdown-language-features)。`dev.vibeone.reader` 是可裁剪的离线桌面 App。只申请 `workspace.read`，每次读取当前根目录下的一份 Markdown、MDX、HTML 或 SVG。复用 Rust 文件读取能力，返回前复查目录与授权。只接收 256 KiB 以内完整的 UTF-8 文本。没有目录列表、文件修改、模型、桌面服务、远程访问或持久化副本。未启用时源码浏览和独立的位图预览仍可使用。

## 布局

沿用中性色、13 像素控件和蓝色焦点，限制正文行宽。可从已启用的工具栏、搜索结果或最近读取的文件打开。首行输入相对路径，回车重新读取。第二行切换阅读与源码，切换无需重读。显示当前文件名。长路径换行，表格与代码在文档内滚动，320 像素宽时仍能使用各项操作。提供加载、空白、类型不符、超限、重试、排版失败与查看源码。指向同目录或下级文档的链接显示为按钮，点击后重新授权读取并可返回。外链保持纯文本。可选中代码块手动复制。SVG 支持网格、浅色、深色画布和重播。偏好只在此标签内生效。关页、切换目录或停用时释放内容。

## 数据处理

- 使用 [Marked](https://marked.js.org/) 解析 Markdown 的 GFM 表格和任务项，MDX 只按文本与 Markdown 处理。把生成的不受信任标记和 HTML 交给临时离线 Worker 中的 [parse5](https://parse5.js.org/)，限制时间、大小、深度和节点数。React 仅重建允许的结构与文字。排除页面样式、脚本、嵌入、表单、事件、内联 SVG、外部资源和任意属性。禁止挂载文档 HTML 或执行 JSX。
- SVG 只作为独立[图片](https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_as_an_image)显示。不插入页面节点、文档框架或可执行脚本。拒绝实体声明与内嵌活动资源。切到源码或隐藏标签时移除图片。重播重新加载本机图片。脚本绘图和完整 HTML 应用需另行运行。
- 发布前检查双主题、窄屏、键盘、常规表格和任务项、选中代码、相邻文档跳转、外链、文件缺失、超限与停用。分别构建只含阅读器和不含阅读器的版本，再用临时文件验证打包程序。没有新增 Host 接口或模型设置。
