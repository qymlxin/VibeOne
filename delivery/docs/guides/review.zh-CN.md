# 将核对过的改动提交为评审草稿

在安装了 Git 和 VibeOne 的独立运维账号下使用可选的草稿发布工具。在项目中启用[合并核验](integration.zh-CN.md#核对仓库合并记录)。网页服务只需读取权限。网页服务和 SDK 执行器均不应接触草稿发布令牌。保留人工评审和分支保护。创建草稿可能触发通知与 CI。

## 1. 在可信评审机绑定项目

在所有仓库和导出目录外新建持久化目录，如 `/srv/review/host`，权限为 `0700`，仅所有者可访问。一个团队共用一个支持独占创建文件和持久写入的目录。从仓库管理员处独立获取目标字段，按实际大小写创建 `target.json`。切勿从收到的评审单生成这份文件。

```json
{
  "provider": "github",
  "projectId": 88,
  "projectUrl": "https://github.com/Example/orders",
  "branch": "main"
}
```

GitLab 选择 `gitlab`，填写部署在域名根路径的 GitLab 主机上的 HTTPS 项目地址。另行交付 `publisher.token`，为单行普通文件，权限 `0600`，仅所有者访问。命令行禁止传令牌。GitHub 限制到指定仓库，授权[读取内容](https://docs.github.com/en/rest/branches/branches#get-a-branch)与[写入拉取请求](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request)，确认所用套餐支持草稿。GitLab 使用独立、定期过期的[项目令牌](https://docs.gitlab.com/user/project/settings/project_access_tokens/)，权限限于读取项目与分支及创建合并请求所需范围。限制出站访问到必要的 API 主机。

## 2. 核对补丁并在本地提交

在「AI 协作」中打开有改动的成功记录。在执行器[导出补丁](workflow.zh-CN.md)，从下一个折叠区另行下载评审单。对照工作台的初始提交、目录树及文件数。私下移交。检查代码与敏感文件，隔离执行测试，按企业流程发布同仓库的独立分支。用一个直接基于初始提交的已核对提交。草稿工具不会推送。

在评审机的 交付模块根目录（`delivery/`）运行，替换实际路径和分支。`check` 使用一次性 Git 存储离线核对。使用包含该分支的可信完整本地克隆。核对的是分支提交，未暂存的修改不参与。

```sh
HOST=/srv/review/host
SOURCE=review/SHOP-1
set -- --repo /srv/review/orders --source "$SOURCE" \
  --ticket /srv/review/tickets/SHOP-1.review.json --from /srv/review/exports/SHOP-1
npm run -s review -- check "$@"
npm run -s review -- plan "$@" --host "$HOST"
```

## 3. 确认一次并保留回执

`plan` 读取项目、查找已有请求并核对两端分支。仅就绪方案提供批准摘要。查看每个字段，包括准确的外发内容并保留记录。获准发布后，在同一终端将 `APPROVAL` 设为该摘要，执行以下命令一次。摘要用于绑定输入，批准人身份与授权依企业变更记录留存。

```sh
npm run -s review -- open "$@" --host "$HOST" --confirm "$APPROVAL"
```

主机在发一次 POST 前独占记录本次来源分支。完成后验证草稿并重新读取两端分支。结果不确定时保留 `attempt-*.json` 和 `receipt-*.json`，仅查询，不重发。

```sh
npm run -s review -- inspect --host "$HOST" --source "$SOURCE"
```

退出码 2 表示未找到匹配请求，退出码 1 需人工排查。先在仓库核对活动记录，再决定后续动作。草稿不能代替审批。按企业流程完成评审，最终标题保留 `[SHOP-1]` 前缀，并由可信 CI 上报合并后的真实提交、目录树和评审编号。详见[设计及限制](../design/delivery/review-drafts.zh-CN.md)。
