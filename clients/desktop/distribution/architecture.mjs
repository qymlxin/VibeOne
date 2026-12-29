import { execFileSync } from 'node:child_process'

export function verifyAppleSilicon(file) {
  // Xcode 16 consumes all arguments after -verify_arch as architecture names.
  execFileSync('/usr/bin/lipo', [file, '-verify_arch', 'arm64'])
}
