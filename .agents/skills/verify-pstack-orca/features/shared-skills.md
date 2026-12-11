# Skills shared with grill-me for Orca

`grilling` ships in both pstack-orca-sync and grill-me-orca-sync. With both installed, each agent has exactly one `grilling` entry, it serves the newer of the two copies, and removing either plugin leaves the other's working. The rules are in the README under "Skills shared with other plugins".

## Sub-features

- Install leaves an entry that holds `.grill-me-orca-sync.json` alone while grill-me wants the skill (`<home>/.grill-me-orca-sync/VERSION` and `skills/grilling/SKILL.md` exist) and its copy is at least as new as ours by `revisions.json`. The summary says `uses grilling from grill-me-orca-sync`, and the entry is byte for byte unchanged.
- Install takes such an entry over when grill-me's copy is older, gone, or no longer has the skill; and hands its own entry to grill-me when grill-me's copy is newer.
- Uninstall hands an entry it owns to grill-me when grill-me still wants it: the stub points at `<home>/.grill-me-orca-sync`, the marker is `.grill-me-orca-sync.json` with grill-me's VERSION, and the summary says `grilling handed to grill-me-orca-sync`.
- Uninstall never touches an entry grill-me owns.
- Install rebuilds an entry grill-me owns when its `SKILL.md` is gone or its stub points anywhere but `<home>/.grill-me-orca-sync`, such as after the home folder was copied to a new path. The entry stays grill-me's.

## How to get to it (user POV)

The user has both plugins and runs either one's Install or Remove.

## Driving it with the CLI

Needs a checkout of grill-me-orca-sync, written `GRILL` below. Both installers take `--home`.

```text
node HOME_SH new claude codex
node scripts/place.mjs install --home <home>
node GRILL/scripts/place.mjs install --home <home>
node HOME_SH snapshot <home> > both.txt
node scripts/place.mjs uninstall --home <home>
node HOME_SH snapshot <home> > after.txt
node GRILL/scripts/doctor.mjs --home <home>
```

Proof: grill-me's install prints `uses grilling from pstack-orca-sync`; `both.txt` has one `dir .claude/skills/grilling` line holding only `.pstack-orca-sync.json`; after the uninstall that folder holds `.grill-me-orca-sync.json` instead, and grill-me's doctor exits 0. Repeat with the installs in the other order and with grill-me removed first.

## Gotchas

- Without a grill-me checkout, `scripts/shared-skills.test.mjs` covers the same rules by running this repo's installer with the plugin ids swapped as grill-me, including copies of different dates, a release before the convention, and Codex policy files.
- To try newer and older copies with the real CLIs, copy a checkout, change `tree/skills/grilling/SKILL.md`, and set that skill's `date` and `sha256` in `tree/revisions.json` and a new last line in `tree/VERSION`.
