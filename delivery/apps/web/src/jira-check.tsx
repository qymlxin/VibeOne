import './jira-check.css'

export function JiraCheck({ project }: { project: string }) {
  return (
    <details className="jira-guide">
      <summary>升级前核对收件条件</summary>
      <div>
        <p>
          仅收带指定标签的新工单。<code>issue.fields.security</code> 必须明确为 <code>null</code>
          。缺少该字段会返回 HTTP 422，受限工单和评论会跳过。
        </p>
        <p>
          在新版源码目录运行。请将 <code>INSTANCE</code> 设为实例目录，<code>EVENT</code>{' '}
          设为本机创建事件样本的 JSON 文件路径。
        </p>
        <code className="jira-local" dir="ltr">
          npm run --silent jira:check -- <span>--dir "$INSTANCE"</span>{' '}
          <span>--project {project}</span> <span>--sample "$EVENT"</span>
        </code>
        <p>
          仅检查样本结构，不验证签名和实际权限。请勿补写字段。若渠道缺项，请停用该入口，核实授权后改用
          CloudEvents 或人工收件。
        </p>
      </div>
    </details>
  )
}
