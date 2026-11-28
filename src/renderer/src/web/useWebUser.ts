// Browser version: who is signed in to LocalClaude, and their role (admin, member or guest).
// Asked once per page load; the desktop app has no accounts, so it's always null there.
import { useEffect, useState } from 'react'
import type { WebUserInfo } from '../../../shared/types'
import { api } from '../api'

let cached: Promise<WebUserInfo | null> | null = null

export function webUser(): Promise<WebUserInfo | null> {
  if (!api.isWeb) return Promise.resolve(null)
  cached ??= api.webSession().then(
    (s) => s?.user ?? null,
    () => null
  )
  return cached
}

export function useWebUser(): WebUserInfo | null {
  const [user, setUser] = useState<WebUserInfo | null>(null)
  useEffect(() => {
    let live = true
    void webUser().then((u) => live && setUser(u))
    return () => {
      live = false
    }
  }, [])
  return user
}

/** Settings and sign-ins can only be changed by admins (the server enforces it too). */
export function canManage(user: WebUserInfo | null): boolean {
  return !api.isWeb || user?.role === 'admin'
}
