// Scheduled tasks: a prompt Photon sends by itself at set times, each run in a new chat.

export type Repeat = 'once' | 'hourly' | 'daily' | 'weekdays' | 'weekly'

export interface Schedule {
  id: string
  title: string
  prompt: string
  repeat: Repeat
  /** 'HH:MM' in the schedule's time zone (hourly: only the minutes count) */
  time: string
  /** weekly: the days it runs, 0 = Sunday */
  days?: number[]
  /** once: the day, 'YYYY-MM-DD' */
  date?: string
  /** IANA time zone of whoever set it up (e.g. 'Asia/Kolkata') */
  tz: string
  enabled: boolean
  /** the folder its chats work in (the default folder when empty) */
  cwd?: string
  projectId?: string
  /** send it in research mode */
  research?: boolean
  /** each run carries on in the chat the last run used, rather than starting a new chat */
  sameChat?: boolean
  /** a follow-up Claude scheduled: it runs in this chat */
  chatId?: string
  /** browser version: whose it is, and the device they set it up from */
  owner?: string
  deviceId?: string
  createdAt: number
  updatedAt: number
  lastRun?: number
  lastChatId?: string
  /** why the last run didn't happen or failed */
  lastError?: string
  /** when it runs next (none: it's off, or a one-time task that has run) */
  nextRun?: number
}

/** What you fill in to make or change a scheduled task. */
export type ScheduleInput = Pick<Schedule, 'title' | 'prompt' | 'repeat' | 'time' | 'tz' | 'enabled'> &
  Partial<Pick<Schedule, 'id' | 'days' | 'date' | 'cwd' | 'projectId' | 'research' | 'sameChat'>>

export const REPEATS: { value: Repeat; label: string }[] = [
  { value: 'once', label: 'Once' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays (Mon–Fri)' },
  { value: 'weekly', label: 'Some days of the week' }
]
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' })
    formatters.set(tz, f)
  }
  return f
}

/** A time zone that works here: the one given if it's real, else this computer's. */
export function validZone(tz: string | undefined): string {
  if (tz)
    try {
      formatter(tz)
      return tz
    } catch {
      /* not a time zone */
    }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** The wall-clock parts of a moment in a time zone. */
export function zoned(t: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; wd: number } {
  const parts: Record<string, string> = {}
  for (const p of formatter(tz).formatToParts(new Date(t))) parts[p.type] = p.value
  return { y: +parts.year, mo: +parts.month, d: +parts.day, h: +parts.hour % 24, mi: +parts.minute, wd: DAY_NAMES.indexOf(parts.weekday) }
}

/** The moment a wall-clock time happens in a time zone (in a DST gap, just after it). */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const offsetAt = (t: number): number => {
    const z = zoned(t, tz)
    return Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Math.floor(t / 60_000) * 60_000
  }
  let t = wall - offsetAt(wall)
  t = wall - offsetAt(t)
  return t
}

function parseTime(time: string): { h: number; mi: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim())
  if (!m) return null
  const h = +m[1]
  const mi = +m[2]
  return h < 24 && mi < 60 ? { h, mi } : null
}

/** What's wrong with a scheduled task as filled in, or null. */
export function scheduleProblem(s: ScheduleInput): string | null {
  if (!s.title?.trim()) return 'Give it a name.'
  if (!s.prompt?.trim()) return 'Write what Claude should do.'
  if (!REPEATS.some((r) => r.value === s.repeat)) return 'Pick how often it runs.'
  if (!parseTime(s.time ?? '')) return 'Pick a time.'
  if (s.repeat === 'weekly' && !s.days?.some((d) => d >= 0 && d <= 6)) return 'Pick at least one day.'
  if (s.repeat === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(s.date ?? '')) return 'Pick a day.'
  return null
}

/** When a scheduled task runs next after `after`, or undefined if it won't. */
export function nextRun(s: Pick<Schedule, 'repeat' | 'time' | 'days' | 'date' | 'tz' | 'enabled'>, after: number): number | undefined {
  if (!s.enabled) return undefined
  const t = parseTime(s.time)
  if (!t) return undefined
  const tz = validZone(s.tz)
  if (s.repeat === 'hourly') {
    // the next time the minute hand (in that zone) reaches the minutes
    const start = Math.floor(after / 60_000) * 60_000 + 60_000
    for (let c = start; c < start + 2 * 3600_000; c += 60_000) if (zoned(c, tz).mi === t.mi) return c
    return undefined
  }
  if (s.repeat === 'once') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.date ?? '')
    if (!m) return undefined
    const at = zonedToUtc(+m[1], +m[2], +m[3], t.h, t.mi, tz)
    return at > after ? at : undefined
  }
  const today = zoned(after, tz)
  for (let i = 0; i < 9; i++) {
    // walk day by day in the zone's calendar
    const day = new Date(Date.UTC(today.y, today.mo - 1, today.d + i))
    const wd = day.getUTCDay()
    if (s.repeat === 'weekdays' && (wd === 0 || wd === 6)) continue
    if (s.repeat === 'weekly' && !s.days?.includes(wd)) continue
    const at = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), t.h, t.mi, tz)
    if (at > after) return at
  }
  return undefined
}

/** "Every day at 08:00", "Mon, Wed at 18:30", "Once on 2026-12-01 at 09:00", "Every hour at :15". */
export function describeSchedule(s: Pick<Schedule, 'repeat' | 'time' | 'days' | 'date'>): string {
  switch (s.repeat) {
    case 'hourly':
      return `Every hour at :${(s.time.split(':')[1] ?? '00').padStart(2, '0')}`
    case 'daily':
      return `Every day at ${s.time}`
    case 'weekdays':
      return `Weekdays at ${s.time}`
    case 'weekly':
      return `${(s.days ?? []).slice().sort().map((d) => DAY_NAMES[d]).join(', ')} at ${s.time}`
    case 'once':
      return `Once on ${s.date} at ${s.time}`
  }
}
