// A scripted stand-in for Gemini CLI (`gemini --acp`) and Codex (`codex-acp`), used only by the tests
// (LOCALCLAUDE_GEMINI and LOCALCLAUDE_CODEX point here). It's Gemini CLI when started with --acp, Codex
// otherwise, and speaks ACP the way each does: Gemini CLI lists its models and modes as session state
// (session/set_model, session/set_mode) and reloads sessions with session/load; Codex has config
// options for its model, reasoning and mode, resumes sessions, and wants an API key sign-in first.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

const gemini = process.argv.includes('--acp')
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
let nextId = 0
const waits = new Map()
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++
    waits.set(id, resolve)
    send({ id, method, params })
  })

const state = gemini ? { model: 'auto', mode: 'default', effort: '' } : { model: 'gpt-6.2-sol', mode: 'agent', effort: 'low' }
let authed = false
const GEMINI_MODELS = { availableModels: [{ modelId: 'auto', name: 'Auto' }, { modelId: 'gemini-2.5-pro', name: 'gemini-2.5-pro' }, { modelId: 'gemini-3-flash-preview', name: 'gemini-3-flash-preview' }] }
const GEMINI_MODES = ['default', 'autoEdit', 'yolo', 'plan']
const geminiState = () => ({ models: { ...GEMINI_MODELS, currentModelId: state.model }, modes: { availableModes: GEMINI_MODES.map((id) => ({ id, name: id })), currentModeId: state.mode } })
const codexOptions = () => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: state.model, options: [{ value: 'gpt-6.2-sol', name: '6.2 Sol' }, { value: 'gpt-6.2-astra', name: '6.2 Astra' }] },
  { id: 'reasoning_effort', name: 'Reasoning effort', category: 'thought_level', type: 'select', currentValue: state.effort, options: ['low', 'medium', 'high', 'xhigh', 'max'].map((v) => ({ value: v, name: v })) },
  { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: state.mode, options: ['read-only', 'workspace-write', 'agent', 'agent-full-access'].map((v) => ({ value: v, name: v })) }
]
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } })
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const asks = () => (gemini ? state.mode === 'default' || state.mode === 'plan' : state.mode === 'read-only')

async function permitted(sessionId, toolCall) {
  if (!asks()) return true
  const r = await ask('session/request_permission', {
    sessionId,
    toolCall,
    options: [
      { optionId: 'yes', kind: 'allow_once', name: 'Allow' },
      { optionId: 'always', kind: 'allow_always', name: 'Always' },
      { optionId: 'no', kind: 'reject_once', name: 'Reject' }
    ]
  })
  return r?.outcome?.outcome === 'selected' && r.outcome.optionId !== 'no'
}

async function prompt(id, { sessionId, prompt: blocks }) {
  const all = blocks.map((b) => b.text ?? '').join('\n')
  const text = blocks.filter((b) => b.type === 'text').at(-1)?.text ?? ''
  const t = text.toLowerCase()
  const name = gemini ? 'Gemini' : 'Codex'
  if (t.includes('run a command')) {
    const call = 'call_' + randomUUID().slice(0, 6)
    const toolCall = gemini
      ? { toolCallId: call, title: 'ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls', description: 'List files' } }
      : { toolCallId: call, title: 'Run ls', kind: 'execute', status: 'pending', rawInput: { command: ['/bin/bash', '-lc', 'ls'], cwd: process.cwd() } }
    update(sessionId, { sessionUpdate: 'tool_call', ...toolCall })
    const ok = await permitted(sessionId, toolCall)
    update(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: call,
      status: ok ? 'completed' : 'failed',
      content: [{ type: 'content', content: { type: 'text', text: ok ? 'alpha.txt\n' : 'rejected' } }]
    })
    say(sessionId, ok ? `${name} found one file.` : `${name} wasn’t allowed to run it.`)
  } else if (t.includes('what do you know')) {
    const facts = [
      `model=${state.model}`,
      `mode=${state.mode}`,
      `effort=${state.effort || 'none'}`,
      `key=${(gemini ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY) ? 'yes' : 'no'}`,
      `authed=${authed ? 'yes' : 'no'}`,
      `skills=${all.includes('<context>') ? 'context' : 'none'}`,
      `context=${all.includes('<previous_conversation>') ? 'yes' : 'no'}`
    ]
    say(sessionId, `${name} facts: ${facts.join(' ')}`)
  } else {
    say(sessionId, `${name} says: ${text}`)
  }
  send({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 80, outputTokens: 20 } } })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m
  try {
    m = JSON.parse(line)
  } catch {
    return
  }
  if (m.method === undefined && m.id !== undefined) {
    waits.get(m.id)?.(m.result)
    waits.delete(m.id)
    return
  }
  const p = m.params ?? {}
  switch (m.method) {
    case 'initialize':
      return send({
        id: m.id,
        result: gemini
          ? {
              protocolVersion: 1,
              agentInfo: { name: 'gemini-cli', version: '0.0.0-fake' },
              agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, mcpCapabilities: { http: true, sse: true } },
              authMethods: [{ id: 'gemini-api-key', name: 'Gemini API key' }]
            }
          : {
              protocolVersion: 1,
              agentInfo: { name: '@agentclientprotocol/codex-acp', version: '0.0.0-fake' },
              agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, sessionCapabilities: { resume: {}, close: {} }, _meta: { authStatus: {} } },
              authMethods: [
                { id: 'api-key', name: 'API Key' },
                { id: 'chat-gpt', name: 'ChatGPT' }
              ],
              _meta: { authStatus: {} }
            }
      })
    case 'authenticate':
      if (p.methodId === 'api-key' && process.env.OPENAI_API_KEY) authed = true
      return send({ id: m.id, result: {} })
    case 'session/new':
      if (gemini && !process.env.GEMINI_API_KEY) return send({ id: m.id, error: { code: -32000, message: 'Gemini API key is missing or not configured.' } })
      if (!gemini && !authed) return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
      return send({ id: m.id, result: { sessionId: (gemini ? 'gm_' : 'cx_') + randomUUID().replace(/-/g, ''), ...(gemini ? geminiState() : { configOptions: codexOptions() }) } })
    case 'session/load':
      if (!gemini) break
      // the conversation comes back as updates first (Photon ignores them)
      update(p.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'replayed question' } })
      say(p.sessionId, 'REPLAYED ANSWER')
      return send({ id: m.id, result: geminiState() })
    case 'session/resume':
      if (gemini) break
      if (!authed) return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
      return send({ id: m.id, result: { configOptions: codexOptions() } })
    case 'session/set_model':
      if (!gemini) break
      state.model = p.modelId
      return send({ id: m.id, result: {} })
    case 'session/set_mode':
      if (!gemini) break
      state.mode = p.modeId
      return send({ id: m.id, result: {} })
    case 'session/set_config_option':
      if (gemini) break
      if (p.configId === 'model') state.model = p.value
      if (p.configId === 'mode') state.mode = p.value
      if (p.configId === 'reasoning_effort') state.effort = p.value
      return send({ id: m.id, result: { configOptions: codexOptions() } })
    case 'session/prompt':
      void prompt(m.id, p)
      return
    case 'session/cancel':
      return
    case 'session/close':
      return send({ id: m.id, result: {} })
  }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } })
})
