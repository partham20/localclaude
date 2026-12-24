// Small line icons for the panel (16px, drawn in the current text color), and Photon's mark.

const svg = (body: string, size = 16): string =>
  `<svg class="i" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`

export const icons = {
  plus: svg('<path d="M8 3v10M3 8h10"/>'),
  newChat: svg('<path d="M13.5 8.5v3a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/><path d="M10.5 2.5h3v3M13.5 2.5 8 8"/>'),
  history: svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>'),
  sidebar: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6 2.5v11"/>'),
  tab: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 5.5h12"/>'),
  beside: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M8 2.5v11"/>'),
  maximize: svg('<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/>'),
  minimize: svg('<path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14"/>'),
  send: svg('<path d="M8 13V3.5M4 7.5l4-4 4 4"/>'),
  stop: '<svg class="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.2" fill="currentColor"/></svg>',
  attach: svg('<path d="M13 7.5 8.2 12.3a3 3 0 0 1-4.3-4.2l5-5a2 2 0 0 1 2.8 2.8l-5 5a1 1 0 0 1-1.4-1.4L9.8 5"/>'),
  at: svg('<circle cx="8" cy="8" r="2.5"/><path d="M10.5 8v1a1.8 1.8 0 0 0 3.5 0V8a6 6 0 1 0-2.4 4.8"/>'),
  file: svg('<path d="M9 2H4.5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.5z"/><path d="M9 2v3.5h3.5"/>'),
  chevron: svg('<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>'),
  chevronRight: svg('<path d="m6 4 4 4-4 4"/>'),
  check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
  close: svg('<path d="m4 4 8 8M12 4l-8 8"/>'),
  copy: svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>'),
  search: svg('<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/>'),
  pencil: svg('<path d="M10.5 3 13 5.5 6 12.5H3.5V10z"/>'),
  open: svg('<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>'),
  diff: svg('<path d="M5 2.5v7M1.5 6h7M8 12.5h6.5"/>'),
  terminal: svg('<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="m4.5 6.5 2 1.5-2 1.5M8.5 10.5h3"/>'),
  globe: svg('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c-2 2-2 9 0 11M8 2.5c2 2 2 9 0 11"/>'),
  list: svg('<path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0M2.5 8h0M2.5 12h0"/>'),
  agent: svg('<circle cx="8" cy="6" r="2.5"/><path d="M3.5 13.5a4.5 4.5 0 0 1 9 0"/>'),
  tool: svg('<path d="M10 2.5a3 3 0 0 0-2.8 4L2.8 11a1.4 1.4 0 0 0 2 2l4.5-4.4a3 3 0 0 0 4-2.8l-1.8 1.8-2-.5-.5-2z"/>'),
  brain: svg('<path d="M6 3a2 2 0 0 0-2 2 2 2 0 0 0-1 3.5A2 2 0 0 0 5 12a1.8 1.8 0 0 0 3 .5V3.5A1.6 1.6 0 0 0 6 3zM10 3a2 2 0 0 1 2 2 2 2 0 0 1 1 3.5 2 2 0 0 1-2 3.5 1.8 1.8 0 0 1-3 .5"/>'),
  shield: svg('<path d="M8 2 3 4v4c0 3 2.2 5 5 6 2.8-1 5-3 5-6V4z"/>'),
  plan: svg('<path d="M3 3.5h10M3 8h6M3 12.5h8"/>'),
  bolt: svg('<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>'),
  hand: svg('<path d="M5.5 8V3.5a1 1 0 0 1 2 0V7.5M7.5 7V2.5a1 1 0 0 1 2 0V7.5M9.5 7.5V3.5a1 1 0 0 1 2 0V9c0 3-1.5 5-4.5 5C5 14 4 12.5 3 10.5l-.6-1.3a1 1 0 0 1 1.7-1L5.5 10"/>'),
  unlock: svg('<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/>'),
  arrowDown: svg('<path d="M8 3v10M4 9l4 4 4-4"/>'),
  rewind: svg('<path d="M3 5.500h6.500a3.500 3.500 0 0 1 0 7H6"/><path d="M5.500 3 3 5.500 5.500 8"/>'),
  download: svg('<path d="M8 2.500v7.500M4.800 7 8 10.200 11.200 7M3 13.200h10"/>'),
  arrowUp: svg('<path d="M8 13V3M4 7l4-4 4 4"/>'),
  retry: svg('<path d="M13 8a5 5 0 1 1-1.500-3.600"/><path d="M13.200 2.300v2.900h-2.900"/>'),
  fork: svg('<circle cx="4.500" cy="3.500" r="1.500"/><circle cx="11.500" cy="3.500" r="1.500"/><circle cx="8" cy="12.500" r="1.500"/><path d="M4.500 5v.8a2 2 0 0 0 2 2h3a2 2 0 0 0 2-2V5M8 7.800V11"/>'),
  quote: svg('<path d="M6.500 5C4.500 5.300 3.300 6.600 3.300 8.800V11h3V8.500H5M12.500 5c-2 .3-3.200 1.600-3.200 3.800V11h3V8.500H11"/>'),
  focus: svg('<path d="M2.500 5V3.500a1 1 0 0 1 1-1H5M11 2.500h1.500a1 1 0 0 1 1 1V5M13.500 11v1.500a1 1 0 0 1-1 1H11M5 13.500H3.500a1 1 0 0 1-1-1V11M5 6.500h6M5 9.500h4"/>'),
  marked: '<svg class="i" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M4.500 2.500h7v11L8 10.800l-3.500 2.700z"/></svg>',
  signOut: svg('<path d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6M10 11l3-3-3-3M13 8H6"/>'),
  image: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.7" cy="6.5" r="1.1"/><path d="m3 11.5 3.3-2.8 2 1.6 2.4-2.3 2.8 2.6"/>'),
  question: svg('<path d="M8 13.5c3.3 0 6-2.3 6-5.2S11.300 3 8 3 2 5.400 2 8.300c0 1.200.4 2.300 1.200 3.200L2.800 14l2.700-1c.8.3 1.600.5 2.500.5z"/><path d="M6.600 6.900a1.500 1.500 0 1 1 2 1.400c-.4.2-.6.5-.6.9M8 11h0"/>'),
  bookmark: svg('<path d="M4.5 2.5h7v11L8 10.8l-3.5 2.7z"/>'),
  folder: svg('<path d="M2 4a1 1 0 0 1 1-1h3.2l1.5 1.8H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>'),
  newGroup: svg('<path d="M13.9 7.5V5.8a1 1 0 0 0-1-1H7.7L6.2 3H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h4.5M12 9.5v4.6M9.7 11.8h4.6"/>'),
  pin: svg('<path d="M6 2.5h4l-.5 4 2 2.5h-7l2-2.5zM8 9v4.5"/>'),
  archive: svg('<rect x="2" y="3" width="12" height="3" rx=".8"/><path d="M3.2 6v6a1 1 0 0 0 1 1h7.6a1 1 0 0 0 1-1V6M6.5 8.7h3"/>'),
  unread: '<svg class="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3.5" fill="currentColor"/></svg>',
  slash: svg('<path d="M10 3 6 13"/>'),
  settings: svg('<circle cx="8" cy="8" r="2"/><path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1"/>'),
  width: svg('<path d="M2 3.5v9M14 3.5v9M4.5 8h7M6.3 6.2 4.5 8l1.8 1.8M9.7 6.2 11.5 8 9.7 9.8"/>'),
  more: '<svg class="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/></svg>'
}

