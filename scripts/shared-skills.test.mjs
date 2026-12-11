// Tests for the shared-skill convention. This file is the same in pstack-orca-sync and grill-me-orca-sync.
// The peer plugin is this repo's own skill-placement.mjs with its id lines swapped, so both sides run real installer code.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as ours from '../skill-placement.mjs'

const { ID, PEERS, REVISIONS, skillDigest } = ours
const PEER = PEERS[0]
const SOURCE = fileURLToPath(new URL('../skill-placement.mjs', import.meta.url))
const TREE = fileURLToPath(new URL('../tree', import.meta.url))
const DOCTOR = fileURLToPath(new URL('./doctor.mjs', import.meta.url))
const POLICY = 'policy:\n  allow_implicit_invocation: false\n'
const SHARED_NAME = 'grilling'
// A skill of this plugin that Codex must not start on its own, so Install writes a policy file for it.
const MANUAL = readdirSync(join(TREE, 'skills')).find(
  (skill) => skill !== SHARED_NAME && /^disable-model-invocation:\s*true\s*$/m.test(readFileSync(join(TREE, 'skills', skill, 'SKILL.md'), 'utf8'))
)

function scratch(t, name) {
  const root = mkdtempSync(join(tmpdir(), `${name}-`))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  for (const agent of ['.claude', '.codex']) mkdirSync(join(home, agent), { recursive: true })
  return { root, home }
}

// The other plugin's installer: the same code with the two plugin ids swapped.
let peerModule
async function peer() {
  if (peerModule) return peerModule
  const dir = mkdtempSync(join(tmpdir(), 'shared-peer-'))
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  const text = readFileSync(SOURCE, 'utf8')
    .replace(`export const ID = '${ID}'`, `export const ID = '${PEER}'`)
    .replace(`export const PEERS = ['${PEER}']`, `export const PEERS = ['${ID}']`)
  assert.notEqual(text, readFileSync(SOURCE, 'utf8'))
  writeFileSync(join(dir, 'skill-placement.mjs'), text)
  peerModule = await import(pathToFileURL(join(dir, 'skill-placement.mjs')).href)
  assert.equal(peerModule.ID, PEER)
  return peerModule
}

// A bundle tree with one shared skill whose copy is from `date`. Why a fresh text per date: a newer copy is a different copy.
function tree(root, name, { date, from = TREE, manual = false }) {
  const dir = join(root, name)
  if (from) cpSync(from, dir, { recursive: true })
  else {
    mkdirSync(join(dir, 'docs', 'harness'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'harness', 'orca.md'), 'adapter\n')
  }
  const skill = join(dir, 'skills', SHARED_NAME)
  rmSync(skill, { recursive: true, force: true })
  mkdirSync(skill, { recursive: true })
  const text = `---\nname: ${SHARED_NAME}\ndescription: copy from ${date}\n${manual ? 'disable-model-invocation: true\n' : ''}---\n\nText from ${date}.\n`
  writeFileSync(join(skill, 'SKILL.md'), text)
  const revisions = from ? JSON.parse(readFileSync(join(dir, REVISIONS), 'utf8')) : {}
  revisions[SHARED_NAME] = { repository: 'mattpocock/skills', commit: 'f'.repeat(40), date, sha256: skillDigest([['SKILL.md', Buffer.from(text)]]) }
  writeFileSync(join(dir, REVISIONS), JSON.stringify(revisions))
  writeFileSync(join(dir, 'VERSION'), `${name} ${date}\n`)
  return dir
}

const entries = (home) => [join(home, '.claude', 'skills', SHARED_NAME), join(home, '.agents', 'skills', SHARED_NAME)]
const markerOf = (id) => `.${id}.json`

// Which plugin an entry serves, checked from both its marker and the path its stub names.
function servedBy(dir, home) {
  const owners = [ID, PEER].filter((id) => existsSync(join(dir, markerOf(id))))
  assert.equal(owners.length, 1, `${dir} has ${owners.length} markers`)
  const text = readFileSync(join(dir, 'SKILL.md'), 'utf8')
  assert.ok(text.includes(`installed at \`${join(home, `.${owners[0]}`).split('\\').join('/')}\``), text)
  return owners[0]
}

