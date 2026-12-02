# pstack for Orca (Upstream Sync)

An independently maintained community build of Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack), based on [Tauri-EPO's Orca port](https://github.com/Tauri-EPO/pstack-orca). It installs pstack for Claude Code, Codex, Antigravity, Cursor, and Grok. Code, review, and judging can run as Orca workers. See [NOTICE.md](NOTICE.md) for attribution and [tree/VERSION](tree/VERSION) for the exact upstream revisions.

## Install

Install **pstack for Orca (Upstream Sync)** from Orca's community directory, or run:

```powershell
orca plugin install yohaneowo/pstack-orca-sync
```

The installer runs as a trusted worker, so Orca shows an access review. Once approved, run **pstack Sync: Install or update skills for my agents** from the command palette. Once enabled, Orca plugin updates also refresh a previously installed bundle automatically. The status bar shows the installed pstack version. In a new agent session, explicitly invoke `setup-pstack` to configure models, then `poteto-mode` for a task.

The installer stores this build in `~/.pstack-orca-sync` and adds entries to the skill directories of agents already set up on the machine. It preserves existing skill folders created by another installer or by you. To switch from the Tauri-EPO port, run its **pstack: Remove skills from my agents** command first. This build's remove command only removes entries it created.

On Windows, Install also checks WSL distributions for agent folders in the default Linux user's home. Each matching distribution gets its own bundle and Linux paths in its skill entries. Status and Remove include recorded WSL installations. Automatic updates refresh only running distributions. Start a stopped distribution and run Install to update it immediately. Docker Desktop distributions are skipped. An explicit CLI `--home` limits placement to that folder.

## Upstream releases

[GitHub Actions](https://github.com/yohaneowo/pstack-orca-sync/actions/workflows/sync-upstream.yml) checks Cursor's pstack source every hour. When its commit changes, the workflow rebuilds the bundled skills, checks the generated tree and Orca manifest, and tests the installer in an isolated home directory. Passing updates increment this plugin's patch version and push a new tag. A failed check leaves the published tag intact. You can run the same check manually from the Actions tab.

This plugin's version tracks its releases. The pstack version itself lives in [tree/VERSION](tree/VERSION). The five Matt Pocock skills stay at the recorded revision until changed intentionally. GitHub scheduling and the Orca directory can add a delay before an update is available.

## Compatibility

The [Orca adapter](adapter/orca.md) maps Cursor-specific names to Orca operations. Orca workers can span multiple turns, and some Cursor-only steps may be skipped. Release checks verify the bundle and installation. Actual workflows also depend on the agent, available models, and project.

## Rebuild locally

Use checkouts of `cursor/plugins` and `mattpocock/skills` at the commits you want to package.

```powershell
node scripts/build-tree.mjs ../cursor-plugins ../mattpocock-skills
node scripts/build-tree.mjs ../cursor-plugins ../mattpocock-skills --check
orca plugin validate . --json
```

See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for licensing and upstream authorship.
