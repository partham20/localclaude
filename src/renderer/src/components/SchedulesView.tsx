// Scheduled tasks: prompts Photon sends by itself at set times. Each run opens a new chat,
// and you get the usual "Claude finished" notification when it's done.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { DAY_NAMES, REPEATS, describeSchedule, nextRun, scheduleProblem, validZone, type Schedule, type ScheduleInput } from '../../../shared/schedules'
import type { AppSettings, Project } from '../../../shared/types'
import { codexOn } from '../../../shared/codex'
import { api } from '../api'
import { useFeatures } from '../web/useFeatures'
import { Icon } from './Icon'
import { TitleBar, ago } from './Projects'

const folderName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const pad = (n: number): string => String(n).padStart(2, '0')
function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function blank(): ScheduleInput {
  return { title: '', prompt: '', repeat: 'daily', time: '08:00', tz: validZone(undefined), enabled: true, days: [1], date: today() }
}

function when(t: number): string {
  const d = new Date(t)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return sameDay ? `today at ${time}` : `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`
}

export function SchedulesView(props: { headerLeft: ReactNode; projects: Project[]; settings?: AppSettings; onOpenChat: (id: string) => void }) {
  const can = useFeatures()
  const [items, setItems] = useState<Schedule[] | null>(null)
  const [editing, setEditing] = useState<ScheduleInput | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => void api.schedules().then(setItems, (e: Error) => setError(e.message)), [])
  useEffect(() => {
    load()
    return api.onSchedulesChanged(load)
  }, [load])

  const save = async (input: ScheduleInput): Promise<void> => {
    const problem = scheduleProblem(input)
    if (problem) return setError(problem)
    setBusy(true)
    try {
      await api.saveSchedule(input)
      setEditing(null)
      setError('')
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const act = (fn: () => Promise<unknown>): void =>
    void fn().then(
      () => {
        setError('')
        load()
      },
      (e: Error) => setError(e.message)
    )
  const edit = (s: Schedule): void =>
    setEditing({ id: s.id, title: s.title, prompt: s.prompt, repeat: s.repeat, time: s.time, tz: s.tz, enabled: s.enabled, days: s.days ?? [1], date: s.date ?? today(), cwd: s.cwd, projectId: s.projectId, research: s.research, sameChat: s.sameChat })

  const projectName = (id?: string): string | undefined => props.projects.find((p) => p.id === id)?.name
  const e = editing
  const set = (patch: Partial<ScheduleInput>): void => setEditing((x) => (x ? { ...x, ...patch } : x))
  const preview = e && !scheduleProblem({ ...e, title: e.title || 'x', prompt: e.prompt || 'x' }) ? nextRun(e, Date.now()) : undefined

  return (
    <div className="page">
      <TitleBar left={props.headerLeft} />
      <div className="page-scroll">
        <div className="page-inner">
          <div className="page-head">
            <h1>Scheduled</h1>
            {!editing && (
              <button className="btn primary" onClick={() => setEditing(blank())}>
                <Icon name="plus" size={15} /> New scheduled task
              </button>
            )}
          </div>
          <p className="muted small">
            Claude runs these by itself at the times you pick, each in a new chat, and lets you know when it’s done. Photon has to be running at that time
            {api.isWeb ? ' (it is, on the server)' : ''}; a run missed by more than 12 hours is skipped.
          </p>
          {error && <div className="schedule-error">{error}</div>}

          {e && (
            <div className="project-form schedule-form">
              <label className="small">Name</label>
              <input className="input" autoFocus placeholder="e.g. Morning news digest" value={e.title} onChange={(x) => set({ title: x.target.value })} />
              <label className="small">What should Claude do?</label>
              <textarea
                className="input"
                rows={4}
                placeholder="e.g. Summarise today’s top firmware and embedded news in five bullet points."
                value={e.prompt}
                onChange={(x) => set({ prompt: x.target.value })}
              />
              <div className="schedule-when">
                <div>
                  <label className="small">How often</label>
                  <select className="input" value={e.repeat} onChange={(x) => set({ repeat: x.target.value as ScheduleInput['repeat'] })}>
                    {REPEATS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
                {e.repeat === 'once' && (
                  <div>
                    <label className="small">Day</label>
                    <input className="input" type="date" value={e.date ?? ''} onChange={(x) => set({ date: x.target.value })} />
                  </div>
                )}
                <div>
                  <label className="small">{e.repeat === 'hourly' ? 'Minutes past the hour' : 'Time'}</label>
                  {e.repeat === 'hourly' ? (
                    <select className="input" value={e.time.split(':')[1] ?? '00'} onChange={(x) => set({ time: `00:${x.target.value}` })}>
                      {Array.from({ length: 12 }, (_, i) => pad(i * 5)).map((m) => (
                        <option key={m} value={m}>
                          :{m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input className="input" type="time" value={e.time} onChange={(x) => set({ time: x.target.value })} />
                  )}
                </div>
              </div>
              {e.repeat === 'weekly' && (
                <div className="kind-chips schedule-days">
                  {DAY_NAMES.map((d, i) => {
                    const on = e.days?.includes(i)
                    return (
                      <button key={d} className={'kind-chip' + (on ? ' on' : '')} onClick={() => set({ days: on ? (e.days ?? []).filter((x) => x !== i) : [...(e.days ?? []), i] })}>
                        {d}
                      </button>
                    )
                  })}
                </div>
              )}
              <span className="muted small">
                Times are in {e.tz}
                {preview ? ` · next run ${when(preview)}` : ''}
              </span>
              {can.projects && props.projects.length > 0 && (
                <>
                  <label className="small">Project (optional)</label>
                  <select className="input" value={e.projectId ?? ''} onChange={(x) => set({ projectId: x.target.value || undefined })}>
                    <option value="">No project</option>
                    {props.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {!e.projectId && (
                <>
                  <label className="small">Folder to work in (optional)</label>
                  <div className="row gap">
                    <input className="input grow mono project-folder-input" readOnly placeholder="Your default folder" value={e.cwd ?? ''} title={e.cwd} />
                    <button
                      className="btn"
                      onClick={async () => {
                        const d = await api.pickFolder('Folder for this scheduled task')
                        if (d) set({ cwd: d })
                      }}
                    >
                      Choose…
                    </button>
                    {e.cwd && (
                      <button className="btn ghost" onClick={() => set({ cwd: undefined })}>
                        Clear
                      </button>
                    )}
                  </div>
                </>
              )}
              {can.research && (
                <label className="toggle">
                  <input type="checkbox" checked={!!e.research} onChange={(x) => set({ research: x.target.checked })} />
                  <span>
                    <b>Research mode</b>
                    <span className="muted small">Search many sources and end with a cited report.</span>
                  </span>
                </label>
              )}
              {(codexOn(props.settings, 'followUps', can) || e.sameChat) && (
                <label className="toggle">
                  <input type="checkbox" checked={!!e.sameChat} onChange={(x) => set({ sameChat: x.target.checked })} />
                  <span>
                    <b>Carry on in the same chat</b>
                    <span className="muted small">Each run continues the chat the last run used, so Claude remembers the earlier runs. Off: a new chat each time.</span>
                  </span>
                </label>
              )}
              <label className="toggle">
                <input type="checkbox" checked={e.enabled} onChange={(x) => set({ enabled: x.target.checked })} />
                <span>
                  <b>On</b>
                </span>
              </label>
              <div className="row gap end">
                <button
                  className="btn ghost"
                  onClick={() => {
                    setEditing(null)
                    setError('')
                  }}
                >
                  Cancel
                </button>
                <button className="btn primary" disabled={busy} onClick={() => void save(e)}>
                  {e.id ? 'Save' : 'Create'}
                </button>
              </div>
            </div>
          )}

          {items && items.length === 0 && !editing && <p className="muted schedule-empty">No scheduled tasks yet.</p>}
          <div className="schedule-list">
            {(items ?? []).map((s) => (
              <div key={s.id} className={'schedule-item' + (s.enabled ? '' : ' off')}>
                <div className="schedule-main">
                  <div className="schedule-title">
                    <Icon name="clock" size={15} />
                    <b>{s.title}</b>
                    {s.research && <span className="msg-tag">Research</span>}
                    {s.chatId ? <span className="msg-tag">Follow-up</span> : s.sameChat && <span className="msg-tag">Same chat</span>}
                    {!s.enabled && <span className="muted small">off</span>}
                  </div>
                  <div className="muted small">
                    {describeSchedule(s)}
                    {s.nextRun ? ` · next ${when(s.nextRun)}` : ''}
                    {s.projectId && projectName(s.projectId) ? ` · ${projectName(s.projectId)}` : s.cwd ? ` · ${folderName(s.cwd)}` : ''}
                  </div>
                  <div className="schedule-prompt small">{s.prompt}</div>
                  {s.lastRun && (
                    <div className="small">
                      Last run {ago(s.lastRun)}
                      {s.lastChatId && (
                        <>
                          {' · '}
                          <button className="link-btn" onClick={() => props.onOpenChat(s.lastChatId!)}>
                            open chat
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {s.lastError && <div className="schedule-error small">{s.lastError}</div>}
                </div>
                <div className="schedule-actions">
                  <label className="toggle compact" title={s.enabled ? 'Turn off' : 'Turn on'}>
                    <input type="checkbox" checked={s.enabled} onChange={(x) => act(() => api.saveSchedule({ ...s, enabled: x.target.checked }))} />
                  </label>
                  <button className="btn small-btn" title="Run it now" onClick={() => act(async () => props.onOpenChat(await api.runSchedule(s.id)))}>
                    <Icon name="play" size={13} /> Run now
                  </button>
                  <button className="icon-btn" title="Edit" onClick={() => edit(s)}>
                    <Icon name="edit" size={15} />
                  </button>
                  <button className="icon-btn" title="Delete" onClick={() => confirm(`Delete the scheduled task “${s.title}”? Chats it already made stay.`) && act(() => api.deleteSchedule(s.id))}>
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
