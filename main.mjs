import { refreshInstalled, status, summarize } from './skill-placement.mjs'
import { runTargets } from './targets.mjs'

let timer

export function deactivate() {
  clearInterval(timer)
}

export default async function activate(orca, { intervalMs = 60 * 60 * 1000, platform = process.platform, targets = runTargets, hostOptions } = {}) {
  async function showVersion() {
    try {
      const installed = status(hostOptions).version?.split('\n')[0]
      await orca.host.call('statusBar.update', {
        id: 'pstack-sync-version',
        text: installed ?? 'pstack Sync',
        tooltip: installed ?? 'pstack Sync: run Install or update to install skills',
      })
    } catch (error) {
      orca.log(String(error))
    }
  }

  let pending = Promise.resolve()
  function schedule(action) {
    const next = pending.then(action)
    pending = next.catch(() => {})
    return next
  }

  for (const name of ['install', 'status', 'uninstall']) {
    const handler = async (input) => {
      const result = await schedule(() => targets(name, { dryRun: input?.dryRun === true }))
      await showVersion()
      return summarize(result)
    }
    orca.commands.register(`pstack-sync.${name}`, handler)
    orca.panels.handle(name, handler)
  }

  try {
    const result = refreshInstalled(hostOptions)
    if (result) orca.log(summarize({ ...result, label: process.platform === 'win32' ? 'Windows' : undefined }))
  } catch (error) {
    orca.log(`pstack update failed: ${error.message}`)
  }
  await showVersion()
  if (platform !== 'win32') return
  function refresh() {
    void schedule(async () => {
      const summary = summarize(await targets('refresh'))
      if (summary) orca.log(summary)
    }).catch(error => orca.log(String(error)))
  }
  refresh()
  timer = setInterval(refresh, intervalMs)
  timer.unref()
}
