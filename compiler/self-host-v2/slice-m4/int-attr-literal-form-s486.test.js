// int-attr-literal-form-s486.test.js — lane s486-analyze-folds item 5 (#2227 review LOW-1,
// gap g-boot-int-attr-literal-form-s486).
//
// Since #2227 the lexer's NumberLit payload has its `_` separators removed (`1_000` is the literal
// `1000` after the lexer), so analyze.scrml's integer-attribute readers — `trustedProxiesValue`,
// `chLimit`, `portLiteral` — which check that payload for digits only, accepted `1_0` while they
// refused `0b1` / `0x10` under the same SPEC words. They now read the literal AS WRITTEN: plain
// decimal digits only, a source extent longer than the payload (only a separator makes them differ)
// is refused. SPEC:
//  - §34 E-MW-009: "`<program trusted-proxies=…>` whose value is not a bare integer literal from `0`
//    to `32`"; §40.2 "The value is a bare integer literal from `0` to `32` — `0`, or a decimal with no
//    leading zero";
//  - §38.4.3: "Each attribute takes a bare positive integer literal within its range (`frame-rate=20`)";
//  - §64.9 `serve=`: "integer literal (`serve=7878`, **0–65535** …)".
// On the base every `_` case below compiled clean (the value read as 10 / 1000 / 7878).

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 180000 });

const codes = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml").diags.map((d) => d.code);
const web = (progAttrs, chAttrs = "") =>
  `<program${progAttrs}>\n<channel name="chat"${chAttrs}>\n  let <count:int=0/>\n</channel>\n<p>\${@count}</p>\n</program>\n`;
const MAIN = "    function main(args: string[]) -> number {\n        return 0;\n    }";
const tool = (attrs) => `<program kind="tool"${attrs} lang="js">\n${MAIN}\n</program>\n`;

describe("§40.2 `trusted-proxies=` (E-MW-009): digits as written", () => {
  test("a `_`-separated value is E-MW-009", () => {
    for (const v of ["1_0", "1_2", "3_2"]) expect(codes(web(` trusted-proxies=${v}`))).toContain("E-MW-009");
  });
  test("plain decimal values still compile; a radix literal stays refused", () => {
    for (const v of ["0", "1", "10", "32"]) expect(codes(web(` trusted-proxies=${v}`))).not.toContain("E-MW-009");
    for (const v of ["0b1", "0x10"]) expect(codes(web(` trusted-proxies=${v}`))).toContain("E-MW-009");
  });
});

describe("§38.4.3 channel bounds (E-CHANNEL-LIMIT-INVALID): digits as written", () => {
  test("a `_`-separated bound is refused on `<channel>` and on `<program>`", () => {
    for (const [p, c] of [["", " frame-rate=1_0"], ["", " max-subscribers=1_000"], ["", " frame-burst=1_00"],
                          [" channel-frame-rate=1_000", ""], [" channel-max-frame=65_536", ""]]) {
      expect(codes(web(p, c))).toContain("E-CHANNEL-LIMIT-INVALID");
    }
  });
  test("plain decimal bounds still compile", () => {
    for (const [p, c] of [["", " frame-rate=10"], ["", " max-subscribers=1000"], [" channel-frame-rate=1000", ""], [" channel-max-frame=65536", ""]]) {
      expect(codes(web(p, c))).not.toContain("E-CHANNEL-LIMIT-INVALID");
    }
  });
});

describe("§64.9 `serve=` (E-TOOL-SERVE-PORT-INVALID): digits as written", () => {
  test("a `_`-separated port is E-TOOL-SERVE-PORT-INVALID", () => {
    for (const v of ["7_878", "1_0", "6_5535"]) expect(codes(tool(` serve=${v}`))).toContain("E-TOOL-SERVE-PORT-INVALID");
  });
  test("a plain decimal port reaches the serve-harness refusal, not the port error", () => {
    const c = codes(tool(" serve=7878"));
    expect(c).not.toContain("E-TOOL-SERVE-PORT-INVALID");
    expect(c).toContain("E-BOOTSTRAP-UNSUPPORTED");
  });
});
