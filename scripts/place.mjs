#!/usr/bin/env node
// Runs the plugin's commands without Orca.
import { summarize } from '../skill-placement.mjs'
import { runTargets } from '../targets.mjs'

const USAGE = 'Usage: node scripts/place.mjs <install|uninstall|status> [--dry-run] [--json] [--home <dir>]'

function fail(message) {
  console.error(`${message}\n${USAGE}`)
  process.exit(1)
}

const [command, ...rest] = process.argv.slice(2)
if (!['install', 'status', 'uninstall'].includes(command)) fail(`Unknown command: ${command ?? '(none)'}`)

const options = {}
let json = false
for (let index = 0; index < rest.length; index += 1) {
  const flag = rest[index]
  if (flag === '--dry-run') options.dryRun = true
  else if (flag === '--json') json = true
  else if (flag === '--home') {
    const value = rest[(index += 1)]
    // Why: a missing value must never fall back to the real home folder.
    if (!value || value.startsWith('--')) fail('--home needs a folder')
    options.home = value
  } else fail(`Unknown option: ${flag}`)
}

const result = await runTargets(command, options)
console.log(json ? JSON.stringify(result, null, 2) : summarize(result))
