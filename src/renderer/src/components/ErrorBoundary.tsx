import { Component, type ReactNode } from 'react'

/** After an update the old page asks for code files the server no longer has (their names change with each build). */
export const isStaleCode = (error: unknown): boolean =>
  /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError/i.test(
    String((error as Error)?.message ?? error)
  )

/** Reload to get the new version, at most once a minute, so a real outage can't loop. Returns whether it reloads. */
export function reloadForNewVersion(): boolean {
  const key = 'photon:reloaded-for-update'
  try {
    const last = Number(sessionStorage.getItem(key) ?? 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem(key, String(Date.now()))
  } catch {
    return false
  }
  location.reload()
  return true
}

/**
 * One broken render (or a screen whose code can't load after an update) used to blank the whole window.
 * This shows what happened and a way back instead.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error): void {
    // Photon was updated while this page was open: load the new version instead of showing an error
    if (isStaleCode(error) && reloadForNewVersion()) return
    void window.api?.logError(String(error?.stack ?? error)).catch(() => {})
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    const stale = isStaleCode(error)
    return (
      <div role="alert" style={{ padding: 32, maxWidth: 560, margin: '10vh auto', fontFamily: 'inherit', lineHeight: 1.5 }}>
        <h2 style={{ margin: '0 0 8px' }}>{stale ? 'Photon was updated' : 'Something went wrong'}</h2>
        <p style={{ margin: '0 0 16px', opacity: 0.8 }}>
          {stale
            ? 'Reload to get the new version. Your chats are saved.'
            : 'Photon hit an error showing this screen. Your chats are saved. Reloading usually fixes it.'}
        </p>
        {!stale && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, opacity: 0.7, margin: '0 0 16px' }}>{error.message}</pre>}
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
