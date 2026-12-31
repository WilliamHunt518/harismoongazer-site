/*
 * Custom layouts for the Mission page (sandbox.html), in the Modern look: panels on the left and right of the map, each split into
 * areas, and each area choosing what it shows from its title bar, as in a photo or video editor. Any area can go to a window of its
 * own, for another monitor. docs/layouts.md
 *
 * What an area can show is a "piece": a part of the page that already exists, moved there whole, so that it works as it always did
 * (the Monitor figures, Task Edit, the scans, the clicked drone's corner view, the side panel as it was), or one of the lower panels
 * (App.Lower: Behaviour, Communication, Modules and any added later). A piece is in one area of a window at a time; choosing it in
 * another moves it there. Whatever no area holds stays in the side panel ("Mission panel"), so nothing is ever out of reach.
 *
 * Every window is a whole Mission page of its own, connected to the same HARIS: a window for another monitor shows only its areas
 * (and may show the map too). The windows tell each other, by a BroadcastChannel, which drone was clicked and which of Monitor,
 * Task Edit and View Scans is on, so that a panel on another screen follows the drone chosen on the map.
 *
 * "Standard" is the page exactly as it was: nothing is moved until a layout is chosen. Layouts are kept in this browser
 * (localStorage "haris.layout.v1").
 */
