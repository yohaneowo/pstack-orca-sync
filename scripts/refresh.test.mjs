import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import activate, { deactivate } from '../main.mjs'
import { distroList, hasRegisteredDistro, runTargets } from '../targets.mjs'
import { install, refreshInstalled, status, summarize, uninstall } from '../skill-placement.mjs'

test('automatically refreshes an existing install and preserves model and custom skill files', t => {
  const root = mkdtempSync(join(tmpdir(), 'pstack-sync-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const workspace = join(root, 'bundle')
  mkdirSync(join(home, '.codex'), { recursive: true })
  cpSync(new URL('../tree', import.meta.url), workspace, { recursive: true })

  const options = { home, tree: workspace }
  const installed = join(home, '.pstack-orca-sync')
  assert.equal(refreshInstalled(options), null)
  assert.equal(existsSync(installed), false)

  const skills = join(home, '.agents', 'skills')
  const custom = join(skills, 'tdd', 'SKILL.md')
  mkdirSync(join(skills, 'tdd'), { recursive: true })
  writeFileSync(custom, 'existing user skill\n')
  const retired = join(workspace, 'skills', 'old-skill')
  mkdirSync(retired)
  writeFileSync(join(retired, 'SKILL.md'), '---\nname: old-skill\n---\n')
  install(options)
  assert.ok(existsSync(join(skills, 'old-skill', 'SKILL.md')))
  assert.equal(refreshInstalled(options), null)

  const preferences = join(installed, 'pstack-models.md')
  writeFileSync(preferences, 'test model preferences\n')
  const newer = join(root, 'next-bundle')
  cpSync(new URL('../tree', import.meta.url), newer, { recursive: true })
  const version = join(newer, 'VERSION')
  const updatedVersion = readFileSync(version, 'utf8').replace(/^pstack .+/, 'pstack 99.0.0')
  writeFileSync(version, updatedVersion)

  assert.ok(refreshInstalled({ home, tree: newer }))
  assert.equal(status({ home }).version, updatedVersion.trim())
  assert.equal(readFileSync(preferences, 'utf8'), 'test model preferences\n')
  assert.equal(readFileSync(custom, 'utf8'), 'existing user skill\n')
  assert.equal(existsSync(join(skills, 'old-skill', 'SKILL.md')), false)

  uninstall({ home, tree: newer })
  assert.equal(refreshInstalled({ home, tree: newer }), null)
  assert.equal(readFileSync(preferences, 'utf8'), 'test model preferences\n')
  assert.equal(readFileSync(custom, 'utf8'), 'existing user skill\n')
})

test('WSL discovery, native placement, running-only refresh and registered uninstall', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pstack-wsl-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const linux = join(root, 'fake-unc')
  const home = join(root, 'host')
  const bundle = join(linux, '.pstack-orca-sync')
  const skills = join(linux, '.agents', 'skills')
  const models = join(bundle, 'pstack-models.md')
  const registry = join(home, '.pstack-orca-sync', 'wsl-targets.json')
  const stub = join(skills, 'setup-pstack', 'SKILL.md')
  const own = join(skills, 'tdd', 'SKILL.md')
  mkdirSync(join(linux, '.codex'), { recursive: true })
  mkdirSync(join(skills, 'tdd'), { recursive: true })
  writeFileSync(own, 'my skill')

  let running = ''
  const calls = []
  const options = {
    platform: 'win32', hasRegisteredDistro: () => true, home,
    async run(args) {
      calls.push(args)
      if (args[0] === '-l') {
        const list = args.includes('--running') ? running : '\uFEFFdocker-desktop\r\ndocker-desktop-data\r\nBroken\r\n\0Ubuntu\r\n'
        return Buffer.from(list, 'utf16le')
      }
      assert.deepEqual(args.slice(2), ['--exec', 'sh', '-c', 'printf %s "$HOME"'])
      if (args[1] === 'Broken') throw new Error('home lookup timed out')
      assert.equal(args[1], 'Ubuntu')
      return Buffer.from('/home/lee')
    },
    resolveHome(distro, agentHome) {
      assert.equal(distro, 'Ubuntu')
      assert.equal(agentHome, '/home/lee')
      return linux
    }
  }
  const installed = await runTargets('install', options)
  assert.match(installed.skips.join('\n'), /WSL Broken: home lookup timed out/)
  assert.equal(calls.filter(args => args[0] === '-d').length, 2)
  assert.match(summarize(installed), /codex \(WSL Ubuntu\): \d+ skills/)
  const content = readFileSync(stub, 'utf8')
  assert.ok(content.includes('/home/lee/.pstack-orca-sync/skills/setup-pstack/SKILL.md'))
  assert.doesNotMatch(content, /[A-Z]:\/|\\|\/mnt\/c\//i)
  assert.match(readFileSync(join(skills, 'how', 'agents', 'openai.yaml'), 'utf8'), /allow_implicit_invocation: false/)
  assert.equal(readFileSync(own, 'utf8'), 'my skill')
  assert.equal((await runTargets('status', options)).results.length, 2)
  writeFileSync(models, 'my choices')
  writeFileSync(join(bundle, 'VERSION'), 'stale')
  calls.length = 0
  assert.equal(summarize(await runTargets('refresh', options)), '')
  assert.deepEqual(calls, [['-l', '--running', '-q']])
  assert.equal(readFileSync(join(bundle, 'VERSION'), 'utf8'), 'stale')
  running = 'Ubuntu'
  await runTargets('refresh', options)
  assert.equal(readFileSync(join(bundle, 'VERSION'), 'utf8'), readFileSync(new URL('../tree/VERSION', import.meta.url), 'utf8'))
  assert.equal(readFileSync(stub, 'utf8'), content)
  await runTargets('uninstall', options)
  assert.equal(existsSync(registry), false)
  assert.equal(existsSync(stub), false)
  assert.equal(readFileSync(own, 'utf8'), 'my skill')
  assert.equal(readFileSync(models, 'utf8'), 'my choices')
})

test('WSL discovery failures leave host placement usable and empty distros untouched', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-host-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, '.codex'))
  const empty = join(home, 'empty-linux-home')
  mkdirSync(empty)
  const options = { home, platform: 'win32', hasRegisteredDistro: () => true, resolveHome: () => empty }
  const missing = await runTargets('install', {
    ...options, run: async () => { throw new Error('wsl.exe not found') }
  })
  assert.match(summarize(missing), /WSL: wsl.exe not found/)
  assert.ok(existsSync(join(home, '.agents', 'skills', 'setup-pstack', 'SKILL.md')))
  const noAgent = await runTargets('install', {
    ...options, run: async args => args[0] === '-l' ? Buffer.from('Empty', 'utf16le') : Buffer.from('/root')
  })
  assert.match(summarize(noAgent), /WSL Empty: no agents installed/)
  assert.equal(existsSync(join(empty, '.pstack-orca-sync')), false)
  assert.equal(existsSync(join(home, '.pstack-orca-sync', 'wsl-targets.json')), false)
})
for (const encoding of ['utf8', 'utf16le']) {
  for (const bom of ['', '\uFEFF']) {
    test(`distro names in ${encoding} ${bom ? 'with' : 'without'} BOM`, () => {
      const output = Buffer.from(bom + 'Ubuntu\r\n測試\r\n', encoding)
      assert.deepEqual(distroList(output), ['Ubuntu', '測試'])
    })
  }
}

