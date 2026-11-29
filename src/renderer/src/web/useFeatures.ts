// What an admin lets this person use on this device (browser version, Admin → Features). The server
// refuses what's off anyway; the app uses this to hide it. The desktop app has everything on.
import { useSyncExternalStore } from 'react'
import { ALL_FEATURES, type FeatureAccess, type FeatureMap } from '../../../shared/features'
import { api } from '../api'
import { webSession } from './useWebUser'

let current: FeatureAccess = ALL_FEATURES
const subs = new Set<() => void>()
let started = false

function set(a: FeatureAccess | undefined): void {
  if (!a?.features) return
  current = { features: { ...ALL_FEATURES.features, ...a.features }, guard: a.guard ?? '' }
  for (const s of subs) s()
}

function start(): void {
  if (started || !api.isWeb) return
  started = true
  void webSession().then((s) => set(s?.features))
  // an admin changed what's on: the page follows at once
  api.onFeatures(set)
}

function subscribe(cb: () => void): () => void {
  start()
  subs.add(cb)
  return () => subs.delete(cb)
}

/** What's on now (outside React). */
export function features(): FeatureMap {
  start()
  return current.features
}

export function useFeatures(): FeatureMap {
  return useSyncExternalStore(subscribe, () => current.features)
}
