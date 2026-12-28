import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { allowedPath } from './settings.ts'

export type Prompt =
  | {
      id: string
      tool: 'Edit' | 'Write'
      path: string
      bytes: number
      removed: number
      all: boolean
    }
  | { id: string; tool: 'AskUserQuestion'; questions: Question[] }

function clean(text: string, max: number) {
  return Buffer.byteLength(text) <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)
}
function field(max: number) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !!s.trim() && clean(s, max))
}
const option = z.object({
  label: field(160),
  description: z
    .string()
    .max(512)
    .refine((s) => clean(s, 512))
    .default(''),
})
const question = z.object({
  question: field(1024),
  multiSelect: z.boolean(),
  options: z
    .array(option)
    .min(2)
    .max(4)
    .refine((a) => new Set(a.map((x) => x.label)).size === a.length),
})
type Question = z.infer<typeof question>
const form = z
  .array(question)
  .min(1)
  .max(4)
  .refine((a) => new Set(a.map((x) => x.question)).size === a.length)
const answer = z.union([
  z.strictObject({ choices: z.array(z.number().int().min(0).max(3)).min(1).max(4) }),
  z.strictObject({ text: field(1024) }),
])
export const decision = z.strictObject({
  id: z.string().uuid(),
  allow: z.boolean(),
  answers: z.array(answer).min(1).max(4).optional(),
})
export type Decision = z.infer<typeof decision>
export type Ask = (request: Prompt, signal: AbortSignal) => Promise<Decision>

export function describe(
  cwd: string,
  edit: boolean,
  tool: string,
  args: Record<string, unknown>,
): Prompt | undefined {
  const id = randomUUID()
  if (tool === 'AskUserQuestion') {
    const parsed = form.safeParse(args.questions)
    if (
      !parsed.success ||
      !Object.keys(args).every((k) =>
        ['questions', 'answers', 'annotations', 'metadata'].includes(k),
      ) ||
      [args.answers, args.annotations].some(
        (v) =>
          v !== undefined &&
          (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== 0),
      )
    )
      return
    return { id, tool, questions: parsed.data }
  }
  const raw = args.file_path
  if (
    !edit ||
    (tool !== 'Edit' && tool !== 'Write') ||
    typeof raw !== 'string' ||
    !isAbsolute(raw) ||
    !Object.keys(args).every((key) =>
      (tool === 'Edit'
        ? ['file_path', 'old_string', 'new_string', 'replace_all']
        : ['file_path', 'content']
      ).includes(key),
    ) ||
    raw.split(/[\\/]/).includes('..') ||
    !allowedPath(cwd, raw)
  )
    return
  const path = relative(cwd, resolve(cwd, raw)).split(sep).join('/')
  if (
    !path ||
    !clean(path, 512) ||
    /[:\\]/.test(path) ||
    path.split('/').some((p) => !p || p.startsWith('.') || p.trim() !== p)
  )
    return
  const next = tool === 'Edit' ? args.new_string : args.content
  const old = tool === 'Edit' ? args.old_string : ''
  if (
    typeof next !== 'string' ||
    typeof old !== 'string' ||
    Buffer.byteLength(next) > 1048576 ||
    Buffer.byteLength(old) > 1048576 ||
    (args.replace_all !== undefined && typeof args.replace_all !== 'boolean')
  )
    return
  return {
    id,
    tool,
    path,
    bytes: Buffer.byteLength(next),
    removed: Buffer.byteLength(old),
    all: tool === 'Edit' && args.replace_all === true,
  }
}

export function answersFor(prompt: Prompt, reply: Decision) {
  if (
    !reply.allow ||
    prompt.id !== reply.id ||
    prompt.tool !== 'AskUserQuestion' ||
    !reply.answers ||
    reply.answers.length !== prompt.questions.length
  )
    return
  const answers: Record<string, string> = Object.create(null)
  for (const [i, q] of prompt.questions.entries()) {
    const value = reply.answers[i]
    if (!value) return
    if ('text' in value) {
      answers[q.question] = value.text
    } else {
      const indexes = value.choices
      if (
        (!q.multiSelect && indexes.length !== 1) ||
        new Set(indexes).size !== indexes.length ||
        indexes.some((k) => !q.options[k])
      )
        return
      const labels = indexes.map((k) => q.options[k]!.label)
      answers[q.question] = labels.join(', ')
    }
  }
  return answers
}

function containsSecret(value: unknown, secrets: string[]): boolean {
  if (typeof value === 'string') return secrets.some((s) => !!s && value.includes(s))
  return (
    !!value &&
    typeof value === 'object' &&
    Object.values(value).some((v) => containsSecret(v, secrets))
  )
}

// Serialize callbacks, including parallel SDK tool calls. Only the heartbeat
// carrying the matching prompt is allowed to complete the active wait.
export class Decisions {
  #active?: { prompt: Prompt; settle: (answer: Decision) => void }
  #tail: Promise<void> = Promise.resolve()
  #count = 0
  readonly #signal: AbortSignal
  readonly #secrets: string[]
  readonly #abort: () => void
  constructor(signal: AbortSignal, secrets: string[], abort: () => void) {
    this.#signal = signal
    this.#secrets = secrets
    this.#abort = abort
  }
  get current() {
    return this.#active?.prompt
  }
  ask: Ask = (prompt, signal) => {
    const deny = { id: prompt.id, allow: false }
    if (this.#count >= 64 || containsSecret(prompt, this.#secrets)) return Promise.resolve(deny)
    this.#count++
    const next = this.#tail.then(
      () =>
        new Promise<Decision>((resolve) => {
          const stop = AbortSignal.any([signal, this.#signal])
          if (stop.aborted) {
            resolve(deny)
            return
          }
          const settle = (answer: Decision) => {
            clearTimeout(timer)
            stop.removeEventListener('abort', cancel)
            this.#active = undefined
            resolve(answer)
          }
          const cancel = () => {
            settle(deny)
            if (!this.#signal.aborted) this.#abort()
          }
          const timer = setTimeout(cancel, 185_000)
          stop.addEventListener('abort', cancel, { once: true })
          this.#active = { prompt, settle }
        }),
    )
    this.#tail = next.then(() => {})
    return next
  }
  deliver(sent: Prompt | undefined, response: Decision) {
    const pending = this.#active
    if (!pending || sent !== pending.prompt || response.id !== sent.id || this.#signal.aborted)
      return false
    const parsed = decision.safeParse(response)
    if (!parsed.success) return false
    pending.settle(parsed.data)
    return true
  }
}
