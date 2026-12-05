# `@vibeone/plugin-sdk`

VibeOne 插件官方开发套件与 CLI 工具链，支持开发：

- **工作区面板插件**（`defineApp`）
- **工具扩展插件**（`defineTool`）
- **模型适配器插件**（`defineModel`）
- **可插拔 Agent Loop 插件**（`defineAgentLoop`）

## 快速上手

```bash
# 1. 创建插件项目（支持 panel / tool / loop 模板）
npx @vibeone/plugin-sdk init my-plugin --template panel
cd my-plugin
npm install

# 2. 零配置打包与校验
npx vibeone-plugin build
npx vibeone-plugin validate
```

## 极简 `plugin.json` 示例

```json
{
  "id": "dev.acme.hello",
  "name": "工作区面板",
  "version": "0.1.0",
  "app": "dist/app.mjs",
  "panels": [{ "id": "main", "title": "示例", "icon": "blocks" }]
}
```

打包完成后，直接在 VibeOne 桌面端 **设置 → 插件 → 从本地安装** 中选择插件目录即可启用。
