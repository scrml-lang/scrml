// star-arm-render-s485.test.js — lane s485-star-arm-render: a program field's `<*ph/>` shown inside a
// component's render, whose state arms read and write program state.
// Closes g-boot-star-arm-read-in-render-ill-formed-s483 and g-boot-star-arm-write-in-render-ill-formed-s483.
//
// SPEC §66.6.2: `<*x/>` "resolves lexically to the NEAREST ENCLOSING instance" — for a program field shown from
// `<card>`'s render that is the program (card has no field `ph`), and §66.6.2 rule 1's worked example
// (`<card>` … `renders <span>…<i if=(open)><*ph/></i></span>`, "legal: arm B of the program field `ph` mounts
// `<card/>`") shows a program field's `<*ph/>` inside a declaration's render as a legal program.
//
// Red on base b3b9b79d2: every program below failed Core's check with E-BOOTSTRAP-CORE-ILL-FORMED — "C5: a read
// of <program> goes through Lexical(0), an instance of <card>" (an arm's read) and "C4: the write to <program>.ph
// goes through Lexical(0), an instance of <card>" (an arm's write). lower.scrml `stateView` lowered the arm bodies
// in the SITE's context, where `.Lexical(0)` is `<card>`; analyze resolved them where the field is DECLARED, where
// `.Lexical(0)` is the program. Now the arm bodies are lowered with `.Lexical(0)` meaning the field's owner as the
// Star reaches it (`.Shared(program)` from a component's render).

import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { loadM2, frontEnd } from "./harness.js";
import { loadProgram, click, expectNoPageErrors, warmLoadProgram, instancesOf } from "../slice-m1/load-program.js";

let mods;
beforeAll(() => { ({ mods } = loadM2()); warmLoadProgram(); }, { timeout: 300000 });
afterEach(() => expectNoPageErrors());

const fe = (src) => frontEnd(mods, [{ path: "app.scrml", src }], "app.scrml");
const errs = (r) => r.diags.filter((d) => d.severity === "Error");
const txt = (sel) => (document.querySelector(sel)?.textContent ?? "<none>").replace(/\s+/g, "").trim();
const all = (sel) => [...document.querySelectorAll(sel)];
let k = 0;

const PH = "${ type Ph:enum = { A, B } }";
const CARD = `<card t:string="c"> </> renders <span class="c"><*ph/></span>`;
const BACK = `<i class="y">y</i><button class="back" onclick=(@ph = .A)>back</button>`;
const prog = (decls, armA, armB, main) => `<program>
${PH}
let <x:boolean=true/>
${decls}
<ph:Ph=.A single>
  <A rule=.B>${armA}</>
  <B rule=.A>${armB}</>
</>
${main}
</program>
`;

// the Core check (the printer's precondition) is clean, and the program loads
async function run(src) {
  const r = fe(src);
  expect(errs(r).map((d) => `${d.code}: ${d.message}`)).toEqual([]);
  expect(r.core).toBeDefined();
  expect(mods.check.checkCore(r.core)).toEqual([]);
  return loadProgram(r.core, "s485-star-arm-" + k++);
}

describe("an arm READS program state (g-boot-star-arm-read-in-render-ill-formed-s483)", () => {
  test("r5: `<b if=(@x)>` in the arm", async () => {
    await run(prog(CARD, `<b class="o" if=(@x)>x</b>`, BACK, `<main><card/></main>`));
    expect(txt("main")).toBe("x");
  }, 120000);

  test("r6: a use-site value `<leaf a=(@x)/>` in the arm", async () => {
    await run(prog(`<leaf a:boolean> </> renders <em id="lf">\${a ? "L1" : "L0"}</em>\n${CARD}`, `<leaf a=(@x)/>`, BACK, `<main><card/></main>`));
    expect(txt("#lf")).toBe("L1");
  }, 120000);

  test("r7: `${@x}` in the arm", async () => {
    await run(prog(CARD, `<b class="o">\${@x}</b>`, BACK, `<main><card/></main>`));
    expect(txt(".o")).toBe("true");
  }, 120000);

  test("r9: `${@ph}` — the arm reads its own field", async () => {
    await run(prog(CARD, `<b class="o">\${@ph}</b>`, BACK, `<main><card/></main>`));
    expect(txt(".o")).toBe("A");
  }, 120000);
});

