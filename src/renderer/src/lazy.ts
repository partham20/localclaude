// Screens you don't need the moment Photon opens are loaded on first use, so the window
// (and the browser version, on a phone) starts with less code to download and parse. Once the app
// is idle they're fetched in the background, so opening them later is still instant.
import { lazy, type ComponentType } from 'react'

const loaders = {
  settings: () => import('./components/SettingsDialog'),
  designs: () => import('./components/DesignsView'),
  artifacts: () => import('./components/ArtifactsView'),
  projects: () => import('./components/Projects'),
  exporter: () => import('./components/ExportDialog'),
  setup: () => import('./components/SetupScreen'),
  remote: () => import('./components/RemoteDialog'),
  canvas: () => import('./components/DesignCanvas'),
  schedules: () => import('./components/SchedulesView')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function named<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] extends ComponentType<any> ? M[K] : never {
  return lazy(() => load().then((m) => ({ default: m[name] as never }))) as never
}

export const SettingsDialog = named(loaders.settings, 'SettingsDialog')
export const DesignsView = named(loaders.designs, 'DesignsView')
export const ArtifactsView = named(loaders.artifacts, 'ArtifactsView')
export const ProjectsView = named(loaders.projects, 'ProjectsView')
export const ProjectView = named(loaders.projects, 'ProjectView')
export const ExportDialog = named(loaders.exporter, 'ExportDialog')
export const SetupScreen = named(loaders.setup, 'SetupScreen')
export const RemoteDialog = named(loaders.remote, 'RemoteDialog')
export const DesignCanvas = named(loaders.canvas, 'DesignCanvas')
export const SchedulesView = named(loaders.schedules, 'SchedulesView')
// the terminal (xterm.js) only loads once you open it, and isn't fetched ahead
export const TerminalPanel = named(() => import('./components/TerminalPanel'), 'TerminalPanel')

let prefetched = false
/** Fetch the other screens once the app has settled (a no-op after the first call). */
export function prefetchScreens(): void {
  if (prefetched) return
  prefetched = true
  const go = (): void => {
    for (const load of Object.values(loaders)) void load().catch(() => {})
  }
  if ('requestIdleCallback' in window) window.requestIdleCallback(go, { timeout: 5000 })
  else setTimeout(go, 1500)
}