function served(home, expected, date) {
  for (const dir of entries(home)) {
    assert.equal(servedBy(dir, home), expected)
    if (date) assert.match(readFileSync(join(dir, 'SKILL.md'), 'utf8'), new RegExp(`description: copy from ${date}`))
  }
}

function doctor(home) {
  const run = spawnSync(process.execPath, [DOCTOR, '--home', home], { encoding: 'utf8' })
  return { status: run.status, output: run.stdout + run.stderr }
}

const OLD = '2026-01-01T00:00:00.000Z'
const NEW = '2026-06-01T00:00:00.000Z'
const NEWER = '2027-01-01T00:00:00.000Z'

test('the newer copy serves the shared entry when the other plugin arrives or updates late', async t => {
  const { root, home } = scratch(t, 'shared-late')
  const other = await peer()
  const peerOld = tree(root, 'peer-old', { date: OLD, from: null })
  const peerNewer = tree(root, 'peer-newer', { date: NEWER, from: null })
  const mine = tree(root, 'mine', { date: NEW })

  // The peer was first and holds an older copy; ours arrives later with a newer one and takes the entry over.
  other.install({ home, tree: peerOld })
  served(home, PEER, OLD)
  const result = ours.install({ home, tree: mine })
  assert.doesNotMatch(ours.summarize(result), /uses grilling/)
  served(home, ID, NEW)
  assert.equal(doctor(home).status, 0)

  // The peer updates late to an even newer copy: its refresh takes the entry back.
  other.refreshInstalled({ home, tree: peerNewer })
  served(home, PEER, NEWER)
  // Our next run keeps relying on it, and our doctor agrees.
  assert.match(ours.summarize(ours.install({ home, tree: mine })), new RegExp(`uses grilling from ${PEER}`))
  served(home, PEER, NEWER)
  const checked = doctor(home)
  assert.equal(checked.status, 0, checked.output)
  assert.match(checked.output, /1 from peers/)
})

test('an update that never ran its placement still hands the entry to the newer copy', async t => {
  const { root, home } = scratch(t, 'shared-failed')
  const other = await peer()
  const mine = tree(root, 'mine', { date: NEW })
  ours.install({ home, tree: mine })
  other.install({ home, tree: tree(root, 'peer-old', { date: OLD, from: null }) })
  served(home, ID, NEW)

  // The peer's bundle is updated but its placement failed: only its bundle home has the newer copy.
  const bundle = join(home, `.${PEER}`)
  cpSync(tree(root, 'peer-newer', { date: NEWER, from: null }), bundle, { recursive: true })
  const checked = doctor(home)
  assert.equal(checked.status, 1)
  assert.match(checked.output, new RegExp(`serves an older copy than ${PEER}`))
  ours.install({ home, tree: mine })
  served(home, PEER, NEWER)
  assert.equal(doctor(home).status, 0)

  // Ours staying on an older copy never takes the entry back.
  ours.install({ home, tree: tree(root, 'mine-old', { date: OLD }) })
  served(home, PEER, NEWER)
})

test('removing the plugin that holds the newer copy hands the entry to the copy that is left', async t => {
  for (const [holder, remover] of [['ours', 'peer'], ['peer', 'ours']]) {
    const { root, home } = scratch(t, `shared-remove-${holder}`)
    const other = await peer()
    const plugins = { ours, peer: other }
    const ids = { ours: ID, peer: PEER }
    const dates = { [holder]: NEWER, [remover]: OLD }
    const trees = { ours: tree(root, 'mine', { date: dates.ours }), peer: tree(root, 'theirs', { date: dates.peer, from: null }) }
    ours.install({ home, tree: trees.ours })
    other.install({ home, tree: trees.peer })
    served(home, ids[holder], NEWER)

    // Removing the holder: the entry goes to the plugin still installed, pointing at its own copy.
    const removed = plugins[holder].uninstall({ home, tree: trees[holder] })
    assert.match(plugins[holder].summarize(removed), new RegExp(`grilling handed to ${ids[remover]}`))
    served(home, ids[remover], OLD)
    if (remover === 'ours') assert.equal(doctor(home).status, 0)
  }
})

