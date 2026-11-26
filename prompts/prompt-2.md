When render fails just show an error icon next to that function but keep the last good render. Think in depth
about how to do so. ALso single clicking doesn't work (should open code) and then double clicking goes to the
wrong location when clicking within a function. Ensure that clicking inside a rendered fucntion goes to
correct cursor location - make use of typst libraries and the like. I don't see color squares next to colors
like we used to have, e.g. next to hex colors in code blocks. This only applies to code blocks. Also margins
don't show up correctly on the new pages. All rendered pages should be at minimum the document dimensions but
taller if the WYSIWYG increases page size (but still respect where typst would auto break). and they should
have the margins of the document (top / bottom / left / rigth), only LR applied now. Also it shows all pages
as a single page in the sidebar which is wrong, ensure the sidebar uses the real rendered typst pages.
Clicking a page in the sidebar should go to that page in the editor too (cursor at first thing on that page).

Page breaks don't happen at the correct times. I think due to the what you see is what you get functionality.

Pages are not necessarily the same size, but they should instead render everything on one single typist page.

Additionally, double-clicking and then dragging should work properly. Pressing Command Enter in a table should
add a new it, Additionally, add code syntax suggestions. For instance, if I am typing `#set document([show
 suggestions here as I type])` using Tinymist. Also when I edit a custom function like #pseudocode-list when I
have made an error it is stuck on "Compiling...". I don't want such a layout shift when it doesn't compile.
Also bidirectional cursor clicking should work within custom functions usually, and so we can support a more
WYSIWYG feel fr custom functions like pseudocode-list for instance (imported from lovelace). Also when
clicking inside I see the regular tag rendered `#pseudocode-list` plus the actual start of that code which
overlaps with it, also saying #pseudocode-list. Fix this. Currentyl when I click a fletcher diagram nothing
happens, and the page grinds to a halt- why is this? Figure out what's going on here and make sure we have
fallbacks for locating the cursor in the code for instance, and ensure that we can properly edit a fletcher
diagram's source. This happens whenever the caret moves into the fletcher diagram, the entire page halts. Make
sure that colors are detected and show a color swatch + picker next to them. Also don't shift the header when
there's an error. Also have more tolerance for hovering over the menu items like File / Edit / Insert so that
when we move the mouse into the sub menus it doesn't close them. Similarly when I paste it grinds the page to
a halt sometimes. Figure out where these issues are coming from and fix all. Adhere to your prior code style
and methods of thinking and problem solving

For each change output the exact verbatim new code and describe where to put it - only tell me when code _changes_.
