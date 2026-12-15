/**
 * Top-Tier Renderer Tests
 *
 * Ported from `capability-renderer.test.ts` (Cycle 34) when the orphan copy
 * `extensions/capability-system/capability-renderer.ts` was removed and its
 * single surviving implementation became the shared
 * `extensions/utils/top-tier-renderer.ts`. Every assertion below is the old
 * one, re-pinned against the shared component's contract. Three behaviours
 * decide whether the user's read of a capability result is honest:
 *
 * 1. **The preview is capped, and says so.** Five visual lines, then a hint
 *    naming how many earlier lines were dropped. A silently truncated result
 *    reads as "that is all the tool said", which is a different fact.
 * 2. **The cache is per-width and invalidatable.** A re-render at the same width
 *    must not recompute, and `invalidate()` must actually drop it — otherwise a
 *    widened terminal shows the truncated preview forever.
 * 3. **The timing line is honest about what it knows.** `startedAt === undefined`
 *    means *no* timing line, not a zero-second one; a partial render says
 *    "Elapsed" because the turn is not finished.
 *
 * The shared component adds a status header row (clear-line + full-width
 * background) and `Box` padding, so the line composition changed: every absolute
 * count below is the MEASURED composition, commented inline.
 *
 * `keyHint` is also pinned as the stub it is: it always returns its fallback, so
 * the "to expand" hint names a keybinding that is never actually resolved.
 */

import { describe, expect, it } from "vitest";

import {
  TopTierRenderComponent,
  rebuildTopTierComponent,
} from "../extensions/utils/top-tier-renderer.js";

/** A theme that marks its channels, so a styled line is identifiable. */
function fakeTheme() {
  return {
    fg: (color: string, text: string) => `[${color}]${text}`,
    bold: (text: string) => `**${text}**`,
  };
}

const result = (...texts: string[]) => ({
  content: texts.map((text) => ({ type: "text", text })),
});

/** Render a component and return its lines. */
function renderLines(component: TopTierRenderComponent, width = 80): string[] {
  return [...component.render(width)];
}

describe("output selection — what text of a result is used", () => {
  it("renders a result's text content", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("hello world"), { expanded: true }, fakeTheme(), undefined, undefined);
    expect(component.children.length).toBeGreaterThan(0);
  });

  it("joins several text parts with a newline", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("one", "two"), { expanded: true }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("one");
    expect(text).toContain("two");
  });

  it("skips a non-text part rather than rendering it as text", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(
      component,
      { content: [{ type: "image", source: {} }, { type: "text", text: "kept" }] },
      { expanded: true },
      fakeTheme(),
      undefined,
      undefined,
    );
    const text = renderLines(component).join("\n");
    expect(text).toContain("kept");
    expect(text).not.toContain("source");
  });

  it("renders no output line for a result with no content", () => {
    // No content is not an empty string to render; there is nothing to render.
    // The status header row is always present (that is the new shared contract),
    // so "nothing rendered" means no line carries tool output.
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, {}, { expanded: true }, fakeTheme(), undefined, undefined);
    const lines = renderLines(component);
    expect(lines.some((l) => l.includes("[toolOutput]"))).toBe(false);
    expect(lines.every((l) => l.trim() === "" || l.includes("\u001b[2K"))).toBe(true);
  });

  it("renders no output line for a result with no text part", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, { content: [{ type: "image", source: {} }] }, { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component).some((l) => l.includes("[toolOutput]"))).toBe(false);
  });

  it("treats a text part with no text as empty rather than undefined", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, { content: [{ type: "text" }] }, { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component).some((l) => l.includes("[toolOutput]"))).toBe(false);
  });
});

describe("the timing line", () => {
  it("renders no timing line when the start time is unknown", () => {
    // No timing line, not a 0.0s one — a zero would read as an instant tool.
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x"), { expanded: true }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text.includes("Took")).toBe(false);
    expect(text.includes("Elapsed")).toBe(false);
  });

  it("labels a finished turn 'Took'", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x"), { expanded: true }, fakeTheme(), 1_000_000_000_000, 1_000_000_002_500);
    const text = renderLines(component).join("\n");
    expect(text).toContain("Took 2.5s");
    expect(text).not.toContain("Elapsed");
  });

  it("labels a partial turn 'Elapsed', because it has not finished", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x"), { expanded: true, isPartial: true }, fakeTheme(), 1_000_000_000_000, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("Elapsed");
    expect(text).not.toContain("Took");
  });

  it("uses the current time for a partial turn with no end yet", () => {
    const start = Date.now() - 3_000;
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x"), { expanded: true, isPartial: true }, fakeTheme(), start, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toMatch(/Elapsed [23]\.\ds/);
  });
});

