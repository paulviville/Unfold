# Unfold

Draw a skeleton graph on a mesh to split it into patches, unfold the patches
into the plane, arrange them, and export a printable SVG (with edge numbers
and glue flaps).

Open `index.html` through any static server (ES modules don't load from
`file://`), e.g. VS Code Live Server.

## Usage

**3D mode** (default) — edit the graph. Modes are chosen in the sidebar or with keys:

| Mode | Key | Click on a face | Click near an edge |
|---|---|---|---|
| Add | A | grey face: start a new patch (random color) · colored face: select its patch | extends the patch across that edge |
| Delete | D | removes the face and all of its children (a root removes the whole patch) | on a skeleton hinge: removes the child side |
| Select | S | selects the face's patch | |

**Interface** — the top bar has the files (`Open…`, `Save`, the `Export` menu with
every export, the example meshes), the view tabs and `Frame` (F), which centers the
views on their content. The sidebar shows the sections of the views on screen; hover a
control for its unit or shortcut. Sections fold with a click on their title, and stay
as left. The line at the bottom explains the current mode, and **?** lists all the
shortcuts. `Sidebar` (H) hides the sidebar.

The **Patch** section shows the selected patch: its group, its colour on screen
(or, in the colouring view, its printed colour), and deletes it.

**Groups** — patches are gathered in groups named A, B, C… (by their order) unless
renamed with "Name" in the **Groups** section (empty: back to the letter), and
each patch is named after its group and its rank in it: `A1`, `A2`, `B1`, `Wing 1`… (in
the 2D view, the SVG and the PDF). New patches go to the "active" group, which follows the
selected patch. Hold **G** and click a patch (3D, 2D or 3D (SVG) view) to move
it to the active group, at its end. "Group" in the **Patch** section moves the
selected patch too; `New group` creates a group and moves the selected patch
into it; `Delete group` moves the patches of the active group to the previous group.
A project with no groups puts all its patches in group A.

**Views** — the tabs at the top (or Tab / Shift+Tab, which cycle) show the 3D view,
the colouring view, the 2D view, the 3D (SVG) view, the booklet or the cover page.
The button after the tabs (V) shows the current view side by side with its companion:
3D with 2D, the 3D (SVG) view with the booklet or the cover page (the last one shown).
Side by side, edits made in 3D show up in 2D immediately.

**3D colouring view** — sets the colour printed on each patch (white by default).
The skeleton is hidden and the patch outlines are drawn in black. Click a patch to
select it (Ctrl+click for several) and set its colour ("Printed", **Patch** section);
hold **G** and click a patch to give it the colour of the selected patch.
`Apply to all` gives the selected colour to every patch.