test('registry probe recognizes a distro subkey and ignores root settings', async () => {
  const key = String.raw`HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Lxss`
  const settings = `${key}\r\n    DefaultVersion    REG_DWORD    0x2\r\n`
  assert.equal(await hasRegisteredDistro(async () => Buffer.from(settings)), false)
  const distro = `${key}\\{12345678-aaaa-bbbb-cccc-123456789abc}\r\n`
  assert.equal(await hasRegisteredDistro(async () => Buffer.from(settings + distro)), true)
})

test('absent WSL never invokes the runner or resolves a WSL home', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-absent-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  let checks = 0
  let calls = 0
  const options = {
    home, platform: 'win32', dryRun: true,
    hasRegisteredDistro() { checks++; return false },
    run() { calls++; throw Error('unexpected WSL call') },
    resolveHome() { calls++; throw Error('unexpected UNC access') }
  }
  assert.equal(summarize(await runTargets('refresh', options)), '')
  assert.equal(checks, 0)
  const bundle = join(home, '.pstack-orca-sync')
  mkdirSync(bundle)
  writeFileSync(join(bundle, 'wsl-targets.json'), JSON.stringify([{ distro: 'Gone', agentHome: '/root' }]))
  for (const name of ['install', 'status', 'uninstall']) {
    assert.match(summarize(await runTargets(name, options)), /WSL: not installed/)
  }
  assert.equal(summarize(await runTargets('refresh', options)), '')
  assert.equal(checks, 4)
  assert.equal(calls, 0)
})

