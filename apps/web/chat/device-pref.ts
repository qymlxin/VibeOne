import { useCallback, useEffect, useMemo, useState } from 'react'

// Storage only contains bounded device preferences. A workspace owns its own
// volatile map, so denied writes survive navigation but never survive logout.
export function useDevicePreference<T>(key: string, decode: (value: unknown) => T) {
  const [volatile, setVolatile] = useState(() => new Map<string, T>())
  const [version, refresh] = useState(0)
  const temporary = volatile.has(key)
  const value = useMemo(() => {
    if (volatile.has(key)) return volatile.get(key)!
    try {
      const raw = localStorage.getItem(key)
      if (raw && raw.length <= 262144) return decode(JSON.parse(raw))
    } catch {
      // A broken preference is replaced on the next explicit edit.
    }
    return decode(null)
  }, [key, decode, volatile, version])
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (!event.key || event.key === key) refresh((i) => i + 1)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  const save = useCallback(
    (next: T) => {
      try {
        const raw = JSON.stringify(next)
        if (raw.length > 262144) throw Error()
        localStorage.setItem(key, raw)
        if (temporary)
          setVolatile((old) => {
            const copy = new Map(old)
            copy.delete(key)
            return copy
          })
        refresh((i) => i + 1)
        return true
      } catch {
        setVolatile((old) => new Map(old).set(key, next))
        return false
      }
    },
    [key, temporary],
  )
  return { value, save, temporary }
}
