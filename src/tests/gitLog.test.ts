/**
 * `git log` Filter Tests
 *
 * `gitLog` compacts three modes the model cannot ask the caller to re-run with:
 * default (headers plus a full body), `--oneline`, and `--graph`. Its whole
 * contract is that what survives is what the model uses — sha, subject, author,
 * date and the diffstat — while commit-body prose, graph decoration and any
 * embedded diff go, because none of them changes what the model can conclude
 * about the history.
 *
 * Two final guards are pinned too, and they are the ones that make this filter
 * safe to put on a request body at all: the result may never be **larger** than
 * the input, and may never be **empty** when the input was not. Both are worse
 * than the original, so the original wins.
 */

import { describe, expect, it } from "vitest";

import { gitLog } from "../extensions/providers/ofm-provider/token-saver/filters/gitLog.js";
import { GIT_LOG_MAX_LINES } from "../extensions/providers/ofm-provider/token-saver/constants.js";

const SHA = "a1b2c3d4e5f6";
const short = SHA.slice(0, 7);

/** One default-mode commit entry. */
const commit = (over: Record<string, string> = {}) =>
  [
    `commit ${SHA}`,
    `Author: A U Thor <a@example.com>`,
    `Date:   Mon Nov 29 10:00:00 2026`,
    ``,
    `    ${over.subject ?? "Add the thing"}`,
    ``,
    over.body ?? `    This is the commit body prose that a model does not need to see, because it does not change what the model concludes about the history of this repository at all.`,
    ``,
    over.stat ?? ` 3 files changed, 40 insertions(+), 12 deletions(-)`,
  ].join("\n");

describe("the default mode", () => {
  it("keeps the sha, author and date", () => {
    const out = gitLog(commit());
    expect(out).toContain(`commit ${SHA}`);
    expect(out).toContain("Author: A U Thor <a@example.com>");
    expect(out).toContain("Date:   Mon Nov 29 10:00:00 2026");
  });

  it("labels the subject rather than leaving it indented prose", () => {
    // The subject is the line a model acts on, so it is marked as one.
    const out = gitLog(commit({ subject: "Fix the auth bug" }));
    expect(out).toContain("Subject: Fix the auth bug");
    expect(out).not.toContain("    Fix the auth bug");
  });

  it("keeps the diffstat, which is the only size signal in the output", () => {
    const out = gitLog(commit({ stat: " 3 files changed, 40 insertions(+), 12 deletions(-)" }));
    expect(out).toContain("3 files changed, 40 insertions(+), 12 deletions(-)");
  });

  it("drops the commit-body prose entirely", () => {
    const out = gitLog(commit());
    expect(out).not.toContain("commit body prose");
  });

  it("keeps only the FIRST indented line as the subject", () => {
    // The second indented line is body prose, not a subject.
    const out = gitLog(
      [
        `commit ${SHA}`,
        "Author: A U Thor <a@example.com>",
        "Date:   Mon Nov 29 10:00:00 2026",
        "",
        "    Real subject line",
        "",
        "    second indented line is body",
        "",
        " 3 files changed, 40 insertions(+), 12 deletions(-)",
      ].join("\n")
    );
    expect(out).toContain("Subject: Real subject line");
    expect(out).not.toContain("second indented line is body");
  });

  it("collapses an embedded diff to one marker rather than omitting it silently", () => {
    // A model that cannot tell a diff was elided would reason as if it saw the whole change.
    const out = gitLog(
      [
        `commit ${SHA}`,
        "Author: A U Thor <a@example.com>",
        "Date:   Mon Nov 29 10:00:00 2026",
        "",
        "    Subject here",
        "",
        "diff --git a/src/x.ts b/src/x.ts",
        "--- a/src/x.ts",
        "+++ b/src/x.ts",
        "@@ -1,3 +1,4 @@ context",
        "-old",
        "+new",
        "",
        " 3 files changed, 40 insertions(+), 12 deletions(-)",
      ].join("\n")
    );
    expect(out).toContain("diff body omitted");
    expect(out).not.toContain("@@ -1,3 +1,4 @@");
    expect(out).not.toContain("-old");
  });

  it("handles several commits, keeping each entry's fields", () => {
    const out = gitLog(
      [
        commit({ subject: "First change" }),
        "",
        `commit ${"f".repeat(40)}`,
        "Author: B U Thor <b@example.com>",
        "Date:   Tue Nov 30 10:00:00 2026",
        "",
        "    Second change",
        "",
        " 1 file changed, 2 insertions(+)",
      ].join("\n")
    );
    expect(out).toContain("Subject: First change");
    expect(out).toContain("Subject: Second change");
    expect(out).toContain("Author: B U Thor <b@example.com>");
  });

  it("accepts a 40-hex sha, and a 7-hex one", () => {
    const out = gitLog(
      [
        `commit ${SHA}`,
        "Author: A <a@b>",
        "Date:   D",
        "",
        "    One",
        "",
        `commit ${short}`,
        "Author: B <b@b>",
        "Date:   D",
        "",
        "    Two",
      ].join("\n")
    );
    expect(out).toContain(`commit ${SHA}`);
    expect(out).toContain(`commit ${short}`);
  });
});

