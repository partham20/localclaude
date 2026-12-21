// Which harnesses a chat may switch to: what the admin left on for you, minus the ones you hid.
import { engineFeature, type FeatureMap } from '../../shared/features'
import { companyReady, companySettings } from '../../shared/company'
import type { AppSettings, Engine } from '../../shared/types'

export function engineAllowed(engine: Engine, can: Partial<FeatureMap>): boolean {
  const need = engineFeature(engine)
  return !need || can[need] !== false
}

/** The company model is there only once an admin has switched it on (Settings → Company model). */
export function engineSetUp(engine: Engine, s: Pick<AppSettings, 'companyEndpoint'>): boolean {
  return engine !== 'company' || companyReady(companySettings(s))
}

/** In the harness menu: allowed, set up and not hidden, or the chat's own harness (so it stays visible). */
export function engineInMenu(engine: Engine, can: Partial<FeatureMap>, s: Pick<AppSettings, 'hiddenEngines' | 'companyEndpoint'>, current: Engine): boolean {
  if (engine === current || engine === 'claude') return true
  return engineAllowed(engine, can) && engineSetUp(engine, s) && !(s.hiddenEngines ?? []).includes(engine)
}