test('Install forgets missing distros and cleans recorded homes with no agents', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-clean-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const linux = join(home, 'linux')
  const agent = join(linux, '.codex')
  mkdirSync(agent, { recursive: true })
  const options = {
    home, platform: 'win32', hasRegisteredDistro: () => true,
    run: async args => Buffer.from(args[0] === '-l' ? 'Ubuntu\r\n' : '/root'),
    resolveHome: () => linux
  }
  await runTargets('install', options)
  const registry = join(home, '.pstack-orca-sync', 'wsl-targets.json')
  const records = JSON.parse(readFileSync(registry))
  records.push({ distro: 'Deleted', agentHome: '/root' })
  writeFileSync(registry, JSON.stringify(records))
  rmSync(agent, { recursive: true })
  const skills = join(linux, '.agents', 'skills')
  const stub = join(skills, 'setup-pstack', 'SKILL.md')
  const user = join(skills, 'private')
  mkdirSync(user)
  writeFileSync(join(user, 'SKILL.md'), 'mine')
  const models = join(linux, '.pstack-orca-sync', 'pstack-models.md')
  writeFileSync(models, 'choices')
  await runTargets('install', { ...options, dryRun: true })
  assert.deepEqual(JSON.parse(readFileSync(registry)), records)
  assert.ok(existsSync(stub))
  assert.match(summarize(await runTargets('install', options)), /codex \(WSL Ubuntu\): [1-9]\d* skills removed/)
  assert.equal(existsSync(registry), false)
  assert.equal(existsSync(stub), false)
  assert.equal(readFileSync(join(user, 'SKILL.md'), 'utf8'), 'mine')
  assert.equal(readFileSync(models, 'utf8'), 'choices')
})

test('periodic refresh shares the command queue, recovers from errors and stops on deactivate', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-timer-'))
  t.after(() => { deactivate(); rmSync(home, { recursive: true, force: true }) })
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  const logs = []
  const handlers = {}
  const orca = {
    host: { call() {} }, log: message => logs.push(message),
    commands: { register() {} }, panels: { handle(name, handler) { handlers[name] = handler } }
  }
  let checks = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  await activate(orca, {
    intervalMs: 10, platform: 'win32', hostOptions: { home },
    async targets(action) {
      if (action === 'refresh') {
        checks++
        if (checks === 1) throw Error('discovery failed')
      } else await gate
      return { results: [], skips: [] }
    }
  })
  const install = handlers.install({ dryRun: true })
  await delay(50)
  assert.equal(checks, 1)
  release()
  await install
  await delay(40)
  assert.ok(checks > 1)
  deactivate()
  const stopped = checks
  await delay(40)
  assert.equal(checks, stopped)
  assert.deepEqual(logs, ['Error: discovery failed'])
})

