# Tables and maths

In the message box: **^ → Σ**, then Table… or Formula…, or type `/table 3x4` (columns x rows) or `/maths`. Both windows put
text in your message, so you can also type it yourself. With the caret in a table or a formula in your message (or right behind
it), the Σ menu starts with **Change this table…** or **Change this formula…**: the same window with that one in it.

## Tables

```
| Name | Score |
|------|------:|
| Ann  |    12 |
```

A line of dashes under the headings makes it a table. `:--` left, `:-:` middle, `--:` right. A cell can hold anything a line
can (bold, links, `code`, maths); `\|` is a | inside a cell. Up to 20 columns and 200 rows; a wide one scrolls sideways.

**The Table window.** Type in the cells: Tab goes on, Enter goes down (in the last row it adds one), the arrows move. The **+**
at the right and below add a column and a row. **⋯** over a column: how it lines up, insert, move, delete; **⋯** beside a row:
the same without lining up (by keyboard: ↑ from a heading, ← from the first cell of a row). What you delete with words in it can
be taken back with Undo. Pasted cells from a spreadsheet, or a table from a message, fill the cells from there on and the table
grows with them, up to 20 columns and 60 rows. Columns of numbers line up on the right by themselves. Under it you see how it
will look; empty rows at the end stay out.

## Maths

`$x^2$` inside a line, `$$\frac{a}{b}$$` on its own line and larger, or a block that starts with three backticks and `math`.
It is written the TeX way: fractions, roots, powers, sums and integrals with limits, matrices, cases, aligned equations,
Greek letters, `\mathbb`, `\text`, accents, arrows. Hover shows the source. What Hive doesn't know shows in red as typed.

**The Formula window.** The parts are in tabs (Basics, Examples, Greek, Signs, Calculus, Matrices, Accents). A part goes in where
the caret is; what is marked in the box goes inside it, and the next place to fill in is marked, so you can type straight on.
**Where it goes**: on its own line or in the text. Longer than 280 characters, or with a $ in it, it always gets a line of its own.
What Hive doesn't know is said under it.

`$5 and $6` stays money: between single dollar signs there has to be something only maths has (`^ _ \ = + <`), or one letter.

Your browser draws it itself (MathML), nothing is loaded from anywhere. Big brackets need a maths font: Windows, macOS and iOS
have one, some Android phones and Linux systems draw them small.

Code: `src/render/tables.js`, `src/render/tex.js` (reads TeX into a fixed set of elements and text, with limits on length,
depth and size), `src/features/table-maths.js` (the windows).
