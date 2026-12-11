// Places the bundle on this machine: one full copy in the bundle home, and one stub per skill in each agent's skills folder.
import { createHash } from 'node:crypto'
import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The only lines that differ from grill-me-orca-sync's copy of this file.
export const ID = 'pstack-orca-sync'
export const LABEL = 'pstack'
const KEPT_FILE = 'pstack-models.md'
const KEPT_NOTE = 'kept your model choices'
// Plugins that follow the shared-skill convention in the README. A skill both install is placed once and serves the newer copy.
export const PEERS = ['grill-me-orca-sync']

const TREE = join(dirname(fileURLToPath(import.meta.url)), 'tree')
const markerOf = (id) => `.${id}.json`
const MARKER = markerOf(ID)
const CODEX_POLICY = join('agents', 'openai.yaml')
const POLICY_TEXT = 'policy:\n  allow_implicit_invocation: false\n'
// Each shared skill's upstream commit, its date and a hash of its folder, so two plugins can tell which copy is newer.
export const REVISIONS = 'revisions.json'
// Markers without this field come from releases that delete every entry carrying their marker on Remove (pstack-orca-sync 0.1.5 and older).
const CONVENTION = 1
// Both wordings: stubs written before the shared-skill convention say "pstack is installed at".
const STUB_LINE = /^This is a stub\. (?:pstack|The full copy) is installed at `([^`\r\n]+)`\./m
// Why: a release before the convention (its bundle has no revisions) checks its stubs for its own wording.
const OLD_WORDING = { 'pstack-orca-sync': 'pstack' }

// Same global skill folders Orca's own skill installer uses for these agents.
export function agentRoots(home = homedir()) {
  return [
    { agent: 'claude', agentHome: join(home, '.claude'), skills: join(home, '.claude', 'skills') },
    { agent: 'codex', agentHome: join(home, '.codex'), skills: join(home, '.agents', 'skills'), codexPolicy: true },
    { agent: 'antigravity', agentHome: join(home, '.gemini'), skills: join(home, '.gemini', 'config', 'skills') },
    { agent: 'cursor', agentHome: join(home, '.cursor'), skills: join(home, '.cursor', 'skills') },
    { agent: 'grok', agentHome: join(home, '.grok'), skills: join(home, '.grok', 'skills') }
  ]
}

export function bundleHome(home = homedir(), id = ID) {
  return join(resolve(home), `.${id}`)
}

const forward = (path) => path.split('\\').join('/')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Why lstat: a link, even a dangling one, is the user's own entry and must not be followed or replaced.
export function entryKind(path) {
  try {
    const stat = lstatSync(path)
    return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'dir' : 'file'
  } catch {
    return 'none'
  }
}

export function isFolder(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

// The hash a revision records: every file of the skill folder, by path, so both plugins get the same value for the same copy.
export function skillDigest(files) {
  const hash = createHash('sha256')
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(`${path}\n${bytes.length}\n`)
    hash.update(bytes)
  }
  return hash.digest('hex')
}

const markerData = (dir, id) => readJson(join(dir, markerOf(id))) ?? {}

// The plugin whose marker a folder holds, or null for an entry that belongs to the user.
// Why the recorded skill: a folder the user copied from an entry carries its marker, and that copy is theirs, not ours to delete.
export function ownerOf(dir) {
  if (entryKind(dir) !== 'dir') return null
  return (
    [ID, ...PEERS].find((id) => {
      if (entryKind(join(dir, markerOf(id))) !== 'file') return false
      const { skill } = markerData(dir, id)
      return typeof skill !== 'string' || skill === basename(dir)
    }) ?? null
  )
}

const isOurs = (dir) => ownerOf(dir) === ID
export const isLegacy = (dir, id) => markerData(dir, id).convention === undefined
export const stubPointer = (text) => text?.match(STUB_LINE)?.[1] ?? null

// A plugin wants a skill while its bundle home has a VERSION and that skill.
export function wants(home, id, skill) {
  const bundle = bundleHome(home, id)
  return entryKind(join(bundle, 'VERSION')) === 'file' && entryKind(join(bundle, 'skills', skill, 'SKILL.md')) === 'file'
}

// The revision a bundle folder records for a skill, or null when it records none (releases before the convention).
export function revisionIn(bundle, skill) {
  const record = readJson(join(bundle, REVISIONS))?.[skill]
  if (typeof record?.date !== 'string' || Number.isNaN(Date.parse(record.date)) || !/^[0-9a-f]{64}$/.test(record.sha256 ?? '')) return null
  return record
}

// Above 0 when `a` is newer. Why the hash breaks ties: both plugins must pick the same copy, and the same copy is never newer.
export function compareRevisions(a, b) {
  if (!a || !b) return a ? 1 : b ? -1 : 0
  if (a.sha256 === b.sha256) return 0
  return Date.parse(a.date) - Date.parse(b.date) || (a.sha256 < b.sha256 ? -1 : 1)
}

// Of the candidates, the one with the newest copy; on a tie the earlier one, so an entry does not change hands for nothing.
function newest(candidates) {
  return candidates.reduce((best, next) => (compareRevisions(next.revision, best.revision) > 0 ? next : best))
}

function removeIfEmpty(dir) {
  try {
    if (entryKind(dir) === 'dir' && readdirSync(dir).length === 0) rmdirSync(dir)
  } catch {
    // Someone else is using the folder; leaving it is harmless.
  }
}

// Every plugin following the convention writes this same stub, so one plugin can write it for another.
function stub(skill, source, target, holder = 'The full copy') {
  const frontmatter = source.match(/^---\r?\n[\s\S]*?\r?\n---/)?.[0]
  if (!frontmatter) throw new Error(`skills/${skill}/SKILL.md has no frontmatter`)
  const root = forward(target)
  return `${frontmatter.replace(/\r\n/g, '\n')}

