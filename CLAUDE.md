# Highway Flow — notes for working on this repo

- 3D highway/interchange builder for CrazyGames. Plain ES modules + Three.js (vendored in `lib/`), no build step: open `index.html` through any static server.
- Computer only for now (mouse + keyboard). Phone support comes later.
- English UI first; other languages later.
- The owner speaks Saudi Arabic; answer in it, short and clear.
- Pushing to `main` publishes the game on GitHub Pages.
- Files: `src/main.js` (scene, tools, UI, levels flow, goals), `src/camera.js` (camera rig), `src/city.js` (procedural city buildings), `src/network.js` (nodes, curved segments, lanes, junction connectors, signals, meshes), `src/build.js` (placing roads, auto junctions, cost checks), `src/traffic.js` (route planning, IDM driving, lane changes, right-of-way, car rendering), `src/levels.js` (street grid, zones, level definitions and rate targets), `src/rail.js` (railway, trains, level-crossing gates).
- Traffic drives on the right. Lane index 0 = rightmost lane.
- Controls: left-click builds, right-drag pans, middle-drag rotates/tilts, wheel zooms.
- Heights: positive = bridge, -0.5..-7.5 = cutting (stencil hole in the ground), below -7.5 = tunnel. Highways may not cross the railway at ground level.
- Aux lanes: a player ramp joining/leaving a highway on its right turns the next ~100 m of highway into an `ow*x` type (one extra lane, skewed right).
- Undo restores network snapshots (`net.serialize()` / `net.restore()`), touching only changed segments.
- Each level has been checked with a scripted solution: it fails when nothing is built and wins with a sensible build. Re-check after changing traffic rules or targets.
