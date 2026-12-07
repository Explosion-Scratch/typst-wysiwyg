#set page(paper: "a4", margin: 1in)
#set text(font: "Libertinus Serif", size: 11pt)
#set par(justify: true, leading: 0.65em, spacing: 1.1em)

#let author = "Jane Doe"
#let col = rgb("#1D5942")
#let optv(value) = $"OPT"_V (#value)$

#align(center)[
  #block(text(weight: 700, 1.75em, "Design & Analysis of Algorithms"))
  #v(4pt)
  #text(size: 10.5pt, style: "italic")[#author — Dynamic Programming & State Transitions]
  #v(6pt)
  #line(length: 28%, stroke: 0.6pt + col)
]

= Recurrence Relations & Optimal Substructure
We analyze the recurrence for value-indexed dynamic programming where inline equations such as $optv(1) = v_1$ and $s / v = (L - V) / V$ typeset alongside display blocks:

$ "OPT"(i, w) = max("OPT"(i - 1, w), v_i + "OPT"(i - 1, w - w_i)) $

== Divide-and-Conquer Pseudocode
+ $"OPT"(i, w)$:
  + if $i = 0$ or $w = 0$: return $0$
  + skip item $i$: candidate $A = "OPT"(i - 1, w)$
  + take item $i$: candidate $B = v_i + "OPT"(i - 1, w - w_i)$
  + return $max(A, B)$

== State Transition Graph
#align(center)[
  #grid(
    columns: (1fr, auto, 1fr),
    rows: (auto, auto, auto),
    align: center,
    inset: 8pt,
    [Start], [→], [$i - 1$],
    [↓], [$i, w$], [→],
    [$w_i$], [←], [Skip / Take],
  )
]

== Summary Comparison Table
#table(
  columns: 3,
  [Algorithm], [Recurrence], [Time Bound],
  [Divide & Conquer], [$T(n) = 2 T(n / 2) + O(n)$], [$O(n log n)$],
  [Knapsack DP], [$optv(1) = v_1$], [$O(n W)$],
)

#rect(fill: rgb("#f0fdf4"), stroke: 1pt + col, inset: 10pt, radius: 5pt)[
  *Summary*: Optimal substructure holds across both divide-and-conquer and value-indexed formulations.
]