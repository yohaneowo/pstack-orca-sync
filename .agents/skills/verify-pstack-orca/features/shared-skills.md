# Skills shared with grill-me for Orca

`grilling` ships in both pstack-orca-sync and grill-me-orca-sync. With both installed, each agent has exactly one `grilling` entry, and removing either plugin leaves the other's working. The rules are in the README under "Skills shared with other plugins".

## Sub-features

- Install skips an entry that holds `.grill-me-orca-sync.json` while `<home>/.grill-me-orca-sync/VERSION` and `<home>/.grill-me-orca-sync/skills/grilling/SKILL.md` exist. The summary says `uses grilling from grill-me-orca-sync`, and the entry is byte for byte unchanged.
- Install replaces such an entry when the grill-me copy is gone or no longer has the skill.
- Uninstall hands an entry it owns to grill-me when grill-me still wants it: the stub points at `<home>/.grill-me-orca-sync`, the marker is `.grill-me-orca-sync.json` with grill-me's VERSION, and the summary says `grilling handed to grill-me-orca-sync`.
- Uninstall never touches an entry grill-me owns.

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

- Without a grill-me checkout, `scripts/refresh.test.mjs` covers the same rules against a fake grill-me bundle.
