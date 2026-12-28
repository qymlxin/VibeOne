# 本地文本引用

[English](references.md) · [交互原型](../../../prototype/delivery/chat-references.html) · [原版输入区](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/composer-interactions.md)

可选 App 恢复从用户明确选择的文件中按相对路径搜索。采用浏览器的[文件夹选择器](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory)和[相对路径](https://developer.mozilla.org/en-US/docs/Web/API/File/webkitRelativePath)接口。参考 [react-dropzone](https://github.com/react-dropzone/react-dropzone) 的显式选择与拒绝提示，通过现有 App 0.1 元素工厂使用浏览器原生控件，无额外依赖或原生桥接。浏览器不支持选择文件夹时仍可多选文件。

命令弹窗提供两个选择入口、路径检索、紧凑的文件与相对目录列表，以及单文件预览。明暗主题沿用工作台色板，窄屏时控件自然换行。保留键盘焦点提示，播报空态、读取中和错误。可在可编辑预览中选取一段并保留，或手动修改。插入前显示 UTF-8 字节数。权限仅为 `composer.write`。用户点击插入命令才将核对过的文本追加到草稿或替换[输入框快捷指令](composer-apps.zh-CN.md)。单个文件只插入核对过的片段。

应用 1.1 支持精确、前缀、子串和有序缩写匹配，按优先级排序。可逐层浏览用户选中的文件集合。清空筛选后可单独生成可编辑的本层清单，不打开任何文件正文。最多列出 60 个符合条件的名称，省略选择时的根目录，以斜杠区分子目录，如未列全则提示额外省略数量。发送由用户另行决定。停用插件后仍可使用普通输入区。

一次最多接收浏览器选择的 2,048 项，最多展示 60 条匹配结果。读取前检查相对路径的各段、文本扩展名白名单和文件大小。跳过隐藏项、常见凭据文件、生成目录和有歧义的路径。每次只读取点选的一份文件，上限 128 KiB。拒绝非法 UTF-8、二进制控制字符、空白文本和明显的私钥材料。引用不能超过 32,000 字节消息上限。App 无权读取已有草稿，合并后由宿主检查总字节数。插件不上传、执行、持久化或记录文件。浏览器可枚举用户所选文件夹的元数据。请只选已审核的文件，插入前检查敏感信息，文件名检查无法识别所有秘密。

插入失败时保留预览以便继续修改。重新选择、关闭弹窗、成功插入或销毁作用域时释放文件引用并[中止在途读取](https://developer.mozilla.org/en-US/docs/Web/API/FileReader/abort)。迟到的读取结果无法恢复已清空的预览。用合成文件测试这些状态转换，在 Chrome 验证明暗主题和键盘焦点，并在标准命令弹窗中检查打包后的 App。

## 目录验证

使用包含中文文件名、下级目录和过滤项的临时目录，操作真实的[文件选择器](https://playwright.dev/docs/input#upload-files)。Linux 流水线安装与[仓库锁定的 Playwright 版本匹配的 Chromium](https://playwright.dev/docs/browsers)，避免运行环境升级带来的漂移。也保留 `VIBEONE_BROWSER=chrome` 真实桌面 Chrome 检查。确认选择器可见且已启用目录模式，再选择目录。验证实际目录清单、筛选、逐层进入、键盘预览、仅含名称的草稿以及轮次数不变。不向应用注入合成文件列表，不跳过此项检查。
