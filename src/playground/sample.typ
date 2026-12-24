#import "@preview/fletcher:0.5.8": diagram, edge, node
#import "@preview/lovelace:0.3.0": pseudocode-list

#set page(paper: "a4", margin: 1in, numbering: "1")
#set text(font: "Libertinus Serif", size: 11pt)
#set par(justify: true, leading: 0.65em, spacing: 1.1em)
#set math.equation(numbering: "(1)")

#let accent = rgb("#1D5942")
#let opt = math.op("OPT")

#align(center)[
  #text(size: 1.75em, weight: 700)[The Knapsack Problem]
  #v(2pt)
  #text(style: "italic")[A short tour of what Typst can do]
  #v(4pt)
  #line(length: 28%, stroke: 0.6pt + accent)
]

= Text and equations
You have $n$ items, each with a *weight* $w_i$ and a *value* $v_i$, and a bag that holds a total weight of $W$. Which items are worth the _most_ together?#footnote[This is the 0/1 version: each item is taken whole or left behind.] Let $opt(i, w)$ be the best value using only the first $i$ items and a capacity of $w$. Each item is either skipped or taken:

$ opt(i, w) = cases(
  0 & "if" i = 0,
  opt(i - 1, w) & "if" w_i > w,
  max(opt(i - 1, w), v_i + opt(i - 1, w - w_i)) & "otherwise",
) $ <recurrence>

Click any text or equation to edit it. References such as @recurrence, @choices and @fill keep their numbers up to date, and #link("https://typst.app/docs")[links] work too.

= Diagrams
#figure(
  diagram(
    node-stroke: 0.7pt + accent,
    node-fill: rgb("#f0fdf4"),
    node-corner-radius: 4pt,
    spacing: (22mm, 9mm),
    node((0, 0.5), $opt(i, w)$),
    node((1, 0), $opt(i - 1, w)$),
    node((1, 1), $opt(i - 1, w - w_i)$),
    node((2, 0.5), [Best value]),
    edge((0, 0.5), (1, 0), "->", [skip]),
    edge((0, 0.5), (1, 1), "->", [take], label-side: right),
    edge((1, 0), (2, 0.5), "->"),
    edge((1, 1), (2, 0.5), "->", $+ v_i$, label-side: right),
  ),
  caption: [The two choices for item $i$, drawn with the Fletcher package.],
) <choices>

= Pseudocode
#pseudocode-list(booktabs: true, title: [*Knapsack*$(w, v, W)$])[
  + *for* $c = 0$ *to* $W$ *do* $T[0, c] <- 0$
  + *for* $i = 1$ *to* $n$ *do*
    + *for* $c = 0$ *to* $W$ *do*
      + $T[i, c] <- T[i - 1, c]$
      + *if* $w_i <= c$ *then*
        + $T[i, c] <- max(T[i, c], v_i + T[i - 1, c - w_i])$
  + *return* $T[n, W]$
]

= Code
```python
def knapsack(items, capacity):
    best = [0] * (capacity + 1)
    for weight, value in items:
        for c in range(capacity, weight - 1, -1):
            best[c] = max(best[c], value + best[c - weight])
    return best[capacity]
```

= Tables
#table(
  columns: 3,
  [Approach], [Time], [Always optimal?],
  [Try every subset], [$O(2^n)$], [Yes],
  [Most value per weight first], [$O(n log n)$], [No],
  [Dynamic programming], [$O(n W)$], [Yes],
)

#rect(width: 100%, fill: rgb("#f0fdf4"), stroke: 1pt + accent, inset: 10pt, radius: 5pt)[
  *Takeaway*: dynamic programming solves every subproblem once, which is fast as long as $W$ is small.
]

= Drawing with code
#let items = ((2, 3), (3, 4), (4, 5), (5, 8), (9, 10))
#let best(capacity) = {
  let row = (0,) * (capacity + 1)
  for (weight, value) in items {
    for c in range(capacity, weight - 1, step: -1) {
      row.at(c) = calc.max(row.at(c), value + row.at(c - weight))
    }
  }
  row
}

#figure(
  grid(
    columns: 13,
    column-gutter: 5pt,
    row-gutter: 5pt,
    align: center + bottom,
    ..best(12).map(value => rect(width: 20pt, height: 4pt * value + 1pt, fill: accent.lighten(35%), radius: 2pt)),
    ..range(13).map(c => text(size: 9pt)[#c]),
  ),
  caption: [The best value for each capacity, worked out by Typst itself.],
) <fill>

= Lists
- Lists can be bulleted or numbered, and nested in each other
- Try it yourself:
  + Change a number in `items` and watch the chart follow
  + Add a row to the table
