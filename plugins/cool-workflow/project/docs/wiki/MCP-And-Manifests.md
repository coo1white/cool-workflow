# MCP And Manifests

*For adding CW to an AI coding tool as a plugin, and for keeping the plugin
files in step. If you only use the `cw` command, you can skip this page.*

**There is no MCP server any more.** It went in 0.4.7 (2026-11-12), with every
`cw_*` tool. Take a `cool-workflow` entry out of your editor's MCP settings: it
starts a file that is not there. An agent now runs `cw` itself, as you do, and
reads `--json`. See [Commands](Commands-or-API.md#in-a-script).

## CW as a Claude Code plugin

```text
/plugin marketplace add coo1white/cool-workflow
/plugin install cool-workflow@cool-workflow
```

The plugin does not hold the `cw` command. Put that on your machine too, with
`npm install -g cool-workflow`. Then:

- the `cool-workflow` skill tells the agent when to use `cw`, and how;
- a test run the agent starts (`npm test`, `pytest`, `go test`, ...) gets a
  receipt by itself. `CW_AUTO_RECEIPT=off` stops that. The rules are in the
  reference, [Test runs in Claude Code](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md#test-runs-in-claude-code).

You do not need a plugin to use an agent. `cw -q "<question>" -codex` starts the
agent from your terminal, with no plugin in it.

## The plugin files

Each tool looks for its plugin file in its own folder, in its own form. CW makes
all of them from one source, `plugins/cool-workflow/manifest/plugin.manifest.json`:

| Tool | Plugin file | Marketplace file |
| --- | --- | --- |
| Claude Code | `plugins/cool-workflow/.claude-plugin/plugin.json` | `.claude-plugin/marketplace.json` |
| Codex | `plugins/cool-workflow/.codex-plugin/plugin.json` | `.agents/plugins/marketplace.json` |
| `.agents` | `.agents/plugins/cool-workflow/plugin.json` | none |
| Gemini | `plugins/cool-workflow/.gemini-plugin/plugin.json` | none |
| OpenCode | `plugins/cool-workflow/.opencode-plugin/plugin.json` | none |

Do not edit these by hand. Change the source, then, from
`plugins/cool-workflow`:

```bash
npm run gen:manifests              # make the files again
npm run gen:manifests -- --check   # exit 1 if one is not the same as the source
```

`npm run release:check` runs that check too. To add a tool, see
[`manifest/README.md`](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/manifest/README.md):
it is an entry in the source file, with no new code.

## Related Pages

- [Commands](Commands-or-API.md)
- [Architecture](Architecture.md)
