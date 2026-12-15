// The browser version's Settings → Usage "By device" list: what web:usage answers.

export interface WebUsageLimit {
  label: string
  used: number
  limit: number
  unit: 'tokens' | 'usd' | 'pct'
}

export interface WebUsagePeriod {
  messages: number
  tokens: number
  cost: number
  /** this device's share of the person's use in the period (by estimated cost), 0 to 1 */
  share: number
}

export interface WebDeviceUsage {
  /** the account's own limits */
  account: WebUsageLimit[]
  devices: {
    id: string
    name: string
    /** "Chrome on Windows", "App key" */
    detail: string
    /** "Chennai, India", "Tailscale", or empty */
    place: string
    lastSeen?: number
    current: boolean
    online: boolean
    today: WebUsagePeriod
    week: WebUsagePeriod
    month: WebUsagePeriod
    /** the device's own limits */
    limits: WebUsageLimit[]
  }[]
  /** where to see more (and, for admins, set each device's limits) */
  manage: string
  /** your and your devices' share of the Claude plan's 5-hour and weekly limits */
  plan?: WebPlanShare
}

/** A share of the plan in one window: cost here, of everyone's cost, and that part of the account's %. */
export interface WebShare {
  cost: number
  /** 0 to 1 */
  share: number
  /** estimated % of the plan's limit; null when the account's % couldn't be read */
  planPct: number | null
}

export interface WebPlanShare {
  /** false: the account's % couldn't be read (shares are still given) */
  available: boolean
  error?: string
  windows: {
    key: string
    label: string
    /** the account's % used, 0-100 */
    utilization: number | null
    resetsAt: number | null
    you: WebShare | null
    devices: { id: string; share: WebShare | null }[]
  }[]
}
