import { parseArgs } from 'node:util'
import { exportReview } from '../apps/runner/export.ts'
import { CheckoutChanged } from '../apps/runner/workspace.ts'
const { values } = parseArgs({
  options: {
    requirement: { type: 'string' },
    base: { type: 'string' },
    tree: { type: 'string' },
    to: { type: 'string' },
  },
})
const { VIBEONE_PROJECT: project, VIBEONE_REPOSITORY: repo, VIBEONE_CHECKOUTS: root } = process.env
const { requirement, base, tree, to } = values
if (!project || !repo || !root || !requirement || !base || !tree || !to) {
  console.error(
    'Set VIBEONE_PROJECT, VIBEONE_REPOSITORY and VIBEONE_CHECKOUTS. Supply --requirement, --base, --tree and --to NEW_DIRECTORY.',
  )
  process.exitCode = 1
} else {
  try {
    const result = await exportReview({ project, repo, root, requirement, base, tree, to })
    console.info(JSON.stringify(result, null, 2))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    console.error(
      code === 'EEXIST'
        ? 'Destination exists. Select a new --to directory.'
        : error instanceof CheckoutChanged
          ? 'Checkout changed. Review the current files before requesting another handoff.'
          : 'Review export failed. Check the repository, checkout, destination and 16 MiB non-empty patch limit.',
    )
    process.exitCode = 1
  }
}
