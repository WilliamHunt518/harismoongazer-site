// HarisMap: the map layer's settings and tiles, shared by both map engines (see theme/maplayer/README.md).
//
//   HarisMap.engine        "google" or "maplibre", decided by theme/mapsapi.js before any map is made
//   HarisMap.config        what GET /maps/config said: basemaps, overlays, the scenario's choice, why this engine
//   HarisMap.style(type)   a MapLibre style for a Google map type ("roadmap", "satellite") or a basemap id
//   HarisMap.useBasemap(map, id), HarisMap.setOverlay(map, id, on)
//   HarisMap.heat(map, options), HarisMap.dots(map, options): layers drawn by the graphics card, for the many things
//                          (explored ground, drones) that are slow as one page element or canvas each. Both return null on
//                          Google, so callers keep their old drawing there.
//
// Basemaps and overlays are entries {id, label, kind: "raster" | "vector", url, tileSize, attribution, minzoom, maxzoom,
// opacity, overlay, satellite, bounds, center}. url is an XYZ template ({z}/{x}/{y}), a WMS address with {bbox-epsg-3857},
// or pmtiles://<address of a .pmtiles file>. A vector basemap is drawn with the Protomaps style (it must use the Protomaps
// schema, as `pmtiles extract` of a Protomaps build gives).
(function () {
    "use strict";
    var HM = window.HarisMap = window.HarisMap || {};
    HM.engine = HM.engine || "google";
    HM.keepPictures = /[?&]keepPictures=1/.test(location.search);
    HM.defaultMarker = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' width='27' height='43' viewBox='0 0 27 43'><path d='M13.5 0C6 0 0 6 0 13.5 0 24 13.5 43 13.5 43S27 24 27 13.5C27 6 21 0 13.5 0z' fill='#ea4335' stroke='#a52714'/><circle cx='13.5' cy='13.5' r='5' fill='#7b1a10'/></svg>");
    var BASE = (function () {
        var s = document.currentScript && document.currentScript.src;
        return s ? s.replace(/theme\/maplayer\/harismap\.js.*$/, "") : "/";
    })();
    HM.base = BASE;

    var PLAIN = {id: "plain", label: "Plain grid", kind: "grid"};
    HM.config = HM.config || {basemaps: [], overlays: []};
    function all() { return [PLAIN].concat(HM.config.basemaps || []); }
    function find(id) {
        var list = all();
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
        return null;
    }
    HM.basemaps = all;
    HM.overlays = function () { return HM.config.overlays || []; };
    HM.find = function (id) { return find(id) || (HM.config.overlays || []).filter(function (o) { return o.id === id; })[0] || null; };

    function chosenBasemap(type) {
        var b = type && find(type);
        if (b) return b;
        var stored = null;
        try { stored = localStorage.getItem("mg-map-basemap"); } catch (e) { /* blocked */ }
        if (type === "satellite" || type === "hybrid") {
            var sat = all().filter(function (x) { return x.satellite; })[0];
            if (sat) return sat;
        }
        return find(stored) || find(HM.config.basemap) || (HM.config.basemaps || [])[0] || PLAIN;
    }

    var protocolsReady = false;
    function protocols() {
        if (protocolsReady || !window.maplibregl) return;
        protocolsReady = true;
        var ml = window.maplibregl;
        if (window.pmtiles) {
            var p = new window.pmtiles.Protocol({metadata: true});
            ml.addProtocol("pmtiles", p.tile);
            HM.pmtiles = p;
        }
        // The plain grid, drawn here: it also shows through wherever a basemap has no tiles (no internet, off the edge of a file)
        // Every grid tile is the same picture: draw it once and hand out copies (drawing it per tile was a sixth of the
        // page's time while a big swarm's page opened)
        var gridTile = null;
        ml.addProtocol("harisgrid", function () {
            if (gridTile) return gridTile.then(function (d) { return {data: d.slice(0)}; });
            var cv = document.createElement("canvas"); cv.width = 256; cv.height = 256;
            var x = cv.getContext("2d");
            x.fillStyle = "#e6ecf0"; x.fillRect(0, 0, 256, 256);
            x.strokeStyle = "rgba(19,61,91,0.06)"; x.lineWidth = 1;
            for (var i = 32; i < 256; i += 32) {
                x.beginPath(); x.moveTo(i + .5, 0); x.lineTo(i + .5, 256); x.stroke();
                x.beginPath(); x.moveTo(0, i + .5); x.lineTo(256, i + .5); x.stroke();
            }
            x.strokeStyle = "rgba(19,61,91,0.13)";
            x.beginPath(); x.moveTo(.5, 0); x.lineTo(.5, 256); x.moveTo(0, .5); x.lineTo(256, .5); x.stroke();
            gridTile = new Promise(function (ok) {
                cv.toBlob(function (b) { b.arrayBuffer().then(ok); }, "image/png");
            });
            return gridTile.then(function (d) { return {data: d.slice(0)}; });
        });
    }

    // A full address for a path on HARIS; URL() writes { } as %7B %7D, which would hide {z}/{x}/{y} from MapLibre
    function abs(u) {
        if (/^[a-z]+:\/\//i.test(u) || /^pmtiles:/.test(u)) return u;
        return new URL(u, location.href).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
    }
    function srcUrl(b) {
        var u = b.url || "";
        if (/^pmtiles:\/\//.test(u)) return "pmtiles://" + abs(u.slice(10));
        return abs(u);
    }
    function rasterSource(b) {
        var s = {type: "raster", tileSize: b.tileSize || 256, attribution: b.attribution || "", minzoom: b.minzoom || 0, maxzoom: b.maxzoom != null ? b.maxzoom : 19};
        var u = srcUrl(b);
        if (/^pmtiles:/.test(u)) s.url = u; else s.tiles = [u];
        if (b.bounds) s.bounds = b.bounds;
        return s;
    }
    function vectorLayers(b, sourceId) {
        var flavour = b.flavour || "light";
        if (window.basemaps && window.basemaps.layers) {
            try {
                return window.basemaps.layers(sourceId, window.basemaps.namedFlavor(flavour), {lang: "en"});
            } catch (e) { if (window.console) console.warn("HARIS map: Protomaps style failed", e); }
        }
        return [{id: sourceId + "-water", type: "fill", source: sourceId, "source-layer": "water", paint: {"fill-color": "#a4c8e1"}},
            {id: sourceId + "-roads", type: "line", source: sourceId, "source-layer": "roads", paint: {"line-color": "#ffffff", "line-width": 1.5}}];
    }

    /** A whole MapLibre style for a basemap (with the grid underneath) and the overlays switched on. */
    HM.style = function (type) {
        protocols();
        var b = chosenBasemap(type);
        // The last basemap made, for whichever map asked: each map keeps its own in map.__base
        HM.current = b.id;
        var style = {version: 8, glyphs: BASE + "lib/maplibre/fonts/{fontstack}/{range}.pbf", sprite: abs(BASE + "lib/maplibre/sprites/light"),
            sources: {"haris-grid": {type: "raster", tiles: ["harisgrid://{z}/{x}/{y}"], tileSize: 256, maxzoom: 22}},
            layers: [{id: "haris-bg", type: "background", paint: {"background-color": "#e6ecf0"}},
                {id: "haris-grid", type: "raster", source: "haris-grid", paint: {"raster-fade-duration": 0}}]};
        if (b.kind === "raster") {
            style.sources.base = rasterSource(b);
            style.layers.push({id: "haris-base", type: "raster", source: "base", paint: {"raster-opacity": b.opacity != null ? b.opacity : 1, "raster-fade-duration": 0}});
        } else if (b.kind === "vector") {
            var u = srcUrl(b), vs = {type: "vector", attribution: b.attribution || "© OpenStreetMap contributors, Protomaps"};
            if (/^pmtiles:/.test(u)) vs.url = u; else { vs.tiles = [u]; vs.maxzoom = b.maxzoom || 15; }
            style.sources.base = vs;
            vectorLayers(b, "base").forEach(function (l) { if (l.type !== "background") style.layers.push(l); });
        }
        (HM.config.overlays || []).forEach(function (o) {
            if (!overlayOn(o)) return;
            style.sources["ov-" + o.id] = rasterSource(o);
            style.layers.push({id: "ov-" + o.id, type: "raster", source: "ov-" + o.id, paint: {"raster-opacity": o.opacity != null ? o.opacity : 0.8, "raster-fade-duration": 0}});
        });
        return style;
    };
    function overlayOn(o) {
        var v = null;
        try { v = localStorage.getItem("mg-map-overlay-" + o.id); } catch (e) { /* blocked */ }
        return v === null ? !!o.on : v === "1";
    }

    HM.useBasemap = function (map, id) {
        var ml = map && map.__ml; if (!ml) return;
        if (find(id) && id !== "roadmap" && id !== "satellite") { try { localStorage.setItem("mg-map-basemap", id); } catch (e) { /* blocked */ } }
        ml.setStyle(HM.style(id), {diff: false});
        map.__base = HM.current;
        updateSwitcher(map);
    };
    HM.setOverlay = function (map, id, on) {
        try { localStorage.setItem("mg-map-overlay-" + id, on ? "1" : "0"); } catch (e) { /* blocked */ }
        HM.useBasemap(map, map.__base || HM.current);
    };

    /** Requests for HARIS's own tiles carry nothing special; others are left as they are. */
    HM.transformRequest = function (url) { return {url: url}; };

    // ----- The map's own switch: which basemap, which overlays, and back to Google -----

    HM.addControls = function (map, opts) {
        var wanted = !opts || opts.mapTypeControl === true || (!opts.disableDefaultUI && opts.mapTypeControl !== false);
        if (!wanted && !(HM.config.overlays || []).length) return;
        var box = document.createElement("div");
        box.className = "hm-switch";
        box.innerHTML = "<button type='button' class='hm-switch-btn' title='Map background'>Map</button><div class='hm-switch-menu' hidden></div>";
        var btn = box.firstChild, menu = box.lastChild;
        btn.addEventListener("click", function (e) { e.stopPropagation(); menu.hidden = !menu.hidden; if (!menu.hidden) updateSwitcher(map); });
        document.addEventListener("click", function (e) { if (!box.contains(e.target)) menu.hidden = true; });
        ["mousedown", "dblclick", "wheel", "touchstart"].forEach(function (n) { box.addEventListener(n, function (e) { e.stopPropagation(); }, {passive: true}); });
        map.__switch = box;
        map.__inner.appendChild(box);
    };
    function updateSwitcher(map) {
        var box = map && map.__switch; if (!box) return;
        var menu = box.lastChild, html = "<div class='hm-switch-head'>Background</div>";
        all().forEach(function (b) {
            html += "<label><input type='radio' name='hm-base-" + (map.__id || 0) + "' value='" + esc(b.id) + "'" + (b.id === (map.__base || HM.current) ? " checked" : "") + "> " + esc(b.label || b.id) + "</label>";
        });
        var ovs = HM.config.overlays || [];
        if (ovs.length) {
            html += "<div class='hm-switch-head'>On top</div>";
            ovs.forEach(function (o) { html += "<label><input type='checkbox' data-ov='" + esc(o.id) + "'" + (overlayOn(o) ? " checked" : "") + "> " + esc(o.label || o.id) + "</label>"; });
        }
        if (HM.config.googleAvailable !== false)
            html += "<div class='hm-switch-foot'><a href='#' data-engine='google'>Use Google's map instead</a></div>";
        menu.innerHTML = html;
        Array.prototype.forEach.call(menu.querySelectorAll("input[type=radio]"), function (r) {
            r.addEventListener("change", function () { HM.useBasemap(map, r.value); });
        });
        Array.prototype.forEach.call(menu.querySelectorAll("input[data-ov]"), function (c) {
            c.addEventListener("change", function () { HM.setOverlay(map, c.getAttribute("data-ov"), c.checked); });
        });
        var g = menu.querySelector("[data-engine]");
        if (g) g.addEventListener("click", function (e) { e.preventDefault(); HM.chooseEngine("google"); });
    }
    function esc(s) { return String(s).replace(/[&<>'"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

    /** Remembers the engine for this browser and reloads the page with it. */
    HM.chooseEngine = function (engine) {
        try { localStorage.setItem("mg-map-engine", engine); } catch (e) { /* blocked */ }
        try { sessionStorage.removeItem("mg-map-fallback"); } catch (e) { /* blocked */ }
        var u = new URL(location.href);
        u.searchParams.delete("map");
        location.href = u.href;
    };

    // ----- Line symbols (arrows on routes) as images the graphics card draws -----

    HM.symbolImage = function (map, sym, colour) {
        if (!map || !map.__ml || !window.google || !google.maps.__symbolSvg) return null;
        var key = "sym-" + hash(JSON.stringify([sym.path, sym.scale, sym.fillColor, sym.fillOpacity, sym.strokeColor || colour, sym.strokeWeight, sym.strokeOpacity]));
        var ml = map.__ml;
        if (ml.hasImage(key)) return {id: key};
        if (map.__symPending && map.__symPending[key]) return {id: key};
        map.__symPending = map.__symPending || {};
        map.__symPending[key] = true;
        var s = Object.assign({}, sym, {rotation: 0, strokeColor: sym.strokeColor || colour});
        var svg = google.maps.__symbolSvg(s), img = new Image(), ratio = 2;
        img.onload = function () {
            var cv = document.createElement("canvas"); cv.width = svg.w * ratio; cv.height = svg.h * ratio;
            cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
            if (!ml.hasImage(key)) ml.addImage(key, cv.getContext("2d").getImageData(0, 0, cv.width, cv.height), {pixelRatio: ratio});
            delete map.__symPending[key];
            map.__markVectors();
        };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.html);
        return {id: key};
    };
    function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

    HM.layersReady = function (map) {
        // Symbols were part of the old style: draw them again on the next pass
        map.__symPending = {};
        (map.__gpuLayers || []).forEach(function (l) { l.restyle(); });
    };

    // ----- Layers for the many: a heatmap of points and a set of dots, both drawn by the graphics card -----

    function onMaplibre(map) { return HM.engine === "maplibre" && map && map.__ml; }
    var gpuId = 0;
    function GpuLayer(map, kind, opts) {
        this.map = map; this.kind = kind; this.opts = opts || {}; this.id = "hm-" + kind + "-" + (++gpuId);
        this.data = {type: "FeatureCollection", features: []};
        this.visible = this.opts.visible !== false;
        (map.__gpuLayers = map.__gpuLayers || []).push(this);
        var self = this;
        map.__when(function () { self.restyle(); });
    }
    GpuLayer.prototype.restyle = function () {
        var ml = this.map.__ml, id = this.id, o = this.opts;
        if (!ml.getLayer("gc-fill")) return;
        if (!ml.getSource(id)) ml.addSource(id, {type: "geojson", data: this.data});
        if (ml.getLayer(id)) return;
        if (this.kind === "heat") {
            // Radius in metres on the ground, as the old canvas heatmap scaled its radius with the map
            var metres = o.radiusMetres || 50, colour = o.colour || "blue";
            var px = function (z) { return metres / (156543.03392 * Math.cos((o.lat || 50) * Math.PI / 180) / Math.pow(2, z)); };
            ml.addLayer({id: id, type: "heatmap", source: id, layout: {visibility: this.visible ? "visible" : "none"}, paint: {
                "heatmap-weight": ["coalesce", ["get", "w"], 1],
                "heatmap-intensity": o.intensity || 1,
                "heatmap-radius": ["interpolate", ["exponential", 2], ["zoom"], 0, Math.max(0.01, px(0)), 22, px(22)],
                "heatmap-opacity": o.opacity != null ? o.opacity : 0.6,
                "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(0,0,0,0)", 0.05, o.low || "rgba(0,0,0,0.15)", 1, colour]
            }}, "gc-fill");
        } else {
            ml.addLayer({id: id, type: "circle", source: id, layout: {visibility: this.visible ? "visible" : "none"}, paint: {
                "circle-radius": o.radius || ["coalesce", ["get", "r"], 5],
                "circle-color": ["coalesce", ["get", "c"], o.colour || "#0d47a1"],
                "circle-stroke-color": o.stroke || "#ffffff",
                "circle-stroke-width": o.strokeWidth != null ? o.strokeWidth : 1.5,
                "circle-opacity": o.opacity != null ? o.opacity : 1
            }});
        }
    };
    /** points: [{lat, lng, w (weight), c (colour), r (radius), id}] */
    GpuLayer.prototype.set = function (points) {
        var feats = new Array(points.length);
        for (var i = 0; i < points.length; i++) {
            var p = points[i], props = {};
            if (p.w != null) props.w = p.w;
            if (p.c != null) props.c = p.c;
            if (p.r != null) props.r = p.r;
            if (p.id != null) props.id = p.id;
            feats[i] = {type: "Feature", properties: props, geometry: {type: "Point", coordinates: [p.lng, p.lat]}};
        }
        this.data = {type: "FeatureCollection", features: feats};
        var s = this.map.__ml.getSource(this.id);
        if (s) s.setData(this.data);
    };
    GpuLayer.prototype.show = function (on) {
        this.visible = !!on;
        var ml = this.map.__ml;
        if (ml.getLayer(this.id)) ml.setLayoutProperty(this.id, "visibility", on ? "visible" : "none");
    };
    GpuLayer.prototype.remove = function () {
        var ml = this.map.__ml, list = this.map.__gpuLayers || [];
        if (ml.getLayer(this.id)) ml.removeLayer(this.id);
        if (ml.getSource(this.id)) ml.removeSource(this.id);
        var i = list.indexOf(this); if (i >= 0) list.splice(i, 1);
    };
    HM.heat = function (map, opts) { return onMaplibre(map) ? new GpuLayer(map, "heat", opts) : null; };
    HM.dots = function (map, opts) { return onMaplibre(map) ? new GpuLayer(map, "dots", opts) : null; };

    // Styles for the switch and the pieces gcompat.js draws as page elements
    var css = ".hm-switch{position:absolute;left:10px;bottom:36px;z-index:5;font:13px/1.35 system-ui,sans-serif}" +
        ".hm-switch-btn{background:#fff;border:0;border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,.3);padding:6px 10px;cursor:pointer;color:#133d5b;font-weight:600}" +
        ".hm-switch-menu{position:absolute;left:0;bottom:34px;background:#fff;border-radius:6px;box-shadow:0 2px 10px rgba(0,0,0,.3);padding:8px 10px;min-width:200px;color:#222}" +
        ".hm-switch-menu label{display:block;padding:3px 0;cursor:pointer;white-space:nowrap}" +
        ".hm-switch-head{font-weight:600;color:#133d5b;margin:4px 0 2px}" +
        ".hm-switch-foot{border-top:1px solid #ddd;margin-top:6px;padding-top:6px}" +
        ".gc-ctl{position:absolute;display:flex;gap:6px;pointer-events:none;z-index:4}.gc-ctl>*{pointer-events:auto}" +
        ".gc-ctl-1,.gc-ctl-5,.gc-ctl-14,.gc-ctl-18{left:10px;top:10px;flex-direction:column;align-items:flex-start}" +
        ".gc-ctl-2,.gc-ctl-15{left:50%;top:10px;transform:translateX(-50%)}" +
        ".gc-ctl-3,.gc-ctl-7,.gc-ctl-16,.gc-ctl-20{right:10px;top:50px;flex-direction:column;align-items:flex-end}" +
        ".gc-ctl-4,.gc-ctl-17{left:10px;top:50%;transform:translateY(-50%);flex-direction:column}" +
        ".gc-ctl-8,.gc-ctl-21{right:10px;top:50%;transform:translateY(-50%);flex-direction:column;align-items:flex-end}" +
        ".gc-ctl-6,.gc-ctl-10,.gc-ctl-19,.gc-ctl-23{left:10px;bottom:24px;flex-direction:column-reverse;align-items:flex-start}" +
        ".gc-ctl-11,.gc-ctl-24{left:50%;bottom:24px;transform:translateX(-50%)}" +
        ".gc-ctl-9,.gc-ctl-12,.gc-ctl-22,.gc-ctl-25{right:50px;bottom:24px;flex-direction:column-reverse;align-items:flex-end}" +
        ".gc-ctl-13{left:50%;top:50%;transform:translate(-50%,-50%)}" +
        ".gc-pane{pointer-events:none}.gc-overlayMouseTarget>*,.gc-floatPane>*{pointer-events:auto}" +
        ".gc-handle{position:absolute;width:10px;height:10px;box-sizing:border-box;background:#fff;border:1px solid #333;border-radius:2px;cursor:move;pointer-events:auto}" +
        ".gc-handle-mid{opacity:.55;transform:scale(.8)}" +
        ".gc-iw{position:absolute;transform:translate(-50%,-100%);margin-top:-12px;background:#fff;border-radius:8px;box-shadow:0 2px 7px 1px rgba(0,0,0,.3);" +
        "padding:12px 28px 12px 12px;font:13px/1.4 Roboto,Arial,sans-serif;color:#222}.gc-iw-body{max-height:60vh;overflow:auto}" +
        ".gc-iw-close{position:absolute;right:4px;top:2px;border:0;background:none;font-size:20px;line-height:20px;cursor:pointer;color:#555}" +
        ".gc-iw-tail{position:absolute;left:50%;bottom:-8px;margin-left:-8px;border:8px solid transparent;border-bottom:0;border-top-color:#fff}" +
        ".maplibregl-ctrl-bottom-right{z-index:3}";
    var st = document.createElement("style");
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
})();
