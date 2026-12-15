import { Component, type ReactNode } from 'react'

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
    void window.api?.logError(String(error?.stack ?? error)).catch(() => {})
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div role="alert" style={{ padding: 32, maxWidth: 560, margin: '10vh auto', fontFamily: 'inherit', lineHeight: 1.5 }}>
        <h2 style={{ margin: '0 0 8px' }}>Something went wrong</h2>
        <p style={{ margin: '0 0 16px', opacity: 0.8 }}>Photon hit an error showing this screen. Your chats are saved. Reloading usually fixes it.</p>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, opacity: 0.7, margin: '0 0 16px' }}>{error.message}</pre>
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}
