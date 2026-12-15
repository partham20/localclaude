// A project's look: an icon and a colour, picked by its owner and shown in the sidebar, the project page
// and the project's header on phones. Both are keys from these fixed lists (never free text or CSS).

export const PROJECT_ICONS = [
  'project', 'code', 'chip', 'atom', 'bolt', 'rocket', 'flask', 'book', 'briefcase', 'pinMap',
  'home', 'heart', 'star', 'leaf', 'music', 'camera', 'ghost', 'globe', 'terminal', 'penTool', 'chat', 'shield'
] as const
export type ProjectIconName = (typeof PROJECT_ICONS)[number]

/** Colours: a name and its hex, readable on both the light and dark themes. */
export const PROJECT_COLORS = {
  terracotta: '#d0714e',
  amber: '#d4a13a',
  lime: '#7fb347',
  green: '#3fae7a',
  teal: '#35a7a0',
  sky: '#4b9be0',
  indigo: '#6f7cf0',
  violet: '#a274e8',
  pink: '#de6aa5',
  slate: '#8a8f98'
} as const
export type ProjectColor = keyof typeof PROJECT_COLORS
const COLOR_KEYS = Object.keys(PROJECT_COLORS) as ProjectColor[]

export const isProjectIcon = (v: unknown): v is ProjectIconName => typeof v === 'string' && (PROJECT_ICONS as readonly string[]).includes(v)
export const isProjectColor = (v: unknown): v is ProjectColor => typeof v === 'string' && v in PROJECT_COLORS

/** A stable colour for a project that hasn't picked one, so every project still looks distinct. */
export function projectColor(p: { id: string; color?: string }): string {
  if (isProjectColor(p.color)) return PROJECT_COLORS[p.color]
  let h = 0
  for (const c of p.id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return PROJECT_COLORS[COLOR_KEYS[h % COLOR_KEYS.length]]
}

export const projectIcon = (p: { icon?: string }): string => (isProjectIcon(p.icon) ? p.icon : 'project')
