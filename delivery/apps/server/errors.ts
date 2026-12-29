export class Problem extends Error {
  statusCode: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.statusCode = status
    this.code = code
  }
}
export function requireThat(
  value: unknown,
  message: string,
  status = 422,
  code = 'invalid_action',
): asserts value {
  if (!value) throw new Problem(status, code, message)
}
export function conflict(message = '内容已更新，请刷新并核对后重试'): never {
  throw new Problem(409, 'conflict', message)
}
export function notFound(): never {
  throw new Problem(404, 'not_found', '未找到记录或无权查看')
}
export function forbidden(): never {
  throw new Problem(403, 'forbidden', '当前身份没有此操作权限')
}
