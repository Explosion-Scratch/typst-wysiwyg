Don't display parameters to chips (e.g. text(weight: 700, ...) until we click into the chip, just display the func name, then allow click into the chip. Be careful of layout shift when we select, don't expand when we've selected, only expand when cursor is actively inside. Also support option + arrow keys / option + shift + arrow keys to select word, move by word, command + arrow keys / shift + arrows to move by line, and make sure up / down works inside a wrapped line properly (it doesn't), also auto close equation dollar signs when I start them. Render images correctly based on where they are in Typst. Render everything with Typst itself so that layout is exactly typst layout.The intermediate typst can insert things that shfit layout like chips. Also thumbnails are scaled wrong, and outline pages don't take up the full panel width as they should. Clicking should always work properly, sometimes when I click near the end of a line it doesn't proeprly move the cursor to the end of the line (this is after a wrapping text line). Make menu items like bullet points properly toggleable, and add more menu items that are standard, e.g. jutsify (support sub menu items for this and other things as well). Support hovering over different menu sections to view their sub items (Insert, edit, file). Don't display typst WASM compile time, just show a loading if it's longer than 50ms (just svg spinner). Sometimes delete hangs for some reason and I'm unsure why. Repeated delete. Export shoudl just be an icon and each menu item should be more concise, e.g. just "PDF" instead of "Open compiled PDF in New Tab". Additionally, block equations aren't rendering properly, make sure that they're rendered properly and wrapped into block. Layout should be the exact same as real Typst, because everything's rendered with real typst. Support pressing up / right / left to go to teh start / end of a selection properly when we've selected. Also typing code blocks doesn't work properly, and I can't do procedural things like `#let double-space = true` ten `#set par(spacing: ... if double space)` and have it apply. Double clicking inside a code block collapses it, when it should select a word in the code block. Render all with typst. Also remove builtin preamble, pseudocode list is a library function, comment is a custom function we define. Remove all junk preamble and make a nice document demoing various capabilities as default. Ensure all filesystem access is properly configured, never use emoji, use real icons for files and the like. Also ensure auto pagebreaks happen correctly where typst breaks the page. Don't show all the packages in universe by default just show results on search. Also properly parse code, e.g:

```
#layout(size => {
  let body = diagram(
    edge-stroke: 1pt,
    node-stroke: 1pt,
    node-corner-radius: 5pt,
    edge-corner-radius: 8pt,
    mark-scale: 80%,
    spacing: 28pt,
    node((0, -1), [3], shape: circle, name: <n3>),
    node((0, 0), [5], shape: circle, name: <n5>),
    node((0, 1), [7], shape: circle, name: <n7>),
    node((1.5, 0), [1], shape: circle, name: <n1>),
    node((3, 0), [2], shape: circle, name: <n2>),
    node((4.5, -1), [4], shape: circle, name: <n4>),
    node((4.5, 1), [6], shape: circle, name: <n6>),
    edge(<n3>, <n1>, "->", bend: -20deg),
    edge(<n5>, <n1>, "->"),
    edge(<n7>, <n1>, "->", bend: 20deg),
    edge(<n1>, <n2>, "->"),
    edge(<n2>, <n1>, "->", bend: 35deg),
    edge(<n4>, <n2>, "->", bend: 20deg),
    edge(<n6>, <n2>, "->", bend: -20deg),
  )
  let m = measure(body)
  let factor = if m.width > size.width { size.width / m.width * 100% } else { 100% }
  scale(x: factor, y: factor, reflow: true, body)
})

```

for instance, and don't always render as text - render using real typst not by spoofing anythign. Ensure equations are large enough size.

Render all using real typst instead of attempting to render typst yourself.

Just make edits to the code, do not test / compile or anything else - just plan how to implement all of this then make your edits.
