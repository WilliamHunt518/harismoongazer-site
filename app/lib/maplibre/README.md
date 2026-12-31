# MapLibre GL JS and PMTiles (vendored)

- `maplibre-gl.js`, `maplibre-gl.css`: MapLibre GL JS 5.24.2 (npm `maplibre-gl@5.24.2`, the last major line with a plain
  script build; 6.x ships ES modules only). BSD-3-Clause, see LICENSE-maplibre.txt.
- `pmtiles.js`: PMTiles 4.5.0 (npm `pmtiles@4.5.0`, dist/pmtiles.js), BSD-3-Clause, Copyright (c) 2021 Protomaps LLC.

Used by theme/maplayer/ for HARIS's own WebGL map (no Google, no key). Source map comments removed.
To update: `npm pack maplibre-gl@5 pmtiles`, copy the same files from each package's dist/.
- `protomaps-basemaps.js`: @protomaps/basemaps 5.7.2 (dist/basemaps.js), BSD-3-Clause, Protomaps LLC. Builds the style
  layers for a Protomaps-schema PMTiles basemap (an extract of the planet made with `pmtiles extract`).
- `fonts/`: Noto Sans Regular, Medium and Italic glyphs (Latin, Greek, Cyrillic and punctuation ranges only) from
  github.com/protomaps/basemaps-assets, SIL Open Font License (fonts/OFL.txt).
- `sprites/`: Protomaps light sprite (v4) from the same repository, derived from MIT-licensed tangrams/icons.
