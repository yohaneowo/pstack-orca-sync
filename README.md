# pstack for Orca (Upstream Sync)
Community build of Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack), based on [Tauri-EPO's Orca port](https://github.com/Tauri-EPO/pstack-orca). It installs pstack for Claude Code, Codex, Antigravity, Cursor, and Grok. Code, review, and judging can run as Orca workers. See [NOTICE.md](NOTICE.md) for attribution and [tree/VERSION](tree/VERSION) for the exact upstream revisions.

## Install

Install **pstack for Orca (Upstream Sync)** from Orca's community directory, or run:

```powershell
orca plugin install yohaneowo/pstack-orca-sync
```

The installer runs as a trusted worker, so Orca shows an access review. Once approved, run **pstack Sync: Install or update skills for my agents** from the command palette. Once enabled, Orca plugin updates also refresh a previously installed bundle automatically. The status bar shows the installed pstack version. In a new agent session, explicitly invoke `setup-pstack` to configure models, then `poteto-mode` for a task.

The installer stores this build in `~/.pstack-orca-sync` and adds entries to the skill directories of agents already set up on the machine. It preserves existing skill folders created by another installer or by you. To switch from the Tauri-EPO port, run its **pstack: Remove skills from my agents** command first. This build's remove command only removes entries it created.

On Windows, Install also checks WSL distributions for agent folders in the default Linux user's home. Each matching distribution gets its own bundle and Linux paths in its skill entries. Status and Remove include recorded WSL installations. Automatic updates refresh only running distributions. Start a stopped distribution and run Install to update it immediately. Docker Desktop distributions are skipped. An explicit CLI `--home` limits placement to that folder.

## Upstream releases

[GitHub Actions](https://github.com/yohaneowo/pstack-orca-sync/actions/workflows/sync-upstream.yml) checks Cursor's pstack source and [mattpocock/skills](https://github.com/mattpocock/skills) every hour. When either changes what this plugin ships, the workflow rebuilds the bundled skills, checks the generated tree and Orca manifest, and tests the installer in an isolated home directory. Passing updates increment this plugin's patch version and push a new tag. A failed check leaves the published tag intact. You can run the same check manually from the Actions tab.

This plugin's version tracks its releases. [tree/VERSION](tree/VERSION) names the pstack version, the `cursor/plugins` commit, and the last `mattpocock/skills` commit that changed the five Matt Pocock skills. A `mattpocock/skills` commit that changes none of them does not cut a release. GitHub scheduling and the Orca directory can add a delay before an update is available.

## Skills shared with other plugins

[grill-me for Orca](https://github.com/yohaneowo/grill-me-orca-sync) also installs `grilling` from mattpocock/skills and follows it on the same hourly schedule. Both plugins follow one convention, so an agent gets exactly one `grilling` with either or both installed. The same rules apply to any skill name both plugins ship.

- A plugin with id `<id>` keeps its full copy in `~/.<id>`. It wants a skill while that folder has `VERSION` and `skills/<name>/SKILL.md`. The ids are `pstack-orca-sync` and `grill-me-orca-sync`.
- Each entry it places in an agent's skills folder holds a stub `SKILL.md` and the marker `.<id>.json`, which records `{"version": "<that plugin's VERSION>"}`. Both plugins write the same stub text, pointing at `~/.<id>`.
- Install and update: when the entry already carries the other plugin's marker and that plugin still wants the skill, it is left as it is, and the summary says `uses grilling from <id>`. When that plugin no longer wants it, the entry is replaced. An entry with no marker is yours and is never touched.
- Remove: an entry the other plugin still wants is handed over at once. The stub is rewritten to point at the other plugin's copy and gets its marker and version, and the summary says `grilling handed to <id>`. Everything else is removed as before.

Inside WSL the same rules apply per distribution, with Linux paths in the stubs.

## Compatibility

The [Orca adapter](adapter/orca.md) maps Cursor-specific names to Orca operations. Orca workers can span multiple turns, and some Cursor-only steps may be skipped. Release checks verify the bundle and installation. Actual workflows also depend on the agent, available models, and project.

## Rebuild locally

Use checkouts of `cursor/plugins` and `mattpocock/skills` at the commits you want to package. Keep the `mattpocock/skills` history: the build records the last commit that changed the copied skills.

```powershell
node scripts/build-tree.mjs ../cursor-plugins ../mattpocock-skills
node scripts/build-tree.mjs ../cursor-plugins ../mattpocock-skills --check
orca plugin validate . --json
```

See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for licensing and upstream authorship.
