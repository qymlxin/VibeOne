// This bridge is injected only into the personal app's main chat frame.
// It opens trusted UI. No method returns grants, paths or provider details.
declare global {
  interface Window {
    vibeonePersonal?: { open(project: string): void; quit(): void }
  }
}
const bridge = typeof window === 'undefined' ? undefined : window.vibeonePersonal
export const personalApp =
  bridge &&
  window.location.origin === 'http://127.0.0.1:4331' &&
  typeof bridge.open === 'function' &&
  typeof bridge.quit === 'function'
    ? bridge
    : undefined
