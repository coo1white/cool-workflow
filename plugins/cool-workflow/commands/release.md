---
description: cool-workflow maintainers only — prepare an operator's cut of cool-workflow itself (step 1 of 2), version bump and PR. Not for releasing your own project.
---

Stop if this is not cool-workflow's own repository, and say so: this command
releases nothing else. For a patch or a minor, first tell the user that CI
releases those by itself when a PR merges (`docs/reference.md`, "Automatic
releases"), and go on only if they still want an operator's cut.

An operator's cut is TWO steps (see `docs/reference.md`, "Release (operator runbook)"). This
command does ONLY step 1, the agent-prep half. Step 2 — running the gate,
the independent reviewer, signing the verdict, creating the tag, and
publishing — is the OPERATOR's own command, `npm run release -- X.Y.Z`, run
in their own terminal where `CW_RELEASE_VERDICT_PRIVKEY` is set. Never run
`release-oneclick.mjs` or `release-flow.mjs --cut`, and never create a tag by
hand — those steps need the signing key, which an agent must never read or
hold.

Both `npm run` commands below run with cwd `plugins/cool-workflow/` (no
root package.json).

Steps, in order — stop at the first failure:

1. Ask the user (if not already given) for the target version `X.Y.Z` and
   a one-sentence description of the capability this release adds.

2. Run `npm run bump:version -- X.Y.Z --content` to stamp every version
   surface and add the footer line of `docs/reference.md`.

3. Run a full clean rebuild (`npm run build`) and confirm it is clean.

4. Commit the changes and open the version-bump PR onto `main`
   (branch name should describe the release, e.g. `release/X.Y.Z`).

Report: the PR link, the version, and the capability sentence. Then tell
the user the PR needs to merge before they run `npm run release -- X.Y.Z`
themselves to cut, sign, and publish the release — do not attempt that
step in this session.
