// schedule_followup: Claude schedules its own follow-up in the chat, like Codex's scheduled follow-ups
// (Settings → Coding agent → Follow-ups). It runs as a one-time scheduled task that carries on in this chat.
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { Schedule } from '../shared/schedules'
import type { FollowUp } from './schedules'

export const FOLLOWUP_TOOLS = ['mcp__followups__schedule_followup', 'mcp__followups__list_followups']

const GUIDE =
  'Use schedule_followup when the work needs a later look you can’t do now: a long build, deploy or CI run to check, a reply or data that will arrive later, or a reminder the user asked for. The prompt you give is sent in this chat at that time, as if the user sent it, so write it as an instruction to yourself with everything the later turn needs. Tell the user when it will run.'

export function createFollowupServer(ctx: { schedule: (f: FollowUp) => Schedule; list: () => Schedule[]; now?: () => number }) {
  const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] })
  const fail = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true })
  const when = (s: Schedule): string => (s.nextRun ? new Date(s.nextRun).toISOString() : 'not scheduled')
  return createSdkMcpServer({
    name: 'followups',
    version: '1.0.0',
    instructions: GUIDE,
    tools: [
      tool(
        'schedule_followup',
        'Schedule a one-time follow-up in this chat: at the time given, the prompt is sent here and you carry on. ' + GUIDE,
        {
          prompt: z.string().min(1).max(4000).describe('What to do then, written as an instruction to yourself'),
          in_minutes: z.number().int().min(1).max(43200).optional().describe('How many minutes from now (1 to 43200, i.e. 30 days)'),
          at: z.string().optional().describe('Or an exact time, ISO 8601 with a time zone offset, e.g. 2026-12-01T09:00:00+05:30'),
          title: z.string().max(100).optional().describe('A short name for the follow-up, shown in Scheduled tasks')
        },
        async (args) => {
          const now = ctx.now?.() ?? Date.now()
          const at = args.in_minutes ? now + args.in_minutes * 60_000 : args.at ? Date.parse(args.at) : NaN
          if (!Number.isFinite(at)) return fail('Give in_minutes, or at as an ISO 8601 time with its offset.')
          try {
            const s = ctx.schedule({ prompt: args.prompt, at, title: args.title })
            return ok(`Scheduled “${s.title}” for ${when(s)}. It runs in this chat; the user can see or cancel it in Scheduled tasks.`)
          } catch (e) {
            return fail(e instanceof Error ? e.message : String(e))
          }
        },
        { searchHint: 'schedule follow up later remind check back', annotations: { title: 'Schedule a follow-up' } }
      ),
      tool(
        'list_followups',
        'The follow-ups waiting in this chat.',
        {},
        async () => {
          const list = ctx.list()
          return ok(list.length ? list.map((s) => `- ${s.title} at ${when(s)}: ${s.prompt.slice(0, 200)}`).join('\n') : 'No follow-ups are waiting in this chat.')
        },
        { annotations: { title: 'List follow-ups', readOnlyHint: true } }
      )
    ]
  })
}
