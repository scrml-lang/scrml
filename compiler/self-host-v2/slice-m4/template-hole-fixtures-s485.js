// template-hole-fixtures-s485.js — the shared probe set of template-hole-inert-s485.test.js (happy-dom) and
// template-hole-inert-chromium-s485.test.js (Chromium, opt-in): every hole kind and position inside an HTML
// `<template>` (lane s485-tplhole-runtime, g-boot-html-template-element-hole-crash-s484), each with the body
// of `#o` it renders — at load and after `#inc`, the same for KINDS: the content is printed and inert.

// The program: `@c` 0, `@s` "a", `@k` .A, `@xs` [1, 2]; `#inc` sets them to 1 / "b" / .B / [1, 2, 3].
export const P = (decls, body) => `<program>
type K:enum = { A, B }
let <c:int=0/>
let <s:string="a"/>
let <k:K=.A/>
<xs:int[free, append]=([1, 2])/>
${decls}
<main id="o">${body}<b id="after">\${@c}</b><button id="inc" onclick={ @c = @c + 1; @s = "b"; @k = .B; @xs.append(3); }>+</button></main>
<p id="z">end</p>
</program>
`;

// `n` serialized, every HTML `<template>`'s content written inline as `[…]` (data-scrml-* attributes left out)
export function ser(n) {
  if (n.nodeType === 3) return n.data;
  if (n.nodeType === 8) return "<!--" + n.data + "-->";
  if (n.nodeType === 11) return [...n.childNodes].map(ser).join("");
  if (n.nodeType !== 1) return "";
  const attrs = [...n.attributes].filter((a) => !a.name.startsWith("data-scrml")).map((a) => ` ${a.name}="${a.value}"`).join("");
  let inner = [...n.childNodes].map(ser).join("");
  if (n.localName === "template" && n.content) inner += "[" + ser(n.content) + "]";
  return `<${n.localName}${attrs}>${inner}</${n.localName}>`;
}
const K = `<kk t:string="c">\n</> renders <i>k</i>`;
// [declarations, the body, the body at load and after #inc (the same: the content is inert)]
export const KINDS = {
  "a `${}`": ["", `<template><span>\${@c}</span></template>`, `<template>[<span><!----></span>]</template>`],
  "`show=`": ["", `<template><span show=(@c == 0)>s</span></template>`, `<template>[<span>s</span>]</template>`],
  "`if=`": ["", `<template><span if=(@c == 0)>y</span><b>z</b></template>`, `<template>[<!--if--><b>z</b>]</template>`],
  "an event": ["", `<template><button onclick={ @c = @c + 1; }>e</button></template>`, `<template>[<button>e</button>]</template>`],
  "`bind:value`": ["", `<template><input bind:value=@s/></template>`, `<template>[<input></input>]</template>`],
  "a bound attribute": ["", `<template><span title=(@s)>t</span></template>`, `<template>[<span>t</span>]</template>`],
  "`class:`": ["", `<template><span class:on=(@c == 1)>t</span></template>`, `<template>[<span>t</span>]</template>`],
  "a use": [K, `<template><kk/></template>`, `<template>[<!--kk-->]</template>`],
  "an `<each>`": ["", `<template><ul><each in=@xs><li>\${@.}</li></each></ul></template>`, `<template>[<ul><!--each--></ul>]</template>`],
  "a `<match>`": ["", `<template><match on=@k><A><b>a</b></><B><b>b</b></></match></template>`, `<template>[<!--if-->]</template>`],
  "a `${ for … lift }`": ["", `<template>\${ for (x of @xs) { lift <b>\${x}</b>; } }</template>`, `<template>[<!--for-->]</template>`],
  "a `<slot/>` (in a declaration's renders)": [`<w t:string="c">\n</> renders <div><template><slot/></template></div>`, `<w><b>\${@c}</b></w>`,
    `<div><template>[<!--slot-->]</template></div><!--w-->`],
  "the §52.8 shape (`<template><ul><each …><li : @.>`)": ["", `<template><ul><each in=@xs><li : @.></each></ul></template>`, `<template>[<ul><!--each--></ul>]</template>`],
};

export const POS = {
  "an `<each>` row": ["", `<each in=@xs><div><template><span>\${@c}</span></template></div></each>`,
    ["<!--row--><div><template>[<span><!----></span>]</template></div><!--/row-->".repeat(2) + "<!--each-->",
      "<!--row--><div><template>[<span><!----></span>]</template></div><!--/row-->".repeat(3) + "<!--each-->"]],
  "an `if=` arm": ["", `<div if=(@c >= 0)><template><span>\${@c}</span></template></div>`,
    ["<div><template>[<span><!----></span>]</template></div><!--if-->", "<div><template>[<span><!----></span>]</template></div><!--if-->"]],
  "a `<match>` arm": ["", `<match on=@k><A><div><template><span>\${@c}</span></template></div></><B><div><template><span>b\${@c}</span></template></div></></match>`,
    ["<div><template>[<span><!----></span>]</template></div><!--if-->", "<div><template>[<span>b<!----></span>]</template></div><!--if-->"]],
  "a `${ for … lift }` row": ["", `\${ for (x of @xs) { lift <div><template><span>\${x}</span></template></div>; } }`,
    ["<div><template>[<span><!----></span>]</template></div>".repeat(2) + "<!--for-->", "<div><template>[<span><!----></span>]</template></div>".repeat(3) + "<!--for-->"]],
  "a declaration's renders (r_decl)": [`<k2 t:string="c">\n</> renders <div><template><span>\${@c}</span></template></div>`, `<k2/>`,
    ["<div><template>[<span><!----></span>]</template></div><!--k2-->", "<div><template>[<span><!----></span>]</template></div><!--k2-->"]],
  "slot content (r_slot)": [`<w2 t:string="c">\n</> renders <div><slot/></div>`, `<w2><template><span>\${@c}</span></template></w2>`,
    ["<div><template>[<span><!----></span>]</template><!--slot--></div><!--w2-->", "<div><template>[<span><!----></span>]</template><!--slot--></div><!--w2-->"]],
  "a nested `<template>`": ["", `<template><div><template><span>\${@c}</span></template></div></template>`,
    ["<template>[<div><template>[<span><!----></span>]</template></div>]</template>", "<template>[<div><template>[<span><!----></span>]</template></div>]</template>"]],
  "an `<each>` row inside a `<template>`, holding a `<template>`": ["", `<template><each in=@xs><div><template><b>\${@.}</b></template></div></each></template>`,
    ["<template>[<!--each-->]</template>", "<template>[<!--each-->]</template>"]],
};
