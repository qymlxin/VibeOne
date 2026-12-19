# 工作台加载与升级

7069835 版本的登录页即使未登录也会加载 619642 字节的工作台脚本。保留四横条品牌、侧栏、路由、文案和配色。登录后随项目概要并发获取需求界面或其他项目页面，配置与安装向导继续按需加载。复用现有 [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults) 加载方式，用独立标识缓存公共代码，和私有查询分开。

参考 [Vite 加载异常说明](https://vite.dev/guide/build#load-error-handling)和 [Fastify 静态文件实现](https://github.com/fastify/fastify-static)，HTML 每次重新核实版本，只长期缓存带内容指纹的静态文件。API 继续禁止缓存。脚本不可用时保留侧栏与导航，提供手动刷新并保留当前地址，提示先保存本地草稿。不自动刷新，不回显模块地址。接入前模拟慢速和离线状态验证原型，覆盖窄屏、明暗主题、键盘与减少动态效果。

生产构建检查覆盖未登录、两类页面的直达链接、页面切换、升级时动态加载失败、主动恢复和缓存响应头。核对首屏资源和入口脚本大小，保持构建工具的体积警告阈值不变。
