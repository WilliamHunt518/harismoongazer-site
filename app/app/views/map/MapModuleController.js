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
    things: {},       // "module/kind/id" -> {object, cone}
    panel: null,
    popup: null,      // the one info window; popup.target is {module, kind, id} of what it shows
    modules: [],
    busy: null,       // "popup" or "panel" while a command's form is open there, so that a redraw doesn't wipe it
    view: null,       // this seat's view as HARIS keeps it: {hidden, layers, change}; null while no module is there
    hidden: {},       // layer id -> true
    banner: null,
    closedPanels: {}, // "module/panel" -> true for a module's own panel that was closed here
    turnedOff: {},    // HARIS's own switches that a view change turned off, to turn back on when it is undone
    setting: false,   // true while this code flips one of HARIS's switches, so that it isn't taken for the operator's hand
    HARIS_LAYERS: {"haris.explored": "#explored_overlay_toggle", "haris.uncertainty": "#uncertainties_toggle"},
    seat: (function () {
        var m = /[?&]seat=([A-Za-z][A-Za-z0-9_.-]{0,47})/.exec(window.location.search);
        return m ? m[1] : "operator";
    })(),
    COLOURS: ["#00796b", "#6a1b9a", "#c2185b", "#3949ab", "#ef6c00", "#455a64"],
    AREAS: {danger: "#c62828", nofly: "#8e0000", search: "#1565c0", info: "#546e7a"},
    CONTACTS: {suspected: "#f9a825", confirmed: "#c62828", dismissed: "#9e9e9e"},
    LINES: {route: "#1565c0", link: "#00796b", info: "#546e7a"},

    bind: function (context) {
        this.bindEvents = _.bind(this.bindEvents, context);
        this.sync = _.bind(this.sync, context);
    },
    bindEvents: function () {
        this.state.on("change:modules", function () {
            MapModuleController.sync();
        });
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

    colourOf: function (name, i) {
        return this.COLOURS[i % this.COLOURS.length];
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

        _.each(modules, function (m, index) {
            var colour = m.state === "lost" ? "#9e9e9e" : M.colourOf(m.name, index);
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
                    label: {text: (c.label || c.id) + suffix, className: "mg-module-label mg-module-label-contact", fontSize: "11px"}});
            });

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
                    label: {text: (a.name || a.id) + suffix, className: "mg-module-label", fontSize: "11px"}});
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
        var M = this, map = M.panel && M.things && this.mapOf(), centre = map && map.getCenter ? map.getCenter() : null;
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
                // Where the map is centred now, to be changed by hand; an area is a circle round it
                i = input(label + " latitude", "number", centre ? centre.lat().toFixed(6) : "", "any");
                j = input("longitude", "number", centre ? centre.lng().toFixed(6) : "", "any");
                if (f.type === "area") k = input("radius (m)", "number", 100, "any");
                read.push(function (out) {
                    if (num(i) === null || num(j) === null) return;
                    var at = {lat: num(i), lng: num(j)};
                    out[f.name] = f.type === "area" ? {circle: {centre: at, radius: num(k) || 100}} : at;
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
        cancel.addEventListener("click", function () { M.busy = null; MapModuleController.sync(); });
        function give(e) {
            if (e) e.preventDefault();
            var fields = {};
            _.each(read, function (r) { r(fields); });
            M.send(m, c, target, fields, row, where);
        }
        go.addEventListener("click", give);
        form.addEventListener("submit", give);   // the Enter key
        row.appendChild(form);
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

    el: function (tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = String(text);
        return e;
    },

    /** One block per module on the map: its name and state, its mission line, score and notices. */
    drawPanel: function (modules, map) {
        var M = this;
        if (!M.panel) {
            M.panel = M.el("div", "mg-module-panel");
            M.panel.id = "module_panel";
            if (map.controls) map.controls[google.maps.ControlPosition.LEFT_BOTTOM].push(M.panel);
        }
        M.panel.textContent = "";
        M.panel.hidden = !modules.length;
        _.each(modules, function (m, index) {
            var box = M.el("div", "mg-module-box mg-module-" + m.state);
            var head = M.el("div", "mg-module-head");
            var dot = M.el("span", "mg-module-dot");
            dot.style.background = m.state === "lost" ? "#9e9e9e" : M.colourOf(m.name, index);
            head.appendChild(dot);
            head.appendChild(M.el("b", "", m.title || m.name));
            var does = _.compact([m.clock && "runs the clock", m.changesViews && "may change this view", m.plans && "plans", m.detects && "looks at scans", m.sits && "a program in the seat " + m.sits]).join(", ");
            var words = m.state === "live" ? does : m.state === "stale" ? "quiet" : "lost";
            if (words) head.appendChild(M.el("span", "mg-module-state", words));
            box.appendChild(head);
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
                    box_.checked = l.shown;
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
            M.panel.appendChild(box);
        });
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
            M.popup = new google.maps.InfoWindow();
            M.popup.addListener("closeclick", function () {
                M.popup.target = null;
                if (M.busy === "popup") M.busy = null;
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
        var item = found.item, m = found.module, kind = target.kind;
        var box = M.el("div", "mg-module-popup");
        box.appendChild(M.el("h4", "", item.name || item.label || item.id));
        box.appendChild(M.el("div", "mg-module-from", (kind === "contact" ? "Contact from " : kind === "area" ? "Area from " : "From ") + (m.title || m.name)
            + (m.state === "live" ? "" : m.state === "stale" ? " · quiet, so this may be out of date" : " · lost: last known")));
        var rows = [];
        if (kind === "contact" && item.state) rows.push(["State", item.state]);
        if (kind === "area" && item.kind) rows.push(["Kind", item.kind]);
        if (item.status) rows.push(["Status", item.status]);
        if (typeof item.battery === "number") rows.push(["Battery", Math.round(item.battery * 100) + " %"]);
        if (item.position && typeof item.position.alt === "number") rows.push(["Height", Math.round(item.position.alt) + " m"]);
        if (item.group) rows.push(["Group", item.group + (item.leader ? " (leader)" : "")]);
        if (item.badges && item.badges.length) rows.push(["", item.badges.join(" · ")]);
        _.each(item.values || {}, function (v, k) { rows.push([k, v === true ? "yes" : v === false ? "no" : v]); });
        var table = M.el("table", "");
        _.each(rows, function (r) {
            var tr = M.el("tr", "");
            tr.appendChild(M.el("th", "", r[0]));
            tr.appendChild(M.el("td", "", r[1]));
            table.appendChild(tr);
        });
        if (rows.length) box.appendChild(table);
        if (m.state !== "lost" && M.offered(m, kind).length) {
            var t = {};
            t[kind] = item.id;
            box.appendChild(M.commandButtons(m, kind, t, "popup"));
        }
        M.popup.setContent(box);
        return true;
    }
};
