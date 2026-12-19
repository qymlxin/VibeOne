import { useRef } from 'react'
import { Installer } from './install-study.tsx'
import { downloadJson } from '../../apps/web/src/download.ts'
import type { Build, RecordBook } from '../../packages/contracts/handover.ts'
import { Handover } from './handover-view.tsx'
import './install-shell.css'
const release: Build = {
  format: 'io.vibeone.release.v3',
  version: '0.3.1',
  revision: 'f'.repeat(40),
  sourceFiles: 635,
  image: {
    os: 'linux',
    architecture: 'arm64',
    id: 'sha256:' + '2'.repeat(64),
    tag: 'vibeone:0.3.1-ffffffffffff-arm64',
  },
}
export function HandoverStudy() {
  const example = useRef<RecordBook | undefined>(undefined)
  return (
    <Installer
      initial
      acceptance={
        <Handover
          practice
          release={release}
          download={(data, mode) => {
            const text = JSON.stringify({
              exercise: true,
              kind: mode,
              book: mode === 'full' ? data : undefined,
            })
            if (mode === 'full') example.current = data
            downloadJson(new TextEncoder().encode(text), 'example-' + mode + '.json')
          }}
          read={async (file, scope) => {
            const expected = example.current
            if (
              !expected ||
              file.size > 1024 * 1024 ||
              expected.environment !== scope.environment ||
              scope.fingerprint !== expected.fingerprint ||
              (await file.text()) !==
                JSON.stringify({ exercise: true, kind: 'full', book: expected })
            )
              throw Error()
            return expected
          }}
        />
      }
    />
  )
}
