import { readDocument } from './parse.mjs'

self.onmessage = ({ data }) => {
  try {
    self.postMessage(readDocument(data.path, data.text))
  } catch {
    self.postMessage({ kind: 'unsupported' })
  }
}
