import './tree-check.css'
const title = {
  pending: '等待 Git 树核对',
  noCheckpoint: '缺少可用的编码检查点',
  missing: 'CI 未上报 Git 树',
  different: 'Git 树不一致',
  matched: 'Git 树一致',
}
const hint = {
  pending: '在隔离检出中完成编码，应用已核对的补丁。让 CI 提交实际构建的根树标识。',
  noCheckpoint: '检查最近一次编码执行。需要成功完成且有文件变更的检查点，再重新构建。',
  missing: '让 CI 读取实际构建提交的根树标识，填入 customData.tree 后重新上报。',
  different: '检查构建分支、补丁和合并改动。请从已核对的文件重新构建。',
  matched: 'CI 上报的文件快照与执行器记录一致。仍需核对构建来源和测试结果。',
}
export function TreeCheck({
  status,
  tree,
  expected,
  run,
}: {
  status: keyof typeof title
  tree?: string
  expected?: string
  run?: string
}) {
  return (
    <details className={'tree-check ' + status} key={status}>
      <summary>{title[status]}</summary>
      <p>{hint[status]}</p>
      {(expected || tree || run) && (
        <dl>
          {run && (
            <>
              <dt>编码执行</dt>
              <dd>
                <code>{run}</code>
              </dd>
            </>
          )}
          {expected && (
            <>
              <dt>执行器根树</dt>
              <dd>
                <code>{expected}</code>
              </dd>
            </>
          )}
          {tree && (
            <>
              <dt>CI 根树</dt>
              <dd>
                <code>{tree}</code>
              </dd>
            </>
          )}
        </dl>
      )}
    </details>
  )
}