test('a Codex policy file the user added is kept on Install and Remove', async t => {
  const { root, home } = scratch(t, 'shared-policy')
  ours.install({ home })
  const codex = join(home, '.agents', 'skills')
  // The reviewer's case: a policy file inside an entry that had none, even with the very text a plugin writes.
  const own = join(codex, SHARED_NAME, 'agents', 'openai.yaml')
  mkdirSync(join(codex, SHARED_NAME, 'agents'), { recursive: true })
  writeFileSync(own, POLICY)
  // A manual skill's policy the user changed is theirs from then on.
  const edited = join(codex, MANUAL, 'agents', 'openai.yaml')
  assert.equal(readFileSync(edited, 'utf8'), POLICY)
  writeFileSync(edited, 'policy:\n  allow_implicit_invocation: true\n')

  ours.install({ home })
  assert.equal(readFileSync(own, 'utf8'), POLICY)
  assert.match(readFileSync(edited, 'utf8'), /allow_implicit_invocation: true/)
  // A refresh with a new version does the same.
  ours.install({ home, tree: tree(root, 'next', { date: NEWER }) })
  assert.equal(readFileSync(own, 'utf8'), POLICY)
  assert.match(readFileSync(edited, 'utf8'), /allow_implicit_invocation: true/)

  ours.uninstall({ home })
  assert.equal(readFileSync(own, 'utf8'), POLICY)
  assert.match(readFileSync(edited, 'utf8'), /allow_implicit_invocation: true/)
  assert.equal(existsSync(join(codex, SHARED_NAME, 'SKILL.md')), false)
  assert.equal(existsSync(join(codex, MANUAL, `.${ID}.json`)), false)
})

test('a Codex policy file the plugins wrote is updated and removed, also after a handover', async t => {
  const { root, home } = scratch(t, 'shared-policy-placed')
  const other = await peer()
  const codex = join(home, '.agents', 'skills')
  ours.install({ home })
  const placed = join(codex, MANUAL, 'agents', 'openai.yaml')
  assert.equal(readFileSync(placed, 'utf8'), POLICY)

  // A manual shared skill: the policy goes with the entry when it changes hands, and still counts as placed.
  ours.install({ home, tree: tree(root, 'mine', { date: OLD, manual: true }) })
  const sharedPolicy = join(codex, SHARED_NAME, 'agents', 'openai.yaml')
  assert.equal(readFileSync(sharedPolicy, 'utf8'), POLICY)
  other.install({ home, tree: tree(root, 'theirs', { date: NEWER, from: null }) })
  served(home, PEER, NEWER)
  // The newer copy is not manual, so the placed policy goes.
  assert.equal(existsSync(join(codex, SHARED_NAME, 'agents')), false)

  ours.uninstall({ home })
  assert.equal(existsSync(join(codex, MANUAL)), false)
})

test('entries from releases before the convention: placed policy files are recognised, the user\'s are kept', t => {
  const { home } = scratch(t, 'shared-policy-legacy')
  ours.install({ home })
  const codex = join(home, '.agents', 'skills')
  const legacy = (skill, policy) => {
    const dir = join(codex, skill)
    writeFileSync(join(dir, `.${ID}.json`), `${JSON.stringify({ version: 'old' })}\n`)
    mkdirSync(join(dir, 'agents'), { recursive: true })
    writeFileSync(join(dir, 'agents', 'openai.yaml'), policy)
    return join(dir, 'agents', 'openai.yaml')
  }
  // An old release wrote exactly this text; on a skill that is not manual it goes.
  const written = legacy(SHARED_NAME, POLICY)
  ours.install({ home })
  assert.equal(existsSync(written), false)
  // Any other text was never written by a plugin.
  const users = legacy(SHARED_NAME, 'interface:\n  display_name: mine\n')
  ours.install({ home })
  assert.match(readFileSync(users, 'utf8'), /display_name: mine/)
  ours.uninstall({ home })
  assert.match(readFileSync(users, 'utf8'), /display_name: mine/)
})

