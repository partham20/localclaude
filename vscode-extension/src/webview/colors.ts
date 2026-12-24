// The colours set in Settings → Photon, as CSS variables for the pages.
export interface Colors {
  reply: string
  accent: string
}

/** Settings → Photon: the reply text colour ('' = the theme's) and the accent ('' = Photon's, 'theme' = the theme's button colour). */
export function colorVars(c: Colors | undefined, valid: (v: string) => boolean): Record<string, string | null> {
  const ok = (v: string | undefined): string | null => (v && valid(v) ? v : null)
  const accent = c?.accent === 'theme' ? 'var(--vscode-button-background)' : ok(c?.accent)
  return {
    '--reply-fg': ok(c?.reply),
    '--accent': accent,
    '--accent-hover': accent ? `color-mix(in srgb, ${accent} 85%, var(--fg))` : null,
    '--accent-soft': accent ? `color-mix(in srgb, ${accent} 14%, transparent)` : null,
    '--accent-text': c?.accent === 'theme' ? 'var(--vscode-button-foreground)' : accent ? 'var(--vscode-button-foreground, #fff)' : null
  }
}

export function applyColors(c: Colors | undefined): void {
  const valid = (v: string): boolean => typeof CSS !== 'undefined' && CSS.supports('color', v)
  for (const [k, v] of Object.entries(colorVars(c, valid))) {
    if (v) document.body.style.setProperty(k, v)
    else document.body.style.removeProperty(k)
  }
}
