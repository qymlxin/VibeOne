// Local editor hints for this example. The Host controls actual access.
export interface DraftApp {
  readonly apiVersion: '0.1'
  activate(context: {
    readonly commands: { register(id: 'draft', command: () => void): void }
    readonly panels: { register(id: 'guide', render: () => unknown): void }
    readonly services: {
      readonly composer: { insertText(text: string): void }
      readonly ui: { element(tag: string, props: null, ...children: string[]): unknown }
    }
  }): void
}