# ${skill}

This is a stub. ${holder} is installed at \`${root}\`.

1. Read \`${root}/docs/harness/orca.md\` once per session.
2. Read \`${root}/skills/${skill}/SKILL.md\` in full and follow it. Relative links in that file resolve from its own folder.
`
}

// Why a recorded hash: a policy file is the plugins' only while it is exactly what a plugin wrote; anything else is the user's.
// Releases before the convention recorded nothing and always wrote POLICY_TEXT.
function policyIsPlaced(dir, marker) {
  const path = join(dir, CODEX_POLICY)
  if (entryKind(path) !== 'file') return false
  const hash = sha256(readFileSync(path))
  return marker.convention === undefined ? hash === sha256(POLICY_TEXT) : marker.policy === hash
}

// Writes the entry for `skill` as plugin `id` would: stub, Codex policy, then the marker with that plugin's version.
// Why only the marker of `replaces` goes, and last: two plugins placing a new entry at once must leave a marker, never none.
function place(dir, skill, { id, bundle, pointer, codexPolicy, replaces }) {
  const version = readFileSync(join(bundle, 'VERSION'), 'utf8').trim()
  const source = readFileSync(join(bundle, 'skills', skill, 'SKILL.md'), 'utf8')
  const placed = replaces ? policyIsPlaced(dir, markerData(dir, replaces)) : false
  const policyPath = join(dir, CODEX_POLICY)
  mkdirSync(dir, { recursive: true })
  const old = entryKind(join(bundle, REVISIONS)) === 'none' ? OLD_WORDING[id] : undefined
  writeFileSync(join(dir, 'SKILL.md'), stub(skill, source, pointer, old))
  let policy = null
  // Why: Codex ignores `disable-model-invocation`; its own policy file keeps a manual skill manual.
  if (codexPolicy && /^disable-model-invocation:\s*true\s*$/m.test(source)) {
    if (placed || entryKind(policyPath) === 'none') {
      mkdirSync(join(dir, 'agents'), { recursive: true })
      writeFileSync(policyPath, POLICY_TEXT)
      policy = sha256(POLICY_TEXT)
    }
  } else if (placed) {
    rmSync(policyPath, { force: true })
    removeIfEmpty(join(dir, 'agents'))
  }
  writeFileSync(join(dir, markerOf(id)), `${JSON.stringify({ version, convention: CONVENTION, skill, policy })}\n`)
  if (replaces && replaces !== id) rmSync(join(dir, markerOf(replaces)), { force: true })
}

// Why the Linux path: inside WSL the stub must name the peer's bundle as the distribution sees it.
function peerPointer(home, id, agentBundle) {
  return agentBundle ? posix.join(posix.dirname(agentBundle), `.${id}`) : bundleHome(home, id)
}

const placeFor = (dir, skill, id, { home, agentBundle, codexPolicy, replaces }) =>
  place(dir, skill, { id, bundle: bundleHome(home, id), pointer: peerPointer(home, id, agentBundle), codexPolicy, replaces })

function removeStub(dir) {
  const placed = policyIsPlaced(dir, markerData(dir, ID))
  for (const file of ['SKILL.md', MARKER]) rmSync(join(dir, file), { force: true })
  if (placed) rmSync(join(dir, CODEX_POLICY), { force: true })
  removeIfEmpty(join(dir, 'agents'))
  removeIfEmpty(dir)
}

