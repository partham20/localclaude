// Picking the Claude Code native binary that can run on this computer. The Agent SDK ships a glibc and a
// musl build for Linux. A binary built for the other C library can't start (its loader, like
// /lib/ld-musl-x86_64.so.1, isn't there), so Photon looks at what each one needs before it uses it.
import { accessSync, chmodSync, closeSync, constants, existsSync, openSync, readSync } from 'node:fs'

/** True on a Linux whose C library is musl (Alpine and the like). */
export function isMuslHost(): boolean {
  if (process.platform !== 'linux') return false
  try {
    const header = (process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined)?.header
    if (header?.glibcVersionRuntime) return false
  } catch {
    /* look for the loaders instead */
  }
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : process.arch
  return existsSync(`/lib/ld-musl-${arch}.so.1`) && !existsSync('/lib64/ld-linux-x86-64.so.2') && !existsSync('/lib/ld-linux-aarch64.so.1')
}

/** The Agent SDK's binary packages for this computer, the one for its own C library first. */
export function binaryPackages(base: string, platform = process.platform, arch = process.arch, musl = isMuslHost()): string[] {
  if (platform !== 'linux') return [`${base}-${platform}-${arch}`]
  const glibc = `${base}-linux-${arch}`
  const muslPkg = `${base}-linux-${arch}-musl`
  return musl ? [muslPkg, glibc] : [glibc, muslPkg]
}

/**
 * The loader an ELF binary asks for (like /lib64/ld-linux-x86-64.so.2), null when it needs none (static),
 * undefined when the file isn't an ELF binary or can't be read.
 */
export function elfInterpreter(path: string): string | null | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const h = Buffer.alloc(64)
    if (readSync(fd, h, 0, 64, 0) < 52 || h.readUInt32BE(0) !== 0x7f454c46) return undefined
    const is64 = h[4] === 2
    const le = h[5] === 1
    const u16 = (b: Buffer, o: number): number => (le ? b.readUInt16LE(o) : b.readUInt16BE(o))
    const u32 = (b: Buffer, o: number): number => (le ? b.readUInt32LE(o) : b.readUInt32BE(o))
    const u64 = (b: Buffer, o: number): number => Number(le ? b.readBigUInt64LE(o) : b.readBigUInt64BE(o))
    const phoff = is64 ? u64(h, 32) : u32(h, 28)
    const phentsize = u16(h, is64 ? 54 : 42)
    const phnum = u16(h, is64 ? 56 : 44)
    if (!phoff || !phentsize || phnum > 512) return null
    const ph = Buffer.alloc(phentsize * phnum)
    readSync(fd, ph, 0, ph.length, phoff)
    for (let i = 0; i < phnum; i++) {
      const at = i * phentsize
      if (u32(ph, at) !== 3) continue // PT_INTERP
      const offset = is64 ? u64(ph, at + 8) : u32(ph, at + 4)
      const size = Math.min(is64 ? u64(ph, at + 32) : u32(ph, at + 16), 256)
      const s = Buffer.alloc(size)
      readSync(fd, s, 0, size, offset)
      return s.toString('utf8').replace(/\0.*$/s, '')
    }
    return null
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** Why this binary can't start here, or null when nothing stands in its way. Makes it executable when it isn't. */
export function launchProblem(path: string, exists: (p: string) => boolean = existsSync): string | null {
  if (process.platform === 'win32') return null
  try {
    accessSync(path, constants.X_OK)
  } catch {
    try {
      chmodSync(path, 0o755)
    } catch {
      return `${path} isn’t executable`
    }
  }
  if (process.platform !== 'linux') return null
  const interp = elfInterpreter(path)
  if (interp && !exists(interp)) return `${path} needs ${interp}, which this computer doesn’t have${/musl/.test(interp) ? ' (it’s the musl build, for Alpine-like systems)' : ''}`
  return null
}
