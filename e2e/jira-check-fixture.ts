// Keep verification out of shared demo projects and their sign-in budgets.
export function setupJiraCheck(config: { users: unknown[]; projects: unknown[] }) {
  config.users.push(
    { id: 'jira_check_admin', key: 'USER_JIRA_CHECK_ADMIN' },
    { id: 'jira_check_viewer', key: 'USER_JIRA_CHECK_VIEWER' },
  )
  config.projects.push({
    id: 'JIRACHECK',
    name: 'Jira 工单验收',
    members: [
      { id: 'jira_check_admin', name: '工单管理员', roles: ['admin'] },
      { id: 'jira_check_viewer', name: '工单观察员', roles: ['viewer'] },
    ],
    jira: {
      site: 'https://example.atlassian.net',
      projectId: '10007',
      projectKey: 'SHOP',
      label: 'delivery',
      secret: 'JIRA_CHECK_SIGNATURE',
    },
  })
}
