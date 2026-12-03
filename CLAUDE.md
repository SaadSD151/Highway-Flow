# Highway Flow — notes for working on this repo

- 3D highway/interchange builder for CrazyGames. Plain ES modules + Three.js (vendored in `lib/`), no build step: open `index.html` through any static server.
- Computer only for now (mouse + keyboard). Phone support comes later.
- English UI first; other languages later.
- The owner speaks Saudi Arabic; answer in it, short and clear.
- Pushing to `main` publishes the game on GitHub Pages.
- Files: `src/main.js` (scene, tools, UI, levels flow, goals), `src/camera.js` (camera rig), `src/city.js` (procedural city buildings), `src/network.js` (nodes, curved segments, lanes, junction connectors, signals, meshes), `src/build.js` (placing roads, auto junctions, cost checks), `src/traffic.js` (route planning, IDM driving, lane changes, right-of-way, car rendering), `src/levels.js` (street grid, zones, level definitions).
- Traffic drives on the right. Lane index 0 = rightmost lane.
- Controls: left-click builds, right-drag pans, middle-drag rotates/tilts, wheel zooms.