test('doctor reports a bundled skill with no entry, and accepts the user\'s own', t => {
  const { home } = scratch(t, 'shared-missing')
  ours.install({ home })
  assert.equal(doctor(home).status, 0)
  rmSync(join(home, '.claude', 'skills', SHARED_NAME), { recursive: true })
  const checked = doctor(home)
  assert.equal(checked.status, 1)
  assert.match(checked.output, /claude: .*, 1 missing/)
  assert.match(checked.output, new RegExp(`missing, no entry: ${SHARED_NAME}`))
  mkdirSync(join(home, '.claude', 'skills', SHARED_NAME))
  writeFileSync(join(home, '.claude', 'skills', SHARED_NAME, 'SKILL.md'), 'mine')
  assert.equal(doctor(home).status, 0)
})

// What the Remove of a release before the convention (pstack-orca-sync 0.1.5) does: delete every entry carrying its marker.
function legacyRemove(home, id) {
  for (const root of [join(home, '.claude', 'skills'), join(home, '.agents', 'skills')]) {
    for (const name of existsSync(root) ? readdirSync(root) : []) {
      const dir = join(root, name)
      if (!existsSync(join(dir, markerOf(id)))) continue
      for (const file of ['SKILL.md', markerOf(id), join('agents', 'openai.yaml')]) rmSync(join(dir, file), { force: true })
      for (const empty of [join(dir, 'agents'), dir]) if (existsSync(empty) && !readdirSync(empty).length) rmdirSync(empty)
    }
  }
}

const legacyWording = PEER === 'pstack-orca-sync' ? 'pstack' : 'The full copy'

// What such a release leaves on disk: a bundle without revisions, and entries whose marker records only a version.
function legacyPeer(home) {
  const bundle = join(home, `.${PEER}`)
  for (const skill of [SHARED_NAME, 'peer-only']) {
    mkdirSync(join(bundle, 'skills', skill), { recursive: true })
    writeFileSync(join(bundle, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: legacy\n---\n\nLegacy.\n`)
    for (const dir of entries(home).map((entry) => join(entry, '..', skill))) {
      mkdirSync(dir, { recursive: true })
      const root = bundle.split('\\').join('/')
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${skill}\n---\n\n# ${skill}\n\nThis is a stub. ${legacyWording} is installed at \`${root}\`.\n`)
      writeFileSync(join(dir, markerOf(PEER)), `${JSON.stringify({ version: 'legacy' })}\n`)
    }
  }
  writeFileSync(join(bundle, 'VERSION'), 'legacy\n')
}

test('an entry placed by a peer release before the convention is taken over, so its Remove cannot strip it', async t => {
  for (const order of ['legacy removed first', 'ours removed first']) {
    const { home } = scratch(t, 'shared-legacy')
    legacyPeer(home)
    // Before our Install the entry is held by the old release; the doctor says so.
    cpSync(TREE, join(home, `.${ID}`), { recursive: true })
    const before = doctor(home)
    assert.equal(before.status, 1)
    assert.match(before.output, new RegExp(`held by a release of ${PEER} that deletes it on Remove`))
    rmSync(join(home, `.${ID}`), { recursive: true })

    assert.doesNotMatch(ours.summarize(ours.install({ home })), /uses grilling/)
    served(home, ID)
    // The old release's own skills are left to it.
    assert.ok(existsSync(join(home, '.claude', 'skills', 'peer-only', markerOf(PEER))))
    assert.equal(doctor(home).status, 0)

    if (order === 'legacy removed first') {
      legacyRemove(home, PEER)
      rmSync(join(home, `.${PEER}`), { recursive: true })
      served(home, ID)
      assert.equal(existsSync(join(home, '.claude', 'skills', 'peer-only')), false)
      assert.equal(doctor(home).status, 0)
      ours.uninstall({ home })
      for (const dir of entries(home)) assert.equal(existsSync(dir), false)
    } else {
      // Ours goes first: the old release still wants the skill, so it gets the entry back, and its Remove then deletes it as before.
      assert.match(ours.summarize(ours.uninstall({ home })), new RegExp(`grilling handed to ${PEER}`))
      served(home, PEER)
      // In the wording that release's own doctor reads.
      for (const dir of entries(home)) assert.match(readFileSync(join(dir, 'SKILL.md'), 'utf8'), new RegExp(`This is a stub\\. ${legacyWording} is installed at`))
      legacyRemove(home, PEER)
      for (const dir of entries(home)) assert.equal(existsSync(dir), false)
    }
  }
})

