# Doctor

A read-only check of an install: does every bundled skill have an entry, do the stubs point at a pstack home that exists, are they as new as the installed copy, and does a skill shared with grill-me serve the newest copy.

## Sub-features

- One line per agent: `<agent>: N stubs, B broken, S stale, M missing`, with `, K from peers` after the stub count when grill-me serves some skills.
- Broken: a stub, ours or grill-me's, points at a home or skill file that does not exist.
- Stale: the version in the stub's marker differs from `<home>/.pstack-orca-sync/VERSION`; or a shared skill serves an older copy than another installed plugin has (by `revisions.json`); or a grill-me entry is held by a plugin that no longer has the skill.
- Missing: a skill in `<home>/.pstack-orca-sync/skills` has no entry in an agent whose home folder exists.
- Exit 0 when nothing is broken, stale or missing, 1 when something is, 2 on wrong arguments.

## How to get to it (user POV)

`node scripts/doctor.mjs --home <home folder>`, when an agent says it cannot find a pstack skill, or after updating the plugin.

## Driving it with the CLI

```text
node HOME_SH new claude codex
node scripts/place.mjs install --home <home>
node HOME_SH snapshot <home> > before.txt
node scripts/doctor.mjs --home <home>          # expect exit 0, 0 broken, 0 stale, 0 missing
```

Then change the first line of `<home>/.pstack-orca-sync/VERSION` by hand and run it again: expect exit 1 and every stub counted as stale. Delete one stub folder: expect it counted as missing. Proof that it writes nothing: a snapshot taken after the first run equals `before.txt`.

## Gotchas

- `--home` is required. There is no default, so it never checks the real home by accident.
- A folder without a marker is the user's own: not counted, and not missing either.
