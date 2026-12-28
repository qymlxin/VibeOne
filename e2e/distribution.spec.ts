import { test, expect } from '@playwright/test'
import { privateUrl } from './urls.ts'
import { checkBrowserNotices } from '../scripts/browser-notices.ts'

test('a buyer can retrieve the exact browser notices without signing in', async ({ request }) => {
  const response = await request.get(privateUrl + '/THIRD_PARTY_NOTICES.json')
  expect(response.ok()).toBeTruthy()
  expect(response.headers()['content-type']).toContain('application/json')
  expect(response.headers()['set-cookie']).toBeUndefined()
  const notices = (await response.json()) as Parameters<typeof checkBrowserNotices>[0]
  checkBrowserNotices(notices)
  for (const item of notices.filter((entry) => entry.name.startsWith('@fontsource-variable/'))) {
    expect(item.identifier).toBe('OFL-1.1')
    expect(
      item.files.some(
        (x) => x.text.includes('Copyright') && x.text.includes('SIL Open Font License'),
      ),
    ).toBeTruthy()
  }
  expect(notices.find((x) => x.name === 'tslib')?.files.map((x) => x.name)).toContain(
    'CopyrightNotice.txt',
  )
  expect(
    notices.some(
      (item) => item.name.startsWith('@openai/') || item.name.startsWith('@anthropic-ai/'),
    ),
  ).toBeFalsy()
})