// A stand-in for another plugin that follows the shared-skill convention: its bundle home holds VERSION and its skills.
function fakePeer(home, { id = 'grill-me-orca-sync', version = 'mattpocock/skills peer\n', skills = { grilling: '' } } = {}) {
  const bundle = join(home, `.${id}`)
  for (const [skill, extra] of Object.entries(skills)) {
    mkdirSync(join(bundle, 'skills', skill), { recursive: true })
    writeFileSync(join(bundle, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: peer copy\n${extra}---\n\nPeer text.\n`)
  }
  // Why a later date than any real copy: the peer holds the newer copy, so ours relies on its entry.
  const revision = { repository: 'mattpocock/skills', commit: 'f'.repeat(40), date: '2099-01-01T00:00:00.000Z', sha256: 'f'.repeat(64) }
  writeFileSync(join(bundle, 'revisions.json'), JSON.stringify(Object.fromEntries(Object.keys(skills).map((skill) => [skill, revision]))))
  writeFileSync(join(bundle, 'VERSION'), version)
  return bundle
}

test('a skill shared with a peer plugin: relied on, handed over on remove, taken back when orphaned', t => {
  const home = mkdtempSync(join(tmpdir(), 'pstack-shared-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const agent of ['.claude', '.codex']) mkdirSync(join(home, agent))
  const claude = join(home, '.claude', 'skills', 'grilling')
  const codex = join(home, '.agents', 'skills', 'grilling')
  const ours = '.pstack-orca-sync.json'
  const theirs = '.grill-me-orca-sync.json'

  // We install first and own grilling; the peer comes later and relies on our entry.
  install({ home })
  assert.ok(existsSync(join(claude, ours)))
  const peer = fakePeer(home, { skills: { grilling: 'disable-model-invocation: true\n' } })

  // Remove while the peer still wants grilling: the entry is handed over, not deleted.
  assert.match(summarize(uninstall({ home, dryRun: true })), /grilling would be handed to grill-me-orca-sync/)
  assert.ok(existsSync(join(claude, ours)))
  const removed = uninstall({ home })
  assert.match(summarize(removed), /claude: \d+ skills removed, grilling handed to grill-me-orca-sync/)
  for (const dir of [claude, codex]) {
    assert.equal(existsSync(join(dir, ours)), false)
    const marker = JSON.parse(readFileSync(join(dir, theirs), 'utf8'))
    assert.equal(marker.version, 'mattpocock/skills peer')
    assert.equal(marker.convention, 1)
    assert.ok(readFileSync(join(dir, 'SKILL.md'), 'utf8').includes(`installed at \`${peer.split('\\').join('/')}\``))
  }
  assert.match(readFileSync(join(codex, 'agents', 'openai.yaml'), 'utf8'), /allow_implicit_invocation: false/)
  assert.equal(existsSync(join(claude, 'agents')), false)
  assert.equal(existsSync(join(home, '.claude', 'skills', 'setup-pstack')), false)

  // Installing again leaves the peer's entry exactly as it is and says it relies on it.
  const before = readFileSync(join(claude, 'SKILL.md'))
  const again = install({ home })
  assert.match(summarize(again), /claude: \d+ skills, uses grilling from grill-me-orca-sync/)
  assert.ok(readFileSync(join(claude, 'SKILL.md')).equals(before))
  assert.equal(existsSync(join(claude, ours)), false)
  assert.deepEqual(status({ home }).agents[0].shared, [{ skill: 'grilling', owner: 'grill-me-orca-sync' }])
  // Remove never touches an entry the peer owns.
  assert.doesNotMatch(summarize(uninstall({ home, dryRun: true })), /grilling/)

  // A peer entry whose plugin is gone is taken back, so the agent is never left with a broken stub.
  rmSync(peer, { recursive: true })
  install({ home })
  for (const dir of [claude, codex]) {
    assert.ok(existsSync(join(dir, ours)))
    assert.equal(existsSync(join(dir, theirs)), false)
    assert.ok(readFileSync(join(dir, 'SKILL.md'), 'utf8').includes('/.pstack-orca-sync`'))
  }
  assert.equal(existsSync(join(codex, 'agents')), false)

  // With no peer wanting it, remove deletes the entry as before.
  uninstall({ home })
  assert.equal(existsSync(claude), false)
  assert.equal(existsSync(codex), false)
})

test('WSL handover names the peer bundle by its Linux path', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pstack-wsl-shared-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const linux = join(root, 'fake-unc')
  const home = join(root, 'host')
  mkdirSync(join(linux, '.claude'), { recursive: true })
  const options = {
    platform: 'win32', hasRegisteredDistro: () => true, home,
    run: async args => args[0] === '-l' ? Buffer.from('Ubuntu', 'utf16le') : Buffer.from('/home/lee'),
    resolveHome: () => linux
  }
  await runTargets('install', options)
  fakePeer(linux)
  await runTargets('uninstall', options)
  const text = readFileSync(join(linux, '.claude', 'skills', 'grilling', 'SKILL.md'), 'utf8')
  assert.ok(text.includes('installed at `/home/lee/.grill-me-orca-sync`'))
  assert.doesNotMatch(text, /[A-Z]:\/|\\/i)
  assert.ok(existsSync(join(linux, '.claude', 'skills', 'grilling', '.grill-me-orca-sync.json')))
})
