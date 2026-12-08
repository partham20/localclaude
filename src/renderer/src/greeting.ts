/** The welcome line on an empty chat, by the time of day: "Good morning, Partha", "Up late, Partha?". */
export function greeting(name: string, now = new Date()): string {
  const first = name.trim().split(/\s+/)[0] ?? ''
  const h = now.getHours()
  const [lead, end] = h < 5 ? ['Up late', '?'] : h < 12 ? ['Good morning', ''] : h < 17 ? ['Good afternoon', ''] : h < 22 ? ['Good evening', ''] : ['Up late', '?']
  return first ? `${lead}, ${first}${end}` : lead + end
}