**3D (SVG) view** — the patches drawn as a vector image (flat shading, in the
patch colors, in grey or in their printed colours — `colouring`, also in `whole mesh`), starting from the 3D view's viewpoint (`Use 3D
viewpoint` goes back to it); drag to turn, wheel to zoom. The list in the
top-left corner shows / hides each group and each patch, and explodes them or
keeps them attached: an exploded group moves away from the mesh center
("group distance"), and an exploded patch moves away from the centroid of its
group, on top of the group's offset: the farthest patch by the "patch distance",
the others in proportion (a patch alone in its group moves along its average
normal). To explode, the "all groups" row
acts on the groups, `explode all` / `attach all` on the patches. Click a patch
to explode / attach it, Shift+click for its
group; Ctrl+click hides the patch, Ctrl+Shift+click its group. The
"3D (SVG) view" section sets the shading, the edges drawn (patch outlines, all
edges or none), whether the faces in no patch are shown (light grey), the explode distances
(fractions of the mesh size). `whole mesh` draws the complete
assembled mesh, whatever is hidden or exploded, with every edge in thick black.
Patch numbers are listed left of the drawing, each
with a line to its patch: `A 17/23` is patch 17 of the 23 of group A. Attached
patches that touch and have consecutive numbers share one (`A 1/23 - 8/23`),
and a group with no exploded patch only has its name (`A`),
unless `patch numbers` is set to "every patch"; patches that cannot be seen from
the viewpoint get none. `Export → 3D (SVG) view → SVG image` saves the image as it is
shown.

**Booklet** — assembly instructions made of 3D (SVG) pictures, on A5 pages printed
on both sides of A4 sheets. `Add to booklet` ("3D (SVG) view" section) adds the current
view to the selected page (click a page to select it), or to the first empty page
between the covers. The pictures of a page share it evenly until one is placed by
hand; `Arrange page` does it again. Drag a picture to move it, on its page or to
another one, and its corners to resize it. Ctrl+click (or Shift+click) selects several
pictures, as does Shift+drag on the background: they move and are deleted together. The drawing is fitted in its box, while
its lines and numbers keep their size. Pictures over the margin are outlined in
red. Drag the background to pan, wheel to zoom; Delete removes the selected
pictures, and `Show in 3D (SVG)` ("Pictures" section) goes back to its view.
A picture records the viewpoint, the shown and exploded patches and the settings
of the "3D (SVG) view" section, not the drawing: colors and patch numbers follow later
changes. Patches created afterwards look like faces in no patch, except in "whole
mesh" pictures.
Page 2 starts with three pictures without text, on cutting, folding and gluing: they can be
moved and resized like the others, but not deleted.
The "Booklet" section sets the title on the cover (the project's name by default),
the number of pages (a multiple of 4), the margin and the page numbers.
The logo is printed at the bottom of the back cover, in a 4 cm square.
`Export → Booklet → PDF to read on screen` has the pages in order, one per PDF page.
`PDF to print` puts them in printing order: print at 100 %, on both
sides, flipped on the edge chosen in "Flipped on", then stack the sheets and
fold them in the middle.

**3D object** — hold **Space** to show the rotation gizmo and drag its rings
(or turn "Gizmo" on, "Object rotation" section, to keep it visible; the
section also takes the angles in degrees). Hold **Shift** while clicking
to delete skeleton nodes whatever the edit mode (the highlight turns red). The rotation is saved with the project
and only affects the display (the unfolding doesn't depend on it). Dragging
empty space still turns the camera.

**Camera** — both 3D views use trackball controls: drag to turn freely (no
fixed up direction), right drag to pan, wheel to zoom. The gizmo in the
top-left corner shows the object's X / Y / Z axes (red / green / blue, the
negative ends as circles); click an axis end to look at the object along it.

**2D view** — the unfolded patches, filled as printed: with their colours from the
3D colouring view ("Faces": `colouring`, also when they go on the back), or white.
Click a patch to attach the gizmo; T / R switch between translate and rotate,
Esc deselects. Shift+click a cut edge shared by two patches to move its flap
to the other side. Drag to pan, wheel to zoom.

**Labels** — the "Numbers" section (2D view) sets the default size, then the
numbers of the selected patch. "Edge numbers": size, shift along the edge and
gap (0.5 mm by default), in mm, for all of them or for the one picked in the
"Edge" list or by Alt+clicking its edge; "Use patch settings" makes that one
follow the others again. "Patch number": size, position (`center`: root face, or
outside a corner of the patch: `top-left`, …) and x / y offset in mm.
"Apply to all patches" copies these settings to every patch.
They apply to the 2D view, the SVG and the PDF.

**Opening meshes** — `Open…` reads `.off` (plain meshes or saved
projects), `.obj`, `.ply` (ascii and binary) and `.stl` (ascii and binary;
duplicate corners are merged). Edges shared by more than two faces
(e.g. internal caps) and edges between faces of opposite winding are left
unsewn and act as cut edges. For a new mesh the scale is set so that it
spans about 20 cm, and the other settings go back to their defaults, except
the paper.

**SVG / PDF export** — units are millimetres (`scale` = mm per mesh unit).
The PDF is vector and printed at 1:1.
`Seen from` ("Printing" section) sets the side of the patches that is drawn,
in the 2D view, the SVG and the PDF: `outside`, or `inside` to hide the printed
lines and numbers once assembled. The whole drawing is then mirrored (the
numbers stay readable), and mountain and valley folds are swapped.
"Faces": `colouring` fills the faces with the colours of the 3D colouring
view, `white` leaves them white. Seen from the `outside`, the colours are printed
with the lines. Seen from the `inside`, they go on the back of the sheets: the PDF
has each page followed by its back (the colours only, mirrored), to print on both
sides flipped on the edge chosen in "Flipped on" (long edge by default); the
SVG export gives a second file, `-back.svg`. As printing on both sides is not
exact, the colours on the back go "Expansion" mm (2 by default, up to 10) over their faces.

**Paper and arranging** — the "Paper" section chooses a paper (`A4`, `A3`, `A5`, `Letter`, `Legal`, or
`fit` for a single page the size of the drawing), its orientation and margin.
The 2D view then shows the page grid: used sheets in white with their page
number, the printable areas as dashed lines. Patches crossing a page border
are outlined in red (live while dragging). `On pages` ("Arrange" section) packs all
patches onto pages (turning a patch by 90° if that makes it fit) and reports
patches bigger than a page; `In rows` ignores the pages. The "Size" section sets the
scale, or the size of the mesh along an axis, and the height of the flaps. The PDF has one page per used sheet of that grid,
exactly as shown.
Outer lines (patch outline and flap outline) are solid black; folds are
dashed (valley) or dash-dot-dot (mountain), including the line between a face
and its flap, which folds the same way as the edge it closes. A legend is
printed in the bottom margin.
Every cut edge carries the same number on both of its sides; exactly one side
of each glued edge has a flap. Mesh border edges get neither.

## Project file format

A project is saved as a regular `.off` file (any OFF reader can open the
mesh); the graph is stored in trailing comment lines. See
[src/fileFormat.js](src/fileFormat.js):

```
# UNFOLD 1
# patch <id> <#rrggbb> <rootFace> [<x> <y> <angle>]
# labels <patchId> <edgeSize|-> <patchSize|-> <anchor> <dx> <dy> [<edgeAlong> <edgeAway>]
# edgelabel <patchId> <face> <edge> <size|-> <along|-> <away|->
# node <face> <parentFace> <edge>
# paint <patchId> <#rrggbb>          (printed colour, only when not white)
# flapflip <edge> ...
# settings <scale> <flap height> <label size> [<outside|inside>]
# view3d <rx> <ry> <rz>
# group <groupId> <shown 0|1> <exploded 0|1> <patchId> ...
# groupname <groupId> <name>
# patchview <patchId> <shown 0|1> <exploded 0|1>
# svg3d <color|grey> <outlines|all|none> <explode distance> [<show rest 0|1> [<group explode distance> [<merged|patches|none> <number size px> [<whole mesh 0|1>]]]]
# pages <paper> <portrait|landscape> <margin>
# fill <colouring|white> <back expansion mm> <long|short>
# booklet {pages, margin, numbers, flip, ownTitle}   (JSON)
# picture {page, x, y, w, h, view}                   (JSON, one line per picture; `guide` instead of `view` for the cutting, folding and gluing ones)
```

## Code layout

| File | Role |
|---|---|
| `src/main.js` | App: scene, cameras, controls, picking, mode switching, files |
| `src/gui.js` | Top bar (files, exports, view tabs) and sidebar, one function per section |
| `src/ui.js` | Sidebar toolkit: sections of controls bound to getters and setters |
| `src/help.js` | Help line and list of shortcuts |
| `style.css` | Page layout and styles |
| `src/meshModel.js` | OFF parsing, CMap2 construction, stable face/edge indices, geometry |
| `src/patchGraph.js` | Patches and their face trees (add / delete subtree), groups of patches |
| `src/unfold.js` | Patch unfolding, cut/fold classification, flaps, numbering, auto layout |
| `src/view3d.js` / `src/view2d.js` | 3D (and 3D colouring) and 2D rendering |
| `src/viewSvg3d.js` | 3D (SVG) view: vector rendering of the patches, show / explode list |
| `src/callouts.js` | Patch numbers of the 3D (SVG) view and their leader lines |
| `src/booklet.js` | Booklet: pages, saved pictures, printing order |
| `src/guides.js` | Pictures on cutting, folding and gluing, in every booklet |
| `src/logo.js` | Logo on the back cover of the booklet (same shapes as `logo.svg`, and as `favicon.svg`, filled in black or white) |
| `src/viewBooklet.js` | Booklet view: page grid, moving and resizing pictures |
| `src/bookletPdf.js` | Booklet PDF |
| `src/drawing.js` | Drawing items shared by the 3D (SVG) view and the booklet, SVG writer |
| `src/printLayout.js` | Printable drawing (mm) shared by the SVG and PDF writers |
| `src/svgExport.js` | SVG writer |
| `src/pdfExport.js` | PDF of the unfolded patches |
| `src/pdfWriter.js` | Dependency-free PDF writer |
| `src/pageGrid.js` | Paper sizes, page grid, border checks, packing onto pages |
| `src/meshFormats.js` | OBJ / PLY / STL / OFF readers |
| `src/fileFormat.js` | Project save / load |
| `src/meshes.js` | Example meshes |
| `legacy/` | Previous prototype (dual-quaternion skeleton), no longer used |
