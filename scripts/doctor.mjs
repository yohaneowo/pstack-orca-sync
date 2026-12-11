#!/usr/bin/env node
// Checks an install without writing: every bundled skill must have an entry in each agent found, each stub must point at a
// bundle home that has its skill and carry the installed version, and a skill shared with a peer plugin must serve the newest copy.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentRoots, bundleHome, compareRevisions, entryKind, ID, isFolder, isLegacy, LABEL, ownerOf, PEERS, revisionIn, stubPointer, wants } from '../skill-placement.mjs'

const USAGE = 'Usage: node scripts/doctor.mjs --home <dir>'
const SHOWN = 5

// Why 2: exit code 1 means a broken, stale or missing entry.
function fail(message) {
  console.error(`${message}\n${USAGE}`)
  process.exit(2)
}

function attempt(read) {
  try {
    return read()
  } catch {
    return undefined
  }
}

// Why: a VERSION saved with CRLF is still the same version.
const clean = (version) => (typeof version === 'string' ? version.replace(/\r\n/g, '\n').trim() : '')

function broken(dir, skill, id) {
  const text = attempt(() => readFileSync(join(dir, 'SKILL.md'), 'utf8'))
  if (text === undefined) return 'has no SKILL.md'
  const pointed = stubPointer(text)
  if (!pointed) return `names no ${id === ID ? LABEL : id} home`
  if (!isFolder(pointed)) return `points at ${pointed}, which does not exist`
  if (attempt(() => statSync(join(pointed, 'skills', skill, 'SKILL.md')).isFile()) !== true) return `${pointed} does not have this skill`
  return null
}

// Why the first differing line: VERSION has several lines, and the first one often still matches.
function stale(recorded, installed) {
  if (recorded === installed && installed) return null
  if (!recorded) return 'records no version'
  if (!installed) return `${LABEL} home has no VERSION`
  const [have, want] = [recorded.split('\n'), installed.split('\n')]
  let line = 0
  while (have[line] === want[line]) line += 1
  return `records "${have[line] ?? ''}", ${LABEL} home has "${want[line] ?? ''}"`
}

// Why no default: a check must never land on the real home folder by accident.
const [flag, value, ...extra] = process.argv.slice(2)
if (flag !== '--home' || !value || value.startsWith('-') || extra.length) fail('--home needs a folder, and is the only option')
const home = resolve(value)
if (!isFolder(home)) fail(`Not a folder: ${home}`)

const target = bundleHome(home)
const installed = clean(attempt(() => readFileSync(join(target, 'VERSION'), 'utf8')))
const bundled = installed && isFolder(join(target, 'skills')) ? readdirSync(join(target, 'skills')) : []
console.log(`${LABEL} home: ${target} (${installed.split('\n')[0] || 'no VERSION'})`)

let bad = 0
for (const { agent, agentHome, skills: root } of agentRoots(home)) {
  const counts = { broken: 0, stale: 0, missing: 0 }
  const found = new Map()
  const note = (kind, reason, skill) => {
    if (!reason) return
    counts[kind] += 1
    found.set(`${kind}, ${reason}`, [...(found.get(`${kind}, ${reason}`) ?? []), skill])
  }
  const names = isFolder(root) ? readdirSync(root) : []
  const ours = names.filter((name) => entryKind(join(root, name)) === 'dir' && ownerOf(join(root, name)) === ID)
  const shared = []
  for (const skill of ours) {
    const dir = join(root, skill)
    note('broken', broken(dir, skill, ID), skill)
    note('stale', stale(clean(attempt(() => JSON.parse(readFileSync(join(dir, `.${ID}.json`), 'utf8')).version)), installed), skill)
    const newer = PEERS.find((id) => wants(home, id, skill) && compareRevisions(revisionIn(bundleHome(home, id), skill), revisionIn(target, skill)) > 0)
    if (newer) note('stale', `serves an older copy than ${newer}`, skill)
  }
  // Why only where the agent is set up: Install places nothing for an agent that is not on the machine.
  if (isFolder(agentHome)) {
    for (const skill of bundled) {
      const dir = join(root, skill)
      const owner = ownerOf(dir)
      if (owner === ID) continue
      if (entryKind(dir) === 'none') {
        note('missing', 'no entry', skill)
        continue
      }
      if (!owner) continue
      shared.push(skill)
      const reason = broken(dir, skill, owner)
      note('broken', reason && `${owner}'s entry ${reason}`, skill)
      if (!wants(home, owner, skill)) note('stale', `held by ${owner}, which no longer has it`, skill)
      else if (isLegacy(dir, owner)) note('stale', `held by a release of ${owner} that deletes it on Remove`, skill)
      else if (compareRevisions(revisionIn(target, skill), revisionIn(bundleHome(home, owner), skill)) > 0) note('stale', `${owner}'s copy is older than ours`, skill)
    }
  }
  bad += counts.broken + counts.stale + counts.missing
  const from = shared.length ? `, ${shared.length} from peers` : ''
  console.log(`${agent}: ${ours.length} stubs${from}, ${counts.broken} broken, ${counts.stale} stale, ${counts.missing} missing`)
  // Why capped: one changed VERSION makes every stub stale, and sixty names say nothing the count does not.
  for (const [problem, skills] of found) {
    const all = skills.length === ours.length && ours.length > 1
    const more = skills.length > SHOWN ? `, +${skills.length - SHOWN} more` : ''
    console.log(`  ${problem}: ${all ? `all ${ours.length}` : skills.slice(0, SHOWN).join(', ') + more}`)
  }
}
if (bad) {
  // Why either installer: each one rebuilds a missing entry or stub for whichever plugin should serve it.
  console.log(`Run the ${LABEL} installer again to fix broken, stale or missing entries.`)
  process.exitCode = 1
}