(function () {
    "use strict";
    var KEY = "haris.layout.v1", CHANNEL = "haris-layout";
    var params = new URLSearchParams(location.search), windowName = params.get("dock");      // null in the main window
    var sim = null, saved = null, roots = {}, homes = {}, channel = null, quiet = 0, pending = false, screens = null;

    // ---------- Pieces ----------

    var BASE = [
        {id: "mission", title: "Mission panel", note: "Monitor, Task Edit and View Scans, as the side panel always was", el: "#control"},
        {id: "drone", title: "Clicked drone", note: "Its camera, its figures, and Gazebo's model of it", el: "#accordion_smallview", forced: true},
        {id: "monitor", title: "Monitor", note: "Success chances, schedule and the rest of Monitor", el: "#monitor_accordions", forced: true},
        {id: "edit", title: "Task Edit", note: "Allocation, score and workload", el: "#edit_contexts", forced: true, mode: 2},
        {id: "scans", title: "Scans", note: "The scans list: a click opens the scan viewer", el: "#scan_view", forced: true, mode: 3},
        {id: "extras", title: "Lower panels, as tabs", note: "Behaviour, Communication and the others together", el: "#lower_panels"},
        {id: "map", title: "Map", note: "The map and the scan viewer", el: ".ui-layout-center", windowOnly: true}
    ];

    function pieces() {
        var list = BASE.filter(function (p) { return !p.windowOnly || windowName; });
        if (window.App && App.Lower && App.Lower.list) App.Lower.list().forEach(function (p) {
            list.push({id: "lower:" + p.id, title: p.title, note: p.has ? "A lower panel" : "A lower panel: nothing for it in this mission yet", lower: p.id});
        });
        return list;
    }

    function piece(id) {
        return pieces().filter(function (p) { return p.id === id; })[0] || null;
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = text;
        return e;
    }

    function button(cls, text, title, onclick) {
        var b = el("button", cls, text);
        b.type = "button";
        if (title) { b.title = title; b.setAttribute("aria-label", title); }
        b.addEventListener("click", onclick);
        return b;
    }

    /** Where a piece lives when no area holds it: a marker in its old place, made the first time it moves. */
    function home(p) {
        if (homes[p.id]) return homes[p.id];
        var node = document.querySelector(p.el);
        if (!node || !node.parentNode) return null;
        var mark = document.createComment("layout: " + p.id + " is at home here");
        node.parentNode.insertBefore(mark, node);
        var away = null;
        if (p.id !== "mission" && p.id !== "map" && p.id !== "extras") {
            away = el("p", "mg-dock-away", p.title + " is in an area of its own.");
            away.dataset.for = p.id;
            away.hidden = true;
            node.parentNode.insertBefore(away, mark);
        }
        var control = document.getElementById("control");
        homes[p.id] = {mark: mark, node: node, away: away, inControl: !!control && control !== node && control.contains(node)};
        return homes[p.id];
    }

    function sendHome(id) {
        var p = piece(id) || BASE.filter(function (b) { return b.id === id; })[0];
        if (!p) return;
        if (p.lower) { App.Lower.unplace(p.lower); return; }
        var h = homes[id];
        if (!h) return;
        h.node.classList.remove("mg-piece", "mg-piece-forced");
        h.mark.parentNode.insertBefore(h.node, h.mark);
        if (h.away) h.away.hidden = true;
    }

    /** Puts the piece into an area's body. False when it isn't on the page (yet). */
    function bring(p, body) {
        if (p.lower) {
            if (!App.Lower.list().some(function (x) { return x.id === p.lower; })) return false;
            var box = body.appendChild(el("div", "mg-dock-lower"));
            App.Lower.place(p.lower, box);
            return true;
        }
        if (p.id === "extras" && App.Lower && App.Lower.slot) App.Lower.slot();
        var h = home(p);
        if (!h) return false;
        h.node.classList.add("mg-piece");
        if (p.forced) h.node.classList.add("mg-piece-forced");
        if (h.inControl) body.classList.add("mg-in-control");     // styled as in the side panel, where it came from
        body.appendChild(h.node);
        if (h.away) h.away.hidden = false;
        return true;
    }

    // ---------- Layouts: a tree for each side, of splits and areas ----------

    function leaf(id) { return {piece: id || null}; }
    function split(dir, parts, sizes) { return {dir: dir, parts: parts, sizes: sizes || parts.map(function () { return 1 / parts.length; })}; }

    var PRESETS = {
        standard: {title: "Standard", note: "The page as it always was"},
        sides: {title: "Two sides", note: "The clicked drone and the lower panels on the left, the side panel on the right",
            make: function () { return {left: split("col", [leaf("drone"), leaf("extras")], [0.55, 0.45]), right: leaf("mission"), leftSize: 380}; }},
        drone: {title: "Big drone view", note: "A large corner view and Behaviour on the left; the side panel on the right",
            make: function () { return {left: split("col", [leaf("drone"), leaf("lower:behaviour")], [0.7, 0.3]), right: split("col", [leaf("mission"), leaf("extras")], [0.6, 0.4]), leftSize: 560}; }},
        empty: {title: "Start from one area", note: "Only the side panel; split it and choose what each area shows",
            make: function () { return {left: null, right: leaf("mission")}; }}
    };

    function load() {
        try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { saved = {}; }
        saved.windows = saved.windows || {};
        return saved;
    }

    /** Writes this window's part only, over what the other windows have written since. */
    function store() {
        var all;
        try { all = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { all = {}; }
        all.windows = all.windows || {};
        if (windowName) {
            if (saved.windows[windowName]) all.windows[windowName] = saved.windows[windowName]; else delete all.windows[windowName];
        } else {
            all.main = saved.main || null;
            if (saved.mine) all.mine = saved.mine;
            Object.keys(saved.windows).forEach(function (n) { if (!all.windows[n] || saved.windows[n].fresh) { all.windows[n] = saved.windows[n]; delete all.windows[n].fresh; } });
            Object.keys(all.windows).forEach(function (n) { if (!saved.windows[n] && forgotten[n]) delete all.windows[n]; });
        }
        var mineNow = saved.windows[windowName];
        saved.windows = all.windows;
        if (windowName && mineNow) saved.windows[windowName] = mineNow;
        try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* private browsing: kept for this page only */ }
    }
    var forgotten = {};

    /** This window's layout: the main window's, or a window's of its own. */
    function mine() {
        if (windowName) return saved.windows[windowName] || (saved.windows[windowName] = {tree: leaf(null)});
        return saved.main || null;
    }

    function walk(node, f) {
        if (!node) return;
        f(node);
        (node.parts || []).forEach(function (p) { walk(p, f); });
    }

    // ---------- Drawing ----------

    function render() {
        var my = mine();
        // Everything goes home first, then back out to wherever it is now: simpler than working out what moved
        Object.keys(homes).forEach(sendHome);
        if (window.App && App.Lower && App.Lower.list) App.Lower.list().forEach(function (p) { App.Lower.unplace(p.id); });
        document.body.classList.toggle("mg-docked", !!my);
        placeButton(!!my);
        if (!my) {
            if (roots.left) roots.left.textContent = "";
            if (roots.right) { roots.right.remove(); roots.right = null; }
            showWest(false);
            refresh();
            return;
        }
        if (windowName) {
            draw(roots.window, my.tree, function (t) { my.tree = t; }, true);
        } else {
            if (!roots.right) {
                roots.right = el("div", "mg-dock-root");
                roots.right.id = "mg-dock-east";
                document.querySelector(".ui-layout-east").appendChild(roots.right);
            }
            draw(roots.right, my.right, function (t) { my.right = t || leaf(null); }, true);
            if (my.left) draw(roots.left, my.left, function (t) { my.left = t; }, false);
            else roots.left.textContent = "";
            showWest(!!my.left, my.leftSize);
        }
        refresh();
    }

    function showWest(on, size) {
        var layout = $("body").layout ? $("body").layout() : null;
        if (!layout || !layout.state || !layout.state.west) return;
        if (on) {
            if (layout.state.west.isHidden) layout.show("west");
            if (size && Math.abs(layout.state.west.size - size) > 2) layout.sizePane("west", size);
        } else if (!layout.state.west.isHidden) layout.hide("west");
    }

    /** Draws a tree into root. keep is told of the tree after a change; last: whether its last area must stay. */
    function draw(root, tree, keep, last) {
        root.textContent = "";
        if (!tree) return;
        root.appendChild(node(tree, function (t) { keep(t); changed(); }, last));
    }

    function node(n, replace, last) {
        if (!n.parts) return area(n, replace, last);
        var box = el("div", "mg-dock-split mg-dock-" + n.dir);
        n.parts.forEach(function (part, i) {
            if (i > 0) box.appendChild(handle(n, i, box));
            var cell = node(part, function (t) {
                if (t) { n.parts[i] = t; replace(n); return; }
                n.parts.splice(i, 1);
                var gone = n.sizes.splice(i, 1)[0];
                n.sizes[Math.max(0, i - 1)] += gone;
                replace(n.parts.length === 1 ? n.parts[0] : n);
            }, false);
            cell.style.flex = n.sizes[i] + " 1 0";
            box.appendChild(cell);
        });
        return box;
    }

    /** The line between two areas, dragged to share the room between them. */
    function handle(n, i, box) {
        var h = el("div", "mg-dock-handle");
        h.setAttribute("role", "separator");
        h.title = "Drag to resize";
        h.addEventListener("pointerdown", function (ev) {
            ev.preventDefault();
            h.setPointerCapture(ev.pointerId);
            var cells = [].filter.call(box.children, function (c) { return !c.classList.contains("mg-dock-handle"); });
            var a = cells[i - 1], b = cells[i], row = n.dir === "row";
            var start = row ? ev.clientX : ev.clientY, sa = row ? a.offsetWidth : a.offsetHeight, sb = row ? b.offsetWidth : b.offsetHeight;
            var share = n.sizes[i - 1] + n.sizes[i];
            function move(e) {
                var d = (row ? e.clientX : e.clientY) - start, total = sa + sb;
                var x = Math.max(60, Math.min(total - 60, sa + d));
                n.sizes[i - 1] = share * x / total;
                n.sizes[i] = share - n.sizes[i - 1];
                a.style.flex = n.sizes[i - 1] + " 1 0";
                b.style.flex = n.sizes[i] + " 1 0";
                refreshSoon();
            }
            function up() {
                h.removeEventListener("pointermove", move);
                h.removeEventListener("pointerup", up);
                store();
                refresh();
            }
            h.addEventListener("pointermove", move);
            h.addEventListener("pointerup", up);
        });
        return h;
    }

    function area(n, replace, last) {
        var box = el("section", "mg-dock-area"), bar = box.appendChild(el("header", "mg-dock-bar")), body = box.appendChild(el("div", "mg-dock-body"));
        var choose = bar.appendChild(el("select", "mg-dock-choose"));
        choose.setAttribute("aria-label", "What this area shows");
        choose.appendChild(new Option("Choose what to show…", ""));
        var here = held();
        pieces().forEach(function (p) {
            var o = new Option(p.title + (here[p.id] && p.id !== n.piece ? "  (moves it here)" : ""), p.id);
            o.title = p.note || "";
            choose.appendChild(o);
        });
        choose.value = n.piece || "";
        choose.addEventListener("change", function () {
            var id = choose.value || null, my = mine();
            if (id) [my.tree, my.left, my.right].forEach(function (t) { walk(t, clear(id)); });
            n.piece = id;
            replace(n);
        });
        var tools = bar.appendChild(el("span", "mg-dock-tools"));
        tools.appendChild(button("mg-dock-tool", "⬒", "Split into two, one above the other", function () { replace(split("col", [n, leaf(null)])); }));
        tools.appendChild(button("mg-dock-tool", "◨", "Split into two, side by side", function () { replace(split("row", [n, leaf(null)])); }));
        tools.appendChild(button("mg-dock-tool", "⧉", "Move to a window of its own, for another monitor", function () {
            var id = n.piece;
            if (!last) replace(null); else { n.piece = null; replace(n); }
            openWindow(id ? leaf(id) : leaf(null));
        }));
        if (!last) tools.appendChild(button("mg-dock-tool", "✕", "Close this area", function () { replace(null); }));
        else if (n.piece) tools.appendChild(button("mg-dock-tool", "✕", "Empty this area", function () { n.piece = null; replace(n); }));

        var p = n.piece && piece(n.piece);
        if (p) {
            box.dataset.piece = p.id;
            if (p.mode) body.appendChild(modeNote(p));
            if (!bring(p, body)) {
                body.appendChild(el("p", "mg-dock-wait", p.title + " isn't on this page yet. It comes when the mission has it."));
                waitFor();
            }
        } else if (n.piece) {
            body.appendChild(el("p", "mg-dock-wait", "Waiting for a panel called “" + n.piece + "”. It comes when the mission has it."));
            waitFor();
        } else {
            var pick = body.appendChild(el("div", "mg-dock-pick"));
            pick.appendChild(el("p", null, "Choose what this area shows:"));
            pieces().forEach(function (x) {
                var b = pick.appendChild(button("mg-dock-pick-one", x.title, null, function () {
                    choose.value = x.id;
                    choose.dispatchEvent(new Event("change"));
                }));
                b.dataset.piece = x.id;
                b.appendChild(el("small", null, x.note || ""));
            });
        }
        return box;
    }

    function clear(id) {
        return function (x) { if (!x.parts && x.piece === id) x.piece = null; };
    }

    /** Which pieces an area of this window holds now. */
    function held() {
        var my = mine() || {}, out = {};
        [my.tree, my.left, my.right].forEach(function (t) { walk(t, function (x) { if (x.piece) out[x.piece] = true; }); });
        return out;
    }

    /** Task Edit and the scans belong to a mode of the map: off, the area says so and offers to switch. */
    function modeNote(p) {
        var note = el("div", "mg-dock-mode");
        note.dataset.mode = p.mode;
        note.appendChild(el("span", null, p.mode === 2 ? "Task Edit is off: the map is in Monitor." : "Scans open in the scan viewer, over the map."));
        note.appendChild(button("mg-dock-mode-go", p.mode === 2 ? "Edit tasks" : "Open the scans", null, function () { view(p.mode === 2 ? "editmode" : "scanmode"); }));
        return note;
    }

    function view(value) {
        if (window.MapController && MapController.onViewModePressed) MapController.onViewModePressed(value);
    }

    function waitFor() {
        if (pending) return;
        pending = true;
        setTimeout(function () { pending = false; render(); }, 1500);
    }

    /** After an area was changed by hand: kept, also as "Mine" to come back to after trying a preset. */
    function changed() {
        if (!windowName && saved.main) {
            saved.main.preset = "mine";
            saved.mine = JSON.parse(JSON.stringify(saved.main));
        }
        store();
        render();
    }

    var soon = 0;
    function refreshSoon() {
        if (soon) return;
        soon = setTimeout(function () { soon = 0; refresh(); }, 120);
    }

    function refreshViews() {
        if (!sim || !sim.views) return;
        try {
            if (sim.views.map) sim.views.map.trigger("refresh");
            if (sim.views.camera) sim.views.camera.trigger("refresh");
        } catch (e) { /* a map not made yet */ }
    }

    /** The maps and the camera redraw for their new size. */
    function refresh() {
        if (!sim || !sim.views) return;
        try {
            if (sim.views.map) sim.views.map.trigger("refresh");
            if (sim.views.camera) sim.views.camera.trigger("refresh");
            var layout = $("body").layout && $("body").layout();
            if (layout && layout.resizeAll && !windowName) layout.resizeAll();
        } catch (e) { /* a map not made yet */ }
    }

    // ---------- Windows for other monitors ----------

    function openWindow(tree, where) {
        var names = Object.keys(saved.windows), n = 1;
        while (names.indexOf("panels-" + n) >= 0) n++;
        var name = "panels-" + n;
        saved.windows[name] = {tree: tree, at: where || null, fresh: true};
        store();
        return launch(name);
    }

    function launch(name) {
        var w = saved.windows[name], at = w.at, features = "popup";
        if (at) features += ",left=" + Math.round(at.left) + ",top=" + Math.round(at.top) + ",width=" + Math.round(at.width) + ",height=" + Math.round(at.height);
        else features += ",width=900,height=760";
        var url = location.pathname + "?" + keepParams() + "dock=" + encodeURIComponent(name);
        var opened = window.open(url, "haris-" + name, features);
        if (!opened) toast("The browser stopped the window from opening. Allow pop-ups for this page, then try again.");
        renderMenu();
        return opened;
    }

    function keepParams() {
        var keep = new URLSearchParams(location.search);
        keep.delete("dock");
        var s = keep.toString();
        return s ? s + "&" : "";
    }

    /** The screens this computer has, with the browser's leave (Chrome and Edge). Null where it can't tell. */
    function askScreens() {
        if (!window.getScreenDetails) return Promise.resolve(null);
        return window.getScreenDetails().then(function (d) {
            screens = d.screens;
            if (d.addEventListener) d.addEventListener("screenschange", function () { screens = d.screens; renderMenu(); });
            return screens;
        }).catch(function () { return null; });
    }

    function placeOn(s) {
        return {left: s.availLeft, top: s.availTop, width: s.availWidth, height: s.availHeight};
    }

    // ---------- Telling the other windows ----------

    function tell(msg) {
        if (!channel) return;
        msg.from = windowName || "main";
        try { channel.postMessage(msg); } catch (e) { /* closed */ }
    }

    function hear(ev) {
        var m = ev.data || {};
        if (!sim || !sim.state) return;
        if (m.type === "agent" && (m.id || null) !== (sim.views.clickedAgent || null)) {
            var a = m.id ? sim.state.agents.get(m.id) : null;
            if (!a && m.id) return;
            quiet++;
            try { sim.views.map.updateClickedAgent(a); } finally { quiet--; }
        } else if (m.type === "mode" && window.MapController && sim.state.getEditMode() !== m.mode) {
            quiet++;
            try { MapController.swapMode(m.mode, false); } finally { quiet--; }
        } else if (m.type === "who") {
            if (windowName) tell({type: "here", name: windowName});
        } else if (m.type === "here" || m.type === "bye") {
            open[m.name] = m.type === "here";
            renderMenu();
        }
    }

    var open = {}, closing = false;

    /** Wraps the page's own: a click on a drone and a change of mode go to the other windows too. */
    function listen() {
        var map = sim.views.map, was = map.updateClickedAgent;
        map.updateClickedAgent = function (agent) {
            var r = was.apply(this, arguments);
            if (!quiet) tell({type: "agent", id: agent ? agent.getId() : null});
            return r;
        };
        var swap = MapController.swapMode;
        MapController.swapMode = function (mode) {
            var r = swap.apply(this, arguments);
            document.body.dataset.mgMode = mode;
            if (!quiet) tell({type: "mode", mode: mode});
            return r;
        };
        document.body.dataset.mgMode = sim.state.getEditMode() || 1;
        // A click on a scan while the map shows: the scan viewer opens first, so the scan opens in it
        document.addEventListener("click", function (ev) {
            var scans = document.getElementById("scan_view");
            if (!scans || !scans.classList.contains("mg-piece") || !scans.contains(ev.target)) return;
            if (sim.state.getEditMode() !== 3 && ev.target.closest("button")) view("scanmode");
        }, true);
    }

    // ---------- The Layout button and its menu ----------

    var menu = null, menuButton = null;

    function toast(text) {
        var t = el("p", "mg-dock-toast", text);
        document.body.appendChild(t);
        setTimeout(function () { t.remove(); }, 6000);
    }

    function buildButton() {
        menuButton = button("mg-dock-button", "Layout", "Arrange the panels: split them, choose what each shows, or send one to another monitor", function (ev) {
            ev.stopPropagation();
            if (menu && !menu.hidden) { menu.hidden = true; return; }
            openMenu();
        });
        menuButton.setAttribute("aria-haspopup", "true");
        menu = el("div", "mg-dock-menu");
        menu.hidden = true;
        menu.addEventListener("click", function (ev) { ev.stopPropagation(); });
        document.addEventListener("click", function () { if (menu) menu.hidden = true; });
        document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && menu) menu.hidden = true; });
        if (windowName) {
            var bar = el("header", "mg-dock-windowbar");
            bar.appendChild(el("strong", null, "HARIS"));
            bar.appendChild(el("span", "mg-dock-windowname", "Panels · " + windowName.replace("panels-", "window ")));
            bar.appendChild(button("mg-dock-wbtn", "Fill this screen", "Full screen on this monitor (Esc to leave)", function () {
                if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(function () {});
            }));
            bar.appendChild(menuButton);
            bar.appendChild(button("mg-dock-wbtn", "Close window", "Close this window and forget it", function () {
                delete saved.windows[windowName];
                store();
                closing = true;
                tell({type: "bye", name: windowName});
                window.close();
            }));
            roots.window.parentNode.insertBefore(bar, roots.window);
            bar.appendChild(menu);
        } else {
            document.querySelector(".ui-layout-east").appendChild(menuButton);
            document.body.appendChild(menu);
        }
    }

    /** Standard: over the side panel's title. In a layout: in a strip of its own at the top of the right-hand side. */
    function placeButton(docked) {
        if (windowName || !menuButton) return;
        var east = document.querySelector(".ui-layout-east");
        if (docked) {
            if (!roots.strip) {
                roots.strip = el("div", "mg-dock-strip");
                var a = roots.strip.appendChild(el("a", "mg-dock-home", "← Scenarios"));
                a.href = "./";
                roots.strip.appendChild(el("span", "mg-dock-strip-title", "HARIS Moongazer"));
            }
            east.insertBefore(roots.strip, east.firstChild);
            roots.strip.appendChild(menuButton);
        } else {
            if (roots.strip) roots.strip.remove();
            east.appendChild(menuButton);
        }
    }

    function openMenu() {
        renderMenu();
        menu.hidden = false;
        if (windowName) return;
        var r = menuButton.getBoundingClientRect();
        menu.style.top = Math.round(r.bottom + 6) + "px";
        menu.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + "px";
    }

    function renderMenu() {
        if (!menu) return;
        menu.textContent = "";
        if (!windowName) {
            menu.appendChild(el("h3", null, "Layout of this window"));
            var now = saved.main ? saved.main.preset || "mine" : "standard";
            Object.keys(PRESETS).forEach(function (k) {
                var p = PRESETS[k];
                menu.appendChild(choice(p.title, p.note, now === k, function () {
                    saved.main = p.make ? p.make() : null;
                    if (saved.main) saved.main.preset = k;
                    store();
                    render();
                    renderMenu();
                }));
            });
            if (saved.mine) menu.appendChild(choice("Mine", "The layout you last arranged yourself", now === "mine", function () {
                saved.main = JSON.parse(JSON.stringify(saved.mine));
                saved.main.preset = "mine";
                store();
                render();
                renderMenu();
            }));
        }
        menu.appendChild(el("h3", null, "Other monitors"));
        menu.appendChild(el("p", "mg-dock-hint", "A window of its own shows any panels you choose, and follows the drone clicked on the map."));
        var row = menu.appendChild(el("div", "mg-dock-buttons"));
        if (screens && screens.length > 1) {
            screens.forEach(function (s, i) {
                if (s.isCurrent && !windowName) return;
                row.appendChild(button("mg-dock-go", "New window on " + (s.label || "screen " + (i + 1)), "Opens filling that monitor", function () {
                    openWindow(leaf(null), placeOn(s));
                }));
            });
        }
        row.appendChild(button("mg-dock-go", "New window", "Opens here; drag it to another monitor", function () { openWindow(leaf(null)); }));
        if (window.getScreenDetails && !screens) row.appendChild(button("mg-dock-go mg-dock-quiet", "Find my monitors", "The browser asks once whether HARIS may place windows on your monitors", function () {
            askScreens().then(renderMenu);
        }));
        var shut = Object.keys(saved.windows).filter(function (n) { return n !== windowName && !open[n]; });
        if (shut.length && !windowName) {
            menu.appendChild(button("mg-dock-go", "Open my other window" + (shut.length > 1 ? "s (" + shut.length + ")" : ""), "As they were last arranged. A browser may let only one open per click.", function () {
                shut.forEach(launch);
            }));
            menu.appendChild(button("mg-dock-go mg-dock-quiet", "Forget them", "Their arrangements are deleted", function () {
                shut.forEach(function (n) { delete saved.windows[n]; forgotten[n] = true; });
                store();
                renderMenu();
            }));
        }
        menu.appendChild(el("p", "mg-dock-hint", "Choose what an area shows from its title bar. ⬒ and ◨ split it, ⧉ sends it to a window of its own, and the lines between areas drag."));
    }

    function choice(title, note, on, pick) {
        var b = button("mg-dock-choice" + (on ? " is-on" : ""), title, note, pick);
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.appendChild(el("small", null, note));
        return b;
    }

    // ---------- Start ----------

    function start(simulator) {
        if (window.MG_LOOK === "classic" || !document.querySelector(".ui-layout-east")) return;
        sim = simulator;
        load();
        if (windowName) {
            document.body.classList.add("mg-dock-window");
            var frame = el("div", "mg-dock-frame");
            roots.window = frame.appendChild(el("div", "mg-dock-root"));
            document.body.appendChild(frame);
            document.title = "HARIS · panels";
            window.addEventListener("beforeunload", function () {
                var w = saved.windows[windowName];
                if (w && !closing) {
                    w.at = {left: window.screenX, top: window.screenY, width: window.outerWidth, height: window.outerHeight};
                    store();
                }
                tell({type: "bye", name: windowName});
            });
        } else {
            roots.left = el("div", "mg-dock-root");
            roots.left.id = "mg-dock-west";
            var west = document.querySelector(".ui-layout-west");
            if (west) west.appendChild(roots.left);
            var layout = $("body").layout && $("body").layout();
            if (layout && layout.options && layout.options.west) layout.options.west.onresize_end = function () {
                if (saved.main && layout.state.west && !layout.state.west.isHidden) { saved.main.leftSize = layout.state.west.size; store(); }
                // The layout has just sized every pane: only the maps and the camera need to follow (sizing them all
                // again from here redrew the maps several times over)
                refreshViews();
            };
        }
        if (window.BroadcastChannel) {
            channel = new BroadcastChannel(CHANNEL);
            channel.onmessage = hear;
        }
        // Another window wrote: its part is taken in, this window's own is left as it is here
        window.addEventListener("storage", function (ev) {
            if (ev.key !== KEY) return;
            var all;
            try { all = JSON.parse(ev.newValue) || {}; } catch (e) { return; }
            var keep = mine();
            saved.windows = all.windows || {};
            if (windowName && keep) saved.windows[windowName] = keep;
            renderMenu();
        });
        // Each piece's place in the side panel, noted before anything moves
        BASE.forEach(function (p) { if (p.id !== "extras" && (!p.windowOnly || windowName)) home(p); });
        listen();
        buildButton();
        render();
        placeButton(!!mine());
        tell({type: windowName ? "here" : "who", name: windowName});
        if (window.getScreenDetails && navigator.permissions) {
            navigator.permissions.query({name: "window-management"}).then(function (s) { if (s.state === "granted") askScreens().then(renderMenu); }).catch(function () {});
        }
    }

    window.MGDock = {
        start: start,
        /** For checks and other parts of HARIS: the layout of this window, and a way to set it. */
        layout: function () { return JSON.parse(JSON.stringify(mine())); },
        use: function (preset) {
            if (windowName) return;
            var p = PRESETS[preset];
            saved.main = p && p.make ? p.make() : null;
            if (saved.main) saved.main.preset = preset;
            store();
            render();
        },
        set: function (layout) {
            if (windowName) saved.windows[windowName] = layout; else saved.main = layout;
            store();
            render();
        },
        pieces: function () { return pieces().map(function (p) { return {id: p.id, title: p.title}; }); },
        openWindow: function (tree) { return openWindow(tree || leaf(null)); }
    };
})();
