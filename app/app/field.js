/*
 * A mission from where you are (sandbox.html?field=1): "I'm here, I want to connect my drones and build a mission now".
 * This is the sandbox with one more panel, at the top of the right-hand side. The panel says where the hub is, holds the
 * fence, the heights and the no-fly areas, lists the drones that have joined, and always shows ONE next step for the
 * person ("Your turn") apart from what HARIS is doing or waiting for.
 *
 * The server keeps the mission (GET /mission, POST /mission/...; server.vehicles.FieldMission) and checks every limit
 * again; nothing here is trusted. The fence and the heights only come into force when "Use this fence" is pressed, and
 * they can't change while a drone is in the air. Drones are listed from GET /vehicles (those that have joined) and
 * GET /fleet (what the drone helper hears on each radio link). See docs/real-vehicles.md.
 *
 * Plain script, no framework, in the style of app/fleet/fleet.js.
 */
(function () {
    "use strict";
    try { if (!new URLSearchParams(window.location.search).get("field")) return; } catch (e) { return; }
    document.documentElement.classList.add("field-mode");

    // What the form starts with. The person sees each number and presses the button; the flying height has no default.
    var START = {radius: 25, top: 20, speed: 2, spacing: 3};
    var NO_FLY_RADIUS = 5;
    var COLOURS = {fence: "#1f7a4d", draft: "#e07b00", noFly: "#c62828"};

    var map, panel, drawer;
    var mission = {}, vehicles = [], links = [], helper = false;
    var fence = null;              // google.maps.Circle or Polygon: what the form will send
    var areas = [];                // {n, label, source, shape}
    var nextArea = 1;
    var dirty = false, quiet = false, synced = null, picking = null, note = null, noteTimer, armedRestart = false;
    var drawn = {}, folded = {};

    function $(id) { return document.getElementById(id); }

    /** el("p", {class: "x"}, "text", child...): all text goes in as text, because names come from people and drones. */
    function el(tag, attrs) {
        var e = document.createElement(tag);
        Object.keys(attrs || {}).forEach(function (k) {
            if (k === "onclick") e.addEventListener("click", attrs[k]);
            else if (k === "oninput") e.addEventListener("input", attrs[k]);
            else if (attrs[k] === true) e.setAttribute(k, "");
            else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
        });
        [].slice.call(arguments, 2).forEach(function add(c) {
            if (Array.isArray(c)) c.forEach(add);
            else if (c != null && c !== false) e.append(c);
        });
        return e;
    }

    /** Redraws a part only when what it shows has changed, so a button isn't replaced under the finger. */
    function redraw(id, data, make) {
        var key = JSON.stringify(data);
        if (drawn[id] === key) return;
        drawn[id] = key;
        var parts = [];
        (function flat(x) { if (Array.isArray(x)) x.forEach(flat); else if (x) parts.push(x); })(make(data));
        $(id).replaceChildren.apply($(id), parts);
    }

    function say(text) {
        note = text;
        clearTimeout(noteTimer);
        if (text) noteTimer = setTimeout(function () { note = null; render(); }, text.length > 120 ? 30000 : 9000);
        render();
    }

    function post(path, body, header) {
        var headers = {"Content-Type": "application/json"};
        headers[header || "X-HARIS-Mission"] = "1";
        return fetch(path, {method: "POST", headers: headers, body: JSON.stringify(body || {})}).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
                if (!r.ok) throw new Error(j.error || "HARIS answered " + r.status);
                return j;
            });
        });
    }

    function getJson(path) {
        return fetch(path).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }

    // ----- Shapes on the map -----

    function point(latLng) { return {lat: latLng.lat(), lng: latLng.lng()}; }

    function describe(shape) {
        if (shape instanceof google.maps.Circle) return {centre: point(shape.getCenter()), radius: Math.round(shape.getRadius() * 10) / 10};
        return {polygon: shape.getPath().getArray().map(point)};
    }

    function make(spec, colour, changed) {
        var style = {map: map, strokeColor: colour, strokeWeight: 3, fillColor: colour, fillOpacity: colour === COLOURS.noFly ? 0.3 : 0.06,
            clickable: false, editable: !mission.airborne, zIndex: colour === COLOURS.noFly ? 3 : 2};
        var shape;
        if (spec.polygon) {
            shape = new google.maps.Polygon(Object.assign(style, {paths: spec.polygon}));
            ["set_at", "insert_at", "remove_at"].forEach(function (e) { google.maps.event.addListener(shape.getPath(), e, changed); });
        } else {
            shape = new google.maps.Circle(Object.assign(style, {center: spec.centre, radius: spec.radius}));
            ["radius_changed", "center_changed"].forEach(function (e) { google.maps.event.addListener(shape, e, changed); });
        }
        return shape;
    }

    function touched() {
        if (quiet) return;
        dirty = true;
        fillRadius();
        render();
    }

    function setFence(spec) {
        if (fence) fence.setMap(null);
        fence = spec ? make(spec, COLOURS.draft, touched) : null;
        fillRadius();
    }

    function addArea(spec, label, source, height) {
        var a = {n: nextArea++, label: label || "", source: source || "drawn", height: height || undefined};
        a.shape = make(spec, COLOURS.noFly, touched);
        if (a.source !== "drawn") a.shape.setOptions({editable: false});     // a guess is kept or removed, not reshaped: there can be dozens
        areas.push(a);
        return a;
    }

    function fillRadius() {
        var circle = fence instanceof google.maps.Circle;
        $("fm-radius-row").hidden = !circle;
        $("fm-shape-note").hidden = !fence || circle;
        if (circle && document.activeElement !== $("fm-radius")) $("fm-radius").value = Math.round(fence.getRadius());
    }

    /** Takes the fence, the numbers and the no-fly areas from the server, unless the person is part way through a change. */
    function sync() {
        var l = mission.limits || null, key = JSON.stringify(l);
        if (dirty || key === synced) return;
        synced = key;
        quiet = true;
        areas.forEach(function (a) { a.shape.setMap(null); });
        areas = [];
        if (l) {
            setFence(l.geofence);
            (l.keepOut || []).forEach(function (k) { addArea(k, k.label, k.source, k.height); });
            $("fm-top").value = l.maxAltitude;
            $("fm-cruise").value = l.cruiseAltitude;
            $("fm-speed").value = l.maxSpeed;
            $("fm-spacing").value = l.layerSpacing || 0;
            fit();
        } else {
            setFence(mission.hub ? {centre: mission.hub, radius: START.radius} : null);
        }
        quiet = false;
    }

    function fit() {
        if (!fence) return;
        var b = new google.maps.LatLngBounds();
        if (fence instanceof google.maps.Circle) b.union(fence.getBounds());
        else fence.getPath().forEach(function (p) { b.extend(p); });
        map.fitBounds(b, 40);
        // closer than this there is often no picture of the ground
        google.maps.event.addListenerOnce(map, "idle", function () { if (map.getZoom() > 20) map.setZoom(20); });
    }

    function colour() {
        var locked = !!mission.airborne, inForce = !!mission.limits && !dirty;
        if (fence) fence.setOptions({strokeColor: inForce ? COLOURS.fence : COLOURS.draft, fillColor: inForce ? COLOURS.fence : COLOURS.draft, editable: !locked});
        areas.forEach(function (a) { a.shape.setOptions({editable: !locked && a.source === "drawn"}); });
    }

    /** The next click on the map goes to `then`, instead of to the map tools. */
    function pick(what, then) {
        cancelPick();
        var listener = google.maps.event.addListener(map, "click", function (e) {
            cancelPick();
            then(point(e.latLng));
        });
        map.setOptions({draggableCursor: "crosshair"});
        picking = {what: what, listener: listener};
        render();
    }

    function cancelPick() {
        if (picking && picking.listener) google.maps.event.removeListener(picking.listener);
        if (drawer) drawer.setDrawingMode(null);
        if (map) map.setOptions({draggableCursor: null});
        picking = null;
    }

    /** Draws a shape with three or more corners, then hands it to `then`. */
    function drawShape(what, then) {
        cancelPick();
        if (!drawer) {
            drawer = new google.maps.drawing.DrawingManager({map: map, drawingControl: false,
                polygonOptions: {strokeColor: COLOURS.draft, fillOpacity: 0.1}});
            google.maps.event.addListener(drawer, "polygoncomplete", function (p) {
                var corners = p.getPath().getArray().map(point), done = picking && picking.then;
                p.setMap(null);
                cancelPick();
                if (corners.length >= 3 && done) done(corners);
                else say("A shape needs three or more corners.");
                render();
            });
        }
        drawer.setDrawingMode(google.maps.drawing.OverlayType.POLYGON);
        picking = {what: what, then: then};
        render();
    }

    // ----- What the buttons do -----

    function setHub(p) {
        var first = !mission.hub;
        post("mission/hub", p).then(function () {
            mission.hub = p;
            if (first || !fence) {
                quiet = true;
                setFence({centre: p, radius: Number($("fm-radius").value) || START.radius});
                quiet = false;
                fit();
            } else map.panTo(p);
            say(null);
            refresh();
        }).catch(function (e) { say(e.message); });
    }

    function typedPosition() {
        var m = $("fm-typed").value.trim().match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/);
        if (!m || Math.abs(m[1]) > 90 || Math.abs(m[2]) > 180) return say("Type the position as latitude, longitude. For example 50.9294, -1.4080");
        setHub({lat: Number(m[1]), lng: Number(m[2])});
    }

    function devicePosition(button) {
        if (!navigator.geolocation) return say("This browser can't give a location.");
        button.disabled = true;
        navigator.geolocation.getCurrentPosition(function (g) {
            button.disabled = false;
            setHub({lat: g.coords.latitude, lng: g.coords.longitude});
            say("This computer thinks it is within " + Math.round(g.coords.accuracy) + " m of there. Check it against the map and move the hub if it is wrong.");
        }, function () {
            button.disabled = false;
            say("This computer couldn't give a location. Use a drone's position, or click the map.");
        }, {enableHighAccuracy: true, timeout: 15000});
    }

    // ----- Guessing no-fly areas: buildings and mapped things from OpenStreetMap, tree heights from the server (CanopyHeights) -----

    var MAX_GUESSES = 180, MAPPED = "OpenStreetMap";

    function metres(a, b) {
        var k = Math.cos(a.lat * Math.PI / 180);
        return Math.hypot((a.lat - b.lat) * 111320, (a.lng - b.lng) * 111320 * k);
    }

    function shifted(p, north, east) {
        return {lat: p.lat + north / 111320, lng: p.lng + east / (111320 * Math.cos(p.lat * Math.PI / 180))};
    }

    /** The outline pushed out from its middle by `margin` metres: mapped outlines are rarely exact. */
    function widened(outline, margin) {
        var mid = {lat: 0, lng: 0};
        outline.forEach(function (p) { mid.lat += p.lat / outline.length; mid.lng += p.lng / outline.length; });
        return outline.map(function (p) {
            var d = metres(mid, p) || 1, k = Math.cos(mid.lat * Math.PI / 180);
            return shifted(p, (p.lat - mid.lat) * 111320 * margin / d, (p.lng - mid.lng) * 111320 * k * margin / d);
        });
    }

    /** A strip `half` metres either side of one stretch of a line (a row of trees, a power line). */
    function strip(a, b, half) {
        var k = Math.cos(a.lat * Math.PI / 180), n = (b.lat - a.lat) * 111320, e = (b.lng - a.lng) * 111320 * k, d = Math.hypot(n, e) || 1;
        var un = n / d * half, ue = e / d * half;                 // along the line; (-ue, un) is across it
        return [shifted(a, -un - ue, -ue + un), shifted(b, un - ue, ue + un), shifted(b, un + ue, ue - un), shifted(a, -un + ue, -ue - un)];
    }

    /** What an OpenStreetMap answer holds, as no-fly areas within `reach` metres of `centre`. Nothing here is certain. */
    function guessesFrom(answer, centre, reach) {
        var out = [];
        var near = function (pts) { return pts.some(function (p) { return metres(centre, p) <= reach; }); };
        var outline = function (geometry) {
            var pts = (geometry || []).map(function (g) { return {lat: g.lat, lng: g.lon}; });
            if (pts.length > 1 && metres(pts[0], pts[pts.length - 1]) < 0.01) pts.pop();
            return pts;
        };
        var area = function (label, pts, margin) {
            if (pts.length >= 3 && near(pts)) out.push({label: label, polygon: widened(pts, margin)});
        };
        (answer.elements || []).forEach(function (e) {
            var t = e.tags || {}, name = typeof t.name === "string" ? t.name.slice(0, 30) : null;
            if (e.type === "node" && t.natural === "tree") {
                var crown = Number(t.diameter_crown);
                var at = {lat: e.lat, lng: e.lon};
                if (near([at])) out.push({label: name || "tree", centre: at, radius: Math.max(4, Math.min(20, (crown > 0 ? crown / 2 : 3) + 2))});
            } else if (e.type === "way" && (t.power || t.natural === "tree_row" || t.barrier === "hedge")) {
                var line = (e.geometry || []).map(function (g) { return {lat: g.lat, lng: g.lon}; });
                var what = t.power ? "power line" : t.barrier ? "hedge" : "row of trees";
                for (var i = 0; i + 1 < line.length; i++)
                    if (near([line[i], line[i + 1]])) out.push({label: what, polygon: strip(line[i], line[i + 1], t.power ? 8 : 5)});
            } else if (e.type === "way") {
                area(name || (t.building ? "building" : "trees"), outline(e.geometry), t.building ? 2 : 3);
            } else if (e.type === "relation") {
                (e.members || []).forEach(function (m) {
                    if (m.role === "outer") area(name || (t.building ? "building" : "trees"), outline(m.geometry), t.building ? 2 : 3);
                });
            }
        });
        return out;
    }

    function guess(button) {
        if (!fence || !mission.hub) return;
        var centre = mission.hub, reach = 0;
        if (fence instanceof google.maps.Circle) { centre = point(fence.getCenter()); reach = fence.getRadius(); }
        else fence.getPath().forEach(function (p) { reach = Math.max(reach, metres(centre, point(p))); });
        reach = Math.min(2000, reach + 15);
        var cruise = number("fm-cruise"), above = cruise ? Math.max(3, cruise - 5) : 3;
        button.disabled = true;
        say("Looking up what is mapped here, and how tall the trees are.");
        var tooMuch = false;
        var mapped = post("mission/mapped", {centre: centre, reach: reach}).then(function (answer) {
            tooMuch = !!answer.tooMany;
            return guessesFrom(answer, centre, Math.min(reach, answer.reach || reach)).map(function (g) { g.source = MAPPED; return g; });
        });
        var cut = null, more = false;
        var heights = post("mission/guess", {centre: centre, reach: reach, above: above}).then(function (j) { if (j.reach < reach) cut = j.reach; more = !!j.more; return j.areas || []; });
        var settle = function (p) { return p.then(function (v) { return {found: v}; }, function (e) { return {failed: e.message}; }); };
        Promise.all([settle(mapped), settle(heights)]).then(function (r) {
            var found = (r[0].found || []).concat(r[1].found || []), kept = found.slice(0, MAX_GUESSES);
            areas.filter(function (a) { return a.source !== "drawn"; }).forEach(function (a) { a.shape.setMap(null); });
            areas = areas.filter(function (a) { return a.source === "drawn"; });
            quiet = true;
            kept.forEach(function (g) { addArea(g, g.label, g.source, g.height); });
            quiet = false;
            if (kept.length) dirty = true;
            var parts = [];
            parts.push(r[0].failed ? r[0].failed + "." : "OpenStreetMap has " + r[0].found.length + " building" + (r[0].found.length === 1 ? "" : "s") + " or other mapped thing" + (r[0].found.length === 1 ? "" : "s") + " here.");
            parts.push(r[1].failed ? r[1].failed + "." : "The canopy map shows " + r[1].found.length + " patch" + (r[1].found.length === 1 ? "" : "es") + " of trees " + above + " m or taller" + (more ? ", and more: only those nearest the middle are shown." : "."));
            if (cut) parts.push("The fence is large, so only the " + cut + " m round its middle was looked up. Check the rest yourself.");
            if (tooMuch) parts.push("OpenStreetMap has too much mapped round here to read it all, so some buildings may be missing.");
            if (found.length > kept.length) parts.push("Only the first " + kept.length + " are shown.");
            parts.push("These are guesses from old data: they can miss trees, and they know nothing of wires, masts or new buildings. Look round you, remove what is wrong, add what is missing, then press Use this fence.");
            say(parts.join(" "));
        }).then(function () { button.disabled = false; render(); });
    }

    function number(id) {
        var v = $(id).value.trim();
        return v === "" || isNaN(Number(v)) ? undefined : Number(v);
    }

    function useFence(button) {
        if (!fence) return say("Say where you are first.");
        var body = {geofence: describe(fence), maxAltitude: number("fm-top"), cruiseAltitude: number("fm-cruise"), maxSpeed: number("fm-speed"), layerSpacing: number("fm-spacing") || 0,
            keepOut: areas.map(function (a) { return Object.assign({label: a.label.trim() || "no-fly area " + a.n, source: a.source, height: a.height}, describe(a.shape)); })};
        button.disabled = true;
        post("mission/limits", body).then(function () {
            dirty = false;
            synced = null;
            say(null);
            return refresh();
        }).catch(function (e) { say(e.message); }).then(function () { button.disabled = false; });
    }

    // Hand-overs asked for from this page and not yet reported by the drone: HARIS hears with the drone's next report
    var asked = {};
    function waitingFor(r) {
        if (r.control === "haris") delete asked[r.id];      // it came: a take-over right after it is the pilot's
        return r.control !== "haris" && asked[r.id] && Date.now() - asked[r.id] < 8000;
    }

    function handOver(k, type, button) {
        if (type === "handover") {
            asked[k.id] = Date.now();
            setTimeout(render, 8100);
        }
        button.disabled = true;
        post("fleet/action", {type: type, address: k.address, board: k.board}, "X-HARIS-Fleet")
            .catch(function (e) { say("That didn't get through: " + e.message); })
            .then(function () { setTimeout(function () { button.disabled = false; }, 1500); });
    }

    function startAgain(button) {
        if (!armedRestart && mission.active && (mission.hub || mission.limits)) {
            armedRestart = true;
            button.textContent = "Press again to clear this mission";
            setTimeout(function () { armedRestart = false; drawn["fm-foot"] = null; render(); }, 5000);
            return;
        }
        post("mission/start").then(function () { window.location.reload(); }).catch(function (e) { say(e.message); });
    }

    // ----- The panel -----

    function build() {
        var field = function (id, label, unit, attrs) {
            return el("label", {class: "fm-field"}, el("span", {}, label),
                el("input", Object.assign({id: id, type: "number", inputmode: "decimal", oninput: function () { dirty = true; render(); }}, attrs)), el("em", {}, unit));
        };
        panel = el("section", {id: "fm-panel", "aria-label": "Mission from here"},
            el("h2", {}, "Mission from here"),
            el("div", {id: "fm-turn"}),
            el("p", {id: "fm-note", class: "fm-note", role: "alert", hidden: true}),
            el("details", {id: "fm-where", class: "fm-card", open: true}, el("summary", {}, "1. Where I am, and the hub"),
                el("div", {id: "fm-where-body"}),
                el("div", {class: "fm-row"}, el("input", {id: "fm-typed", type: "text", placeholder: "latitude, longitude", "aria-label": "Latitude, longitude"}),
                    el("button", {type: "button", onclick: typedPosition}, "Go"))),
            el("details", {id: "fm-fence", class: "fm-card", open: true}, el("summary", {}, "2. Fence, heights and no-fly areas"),
                el("div", {id: "fm-radius-row"}, field("fm-radius", "Fence radius", "m", {min: 5, max: 2000, step: 1, value: START.radius})),
                el("p", {id: "fm-shape-note", class: "fm-small", hidden: true}, "The fence is the shape on the map. Drag its corners to change it."),
                field("fm-top", "Never above", "m", {min: 3, max: 120, step: 1, value: START.top}),
                field("fm-cruise", "Flying height", "m", {min: 2, max: 120, step: 1, placeholder: "choose"}),
                field("fm-spacing", "Between drones", "m", {min: 0, max: 20, step: 1, value: START.spacing}),
                el("p", {id: "fm-layers", class: "fm-small"}),
                field("fm-speed", "Speed", "m/s", {min: 0.5, max: 15, step: 0.5, value: START.speed}),
                el("div", {id: "fm-fence-tools"}),
                el("div", {id: "fm-areas"}),
                el("div", {id: "fm-fence-go"})),
            el("details", {id: "fm-drones", class: "fm-card", open: true}, el("summary", {}, "3. Drones"), el("div", {id: "fm-drones-body"}), el("div", {id: "fm-packs"})),
            el("details", {id: "fm-plot", class: "fm-card", open: true}, el("summary", {}, "4. What HARIS flies: a plotted path, or tasks"),
                el("div", {id: "fm-plot-speed-row", hidden: true}, el("label", {class: "fm-field"}, el("span", {}, "Fly the plotted path at"),
                    el("input", {id: "fm-plot-speed", type: "number", inputmode: "decimal", min: 0.5, max: 5, step: 0.5, value: 1}), el("em", {}, "m/s"))),
                el("div", {id: "fm-store-row", hidden: true},
                    el("label", {class: "fm-check"}, el("input", {type: "checkbox", id: "fm-store"}), " Store paths on the drone, so that it flies on when the laptop can't hear it"),
                    el("p", {class: "fm-small"}, "Also for the paths under 5. Tasks are always flown from here. Choose it while every drone is on the ground.")),
                el("div", {id: "fm-plot-body"})),
            el("details", {id: "fm-paths", class: "fm-card", open: true}, el("summary", {}, "5. Repeat a path I've flown"), el("div", {id: "fm-remote"}), el("div", {id: "fm-paths-body"}),
                field("fm-path-speed", "Repeat at", "m/s", {min: 0.5, max: 5, step: 0.5, value: 1}), el("div", {id: "fm-paths-list"})),
            el("details", {id: "fm-relay", class: "fm-card", open: true}, el("summary", {}, "6. Search an area in turns"),
                el("div", {id: "fm-team-body"}),
                el("div", {id: "fm-lanes-row"}, el("label", {class: "fm-field"}, el("span", {}, "Lanes"),
                    el("input", {id: "fm-lanes", type: "number", inputmode: "decimal", min: 2, max: 50, step: 1, value: 5}), el("em", {}, "m apart"))),
                el("div", {id: "fm-search-body"})),
            el("div", {id: "fm-foot", class: "fm-foot"}));
        var control = $("control"), brand = control.querySelector(".mg-panel-brand");
        if (brand) brand.after(panel); else control.prepend(panel);
        $("fm-radius").addEventListener("input", function () {
            var r = Number(this.value);
            if (fence instanceof google.maps.Circle && r >= 5 && r <= 2000) { quiet = true; fence.setRadius(r); quiet = false; }
        });
        var kept = null;
        try { kept = Number(window.localStorage.getItem("haris-path-speed")); } catch (e) { }
        $("fm-path-speed").replaceWith(el("input", {id: "fm-path-speed", type: "number", inputmode: "decimal", min: 0.5, max: 5, step: 0.5, value: kept >= 0.5 && kept <= 5 ? kept : 1}));
        $("fm-path-speed").addEventListener("change", function () {       // kept through a reload: it used to go back to 1 unnoticed
            try { window.localStorage.setItem("haris-path-speed", this.value); } catch (e) { }
        });
        $("fm-store").addEventListener("change", function () {
            var on = this.checked;
            storing = true;                 // the box keeps what was just clicked until HARIS has answered
            post("mission/path", {"do": "store", on: on}).then(function () { say(null); }).catch(function (e) { say(e.message); })
                .then(function () { return refresh(); }).then(function () { storing = false; render(); });
        });
        $("fm-plot-speed").addEventListener("change", function () {
            var v = number("fm-plot-speed");
            post("mission/path", {"do": "speed", speed: v}).then(function () { say(null); }).catch(function (e) { say(e.message); }).then(refresh);
        });
        $("fm-lanes").addEventListener("change", function () {
            post("mission/search", {spacing: number("fm-lanes")}).then(function () { say(null); }).catch(function (e) { say(e.message); }).then(refresh);
        });
        $("fm-typed").addEventListener("keydown", function (e) { if (e.key === "Enter") typedPosition(); });
        voiceBox();
    }

    // Spoken readouts, so that the pilot can keep their eyes on the drone: the wording and the voice are in app/voice.js.
    // This page says who is flying each drone, hand-overs, the battery and the link; the path section says its own steps.
    function voiceBox() {
        // its own card, the last in the panel: the switch, what it will say, and the volume dial
        $("fm-foot").before(el("details", {id: "fm-sound", class: "fm-card fm-sound"}, el("summary", {}, "Spoken updates"),
            el("label", {class: "fm-check"}, el("input", {type: "checkbox", id: "fm-speak"}), " Say the important changes out loud, as \"Drone 1, HARIS flying\""),
            el("p", {id: "fm-speak-note", class: "fm-small"})));
        var box = $("fm-speak"), V = window.HarisVoice, note = function () { $("fm-speak-note").textContent = V ? V.note() : "The voice file didn't load."; };
        if (!V) { box.disabled = true; return note(); }
        V.start({rank: 2, changed: note});
        $("fm-speak-note").after(V.dialControls());
        box.disabled = !V.available();
        box.checked = V.available() && V.on();
        var heading = function () { $("fm-sound").querySelector("summary").textContent = "Spoken updates: " + (box.checked ? "on" : "off"); };
        heading();
        box.addEventListener("change", heading);
        note();
        box.addEventListener("change", function () {
            V.setOn(box.checked);
            note();
            if (box.checked) V.say("Readouts on. " + (vehicles.map(function (v) { return V.summary(v.name); }).join(". ") || "No drone has joined yet"));
        });
    }

    var saidHome = {}, seatOf = {};

    function speak() {
        var V = window.HarisVoice;
        if (!V) return;
        // A drone that HARIS is bringing back, and a change of drone in a tag team: said once each, as they happen
        vehicles.forEach(function (v) {
            var h = v.home, key = h ? h.why + (h.there ? " there" : "") : "";
            if (key && saidHome[v.id] !== key && v.control === "haris") {
                V.say(v.name + ", " + (h.why === "battery" ? (h.there ? "over its take-off spot. Take over and land" : "pack nearly empty, coming back. Get ready to take over")
                    : (h.there ? "over its take-off spot. Take over and land" : "search finished, coming back")), true);
            }
            saidHome[v.id] = key;
            if (v.team && seatOf[v.id] && seatOf[v.id] !== v.name && v.link === "ok") V.say(v.name + " has taken over from " + seatOf[v.id], false);
            if (v.team) seatOf[v.id] = v.name;
        });
        vehicles.forEach(function (v) {
            var k = linkFor(v), b = v.battery || {}, charge = k && k.battery != null ? k.battery : b.charge;
            if (!k) return;                 // a simulated drone, or one on its own app: nothing here knows its switches
            V.channels(k.channels);         // a dial on the remote sets how loud it speaks
            var fix = k.fix != null ? k.fix >= 3 : null, complaints = (k.prearm || []).slice();
            V.status(v.name, {stored: alone(v), quiet: v.link === "lost" || k.heard == null || k.heard > 3, armed: !!k.armed, mode: k.mode,
                battery: charge != null ? Math.round(charge * 100) : null, landsAt: b.landsAt != null ? Math.round(b.landsAt * 100) : null, low: !!b.low,
                gps: fix, satellites: k.satellites || 0, complaints: complaints, ready: !k.armed && fix === true && !complaints.length,
                control: v.control === "haris" ? "haris" : "pilot", waiting: !!waitingFor(v), notReady: k.notReady || (v.needsHandover ? "switch out of Loiter and back first" : null),
                message: v.message || null});
        });
    }

    function turn(yours, text, more) {
        return el("p", {class: "fm-turn " + (yours ? "you" : "haris"), role: "status"},
            el("strong", {}, yours ? "Your turn" : "HARIS is working"), text, more ? el("span", {}, more) : null);
    }

    function count(key) {
        var s = window.simulator && simulator.state, v = s && s.get(key);
        return v ? Object.keys(v).length : 0;
    }

    function taskCount() {
        var s = window.simulator && simulator.state;
        return s && s.tasks ? s.tasks.length : 0;
    }

    function linkFor(v) { return links.filter(function (k) { return k.id === v.id; })[0]; }

    /** It flies a path that it holds itself, so it goes on when nobody hears it. */
    function alone(v) { return !!(v.stored && v.stored.alone); }

    /** Heard, or known to be flying all the same. */
    function about(v) { return v.link !== "lost" || alone(v); }

    /** Not heard for so long that what HARIS last heard may no longer hold. */
    function unheard(v) { return v.link !== "ok"; }

    function inAir(v) {
        var k = linkFor(v);
        return alone(v) || v.link !== "lost" && (["flying", "rth", "landing"].indexOf(v.flightState) >= 0 || (k && k.alt > 1));
    }

    /** The one next step, and what HARIS is doing meanwhile. */
    function steps() {
        if (picking) return [turn(true, picking.what, null)];
        if (!mission.active) return [turn(true, "Start a new mission. Nothing is on the map yet.")];
        if (!mission.hub) return [turn(true, "Say where you are: use a drone's position, click the map, or type it in below.",
            mission.saved ? "Or carry on with the mission saved on this computer." : null)];
        if (!mission.limits) return [turn(true, "Check the orange fence on the map, choose the flying height, then press Use this fence.",
            "Drag the fence's dots to move or resize it. No drone can join until this is done.")];
        if (dirty) return [turn(true, "You changed the fence or a number. Press Use this fence to put the change in force.", "Until then the old fence applies.")];
        var waiting = links.filter(function (k) { return !k.id; });
        var changing = changeOverSteps();
        if (changing) return changing;
        if (!vehicles.some(about)) return [turn(true, helper ? "Switch on a drone that has been set up, and its radio." : "Start the drone helper on this computer, then switch on your drones.",
            helper ? null : "In the HARIS folder: python tools/vehicles/fleet.py"),
            turn(false, "Waiting for a drone to join." + (waiting.length ? " It can hear " + waiting.length + " radio link" + (waiting.length > 1 ? "s" : "") + " with no drone ready yet." : ""))];
        var up = vehicles.filter(inAir);
        var editing = window.simulator && simulator.state.getEditMode() === 2;
        var guidedStep = guidedSteps();
        if (guidedStep) return guidedStep;
        var stray = vehicles.filter(function (v) { return v.stored && v.stored.unknown; })[0];
        if (stray) return [turn(true, stray.name + " is flying a path that was stored on it before HARIS was started again. It hovers at the end of it.",
            "To take it over: mode switch to the middle, hold it for a beat, then back. Or stop it from here:"),
            turn(true, "", el("button", {type: "button", class: "fm-stop", onclick: function () { stopPath(stray, this); }}, "Stop " + stray.name + " and hold here"))];
        var relayStep = relaySteps();
        if (relayStep) return relayStep;
        var pathStep = pathSteps(up);
        if (pathStep) {
            var flying = vehicles.filter(function (v) { return pathOf(v).flying; })[0];
            if (flying) pathStep.unshift(turn(true, "", el("button", {type: "button", class: "fm-stop", onclick: function () { stopPath(flying, this); }}, "Stop " + flying.name + " and hold here")));
            return pathStep;
        }
        if (!taskCount()) return [turn(true, "Say what to fly: press Plot a path on the map, under 4 in this panel, and click its corners.",
            (editing ? "Or draw tasks to share out between drones, with the tools at the right-hand edge of the map." : "Or press Task Edit and draw tasks to share out between drones.")
            + (up.length ? " Nothing is planned, so the drones are holding still. You can also land them with your remote." : ""))];
        var aside = mission.setAside || [];
        var low = vehicles.filter(function (v) { return v.battery && v.battery.low; });
        var names = function (ids) { return ids.join(" and ") + (ids.length > 1 ? " have" : " has"); };
        var asideTurn = !aside.length ? null : turn(true, aside.map(function (a) { return a.id; }).join(" and ") + (aside.length > 1 ? " are" : " is") + " left over from before " + aside[0].drone
                + "'s pack change, so HARIS has set " + (aside.length > 1 ? "them" : "it") + " aside and will not share " + (aside.length > 1 ? "them" : "it") + " out.",
                ["To fly " + (aside.length > 1 ? "them" : "it") + " after all: ", el("button", {type: "button", id: "fm-putback", onclick: function () {
                    post("mission/putback", {}).then(refresh).catch(function (e) { say(e.message); }); }}, aside.length > 1 ? "Put them back" : "Put it back"),
                    " Or delete " + (aside.length > 1 ? "them" : "it") + " in Task Edit. Dragging one onto a drone also puts it back."]);
        if (!up.length && low.length) return [freshPack(low[0]), asideTurn].filter(Boolean);
        // Tasks drawn on the map: who has what, by name
        var tasks = (mission.tasks || []).filter(function (t) { return !t.setAside; });
        var free = tasks.filter(function (t) { return !t.drones.length; });
        var on = vehicles.filter(function (v) { return v.link !== "lost" && !(v.battery && v.battery.low); });
        var has = function (v) { return tasks.filter(function (t) { return t.drones.indexOf(v.id) >= 0; })[0]; };
        var without = on.filter(function (v) { return !has(v) && !taskOf(v); });
        var giveTurn = free.length && without.length ? turn(true, "Choose a drone for " + free[0].id + ": press Give " + free[0].id + " to " + without[0].name + ", under 4 in this panel.",
            "Or drag the drone onto the task on the map, or press Run Auto Allocation, and then Confirm Allocation. That works for a drone you are still flying too: it waits for the hand-over and for Fly.") : null;
        if (!up.length) {
            var first = on.filter(has)[0];
            return [giveTurn || turn(true, (first ? first.name + " has " + has(first).id + ". " : "") + "Take off with your remote and hold in Loiter at about " + mission.limits.cruiseAltitude + " m. Then press Hand over to HARIS.",
                (first ? "After the hand-over it holds still until you press Fly " + has(first).id + ". " : "") + "HARIS never takes off or arms a drone."
                + (mission.limits.layerSpacing ? " After the hand-over each drone goes straight up to its own flying height, then moves off." : "")), asideTurn].filter(Boolean);
        }
        var mine = up.filter(function (v) { return v.control !== "haris"; });
        var ready = mine.filter(function (v) { var k = linkFor(v); return k && !k.notReady; });
        var out = asideTurn ? [asideTurn] : [];
        var open = mission.openTasks || [], working = {};
        (mission.drones || []).forEach(function (d) { working[d.id] = d.working; });
        var idle = up.filter(function (v) { return v.control === "haris" && (!working[v.id] || v.awaitingGo || (v.command && v.command.type === "hold")) && !(v.battery && v.battery.low); });
        if (open.length && low.length && !on.length)
            out.push(turn(true, names(open) + " no drone: " + low[0].name + " is down on low battery, and HARIS will not give it a task until a fresh pack is fitted.",
                "Fit a fresh pack and switch the drone on again, take off and hand over."));
        else if (giveTurn) out.push(giveTurn);
        else if (up.some(function (v) { return v.awaitingGo && v.control === "haris"; })) {
            var w = up.filter(function (v) { return v.awaitingGo && v.control === "haris"; })[0];
            out.push(turn(true, w.name + " is holding still and has " + (has(w) ? has(w).id : "a task") + ". When you are ready, press Fly " + (has(w) ? has(w).id : "it") + " with " + w.name + ", under 4 in this panel.",
                "Remote in your hand, throttle stick in the middle. Nothing moves until you press it."));
        }
        else if (!count("allocation") && count("tempAllocation")) out.push(turn(true, "Check the lines on the map, then press Confirm Allocation."));
        else if (ready.length) out.push(turn(true, "Press Hand over for " + ready[0].name + ", below." + (has(ready[0]) ? " It will hold still until you press Fly " + has(ready[0]).id + "." : ""),
            "Leave the throttle stick in the middle from now on: with it down, the drone drops when you take it back." + (has(ready[0]) ? "" : " It has no task, so it only holds still.")));
        else if (mine.length === up.length) {
            var k = linkFor(mine[0]);
            var all = k && k.notReadyAll && k.notReadyAll.length ? k.notReadyAll : k ? [k.notReady] : [];
            out.push(turn(true, k ? "Get " + mine[0].name + " ready to hand over: " + all.join("; ") + "." : "Switch " + mine[0].name + " to HARIS control on its own remote or app."));
        } else if (free.length && !without.length)
            out.push(turn(false, names(free.map(function (t) { return t.id; })) + " no drone yet: every drone has a task.", "Give it to a drone, under 4 in this panel, when one is free."));
        var flown = up.length - mine.length, busy = flown - idle.length;
        if (flown) out.push(turn(false, (busy > 0 ? "HARIS is flying " + busy + " drone" + (busy > 1 ? "s" : "") + (idle.length ? " and holding " + idle.length + " still" : "")
            : "HARIS is holding " + flown + " drone" + (flown > 1 ? "s" : "") + " still") + ".", "Keep the remote in your hand and the throttle stick in the middle. To take a drone back, move its mode switch to the middle, hold it for a beat, then move it back."));
        return out;
    }

    function positionOf(k) {
        var p = k.signal && k.signal.position;
        if (Array.isArray(p) && p.length >= 2) return {lat: p[0], lng: p[1]};
        return p && p.lat != null ? {lat: p.lat, lng: p.lng} : null;
    }

    function whereButtons() {
        var gps = links.map(function (k) { return {name: k.name || "the drone on " + k.address, at: positionOf(k)}; }).filter(function (g) { return g.at; });
        redraw("fm-where-body", [gps.map(function (g) { return g.name; }), !!mission.hub, !!mission.saved, mission.saved, !!mission.airborne], function () {
            var word = mission.hub ? "Move the hub to " : "I'm at ";
            return [
                mission.hub ? el("p", {class: "fm-small"}, "The hub is on the map. It marks your base: a drone that returns home goes back to where it took off, not to the hub.") : null,
                el("div", {class: "fm-buttons"},
                    gps.map(function (g, i) {
                        return el("button", {type: "button", class: mission.hub ? "" : "main", onclick: function () {
                            var now = links.map(function (k) { return {name: k.name || "the drone on " + k.address, at: positionOf(k)}; })
                                .filter(function (x) { return x.at && x.name === g.name; })[0];
                            if (now) setHub(now.at); else say("No position from " + g.name + " just now.");
                        }}, word + g.name + (mission.hub ? "" : "'s position"));
                    }),
                    el("button", {type: "button", onclick: function () { pick("Click the map where the hub should be.", setHub); }}, mission.hub ? "Move the hub: click the map" : "Click the map"),
                    el("button", {type: "button", onclick: function () { devicePosition(this); }}, "Use this computer's location")),
                mission.saved && !mission.hub ? el("div", {class: "fm-saved"},
                    el("p", {class: "fm-small"}, "Saved on this computer" + (mission.saved.savedAt ? " on " + new Date(mission.saved.savedAt).toLocaleString([], {dateStyle: "medium", timeStyle: "short"}) : "")
                        + ": a hub" + (mission.saved.fence ? ", a fence" : "") + " and " + mission.saved.tasks + " task" + (mission.saved.tasks === 1 ? "" : "s") + "."),
                    el("button", {type: "button", onclick: function () {
                        post("mission/restore").then(function (j) {
                            synced = null;
                            say(j.tasksLeftOut ? j.tasksLeftOut + " saved task" + (j.tasksLeftOut > 1 ? "s" : "") + " didn't fit the fence and were left out." : null);
                            refresh();
                        }).catch(function (e) { say(e.message); });
                    }}, "Carry on with the last mission")) : null];
        });
    }

    // What "Between drones" means with the heights typed in just now
    function layersNote() {
        var low = number("fm-cruise"), top = number("fm-top"), gap = number("fm-spacing") || 0;
        if (!gap) return "0 m: every drone flies at the flying height, so drones whose paths cross could meet.";
        if (gap < 2) return "Use 2 m or more: two drones' height readings can differ by a metre or more.";
        if (low == null || top == null || top < low) return "Each drone gets its own height, this far above the last, starting at the flying height.";
        var heights = [];
        for (var h = low; h <= top + 1e-6 && heights.length < 6; h += gap) heights.push(Math.round(h * 10) / 10);
        var all = 1 + Math.floor((top - low + 1e-6) / gap);
        return "Each drone gets its own height: " + heights.join(", ") + (all > heights.length ? "…" : "") + " m. "
            + (all === 1 ? "Only one height fits under " + top + " m, so all drones share it." : "With more than " + all + " drones, heights are shared.");
    }

    function fenceParts() {
        var locked = !!mission.airborne, has = !!fence;
        redraw("fm-fence-tools", [locked, has, fence instanceof google.maps.Circle], function () {
            if (!has) return el("p", {class: "fm-small"}, "Say where you are first. The fence starts around the hub.");
            return el("div", {class: "fm-buttons"},
                el("button", {type: "button", disabled: locked, onclick: function () {
                    drawShape("Click the corners of the fence on the map. Click the first corner again to finish.", function (corners) {
                        setFence({polygon: corners}); dirty = true;
                    });
                }}, "Draw the fence as a shape"),
                fence instanceof google.maps.Circle ? null : el("button", {type: "button", disabled: locked, onclick: function () {
                    setFence({centre: mission.hub, radius: START.radius}); dirty = true; render();
                }}, "Back to a circle round the hub"),
                el("button", {type: "button", disabled: locked, onclick: function () {
                    pick("Click the map on the tree, building or other thing to keep away from.", function (p) {
                        addArea({centre: p, radius: NO_FLY_RADIUS}); dirty = true; render();
                    });
                }}, "Add a no-fly circle"),
                el("button", {type: "button", disabled: locked, onclick: function () {
                    drawShape("Click round the edge of the no-fly area. Click the first corner again to finish.", function (corners) {
                        addArea({polygon: corners}); dirty = true;
                    });
                }}, "Draw a no-fly shape"),
                el("button", {type: "button", disabled: locked, title: "Asks OpenStreetMap what is mapped here, and a public tree height map how tall the trees are", onclick: function () { guess(this); }}, "Guess buildings and trees"));
        });
        redraw("fm-areas", [areas.map(function (a) { return a.n; }), locked], function () {
            if (!areas.length) return has ? el("p", {class: "fm-small"}, "No no-fly areas. Add one over each tree, building or wire that is taller than the flying height.") : null;
            var row = function (a) {
                return el("div", {class: "fm-row"},
                    el("input", {type: "text", value: a.label, placeholder: "What is it? e.g. birch", maxlength: 40, disabled: locked, "aria-label": "Name of no-fly area " + a.n,
                        oninput: function () { a.label = this.value; dirty = true; render(); }}),
                    a.source !== "drawn" ? el("span", {class: "fm-pill warn", title: "A guess from " + a.source + ". Check it."}, "guess: " + a.source) : null,
                    el("button", {type: "button", disabled: locked, onclick: function () {
                        a.shape.setMap(null);
                        areas = areas.filter(function (x) { return x !== a; });
                        dirty = true; render();
                    }}, "Remove"));
            };
            var mine = areas.filter(function (a) { return a.source === "drawn"; }), guessed = areas.filter(function (a) { return a.source !== "drawn"; });
            return [el("h4", {}, "No-fly areas (red on the map)"), mine.map(row),
                guessed.length ? el("details", {class: "fm-guesses"},
                    el("summary", {}, guessed.length + " guessed area" + (guessed.length > 1 ? "s" : "") + ". A guess can miss trees and wires: look round you."),
                    el("button", {type: "button", disabled: locked, onclick: function () {
                        guessed.forEach(function (a) { a.shape.setMap(null); });
                        areas = mine;
                        dirty = true; render();
                    }}, "Remove all guesses"),
                    guessed.map(row)) : null];
        });
        redraw("fm-fence-go", [locked, mission.airborne, has, dirty, !!mission.limits, vehicles.length], function () {
            if (!has) return null;
            return [
                el("button", {type: "button", class: "main", disabled: locked || (!dirty && !!mission.limits), onclick: function () { useFence(this); }},
                    mission.limits && !dirty ? "This fence is in force" : "Use this fence"),
                locked ? el("p", {class: "fm-small"}, mission.airborne + " is in the air. The fence, heights and no-fly areas can only change while every drone is on the ground.") : null,
                !locked && dirty && mission.limits && vehicles.length ? el("p", {class: "fm-small"}, "The drones will leave the mission and join again with the new fence.") : null,
                el("p", {class: "fm-small"}, "HARIS won't send a drone outside the fence, above the greatest height, or into or across a no-fly area. Each drone also keeps its own fence and its own return height. No-fly areas apply at every height. Different heights keep drones apart where their paths cross; they are not a substitute for watching them.")];
        });
        $("fm-layers").textContent = layersNote();
        ["fm-radius", "fm-top", "fm-cruise", "fm-spacing", "fm-speed"].forEach(function (id) { $(id).disabled = locked || !has; });
    }

    // The pack, in plain words: {text, bad}. b is the vehicle's "battery" from GET /vehicles.
    function packWords(b, name) {
        if (!b) return null;
        var charge = b.charge != null ? Math.round(b.charge * 100) + "% charge" : null;
        if (b.low) return {text: "Low battery: " + name + " has started its own landing, or needs landing now. HARIS has let go of it and freed its tasks, and will not take it again until a fresh pack is fitted.", bad: true};
        if (b.soon) return {text: "Bring " + name + " back now: " + (charge ? charge + ", and it lands itself at " + b.soonAt + "%" : "about " + b.left + " s of flying left")
            + (charge && b.left != null ? " (about " + b.left + " s of flying left)" : "") + ". Take over with the mode switch and land.", bad: true};
        if (b.left == null) return {text: (charge ? charge + ". " : "") + "Say below how long it flies on a pack, and HARIS will check each task against it.", bad: false};
        var left = "about " + b.left + " s of flying left" + (charge ? " (" + charge + ")" : "");
        if (b.note) return {text: b.note + ". " + left.charAt(0).toUpperCase() + left.slice(1) + ".", bad: true};
        if (b.needs == null) return {text: left.charAt(0).toUpperCase() + left.slice(1) + ".", bad: b.left <= 0};
        if (b.fits) return {text: b.task + " needs about " + b.needs + " s there and back; " + left + ".", bad: false};
        return {text: b.task + " needs about " + b.needs + " s there and back, and " + name + " has " + left
            + ". It won't fit: choose a nearer task or fit a fresh pack. HARIS will not send it.", bad: true};
    }

    function setPack(name, body, button) {
        button.disabled = true;
        post("mission/pack", Object.assign({name: name}, body)).then(function () { say(null); return refresh(); })
            .catch(function (e) { say(e.message); }).then(function () { button.disabled = false; });
    }

    // Each drone's pack figures. Drawn apart from the live rows, so that typing isn't interrupted by a fresh reading.
    function packParts() {
        var packs = vehicles.map(function (v) {
            var b = v.battery || {};
            return {name: v.name, seconds: b.flightSeconds || null, landsAt: b.landsAt != null ? Math.round(b.landsAt * 100) : 35, air: inAir(v)};
        });
        redraw("fm-packs", [packs], function () {
            if (!packs.length) return [];
            return el("details", {class: "fm-packs", open: packs.some(function (k) { return !k.seconds; })}, el("summary", {}, "Battery packs"),
                packs.map(function (k, i) {
                    var a = "fm-pack-s-" + i, c = "fm-pack-l-" + i;
                    return el("div", {class: "fm-pack"}, el("b", {}, k.name),
                        el("label", {}, "flies for ", el("input", {id: a, type: "number", min: 20, max: 3600, step: 5, value: k.seconds, placeholder: "?", "aria-label": k.name + ": seconds of flying on a full pack"}), " s on a full pack,"),
                        el("label", {}, "lands itself at ", el("input", {id: c, type: "number", min: 0, max: 80, step: 5, value: k.landsAt, "aria-label": k.name + ": the charge at which it lands itself, percent"}), " %"),
                        el("div", {class: "fm-buttons"},
                            el("button", {type: "button", onclick: function () {
                                setPack(k.name, {flightSeconds: Number($(a).value) || 0, landsAt: Number($(c).value)}, this);
                            }}, "Save"),
                            el("button", {type: "button", disabled: k.air, onclick: function () { setPack(k.name, {newPack: true}, this); }}, "Fresh pack fitted")));
                }),
                el("p", {class: "fm-small"}, "The flight time is yours to judge, from a hover or a past flight: HARIS only counts down from it. Time is counted from take-off, and from the charge the drone reports if it reports one. Estimates add a quarter. Press Fresh pack fitted after changing a pack."));
        });
    }

    function droneParts() {
        var rows = vehicles.map(function (v) {
            var k = linkFor(v);
            return {id: v.id, name: v.name, link: v.link, stored: alone(v) ? onItsPath(v) : null, control: v.control, air: inAir(v), state: v.flightState, notReady: k ? k.notReady || null : undefined,
                reasons: !k ? [] : k.notReadyAll && k.notReadyAll.length ? k.notReadyAll : k.notReady ? [k.notReady] : [],
                address: k && k.address, board: k && k.board, message: v.message || null, again: !!v.needsHandover,
                waiting: waitingFor(v), pack: packWords(v.battery, v.name), low: !!(v.battery && v.battery.low), soon: !!(v.battery && v.battery.soon),
                team: v.team || null, mates: (v.members || []).filter(function (m) { return !m.flying; }), spent: !!v.spent, home: v.home || null,
                height: mission.limits && mission.limits.layerSpacing && v.flyingHeight != null ? v.flyingHeight : null};
        });
        var others = links.filter(function (k) { return !k.id; }).map(function (k) {
            return {address: k.address, name: k.name, heard: k.heard != null && k.heard <= 10, radio: !!k.radio, known: k.known !== false, board: !!k.board,
                problem: k.problem || null, running: k.running !== false};
        });
        redraw("fm-drones-body", [rows, others, helper, !!mission.limits], function () {
            var out = [];
            rows.forEach(function (r) {
                var state = r.team && r.link === "lost" && !r.air ? ["Switched off", ""] : r.home && r.control === "haris" ? [r.home.there ? "Holding over its take-off spot: take over and land" : "Coming back by itself", r.home.why === "battery" ? "bad" : "warn"]
                    : r.spent ? [r.air ? "Pack nearly empty: land it" : "Pack used: fit a fresh one", "bad"] : r.stored ? [r.stored, r.link === "ok" ? "ok" : "warn"] : r.link === "lost" ? ["Link lost", "bad"] : r.low ? [r.air ? "Low battery: HARIS has let go" : "Low battery: fit a fresh pack", "bad"] : r.soon ? ["Battery nearly at its landing charge", "bad"] : r.again ? ["It came back: hand over again", "warn"]
                    : r.waiting ? ["Waiting for the hand-over", "warn"] : r.control === "haris" ? ["HARIS is flying it", "ok"] : r.air ? ["You are flying it", "warn"] : ["On the ground", ""];
                out.push(el("div", {class: "fm-drone"},
                    el("div", {class: "fm-head"}, el("b", {}, r.team ? r.id + ": " + r.name : r.name), el("span", {class: "fm-pill " + state[1]}, state[0]),
                        r.height != null ? el("span", {class: "fm-pill"}, "flies at " + r.height + " m") : null,
                        el("a", {href: "drone.html?id=" + encodeURIComponent(r.id), target: "haris-drone-" + r.id}, "Drone screen")),
                    r.address ? el("div", {class: "fm-buttons"},
                        r.control === "haris"
                            ? el("button", {type: "button", onclick: function () { handOver(r, "hold", this); }}, "Hold still")
                            : el("button", {type: "button", class: "main", disabled: !!r.notReady, onclick: function () { handOver(r, "handover", this); }}, "Hand over to HARIS")) : null,
                    r.address && r.reasons.length && r.control !== "haris" ? el("div", {class: "fm-why"},
                        el("b", {}, "Hand over is switched off. " + (r.reasons.length > 1 ? "These " + r.reasons.length + " things come first:" : "This comes first:")),
                        el("ul", {}, r.reasons.map(function (w) { return el("li", {}, w.charAt(0).toUpperCase() + w.slice(1)); }))) : null,
                    r.team ? el("p", {class: "fm-small"}, "Tag team: " + r.name + " is " + r.id + " now. " + r.mates.map(function (m) {
                        return m.name + (m.spent ? " needs a fresh pack" : m.seen ? " is waiting" : " hasn't flown yet"); }).join("; ") + ".") : null,
                    r.pack ? el("p", {class: "fm-small" + (r.pack.bad ? " fm-bad" : "")}, r.pack.text) : null,
                    r.message && !r.low ? el("p", {class: "fm-small"}, r.message) : null,
                    r.address === undefined && r.control !== "haris" && !r.low ? el("p", {class: "fm-small"}, "Hand this one over on its own remote or app.") : null));
            });
            others.forEach(function (o) {
                var why = !o.running ? "the radio link can't be opened"
                    : !o.heard ? (o.radio ? "the radio is on, but no drone answers yet" : "nothing heard yet")
                    : o.board && !o.known ? "this drone hasn't been set up on this computer"
                    : o.problem ? o.problem
                    : !mission.limits ? "the fence isn't set yet" : "joining";
                out.push(el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, o.name || o.address), el("span", {class: "fm-pill"}, "Not joined")),
                    el("p", {class: "fm-small"}, "Why: " + why + ".")));
            });
            if (!out.length) out.push(el("p", {class: "fm-small"}, !mission.limits ? "Drones can join once the fence is in force."
                : helper ? "No drone yet. Switch one on: a drone that has been set up joins by itself." : "No drone yet, and the drone helper isn't running on this computer."));
            out.push(el("p", {class: "fm-small"}, el("a", {href: "fleet.html", target: "haris-drones"}, "Drones page"), " to set up or calibrate a drone, or to add a radio link."));
            return out;
        });
    }

    // ----- Repeating a path that was flown with the remote (server: FlownPath) -----

    var chosenPath = null, pathLine = null, pathStart = null, pathKey = null;

    function pathDo(what, body, button) {
        button.disabled = true;
        return post("mission/path", Object.assign({"do": what}, body)).then(function () { say(null); return refresh(); })
            .catch(function (e) { say(e.message); return refresh(); }).then(function () { button.disabled = false; });
    }

    /** The speed to repeat a path at: a plotted one has its own, beside it under 4; the others use the box under 5. */
    function pathSpeed(p) {
        return p && p.plotted && mission.plotSpeed != null ? mission.plotSpeed : number("fm-path-speed");
    }

    function thePath() {
        var paths = mission.paths || [];
        var flying = vehicles.map(function (v) { return pathOf(v).flying; }).filter(Boolean)[0];
        return paths.filter(function (p) { return p.id === flying; })[0] || paths.filter(function (p) { return p.id === chosenPath; })[0] || paths[0] || null;
    }

    /** Recorded before the flight the drone is on now (or before it was last armed). */
    function fromEarlier(p) {
        var ids = Object.keys(p.earlier || {});
        return ids.length > 0 && ids.every(function (id) { return p.earlier[id]; });
    }

    function pathOf(v) { return v.path || {}; }

    /** What a drone on its stored path is doing, as far as anyone here can know. */
    function onItsPath(v) {
        if (!unheard(v)) return "Flying its stored path by itself";
        var since = Math.round(v.secondsSinceTelemetry || 0), x = pathOf(v), speed = v.stored.speed;
        // Counted from the last point it was heard to pass, with a little for slowing down at the corners
        var left = x.metresLeft != null && speed ? x.metresLeft / speed * 1.2 + 5 - since : null;
        return "Flying its stored path, not heard for " + time(since) + (left == null ? "" : left > 0 ? ". It should reach the end within " + time(Math.ceil(left / 5) * 5) : ". It should be hovering at the end by now");
    }

    function stopPath(v, button) {
        button.disabled = true;
        post("vehicles/" + encodeURIComponent(v.id) + "/command", {type: "hold"}).catch(function (e) { say("That didn't get through: " + e.message + " Take over with the mode switch."); })
            .then(function () { button.disabled = false; return refresh(); });
    }

    var pathFlown = null, pathEnd = null, FLOWN = "#2e9d5b";

    /** The part of this path that has been flown: {line, whether that is all of it, where the drone is on it now}, or null. */
    function flownOf(p) {
        var on = vehicles.filter(function (v) { return pathOf(v).flying === p.id; })[0];
        if (on) return {line: pathOf(on).flown || [], done: false, at: pathOf(on).toStart ? null : pathOf(on).at};
        var last = vehicles.filter(function (v) { return !pathOf(v).flying && pathOf(v).last === p.id; })[0];
        return last ? {line: pathOf(last).flown || [], done: !!pathOf(last).finished, at: null} : null;
    }

    /** A letter on a pole: tall enough to be seen above a drone that is standing on the spot, and it hides nothing. */
    function pathMark(at, letter, title, done) {
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="58"><path d="M12 24V58" stroke="#fff" stroke-width="3"/><path d="M12 24V58" stroke="' + (done ? FLOWN : "#003b46") + '" stroke-width="1.5"/><circle cx="12" cy="12" r="10.5" fill="' + (done ? FLOWN : "#003b46") + '" stroke="#fff" stroke-width="2"/>'
            + '<text x="12" y="16.5" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="700" fill="#fff">' + letter + "</text></svg>";
        return new google.maps.Marker({map: map, position: at, clickable: false, title: title, optimized: false,
            icon: {url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), anchor: new google.maps.Point(12, 58)}});
    }

    /** The path: blue still to fly, green flown. S is its start and E its end, with a tick once all of it has been flown. A plotted one ends where the drone set out. */
    function drawPath(p) {
        var flown = p && flownOf(p), key = p ? JSON.stringify([p.id, flown && [flown.line.length, flown.done, flown.at]]) : null;
        if (key === pathKey) return;
        pathKey = key;
        [pathLine, pathFlown, pathStart, pathEnd].forEach(function (x) { if (x) x.setMap(null); });
        pathLine = pathFlown = pathStart = pathEnd = null;
        if (!p) return;
        var pts = p.line.map(function (x) { return {lat: x[0], lng: x[1]}; }), done = !!flown && flown.done, behind = [], apart = p.open > 2 && !p.plotted;
        pathLine = new google.maps.Polyline({map: map, path: pts, strokeColor: "#00b8d4", strokeWeight: 5, strokeOpacity: 0.9, clickable: false, zIndex: 5,
            icons: [{icon: {path: "M -2,2 0,-2 2,2", strokeColor: "#003b46", strokeWeight: 2, scale: 1.6}, offset: "40px", repeat: "70px"}]});
        if (flown && flown.line.length) {
            behind = flown.line.map(function (x) { return {lat: x[0], lng: x[1]}; });
            if (flown.at) behind.push({lat: flown.at[0], lng: flown.at[1]});
            pathFlown = new google.maps.Polyline({map: map, path: behind, strokeColor: FLOWN, strokeWeight: 8, strokeOpacity: 1, clickable: false, zIndex: 6});
        }
        pathStart = pathMark(pts[0], done && !apart && !p.plotted ? "\u2713" : "S", "Start of the path", done);
        if (p.plotted && done) pathEnd = pathMark(behind[behind.length - 1], "\u2713", "Finished: the drone holds here", true);
        if (apart) pathEnd = pathMark(pts[pts.length - 1], done ? "\u2713" : "E", done ? "Finished: the drone holds here" : "End of the path: the drone holds here", done);
    }

    // What is said aloud about paths, once each: the person is looking at the drone. HarisVoice (voice.js) does the speaking, if it is there
    var saidPath = {};

    function pathWords(name, note) {
        var words = note.replace(/^Not started: /, "path not started, ").replace(/^Path stopped: /, "path stopped, ").replace(/^Path finished\. It is holding where your path ended/, "path finished, holding")
            .replace(/^Path kept/, "path kept").replace(/^Nothing kept: /, "nothing kept, ");
        return name + ", " + words.replace(/(\d) m\/s\b/g, "$1 metres a second").replace(/(\d) m\b/g, "$1 metres").replace(/(\d) s\b/g, "$1 seconds");
    }

    function sayPaths() {
        vehicles.forEach(function (v) {
            var x = pathOf(v), was = saidPath[v.id], now = {recording: !!x.recording, flying: x.flying || null, noteAt: x.noteAt || 0};
            saidPath[v.id] = now;
            if (guiding() && mission.guided.vehicle === v.id) return;      // sayGuided has it
            if (!was || !window.HarisVoice) return;
            if (now.recording && !was.recording) window.HarisVoice.say(v.name + ", recording");
            if (now.flying && !was.flying) window.HarisVoice.say(v.name + ", path started" + (x.earlier ? ". It is from an earlier flight, so it may be a few metres out" : ""), true);
            if (now.noteAt > was.noteAt && x.note) window.HarisVoice.say(pathWords(v.name, x.note), true);
        });
    }

    // ----- A flight worked from a switch on the remote (server: GuidedFlight) -----

    var saidGuided = null;

    /** Whether one is going on. */
    function guiding() { return !!mission.guided && mission.guided.step !== "OVER"; }

    /** The server decides what is said and when; each line is said once. Lines from before this page was opened are left. */
    function sayGuided() {
        var lines = (mission.guided && mission.guided.lines) || [], last = lines.length ? lines[lines.length - 1].id : 0;
        if (saidGuided !== null && window.HarisVoice) lines.forEach(function (x) { if (x.id > saidGuided) window.HarisVoice.say(mission.guided.name + ", " + x.text, x.urgent); });
        saidGuided = last;
    }

    function guidedSteps() {
        if (!guiding()) {
            // Only paths on the map, nobody in the air, and a switch that is known: that is started before the take-off
            var tasks = mission.pathTasks || [], given = null, ground = vehicles.filter(function (v) { return v.link !== "lost" && (mission.switches || {})[v.id]; })[0];
            if (!ground || vehicles.some(inAir)) return null;
            given = ownTask(ground);
            if (!given && (!tasks.length || tasks.length !== taskCount())) return null;
            if (given && (mission.openTasks || []).length && vehicles.length > 1) return null;      // there is more to share out first
            return [turn(true, "Press Start for " + ground.name + " under \"From the remote\", then take off.", "SD in the middle first. After that you don't need the laptop until you have landed."
                + (given ? " Or without SD: take off, hold in Loiter, press Hand over to HARIS and then Fly " + given.id + "." : ""))];
        }
        var g = mission.guided, haris = g.step === "HANDING_OVER" || g.step === "FLYING";
        return [turn(!haris, (g.prompt || "Waiting for " + g.name) + ".", g.detail)];
    }

    function taskOf(v) { return (mission.pathTasks || []).filter(function (t) { return t.drones.indexOf(v.id) >= 0; })[0] || null; }

    /** The ordinary task this drone has been given, such as a patrol. */
    function ownTask(v) { return (mission.tasks || []).filter(function (t) { return !t.setAside && t.drones.indexOf(v.id) >= 0; })[0] || null; }

    /** One position of a newly found switch, for the person to compare with the switch in their hand. */
    function checkSwitch(r) {
        var all = {FLY: ["towards you", "HARIS FLIES"], MIDDLE: ["in the middle", "YOU FLY"], RECORD: ["away from you", "RECORDS"]}, is = all[r.check.position];
        var answer = function (right) { return function () { pathDo("checkSwitch", {position: r.check.position, right: right}, this); }; };
        return [el("p", {}, r.check.there ? "HARIS reads SD as " : "Put SD " + is[0] + ". It should read ", el("b", {}, is[1]), r.check.there ? ". Is SD " + is[0] + "?" : all[r.reads] ? ", and reads " + all[r.reads][1] + " now." : "."),
            el("div", {class: "fm-buttons"}, el("button", {type: "button", class: "main", disabled: !r.check.there, onclick: answer(true)}, "Yes, SD is " + is[0]),
                el("button", {type: "button", onclick: answer(false)}, "No, start again"))];
    }

    function remoteParts() {
        sayGuided();
        var g = mission.guided, on = guiding(), chosen = thePath(), p = chosen, tasks = mission.pathTasks || [], switches = mission.switches || {};
        var rows = vehicles.filter(function (v) { return v.link !== "lost" && linkFor(v); }).map(function (v) {
            var own = taskOf(v) ? null : ownTask(v);
            var t = taskOf(v) || own || tasks.filter(function (x) { return !x.path && !x.drones.length; })[0];      // its own, or one still waiting to be recorded
            return {id: v.id, name: v.name, channel: switches[v.id] || null, task: t && t.id, taskPath: t && t.path, ordinary: !!own, mine: on && g.vehicle === v.id, check: on && g.vehicle === v.id ? g.check : null, reads: on && g.vehicle === v.id ? g.position : null};
        });
        redraw("fm-remote", [rows, on, on && [g.step, g.position], !on && g && g.prompt, tasks, p && [p.id, p.problem], !!mission.limits], function () {
            if (!rows.length && !tasks.length && !mission.limits) return null;
            var place = {RECORD: "away: record", MIDDLE: "middle: you fly", FLY: "towards: HARIS flies"};
            return [el("h4", {}, "From the remote, with switch SD"),
                el("p", {class: "fm-small"}, "Away from you records, the middle is you flying, towards you has HARIS fly the path or the task the drone has been given. Turn on Spoken updates, the last card in this panel, first: HARIS tells you each step."),
                rows.map(function (r) {
                    if (r.mine) return el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, r.name), el("span", {class: "fm-pill ok"}, g.step === "LEARN" || g.step === "CHECK" ? "Finding the switch" : "SD " + (place[g.position] || "not heard yet"))),
                        r.check ? checkSwitch(r) : null,
                        el("div", {class: "fm-buttons"}, el("button", {type: "button", onclick: function () { pathDo("stopGuide", {}, this); }}, "Stop, back to the laptop")));
                    var known = r.task ? r.taskPath : p && !p.problem && p.id, start = function (body, button) { pathDo("guide", Object.assign({vehicle: r.id, speed: pathSpeed(p)}, body), button); };
                    return el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, r.name)),
                        el("div", {class: "fm-buttons"}, !r.channel ? el("button", {type: "button", class: "main", disabled: on, onclick: function () { pathDo("findSwitch", {vehicle: r.id}, this); }}, "Find the switch")
                            : [el("button", {type: "button", class: "main", disabled: on, onclick: function () { start(r.task ? {task: r.task} : {record: true}, this); }}, !r.task ? "Start with a new path" : (r.taskPath || r.ordinary ? "Start: fly " : "Start: record ") + r.task),
                               r.ordinary ? el("button", {type: "button", disabled: on, onclick: function () { start({record: true}, this); }}, "Start with a new path") : null,
                               !r.task && known ? el("button", {type: "button", disabled: on, onclick: function () { start({path: p.id}, this); }}, "Start with the blue path") : null,
                               el("button", {type: "button", disabled: on, onclick: function () { pathDo("findSwitch", {vehicle: r.id}, this); }}, "Find the switch again")]),
                        el("p", {class: "fm-small"}, r.channel ? "SD is on channel " + r.channel + ". Start on the ground, with SD in the middle." : "Once, on the ground with the motors off and the drone on its battery: HARIS finds out which channel SD is on."));
                }),
                !on && g && g.prompt ? el("p", {class: "fm-small"}, g.prompt + ".") : null,
                el("div", {class: "fm-buttons"},
                    el("button", {type: "button", disabled: !mission.limits, onclick: function () { pick("Click the map where the path should start.", function (at) { pathDo("task", at, {}); }); }}, "Add a path to record: click its start"),
                    p && !tasks.some(function (t) { return t.path === p.id; }) ? el("button", {type: "button", onclick: function () { pathDo("task", {path: p.id}, this); }}, "Make the blue path a task") : null),
                tasks.map(function (t) {
                    return el("p", {class: "fm-small"}, el("b", {}, t.id), ": " + (!t.path ? "to be recorded" : t.flown ? "flown" : "not flown yet")
                        + (t.drones.length ? ", given to " + t.drones.map(function (id) { return (vehicles.filter(function (v) { return v.id === id; })[0] || {name: id}).name; }).join(", ") : "")
                        + ". Being given a path never makes a drone move. ",
                        t.drones.length ? null : rows.filter(function (r) { return !taskOf(r); }).map(function (r) {
                            return el("button", {type: "button", onclick: function () { post("mission/give", {task: t.id, vehicle: r.id}).then(refresh).catch(function (e) { say(e.message); }); }}, "Give " + t.id + " to " + r.name);
                        }));
                })];
        });
    }

    function pathParts() {
        sayPaths();
        remoteParts();
        var paths = mission.paths || [], p = thePath();
        drawPath(p);
        var rows = vehicles.filter(about).map(function (v) {
            var x = pathOf(v);
            return {id: v.id, name: v.name, stored: alone(v) ? onItsPath(v) : null, recording: !!x.recording, seconds: x.recordedSeconds, metres: x.recordedMetres, height: x.height, gaps: x.gaps, flying: x.flying || null,
                reached: x.reached, of: x.of, toStart: !!x.toStart, finished: !x.flying && !!x.finished && !!p && x.last === p.id, note: x.note || null, haris: v.control === "haris", why: p && p.notReady ? p.notReady[v.id] || null : null};
        });
        redraw("fm-paths-body", [rows, !!p], function () {
            if (!rows.length) return el("p", {class: "fm-small"}, "When a drone has joined, you can record what you fly and have HARIS fly the same path.");
            return rows.map(function (r) {
                return el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, r.name),
                    r.recording ? el("span", {class: "fm-pill bad"}, "Recording") : r.flying ? el("span", {class: "fm-pill ok"}, r.toStart ? "Going to the start" : "Repeating: point " + r.reached + " of " + r.of)
                        : r.finished ? el("span", {class: "fm-pill ok"}, "\u2713 Finished") : null),
                    r.recording ? el("p", {class: "fm-small" + (r.gaps ? " fm-bad" : "")}, r.metres + " m in " + r.seconds + " s" + (r.gaps ? ". The link dropped " + r.gaps + " time" + (r.gaps > 1 ? "s" : "") : "")
                        + (r.seconds ? "" : ". It starts when the drone reads half a metre or more") + ". Height now: " + (r.height == null ? "?" : r.height.toFixed(1)) + " m") : null,
                    r.stored ? el("p", {class: "fm-small"}, r.stored + ".") : null,
                    r.note && !r.recording && !r.flying ? el("p", {class: "fm-small" + (/^(Nothing kept|Not started|Path stopped)/.test(r.note) ? " fm-bad" : "")}, r.note + ".") : null,
                    el("div", {class: "fm-buttons"},
                        r.recording ? el("button", {type: "button", class: "main", onclick: function () { pathDo("stopRecording", {vehicle: r.id}, this).then(function () { chosenPath = null; render(); }); }}, "Stop recording")
                            : r.flying ? el("button", {type: "button", class: "main", onclick: function () { stopPath(r, this); }}, "Stop and hold here")
                            : [r.haris ? null : el("button", {type: "button", onclick: function () { pathDo("record", {vehicle: r.id}, this); }}, "Record what I fly"),
                               p ? el("button", {type: "button", class: r.why ? "" : "main", onclick: function () {
                                   pathDo("fly", {vehicle: r.id, path: p.id, speed: pathSpeed(p)}, this);
                               }}, "Fly this path") : null]),
                    p && r.why && !r.recording && !r.flying ? el("p", {class: "fm-small"}, "Not yet: " + r.why + ".") : null);
            });
        });
        redraw("fm-paths-list", [paths.map(function (x) { return [x.id, x.problem, x.warning, fromEarlier(x)]; }), p && p.id], function () {
            return paths.map(function (x) {
                var when = new Date(x.recordedAt), old = fromEarlier(x) || Date.now() - x.recordedAt > 15 * 60000;
                return el("div", {class: "fm-drone"},
                    el("label", {class: "fm-head"}, el("input", {type: "radio", name: "fm-path", checked: x === p, onclick: function () { chosenPath = x.id; render(); }}),
                        el("b", {}, when.toLocaleString([], {dateStyle: "medium", timeStyle: "short"})), " " + x.drone + ", " + x.metres + " m"),
                    x !== p ? null : [
                        x.plotted ? el("p", {class: "fm-small"}, "Plotted on the map. HARIS flies it at " + x.highest.toFixed(0) + " m, from where the drone is, along the blue line (S is its first corner) and back.")
                        : el("p", {class: "fm-small"}, "Flown at " + x.lowest.toFixed(1) + " to " + x.highest.toFixed(1) + " m high" + (x.source === "log" ? ", from the drone's own log" : "")
                            + (x.gaps ? ". " + x.gaps + " gap" + (x.gaps > 1 ? "s" : "") + " in the recording, the longest " + x.longestGap + " s" : "") + ". The line is what HARIS will fly, blue until it has been flown and then green. S is the start" + (x.open > 2 ? " and E the end." : ".")
                            + (x.open > 2 ? " It ends " + x.open + " m from its start, and HARIS will hold there." : "")),
                        x.problem ? el("p", {class: "fm-small fm-bad"}, "HARIS won't fly it: " + x.problem + ".") : null,
                        x.warning ? el("p", {class: "fm-small fm-bad"}, x.warning + ".") : null,
                        old && !x.plotted ? el("p", {class: "fm-small fm-bad"}, (fromEarlier(x) ? "Not from this flight. " : "Not from just now. ")
                            + "GPS can place it a few metres to one side, more so if the drone has been switched off since, and heights count from the last take-off. Best recorded afresh; otherwise take off from the same spot and leave more room.") : null,
                        el("button", {type: "button", onclick: function () { pathDo("delete", {path: x.id}, this); }}, "Delete this path")]);
            });
        });
    }

    // ----- A path plotted on the map (FieldMission.plot) -----

    var storing = false;
    var plotting = null;        // {points, line} while the person is clicking corners

    function time(s) {
        s = Math.round(s);
        if (s < 90) return s + " s";
        s = Math.round(s / 10) * 10;
        return Math.floor(s / 60) + " min" + (s % 60 ? " " + s % 60 + " s" : "");
    }

    function plotLength() {
        var m = 0, p = plotting.points;
        for (var i = 1; i < p.length; i++) m += google.maps.geometry && google.maps.geometry.spherical
            ? google.maps.geometry.spherical.computeDistanceBetween(new google.maps.LatLng(p[i - 1]), new google.maps.LatLng(p[i]))
            : Math.hypot((p[i].lat - p[i - 1].lat) * 111320, (p[i].lng - p[i - 1].lng) * 111320 * Math.cos(p[i].lat * Math.PI / 180));
        return Math.round(m);
    }

    function plotEnd() {
        if (plotting && plotting.line) plotting.line.setMap(null);
        plotting = null;
        cancelPick();
    }

    function plotStart() {
        plotEnd();
        plotting = {points: [], line: new google.maps.Polyline({map: map, path: [], strokeColor: COLOURS.draft, strokeWeight: 4, clickable: false, zIndex: 6})};
        var listener = google.maps.event.addListener(map, "click", function (e) {
            plotting.points.push(point(e.latLng));
            plotting.line.setPath(plotting.points);
            render();
        });
        map.setOptions({draggableCursor: "crosshair"});
        picking = {what: "Click the map at each corner of the path, in the order to fly them. Then press Done, under 4 in this panel.", listener: listener};
        render();
    }

    function plotDone(button) {
        button.disabled = true;
        var points = plotting.points.map(function (p) { return [p.lat, p.lng]; });
        post("mission/path", {"do": "plot", points: points}).then(function () { plotEnd(); chosenPath = null; say(null); return refresh(); })
            .catch(function (e) { say(e.message + ". Move the corners inside the fence and clear of the no-fly areas, or press Cancel."); button.disabled = false; });
    }

    /** The check that can be read before take-off, as lines of {text, bad}. */
    function plotCheck(p) {
        var c = p.check || {}, out = [];
        if (p.broken) return [{text: "HARIS can't read this path. Delete it, below, and plot it again.", bad: true}];
        if (c.noFence) return [{text: "This path is from an earlier mission. Set the fence first, under 2, and HARIS checks it again.", bad: false, note: true}];
        out.push(p.problem ? {text: "HARIS won't fly it: " + p.problem + ".", bad: true} : {text: "The path is inside the fence and clear of the no-fly areas.", bad: false});
        out.push({text: "Flown at " + c.height + " m, under the " + c.maxAltitude + " m limit.", bad: false});
        (c.drones || []).forEach(function (d) {
            var line = d.name + ": " + d.metres + " m from where it is, round the path and back. About " + time(d.seconds) + " at " + c.speed + " m/s, landing included.";
            if (d.droneOutside) return out.push({text: d.name + " itself reads as " + d.droneOutside + (d.fromHub != null ? ", " + d.fromHub + " m from the hub" : "")
                + ". The path may be fine: it is the drone's own position that is not. Indoors or with poor GPS it can read far from where it is, so take it outside, wait for a good fix and look again. If it really is there, move the hub or widen the fence.", bad: true});
            if (d.problem) return out.push({text: line + " But the way from " + d.name + " to the path and back is not clear: " + d.problem + ". Move the drone nearer before take-off, or plot the path nearer.", bad: true});
            var own = d.ownFence || {};
            if (!own.known) out.push({text: "HARIS can't read " + d.name + "'s own fence, which the drone keeps whatever HARIS says. This trip goes " + own.reach + " m from where it stands"
                + (own.height != null ? " at " + own.height + " m" : "") + ": check that its own fence is wider and higher than that, on the Drones page.", bad: false, note: true});
            else if (!own.enabled) out.push({text: d.name + "'s own fence is switched off, so only HARIS's fence holds it.", bad: false, note: true});
            else if (own.radius != null && own.reach > own.radius - 3) out.push({text: d.name + "'s own fence is " + own.radius + " m round where it took off, and this trip goes " + own.reach
                + " m out: the drone would stop there and land or come home by itself. Plot a shorter path, or widen its fence on the Drones page.", bad: true});
            else if (own.top != null && own.height > own.top - 3) out.push({text: d.name + "'s own height limit is " + own.top + " m, and it would fly this at " + own.height + " m: lower the flying height, under 2.", bad: true});
            else out.push({text: "Inside " + d.name + "'s own fence too" + (own.radius != null ? " (" + own.radius + " m round where it took off; this trip goes " + own.reach + " m out)" : "") + ".", bad: false});
            if (d.packSeconds == null) return out.push({text: line + " Say how long " + d.name + " flies on a pack, under Battery packs, and HARIS will check the path against it.", bad: false});
            if (d.seconds > d.packSeconds) return out.push({text: line + " Too long for one pack (" + time(d.packSeconds) + "): plot a shorter path.", bad: true});
            if (d.left != null && d.seconds > d.left) return out.push({text: line + " It fits a full pack, but the one in " + d.name + " has about " + time(d.left) + " left: fit a fresh pack first.", bad: true});
            out.push({text: line + " That fits one pack (" + time(d.packSeconds) + ").", bad: false});
        });
        if (mission.storePaths) {
            vehicles.filter(function (v) { return v.link !== "lost" && v.stored && v.stored.why; }).forEach(function (v) {
                out.push({text: "It can't be stored on " + v.name + ": " + v.stored.why + ".", bad: true}); });
            out.push({text: "Stored on the drone: once it has set off, it flies to the end and hovers there, even if the laptop can't hear it. Then neither this page nor SD can stop it for certain. The mode switch always can.", bad: false, note: true});
            if ((c.drones || []).some(function (d) { return d.packSeconds == null; })) out.push({text: "Nobody can call it back early while it isn't heard, so say how long a pack lasts, under Battery packs, before a long path.", bad: false, note: true});
        }
        out.push({text: "Leave clear space. GPS can put the drone a metre or more to one side of the line on the picture, so keep the path at least 5 m from trees, buildings and people.", bad: false, note: true});
        if (c.fromHub) out.push({text: "From the hub, round the path and back: " + c.fromHub.metres + " m, about " + time(c.fromHub.seconds) + " at " + c.speed + " m/s. HARIS checks it against the pack when a drone has joined.", bad: false});
        return out;
    }

    function giveTask(task, vehicle, button) {
        button.disabled = true;
        post("mission/give", vehicle ? {task: task, vehicle: vehicle} : {task: task}).then(function () { say(null); return refresh(); })
            .catch(function (e) { say(e.message); }).then(function () { button.disabled = false; });
    }

    function plotParts() {
        if (plotting && !picking) plotEnd();                // Cancel was pressed
        var chosen = thePath(), p = chosen && chosen.plotted ? chosen : null;
        var others = (mission.paths || []).filter(function (x) { return x.plotted && (!p || x.id !== p.id); });
        var busy = vehicles.some(function (v) { return !!pathOf(v).flying; });
        var speedRow = $("fm-plot-speed-row"), speedBox = $("fm-plot-speed");
        speedRow.hidden = !p || !mission.limits || !!plotting;
        speedBox.max = Math.min(5, (mission.limits && mission.limits.maxSpeed) || 5);
        speedBox.disabled = busy;
        if (document.activeElement !== speedBox && mission.plotSpeed != null) speedBox.value = mission.plotSpeed;
        var storeBox = $("fm-store");
        $("fm-store-row").hidden = !mission.limits || !!plotting;
        storeBox.disabled = busy || vehicles.some(inAir);
        if (!storing) storeBox.checked = !!mission.storePaths;
        var rows = !p || p.broken ? [] : vehicles.filter(about).map(function (v) {
            var s = v.stored || {}, there = s.path === p.id && s.speed === mission.plotSpeed ? s.load || {state: "loading"} : null;
            return {id: v.id, name: v.name, stored: alone(v) ? onItsPath(v) : null, storing: pathOf(v).flying && mission.storePaths ? s.phase || "loading" : null,
                cant: s.why || null, load: there, ok: !unheard(v), air: inAir(v), flying: !!pathOf(v).flying, reached: pathOf(v).reached, of: pathOf(v).of, why: p.notReady ? p.notReady[v.id] || null : null};
        });
        var draft = plotting ? [plotting.points.length, plotLength()] : null;
        var names = {}, flownBy = {};
        var heldBy = {}, waitBy = {};
        vehicles.forEach(function (v) { names[v.id] = v.name; flownBy[v.id] = v.control === "haris" && inAir(v); waitBy[v.id] = flownBy[v.id] && !!v.awaitingGo;
            heldBy[v.id] = flownBy[v.id] && !waitBy[v.id] && !!v.command && v.command.type === "hold"; });
        var taskRows = (mission.tasks || []).filter(function (t) { return !t.setAside; }).map(function (t) {
            return {id: t.id, kind: t.kind, has: t.drones.map(function (d) { return names[d] || d; }), flier: t.drones.filter(function (d) { return flownBy[d]; })[0] || null, held: t.drones.some(function (d) { return heldBy[d]; }), wait: t.drones.some(function (d) { return waitBy[d]; }), started: t.drones.some(function (d) { return flownBy[d]; }),
                give: vehicles.filter(function (v) { return v.link !== "lost" && !(v.battery && v.battery.low) && t.drones.indexOf(v.id) < 0; }).map(function (v) { return {id: v.id, name: v.name}; })};
        });
        redraw("fm-plot-body", [draft, p && [p.id, plotCheck(p)], rows, taskRows, !!mission.limits, others.length, busy, mission.plotSpeed, !!mission.storePaths], function () {
            if (!mission.limits) return el("p", {class: "fm-small"}, "Set the fence first. Then you can click a path on the map and HARIS checks it before anyone takes off.");
            if (plotting) return [
                el("p", {class: "fm-small"}, draft[0] ? draft[0] + " corner" + (draft[0] > 1 ? "s" : "") + ", " + draft[1] + " m so far. The drone flies there from wherever it is, and comes back afterwards."
                    : "Click the map where the path should begin."),
                el("div", {class: "fm-buttons"},
                    el("button", {type: "button", class: "main", id: "fm-plot-done", disabled: draft[0] < 2, onclick: function () { plotDone(this); }}, "Done"),
                    el("button", {type: "button", disabled: !draft[0], onclick: function () { plotting.points.pop(); plotting.line.setPath(plotting.points); render(); }}, "Undo last corner"),
                    el("button", {type: "button", onclick: function () { plotEnd(); render(); }}, "Cancel"))];
            var out = [];
            if (p) {
                out.push(el("p", {class: "fm-small"}, el("b", {}, "Check before take-off"), " for the blue path, " + p.metres + " m long:"));
                out.push(el("ul", {class: "fm-plan"}, plotCheck(p).map(function (l) { return el("li", {class: l.bad ? "fm-bad" : l.note ? "fm-note-line" : "fm-good"}, l.text); })));
                rows.forEach(function (r) {
                    if (mission.storePaths && !r.flying && !r.cant && r.ok) out.push(storeRow(r, p));
                    out.push(el("div", {class: "fm-buttons"}, r.flying
                        ? el("button", {type: "button", class: "fm-stop", onclick: function () { stopPath(r, this); }}, "Stop " + r.name + " and hold here")
                        : el("button", {type: "button", class: "main", disabled: !!r.why, onclick: function () {
                            pathDo("fly", {vehicle: r.id, path: p.id}, this); }}, "Fly it with " + r.name + " at " + mission.plotSpeed + " m/s")));
                    if (r.flying) out.push(el("p", {class: "fm-small"}, (r.stored || (r.storing === "loading" ? "Holding still while the path is loaded onto it" : r.storing ? "Going to the start. From there it flies the path by itself" : "Flying it"))
                        + ". Point " + r.reached + " of " + r.of + (r.stored && !r.ok ? " when it was last heard" : "") + ". It comes back to where it started and holds there."));
                    else if (r.why) out.push(el("p", {class: "fm-small"}, "Not yet: " + (r.air || (mission.storePaths && r.cant) ? r.why : "take off with your remote first, hold in Loiter and hand over") + "."));
                });
                // Deleting and redrawing sit with the path itself, not only in the list under 5
                out.push(el("div", {class: "fm-buttons"},
                    el("button", {type: "button", id: "fm-plot-redraw", disabled: busy, title: "Removes this path and lets you click a new one", onclick: function () {
                        pathDo("delete", {path: p.id}, this).then(function () { chosenPath = null; plotStart(); }); }}, "Draw it again"),
                    el("button", {type: "button", id: "fm-plot-delete", disabled: busy, onclick: function () {
                        pathDo("delete", {path: p.id}, this).then(function () { chosenPath = null; render(); }); }}, "Delete this path")));
            }
            if (!p && others.length) out.push(el("div", {class: "fm-buttons"}, el("button", {type: "button", onclick: function () { chosenPath = others[0].id; render(); }},
                others.length > 1 ? "Show my newest plotted path (of " + others.length + ")" : "Show my plotted path")));
            taskRows.forEach(function (t) {
                out.push(el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, t.id), el("span", {class: "fm-pill"}, t.kind === "patrol" ? "patrol: round and round until stopped" : t.kind),
                        t.has.length ? el("span", {class: "fm-pill ok"}, t.has.join(" and ") + (t.has.length > 1 ? " have it" : " has it")) : el("span", {class: "fm-pill warn"}, "no drone yet")),
                    el("div", {class: "fm-buttons"},
                        t.give.map(function (d) { return el("button", {type: "button", class: t.has.length ? "" : "main", onclick: function () { giveTask(t.id, d.id, this); }}, "Give " + t.id + " to " + d.name); }),
                        t.flier && !t.held && !t.wait ? el("button", {type: "button", class: "fm-stop", onclick: function () { stopPath({id: t.flier}, this); }}, "Stop " + (names[t.flier] || t.flier) + " and hold here") : null,
                        t.flier && (t.held || t.wait) ? el("button", {type: "button", class: "main", id: "fm-go", onclick: function () { var b = this; b.disabled = true;
                            post("vehicles/" + encodeURIComponent(t.flier) + "/command", {type: "resume"}).catch(function (e) { say(e.message); }).then(function () { b.disabled = false; return refresh(); }); }}, t.wait ? "Fly " + t.id + " with " + (names[t.flier] || t.flier) : "Carry on with " + t.id) : null,
                        t.has.length ? el("button", {type: "button", onclick: function () { giveTask(t.id, null, this); }}, "Take it off " + t.has.join(" and ")) : null),
                    t.has.length ? el("p", {class: "fm-small"}, t.wait ? t.has[0] + " is holding still and waits for you. Nothing moves until you press Fly " + t.id + "." : t.held ? "Stopped: " + t.has[0] + " is holding still. Carry on, or take it back with the mode switch and land." : t.started ? "Being flown now." : "After the hand-over " + t.has[0] + " holds still. It starts when you press Fly " + t.id + ", here.") : null));
            });
            if (!p && !taskRows.length) out.push(el("p", {class: "fm-small"}, "Click the corners of a path on the map. HARIS says before take-off whether it is inside the fence, under the height limit and short enough for one pack, and then flies it once and comes back."));
            out.push(el("div", {class: "fm-buttons"}, el("button", {type: "button", id: "fm-plot-start", class: p ? "" : "main", onclick: plotStart},
                p ? "Plot another path" : "Plot a path on the map")));
            return out;
        });
    }

    /** Whether the drone holds this path already, and the button that loads it. Fly loads it too, but then the drone waits in the air. */
    function storeRow(r, p) {
        var l = r.load, state = l && l.state;
        return el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, "Stored on " + r.name),
                state === "ready" ? el("span", {class: "fm-pill ok"}, "\u2713 Loaded, read back and the same")
                    : state === "failed" ? el("span", {class: "fm-pill bad"}, "Not loaded")
                    : state ? el("span", {class: "fm-pill warn"}, "Loading" + (l.of ? ": " + Math.round(100 * l.done / l.of) + "%" : "")) : el("span", {class: "fm-pill"}, "Not yet")),
            state === "failed" ? el("p", {class: "fm-small fm-bad"}, "It wasn't loaded: " + l.why + ".") : null,
            state === "ready" && r.air ? el("p", {class: "fm-small"}, "If it is more than 3 m from where it was loaded, HARIS loads it again when you press Fly, from where it is then.") : null,
            state === "ready" || (state && state !== "failed") ? null : el("div", {class: "fm-buttons"}, el("button", {type: "button", class: r.air ? "" : "main", onclick: function () {
                pathDo("load", {vehicle: r.id, path: p.id}, this); }}, (state === "failed" ? "Try again to load it onto " : "Load it onto ") + r.name)));
    }

    // ----- A search flown in turns by a tag team (server: FieldMission.team and search, RegionTask's lanes) -----

    var searchShapes = [], searchKey = null, teamNames = {}, typedMate = "";

    function theSearch() { return (mission.searches || [])[0] || null; }

    function percent(x) { return x.metres ? Math.round(100 * x.swept / x.metres) : 0; }

    /** The drone of a team that should fly next: one that isn't flying and whose pack isn't used. */
    function nextOf(v) {
        var free = (v.members || []).filter(function (m) { return !m.flying && !m.spent; });
        return free.length ? free[0].name : null;
    }

    function takeBack() { return "Mode switch to the middle, hold it for a beat, then back. Throttle stick in the middle."; }

    /** While HARIS is bringing a drone back, or has it waiting over its take-off spot. */
    function relaySteps() {
        var v = vehicles.filter(function (x) { return x.home && x.control === "haris" && inAir(x); })[0];
        var x = theSearch(), kept = x ? " The search is kept: " + x.swept + " of " + x.metres + " m done." : "";
        if (v) {
            var left = v.battery && v.battery.left != null ? " It lands itself in about " + v.battery.left + " s." : "";
            if (v.home.why === "battery") return [
                turn(true, v.home.there ? "Take " + v.name + " back now and land it." : "Get ready to take " + v.name + " back: it is coming to you, " + v.home.metres + " m to go.", takeBack() + left),
                turn(false, "HARIS " + (v.home.there ? "is holding " + v.name + " over its take-off spot" : "is bringing " + v.name + " back") + ", because its pack is nearly empty." + kept)];
            return [turn(true, v.home.there ? "The search is finished. Take " + v.name + " back and land it." : "Get ready to take " + v.name + " back: the search is finished and it is coming to you, " + v.home.metres + " m to go.", takeBack()),
                turn(false, "HARIS " + (v.home.there ? "is holding " + v.name + " over its take-off spot." : "is bringing " + v.name + " back."))];
        }
        var down = vehicles.filter(function (x) { return x.spent && inAir(x) && x.link !== "lost"; })[0];
        if (down) return [turn(true, "Land " + down.name + " and disarm it.", "Its pack is nearly empty, so HARIS won't take it back on this one." + kept)];
        var done = (mission.searched || []).slice(-1)[0];
        if (done && !x && !(mission.tasks || []).length && !vehicles.some(inAir)) {
            var who = (done.flights || []).map(function (f) { return f.who; });
            return [turn(true, "The search is finished: " + done.metres + " m in " + who.length + (who.length === 1 ? " flight" : " flights") + (who.length ? " (" + who.join(", ") + ")." : "."),
                "To search another area, press Search an area under 6 in this panel.")];
        }
        return null;
    }

    /** On the ground between two turns of a tag team: which drone to switch off, and which to switch on. */
    function changeOverSteps() {
        var v = vehicles.filter(function (x) { return x.team && !inAir(x) && (x.spent || x.link === "lost"); })[0];
        if (!v) return null;
        var x = theSearch(), next = nextOf(v), kept = x ? "The search stands at " + x.swept + " of " + x.metres + " m. " : "";
        var off = v.link === "lost";
        if (!next) {
            // Every pack that has flown is used. The drone that has been resting gets the fresh one, so the change-over is as quick as before.
            var rested = (v.members || []).filter(function (m) { return !m.flying && m.name !== v.name; })[0];
            if (rested && !off) return [turn(true, "Change over: disarm " + v.name + " and unplug its pack. Then switch on " + rested.name + " with a fresh pack.",
                    "On the remote, choose " + rested.name + " before you switch it on. It joins as " + v.id + " by itself, with the search. One drone is switched on at a time."),
                turn(false, kept + "Waiting for " + rested.name + " to take over as " + v.id + ".")];
            return [turn(true, "Fit a fresh pack in " + (rested ? rested.name : v.name) + " and switch it on.", "Every drone of the team has used its pack."),
                turn(false, kept + v.id + " keeps the search until a drone of the team is back.")];
        }
        return [turn(true, off ? "Switch on " + next + ". Fit a fresh pack in " + v.name + " meanwhile." : "Change over: disarm " + v.name + " and unplug its pack. Then switch on " + next + ".",
                "On the remote, choose " + next + " before you switch it on. It joins as " + v.id + " by itself, with the search. One drone is switched on at a time."),
            turn(false, kept + "Waiting for " + next + " to take over as " + v.id + ".")];
    }

    function pickArea() {
        pick("Click one corner of the area to search.", function (a) {
            pick("Now click the opposite corner.", function (b) {
                var n = Math.max(a.lat, b.lat), s = Math.min(a.lat, b.lat), w = Math.min(a.lng, b.lng), e = Math.max(a.lng, b.lng);
                post("mission/search", {spacing: number("fm-lanes") || 5, corners: [{lat: n, lng: w}, {lat: n, lng: e}, {lat: s, lng: e}, {lat: s, lng: w}]})
                    .then(function () { say(null); return refresh(); }).catch(function (err) { say(err.message); });
            });
        });
    }

    /** The lanes of each search: blue still to fly, green flown, and a dot where it goes on from. A finished one stays, all green. */
    function drawSearches() {
        var all = (mission.searches || []).concat(mission.searched || []);
        var key = JSON.stringify(all.map(function (x) { return [x.id, x.swept, x.finished, x.lanes.length, x.lanes[0]]; }));
        if (key === searchKey) return;
        searchKey = key;
        searchShapes.forEach(function (o) { o.setMap(null); });
        searchShapes = [];
        var at = function (p) { return {lat: p[0], lng: p[1]}; };
        all.forEach(function (x) {
            var lanes = x.lanes.map(at), flown = [], left = x.swept, i;
            if (x.finished) flown = lanes;
            else {
                for (i = 0; i + 1 < lanes.length && left > 0; i++) {
                    var d = metres(lanes[i], lanes[i + 1]);
                    if (!flown.length) flown.push(lanes[i]);
                    if (left >= d - 0.5 || !x.at) flown.push(lanes[i + 1]); else flown.push(at(x.at));
                    left -= d;
                }
            }
            if (x.finished) searchShapes.push(new google.maps.Polygon({map: map, paths: x.corners.map(at), strokeColor: FLOWN, strokeWeight: 2, fillColor: FLOWN, fillOpacity: 0.12, clickable: false, zIndex: 3}));
            searchShapes.push(new google.maps.Polyline({map: map, path: lanes, strokeColor: "#00b8d4", strokeWeight: 3, strokeOpacity: 0.95, clickable: false, zIndex: 4}));
            if (flown.length > 1) searchShapes.push(new google.maps.Polyline({map: map, path: flown, strokeColor: FLOWN, strokeWeight: 7, strokeOpacity: 1, clickable: false, zIndex: 5}));
            if (!x.finished && x.swept > 0 && x.at) searchShapes.push(new google.maps.Marker({map: map, position: at(x.at), clickable: false, zIndex: 7, title: "The search goes on from here",
                icon: {path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#e07b00", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2}}));
        });
    }

    function relayParts() {
        var teams = mission.teams || [], known = {};
        vehicles.forEach(function (v) { known[v.name] = true; (v.members || []).forEach(function (m) { known[m.name] = true; }); });
        links.forEach(function (k) { if (k.name) known[k.name] = true; });
        Object.keys(mission.packs || {}).forEach(function (n) { known[n] = true; });
        teams.forEach(function (t) { t.members.forEach(function (n) { delete known[n]; }); });
        var names = Object.keys(known).sort(), seats = vehicles.filter(function (v) { return v.team; }).map(function (v) { return [v.team, v.id, v.name, v.members]; });
        redraw("fm-team-body", [teams, names, seats, !!mission.limits, !!mission.airborne], function () {
            if (!mission.limits) return el("p", {class: "fm-small"}, "Set the fence first.");
            var out = [el("p", {class: "fm-small"}, "A search that is too big for one battery pack can be flown by two drones in turns: one flies while the other has its pack changed. "
                + "As a tag team they are one drone on the map, and the search carries on from the spot where the last one stopped.")];
            teams.forEach(function (t) {
                var seat = seats.filter(function (x) { return x[0] === t.name; })[0];
                out.push(el("div", {class: "fm-drone"}, el("div", {class: "fm-head"}, el("b", {}, "Tag team: " + t.members.join(" and ")),
                        seat ? el("span", {class: "fm-pill ok"}, seat[2] + " is " + seat[1] + " now") : el("span", {class: "fm-pill"}, "neither has joined yet")),
                    el("p", {class: "fm-small"}, "Switch on one of them at a time. Each keeps its own battery figures and its own ready-to-fly list."),
                    el("div", {class: "fm-buttons"}, el("button", {type: "button", disabled: !!mission.airborne, onclick: function () {
                        post("mission/team", {team: t.name, remove: true}).then(function () { say(null); return refresh(); }).catch(function (e) { say(e.message); }); }}, "End this team"))));
            });
            if (!teams.length) {
                out.push(el("div", {class: "fm-row"}, names.map(function (n) {
                    return el("label", {class: "fm-check"}, el("input", {type: "checkbox", checked: teamNames[n] ? "" : null, oninput: function () { teamNames[n] = this.checked; }}), " " + n); })));
                out.push(el("div", {class: "fm-row"}, el("input", {type: "text", id: "fm-mate", placeholder: "another drone's name, as on the Drones page", "aria-label": "Another drone's name", value: typedMate,
                    oninput: function () { typedMate = this.value; }})));
                out.push(el("div", {class: "fm-buttons"}, el("button", {type: "button", id: "fm-team-make", disabled: !!mission.airborne, onclick: function () {
                    var members = names.filter(function (n) { return teamNames[n]; });
                    if (typedMate.trim()) members.push(typedMate.trim());
                    post("mission/team", {members: members}).then(function () { say(null); typedMate = ""; teamNames = {}; return refresh(); }).catch(function (e) { say(e.message); }); }}, "Make these a tag team")));
            }
            return out;
        });
        var lanes = $("fm-lanes");
        $("fm-lanes-row").hidden = !mission.limits;
        if (document.activeElement !== lanes && mission.searchSpacing != null) lanes.value = mission.searchSpacing;
        var byId = {};
        vehicles.forEach(function (v) { byId[v.id] = v; });
        var rows = (mission.searches || []).map(function (x) {
            var has = x.drones.map(function (d) { return byId[d]; }).filter(Boolean)[0] || null;
            return {id: x.id, swept: x.swept, metres: x.metres, flights: x.flights, packs: x.packs, has: has && [has.id, has.name, has.team, has.control === "haris" && inAir(has), !!has.awaitingGo, !!has.home, !!has.spent],
                give: has ? [] : vehicles.filter(function (v) { return v.link !== "lost" || v.team; }).map(function (v) { return {id: v.id, name: v.team ? v.id + " (the tag team)" : v.name}; })};
        });
        var done = (mission.searched || []).map(function (x) { return [x.id, x.metres, x.flights]; });
        redraw("fm-search-body", [rows, done, !!mission.limits], function () {
            if (!mission.limits) return null;
            var out = [], who = function (f) { return f.who + " " + (f.to - f.from) + " m"; };
            rows.forEach(function (r) {
                var words = r.packs.map(function (p) {
                    return p.flights < 0 ? "On " + p.name + "'s pack (" + p.packSeconds + " s) the rest is out of reach: it couldn't get there and back."
                        : "On " + p.name + "'s pack (" + p.packSeconds + " s): about " + p.flights + " more flight" + (p.flights === 1 ? "" : "s") + ", searching about " + p.metres.join(", ") + " m.";
                });
                out.push(el("div", {class: "fm-drone"},
                    el("div", {class: "fm-head"}, el("b", {}, r.id), el("span", {class: "fm-pill"}, "search: " + r.swept + " of " + r.metres + " m, " + percent(r) + "%"),
                        r.has ? el("span", {class: "fm-pill ok"}, (r.has[2] ? r.has[0] + " (" + r.has[1] + ")" : r.has[1]) + " has it") : el("span", {class: "fm-pill warn"}, "no drone yet")),
                    r.flights.length ? el("p", {class: "fm-small"}, "Flown so far: " + r.flights.map(who).join(", ") + ".") : null,
                    words.length ? el("ul", {class: "fm-plan"}, words.map(function (w) { return el("li", {class: /out of reach/.test(w) ? "fm-bad" : "fm-note-line"}, w); }))
                        : el("p", {class: "fm-small"}, "Say how long a drone flies on a pack, under Battery packs in 3, and HARIS works out how many flights this takes."),
                    el("div", {class: "fm-buttons"},
                        r.give.map(function (d) { return el("button", {type: "button", class: "main", onclick: function () { giveTask(r.id, d.id, this); }}, "Give the search to " + d.name); }),
                        r.has && r.has[3] && r.has[4] && !r.has[5] ? el("button", {type: "button", class: "main", id: "fm-search-go", onclick: function () { var b = this; b.disabled = true;
                            post("vehicles/" + encodeURIComponent(r.has[0]) + "/command", {type: "resume"}).catch(function (e) { say(e.message); }).then(function () { b.disabled = false; return refresh(); }); }},
                            (r.swept ? "Carry on the search with " : "Start the search with ") + r.has[1]) : null,
                        r.has && r.has[3] && !r.has[4] && !r.has[5] ? el("button", {type: "button", class: "fm-stop", onclick: function () { stopPath({id: r.has[0]}, this); }}, "Stop " + r.has[1] + " and hold here") : null),
                    el("p", {class: "fm-small"}, "Blue lanes are still to fly, green ones are flown, and the orange dot is where the next flight carries on. HARIS brings the drone back to hold over its take-off spot while "
                        + "there is still time for you to land it. To delete the search, use Task Edit.")));
            });
            done.forEach(function (d) {
                out.push(el("p", {class: "fm-small fm-good"}, d[0] + " is searched: " + d[1] + " m of lanes in " + d[2].length + " flight" + (d[2].length === 1 ? "" : "s") + " (" + d[2].map(who).join(", ") + ")."));
            });
            out.push(el("div", {class: "fm-buttons"}, el("button", {type: "button", id: "fm-search-draw", class: rows.length ? "" : "main", onclick: pickArea}, rows.length ? "Draw another area" : "Draw the area to search")));
            return out;
        });
        drawSearches();
    }

    function freshPack(v) {
        return turn(true, "Fit a fresh pack in " + v.name + " and switch the drone on again.",
            "Its battery failsafe went off, so HARIS will not fly it on this pack. A pack change needs no button here.");
    }

    /** The next step while a path is being recorded or repeated, or null when paths aren't what the person is doing. */
    function pathSteps(up) {
        var on = vehicles.filter(about);
        var rec = on.filter(function (v) { return pathOf(v).recording; })[0], fly = on.filter(function (v) { return pathOf(v).flying; })[0];
        if (rec) return [turn(true, "Fly the path slowly with your remote, then press Stop recording.",
            "Loiter, about walking pace, well clear of everything. For a loop, finish where you began."), turn(false, "Recording where " + rec.name + " goes.")];
        if (fly && alone(fly)) return [turn(true, unheard(fly) ? "The laptop can't hear " + fly.name + ", and it flies on. Watch it, with the remote in your hand." : "Watch the drone. Remote in your hand, throttle stick in the middle.",
            "To take over at any moment: mode switch to the middle, hold it for a beat, then back." + (unheard(fly) ? " That is the sure way now: Stop only works if the drone still hears the laptop." : "")),
            turn(false, onItsPath(fly) + ". " + (unheard(fly) ? "Last heard at" : "At") + " point " + pathOf(fly).reached + " of " + pathOf(fly).of + ". It hovers at the end until you take it.")];
        if (fly) return [turn(true, "Watch the drone. Remote in your hand, throttle stick in the middle.",
            "To take over at any moment: mode switch to the middle, hold it for a beat, then back. HARIS will not take the path up again by itself."),
            turn(false, pathOf(fly).toStart ? "HARIS is taking " + fly.name + " to the start of your path." : (thePath() && thePath().plotted ? "HARIS is flying the plotted path with " : "HARIS is repeating your path with ") + fly.name + ": point " + pathOf(fly).reached + " of " + pathOf(fly).of + ".")];
        var none = on.filter(function (v) { return /^Nothing kept/.test(pathOf(v).note || ""); })[0];
        if (none) return [turn(true, pathOf(none).note + ".", "Hold in Loiter, press Record what I fly, below, and check that the metres count up as you fly.")];
        var p = thePath();
        if (!p || taskCount() || p.problem) return null;
        var v = up[0], low = on.filter(function (x) { return x.battery && x.battery.low; })[0];
        if (!v && low) return [freshPack(low)];
        if (!v && p.plotted) return [turn(true, "To fly the plotted path: take off with your remote and hold in Loiter at about " + mission.limits.cruiseAltitude + " m, anywhere inside the fence.",
            "Then hand over and press Fly it. HARIS never takes off or arms a drone.")];
        if (!v) return [turn(true, "To repeat the blue path: take off with your remote and hold in Loiter at its start, marked S.", "Or press Task Edit and draw a task instead.")];
        var why = p.notReady && p.notReady[v.id], note = pathOf(v).note;
        if (note && v.control === "haris" && /^Path (finished|stopped)/.test(note)) return [turn(true, note + ". Take it back with the mode switch and land.", "Mode switch to the middle, hold it for a beat, then back. Throttle stick in the middle.")];
        if (!why && p.plotted) return [turn(true, v.name + " is ready. Press Fly it with " + v.name + ", under 4 in this panel.",
            "Remote in your hand, throttle stick in the middle. It goes from where it is now, along the blue line and back here, then holds for you to land.")];
        if (!why) return [turn(true, "It is holding at the start. Press Fly this path, below.", "Remote in your hand, throttle stick in the middle. It goes to the height the path starts at, flies the blue line once, then holds.")];
        if (/hand it over/.test(why) && p.plotted) return [turn(true, "Hold " + v.name + " in Loiter, throttle stick in the middle, then press Hand over to HARIS.", "It only holds still until you press Fly it.")];
        if (/hand it over/.test(why)) return [turn(true, "It is at the start. Hold it in Loiter, throttle stick in the middle, then press Hand over to HARIS.", "It only holds still until you press Fly this path.")];
        return [turn(true, (p.plotted ? "Not ready to fly the plotted path: " : "Not ready to repeat the path: ") + why + ".", null)];
    }

    function render() {
        if (!panel) return;
        var active = !!mission.active;
        ["fm-where", "fm-fence", "fm-drones", "fm-paths", "fm-plot", "fm-relay"].forEach(function (id) { $(id).hidden = !active; });
        $("fm-note").hidden = !note;
        $("fm-note").textContent = note || "";
        redraw("fm-turn", [steps().map(function (e) { return e.outerHTML; })], steps);
        redraw("fm-foot", [active, picking && picking.what, !!mission.airborne], function () {
            return [picking ? el("button", {type: "button", onclick: function () { cancelPick(); render(); }}, "Cancel") : null,
                el("button", {type: "button", class: active ? "" : "main", disabled: !!mission.airborne, onclick: function () { startAgain(this); }}, active ? "Start again" : "Start a new mission"),
                active ? el("span", {class: "fm-small"}, "Saved on this computer only.") : null];
        });
        if (!active) return;
        fold("fm-where", !!mission.hub);
        fold("fm-fence", !!mission.limits && !dirty);
        whereButtons();
        fenceParts();
        droneParts();
        packParts();
        pathParts();
        plotParts();
        relayParts();
        colour();
    }

    /** Closes a card the first time its step is done, to leave room for the task buttons. The person can open it again. */
    function fold(id, done) {
        if (done && !folded[id]) $(id).open = false;
        if (!done && folded[id]) $(id).open = true;
        folded[id] = done;
    }

    function refresh() {
        return Promise.all([getJson("mission"), getJson("vehicles"), getJson("fleet")]).then(function (r) {
            if (r[0]) mission = r[0];
            vehicles = (r[1] && r[1].vehicles) || [];
            helper = !!(r[2] && r[2].running);
            links = (helper && r[2].state && r[2].state.links) || [];
            sync();
            render();
            speak();
        });
    }

    // A task the server refuses (outside the fence, across a no-fly area) is said in the panel, not dropped silently
    function watchTasks() {
        jQuery(document).ajaxError(function (event, xhr, settings) {
            if (xhr.status === 409 && /^\/?tasks/.test(settings.url || "")) say(xhr.responseText || "That task can't be flown.");
        });
    }

    var waiting = setInterval(function () {
        if (!window.jQuery || !window.google || !google.maps || !google.maps.drawing || !window.simulator || !simulator.views || !simulator.views.map
            || !simulator.views.map.map || !$("control")) return;
        clearInterval(waiting);
        map = simulator.views.map.map;
        map.setTilt(0);
        map.setMapTypeId("hybrid");        // trees and buildings show on the photograph, not on the road map
        var css = el("link", {rel: "stylesheet", href: "theme/field.css"});
        document.head.appendChild(css);
        build();
        watchTasks();
        refresh().then(function () {
            if (mission.hub && !mission.limits) { map.setCenter(mission.hub); map.setZoom(19); }
        });
        setInterval(refresh, 1500);
        // What is said to a pilot has to come at once
        var asking = false;
        setInterval(function () {
            if (!guiding() || asking) return;
            asking = true;
            refresh().catch(function () { /* the next one tries again */ }).then(function () { asking = false; });
        }, 400);
    }, 300);
})();
