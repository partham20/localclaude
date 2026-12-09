// Naming a device from its browser's user agent: "Chrome on Windows", "Safari on iPhone".
// Only for showing people which sign-in is which; nothing depends on it being right.

export function describeAgent(ua: string): { browser: string; os: string; label: string; mobile: boolean } {
  const a = ua || ''
  const os = /iPhone/.test(a)
    ? 'iPhone'
    : /iPad/.test(a) || (/Macintosh/.test(a) && /Mobile\//.test(a))
      ? 'iPad'
      : /Android/.test(a)
        ? 'Android'
        : /CrOS/.test(a)
          ? 'ChromeOS'
          : /Windows/.test(a)
            ? 'Windows'
            : /Mac OS X|Macintosh/.test(a)
              ? 'macOS'
              : /Linux/.test(a)
                ? 'Linux'
                : ''
  const browser = /PhotonDesktop\//.test(a)
    ? 'Photon app'
    : /Edg(e|A|iOS)?\//.test(a)
      ? 'Edge'
      : /SamsungBrowser\//.test(a)
        ? 'Samsung Internet'
      : /OPR\/|Opera/.test(a)
        ? 'Opera'
        : /Firefox\/|FxiOS\//.test(a)
          ? 'Firefox'
          : /HeadlessChrome\//.test(a)
            ? 'Headless Chrome'
            : /Chrome\/|CriOS\//.test(a)
              ? 'Chrome'
              : /Safari\//.test(a)
                ? 'Safari'
                : ''
  const mobile = /Mobile|iPhone|Android/.test(a)
  const label = browser && os ? `${browser} on ${os}` : browser || os || 'Unknown browser'
  return { browser, os, label, mobile }
}

/** "Chennai, India" from a city, region and two-letter country code (any can be missing). */
export function placeName(city?: string, region?: string, country?: string): string {
  let land = ''
  const cc = (country ?? '').trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1') {
    try {
      land = new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) ?? cc
    } catch {
      land = cc
    }
  }
  const near = (city ?? '').trim() || (region ?? '').trim()
  return [near, land].filter(Boolean).join(', ').slice(0, 80)
}

/**
 * Where a request came from, from what the proxy in front says: Cloudflare's visitor location headers
 * (cf-ipcity, cf-region, cf-ipcountry) when the server trusts its proxy, or the x-photon-* headers a
 * Worker sends along with the shared proxy secret. Empty when nobody says.
 */
export function placeFromHeaders(h: Record<string, string | string[] | undefined>, o: { trustProxy: boolean; proxySecret?: string }): string {
  const one = (k: string): string => {
    const v = h[k]
    const s = Array.isArray(v) ? v[0] : v
    if (!s) return ''
    try {
      return decodeURIComponent(s).replace(/[\u0000-\u001f]/g, '').trim()
    } catch {
      return s.trim()
    }
  }
  if (o.proxySecret && one('x-photon-proxy-secret') === o.proxySecret) {
    const p = placeName(one('x-photon-city'), one('x-photon-region'), one('x-photon-country'))
    if (p) return p
  }
  if (o.trustProxy) return placeName(one('cf-ipcity'), one('cf-region'), one('cf-ipcountry'))
  return ''
}

/** A name for addresses that say where without a lookup: this computer, the home network, Tailscale. */
export function placeOfIp(ip: string): string {
  const a = (ip || '').replace(/^::ffff:/, '')
  if (a === '127.0.0.1' || a === '::1' || a === 'localhost') return 'This computer'
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) || /^fd7a:115c:a1e0:/i.test(a)) return 'Tailscale'
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(a) || /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)) return 'Local network'
  return ''
}
