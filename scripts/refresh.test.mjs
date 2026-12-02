import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runTargets } from '../targets.mjs'
import { install, refreshInstalled, status, summarize, uninstall } from '../skill-placement.mjs'

test('automatically refreshes an existing install and preserves model and custom skill files', () => {
  const root = mkdtempSync(join(tmpdir(), 'pstack-sync-test-'))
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
    platform: 'win32', home,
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
  assert.match((await runTargets('refresh', options)).skips[0], /stopped/)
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
  const options = { home, platform: 'win32', resolveHome: () => empty }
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
