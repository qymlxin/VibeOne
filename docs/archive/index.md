---
layout: home
title: VibeOne 文档中心
titleTemplate: 多 Agent 协同编码工作台

hero:
  name: VibeOne
  text: 纯 Rust 微内核驱动的 AI Coding 协同工作台
  tagline: 融合单聊闲聊、带预设的动态拟人 Agent、带不可删除 Master 总控指挥官的 Agent Team、实时交错对话流与应用内全能文件预览。
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 了解单聊与 Agent Team
      link: /guide/direct-chat-agent-team
    - theme: alt
      text: 系统架构总览
      link: /architecture/overview

features:
  - title: 单聊、Agent 与 Agent Team
    details: 清晰区分轻量闲聊与具备角色预设的专属 Agent；支持一键「单聊转 Agent」并保留历史上下文；每个 Agent Team 默认配备不可删除的 Master 总控指挥官。
  - title: 实时交错执行时间线
    details: 严格按事件真实顺序交错呈现助手播报、实时灰色 Markdown 思考链、Base64/ANSI 净化终端命令、执行计划清单与文件 Diff，配左侧鱼眼阅读刻度尺。
  - title: 应用内全能文件预览
    details: 左键点击链接直接在应用内预览 SVG 动画、HTML 交互页、Markdown 文档、图片与 Shiki 高亮源码，随时「预览 / 源码」一键切换，右键支持系统打开与访达定位。
  - title: 紧凑型 Editorial Cobalt 工作台
    details: 通栏顶栏 + 无缝三栏高密度布局，支持 120fps 零重渲染分隔条拖拽与拖窄自动收起，深度适配亮色与暗色双主题。
  - title: 纯 Rust 核心 + 极简 TS Electron 壳层
    details: 会话存储、ACP v2 长驻会话池、ReAct 推理、portable-pty 交互终端与局域网远程服务全部由单一 Rust Daemon 承载，Electron 仅负责原生展示与 WebContentsView 浏览器。
  - title: 桌面、CLI 与移动端实时互通
    details: 共享本地 Daemon 与 WebSocket 事件总线，终端执行 vibeone attach 即可无缝接管桌面端对话，同时支持手机局域网扫码配对审批。
---
