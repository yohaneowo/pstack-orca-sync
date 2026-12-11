// Places the bundle on this machine: one full copy in the bundle home, and one stub per skill in each agent's skills folder.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The only lines that differ from grill-me-orca-sync's copy of this file.
export const ID = 'pstack-orca-sync'
const LABEL = 'pstack'
const KEPT_FILE = 'pstack-models.md'
const KEPT_NOTE = 'kept your model choices'
// Plugins that follow the shared-skill convention in the README. A skill both install is placed once, by whichever came first.
export const PEERS = ['grill-me-orca-sync']

const TREE = join(dirname(fileURLToPath(import.meta.url)), 'tree')
const markerOf = (id) => `.${id}.json`
const MARKER = markerOf(ID)
const CODEX_POLICY = join('agents', 'openai.yaml')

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

// Why lstat: a link, even a dangling one, is the user's own entry and must not be followed or replaced.
function entryKind(path) {
  try {
    const stat = lstatSync(path)
    return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'dir' : 'file'
  } catch {
    return 'none'
  }
}

function isFolder(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

// The plugin whose marker a folder holds, or null for an entry that belongs to the user.
function ownerOf(dir) {
  if (entryKind(dir) !== 'dir') return null
  return [ID, ...PEERS].find((id) => entryKind(join(dir, markerOf(id))) === 'file') ?? null
}

const isOurs = (dir) => ownerOf(dir) === ID

// A plugin wants a skill while its bundle home has a VERSION and that skill.
function wants(home, id, skill) {
  const bundle = bundleHome(home, id)
  return entryKind(join(bundle, 'VERSION')) === 'file' && entryKind(join(bundle, 'skills', skill, 'SKILL.md')) === 'file'
}

function removeIfEmpty(dir) {
  try {
    if (entryKind(dir) === 'dir' && readdirSync(dir).length === 0) rmdirSync(dir)
  } catch {
    // Someone else is using the folder; leaving it is harmless.
  }
}

// Every plugin following the convention writes this same stub, so one plugin can write it for another.
function stub(skill, source, target) {
  const frontmatter = source.match(/^---\r?\n[\s\S]*?\r?\n---/)?.[0]
  if (!frontmatter) throw new Error(`skills/${skill}/SKILL.md has no frontmatter`)
  const root = forward(target)
  return `${frontmatter.replace(/\r\n/g, '\n')}

# ${skill}

This is a stub. The full copy is installed at \`${root}\`.

1. Read \`${root}/docs/harness/orca.md\` once per session.
2. Read \`${root}/skills/${skill}/SKILL.md\` in full and follow it. Relative links in that file resolve from its own folder.
`
}

// Writes the entry for `skill` as plugin `id` would: stub, marker with that plugin's version, Codex policy.
// Why only the marker of `replaces` goes: two plugins placing a new entry at once must leave a marker, never none.
function place(dir, skill, { id, bundle, pointer, codexPolicy, replaces }) {
  const version = readFileSync(join(bundle, 'VERSION'), 'utf8').trim()
  const source = readFileSync(join(bundle, 'skills', skill, 'SKILL.md'), 'utf8')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), stub(skill, source, pointer))
  writeFileSync(join(dir, markerOf(id)), `${JSON.stringify({ version })}\n`)
  if (replaces && replaces !== id) rmSync(join(dir, markerOf(replaces)), { force: true })
  // Why: Codex ignores `disable-model-invocation`; its own policy file keeps a manual skill manual.
  if (codexPolicy && /^disable-model-invocation:\s*true\s*$/m.test(source)) {
    mkdirSync(join(dir, 'agents'), { recursive: true })
    writeFileSync(join(dir, CODEX_POLICY), 'policy:\n  allow_implicit_invocation: false\n')
  } else {
    rmSync(join(dir, CODEX_POLICY), { force: true })
    removeIfEmpty(join(dir, 'agents'))
  }
}

// Why the Linux path: inside WSL the stub must name the peer's bundle as the distribution sees it.
function peerPointer(home, id, agentBundle) {
  return agentBundle ? posix.join(posix.dirname(agentBundle), `.${id}`) : bundleHome(home, id)
}

function removeStub(dir) {
  for (const file of ['SKILL.md', MARKER, CODEX_POLICY]) rmSync(join(dir, file), { force: true })
  removeIfEmpty(join(dir, 'agents'))
  removeIfEmpty(dir)
}

// Gives up an entry we own. Why hand over: a peer that still wants the skill must not be left without it.
function release(dir, skill, { home, agentBundle, codexPolicy }) {
  const peer = PEERS.find((id) => wants(home, id, skill))
  if (!peer) {
    removeStub(dir)
    return null
  }
  place(dir, skill, { id: peer, bundle: bundleHome(home, peer), pointer: peerPointer(home, peer, agentBundle), codexPolicy, replaces: ID })
  return peer
}

export function install({ home = homedir(), tree = TREE, dryRun = false, agentBundle } = {}) {
  home = resolve(home)
  const target = bundleHome(home)
  const version = readFileSync(join(tree, 'VERSION'), 'utf8').trim()
  const skills = readdirSync(join(tree, 'skills'))
  if (!dryRun) {
    mkdirSync(target, { recursive: true })
    // Why entry by entry: files the user keeps beside these, such as pstack's model choices, must survive a copy that fails halfway.
    for (const name of readdirSync(tree)) {
      if (name === 'VERSION') continue
      rmSync(join(target, name), { recursive: true, force: true })
      cpSync(join(tree, name), join(target, name), { recursive: true })
    }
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
      // Why: a peer's live entry already gives the agent this skill; we rely on it and leave it alone.
      if (owner && owner !== ID && wants(home, owner, skill)) {
        shared.push({ skill, owner })
        continue
      }
      // Why: anything already there without a marker is the user's own; never overwrite it.
      if (entryKind(dir) !== 'none' && !owner) {
        skipped.push(skill)
        continue
      }
      // Ours, absent, or left behind by a peer that no longer wants it.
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
      const peer = dryRun ? PEERS.find((id) => wants(home, id, name)) : release(dir, name, { home, agentBundle, codexPolicy })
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