// What the Orca adapter tells an agent to do for a skill another skill calls: read the entry in its own skills folder,
// follow it when it is a plugin stub, use it as it is when it is a full skill, and read the bundle's copy only when there is none.
function readCalledSkill(root, name, bundle) {
  const entry = join(root, name, 'SKILL.md')
  if (!existsSync(entry)) return readFileSync(join(bundle, 'skills', name, 'SKILL.md'), 'utf8')
  const text = readFileSync(entry, 'utf8')
  const pointer = text.includes('This is a stub.') ? ours.stubPointer(text) : null
  return pointer ? readFileSync(join(pointer, 'skills', name, 'SKILL.md'), 'utf8') : text
}

test('the adapter routes a called skill through the agent\'s entry, so it reads the newer copy during version skew', async t => {
  const adapter = readFileSync(join(TREE, 'docs', 'harness', 'orca.md'), 'utf8')
  // The adapter names each agent's skills folder exactly where Install puts the entries, and the stub's first words.
  for (const { skills } of ours.agentRoots('/h')) assert.ok(adapter.includes(`\`~/${relative('/h', skills).split('\\').join('/')}\``), skills)
  assert.ok(adapter.includes('`This is a stub.`'))
  // Every name a bundled skill calls through the Skill tool, and the shared skill itself.
  const called = new Set([SHARED_NAME])
  for (const skill of readdirSync(join(TREE, 'skills'))) {
    const text = readFileSync(join(TREE, 'skills', skill, 'SKILL.md'), 'utf8')
    for (const line of text.split('\n').filter((line) => /\bSkill tool\b/.test(line))) {
      for (const [, name] of line.matchAll(/"([a-z0-9-]+)"/g)) if (existsSync(join(TREE, 'skills', name))) called.add(name)
    }
  }

  const other = await peer()
  for (const newer of ['ours', 'peer']) {
    for (const first of ['ours', 'peer']) {
      const { root, home } = scratch(t, `shared-route-${newer}-${first}`)
      const dates = newer === 'ours' ? { ours: NEWER, peer: OLD } : { ours: OLD, peer: NEWER }
      const runs = {
        ours: () => ours.install({ home, tree: tree(root, 'mine', { date: dates.ours }) }),
        peer: () => other.install({ home, tree: tree(root, 'theirs', { date: dates.peer, from: null }) })
      }
      runs[first]()
      runs[first === 'ours' ? 'peer' : 'ours']()
      const mine = join(home, `.${ID}`)
      for (const agentRoot of [join(home, '.claude', 'skills'), join(home, '.agents', 'skills')]) {
        for (const name of called) {
          const read = readCalledSkill(agentRoot, name, mine)
          if (name === SHARED_NAME) assert.match(read, new RegExp(`Text from ${NEWER}`), `${newer} newer, ${first} first, ${agentRoot}`)
          else assert.equal(read, readFileSync(join(mine, 'skills', name, 'SKILL.md'), 'utf8'))
        }
      }
      // Reading the bundle directly, as the adapter used to say, gets the older copy whenever ours is the older one.
      if (newer === 'peer') assert.match(readFileSync(join(mine, 'skills', SHARED_NAME, 'SKILL.md'), 'utf8'), new RegExp(`Text from ${OLD}`))
      assert.equal(doctor(home).status, 0)
    }
  }
})

