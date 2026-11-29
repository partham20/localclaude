// Runs scheduled tasks: every half minute, any task that's due starts a new chat with its prompt.
import { randomUUID } from 'node:crypto'
import { nextRun, scheduleProblem, validZone, type Schedule, type ScheduleInput } from '../shared/schedules'
import { log } from './log'

/** A run missed by more than this (LocalClaude wasn't running) is skipped rather than run late. */
export const MISSED_GRACE_MS = 12 * 60 * 60_000
/** How many scheduled tasks one person (or the desktop app) may have. */
export const MAX_SCHEDULES = 50

export interface SchedulerDeps {
  load: () => Schedule[]
  save: (list: Schedule[]) => void
  /** start the run: a new chat with the prompt sent. Returns the chat's id. */
  run: (s: Schedule) => Promise<string> | string
  /** why this task may not run now (browser version: its owner lost access), or null */
  blocked?: (s: Schedule) => string | null
  /** a task changed (ran, failed, was edited) */
  onChange?: (s: Schedule) => void
  now?: () => number
}

export class Scheduler {
  private busy = new Set<string>()
  private timer?: NodeJS.Timeout
  constructor(private d: SchedulerDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), 30_000)
    this.timer.unref?.()
    void this.tick()
  }
  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
  }

  /** The tasks (one person's in the browser version). */
  list(owner?: string): Schedule[] {
    return this.load().filter((s) => owner === undefined || s.owner === owner)
  }

  /** Make or change a task. */
  save(input: ScheduleInput, who?: { owner: string; deviceId?: string }): Schedule {
    const problem = scheduleProblem(input)
    if (problem) throw new Error(problem)
    const list = this.load()
    const i = input.id ? list.findIndex((s) => s.id === input.id) : -1
    const old = i >= 0 ? list[i] : undefined
    if (input.id && !old) throw new Error('That scheduled task is gone.')
    if (old && who && old.owner !== who.owner) throw new Error('That scheduled task belongs to someone else.')
    if (!old && list.filter((s) => s.owner === who?.owner).length >= MAX_SCHEDULES) throw new Error(`You can have up to ${MAX_SCHEDULES} scheduled tasks.`)
    const now = this.now()
    const s: Schedule = {
      id: old?.id ?? randomUUID(),
      title: input.title.trim().slice(0, 100),
      prompt: input.prompt.trim().slice(0, 20_000),
      repeat: input.repeat,
      time: input.time.trim(),
      days: input.repeat === 'weekly' ? [...new Set((input.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : undefined,
      date: input.repeat === 'once' ? input.date : undefined,
      tz: validZone(input.tz),
      enabled: !!input.enabled,
      cwd: input.cwd?.trim() || undefined,
      projectId: input.projectId || undefined,
      research: input.research || undefined,
      owner: old?.owner ?? who?.owner,
      deviceId: who?.deviceId ?? old?.deviceId,
      createdAt: old?.createdAt ?? now,
      updatedAt: now,
      lastRun: old?.lastRun,
      lastChatId: old?.lastChatId,
      lastError: undefined
    }
    s.nextRun = nextRun(s, now)
    if (s.enabled && s.nextRun === undefined && s.repeat === 'once') throw new Error('That time has already passed.')
    if (old) list[i] = s
    else list.push(s)
    this.d.save(list)
    this.d.onChange?.(s)
    return s
  }

  remove(id: string, owner?: string): void {
    const list = this.load()
    const s = list.find((x) => x.id === id)
    if (!s) return
    if (owner !== undefined && s.owner !== owner) throw new Error('That scheduled task belongs to someone else.')
    this.d.save(list.filter((x) => x.id !== id))
  }

  /** Run a task now, whatever its schedule. Returns the new chat's id. */
  async runNow(id: string, owner?: string): Promise<string> {
    const s = this.load().find((x) => x.id === id)
    if (!s) throw new Error('That scheduled task is gone.')
    if (owner !== undefined && s.owner !== owner) throw new Error('That scheduled task belongs to someone else.')
    const r = await this.fire(s, false)
    if (r.error) throw new Error(r.error)
    return r.chatId!
  }

  /** Start every task that's due. */
  async tick(): Promise<void> {
    let list: Schedule[]
    try {
      list = this.load()
    } catch {
      return // data locked: nothing to run yet
    }
    const now = this.now()
    for (const s of list) {
      if (!s.enabled || s.nextRun === undefined || s.nextRun > now || this.busy.has(s.id)) continue
      if (now - s.nextRun > MISSED_GRACE_MS) {
        // LocalClaude was off: don't run a day-old "morning summary" now
        this.update(s.id, { lastError: 'Skipped a run while LocalClaude wasn’t running.', ...this.after(s, now) })
        continue
      }
      await this.fire(s, true)
    }
  }

  private load(): Schedule[] {
    return this.d.load()
  }

  /** What changes once a run is due or done: the next time, and one-time tasks switch off. */
  private after(s: Schedule, now: number): Partial<Schedule> {
    if (s.repeat === 'once') return { enabled: false, nextRun: undefined }
    return { nextRun: nextRun(s, now) }
  }

  private update(id: string, patch: Partial<Schedule>): Schedule | undefined {
    const list = this.load()
    const i = list.findIndex((x) => x.id === id)
    if (i < 0) return undefined
    list[i] = { ...list[i], ...patch }
    this.d.save(list)
    this.d.onChange?.(list[i])
    return list[i]
  }

  private async fire(s: Schedule, scheduled: boolean): Promise<{ chatId?: string; error?: string }> {
    this.busy.add(s.id)
    const now = this.now()
    try {
      const blocked = this.d.blocked?.(s)
      if (blocked) {
        this.update(s.id, { lastError: blocked, ...(scheduled ? this.after(s, now) : {}) })
        return { error: blocked }
      }
      const chatId = await this.d.run(s)
      log('info', `[schedule] ran "${s.title}"`)
      this.update(s.id, { lastRun: now, lastChatId: chatId, lastError: undefined, ...(scheduled ? this.after(s, now) : {}) })
      return { chatId }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      log('warn', `[schedule] "${s.title}" failed: ${error}`)
      this.update(s.id, { lastRun: now, lastError: error, ...(scheduled ? this.after(s, now) : {}) })
      return { error }
    } finally {
      this.busy.delete(s.id)
    }
  }
}
