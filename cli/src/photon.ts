// The `photon` command.
import { processIo, run } from './main'

void run(process.argv.slice(2), processIo()).then((code) => {
  // let what's written reach the terminal or pipe before leaving
  process.stdout.write('', () => process.exit(code))
})