// The peer that should get an entry we give up: of those still wanting the skill, the one with the newest copy.
function heir(home, skill) {
  const wanting = PEERS.filter((id) => wants(home, id, skill)).map((id) => ({ id, revision: revisionIn(bundleHome(home, id), skill) }))
  return wanting.length ? newest(wanting).id : null
}

// Gives up an entry we own. Why hand over: a peer that still wants the skill must not be left without it.
function release(dir, skill, { home, agentBundle, codexPolicy }) {
  const peer = heir(home, skill)
  if (!peer) removeStub(dir)
  else placeFor(dir, skill, peer, { home, agentBundle, codexPolicy, replaces: ID })
  return peer
}

// Which plugin's copy an entry should serve: the newest one among us and the peers that want the skill.
// Why a pre-convention peer entry is taken over: that release's Remove would delete it while we still rely on it.
function server(home, tree, dir, skill, owner) {
  const ours = { id: ID, revision: revisionIn(tree, skill) }
  const peers = PEERS.filter((id) => wants(home, id, skill)).map((id) => ({ id, revision: revisionIn(bundleHome(home, id), skill) }))
  const current = peers.find(({ id }) => id === owner)
  if (!current) return newest([ours, ...peers]).id
  // Why a missing SKILL.md is taken over too: that release has nothing left to serve there, and its installer may never run again.
  if (isLegacy(dir, owner)) {
    const text = readText(join(dir, 'SKILL.md'))
    return text === undefined || stubPointer(text) ? ID : owner
  }
  return newest([current, ours, ...peers.filter((peer) => peer !== current)]).id
}

export function install({ home = homedir(), tree = TREE, dryRun = false, agentBundle } = {}) {
  home = resolve(home)
  const target = bundleHome(home)
  const version = readFileSync(join(tree, 'VERSION'), 'utf8').trim()
  const skills = readdirSync(join(tree, 'skills'))
  if (!dryRun) {
    mkdirSync(target, { recursive: true })
    // Why revisions go first and come back last: a copy that fails halfway must not claim the newer revision.
    rmSync(join(target, REVISIONS), { force: true })
    // Why entry by entry: files the user keeps beside these, such as pstack's model choices, must survive a copy that fails halfway.
    for (const name of readdirSync(tree)) {
      if (name === 'VERSION' || name === REVISIONS) continue
      rmSync(join(target, name), { recursive: true, force: true })
      cpSync(join(tree, name), join(target, name), { recursive: true })
    }
    if (entryKind(join(tree, REVISIONS)) === 'file') cpSync(join(tree, REVISIONS), join(target, REVISIONS))
  }
  const agents = []
  for (const { agent, agentHome, skills: root, codexPolicy } of agentRoots(home)) {
    if (!isFolder(agentHome)) {
      agents.push({ agent, root, status: 'not-installed', placed: 0, skipped: [], shared: [] })
      continue
    }
    if (entryKind(root) !== 'none' && !isFolder(root)) {
      agents.push({ agent, root, status: 'blocked', placed: 0, skipped: [], shared: [] })
      continue
    }
    if (!dryRun && isFolder(root)) {
      for (const name of readdirSync(root)) {
        const dir = join(root, name)
        if (!skills.includes(name) && isOurs(dir)) release(dir, name, { home, agentBundle, codexPolicy })
      }
    }
    const skipped = []
    const shared = []
    let placed = 0
    for (const skill of skills) {
      const dir = join(root, skill)
      const owner = ownerOf(dir)
      // Why: anything already there without a marker is the user's own; never overwrite it.
      if (entryKind(dir) !== 'none' && !owner) {
        skipped.push(skill)
        continue
      }
      const serving = server(home, tree, dir, skill, owner)
      if (serving !== ID) {
        // A peer's copy is newer, or its live entry already gives the agent this skill: the entry is the peer's.
        shared.push({ skill, owner: serving })
        // Why rebuild a peer's entry that lost its SKILL.md, or whose stub names another path because the home folder moved or
        // was restored elsewhere: only that peer's Install would, and the agent must not wait for it.
        const text = readText(join(dir, 'SKILL.md'))
        const pointer = stubPointer(text)
        const moved = pointer !== null && pointer !== forward(peerPointer(home, serving, agentBundle))
        if (!dryRun && (serving !== owner || text === undefined || moved)) placeFor(dir, skill, serving, { home, agentBundle, codexPolicy, replaces: owner })
        continue
      }
      // Ours, absent, left behind by a peer that no longer wants it, or holding an older copy.
      placed += 1
      if (dryRun) continue
      place(dir, skill, { id: ID, bundle: tree, pointer: agentBundle ?? target, codexPolicy, replaces: owner })
    }
    agents.push({ agent, root, status: 'ok', placed, skipped, shared })
  }
  if (!dryRun) {
    const pendingVersion = join(target, 'VERSION.next')
    cpSync(join(tree, 'VERSION'), pendingVersion)
    renameSync(pendingVersion, join(target, 'VERSION'))
  }
  return { home: target, version, dryRun, agents }
}

