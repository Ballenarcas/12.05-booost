import { useEffect, useState } from 'react'
import { type AppMode, USER_UPDATED_EVENT, readStoredAppMode } from './appMode'

export function useAppMode(): AppMode {
  const [mode, setMode] = useState<AppMode>(() => readStoredAppMode())

  useEffect(() => {
    const refresh = () => setMode(readStoredAppMode())
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'booost_user') refresh()
    }
    window.addEventListener(USER_UPDATED_EVENT, refresh)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(USER_UPDATED_EVENT, refresh)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  return mode
}
