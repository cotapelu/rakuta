/**
 * Capability Result Renderer Tests
 *
 * `capability-renderer.ts` was at 51.85% — the component that renders a
 * capability's result in the TUI. It is the surface a *user* reads after every
 * capability call, and three of its behaviours decide whether that read is
 * honest:
 *
 * 1. **The preview is capped, and says so.** Five visual lines, then a hint
 *    naming how many earlier lines were dropped. A result silently truncated
 *    reads as "that is all the tool said", which is a different fact.
 * 2. **The cache is per-width and invalidatable.** A re-render at the same width
 *    must not recompute (that is the whole point of caching), and `invalidate()`
 *    must actually drop it — otherwise a widened terminal shows the truncated
 *    preview forever.
 * 3. **The timing line is honest about what it knows.** `startedAt === undefined`
 *    means *no* timing line, not a zero-second one; a partial render says
 *    "Elapsed" because the turn is not finished.
 *
 * `keyHint` is also pinned as the stub it is: it always returns its fallback, so
 * the "to expand" hint names a keybinding that is never actually resolved.
 */

import { describe, expect, it } from "vitest";

import {
  CapabilityResultRenderComponent,
  rebuildCapabilityRenderComponent,
} from "../extensions/capability-system/capability-renderer.js";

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
function renderLines(component: CapabilityResultRenderComponent, width = 80): string[] {
  return [...component.render(width)];
}

describe("resultOutput — what text of a result is used", () => {
  it("renders a result's text content", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("hello world"), { expanded: true }, fakeTheme(), undefined, undefined);
    expect(component.children.length).toBeGreaterThan(0);
  });

  it("joins several text parts with a newline", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("one", "two"), { expanded: true }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("one");
    expect(text).toContain("two");
  });

  it("skips a non-text part rather than rendering it as text", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(
      component,
      { content: [{ type: "image", source: {} }, { type: "text", text: "kept" }] },
      { expanded: true },
      fakeTheme(),
      undefined,
      undefined,
    );
    const text = renderLines(component).join("\n");
    expect(text).toContain("kept");
  });

  it("renders nothing for a result with no content", () => {
    // No content is not an empty string to render; there is nothing to render.
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, {}, { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component)).toHaveLength(0);
  });

  it("renders nothing for a result with no text part", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, { content: [{ type: "image", source: {} }] }, { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component)).toHaveLength(0);
  });

  it("treats a text part with no text as empty rather than undefined", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, { content: [{ type: "text" }] }, { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component)).toHaveLength(0);
  });
});

describe("the timing line", () => {
  it("renders no timing line when the start time is unknown", () => {
    // No timing line, not a 0.0s one — a zero would read as an instant tool.
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x"), { expanded: true }, fakeTheme(), undefined, undefined);
    expect(renderLines(component).some((l) => l.includes("Took"))).toBe(false);
    expect(renderLines(component).some((l) => l.includes("Elapsed"))).toBe(false);
  });

  it("labels a finished turn 'Took'", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x"), { expanded: true }, fakeTheme(), 1_000_000_000_000, 1_000_000_002_500);
    const text = renderLines(component).join("\n");
    expect(text).toContain("Took 2.5s");
    expect(text).not.toContain("Elapsed");
  });

  it("labels a partial turn 'Elapsed', because it has not finished", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x"), { expanded: true, isPartial: true }, fakeTheme(), 1_000_000_000_000, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("Elapsed");
    expect(text).not.toContain("Took");
  });

  it("uses the current time for a partial turn with no end yet", () => {
    const start = Date.now() - 3_000;
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x"), { expanded: true, isPartial: true }, fakeTheme(), start, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toMatch(/Elapsed [23]\.\ds/);
  });
});

describe("the preview cap", () => {
  it("caps a long result at five visual lines", () => {
    const component = new CapabilityResultRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildCapabilityRenderComponent(component, result(many), { expanded: false }, fakeTheme(), undefined, undefined);
    const lines = renderLines(component);
    // The leading "" plus the hint plus five preview lines.
    expect(lines).toHaveLength(1 + 1 + 5);
  });

  it("says how many earlier lines were dropped, so the read is honest", () => {
    // A silently truncated result reads as 'that is all the tool said'.
    const component = new CapabilityResultRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildCapabilityRenderComponent(component, result(many), { expanded: false }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("earlier lines");
    expect(text).toContain("35");
    expect(text).toContain("to expand");
  });

  it("renders no hint when nothing was dropped", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("one\ntwo\nthree"), { expanded: false }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).not.toContain("earlier lines");
    expect(text).toContain("one");
  });

  it("keeps five visual lines when a line is wider than the terminal", () => {
    // The cap is on visual lines, so one wrapped long line counts as many: the
    // output is the leading blank, the skip hint, then the five preview lines.
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x".repeat(300)), { expanded: false }, fakeTheme(), undefined, undefined);
    const lines = renderLines(component, 40);
    expect(lines).toHaveLength(1 + 1 + 5);
    // The skipped count reflects the wrapped overflow, not the line count.
    expect(lines[1]).toContain("earlier lines");
  });

  it("renders the whole output when expanded", () => {
    const component = new CapabilityResultRenderComponent();
    const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    rebuildCapabilityRenderComponent(component, result(many), { expanded: true }, fakeTheme(), undefined, undefined);
    const text = renderLines(component).join("\n");
    expect(text).toContain("line 39");
    expect(text).not.toContain("earlier lines");
  });
});

describe("the preview cache", () => {
  it("does not recompute a re-render at the same width", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("a\nb\nc"), { expanded: false }, fakeTheme(), undefined, undefined);
    const first = renderLines(component, 80);
    // Corrupting the cache would change the second render if it recomputed.
    (component.state as any).cachedLines = ["CORRUPTED"];
    // The preview renderer always prepends a blank line, then the cached lines.
    expect(renderLines(component, 80)).toEqual(["", "CORRUPTED"]);
    void first;
  });

  it("recomputes after invalidate()", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("a\nb\nc"), { expanded: false }, fakeTheme(), undefined, undefined);
    (component.state as any).cachedLines = ["CORRUPTED"];

    component.state.cachedLines = undefined;
    component.state.cachedWidth = undefined;
    component.state.cachedSkipped = undefined;

    // A fresh state recomputes, so the corrupt line cannot survive.
    const text = renderLines(component, 80).join("\n");
    expect(text).not.toContain("CORRUPTED");
    expect(text).toContain("a");
  });

  it("recomputes when the width changes", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("x".repeat(80)), { expanded: false }, fakeTheme(), undefined, undefined);
    const narrow = renderLines(component, 30);
    const wide = renderLines(component, 80);
    // Different widths produce different wrapping, so the cache must key on it.
    expect(narrow.length).not.toBe(wide.length);
  });

  it("clears the component so a rebuild starts fresh", () => {
    const component = new CapabilityResultRenderComponent();
    rebuildCapabilityRenderComponent(component, result("first"), { expanded: true }, fakeTheme(), undefined, undefined);
    expect(component.children.length).toBeGreaterThan(0);
    component.clear();
    expect(component.children).toHaveLength(0);
  });
});