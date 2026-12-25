// core/format/report-html.ts — report.md to one HTML page. Pure. Handles
// only what report.ts writes (headings, bullets, the Phase Status table)
// plus fenced code, links and bold from an agent's result file.
import { REPORT_CSS } from "./report-css.js";
function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
/** A run's link target is a link only for http, https, mailto or no
 *  scheme. Anything else, or a control char or backslash (a browser may
 *  fold them into a scheme), stays escaped text. */
function isSafeHref(href) {
    if (/[\u0000-\u001f\u007f\\]/.test(href))
        return false;
    const scheme = href.match(/^([^:/?#]*):/);
    if (!scheme)
        return true;
    return /^(https?|mailto)$/i.test(scheme[1]);
}
/** Bold and links, over already-escaped text; a code span and a link target stay as written (the
 *  stars of `src/**`). The `\` that report.ts puts before a first `#` or bullet is not shown. */
function inline(text) {
    const asWritten = (raw) => raw.replace(/[*[]/g, (c) => `&#${c.charCodeAt(0)};`);
    return escapeHtml(text.replace(/^\s*\\(?=[#=-]|[*+]\s)/, ""))
        .replace(/`[^`]+`/g, asWritten)
        .replace(/\[([^[\]]+)\]\(((?:\([^()\s]*\)|[^()\s])+)\)/g, (whole, label, href) => (isSafeHref(href) ? `<a href="${asWritten(href)}">${label}</a>` : whole))
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}
const isTableRule = (line) => /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(line.trim());
const tableCells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
function renderTable(rows) {
    const [head, ...rest] = rows.filter((row, i) => i !== 1 || !isTableRule(row)).map(tableCells);
    const th = (head || []).map((c) => `<th>${inline(c)}</th>`).join("");
    const trs = rest.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("");
    return `<table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}
/** The code fence (its indent, then its marks) open after `line`, given the one open before it; "" is none.
 *  As in Markdown, marks four or more columns further in than the open ones are code, not its end. */
export function fenceAfter(line, open) {
    const mark = line.replace(/\t/g, "    ").match(/^((?: |[-*+] |\d+[.)] ){0,999})(`{3,}(?!`)(?![^]*`)|~{3,})([^]*)$/);
    if (!mark)
        return open;
    if (!open)
        return mark[1].replace(/\S/g, " ") + mark[2];
    return mark[2].startsWith(open.trim()) && !/[^ \r]/.test(mark[1] + mark[3]) && mark[1].length < open.search(/\S/) + 4 ? "" : open;
}
/** report.md to a full page. All text is escaped; nothing is raw HTML. */
export function reportToHtml(markdown, title = "Report") {
    const lines = markdown.split(/\r?\n/);
    // The header's "- Verdict: WORD" becomes the stamp by the title, not a bullet.
    const verdictAt = lines.findIndex((line) => /^- Verdict: \S+$/.test(line));
    const verdict = lines[verdictAt]?.slice("- Verdict: ".length);
    const body = [];
    let fence = "";
    let listDepth = 0;
    const closeLists = () => {
        while (listDepth > 0) {
            body.push("</ul>");
            listDepth--;
        }
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const next = fenceAfter(line, fence);
        if (next !== fence) {
            body.push(fence ? "</code></pre>" : "<pre><code>");
            fence = next;
            continue;
        }
        if (fence) {
            body.push(escapeHtml(line));
            continue;
        }
        if (line.trim().startsWith("|")) {
            const table = [];
            while (i < lines.length && lines[i].trim().startsWith("|"))
                table.push(lines[i++]);
            i--;
            closeLists();
            body.push(renderTable(table));
            continue;
        }
        const heading = line.match(/^(#{1,3})\s+(.*)$/);
        if (heading) {
            closeLists();
            const level = heading[1].length;
            body.push(`<h${level}>${inline(heading[2])}</h${level}>`);
            continue;
        }
        const bullet = line.match(/^(\s*)-\s+(.*)$/);
        if (bullet) {
            if (i === verdictAt)
                continue;
            const depth = bullet[1].length > 0 ? 2 : 1;
            while (listDepth < depth) {
                body.push("<ul>");
                listDepth++;
            }
            while (listDepth > depth) {
                body.push("</ul>");
                listDepth--;
            }
            body.push(`<li>${inline(bullet[2])}</li>`);
            continue;
        }
        if (!line.trim()) {
            closeLists();
            continue;
        }
        // A two-space continuation line folds into the previous bullet.
        const last = body[body.length - 1];
        if (listDepth > 0 && line.startsWith("  ") && last && last.endsWith("</li>")) {
            body.splice(-1, 1, last.slice(0, -5), `${inline(line.trim())}</li>`);
            continue;
        }
        closeLists();
        body.push(`<p>${inline(line)}</p>`);
    }
    closeLists();
    // Tailwind classes; REPORT_CSS is built from them (npm run build:css).
    // No run text goes in the band.
    const tones = { pass: "border-accent text-accent", warn: "border-warning text-warning", bad: "border-error text-error" };
    const toneName = { PASS: "pass", BLOCKED: "warn", FAILED: "bad" }[verdict || ""];
    const stamp = verdict
        ? `<div class="stamp ${toneName || "dim"} float-right mb-3 ml-4 flex h-28 w-28 -rotate-[8deg] flex-col items-center justify-center gap-0.5 rounded-full border-[3px] font-mono text-[8px] uppercase tracking-[.2em] [box-shadow:inset_0_0_0_5px_var(--color-base-100),inset_0_0_0_6px_currentColor] ${toneName ? tones[toneName] : "border-base-content/40 text-base-content/60"}"><span>verifier-gated</span><b class="text-[22px] font-extrabold tracking-[.06em]">${escapeHtml(verdict)}</b><span>.cw/runs</span></div>`
        : "";
    const band = '<div class="flex h-[52px] items-center justify-between gap-5 bg-neutral px-8 text-[12px] text-neutral-content">' +
        '<span class="flex items-center gap-2.5">' +
        '<span class="inline-flex h-[22px] w-[22px] items-center justify-center rounded-md bg-primary text-primary-content">' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4 7h9"/><path d="M4 12h6"/><path d="M12 15l3 3 6-7"/></svg></span>' +
        '<span class="font-display font-extrabold tracking-[.12em]">COOL WORKFLOW</span><span class="text-base-content/60">report</span></span>' +
        '<span class="font-mono text-[11px] uppercase tracking-[.08em] text-base-content/60">static &middot; offline &middot; no network</span></div>';
    const prose = "prose dark:prose-invert mx-auto max-w-[820px] px-6 pb-14 pt-8 " +
        "prose-h1:text-[34px] prose-h1:font-extrabold prose-h1:tracking-[-.01em] " +
        "prose-h2:border-b prose-h2:border-base-300 prose-h2:pb-1.5 prose-h2:font-mono prose-h2:text-[11px] prose-h2:font-semibold prose-h2:uppercase prose-h2:tracking-[.1em] prose-h2:text-base-content/60 " +
        "prose-table:font-mono prose-table:text-[13px] prose-th:font-normal prose-th:uppercase prose-th:text-[11px] prose-th:tracking-[.06em] prose-th:text-base-content/60 [&_tbody_tr:nth-child(even)]:bg-base-200 " +
        "prose-pre:rounded-lg prose-pre:bg-base-200 prose-code:rounded prose-code:bg-base-300 prose-code:px-1 prose-code:before:content-none prose-code:after:content-none prose-a:text-primary";
    return (`<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#0d1117"><title>${escapeHtml(title)}</title><style>${REPORT_CSS}</style></head>` +
        `<body class="bg-base-100 font-sans text-base-content">${band}<div class="${prose}">${stamp}${body.join("\n")}</div></body></html>`);
}