test('Install rebuilds a shared entry the other plugin holds when its SKILL.md is gone', async t => {
  const { root, home } = scratch(t, 'shared-rebuild')
  const other = await peer()
  const mine = tree(root, 'mine', { date: NEW })
  // The same copy on both sides: the peer placed the entry first, so it keeps it.
  other.install({ home, tree: tree(root, 'theirs', { date: NEW, from: null }) })
  ours.install({ home, tree: mine })
  served(home, PEER, NEW)

  const [claude] = entries(home)
  rmSync(join(claude, 'SKILL.md'))
  const checked = doctor(home)
  assert.equal(checked.status, 1)
  assert.match(checked.output, new RegExp(`${PEER}'s entry has no SKILL\.md: ${SHARED_NAME}`))
  assert.match(checked.output, new RegExp(`Run the ${ours.LABEL} installer again`))

  // This plugin's Install puts it back, still for the peer that holds it.
  assert.match(ours.summarize(ours.install({ home, tree: mine })), new RegExp(`uses grilling from ${PEER}`))
  served(home, PEER, NEW)
  assert.equal(doctor(home).status, 0)

  // An entry of a release before the convention that lost its SKILL.md is taken over and rebuilt.
  const legacyHome = scratch(t, 'shared-rebuild-legacy').home
  legacyPeer(legacyHome)
  rmSync(join(entries(legacyHome)[0], 'SKILL.md'))
  ours.install({ home: legacyHome })
  served(legacyHome, ID)
  assert.equal(doctor(legacyHome).status, 0)
})

test('the adapter uses a full skill of the user\'s own in the agent\'s folder, so a call reads what a direct run reads', async t => {
  const adapter = readFileSync(join(TREE, 'docs', 'harness', 'orca.md'), 'utf8')
  assert.ok(adapter.includes('When it is a full skill, the user\'s own, follow it as it is.'))
  assert.ok(!adapter.includes('is not such a stub'))
  const own = `---\nname: ${SHARED_NAME}\ndescription: My own interview.\n---\n\nUse only my checklist.\n`
  const other = await peer()
  for (const first of ['ours', 'peer']) {
    const { root, home } = scratch(t, `shared-own-${first}`)
    for (const dir of entries(home)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'SKILL.md'), own)
    }
    const runs = { ours: () => ours.install({ home }), peer: () => other.install({ home, tree: tree(root, 'theirs', { date: NEWER, from: null }) }) }
    runs[first]()
    runs[first === 'ours' ? 'peer' : 'ours']()
    for (const dir of entries(home)) {
      assert.equal(readFileSync(join(dir, 'SKILL.md'), 'utf8'), own)
      assert.equal(readCalledSkill(join(dir, '..'), SHARED_NAME, join(home, `.${ID}`)), own)
    }
    assert.equal(doctor(home).status, 0)
  }
  // With no entry at all, the call falls back to the bundle's copy.
  const { home } = scratch(t, 'shared-own-none')
  ours.install({ home })
  const [claude] = entries(home)
  rmSync(claude, { recursive: true })
  assert.equal(readCalledSkill(join(claude, '..'), SHARED_NAME, join(home, `.${ID}`)), readFileSync(join(TREE, 'skills', SHARED_NAME, 'SKILL.md'), 'utf8'))
})

