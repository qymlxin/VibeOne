// Manual ZIP fixture only. Rust can write the prefix, address and newline
// separately. Check the first line without retaining arbitrary child output.
const ready = Buffer.from('VibeOne local Host listening on 127.0.0.1:4331\n')

export function waitForTemporaryHost(child, timeout = 10000) {
  const input = child.stderr
  return new Promise((resolve, reject) => {
    let offset = 0
    const timer = setTimeout(() => finish('timed out'), timeout)
    function finish(issue) {
      clearTimeout(timer)
      input.off('data', read)
      input.off('end', stopped)
      input.off('close', stopped)
      input.off('error', stopped)
      child.off('exit', stopped)
      child.off('error', stopped)
      input.resume()
      if (issue) reject(Error('Temporary Host readiness check ' + issue))
      else resolve()
    }
    function stopped() {
      finish('ended early')
    }
    function read(chunk) {
      for (const byte of chunk) {
        if (byte !== ready[offset]) return finish('received an unexpected first line')
        if (++offset === ready.length) return finish()
      }
    }
    if (
      child.exitCode !== null ||
      child.signalCode !== null ||
      input.destroyed ||
      input.readableEnded
    )
      return stopped()
    child.once('exit', stopped)
    child.once('error', stopped)
    input.once('error', stopped)
    input.once('end', stopped)
    input.once('close', stopped)
    input.on('data', read)
  })
}