describe("an arm WRITES program state (g-boot-star-arm-write-in-render-ill-formed-s483)", () => {
  test("w1: `onclick=(@ph = .B)` in the arm switches the arm; the other arm's write switches it back", async () => {
    await run(prog(CARD, `<b class="o">x</b><button id="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><card/></main>`));
    expect(txt("main")).toBe("xgo");
    click(document.querySelector("#go"));
    expect(txt("main")).toBe("yback");
    click(document.querySelector(".back"));
    expect(txt("main")).toBe("xgo");
  }, 120000);

  test("w3: three cards show the ONE program field — a click in one switches all three", async () => {
    const { rt } = await run(prog(CARD, `<b class="o">\${@x}</b><button class="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><card/><card/><card/></main>`));
    expect(instancesOf(rt, "card").length).toBe(3);
    expect(all(".o").map((e) => e.textContent)).toEqual(["true", "true", "true"]);
    click(all(".go")[1]);
    expect(all(".o").length).toBe(0);
    expect(all(".y").map((e) => e.textContent)).toEqual(["y", "y", "y"]);
  }, 120000);

  test("tog: the arm writes another program cell (`@x = !@x`) — every card's `if=(@x)` follows", async () => {
    await run(prog(CARD, `<b class="o" if=(@x)>x</b><button class="go" onclick=(@x = !@x)>go</button>`, BACK, `<main><card/><card/></main>`));
    expect(all(".o").length).toBe(2);
    click(all(".go")[0]);
    expect(all(".o").length).toBe(0);
    click(all(".go")[1]);
    expect(all(".o").length).toBe(2);
  }, 120000);
});

describe("other places a component's render reaches the program field from", () => {
  test("nest: through a chain of components (`<outer>` renders `<inner/>`, which shows `<*ph/>`)", async () => {
    await run(prog(`<inner t:string="i"> </> renders <u><*ph/></u>\n<outer t:string="o"> </> renders <p><inner/></p>`,
      `<b class="o" if=(@x)>x</b><button class="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><outer/><outer/></main>`));
    expect(txt("main")).toBe("xgoxgo");
    click(all(".go")[0]);
    expect(txt("main")).toBe("ybackyback");
  }, 120000);

  test("mixed: the program's own `<*ph/>` and a card's, side by side", async () => {
    await run(prog(CARD, `<b class="o">\${@x}</b><button class="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><*ph/><card/></main>`));
    expect(txt("main")).toBe("truegotruego");
    click(all(".go")[1]);
    expect(txt("main")).toBe("ybackyback");
  }, 120000);

  test("shared: through the shared instance `<*card/>` and a new `<card/>`", async () => {
    await run(prog(CARD, `<b class="o">\${@x}</b><button class="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><*card/><card/></main>`));
    expect(txt("main")).toBe("truegotruego");
    click(all(".go")[0]);
    expect(txt("main")).toBe("ybackyback");
  }, 120000);

  test("cyc: a star cycle ended by a new instance's own state (§66.6.2 rule 1's legal example)", async () => {
    await run(prog(`<card t:string="c">
  let <open:boolean=false/>
</> renders <span class="c"><button class="op" onclick=(@card.open = true)>open</button><i if=(open)><*ph/></i></span>`,
      `<b class="o">\${@x}</b><button id="go" onclick=(@ph = .B)>go</button>`,
      `<card/><button class="back" onclick=(@ph = .A)>back</button>`, `<main><*ph/><card/></main>`));
    expect(txt("main")).toBe("truegoopen");
    click(all(".op")[0]);
    expect(txt("main")).toBe("truegoopentruego");
    click(document.querySelector("#go"));
    // the opened card shows `<*ph/>` too: its B arm mounts a new (closed) card
    expect(txt("main")).toBe("openbackopenopenback");
  }, 120000);

  test("unchanged: the slot form `<main><card><*ph/></card></main>` still compiles and switches", async () => {
    await run(prog(`<card t:string="c"> </> renders <span class="c"><slot/></span>`,
      `<b class="o" if=(@x)>x</b><button id="go" onclick=(@ph = .B)>go</button>`, BACK, `<main><card><*ph/></card></main>`));
    expect(txt("main")).toBe("xgo");
    click(document.querySelector("#go"));
    expect(txt("main")).toBe("yback");
  }, 120000);
});