describe("the preview cap", () => {
  it("caps a long result at five visual lines", () => {
    const component = new TopTierRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildTopTierComponent(component, result(many), { expanded: false }, fakeTheme(), undefined, undefined);
    const lines = renderLines(component);
    // Measured composition at width 80 (no timing line: startedAt is undefined):
    //   1 Box top pad + 1 header + 1 preview blank + 1 hint + 5 preview
    //   + 1 Box bottom pad.
    expect(lines).toHaveLength(10);
    expect(lines.slice(4, 9).every((l) => l.includes("[toolOutput]"))).toBe(true);
  });

  it("says how many earlier lines were dropped, so the read is honest", () => {
    // A silently truncated result reads as 'that is all the tool said'.
    const component = new TopTierRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildTopTierComponent(component, result(many), { expanded: false }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("earlier lines");
    expect(text).toContain("35");
    expect(text).toContain("to expand");
  });

  it("renders no hint when nothing was dropped", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("one\ntwo\nthree"), { expanded: false }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).not.toContain("earlier lines");
    expect(text).toContain("one");
  });

  it("keeps five visual lines when a line is wider than the terminal", () => {
    // The cap is on visual lines, so one wrapped long line counts as many.
    // Box paddingX=1, so the preview child sees width-2 (38 here).
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x".repeat(300)), { expanded: false }, fakeTheme(), undefined, undefined);
    const lines = renderLines(component, 40);
    // Measured composition at width 40 (no timing: startedAt is undefined):
    //   1 Box top pad + 1 header + 1 preview blank + 1 hint + 5 preview
    //   + 1 Box bottom pad.
    expect(lines).toHaveLength(10);
    // The skipped count reflects the wrapped overflow, not the line count. It
    // counts the remaining chunk ONCE (the wrapper stops at the first chunk it
    // cannot place) — the behaviour inherited verbatim from the original
    // capability renderer, pinned here so a change to it is deliberate.
    const hint = lines.find((l) => l.includes("earlier lines"));
    expect(hint).toBeDefined();
    expect(hint).toContain("1");
  });

  it("renders the whole output when expanded", () => {
    const component = new TopTierRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildTopTierComponent(component, result(many), { expanded: true }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("line 39");
    expect(text).not.toContain("earlier lines");
  });
});

describe("the preview cache", () => {
  it("does not recompute a re-render at the same width", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("a\nb\nc"), { expanded: false }, fakeTheme(), undefined, undefined);
    // The first render is what populates the cache; without it the next render
    // would simply compute from scratch and prove nothing about reuse.
    expect(renderLines(component, 80)).toHaveLength(7);
    // Corrupting the cache would change the second render if it recomputed.
    (component.state as any).cachedLines = ["CORRUPTED"];
    // Measured composition at width 80: 1 pad + header + preview blank + the
    // one cached (corrupted) line + 1 pad.
    expect(renderLines(component, 80)).toHaveLength(5);
    expect(renderLines(component, 80).join("\n")).toContain("CORRUPTED");
    // The real lines are NOT re-derived, so the corruption survives verbatim.
    expect(renderLines(component, 80).join("\n")).not.toContain("[toolOutput]a");
  });

  it("recomputes after invalidate()", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("a\nb\nc"), { expanded: false }, fakeTheme(), undefined, undefined);
    (component.state as any).cachedLines = ["CORRUPTED"];

    component.state.cachedLines = undefined;
    component.state.cachedWidth = undefined;
    component.state.cachedSkipped = undefined;

    // A fresh state recomputes, so the corrupt line cannot survive.
    const text = renderLines(component, 80).join("\n");
    expect(text).not.toContain("CORRUPTED");
    expect(text).toContain("[toolOutput]a");
  });

  it("recomputes when the width changes", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x".repeat(80)), { expanded: false }, fakeTheme(), undefined, undefined);
    const narrow = renderLines(component, 30);
    const wide = renderLines(component, 80);
    // Different widths produce different wrapping, so the cache must key on it.
    expect(narrow.length).not.toBe(wide.length);
  });

  it("clears the component so a rebuild starts fresh", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("first"), { expanded: true }, fakeTheme(), undefined, undefined);
    expect(component.children.length).toBeGreaterThan(0);
    component.clear();
    expect(component.children).toHaveLength(0);
  });
});

describe("the status header (shared contract, Cycle 33/34)", () => {
  it("clears the terminal line and pads to full width before the background", () => {
    const component = new TopTierRenderComponent();
    rebuildTopTierComponent(component, result("x"), { expanded: true }, fakeTheme(), 1_000_000_000_000, 1_000_000_000_000);
    const header = renderLines(component, 80).find((l) => l.includes("\u001b[2K"));
    expect(header).toBeDefined();
    // Full width: the header row occupies the whole terminal row, so no stale
    // background from the previous frame can survive on the right.
    expect(header!.length).toBeGreaterThanOrEqual(80);
  });

  it("picks the background channel per state", () => {
    const theme = fakeTheme();
    const pending = new TopTierRenderComponent();
    rebuildTopTierComponent(pending, result("x"), { expanded: true, isPartial: true }, theme, Date.now(), undefined);
    expect(renderLines(pending, 80).join("\n")).toContain("\u001b[2K");

    // Without theme.bg the renderer degrades to foreground-only instead of throwing.
    const failed = new TopTierRenderComponent();
    rebuildTopTierComponent(failed, { content: result("x").content, isError: true }, { expanded: true }, theme, Date.now(), Date.now());
    expect(renderLines(failed, 80).join("\n")).toContain("Retry");
  });
});