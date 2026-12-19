import { useState } from 'react'
import { Installer } from './install-study.tsx'
import { HostPlanner, InstallModes } from '../../apps/web/src/host-install.tsx'
import { blankHost, mock } from './host-demo.ts'
export function HostStudy() {
  const [draft, edit] = useState(blankHost)
  const [value, choose] = useState('linux')
  return (
    <Installer
      content={
        <>
          <p className="install-desc">原型演练 · 文件不可用于实际部署</p>
          {value === 'linux' ? (
            <HostPlanner
              input={draft}
              initial={blankHost}
              update={edit}
              choose={choose}
              prepare={mock}
            />
          ) : (
            <section className="install-plan">
              <InstallModes value={value} choose={choose} />
            </section>
          )}
        </>
      }
    />
  )
}
