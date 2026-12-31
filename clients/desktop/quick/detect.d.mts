type FileSnapshot = { path: string; target: string; identity: string }
export type Executable = FileSnapshot & { node?: FileSnapshot }
export type Executables = Partial<Record<'codex' | 'claude', Executable>>
export function detector(
  home: string,
  path?: string,
  system?: string[],
): () => Promise<{ codex: Executable | null; claude: Executable | null }>
export function verifyExecutables(
  value: unknown,
  selection: { home: string; workspace: string; codex: boolean; claude: boolean },
): asserts value is Executables
