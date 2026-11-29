/**
 * `normalizeTerminalKey` Tests
 *
 * This is a gap-closure port. The keybinding extension let a user bind
 * `ctrl+r`, `alt+s`, `f5` or `left` in `config.json`, but its input handler
 * only understood single bytes — so the richer bindings were *accepted* and
 * then never matched, because a terminal sends them as escape sequences rather
 * than the characters the config spells.
 *
 * The tests pin the protocol, not just the function: the modifier bitmask, the
 * SS3 and CSI families, the tilde-numbered function keys, and the escape byte
 * that must be swallowed rather than acted on. A wrong bit in that mask is a
 * binding that matches a *different* combination, which is worse than no match.
 */

import { describe, expect, it } from "vitest";

import { normalizeTerminalKey } from "../extensions/keybinding/keybinding-extension.js";

const ESC = "\x1b";

describe("single-byte keys", () => {
  it("maps ctrl+1..26 onto the ASCII letters", () => {
    // ctrl+a is a 0x01 byte, not an escape sequence.
    expect(normalizeTerminalKey("\x01")).toBe("ctrl+a");
    expect(normalizeTerminalKey("\x02")).toBe("ctrl+b");
    expect(normalizeTerminalKey("\x1a")).toBe("ctrl+z");
  });

  it("lower-cases a printable character", () => {
    expect(normalizeTerminalKey("a")).toBe("a");
    expect(normalizeTerminalKey("T")).toBe("t");
  });

  it("swallows the escape byte rather than acting on it", () => {
    // Escape is the introducer of a sequence; treating it as a key would let a
    // user bind the key that every escape sequence starts with.
    expect(normalizeTerminalKey("\x1b")).toBeNull();
  });
});

describe("SS3 function keys", () => {
  it("maps F1-F4", () => {
    expect(normalizeTerminalKey(`${ESC}OP`)).toBe("f1");
    expect(normalizeTerminalKey(`${ESC}OQ`)).toBe("f2");
    expect(normalizeTerminalKey(`${ESC}OR`)).toBe("f3");
    expect(normalizeTerminalKey(`${ESC}OS`)).toBe("f4");
  });

  it("ignores an SS3 sequence that is not a function key", () => {
    expect(normalizeTerminalKey(`${ESC}OZ`)).toBeNull();
  });
});

describe("CSI arrows", () => {
  it("maps the four arrows", () => {
    expect(normalizeTerminalKey(`${ESC}[A`)).toBe("up");
    expect(normalizeTerminalKey(`${ESC}[B`)).toBe("down");
    expect(normalizeTerminalKey(`${ESC}[C`)).toBe("right");
    expect(normalizeTerminalKey(`${ESC}[D`)).toBe("left");
  });

  it("maps home and end", () => {
    expect(normalizeTerminalKey(`${ESC}[H`)).toBe("home");
    expect(normalizeTerminalKey(`${ESC}[F`)).toBe("end");
  });
});

describe("CSI modifiers", () => {
  it("decodes the modifier bitmask", () => {
    // m = n - 1; 4 = ctrl, 2 = alt, 1 = shift. So n=2 is shift alone, n=4 is
    // alt+shift (bits 2|1), and n=8 is all three. Verified against the same
    // arithmetic in the vendor original before being written down here.
    expect(normalizeTerminalKey(`${ESC}[1;2A`)).toBe("shift+up");
    expect(normalizeTerminalKey(`${ESC}[1;3A`)).toBe("alt+up");
    expect(normalizeTerminalKey(`${ESC}[1;4A`)).toBe("alt+shift+up");
    expect(normalizeTerminalKey(`${ESC}[1;5A`)).toBe("ctrl+up");
  });

  it("orders the modifiers ctrl, alt, shift", () => {
    // The bitmask is decoded in a fixed order, so the same combination always
    // spells the same string and a binding can match it deterministically.
    expect(normalizeTerminalKey(`${ESC}[1;8A`)).toBe("ctrl+alt+shift+up");
  });

  it("treats an unparseable modifier as no modifier", () => {
    expect(normalizeTerminalKey(`${ESC}[1;x5A`)).toBeNull();
  });
});

describe("CSI tilde-numbered function keys", () => {
  it("maps F5 through F12", () => {
    expect(normalizeTerminalKey(`${ESC}[15~`)).toBe("f5");
    expect(normalizeTerminalKey(`${ESC}[17~`)).toBe("f6");
    expect(normalizeTerminalKey(`${ESC}[18~`)).toBe("f7");
    expect(normalizeTerminalKey(`${ESC}[19~`)).toBe("f8");
    expect(normalizeTerminalKey(`${ESC}[20~`)).toBe("f9");
    expect(normalizeTerminalKey(`${ESC}[21~`)).toBe("f10");
    expect(normalizeTerminalKey(`${ESC}[23~`)).toBe("f11");
    expect(normalizeTerminalKey(`${ESC}[24~`)).toBe("f12");
  });

  it("carries a modifier onto a function key", () => {
    expect(normalizeTerminalKey(`${ESC}[15;5~`)).toBe("ctrl+f5");
  });

  it("returns null for a tilde number that names no key", () => {
    // Numbers such as insert/delete are deliberately not mapped by this module.
    expect(normalizeTerminalKey(`${ESC}[2~`)).toBeNull();
    expect(normalizeTerminalKey(`${ESC}[99~`)).toBeNull();
  });
});

describe("sequences that carry no key", () => {
  it("returns null for a multi-byte sequence not starting with escape", () => {
    // A bracketed-paste chunk, or a dropped byte, must not be read as a key.
    expect(normalizeTerminalKey("[A")).toBeNull();
    expect(normalizeTerminalKey("OP")).toBeNull();
    expect(normalizeTerminalKey("abc")).toBeNull();
  });

  it("returns null for a CSI sequence it does not know", () => {
    expect(normalizeTerminalKey(`${ESC}[1;2Z`)).toBeNull();
    expect(normalizeTerminalKey(`${ESC}[`)).toBeNull();
    expect(normalizeTerminalKey(`${ESC}]8;3;https://example.com\\`)).toBeNull();
  });
});

describe("the round-trip a binding performs", () => {
  it("produces the same string the config spells after lower-casing", () => {
    // This is the property the extension depends on: normalize the key, then
    // look it up in a map built from the user's lower-cased config.
    const keyToCmd = new Map<string, string>([
      ["up", "scroll-up"],
      ["ctrl+up", "para-up"],
      ["f5", "refresh"],
      ["ctrl+r", "tree"],
    ]);
    for (const [sequence, command] of [
      [`${ESC}[A`, "scroll-up"],
      [`${ESC}[1;5A`, "para-up"],
      [`${ESC}[15~`, "refresh"],
      ["\x12", "tree"],
    ] as const) {
      expect(keyToCmd.get(normalizeTerminalKey(sequence) ?? "")).toBe(command);
    }
  });

  it("leaves a key with no binding unclaimed rather than mismatching it", () => {
    const keyToCmd = new Map<string, string>([["f5", "refresh"]]);
    expect(keyToCmd.get(normalizeTerminalKey(`${ESC}[1;2A`) ?? "")).toBeUndefined();
  });
});