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
  const browser = /Edg(e|A|iOS)?\//.test(a)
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
