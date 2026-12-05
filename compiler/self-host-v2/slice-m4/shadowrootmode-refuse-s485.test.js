// shadowrootmode-refuse-s485.test.js — lane s485-shadowroot-refuse (g-boot-template-shadowrootmode-page-dead-s485;
// SPEC §24.6 "Declarative shadow roots (INTERIM)"; ruling:user-voice-scrml.md-S485-shadowrootmode-refuse).
//
// An HTML `<template>` with a `shadowrootmode` attribute can be a declarative shadow root: where Chromium's HTML
// parser honours it (a static `open` / `closed`, exact after ASCII case-folding, on a parent that can host a
// shadow root) it attaches the content to the parent as a shadow root instead of building the element — inside a
// `<template>`'s content too — so the page's compiled template no longer has the compiled shape and the page is
// never mounted (§24.5 item 3). It compiled with exit 0 and the page loaded blank. It is now refused at compile
// time, E-HTML-DECLARATIVE-SHADOW-ROOT (INTERIM: the capable form is declarative shadow DOM specified in scrml,
// its own design item), whether or not the parser would attach it (pa-ruled:S485-shadowroot-refuse-broad): any
// value, any case of the element or attribute name, bound or static, any parent, in every position the walk
// judges an HTML `<template>` in. A `template` in SVG / MathML (a foreign element), the legacy `shadowroot` attribute
// (Chromium 148 does not honour it), `shadowrootmode` on another element, and a plain `<template>` compile.

import { describe, test, expect, beforeAll } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { P } from "./template-hole-fixtures-s485.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); }, { timeout: 120000 });

const CODE = "E-HTML-DECLARATIVE-SHADOW-ROOT";
const run = (decls, body) => frontEnd(mods, [{ path: "c.scrml", src: P(decls, body) }]);
// the diagnostics other than the fixture's unread cells (E-DG-002, a warning)
const diags = (decls, body) => run(decls, body).diags.filter((d) => d.code !== "E-DG-002");

const T = `<template shadowrootmode="open"><b>x</b></template>`;
const W = `<w t:string="c">\n</> renders <div><slot/></div>`;
const K2 = `<k2 t:string="c">\n</> renders <div>${T}</div>`;

describe("refused — any value, any case, bound or static", () => {
  const CASES = {
    "open": `<div>${T}<i>\${@c}</i></div>`,
    "closed": `<div><template shadowrootmode="closed"><b>x</b></template></div>`,
    "upper-case name": `<div><template SHADOWROOTMODE="open"><b>x</b></template></div>`,
    "mixed-case name and value": `<div><template shadowRootMode="Open"><b>x</b></template></div>`,
    "upper-case tag name": `<div><TEMPLATE shadowrootmode="open"><b>x</b></TEMPLATE></div>`,
    "a padded value (an ordinary template in Chromium; refused anyway)": `<div><template shadowrootmode="open "><b>x</b></template></div>`,
    "a parent that cannot host a shadow root (`<li>`; refused anyway)": `<ul><li><template shadowrootmode="open"><b>x</b></template></li></ul>`,
    "a parent that cannot host a shadow root (`<a>`; refused anyway)": `<a href="/x"><template shadowrootmode="open"><b>x</b></template></a>`,
    "an unknown value": `<div><template shadowrootmode="foo"><b>x</b></template></div>`,
    "an empty value": `<div><template shadowrootmode=""><b>x</b></template></div>`,
    "valueless": `<div><template shadowrootmode><b>x</b></template></div>`,
    "with its own if=": `<div><template shadowrootmode="open" if=(@c >= 0)><b>x</b></template></div>`,
    "a hole in the shadow content": `<div><template shadowrootmode="open"><b>\${@c}</b></template></div>`,
  };
  for (const [name, body] of Object.entries(CASES)) {
    test(name, () => {
      expect(diags("", body).map((d) => d.code)).toEqual([CODE]);
    });
  }
  test("bound `=@m` and `=(@m)`", () => {
    const M = `let <m:string="open"/>`;
    expect(diags(M, `<div><template shadowrootmode=@m><b>x</b></template></div>`).map((d) => d.code)).toEqual([CODE]);
    expect(diags(M, `<div><template shadowrootmode=(@m)><b>x</b></template></div>`).map((d) => d.code)).toEqual([CODE]);
  });
  test("the message names the element, the attribute as written, and the INTERIM reason", () => {
    const [d] = diags("", `<div><template shadowRootMode="open"><b>x</b></template></div>`);
    expect(d.message).toContain("`<template shadowRootMode>` is a declarative shadow root, which scrml does not specify yet (INTERIM, SPEC §24.6)");
    expect(d.message).toContain("whether or not the HTML parser would attach one");
    expect(d.message).toContain("a static value `open` or `closed`, in any letter case, on a parent that can host a shadow root");
    expect(d.message).toContain("otherwise it is an ordinary `<template>`");
    expect(d.message).toContain("leave out `shadowRootMode`");
    expect(d.severity).toBe("Error");
  });
  test("the message names the tag as written", () => {
    const [d] = diags("", `<div><TEMPLATE shadowrootmode="open"><b>x</b></TEMPLATE></div>`);
    expect(d.message).toContain("`<TEMPLATE shadowrootmode>` is a declarative shadow root");
  });
});

