import { join } from 'node:path'
import { checkedText, localSocket, type Invoke } from './platform.ts'
export interface SupervisorSettings {
  name: string
  home: string
  config: string
  checksum: string
}
export function supervisor({ name, home, config, checksum }: SupervisorSettings, run: Invoke) {
  const file = 'supervisor.sock'
  const address = 'unix://' + join(home, file)
  // Only a minimal client file is allowed. Never import a server config, credentials or extensions.
  async function execute(action: 'status' | 'restart', signal?: AbortSignal) {
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(name) || name === 'all')
      throw Error('Expected one Supervisor program')
    const text = (await checkedText(config, checksum)).replaceAll('\r\n', '\n').trim()
    if (text !== '[supervisorctl]\nserverurl=' + address)
      throw Error('Use a dedicated local supervisorctl file')
    await localSocket(home, file)
    return run('supervisorctl', ['-c', config, '-s', address, action, name], {
      signal,
      seconds: action === 'restart' ? 60 : 8,
    })
  }
  return {
    async online() {
      const line = await execute('status')
      const match = /^([a-z][a-z0-9_-]*)[ \t]+RUNNING[ \t]+pid ([1-9][0-9]*),[^\r\n]*$/.exec(line)
      return !!match && match[1] === name
    },
    async restart(signal: AbortSignal) {
      await execute('restart', signal)
    },
  }
}
