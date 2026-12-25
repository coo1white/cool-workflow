#!/usr/bin/env node
// cliargs-optionalargwantsjson — pins optionalArg/wantsJson,
// the shared CLI argv arg-coercion helpers moved out of
// cli/io.ts into core/util/cli-args.ts (architecture-review P2, closing a
// wiring/-imports-cli/ purity-gate layer violation). Moved verbatim; this
// file is the split-off half of the old cli-io-smoke.mjs coverage for
// these functions (see cli-io-smoke.mjs, which now pins only printJson).

import assert from "node:assert/strict";
import { optionalArg, wantsJson } from "../../../dist/core/util/cli-args.js";

// optionalArg: trim non-empty strings, else undefined.
assert.equal(optionalArg("  x  "), "x");
assert.equal(optionalArg("y"), "y");
assert.equal(optionalArg(""), undefined);
assert.equal(optionalArg("   "), undefined);
assert.equal(optionalArg(42), undefined);
assert.equal(optionalArg(undefined), undefined);

// wantsJson: --json or --format json.
assert.equal(wantsJson({ json: true }), true);
assert.equal(wantsJson({ format: "json" }), true);
assert.equal(wantsJson({ format: "human" }), false);
assert.equal(wantsJson({}), false);

process.stdout.write("cliargs-optionalargwantsjson: ok\n");
