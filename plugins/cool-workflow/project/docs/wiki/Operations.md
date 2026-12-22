# Operations

Settings for the agent CW starts, and what CW keeps on your disk. Every flag is
in the [reference](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#agents-and-wrappers).

## Choose the agent once

An agent flag such as `-claude` comes first, then `CW_AGENT_COMMAND`, then a
saved file, then the first agent found on your `PATH`. To stop typing the flag:

```bash
export CW_AGENT_COMMAND=builtin:claude
```

or save it in `~/.local/state/cool-workflow/agent-config.json` (`CW_HOME` moves
that folder):

```json
{ "command": "builtin:claude", "timeoutMs": 1200000 }
```

A file that is not valid JSON is passed over without a word.

Use the `builtin:` name, not a bare `claude -p {{input}}`: Claude started that way
gets the path of the task, not its text, and writes no result: the run parks. For an agent of your own,
see [The agent contract](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#the-agent-contract-cw-agent1).

## Time limit

One agent may run for 10 minutes. Past that, CW kills it and parks the worker, with
no second try. For a big project, give more, in milliseconds:

```bash
export CW_AGENT_TIMEOUT_MS=1200000    # or --agent-timeout-ms 1200000
```

## Proxy, CA and keys

CW does not hand its whole environment to the agent. It passes on:

- `PATH`, `HOME`, `USER`, `TERM` and `NO_COLOR`;
- the folders an agent CLI may keep its login in: `XDG_CONFIG_HOME`,
  `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME`;
- the proxy settings `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` (the
  lowercase forms too) and `NODE_USE_ENV_PROXY`;
- the CA settings `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR`;
- names that start with a vendor's name, such as `ANTHROPIC_`, `OPENAI_` or `AWS_`,
  and `CW_`, but not the keys that sign receipts and releases. The shipped
  wrappers keep the key that signs results from the agent too.

CW does not pass on anything else, such as `GITHUB_TOKEN` or
`OPENROUTER_API_KEY`. If your agent needs it, log in with the agent's own login,
or start it from a small script that sets it. This is not a wall: the agent runs
as you, and on Linux it can read what CW itself was started with. Start CW
without what the agent must not see.

## Disk

Every run stays in `.cw/runs/` in the project until you delete it. To drop one,
delete its folder. CW does not add `.cw/` to your `.gitignore`.

## Working on CW itself

The build, the tests and the release steps are in the reference:
[Before a cut, and while you change CW](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#before-a-cut-and-while-you-change-cw)
and [Release](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#release-operator-runbook).
