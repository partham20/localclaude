// What Claude Code's subagents and background commands are doing, from its task_* messages, so the chat
// can show them while they run (and after the reply that started them has ended).
import type { TaskInfo } from '../shared/types'

/** Finished ones stay in the list this long, and at most this many of them. */
const KEEP_MS = 10 * 60_000
const KEEP = 20

const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export class TaskList {
  private tasks = new Map<string, TaskInfo>()

  list(): TaskInfo[] {
    return [...this.tasks.values()]
  }

  /** The process ended: nothing runs any more. True when that changed something. */
  stopAll(now = Date.now()): boolean {
    let changed = false
    for (const [id, t] of this.tasks)
      if (t.status === 'running') {
        this.tasks.set(id, { ...t, status: 'stopped', now: undefined, endedAt: now })
        changed = true
      }
    return changed
  }

  /** Take in one of Claude Code's messages. True when the list changed. */
  take(msg: Record<string, unknown>, now = Date.now()): boolean {
    const id = typeof msg.task_id === 'string' ? msg.task_id : ''
    const old = id ? this.tasks.get(id) : undefined
    switch (msg.subtype) {
      case 'task_started': {
        // housekeeping of Claude Code's own isn't work of yours
        if (!id || msg.ambient === true || msg.skip_transcript === true) return false
        const type = text(msg.task_type)
        this.tasks.set(id, {
          id,
          toolUseId: typeof msg.tool_use_id === 'string' ? msg.tool_use_id : undefined,
          kind: type === 'local_agent' || msg.subagent_type ? 'agent' : type === 'local_bash' || !type ? 'command' : 'other',
          description: text(msg.description) || 'Working',
          agent: text(msg.subagent_type, 60) || undefined,
          background: msg.is_backgrounded === true,
          status: 'running',
          startedAt: now
        })
        this.prune(now)
        return true
      }
      case 'task_progress': {
        if (!old) return false
        const u = (msg.usage ?? {}) as { total_tokens?: number; tool_uses?: number }
        this.tasks.set(id, { ...old, now: text(msg.summary) || text(msg.description) || text(msg.last_tool_name, 60) || old.now, toolUses: u.tool_uses ?? old.toolUses, tokens: u.total_tokens ?? old.tokens })
        return true
      }
      case 'task_updated': {
        if (!old) return false
        const p = (msg.patch ?? {}) as { status?: string; description?: string; is_backgrounded?: boolean }
        const status = p.status === 'completed' || p.status === 'failed' ? p.status : p.status === 'killed' ? 'stopped' : p.status ? 'running' : old.status
        this.tasks.set(id, {
          ...old,
          status,
          background: p.is_backgrounded ?? old.background,
          description: text(p.description) || old.description,
          ...(status !== 'running' ? { endedAt: old.endedAt ?? now, now: undefined } : {})
        })
        return true
      }
      case 'task_notification': {
        if (!old) return false
        const u = (msg.usage ?? {}) as { total_tokens?: number; tool_uses?: number }
        const status = msg.status === 'failed' || msg.status === 'stopped' ? msg.status : 'completed'
        this.tasks.set(id, { ...old, status, now: undefined, endedAt: old.endedAt ?? now, toolUses: u.tool_uses ?? old.toolUses, tokens: u.total_tokens ?? old.tokens })
        return true
      }
      case 'background_tasks_changed': {
        // the whole set of what still runs in the background: anything of ours that's gone from it has ended
        const live = new Set((Array.isArray(msg.tasks) ? msg.tasks : []).map((t: { task_id?: unknown }) => String(t?.task_id)))
        let changed = false
        for (const [k, t] of this.tasks) {
          if (live.has(k) && !t.background) this.tasks.set(k, { ...t, background: true })
          else if (!live.has(k) && t.background && t.status === 'running') this.tasks.set(k, { ...t, status: 'completed', now: undefined, endedAt: now })
          else continue
          changed = true
        }
        return changed
      }
    }
    return false
  }

  private prune(now: number): void {
    const done = [...this.tasks.values()].filter((t) => t.status !== 'running').sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    done.forEach((t, i) => {
      if (i >= KEEP || now - (t.endedAt ?? 0) > KEEP_MS) this.tasks.delete(t.id)
    })
  }
}