export function refreshInstalled({ home = homedir(), tree = TREE, agentBundle } = {}) {
  const installed = join(bundleHome(home), 'VERSION')
  if (entryKind(installed) !== 'file') return null
  if (readFileSync(installed).equals(readFileSync(join(tree, 'VERSION')))) return null
  return install({ home, tree, agentBundle })
}

export function uninstall({ home = homedir(), tree = TREE, dryRun = false, agentBundle } = {}) {
  home = resolve(home)
  const agents = []
  for (const { agent, agentHome, skills: root, codexPolicy } of agentRoots(home)) {
    let removed = 0
    const handedOver = []
    for (const name of isFolder(root) ? readdirSync(root) : []) {
      const dir = join(root, name)
      if (!isOurs(dir)) continue
      // Why file by file: a note the user added inside a stub folder is theirs, so the folder stays if it is not empty.
      const peer = dryRun ? heir(home, name) : release(dir, name, { home, agentBundle, codexPolicy })
      if (peer) handedOver.push({ skill: name, owner: peer })
      else removed += 1
    }
    if (!dryRun) {
      removeIfEmpty(root)
      if (dirname(root) !== agentHome) removeIfEmpty(dirname(root))
    }
    agents.push({ agent, root, removed, handedOver })
  }
  const target = bundleHome(home)
  const kept = Boolean(KEPT_FILE) && entryKind(join(target, KEPT_FILE)) !== 'none'
  if (!dryRun && entryKind(target) === 'dir') {
    for (const name of readdirSync(tree)) rmSync(join(target, name), { recursive: true, force: true })
    removeIfEmpty(target)
  }
  return { home: target, dryRun, keptModels: kept, agents }
}

export function status({ home = homedir() } = {}) {
  home = resolve(home)
  const target = bundleHome(home)
  const versionFile = join(target, 'VERSION')
  const bundled = isFolder(join(target, 'skills')) ? readdirSync(join(target, 'skills')) : []
  return {
    home: target,
    version: entryKind(versionFile) === 'file' ? readFileSync(versionFile, 'utf8').trim() : null,
    agents: agentRoots(home).map(({ agent, skills: root }) => {
      const names = isFolder(root) ? readdirSync(root) : []
      return {
        agent,
        root,
        placed: names.filter((name) => isOurs(join(root, name))).length,
        shared: bundled.flatMap((skill) => {
          const owner = ownerOf(join(root, skill))
          return owner && owner !== ID ? [{ skill, owner }] : []
        })
      }
    })
  }
}

function list(entries) {
  const owners = new Map()
  for (const { skill, owner } of entries) owners.set(owner, [...(owners.get(owner) ?? []), skill])
  return [...owners].map(([owner, skills]) => `${skills.join(', ')} from ${owner}`)
}

export function summarize(result) {
  if (result.results) return [...result.results.map(summarize), ...result.skips].join('\n')
  const suffix = result.label ? ` (${result.label})` : ''
  const lines = [`${LABEL} home${suffix}: ${result.home}${result.version ? ` (${result.version.split('\n')[0]})` : ''}`]
  if (result.dryRun) lines.unshift(`Dry run${suffix}: nothing was written.`)
  for (const entry of result.agents) {
    if (entry.status === 'not-installed') lines.push(`${entry.agent}${suffix}: agent not found, nothing placed`)
    else if (entry.status === 'blocked') lines.push(`${entry.agent}${suffix}: ${entry.root} is not a folder, nothing placed`)
    else if ('removed' in entry) {
      const handed = (entry.handedOver ?? []).map(({ skill, owner }) => `, ${skill} ${result.dryRun ? 'would be handed' : 'handed'} to ${owner}`)
      lines.push(`${entry.agent}${suffix}: ${entry.removed} skills ${result.dryRun ? 'would be removed' : 'removed'}${handed.join('')}`)
    } else {
      const notes = []
      if (entry.skipped?.length) notes.push(`kept your own ${entry.skipped.join(', ')}`)
      if (entry.shared?.length) notes.push(...list(entry.shared).map((text) => `uses ${text}`))
      lines.push(`${entry.agent}${suffix}: ${entry.placed} skills${notes.map((note) => `, ${note}`).join('')}`)
    }
  }
  if (result.keptModels) lines.push(`${KEPT_NOTE}${suffix}: ${join(result.home, KEPT_FILE)}`)
  return lines.join('\n')
}