describe("refused in every position", () => {
  const POS = {
    "an `<each>` row": ["", `<each in=@xs><div>${T}</div></each>`],
    "an `if=` arm": ["", `<div if=(@c >= 0)>${T}</div>`],
    "a `<match>` arm": ["", `<match on=@k><A><div>${T}</div></><B><b>b</b></></match>`],
    "a `${ for … lift }` row": ["", `\${ for (x of @xs) { lift <div>${T}</div>; } }`],
    "a declaration's renders": [K2, `<k2/>`],
    "a declaration's renders, used twice (one report)": [K2, `<k2/><k2/>`],
    "slot content": [W, `<w>${T}</w>`],
    "inside another `<template>`'s content": ["", `<template><div>${T}</div></template>`],
    "inside `foreignObject`": ["", `<svg><foreignObject><div>${T}</div></foreignObject></svg>`],
    "inside an HTML-encoded `annotation-xml`": ["", `<math><annotation-xml encoding="text/html"><div>${T}</div></annotation-xml></math>`],
    "inside `<mtext>`": ["", `<math><mtext>${T}</mtext></math>`],
    "inside an `annotation-xml` with a bound `encoding`": [`let <e:string="text/html"/>`, `<math><annotation-xml encoding=@e><template shadowrootmode="open">x</template></annotation-xml></math>`],
  };
  for (const [name, [decls, body]] of Object.entries(POS)) {
    test(name, () => {
      expect(diags(decls, body).map((d) => d.code)).toEqual([CODE]);
    });
  }
  test("a bound-`encoding` `annotation-xml`: judged in its HTML position, and the position is named", () => {
    const [d] = diags(`let <e:string="text/html"/>`, `<math><annotation-xml encoding=(@e)><template shadowrootmode="open">x</template></annotation-xml></math>`);
    expect(d.code).toBe(CODE);
    expect(d.message).toContain("in the HTML position of `<annotation-xml>`");
  });
  test("the gap's probes (dsd, dsdstatic) are refused", () => {
    const probe = (inner) => `<program>
let <c:int=0/>
let <s:string="a"/>
<main id="o"><div>${inner}<i>\${@c}</i></div><i>\${@s}</i><b id="after">\${@c}</b><button id="inc" onclick={ @c = @c + 1; @s = "b"; }>+</button></main>
</program>
`;
    for (const inner of [`<template shadowrootmode="open"><b>\${@c}</b></template>`, `<template shadowrootmode="open"><b>x</b></template>`]) {
      const r = frontEnd(mods, [{ path: "c.scrml", src: probe(inner) }]);
      expect(r.diags.map((d) => d.code)).toEqual([CODE]);
    }
  });
});

describe("not refused", () => {
  const OK = {
    "a `template` in SVG": `<svg><template shadowrootmode="open"><g/></template></svg>`,
    "a `template` in MathML": `<math><mrow><template shadowrootmode="open"><mi>a</mi></template></mrow></math>`,
    "the legacy `shadowroot` attribute": `<div><template shadowroot="open"><b>x</b></template></div>`,
    "`shadowrootmode` on another element": `<div shadowrootmode="open"><b>x</b></div>`,
    "a plain `<template>`": `<div><template><b>x</b></template></div>`,
  };
  for (const [name, body] of Object.entries(OK)) {
    test(name, () => {
      expect(diags("", body)).toEqual([]);
    });
  }
});
