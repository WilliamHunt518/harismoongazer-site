/**
 * What Portreeve's modules have sent (docs/portreeve.md), drawn on the map: their assets, areas, contacts, lines and
 * view cones, and a small panel with each module's mission line, score and notices. HARIS draws only this fixed
 * vocabulary. Anything else a module wants shown is in an asset's or contact's "values", listed in its popup.
 *
 * A module's declared commands are offered where they apply: on its assets, contacts and areas in their popups, and
 * for the whole mission in its box. The page's seat (?seat=..., "operator" without it) decides which are offered.
 * The box shows what became of each command.
 *
 * A module may ask to change what this seat's screen shows: to hide or bring back detail layers. HARIS decides (see
 * Portreeve.java) and keeps the seat's view; this page asks for it once a second while any module is there, hides
 * what it says, and shows a banner for a change with Undo. Never hidden, whatever the view says: danger and no-fly
 * areas, notices, and anything of a module that has gone quiet or is lost.
 *
 * Everything a module sends is somebody else's text: it is only ever set as text, never as HTML.
 */
var MapModuleController = {
    rings: {},        // agent id -> the ring round a drone of the mission that a module moves
    things: {},       // "module/kind/id" -> {object, cone}
    panel: null,
    popup: null,      // the one info window; popup.target is {module, kind, id} of what it shows
    modules: [],
    busy: null,       // "popup" or "panel" while a command's form is open there, so that a redraw doesn't wipe it
    view: null,       // this seat's view as HARIS keeps it: {hidden, layers, change}; null while no module is there
    hidden: {},       // layer id -> true
    banner: null,
    closedPanels: {}, // "module/panel" -> true for a module's own panel that was closed here
    sideShown: false, // the right-hand panel shows the mission's sidebar module (portreeve.sidebar)
    sideOffered: null,// the name of the module the right-hand panel was last set up for
    lastPanels: {},
    drawn: [],        // what an open form has drawn on the map (a route as it is clicked)
    taker: null,      // the open form's taker of map clicks   // module name -> the panels it showed last, kept on show once it has gone
    turnedOff: {},    // HARIS's own switches that a view change turned off, to turn back on when it is undone
    setting: false,   // true while this code flips one of HARIS's switches, so that it isn't taken for the operator's hand
    HARIS_LAYERS: {"haris.explored": "#explored_overlay_toggle", "haris.uncertainty": "#uncertainties_toggle"},
    seat: (function () {
        var m = /[?&]seat=([A-Za-z][A-Za-z0-9_.-]{0,47})/.exec(window.location.search);
        return m ? m[1] : "operator";
    })(),
    AREAS: {danger: "#c62828", nofly: "#8e0000", search: "#1565c0", info: "#546e7a"},
    CONTACTS: {suspected: "#f9a825", confirmed: "#c62828", dismissed: "#9e9e9e"},
    LINES: {route: "#1565c0", link: "#00796b", info: "#546e7a"},

    bind: function (context) {
        this.bindEvents = _.bind(this.bindEvents, context);
        this.sync = _.bind(this.sync, context);
        this.drawRings = _.bind(this.drawRings, context);
    },
    bindEvents: function () {
        this.state.on("change:modules", function () {
            MapModuleController.sync();
        });
        this.state.agents.on("change add remove reset", _.throttle(function () {
            if (MapModuleController.modules.length) MapModuleController.drawRings();
        }, 50));
        MapModuleController.sync();
        var M = MapModuleController;
        setInterval(function () { M.poll(); }, 1000);
        // One of HARIS's own switches flipped by hand is the operator's from then on
        _.each(M.HARIS_LAYERS, function (selector, id) {
            $(selector).on("change", function () {
                if (!M.setting && M.view) M.post("view", {seat: M.seat, layer: id, shown: this.checked});
            });
        });
    },

    post: function (path, body) {
        var M = this;
        return $.ajax({url: "/portreeve/" + path, type: "POST", contentType: "application/json", headers: {"X-HARIS-Portreeve": "1"}, data: JSON.stringify(body)})
            .always(function () { M.poll(); });
    },

    /** Asks HARIS what this seat's screen should show. Asking is also what tells HARIS that the seat has an open page. */
    poll: function () {
        var M = this;
        if (!M.modules.length) {
            if (M.view) M.takeView(null);
            return;
        }
        $.getJSON("/portreeve/view", {seat: M.seat}).done(function (v) { M.takeView(v); });
    },

    takeView: function (v) {
        var M = this, was = JSON.stringify(M.view);
        M.view = v;
        M.hidden = {};
        _.each(v ? v.hidden : [], function (id) { M.hidden[id] = true; });
        _.each(M.HARIS_LAYERS, function (selector, id) {
            var box = $(selector);
            if (!box.length) return;
            var flip = null;
            if (M.hidden[id] && box.prop("checked")) {
                M.turnedOff[id] = true;
                flip = false;
            } else if (!M.hidden[id] && M.turnedOff[id]) {
                delete M.turnedOff[id];
                if (!box.prop("checked")) flip = true;
            }
            if (flip === null) return;
            M.setting = true;
            try { box.prop("checked", flip).trigger("change"); } finally { M.setting = false; }
        });
        M.drawBanner(v && v.change);
        if (JSON.stringify(v) !== was) MapModuleController.sync();
    },

    /** The banner of a change to this seat's view: what a module did, with Undo, or what it suggests. */
    drawBanner: function (change) {
        var M = this, map = M.mapOf() || M.lastMap;
        if (!M.banner) {
            if (!change) return;
            M.banner = M.el("div", "mg-module-banner");
            M.banner.id = "module_banner";
            if (map && map.controls) map.controls[google.maps.ControlPosition.TOP_CENTER].push(M.banner);
        }
        var key = change ? change.id + change.state : "";
        if (M.banner.shownFor === key) return;
        M.banner.shownFor = key;
        M.banner.textContent = "";
        M.banner.hidden = !change;
        if (!change) return;
        var done = change.state === "applied", parts = [];
        if (change.hide.length) parts.push((done ? "hid " : "hiding ") + change.hide.join(", "));
        if (change.show.length) parts.push((done ? "brought back " : "bringing back ") + change.show.join(", "));
        M.banner.appendChild(M.el("b", "", change.title));
        M.banner.appendChild(M.el("span", "", (done ? " " : " suggests ") + parts.join(" and ") + "."));
        if (change.text) M.banner.appendChild(M.el("span", "mg-module-banner-why", change.text));
        _.each(done ? [["undo", "Undo"], ["keep", "Keep"]] : [["apply", "Do it"], ["decline", "No thanks"]], function (b, i) {
            var button = M.el("button", "mg-module-command" + (i ? " mg-module-cancel" : ""), b[1]);
            button.type = "button";
            button.addEventListener("click", function () { M.post("view/answer", {seat: M.seat, id: change.id, answer: b[0]}); });
            M.banner.appendChild(button);
        });
    },

    /** The module's own colour, the same one as on the Portreeve page; grey once it is lost. */
    colourOf: function (m) {
        return m.state === "lost" ? "#9e9e9e" : m.colour || "#455a64";
    },

    /** A ring in the module's colour round each of the mission's own drones that it moves, with its name over it. */
    drawRings: function () {
        var M = MapModuleController, state = this.state, map = this.map, seen = {};
        _.each(M.modules, function (m) {
            _.each(m.state === "lost" ? [] : m.moves, function (id) {
                var agent = state.agents.get(id);
                if (!agent || agent.get("visible") === false) return;
                seen[id] = true;
                var ring = M.rings[id] || (M.rings[id] = new google.maps.Marker({map: map, clickable: false, zIndex: 1}));
                ring.setPosition(agent.getPosition());
                var look = m.name + m.title + m.state + m.colour;
                if (ring.look === look) return;
                ring.look = look;
                var c = M.colourOf(m);
                ring.setOptions({opacity: m.state === "live" ? 1 : 0.5,
                    icon: {path: google.maps.SymbolPath.CIRCLE, scale: 40, fillColor: c, fillOpacity: 0.16, strokeColor: c, strokeWeight: 3, labelOrigin: new google.maps.Point(0, -1.25)},
                    label: {text: m.title || m.name, color: c, className: "mg-module-label mg-module-label-ring", fontSize: "11px"}});
            });
        });
        _.each(_.keys(M.rings), function (id) {
            if (seen[id]) return;
            M.rings[id].setMap(null);
            delete M.rings[id];
        });
    },

    /** What a module is doing in this mission, one line each, in plain words. */
    doing: function (m) {
        var n = (m.moves || []).length, own = _.reduce(["assets", "areas", "contacts", "lines"], function (sum, k) { return sum + (m[k] || []).length; }, 0);
        return _.compact([own && "Adds " + own + (own === 1 ? " thing" : " things") + " to the map", n && "Moves " + (n > 4 ? n + " of the drones" : m.moves.join(", ")), m.clock && "Runs the clock", m.plans && "Suggests who does which task",
            m.detects && "Looks at the scans", m.motion && "Works out how the drones fly", m.radio && "Works out which drones can hear the hub", m.changesViews && "May change what this screen shows", m.sits && "Acts as a program in the seat " + m.sits]);
    },
    latLng: function (p) {
        return new google.maps.LatLng(p.lat, p.lng);
    },

    /** Brings the map in line with the state's "modules": new things are made, changed ones moved, gone ones removed. */
    sync: function () {
        var M = MapModuleController, map = this.map, seen = {};
        if (typeof google === "undefined" || !map) return;
        var modules = this.state.get("modules") || [];
        M.modules = modules;
        M.lastMap = map;
        M.operator = this.state.getUserName ? this.state.getUserName() : "";

        /** What of a module's list this seat sees: a hidden layer's things are left out, unless they must always show. */
        function seen_(m, list, always) {
            return _.filter(list || [], function (x) {
                return m.state !== "live" || !x.layer || !M.hidden[m.name + "." + x.layer] || (always && always(x));
            });
        }

        function thing(key, make) {
            seen[key] = true;
            return M.things[key] || (M.things[key] = make());
        }

        M.drawRings();
        _.each(modules, function (m) {
            var colour = M.colourOf(m);
            var faded = m.state === "live" ? 1 : m.state === "stale" ? 0.55 : 0.4;
            var suffix = m.state === "lost" ? " (lost)" : m.state === "stale" ? " (quiet)" : "";

            _.each(seen_(m, m.areas, function (a) { return a.kind === "danger" || a.kind === "nofly"; }), function (a) {
                var c = M.AREAS[a.kind] || M.AREAS.info;
                var style = {strokeColor: c, strokeOpacity: 0.9 * faded, strokeWeight: 2, fillColor: c, fillOpacity: 0.12 * faded,
                    clickable: M.offered(m, "area").length > 0, zIndex: 2, map: map};
                var t = thing(m.name + "/area/" + a.id, function () {
                    var shape = a.circle ? new google.maps.Circle() : new google.maps.Polygon();
                    shape.addListener("click", function (e) { M.open({module: m.name, kind: "area", id: a.id}, null, e && e.latLng); });
                    return {object: shape};
                });
                if (a.circle) t.object.setOptions(_.extend(style, {center: M.latLng(a.circle.centre), radius: a.circle.radius}));
                else t.object.setOptions(_.extend(style, {paths: _.map(a.polygon, M.latLng)}));
            });

            _.each(seen_(m, m.lines), function (l) {
                var t = thing(m.name + "/line/" + l.id, function () {
                    return {object: new google.maps.Polyline()};
                });
                t.object.setOptions({path: _.map(l.points, M.latLng), strokeColor: M.LINES[l.kind] || M.LINES.info, strokeOpacity: 0.9 * faded,
                    strokeWeight: 2.5, clickable: false, zIndex: 3, map: map});
            });

            _.each(seen_(m, m.contacts), function (c) {
                var t = thing(m.name + "/contact/" + c.id, function () {
                    var marker = new google.maps.Marker({map: map, zIndex: 40});
                    marker.addListener("click", function () { M.open({module: m.name, kind: "contact", id: c.id}, marker); });
                    return {object: marker};
                });
                t.object.setOptions({position: M.latLng(c.position), opacity: faded, title: (c.label || c.id) + suffix,
                    icon: {path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: M.CONTACTS[c.state] || M.CONTACTS.suspected, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 2},
                    label: {text: (c.label || c.id), className: "mg-module-label mg-module-label-contact", fontSize: "11px"}});
            });

            var led = {};   // groups that have a leader
            _.each(m.assets || [], function (a) { if (a.group && a.leader) led[a.group] = true; });
            _.each(seen_(m, m.assets), function (a) {
                var t = thing(m.name + "/asset/" + a.id, function () {
                    var marker = new google.maps.Marker({map: map, zIndex: 50});
                    marker.addListener("click", function () { M.open({module: m.name, kind: "asset", id: a.id}, marker); });
                    return {object: marker};
                });
                var here = M.latLng(a.position), hasHeading = typeof a.heading === "number";
                t.object.setOptions({position: here, opacity: faded, title: (a.name || a.id) + " · " + (m.title || m.name) + suffix,
                    icon: {path: hasHeading ? google.maps.SymbolPath.FORWARD_CLOSED_ARROW : google.maps.SymbolPath.CIRCLE, scale: hasHeading ? (a.leader ? 6.5 : 5) : 7,
                        rotation: hasHeading ? a.heading : 0, fillColor: colour, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: a.leader ? 2.5 : 1.5,
                        labelOrigin: new google.maps.Point(0, hasHeading ? 7 : 3)},
                    // In a group with a leader only the leader is named on the map, so that a group flying close stays readable; the rest
                    // are named when hovered and in their popups
                    label: a.group && !a.leader && led[a.group] ? null : {text: (a.name || a.id), className: "mg-module-label", fontSize: "11px"}});
                // Where it is looking: a wedge from the asset
                if (a.view && m.state !== "lost") {
                    if (!t.cone) t.cone = new google.maps.Polygon();
                    var path = [here], from = a.view.bearing - a.view.width / 2, steps = Math.max(2, Math.ceil(a.view.width / 15));
                    for (var i = 0; i <= steps; i++) path.push(google.maps.geometry.spherical.computeOffset(here, a.view.range, from + a.view.width * i / steps));
                    t.cone.setOptions({paths: path, strokeColor: colour, strokeOpacity: 0.6 * faded, strokeWeight: 1, fillColor: colour, fillOpacity: 0.15 * faded, clickable: false, zIndex: 4, map: map});
                } else if (t.cone) {
                    t.cone.setMap(null);
                    t.cone = null;
                }
            });
        });

        _.each(_.keys(M.things), function (key) {
            if (seen[key]) return;
            var t = M.things[key];
            t.object.setMap(null);
            if (t.cone) t.cone.setMap(null);
            delete M.things[key];
        });
        // An open form is left alone, unless its module has gone
        if (M.busy === "panel" && !_.some(modules, function (m) { return M.offered(m, "mission").length; })) M.busy = null;
        if (M.busy !== "panel") M.drawPanel(modules, map);
        if (M.popup && M.popup.target && M.busy !== "popup") {
            if (M.find(M.popup.target)) M.fill();
            else { M.popup.close(); M.popup.target = null; }
        }
    },

    /** The module and the thing that a popup's target names, as they are now; null when either has gone. */
    find: function (target) {
        var m = _.findWhere(this.modules, {name: target.module});
        var item = m && _.findWhere(m[target.kind + "s"] || [], {id: target.id});
        return item ? {module: m, item: item} : null;
    },

    /** The module's commands for this kind of thing that this page's seat may give. */
    offered: function (m, kind) {
        var seat = this.seat;
        return _.filter(m.commands || [], function (c) {
            if ((c.appliesTo || "asset") !== kind) return false;
            if (!c.seats || !c.seats.length) return true;
            return _.some(c.seats, function (s) { return ((m.seats || {})[s] || s) === seat; });
        });
    },

    /** Buttons for commands; one with fields opens a small form in the same place first. */
    commandButtons: function (m, kind, target, where, only) {
        var M = this, row = M.el("div", "mg-module-commands");
        _.each(M.offered(m, kind), function (c) {
            if (only && !_.contains(only, c.name)) return;
            var b = M.el("button", "mg-module-command", c.label || c.name);
            b.type = "button";
            b.addEventListener("click", function () {
                if (c.fields && c.fields.length) M.form(m, c, target, row, where);
                else M.send(m, c, target, {}, row, where);
            });
            row.appendChild(b);
        });
        return row;
    },

    form: function (m, c, target, row, where) {
        var M = this, map = M.things && this.mapOf(), centre = map && map.getCenter ? map.getCenter() : null;
        M.endForm();
        M.busy = where;
        row.textContent = "";
        var form = M.el("form", "mg-module-form"), read = [];
        form.appendChild(M.el("b", "", c.label || c.name));
        function input(label, type, value, step) {
            var l = M.el("label", "", label + " "), i = M.el("input", "");
            i.type = type;
            if (value !== undefined) i.value = value;
            if (step) i.step = step;
            l.appendChild(i);
            form.appendChild(l);
            return i;
        }
        function num(i) { return i.value === "" ? null : parseFloat(i.value); }
        _.each(c.fields, function (f) {
            var label = f.label || f.name, i, j, k;
            if (f.type === "boolean") {
                i = input(label, "checkbox");
                read.push(function (out) { out[f.name] = i.checked; });
            } else if (f.type === "choice" || f.type === "asset") {
                var l = M.el("label", "", label + " ");
                i = M.el("select", "");
                _.each(f.type === "choice" ? f.options : _.pluck(m.assets || [], "id"), function (o) {
                    var option = M.el("option", "", o);
                    option.value = String(o);
                    i.appendChild(option);
                });
                l.appendChild(i);
                form.appendChild(l);
                read.push(function (out) {
                    if (i.selectedIndex < 0) return;
                    out[f.name] = f.type === "choice" ? f.options[i.selectedIndex] : i.value;
                });
            } else if (f.type === "position" || f.type === "area") {
                // Where the map is centred now, or the next click on the map; the numbers can be changed by hand.
                // An area is a circle round it.
                i = input(label + " latitude", "number", centre ? centre.lat().toFixed(6) : "", "any");
                j = input("longitude", "number", centre ? centre.lng().toFixed(6) : "", "any");
                if (f.type === "area") k = input("radius (m)", "number", 100, "any");
                var pick = M.el("button", "mg-module-command mg-module-pick", "Pick on map");
                pick.type = "button";
                pick.addEventListener("click", function () {
                    pick.textContent = "Click the map…";
                    M.pick(map, function (at) {
                        i.value = at.lat().toFixed(6);
                        j.value = at.lng().toFixed(6);
                        pick.textContent = "Pick on map";
                        return false;   // one click, then done
                    });
                });
                form.appendChild(pick);
                read.push(function (out) {
                    if (num(i) === null || num(j) === null) return;
                    var at = {lat: num(i), lng: num(j)};
                    out[f.name] = f.type === "area" ? {circle: {centre: at, radius: num(k) || 100}} : at;
                });
            } else if (f.type === "route") {
                // Points in order, one for each click on the map, drawn as the route grows
                var points = [], line = map ? new google.maps.Polyline({map: map, clickable: false, zIndex: 60,
                    strokeColor: "#1565c0", strokeWeight: 3, strokeOpacity: 0.9,
                    icons: [{icon: {path: google.maps.SymbolPath.FORWARD_OPEN_ARROW, scale: 2.5}, offset: "50%", repeat: "120px"}]}) : null;
                var box = M.el("div", "mg-module-route"), said = M.el("span", "", ""), undo = M.el("button", "mg-module-command", "Undo"),
                    clear = M.el("button", "mg-module-command", "Clear");
                undo.type = clear.type = "button";
                box.appendChild(M.el("b", "", label + " "));
                box.appendChild(said);
                box.appendChild(undo);
                box.appendChild(clear);
                form.appendChild(box);
                var show = function () {
                    said.textContent = points.length ? points.length + (points.length === 1 ? " point " : " points ") : "click the map to add points ";
                    if (line) line.setPath(points);
                };
                undo.addEventListener("click", function () { points.pop(); show(); });
                clear.addEventListener("click", function () { points = []; show(); });
                show();
                M.pick(map, function (at) {
                    if (points.length < 100) points.push(at);
                    show();
                    return true;   // keep taking clicks while the form is open
                });
                M.drawn.push(line);
                read.push(function (out) {
                    if (points.length) out[f.name] = _.map(points, function (p) { return {lat: p.lat(), lng: p.lng()}; });
                });
            } else {
                i = input(label, f.type === "number" ? "number" : "text", undefined, "any");
                read.push(function (out) {
                    if (i.value === "") return;
                    out[f.name] = f.type === "number" ? num(i) : i.value;
                });
            }
        });
        var go = M.el("button", "mg-module-command", "Send"), cancel = M.el("button", "mg-module-command mg-module-cancel", "Cancel");
        go.type = "button";
        cancel.type = "button";
        form.appendChild(go);
        form.appendChild(cancel);
        cancel.addEventListener("click", function () { M.endForm(); M.busy = null; MapModuleController.sync(); });
        function give(e) {
            if (e) e.preventDefault();
            var fields = {};
            _.each(read, function (r) { r(fields); });
            M.endForm();
            M.send(m, c, target, fields, row, where);
        }
        go.addEventListener("click", give);
        form.addEventListener("submit", give);   // the Enter key
        row.appendChild(form);
    },

    /** Hands the next clicks on the map to a form: taker(latLng) returns true to keep taking them. */
    pick: function (map, taker) {
        var M = this;
        if (!map) return;
        if (!M.clicks || M.clicksOn !== map) {
            M.clicks = google.maps.event.addListener(map, "click", function (e) {
                if (M.taker && !M.taker(e.latLng)) {
                    M.taker = null;
                    map.setOptions({draggableCursor: null});
                }
            });
            M.clicksOn = map;
        }
        M.taker = taker;
        map.setOptions({draggableCursor: "crosshair"});
    },

    /** A form has closed: no more clicks for it, and what it drew goes. */
    endForm: function () {
        var M = this;
        M.taker = null;
        _.each(M.drawn, function (d) { if (d) d.setMap(null); });
        M.drawn = [];
        if (M.clicksOn) M.clicksOn.setOptions({draggableCursor: null});
    },

    mapOf: function () {
        var first = _.values(this.things)[0];
        return first ? first.object.getMap() : null;
    },

    /** Gives a command. What became of it is shown in the module's box; a refusal by HARIS itself is shown here. */
    send: function (m, c, target, fields, row, where) {
        var M = this;
        $.ajax({url: "/portreeve/commands", type: "POST", contentType: "application/json", headers: {"X-HARIS-Portreeve": "1"},
            data: JSON.stringify({module: m.name, command: c.name, target: target, fields: fields, seat: M.seat, operator: M.operator || ""})})
            .done(function () {
                M.busy = null;
                MapModuleController.sync();
            })
            .fail(function (xhr) {
                var said = "HARIS didn't take the command";
                try { said = JSON.parse(xhr.responseText).error || said; } catch (e) { /* keep the plain words */ }
                M.busy = where;
                row.textContent = "";
                row.appendChild(M.el("div", "mg-module-refused", said));
                var ok = M.el("button", "mg-module-command", "OK");
                ok.type = "button";
                ok.addEventListener("click", function () { M.busy = null; MapModuleController.sync(); });
                row.appendChild(ok);
            });
    },

    /**
     * Puts the given parts in a container, in order, making each again only when what it shows has changed. The page
     * redraws a module a few times a second; an element made again under the pointer loses the click on it, so a part
     * that hasn't changed (a button row, a card's heading) stays the very same element. parts: [{key, sig, make}].
     */
    reconcile: function (parent, parts) {
        var old = parent._parts || {}, now = {};
        _.each(parts, function (p) {
            var had = old[p.key], e = had && had.sig === p.sig ? had.el : p.make(had && had.el);
            // A part made again takes its old element's place, so nothing after it has to move
            if (had && had.el !== e && had.el.parentNode === parent) parent.replaceChild(e, had.el);
            now[p.key] = {sig: p.sig, el: e};
        });
        // Parts that have gone are taken out; then only the ones out of order (or new) are moved, which an unchanged
        // panel never needs
        var keep = _.map(_.values(now), function (x) { return x.el; });
        _.each(_.toArray(parent.children), function (c) { if (!_.contains(keep, c)) parent.removeChild(c); });
        _.each(parts, function (p, i) {
            var e = now[p.key].el;
            if (parent.children[i] !== e) parent.insertBefore(e, parent.children[i] || null);
        });
        parent._parts = now;
    },

    el: function (tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = String(text);
        return e;
    },

    /** Shows or hides the sidebar module's view in the right-hand panel, in place of Monitor, Task Edit and View Scans. */
    showSide: function (on) {
        this.sideShown = !!on;
        $("body").toggleClass("mg-side-module", this.sideShown);
        if (on) {
            $("#monitor, #editmode, #scanmode").prop("checked", false);
            $("#modulemode").prop("checked", true);
        } else {
            $("#modulemode").prop("checked", false);
        }
        try { $("#view_mode").buttonset("refresh"); } catch (e) { /* not a jQuery UI button set on this page */ }
    },

    /** The mission's sidebar module, if it has one and it is here: its tab is offered, and opened the first time. */
    setUpSide: function (modules) {
        var side = _.find(modules, function (m) { return m.sidebar; });
        var name = side ? side.name : null;
        if (name === this.sideOffered) return side;
        this.sideOffered = name;
        $("#module_button_group").toggle(!!side);
        if (side) $("#modulemode_label").find(".ui-button-text").addBack().last().text(side.title || side.name);
        this.showSide(!!side);
        return side;
    },

    /** The sidebar module's view: a header with its state, its mission line and score, notices, commands for the whole
     *  mission, its own panels as cards, and what became of the newest commands. All of it plain text. */
    drawSide: function (m) {
        var M = this, root = document.getElementById("module_view");
        if (!root) return;
        // The page opens a mission in one of its own views after this one was opened: this tab is still the one that shows
        if (M.sideShown && !$("#modulemode").prop("checked")) M.showSide(true);
        // A module that has gone keeps its last panels on show, greyed, so the end of a run can still be read
        var panels = M.panelsHere(m);
        if (panels.length) M.lastPanels[m.name] = panels;
        else if (m.state !== "live") panels = M.lastPanels[m.name] || [];
        root.classList.toggle("mg-side-gone", m.state !== "live");
        var sig = function (x) { return JSON.stringify(x); };
        var mission = m.mission || {}, parts = [];
        var stateWords = m.state === "live" ? (m.clock ? "live · runs the clock" : "live") : m.state === "stale" ? "quiet" : "lost: the last it sent";
        parts.push({key: "head", sig: sig([m.title, m.name, m.state, stateWords, M.colourOf(m)]), make: function () {
            var head = M.el("div", "mg-side-head"), dot = M.el("span", "mg-module-dot");
            dot.style.background = m.state === "lost" ? "#9e9e9e" : M.colourOf(m);
            head.appendChild(dot);
            head.appendChild(M.el("h2", "", m.title || m.name));
            head.appendChild(M.el("span", "mg-side-state mg-side-" + m.state, stateWords));
            return head;
        }});
        if (mission.status) parts.push({key: "status", sig: sig(mission.status), make: function () { return M.el("div", "mg-side-status", mission.status); }});
        if (mission.score && mission.score.length) parts.push({key: "tiles", sig: sig(mission.score), make: function () {
            var tiles = M.el("div", "mg-side-tiles");
            _.each(mission.score, function (s) {
                var t = M.el("div", "mg-side-tile");
                t.appendChild(M.el("b", "", s.value));
                t.appendChild(M.el("span", "", s.label));
                tiles.appendChild(t);
            });
            return tiles;
        }});
        if ((m.notices || []).length) parts.push({key: "notices", sig: sig(m.notices), make: function () {
            var notes = M.el("div", "mg-side-notices");
            _.each(m.notices, function (n) { notes.appendChild(M.el("div", "mg-module-notice mg-module-" + (n.level || "info"), n.text)); });
            return notes;
        }});
        var offered = m.state !== "lost" ? M.offered(m, "mission") : [];
        if (offered.length) parts.push({key: "commands", sig: sig(offered), make: function () { return M.commandButtons(m, "mission", {}, "panel"); }});
        _.each(panels, function (p) {
            var key = m.name + "/" + p.id;
            // The card and its heading stay; only what is under the heading is made again when it changes
            parts.push({key: "card:" + key, sig: sig(p.label), make: function () {
                var card = M.el("details", "mg-side-card");
                card.open = !M.closedPanels[key];
                card.addEventListener("toggle", function () { M.closedPanels[key] = !card.open; });
                card.appendChild(M.el("summary", "", p.label));
                card.appendChild(M.el("div", "mg-side-body"));
                return card;
            }});
        });
        var sent = (m.sent || []).slice(-6).reverse();
        if (sent.length) parts.push({key: "sent", sig: sig(sent), make: function () {
            var card = M.el("div", "mg-side-card mg-side-sent");
            card.appendChild(M.el("h3", "", "Commands from the map"));
            _.each(sent, function (c) {
                var on = c.target && (c.target.asset || c.target.contact || c.target.area);
                var words = {sent: "sent", unanswered: "no answer yet", accepted: "accepted", refused: "refused", done: "done", failed: "failed"}[c.state] || c.state;
                var line = M.el("div", "mg-module-sent mg-module-sent-" + c.state, (c.label || c.command) + (on ? " · " + on : "") + ": " + words);
                if (c.reason) line.appendChild(M.el("span", "", c.reason));
                card.appendChild(line);
            });
            return card;
        }});
        M.reconcile(root, parts);
        _.each(panels, function (p) {
            var card = root._parts["card:" + m.name + "/" + p.id].el, body = card.lastChild;
            var bodySig = sig([p.lines, p.table, p.buttons, m.state === "lost"]);
            if (body._sig === bodySig) return;
            body._sig = bodySig;
            var buttons = p.buttons && p.buttons.length && m.state !== "lost" ? M.offered(m, "mission") : [];
            M.reconcile(body, _.compact([
                {key: "lines", sig: sig(p.lines), make: function () {
                    var d = M.el("div", "");
                    _.each(p.lines || [], function (l) { d.appendChild(M.el("p", "", l)); });
                    return d;
                }},
                p.table && {key: "table", sig: sig(p.table), make: function () {
                    var table = M.el("table", ""), tr = M.el("tr", "");
                    _.each(p.table.columns, function (c) { tr.appendChild(M.el("th", "", c)); });
                    table.appendChild(tr);
                    _.each(p.table.rows, function (r) {
                        var row = M.el("tr", "");
                        _.each(r, function (x) { row.appendChild(M.el("td", "", x === true ? "yes" : x === false ? "no" : x)); });
                        table.appendChild(row);
                    });
                    return table;
                }},
                buttons.length && {key: "buttons", sig: sig([p.buttons, buttons]), make: function () {
                    return M.commandButtons(m, "mission", {}, "panel", p.buttons);
                }}
            ]));
        });
    },

    /** Puts these in the box, but leaves each one that is there already and hasn't changed: this runs several times a second, and a
     *  button that is made again under the pointer loses the click. */
    redraw: function (box, nodes) {
        _.each(nodes, function (n, i) {
            var old = box.childNodes[i];
            if (!old) box.appendChild(n);
            else if (old.outerHTML !== n.outerHTML) box.replaceChild(n, old);
        });
        while (box.childNodes.length > nodes.length) box.removeChild(box.lastChild);
    },

    /** One block per module on the map: its name and state, its mission line, score and notices. The mission's sidebar
     *  module is drawn in the right-hand panel instead. */
    drawPanel: function (modules, map) {
        var M = this;
        var side = M.setUpSide(modules);
        if (side) {
            M.drawSide(side);
            modules = _.without(modules, side);
        }
        if (!M.panel) {
            M.panel = M.el("div", "mg-module-panel");
            M.panel.id = "module_panel";
            if (map.controls) map.controls[google.maps.ControlPosition.LEFT_BOTTOM].push(M.panel);
        }
        M.panel.hidden = !modules.length;
        M.redraw(M.panel, _.map(modules, function (m) {
            var box = M.el("div", "mg-module-box mg-module-" + m.state);
            var head = M.el("div", "mg-module-head");
            var dot = M.el("span", "mg-module-dot");
            dot.style.background = M.colourOf(m);
            head.appendChild(dot);
            head.appendChild(M.el("b", "", m.title || m.name));
            if (m.state !== "live") head.appendChild(M.el("span", "mg-module-state", m.state === "stale" ? "quiet" : "lost"));
            box.appendChild(head);
            box.style.borderLeftColor = M.colourOf(m);
            if (m.state !== "lost") _.each(M.doing(m), function (words) { box.appendChild(M.el("div", "mg-module-does", words)); });
            var mission = m.mission || {};
            if (mission.status) box.appendChild(M.el("div", "mg-module-status", mission.status));
            if (mission.score && mission.score.length) {
                var score = M.el("div", "mg-module-score");
                _.each(mission.score, function (s) {
                    var cell = M.el("span", "", s.label + " ");
                    cell.appendChild(M.el("b", "", s.value));
                    score.appendChild(cell);
                });
                box.appendChild(score);
            }
            _.each(m.notices || [], function (n) {
                box.appendChild(M.el("div", "mg-module-notice mg-module-" + (n.level || "info"), n.text));
            });
            // What became of the plan it was last asked for. Its plan only ever becomes the proposal that the operator confirms.
            if (m.plan) {
                var said = {asked: "Asked for a plan", proposed: "Its plan is the proposal now. Confirm to use it.", refused: "Its plan was not used", unanswered: "No plan came"}[m.plan.state] || m.plan.state;
                var line = M.el("div", "mg-module-sent mg-module-plan-" + m.plan.state, said);
                if (m.plan.state === "proposed" && m.plan.text) line.appendChild(M.el("span", "", m.plan.text));
                if (m.plan.reason) line.appendChild(M.el("span", "", m.plan.reason));
                box.appendChild(line);
            }
            if (m.detected) box.appendChild(M.el("div", "mg-module-sent", "Scans looked at: " + m.detected));
            // The module's detail layers, each with this seat's switch
            var mine = _.filter(M.view ? M.view.layers : [], function (l) { return l.id.indexOf(m.name + ".") === 0 && !l.protected; });
            if (mine.length && m.state !== "lost") {
                var layers = M.el("div", "mg-module-layers");
                _.each(mine, function (l) {
                    var label = M.el("label", ""), box_ = M.el("input", "");
                    box_.type = "checkbox";
                    box_.defaultChecked = l.shown;
                    box_.addEventListener("change", function () { M.post("view", {seat: M.seat, layer: l.id, shown: box_.checked}); });
                    label.appendChild(box_);
                    label.appendChild(M.el("span", "", " " + l.label));
                    layers.appendChild(label);
                });
                box.appendChild(layers);
            }
            if (m.state !== "lost" && M.offered(m, "mission").length) box.appendChild(M.commandButtons(m, "mission", {}, "panel"));
            _.each(M.panelsHere(m), function (p) { box.appendChild(M.modulePanel(m, p)); });
            // What became of the newest commands, newest first
            _.each((m.sent || []).slice(-4).reverse(), function (c) {
                var on = c.target && (c.target.asset || c.target.contact || c.target.area);
                var words = {sent: "sent", unanswered: "no answer yet", accepted: "accepted", refused: "refused", done: "done", failed: "failed"}[c.state] || c.state;
                var line = M.el("div", "mg-module-sent mg-module-sent-" + c.state, (c.label || c.command) + (on ? " · " + on : "") + (c.by === "program" ? " (by " + c.operator + ")" : "") + ": " + words);
                if (c.reason) line.appendChild(M.el("span", "", c.reason));
                box.appendChild(line);
            });
            return box;
        }));
    },

    /** The module's panels that this page's seat may see. */
    panelsHere: function (m) {
        var seat = this.seat;
        return _.filter(m.panels || [], function (p) {
            return !p.seats || !p.seats.length || _.some(p.seats, function (s) { return ((m.seats || {})[s] || s) === seat; });
        });
    },

    /** One panel that a module declared: lines, a table and buttons for its commands. Drawn here from plain values, open until closed. */
    modulePanel: function (m, p) {
        var M = this, key = m.name + "/" + p.id, d = M.el("details", "mg-module-own");
        d.open = !M.closedPanels[key];
        d.addEventListener("toggle", function () { M.closedPanels[key] = !d.open; });
        d.appendChild(M.el("summary", "", p.label));
        _.each(p.lines || [], function (l) { d.appendChild(M.el("div", "", l)); });
        if (p.table) {
            var table = M.el("table", ""), head = M.el("tr", "");
            _.each(p.table.columns, function (c) { head.appendChild(M.el("th", "", c)); });
            table.appendChild(head);
            _.each(p.table.rows, function (r) {
                var row = M.el("tr", "");
                _.each(r, function (x) { row.appendChild(M.el("td", "", x === true ? "yes" : x === false ? "no" : x)); });
                table.appendChild(row);
            });
            var scroll = M.el("div", "mg-module-table");
            scroll.appendChild(table);
            d.appendChild(scroll);
        }
        if (p.buttons && p.buttons.length && m.state !== "lost") d.appendChild(M.commandButtons(m, "mission", {}, "panel", p.buttons));
        return d;
    },

    open: function (target, marker, at) {
        var M = this;
        if (!M.popup) {
            // Narrow enough that its buttons wrap instead of running off the map near an edge
            M.popup = new google.maps.InfoWindow({maxWidth: 330});
            M.popup.addListener("closeclick", function () {
                M.popup.target = null;
                if (M.busy === "popup") { M.endForm(); M.busy = null; }
            });
        }
        if (M.busy === "popup") M.busy = null;
        M.popup.target = target;
        if (!M.fill()) return;
        // For a module that the mission lets watch what operators do; HARIS drops it otherwise
        if (M.view) $.ajax({url: "/portreeve/events", type: "POST", contentType: "application/json", headers: {"X-HARIS-Portreeve": "1"},
            data: JSON.stringify({seat: M.seat, kind: "select", module: target.module, thing: target.kind, id: target.id})});
        if (marker) M.popup.open(marker.getMap(), marker);
        else {
            M.popup.setPosition(at);
            M.popup.open(M.mapOf());
        }
    },

    /** The popup of an asset, contact or area: what the contract names, the module's own labelled values, its commands. */
    fill: function () {
        var M = this, target = M.popup.target, found = M.find(target);
        if (!found) return false;
        var item = found.item, m = found.module, kind = target.kind, key = target.module + "/" + kind + "/" + target.id;
        var sig = function (x) { return JSON.stringify(x); };
        var rows = [];
        if (kind === "contact" && item.state) rows.push(["State", item.state]);
        if (kind === "area" && item.kind) rows.push(["Kind", item.kind]);
        if (item.status) rows.push(["Status", item.status]);
        if (typeof item.battery === "number") rows.push(["Battery", Math.round(item.battery * 100) + " %"]);
        if (item.position && typeof item.position.alt === "number") rows.push(["Height", Math.round(item.position.alt) + " m"]);
        if (item.group) rows.push(["Group", item.group + (item.leader ? " (leader)" : "")]);
        if (item.badges && item.badges.length) rows.push(["Marked", item.badges.join(" · ")]);
        _.each(item.values || {}, function (v, k) {
            if (k.toLowerCase() === "battery" && typeof item.battery === "number") return;   // said once already
            rows.push([k, v === true ? "yes" : v === false ? "no" : v]);
        });
        var from = (kind === "contact" ? "Contact from " : kind === "area" ? "Area from " : "From ") + (m.title || m.name)
            + (m.state === "live" ? "" : m.state === "stale" ? " · quiet, so this may be out of date" : " · lost: last known");
        var offered = m.state !== "lost" ? M.offered(m, kind) : [];
        // The same popup element while it shows the same thing, so that a redraw doesn't take a click on its buttons
        var fresh = !M.popupBox || M.popupBox._key !== key;
        if (fresh) {
            M.popupBox = M.el("div", "mg-module-popup");
            M.popupBox._key = key;
        }
        M.reconcile(M.popupBox, _.compact([
            {key: "name", sig: sig(item.name || item.label || item.id), make: function () { return M.el("h4", "", item.name || item.label || item.id); }},
            {key: "from", sig: sig(from), make: function () { return M.el("div", "mg-module-from", from); }},
            rows.length && {key: "rows", sig: sig(rows), make: function () {
                var table = M.el("table", "");
                _.each(rows, function (r) {
                    var tr = M.el("tr", "");
                    tr.appendChild(M.el("th", "", r[0]));
                    tr.appendChild(M.el("td", "", r[1]));
                    table.appendChild(tr);
                });
                return table;
            }},
            offered.length && {key: "commands", sig: sig([offered, item.id]), make: function () {
                var t = {};
                t[kind] = item.id;
                return M.commandButtons(m, kind, t, "popup");
            }}
        ]));
        if (fresh) M.popup.setContent(M.popupBox);
        return true;
    }
};
