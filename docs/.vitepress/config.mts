// VitePress 站点配置文件（可直接用于 `vitepress dev docs` / `vitepress build docs` 部署）
export default {
  lang: "zh-CN",
  title: "VibeOne",
  description: "纯 Rust 微内核驱动的紧凑型多 Agent 协同编码工作台",
  cleanUrls: true,
  lastUpdated: true,

  // 忽略历史内部过程稿，聚焦正式对外文档路径
  srcExclude: [
    "agents/**",
    "research/**",
    "design-demos/**",
    "tools/**",
  ],

  head: [
    [
      "link",
      {
        rel: "icon",
        href: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='22' fill='%2318191d'/%3E%3Crect x='18' y='23' width='64' height='10' rx='5' fill='%23ffffff'/%3E%3Crect x='26' y='39' width='48' height='10' rx='5' fill='%23ffffff'/%3E%3Crect x='34' y='55' width='32' height='10' rx='5' fill='%23ffffff'/%3E%3Crect x='41' y='71' width='18' height='10' rx='5' fill='%23818cf8'/%3E%3C/svg%3E",
      },
    ],
  ],

  themeConfig: {
    siteTitle: "VibeOne",
    nav: [
      { text: "快速开始", link: "/guide/getting-started" },
      { text: "单聊与 Agent Team", link: "/guide/direct-chat-agent-team" },
      { text: "核心功能", link: "/features/conversation-timeline" },
      { text: "系统架构", link: "/architecture/overview" },
    ],

    sidebar: [
      {
        text: "入门指南",
        items: [
          { text: "快速开始与环境配置", link: "/guide/getting-started" },
          { text: "单聊、Agent 与 Agent Team", link: "/guide/direct-chat-agent-team" },
        ],
      },
      {
        text: "核心功能详解",
        items: [
          { text: "对话流与执行轨迹", link: "/features/conversation-timeline" },
          { text: "应用内全能文件预览", link: "/features/in-app-preview" },
          { text: "紧凑工作台与右侧上下文面板", link: "/features/workbench-layout" },
          { text: "插件扩展与局域网远程接入", link: "/features/plugins-and-remote" },
        ],
      },
      {
        text: "架构与工程参考",
        items: [
          { text: "v2 纯 Rust 微内核架构", link: "/architecture/overview" },
        ],
      },
    ],

    outline: {
      level: [2, 3],
      label: "页面导航",
    },

    docFooter: {
      prev: "上一篇",
      next: "下一篇",
    },

    search: {
      provider: "local",
      options: {
        translations: {
          button: { buttonText: "搜索文档" },
          modal: {
            noResultsText: "未找到匹配文档",
            resetButtonTitle: "清空搜索条件",
            footer: { selectText: "选择", navigateText: "切换", closeText: "关闭" },
          },
        },
      },
    },

    footer: {
      message: "基于 Rust 微内核与极简 TypeScript Electron 壳层构建",
      copyright: "Copyright © VibeOne",
    },
  },
};
