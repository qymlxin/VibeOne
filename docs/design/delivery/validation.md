# Prototype release gate · passed

2026-12-19, Chrome on macOS. The [study](../../../prototype/delivery/study.jsx) contains sample records and local navigation. Build the standalone preview in `prototype/delivery` with `npm install --workspaces=false && npm run build`. Open `preview.html`. With Python Playwright and Chrome installed, run `python3 verify.py`.

The first rendering stretched avatars and offered premature code review. Narrow screens also hid the final stages. Constrained only the parent row, routed unfinished work to the task list, and shortened phone labels. Rebuilt and visually inspected both themes, including mobile.

The repeatable checks passed at 1440, 1280, 1024, 870, 768, 390 and 320 px. Covered focus return, keyboard search, empty results, filtering, retained review feedback, multi-source draft, read-only release preview and recovery. Promote the layout and interaction rules. Real authorization, lifecycle and connector responses require separate tests.
