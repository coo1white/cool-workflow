# Trust And Audit

*For anyone about to put weight on a green check: what it proves, and what it
does not.*

CW does not run the model. It keeps the books: what each worker was asked,
what it handed back, and the lines its answer rests on. The checks on this page are
about those books. None of them says the answer is right.

## Check a run

```bash
cw report bundle <run-id>                        # seal the run into one file
cw report verify-bundle <run-id>.cwrun.json      # check that file, offline, on any machine
```

The second command exits 0 when the file holds and 1 when it does not. Look at
its `trust:` line before you look at the green marks.

## By default, nothing is signed

`-claude` and the other agent flags sign nothing, so a new user's bundle says
`trust: unsigned`. The checks then show only that the parts of the file still
match each other. To get `trust: signed` you make a key pair and run your agent
through the signing wrapper:
[Turn signing on](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#turn-signing-on).
The wrapper signs with your **ed25519** key. CW does not hold that key and only
checks.

What `verify-bundle` says when someone changes a finding in the file:

| What they did | Unsigned | Signed, checked with `--require-signatures --pubkey <public key file>` |
| --- | --- | --- |
| Changed it, and nothing else | fails | fails |
| Changed it, and made every digest again | **passes** | fails |
| Also took out that finding's signature | (there is none) | **passes**, and the count can still say `14/14` |
| Also took out every signature | (there are none) | fails |

The **Answer** at the top of the report is a copy, and no signature covers it: a
change there alone passes, signed or not. The signed text is further down, in the
report's Results, under `### verdict:synthesis`.

So for a file that matters: sign it, and send the public key by another way than
the file. Without `--pubkey`, CW uses the key inside the file, and a forger can
put their own there. To be sure of one finding, look in the file's
`telemetry.json`: its task must have exactly one signed record.

## What a green check does not prove

- **That the answer is right.** CW checks that the files and lines the final
  answer cites exist. It does not judge what is said about them. Open the lines
  that matter to you.
- **That the usage numbers are true.** A signature says who reported them.
- **That nothing was left out.** The records are chained by hashes, but a person
  who can write the whole file can make the whole chain again.
- **That a second party agrees.** When one person runs CW, holds the only key and
  owns the machine, a green check shows that this person agrees with themselves.
  For more, someone else must hold a key, or keep a copy you cannot change.

## Receipts

`cw check -- npm test` keeps a receipt that the command ran, on which commit, and
how it ended. It is unsigned by default too: it catches an agent that says "the
tests pass" and never ran them, but not one that writes a whole false receipt.
Set `CW_CHECK_PRIVKEY` for `cw check` and `CW_CHECK_PUBKEY` for the runs that cite
receipts, and an unsigned one is refused. Set the first one for `cw check` only,
never for `cw -q`: an agent runs as you and could find it. See
[The receipt file](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#the-receipt-file).

The full statement is the
[Trust model](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#trust-model)
in the reference.
