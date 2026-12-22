# Recovery And Restore

A run is a folder of plain files, `.cw/runs/<run-id>/`, so a closed terminal loses
nothing that was accepted. The [User Guide](User-Guide.md) says why a run stops
and how to fix it; this page is about going on.

## Go on with a run

```bash
cw --resume --run <run-id>
```

- Type it in the project folder, or add `--repo <path>`.
- Name the agent again if you named one the first time: `-claude`.
- Work that was accepted is kept. The other workers run, each with 3 new tries.
- One process drives a run at a time. A second one is refused, with the first
  one's process id.

This works after Ctrl-C too.

## A run stays with its project

You cannot go on with a run in a folder that was moved, or in another clone: CW
refuses and names the folder the run was made for. Move the project back, or ask
again in the new place.

You can still read such a run (`cw report --show`), and seal it for someone else:

```bash
cw report bundle <run-id>
```

They check it, and take the report out, with:

```bash
cw report verify-bundle <run-id>.cwrun.json --extract-report report.md
```

A bundle is for reading and checking. CW cannot turn it back into a run.

## Runs from an older CW

CW 0.4.7 changed how a run is saved. A run from before that cannot be read, and CW
says so. It changes nothing in the old folder: `report.md` in it is plain text, and
you can still open it. Ask again to get a new run. A run from a newer CW is refused
too, with the line that updates yours.