test('a copy of an entry under another name keeps its marker but is the user\'s: Install and Remove leave it', async t => {
  const other = await peer()
  for (const holder of ['ours', 'peer']) {
    const { root, home } = scratch(t, `shared-copy-${holder}`)
    const theirs = tree(root, 'theirs', { date: NEW, from: null })
    const runs = { ours: () => ours.install({ home }), peer: () => other.install({ home, tree: theirs }) }
    runs[holder]()
    const [claude] = entries(home)
    const copy = join(claude, '..', `my-${SHARED_NAME}`)
    cpSync(claude, copy, { recursive: true })
    assert.ok(existsSync(join(copy, markerOf(holder === 'ours' ? ID : PEER))))
    const mine = `---\nname: my-${SHARED_NAME}\ndescription: My own interview.\n---\n\nOnly my checklist.\n`
    writeFileSync(join(copy, 'SKILL.md'), mine)
    const before = readdirSync(copy).sort()

    runs[holder]()
    runs[holder === 'ours' ? 'peer' : 'ours']()
    assert.equal(readFileSync(join(copy, 'SKILL.md'), 'utf8'), mine)
    const checked = doctor(home)
    assert.equal(checked.status, 0, checked.output)
    assert.doesNotMatch(checked.output, new RegExp(`my-${SHARED_NAME}`))
    ours.uninstall({ home })
    other.uninstall({ home, tree: theirs })
    assert.deepEqual(readdirSync(copy).sort(), before)
    assert.equal(readFileSync(join(copy, 'SKILL.md'), 'utf8'), mine)
  }
  // A marker from a release that records no skill name still counts as that plugin's entry.
  const { home } = scratch(t, 'shared-copy-unnamed')
  ours.install({ home })
  const [claude] = entries(home)
  const marker = join(claude, markerOf(ID))
  const { skill, ...unnamed } = JSON.parse(readFileSync(marker, 'utf8'))
  assert.equal(skill, SHARED_NAME)
  writeFileSync(marker, `${JSON.stringify(unnamed)}\n`)
  assert.equal(ours.ownerOf(claude), ID)
  ours.uninstall({ home })
  assert.equal(existsSync(claude), false)
})

test('after the home folder moves, either plugin\'s Install re-points the shared entry at the copy in the new home', async t => {
  const other = await peer()
  for (const [holder, repairer] of [['ours', 'peer'], ['peer', 'ours']]) {
    const { root } = scratch(t, `shared-moved-${holder}`)
    const original = join(root, 'original')
    const restored = join(root, 'restored')
    for (const agent of ['.claude', '.codex']) mkdirSync(join(original, agent), { recursive: true })
    const theirs = tree(root, 'theirs', { date: NEW, from: null })
    const mine = tree(root, 'mine', { date: NEW })
    const runs = { ours: (home) => ours.install({ home, tree: mine }), peer: (home) => other.install({ home, tree: theirs }) }
    const ids = { ours: ID, peer: PEER }
    runs[holder](original)
    runs[repairer](original)
    served(original, ids[holder], NEW)

    cpSync(original, restored, { recursive: true })
    rmSync(original, { recursive: true })
    const checked = doctor(restored)
    assert.equal(checked.status, 1)
    assert.match(checked.output, /points at .+original.+, which does not exist/)

    runs[repairer](restored)
    served(restored, ids[holder], NEW)
    // Our other stubs are ours alone to repair; the shared entry no longer shows up as broken.
    if (repairer === 'peer') {
      assert.doesNotMatch(doctor(restored).output, new RegExp(`${PEER}'s entry`))
      runs.ours(restored)
    }
    assert.equal(doctor(restored).status, 0)
  }
  // The holder's copy did not come along: the other plugin takes the entry over with its own.
  const { root } = scratch(t, 'shared-moved-gone')
  const original = join(root, 'original')
  const restored = join(root, 'restored')
  for (const agent of ['.claude', '.codex']) mkdirSync(join(original, agent), { recursive: true })
  other.install({ home: original, tree: tree(root, 'theirs', { date: NEW, from: null }) })
  ours.install({ home: original, tree: tree(root, 'mine', { date: NEW }) })
  served(original, PEER, NEW)
  cpSync(original, restored, { recursive: true })
  rmSync(join(restored, `.${PEER}`), { recursive: true })
  ours.install({ home: restored, tree: join(root, 'mine') })
  served(restored, ID, NEW)
  assert.equal(doctor(restored).status, 0)
})
