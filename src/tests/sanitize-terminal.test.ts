/**
 * `sanitizeForTerminal` & Skill-Name Validation Tests
 *
 * Two security gaps closed by porting what the vendor copy had.
 *
 * 1. **`sanitizeForTerminal` did not exist in src.** A tool result, an error
 *    message or a filename can carry a CSI or OSC sequence that repaints the
 *    terminal — clear-screen, cursor repositions, a rewritten window title — and
 *    a renderer that passes it through would let the *data* drive the TUI. This
 *    is text arriving from the model, the filesystem, or a process, so it is
 *    external input by definition.
 * 2. **The skill loader validated nothing.** Its read path is safe today (it
 *    resolves a skill only through the directory listing, so a traversal name
 *    cannot reach the filesystem), but that is one property standing alone. The
 *    validation makes it independent of the read path.
 */

import { describe, expect, it } from "vitest";

import { sanitizeErrorMessage, sanitizeForTerminal } from "../extensions/utils/render-utils.js";

describe("sanitizeForTerminal", () => {
  it("passes plain text through unchanged", () => {
    expect(sanitizeForTerminal("hello world")).toBe("hello world");
    expect(sanitizeForTerminal("")).toBe("");
  });

  it("strips a CSI clear-screen sequence", () => {
    // Without the strip, a tool result could repaint the terminal mid-render.
    expect(sanitizeForTerminal("before\x1b[2Jafter")).toBe("beforeafter");
    expect(sanitizeForTerminal("\x1b[2J\x1b[H")).toBe("");
  });

  it("strips a cursor-repositioning sequence", () => {
    expect(sanitizeForTerminal("a\x1b[10;20Hb")).toBe("ab");
  });

  it("strips a colour sequence", () => {
    expect(sanitizeForTerminal("\x1b[31mred\x1b[0m")).toBe("red");
    expect(sanitizeForTerminal("\x1b[1;32mgreen\x1b[0m")).toBe("green");
  });

  it("strips an OSC title-setting sequence, payload and terminator included", () => {
    // The vendor regex only consumed ESC ] and left the payload and the BEL
    // behind, which is not a strip.
    expect(sanitizeForTerminal("\x1b]0;evil title\x07")).toBe("");
    expect(sanitizeForTerminal("\x1b]2;window\x1b\\")).toBe("");
  });

  it("strips a two-character escape such as a save/restore", () => {
    expect(sanitizeForTerminal("\x1b7saved")).toBe("saved");
    expect(sanitizeForTerminal("\x1b8restored")).toBe("restored");
    expect(sanitizeForTerminal("\x1bcrest")).toBe("rest");
  });

  it("strips a DCS/APC-style block, not just its introducer", () => {
    expect(sanitizeForTerminal("a\x1bP1;2qpayload\x1b\\b")).toBe("ab");
    expect(sanitizeForTerminal("a\x1b_app cmd\x07b")).toBe("ab");
  });

  it("strips a stray C0 control byte and DEL, keeping tab/newline/CR", () => {
    expect(sanitizeForTerminal("a\x00b\x07c\x1fd")).toBe("abcd");
    expect(sanitizeForTerminal("a\tb\nc\rd")).toBe("a\tb\nc\rd");
    expect(sanitizeForTerminal("a\x7fb")).toBe("ab");
  });

  it("neutralises a payload that mixes text and control sequences", () => {
    const dirty = "ok\x1b[2Jthen\x1b[31mred\x1b[0mend";
    expect(sanitizeForTerminal(dirty)).toBe("okthenredend");
  });

  it("rejects a lone ESC rather than passing it through", () => {
    // A trailing ESC with no terminator byte is already a control byte; a
    // sanitizer must not hand it to the terminal.
    expect(sanitizeForTerminal("trailing\x1b")).toBe("trailing");
    expect(sanitizeForTerminal("a\x1bZb")).toBe("ab");
  });

  it("returns an empty string for a non-string input", () => {
    expect(sanitizeForTerminal(null as unknown as string)).toBe("");
    expect(sanitizeForTerminal(undefined as unknown as string)).toBe("");
    expect(sanitizeForTerminal(42 as unknown as string)).toBe("");
    expect(sanitizeForTerminal({} as unknown as string)).toBe("");
  });

  it("renders safe text unchanged once sanitised, for a terminal to display", () => {
    const cleaned = sanitizeForTerminal("plain");
    expect(cleaned).toBe("plain");
  });
});

