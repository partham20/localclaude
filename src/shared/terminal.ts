// The integrated terminal, as the window and the main process both see it.

export interface TerminalInfo {
  id: string
  /** "bash 1", "powershell 2" */
  title: string
  cwd: string
  shell: string
  /** browser version: who opened it (only they see it) */
  owner?: string
  createdAt: number
  cols: number
  rows: number
  /** set once the shell has exited */
  exitCode?: number
}

export type TerminalEvent =
  | { type: 'opened'; id: string; owner?: string; info: TerminalInfo }
  /** end: how much the terminal has shown in all once this is drawn (to skip what an attach already drew) */
  | { type: 'data'; id: string; owner?: string; data: string; end: number }
  | { type: 'exit'; id: string; owner?: string; exitCode: number }
  | { type: 'closed'; id: string; owner?: string }
