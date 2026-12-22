// shell/reporter.ts — the end-of-run summary (a real terminal only). stdout
// never carries styling into a pipe.
import { oneLine } from "../core/util/cli-args.js";
import { dim, green, yellow, nextHint, tryHint } from "./term.js";
/** The `cw -q` end-of-run summary, on a terminal only, styled for stdout.
 *  `why`: why the run stopped, then the agent's last stderr line if any.
 *  `opened`: the report was just opened, so the hint says so. */
export function formatQuickstartSummary(f, opened) {
    const out = process.stdout;
    // "workers": the whole run's count, not a phase line's (done/total).
    const counts = ` — ${f.completedWorkers}/${f.plannedWorkers} workers`;
    // A stopped run (blocked or parked) does not get a finished run's green mark.
    const stopped = f.status === "parked" || f.status === "blocked";
    const lines = [`${stopped ? yellow("!", out) : green("✓", out)} Report: ${f.reportPath}`];
    const openedLine = `  ${green("✓", out)} Report opened. Again later: cw report --open`;
    if (f.status === "complete") {
        lines.push(`  ${green("✓", out)} Status: complete${counts}`);
    }
    else {
        lines.push(`  ${yellow("!", out)} Status: ${f.status}${counts}`);
        if (!f.agentConfigured) {
            lines.push(`  ${nextHint('cw -q "<question>" -claude', out)}`);
            if (opened)
                lines.push(openedLine);
            lines.push(`  ${dim("Try:", out)} cw report --show`);
            return lines.join("\n");
        }
        if (stopped) {
            // Say why, and the one command that goes on from here.
            f.why.forEach((line, index) => lines.push(`  ${index === 0 ? `${dim("Why:", out)} ` : "     "}${oneLine(line)}`));
            lines.push(opened ? openedLine : `  ${tryHint("cw report --open", out)}`);
            lines.push(`  ${nextHint(`cw --resume --run ${f.runId}`, out)}`);
            return lines.join("\n");
        }
    }
    lines.push(opened ? openedLine : `  ${nextHint("cw report --open", out)}`);
    lines.push(`  ${dim("Try:", out)} cw report --show`);
    return lines.join("\n");
}