describe("sanitizeErrorMessage", () => {
  it("returns a non-string input as a string rather than throwing", () => {
    expect(sanitizeErrorMessage(42 as unknown as string)).toBe("42");
    expect(sanitizeErrorMessage(null as unknown as string)).toBe("null");
  });

  it("leaves a relative message untouched", () => {
    // The vendor version ate the '/' of 'src/a.ts' and produced 'srca.ts' — the
    // path pattern must only match at a boundary, not the tail of a relative
    // path.
    expect(sanitizeErrorMessage("failed at src/a.ts")).toBe("failed at src/a.ts");
    expect(sanitizeErrorMessage("at ./src/a.ts")).toBe("at ./src/a.ts");
  });

  it("collapses the working directory prefix to './'", () => {
    const cwd = "/home/user/project";
    expect(sanitizeErrorMessage(`${cwd}/src/a.ts`, cwd)).toBe("./src/a.ts");
  });

  it("tolerates a cwd with and without a trailing slash", () => {
    expect(sanitizeErrorMessage("/home/user/project/src/a.ts", "/home/user/project/")).toBe("./src/a.ts");
  });

  it("reduces an unknown absolute source path to its basename", () => {
    // A message from another tool must not leak the whole machine layout.
    expect(sanitizeErrorMessage("error in /somewhere/deep/module.ts:12")).toBe("error in module.ts:12");
  });

  it("handles the file extensions the project uses", () => {
    for (const ext of ["ts", "js", "tsx", "jsx", "json"]) {
      expect(sanitizeErrorMessage(`x /dir/f.${ext}`)).toBe(`x f.${ext}`);
    }
  });

  it("leaves a path with an unknown extension alone", () => {
    expect(sanitizeErrorMessage("see /etc/hosts")).toBe("see /etc/hosts");
  });

  it("does not mangle a URL, which is not a source path", () => {
    const url = "https://example.com/index.html";
    expect(sanitizeErrorMessage(url)).toBe(url);
  });

  it("is idempotent for an already-sanitised message", () => {
    const once = sanitizeErrorMessage("error in /a/b/c.ts", "/a");
    expect(sanitizeErrorMessage(once, "/a")).toBe(once);
  });
});
// ---------------------------------------------------------------------------
// Shared theme helpers
//
// Ten exported helpers in this module, two of them tested above. The theme
// wrappers are the ones every renderer reaches for, so an uncovered one is a
// colour that silently renders wrong in a domain.
// ---------------------------------------------------------------------------

function stubTheme() {
  const calls: Array<[string, string]> = [];
  const theme = {
    fg: (name: string, message: string) => {
      calls.push([name, message]);
      return `<${name}>${message}</${name}>`;
    },
  };
  return { theme, calls };
}

describe("render-utils theme wrappers", () => {
  it("wraps a message in a Text with the matching colour", async () => {
    const { renderError, renderSuccess, renderMuted, renderAccent, renderWarning } =
      await import("../extensions/utils/render-utils.js");
    const { theme, calls } = stubTheme();

    // Each helper must apply its own colour, not the theme default.
    for (const [fn, colour] of [
      [renderError, "error"],
      [renderSuccess, "success"],
      [renderMuted, "muted"],
      [renderAccent, "accent"],
      [renderWarning, "warning"],
    ] as const) {
      calls.length = 0;
      const text = (fn as any)(theme, "msg");
      expect(calls).toEqual([[colour, "msg"]]);
      expect(text.constructor.name).toBe("Text");
    }
  });

  it("returns the themed string itself for the inline style helpers", async () => {
    const { styleError, styleSuccess, styleMuted, styleAccent, styleWarning, styleText } =
      await import("../extensions/utils/render-utils.js");
    const { theme, calls } = stubTheme();

    for (const [fn, colour] of [
      [styleError, "error"],
      [styleSuccess, "success"],
      [styleMuted, "muted"],
      [styleAccent, "accent"],
      [styleWarning, "warning"],
      [styleText, "text"],
    ] as const) {
      calls.length = 0;
      expect((fn as any)(theme, "x")).toBe(`<${colour}>x</${colour}>`);
    }
  });

  it("passes the message through untouched, so the theme owns the formatting", async () => {
    const { styleError } = await import("../extensions/utils/render-utils.js");
    const { theme, calls } = stubTheme();
    styleError(theme, "");
    expect(calls).toEqual([["error", ""]]);
  });
});
