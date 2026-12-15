import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Bundled fonts (all OFL) so they work offline. Source Serif 4 uses its optical-size axis for text sizes.
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/inter'
import '@fontsource-variable/geist'
import '@fontsource-variable/lora'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/source-serif-4/opsz.css'
import '@fontsource-variable/source-serif-4/opsz-italic.css'
import 'highlight.js/styles/github-dark.css'
import './styles.css'
import App from './App'
import { ErrorBoundary, isStaleCode, reloadForNewVersion } from './components/ErrorBoundary'
import { prefetchScreens } from './lazy'

// errors in the window go to the log file too
const report = (what: unknown): void => void window.api?.logError(String((what as Error)?.stack ?? what)).catch(() => {})
window.addEventListener('error', (e) => report(e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => report(e.reason))
// Photon was updated while this page was open and a screen's code is gone: load the new version
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForNewVersion()) e.preventDefault()
})
window.addEventListener('unhandledrejection', (e) => {
  if (isStaleCode(e.reason)) reloadForNewVersion()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)

// the screens that load on first use: fetch them once the app has settled
prefetchScreens()