describe("the --oneline mode", () => {
  it("keeps each sha and subject", () => {
    const out = gitLog(
      [
        `${short} Add the thing`,
        `${"b".repeat(7)} Fix another thing`,
        `${"c".repeat(7)} Tidy up`,
      ].join("\n")
    );
    expect(out).toContain(`${short} Add the thing`);
    expect(out).toContain(`${"b".repeat(7)} Fix another thing`);
    expect(out).toContain(`${"c".repeat(7)} Tidy up`);
  });

  it("passes an oneline through almost unchanged, because it is already compact", () => {
    const input = `${short} Add the thing\n${"b".repeat(7)} Fix another thing`;
    expect(gitLog(input)).toBe(input);
  });
});

describe("the --graph mode", () => {
  it("keeps the sha and subject and strips the decoration", () => {
    const out = gitLog(
      [
        `*   commit ${SHA}`,
        "|\\  Author: A U Thor <a@example.com>",
        "|   Date:   Mon Nov 29 10:00:00 2026",
        "|",
        "|       Add the thing",
        "|",
        "|       3 files changed, 40 insertions(+), 12 deletions(-)",
        "|",
        `*   commit ${"b".repeat(40)}`,
        "|\\  Author: B U Thor <b@example.com>",
        "|   Date:   Tue Nov 30 10:00:00 2026",
        "|",
        "|       Fix another thing",
        "|",
        "|       1 file changed, 2 insertions(+)",
      ].join("\n")
    );
    expect(out).toContain(`commit ${SHA}`);
    expect(out).toContain("Subject: Add the thing");
    expect(out).toContain("3 files changed, 40 insertions(+), 12 deletions(-)");
    // The decoration itself is noise a model reads past.
    expect(out).not.toContain("|");
  });

  it("handles graph-only decoration lines without a sha", () => {
    const out = gitLog("* \\\n*   commit " + SHA + "\n|   Author: A <a@b>\n|   Date: D\n|       Subj");
    expect(out).toContain(`commit ${SHA}`);
    expect(out).not.toContain("*");
  });

  it("handles a graph oneline, stripping the decoration", () => {
    const out = gitLog(`* ${short} Add the thing\n* ${"b".repeat(7)} Fix another`);
    expect(out).toContain(`${short} Add the thing`);
    expect(out).toContain(`${"b".repeat(7)} Fix another`);
    expect(out).not.toContain("*");
  });
});

describe("the line cap", () => {
  it("caps at the default and reports what it dropped", () => {
    // A history longer than the turn needs is older than the turn needs.
    const many = Array.from({ length: GIT_LOG_MAX_LINES + 40 }, (_, i) => `${"a".repeat(7)} commit ${i}`).join("\n");
    const out = gitLog(many);
    expect(out.split("\n")).toHaveLength(GIT_LOG_MAX_LINES + 1); // cap entries + the marker
    expect(out).toContain(`... (40 more lines)`);
  });

  it("honours an explicit smaller cap", () => {
    const out = gitLog(Array.from({ length: 20 }, (_, i) => `${"a".repeat(7)} c${i}`).join("\n"), 5);
    expect(out.split("\n")).toHaveLength(6); // 5 + marker
    expect(out).toContain("... (15 more lines)");
  });

  it("does not append a marker when nothing was dropped", () => {
    const out = gitLog(`${short} one\n${"b".repeat(7)} two`);
    expect(out).not.toContain("more lines");
  });
});

describe("the two guards that make it safe on a request body", () => {
  it("returns the original when the compaction would be empty", () => {
    // An empty string reads as 'the log printed nothing', a different fact.
    const input = ["*", "|", "\\\\"].join("\n");
    expect(gitLog(input)).toBe(input);
  });

  it("returns the original when the compaction would be larger", () => {
    // Every line is a pass-through, so the compaction can only add markers.
    const input = `${short} one\n${"b".repeat(7)} two\n${"c".repeat(7)} three`;
    const out = gitLog(input);
    expect(out.length).toBeLessThanOrEqual(input.length);
  });

  it("returns an empty string for an empty input", () => {
    expect(gitLog("")).toBe("");
  });

  it("never returns a larger body for any of the three modes", () => {
    const inputs = [
      commit(),
      commit() + "\n\n" + commit({ subject: "Second" }),
      `${short} one\n${"b".repeat(7)} two`,
      `*   commit ${SHA}\n|   Author: A <a@b>\n|   Date: D\n|       Subj`,
      "*\n|\n\\\\",
    ];
    for (const input of inputs) {
      expect(gitLog(input).length).toBeLessThanOrEqual(input.length);
    }
  });
});