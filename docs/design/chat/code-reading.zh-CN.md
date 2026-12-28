# 代码块与回答原文

[English](code-reading.md) · [原型](code-reading.html) · [旧版输入与历史](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/core-functions.md) · [react-markdown](https://github.com/remarkjs/react-markdown) · [Clipboard API](https://www.w3.org/TR/clipboard-apis/)

复用按需加载的回答渲染模块，只读当前消息。无需向插件开放整份回答，也无需调整 Host、SDK 或 Electron。排版模块不可用时保持纯文本回退。回答末尾在正常排版和实际收到的 Markdown 原文之间切换。不展示内部推理，不外取链接、字体、图片或语法库。

代码块使用轻量工具栏，按顺序显示语言、行数、折叠、换行、复制。保留缩进和空行。只有用户主动操作时，才把代码纯文本复制到剪贴板，去掉 Markdown 渲染器补上的一个结尾换行。代码独立滚动并限制高度，允许手动选择，320 像素下也能看到键盘焦点。差异块以颜色辅助识别新增、删除和位置，保留文字标志。其他语言保持原文。禁止注入 HTML、写文件和运行代码。

测试超长行、多行、原文切换、折叠与换行、可疑控制字符、远端图片及标记、剪贴板成功与拒绝、流式变化和键盘导航。失败在原位置提示。内容变化时清理复制反馈。遵循系统主题、等宽字体和减少动画偏好。
