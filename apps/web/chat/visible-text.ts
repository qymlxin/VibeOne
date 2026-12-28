const hidden =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

export function hasHidden(text: string) {
  return hidden.test(text)
}
export function visibleText(text: string) {
  return text.replace(
    new RegExp(hidden.source, 'g'),
    (ch) => '[U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + ']',
  )
}
