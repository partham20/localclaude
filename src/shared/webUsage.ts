// The browser version's Settings → Usage "By device" list: what web:usage answers.

export interface WebUsageLimit {
  label: string
  used: number
  limit: number
  unit: 'tokens' | 'usd'
}

export interface WebUsagePeriod {
  messages: number
  tokens: number
  cost: number
  /** this device's share of the person's tokens in the period, 0 to 1 */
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
}
