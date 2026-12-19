import { expect, type Page } from '@playwright/test'
export function desk(page: Page) {
  const dialog = page.getByRole('dialog')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const fill = (name: string, value: string) => dialog.locator('[name="' + name + '"]').fill(value)
  const choose = (name: string, value: string) =>
    dialog.locator('[name="' + name + '"]').selectOption(value)
  async function submit(name?: string) {
    const action = dialog.locator('button[type=submit].primary')
    if (name) await expect(action).toHaveText(name)
    await action.click()
    await expect(dialog).toBeHidden()
  }
  async function approve(name: string, reason: string) {
    await click(name)
    await fill('reason', reason)
    await submit()
  }
  return { dialog, button, click, fill, choose, submit, approve }
}
