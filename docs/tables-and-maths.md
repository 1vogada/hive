# Tables and maths

In the message box: **^ → Σ**, then Table… or Formula…, or type `/table 3x4` (columns x rows) or `/maths`. Both windows put
text in your message, so you can also type it yourself.

## Tables

```
| Name | Score |
|------|------:|
| Ann  |    12 |
```

A line of dashes under the headings makes it a table. `:--` left, `:-:` middle, `--:` right. A cell can hold anything a line
can (bold, links, `code`, maths); `\|` is a | inside a cell. In the Table window you can paste cells from a spreadsheet, and
columns of numbers line up on the right by themselves. Up to 20 columns and 200 rows; a wide one scrolls sideways.

## Maths

`$x^2$` inside a line, `$$\frac{a}{b}$$` on its own line and larger, or a block that starts with three backticks and `math`.
It is written the TeX way: fractions, roots, powers, sums and integrals with limits, matrices, cases, aligned equations,
Greek letters, `\mathbb`, `\text`, accents, arrows. Hover shows the source. What Hive doesn't know shows in red as typed.

`$5 and $6` stays money: between single dollar signs there has to be something only maths has (`^ _ \ = + <`), or one letter.

Your browser draws it itself (MathML), nothing is loaded from anywhere. Big brackets need a maths font: Windows, macOS and iOS
have one, some Android phones and Linux systems draw them small.

Code: `src/render/tables.js`, `src/render/tex.js` (reads TeX into a fixed set of elements and text, with limits on length,
depth and size), `src/features/table-maths.js` (the windows).
