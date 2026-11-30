// Which harnesses a chat may switch to: what the admin left on for you, minus the ones you hid.
import { engineFeature, type FeatureMap } from '../../shared/features'
import type { AppSettings, Engine } from '../../shared/types'

export function engineAllowed(engine: Engine, can: Partial<FeatureMap>): boolean {
  const need = engineFeature(engine)
  return !need || can[need] !== false
}

/** In the harness menu: allowed and not hidden, or the chat's own harness (so it stays visible). */
export function engineInMenu(engine: Engine, can: Partial<FeatureMap>, s: Pick<AppSettings, 'hiddenEngines'>, current: Engine): boolean {
  if (engine === current || engine === 'claude') return true
  return engineAllowed(engine, can) && !(s.hiddenEngines ?? []).includes(engine)
}