let markId = 0
/** Photon's mark: rings with an entangled pair (one particle filled, one hollow). `animate` makes the
 *  pair orbit, as the working indicator. Small sizes use the simpler cut, as the app does. */
export function mark(size: number, animate = false): string {
  const id = `pm${++markId}`
  const full = size > 24
  const hollow = full ? { cx: 15.74, cy: 48.26, r: 2.4 } : { cx: 17.15, cy: 46.85, r: 2.9 }
  const body = full
    ? `<path d="M48.26 15.74L15.74 48.26" stroke="currentColor" stroke-opacity=".4" stroke-width="1.6" stroke-dasharray="2.2 3"/>
<circle cx="32" cy="32" r="14" fill="none" stroke="currentColor" stroke-opacity=".5" stroke-width="3"/>
<circle cx="32" cy="32" r="23" fill="none" stroke="currentColor" stroke-opacity=".35" stroke-width="3"/>
<circle cx="32" cy="32" r="6.5"/><g class="pair"><circle cx="48.26" cy="15.74" r="4.6"/><circle cx="15.74" cy="48.26" r="4.8"/></g>`
    : `<circle cx="32" cy="32" r="21" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="4.6"/>
<circle cx="32" cy="32" r="8.5"/><g class="pair"><circle cx="46.85" cy="17.15" r="6"/><circle cx="17.15" cy="46.85" r="5.6"/></g>`
  return `<svg class="mark${animate ? ' animate' : ''}" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
<defs><mask id="${id}"><rect width="64" height="64" fill="#fff"/><g class="pair"><circle cx="${hollow.cx}" cy="${hollow.cy}" r="${hollow.r}" fill="#000"/></g></mask></defs>
<g mask="url(#${id})" fill="currentColor">${body}</g></svg>`
}
