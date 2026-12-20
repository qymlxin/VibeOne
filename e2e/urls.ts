export const port = Number(process.env.VIBEONE_TEST_PORT ?? 47831)
export const demoUrl = 'http://127.0.0.1:' + port
export const privateUrl = 'http://127.0.0.1:' + (port + 1)
export const freshUrl = 'http://127.0.0.1:' + (port + 2)
