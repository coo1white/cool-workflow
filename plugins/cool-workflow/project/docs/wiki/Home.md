# Cool Workflow Wiki

**Cool Workflow (CW) gives your AI coding agent a question about your code,
checks what it hands back, and writes a report that cites the lines of code the
answer rests on.** Your agent does the work and spends the tokens. CW keeps the
books, as plain files under `.cw/` on your own disk.

```bash
npm install -g cool-workflow
cw -q "How does auth work end-to-end here?" -claude
```

CW needs Node.js 22.13 or newer and an agent you already use.

## Start here

| Page | Use it for |
| --- | --- |
| **[Getting Started](Getting-Started.md)** | From install to your first report, in five steps. |
| **[User Guide](User-Guide.md)** | What the end of a run tells you, and what to do when it stops. |
| [Commands](Commands-or-API.md) | Every command on one screen, and what became of the old ones. |
| [FAQ](FAQ.md) | Short answers. |
| [Reference](https://github.com/coo1white/cool-workflow/blob/main/plugins/cool-workflow/docs/reference.md) | Every flag, output and rule. When a wiki page and the reference differ, the reference is right. |

## Go deeper

| Page | Use it for |
| --- | --- |
| [Trust And Audit](Trust-And-Audit.md) | What the checks prove, and what they do not. |
| [Mental Model](Mental-Model.md) | Why CW is made this way, and when it is worth it. |
| [Glossary](Glossary.md) | The core words. |
| [Recovery And Restore](Recovery-And-Restore.md) · [Operations](Operations.md) | Runs that stopped, and agent settings. |
| [Architecture](Architecture.md) · [Repo Map](Repo-Map.md) | How CW works inside, and what is where in the repo. |
| [Roadmap](Roadmap.md) · [Origin Story](Origin-Story.md) · [Side Story](Side-Story.md) | Where CW came from and where it goes. |
| [MCP And Manifests](MCP-And-Manifests.md) | CW as a plugin in Claude Code, and the plugin files for other tools. |

*This page was checked against 0.5.0. Releases 0.4.7 to 0.5.0 took many
commands out; a page or a blog post that names `cw doctor`, `cw demo`, `cw quickstart` or an
MCP server is about an older CW. See
[Old commands](Commands-or-API.md#old-commands).*