// Nesting: a program arm shows another program field, and a component's own field's arm shows a program field.
// `nestedstar` is the only shape that kills the mutant `const owner = v.inst` (dropping `instOf(c, v.inst)`) in
// lower.scrml `stateView`: the inner `<*qh/>`'s `.Lexical(0)` must go through the outer arm's `subst` (review r1 LOW-1).
const PHQ = `<ph:Ph=.A single>
  <A rule=.B><b>A\${@x}</b><button class="go" onclick=(@ph = .B)>go</button></>
  <B rule=.A><i>B</i><button class="back" onclick=(@ph = .A)>back</button></>
</>`;
const csCard = (armC, render) => `<card t:string="c">
  <cs:Cs=.C>
    <C rule=.D><b>\${t}C</b>${armC}<button class="cgo" onclick=(@card.cs = .D)>cgo</button></>
    <D rule=.C><i>\${t}D</i><button class="cback" onclick=(@card.cs = .C)>cback</button></>
  </>
</> renders <span class="c">${render}</span>`;
const csProg = (card, main) => `<program>
${PH}
\${ type Cs:enum = { C, D } }
let <x:boolean=true/>
${card}
${PHQ}
${main}
</program>
`;

describe("nesting a program field and another field's arm", () => {
  test("nestedstar: a program arm shows another program field `<*qh/>`, from inside `<card>`'s render", async () => {
    await run(`<program>
${PH}
\${ type Qh:enum = { P, Q } }
let <x:boolean=true/>
<qh:Qh=.P single>
  <P rule=.Q><em>P\${@x}</em><button class="qgo" onclick=(@qh = .Q)>qgo</button></>
  <Q rule=.P><em>Q</em><button class="qback" onclick=(@qh = .P)>qback</button></>
</>
<card t:string="c"> </> renders <span class="c">\${t}<*ph/></span>
<ph:Ph=.A single>
  <A rule=.B><b>A</b><*qh/><button class="go" onclick=(@ph = .B)>go</button></>
  <B rule=.A><i>B</i><button class="back" onclick=(@ph = .A)>back</button></>
</>
<main><card t="1"/><card t="2"/></main>
</program>
`);
    expect(txt("main")).toBe("1APtrueqgogo2APtrueqgogo");
    click(all(".qgo")[1]);
    expect(txt("main")).toBe("1AQqbackgo2AQqbackgo");
    click(all(".go")[0]);
    expect(txt("main")).toBe("1Bback2Bback");
    click(all(".back")[1]);
    expect(txt("main")).toBe("1AQqbackgo2AQqbackgo");
  }, 120000);

  test("cardarmph: the card's own field's arm holds `<*ph/>` — card state per instance, `ph` shared", async () => {
    await run(csProg(csCard("<*ph/>", "<*cs/>"), `<main><card t="1"/><card t="2"/></main>`));
    expect(txt("main")).toBe("1CAtruegocgo2CAtruegocgo");
    click(all(".go")[1]);
    expect(txt("main")).toBe("1CBbackcgo2CBbackcgo");
    click(all(".cgo")[0]);
    expect(txt("main")).toBe("1Dcback2CBbackcgo");
    click(all(".back")[0]);
    expect(txt("main")).toBe("1Dcback2CAtruegocgo");
  }, 120000);

  test("sharedcs: `<*card/><*card/><card/>` with the card's own `cs` and `<*ph/>` — the shared refs move together", async () => {
    await run(csProg(csCard("", "<*cs/><*ph/>"), `<main><*card/><*card/><card t="n"/></main>`));
    expect(txt("main")).toBe("cCcgoAtruegocCcgoAtruegonCcgoAtruego");
    click(all(".cgo")[0]);
    expect(txt("main")).toBe("cDcbackAtruegocDcbackAtruegonCcgoAtruego");
    click(all(".go")[2]);
    expect(txt("main")).toBe("cDcbackBbackcDcbackBbacknCcgoBback");
    click(all(".cback")[1]);
    expect(txt("main")).toBe("cCcgoBbackcCcgoBbacknCcgoBback");
  }, 120000);
});
