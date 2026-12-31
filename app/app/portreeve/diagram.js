/* The diagram on the Portreeve page: the main parts of HARIS down the middle, and each module that is signed in drawn beside
 * them, with a line to every part it plugs into. It draws what GET /portreeve says and nothing else, so it is always the
 * mission as it stands. A full line is something the module holds; a broken one is something it asked for and didn't get.
 *
 * PortreeveDiagram.draw(el, view) fills el. Call it as often as you like: it only draws again when something has changed.
 * A module's words are only ever put on the page as text. */
window.PortreeveDiagram = (function () {
    "use strict";

    /**
     * The parts of HARIS, from the top. "own" is what HARIS does there by itself, and "rest" the roots of its REST
     * handlers for that part (server/controller/ConnectionController.java), so a reader can find the code.
     */
    var PARTS = [
        {id: "map", name: "Map and clock", own: "What is where, the time, the weather and the 3D places", rest: ["/state.json", "/mode", "/weather", "/places"]},
        {id: "vehicles", name: "Drones and vehicles", own: "Where they go, their batteries, and the real drones", rest: ["/agents", "/vehicles", "/vehicletypes", "/fleet"]},
        {id: "motion", name: "Physics", own: "How each type flies: wind, gusts, avoiding each other", rest: []},
        {id: "programs", name: "Behaviours (Witsmith)", own: "The rules each drone follows by itself", rest: ["/witsmith"]},
        {id: "hand", name: "Flying by hand", own: "A pilot at the keys, with wingmen", rest: ["/flight"]},
        {id: "radio", name: "Radio", own: "Which drones can hear the hub, and what gets through", rest: []},
        {id: "tasks", name: "Tasks and planning", own: "Who does which task", rest: ["/tasks", "/targets", "/allocation", "/strattac"]},
        {id: "scans", name: "Cameras and scans", own: "Pictures of the ground, and what is in them", rest: ["/companion", "/feeds", "/visualizer"]},
        {id: "operator", name: "Operator's screen", own: "The map, the panels, the orders and the seats", rest: ["/ui", "/preset", "/handover"]},
        {id: "record", name: "Mission record", own: "What happened, and when, to replay", rest: ["/recordings", "/mission", "/review"]}
    ];

    /** Where a module's part of the work comes in: the 3D companion has its own door; movement and radio have the step call. */
    function door(m, part) {
        if (part === "scans" && (m.wants || {}).pictures && !(m.wants || {}).detector) return "/companion";
        if (part === "motion" || part === "radio") return "…/" + m.name + "/step";
        return "…/" + m.name + "/exchange";
    }

    function list(words) {
        return words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + " and " + words[words.length - 1];
    }

    function some(ids, all) {
        return ids.length > 3 ? ids.length + " " + all : list(ids);
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    /** What each thing a module can want is, as [key, part, what it does once it has it, what it is called when it doesn't]. */
    function wanted(m) {
        var w = m.wants || {}, g = m.granted || {}, out = [], world = w.world, sends = m.sends || {}, moves = m.moves || [];
        function add(part, has, does, called) { out.push({part: part, has: !!has, words: has ? does : called}); }
        if (world) {
            var things = (sends.assets || 0) + (sends.areas || 0) + (sends.contacts || 0) + (sends.lines || 0);
            add("map", g.world, things ? "adds " + things + (things === 1 ? " thing" : " things") : "may add to it", "the map");
            if (world.clock) add("map", g.clock, "runs the clock", "the clock");
            if (world.assets && world.assets !== "own") {
                var has = g.claims && g.claims !== "none";
                add("vehicles", has, moves.length ? "moves " + some(moves, "drones") : "may move " + (Array.isArray(g.claims) ? some(g.claims, "drones") : "them"), Array.isArray(world.assets) ? some(world.assets, "drones") : "the drones");
            }
        }
        if (w.motion) add("motion", g.motion, "works out how they fly", "how they fly");
        if (w.radio) add("radio", g.radio, "works out the links", "the links");
        if (w.planner) add("tasks", g.planner, "suggests who does what", "planning");
        if (w.pictures) add("scans", g.pictures, "draws the 3D view and takes the pictures", "the 3D view");
        if (w.detector) add("scans", g.detector, "says what it sees", "the scans");
        if (w.actions) add("operator", g.actions, "takes orders", "orders");
        if (w.view) add("operator", g.view && g.view !== "none", "changes what is shown", "what is shown");
        if (w.panels) add("operator", g.panels, "shows panels", "panels");
        if (w.seat) add("operator", g.seat, "sits in the seat " + w.seat, "the seat " + w.seat);
        if (w.watch && w.watch.length) add("record", g.watch && g.watch.length, "watches the mission", "the mission record");
        return out;
    }

    /** One plug for each part, and one more for what was asked for there and refused. */
    function plugs(m, held) {
        var out = [];
        PARTS.forEach(function (p) {
            [true, false].forEach(function (has) {
                var w = wanted(m).filter(function (x) { return x.part === p.id && x.has === has; });
                if (!w.length) return;
                var words = list(w.map(function (x) { return x.words; }));
                out.push({part: p.id, has: has, words: has ? words : held ? words : "didn't get " + words, door: door(m, p.id)});
            });
        });
        return out;
    }

    /** Everything that is joined to HARIS now: modules in load order, those asking, then the real drones, which join by a way of their own. */
    function joined(view) {
        var keys = {};
        ((view.ring || {}).keys || []).forEach(function (k) { if (k.code) keys[k.id] = k.code.slice(0, 3) + "…"; });
        var out = view.modules.map(function (m) {
            return {id: "m " + m.name, title: m.title || m.name, key: keys[m.name], colour: m.state === "lost" ? "#8a949b" : m.colour, state: m.state,
                chip: m.state === "stale" ? "quiet" : m.state === "lost" ? "lost" : "", plugs: m.state === "lost" ? [] : plugs(m),
                note: m.state === "lost" ? "Unplugged: it stopped calling" : "Only follows the clock"};
        });
        (view.waiting || []).forEach(function (w) {
            out.push({id: "w " + w.name, title: w.title || w.name, key: keys[w.name], colour: "#8a949b", state: "asking", chip: "asking to join", plugs: plugs(w, true), note: "Wants only to follow the clock"});
        });
        var real = (view.links || []).filter(function (l) { return l.kind === "vehicle"; });
        if (real.length) out.push({id: "l real", title: real.length === 1 ? "Real drone" : "Real drones", colour: "#46606f", state: real.some(function (l) { return l.state === "ok"; }) ? "live" : "stale",
            chip: "", direct: true, plugs: [{part: "vehicles", has: true, words: some(real.map(function (l) { return l.id; }), "drones") + ", flown for real"}]});
        return out;
    }

    function box(x) {
        var b = el("div", "pd-module pd-" + x.state + (x.direct ? " pd-direct" : ""));
        b.style.setProperty("--pd", x.colour);
        b.dataset.id = x.id;
        b.tabIndex = 0;
        var head = b.appendChild(el("div", "pd-title", x.title));
        if (x.key) { var k = head.appendChild(el("span", "pd-key", x.key)); k.title = "The start of its key on the ring"; }
        if (x.chip) head.appendChild(el("span", "pd-chip", x.chip));
        x.plugs.forEach(function (p) {
            var row = b.appendChild(el("div", "pd-plug" + (p.has ? "" : " pd-no"), p.words));
            if (p.door) { var d = row.appendChild(el("code", "pd-door", p.door)); d.title = "The REST handler it calls for this"; }
            row.dataset.part = p.part;
        });
        if (!x.plugs.length) b.appendChild(el("div", "pd-note", x.note));
        return b;
    }

    /** Draws a line from each plug to its part. Where they meet the part they are spread out, in the order they come. */
    function wires(root) {
        var svg = root.querySelector("svg"), at = root.getBoundingClientRect(), NS = "http://www.w3.org/2000/svg";
        if (!at.width) return;
        svg.setAttribute("viewBox", "0 0 " + at.width + " " + at.height);
        svg.textContent = "";
        var ends = {};
        root.querySelectorAll(".pd-plug").forEach(function (row) {
            var r = row.getBoundingClientRect(), part = root.querySelector(".pd-part[data-part=" + row.dataset.part + "]"), p = part.getBoundingClientRect();
            var left = r.left < p.left, key = row.dataset.part + left;
            (ends[key] = ends[key] || []).push({row: row, part: p, left: left, x: (left ? r.right : r.left) - at.left, y: r.top + r.height / 2 - at.top});
        });
        Object.keys(ends).forEach(function (key) {
            var all = ends[key].sort(function (a, b) { return a.y - b.y; });
            all.forEach(function (e, i) {
                var x = (e.left ? e.part.left : e.part.right) - at.left, y = e.part.top - at.top + e.part.height * (i + 1) / (all.length + 1), b = e.row.parentNode;
                var bend = (x - e.x) / 2, line = document.createElementNS(NS, "path");
                line.setAttribute("d", "M" + e.x + " " + e.y + " C" + (e.x + bend) + " " + e.y + " " + (x - bend) + " " + y + " " + x + " " + y);
                line.setAttribute("class", "pd-wire" + (e.row.classList.contains("pd-no") || b.classList.contains("pd-asking") ? " pd-no" : "") + (b.classList.contains("pd-stale") ? " pd-stale" : ""));
                line.style.stroke = b.style.getPropertyValue("--pd");
                line.dataset.id = b.dataset.id;
                svg.appendChild(line);
                [[e.x, e.y], [x, y]].forEach(function (c) {
                    var dot = document.createElementNS(NS, "circle");
                    dot.setAttribute("cx", c[0]);
                    dot.setAttribute("cy", c[1]);
                    dot.setAttribute("r", 4);
                    dot.style.fill = b.style.getPropertyValue("--pd");
                    dot.dataset.id = b.dataset.id;
                    svg.appendChild(dot);
                });
            });
        });
    }

    /** Makes one module stand out: the others and their lines fade while it is pointed at. */
    function pick(root, id) {
        root.querySelectorAll("[data-id]").forEach(function (e) { e.classList.toggle("pd-faded", !!id && e.dataset.id !== id); });
    }

    function draw(into, view) {
        var all = joined(view), key = JSON.stringify(all);
        if (into.shown === key) return;
        into.shown = key;
        into.textContent = "";
        into.classList.add("pd-box");
        var root = into.appendChild(el("div", "pd"));
        root.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg")).setAttribute("aria-hidden", "true");
        var left = el("div", "pd-side"), core = el("div", "pd-core"), right = el("div", "pd-side"), tall = [0, 0];
        core.appendChild(el("div", "pd-haris", "HARIS"));
        PARTS.forEach(function (p) {
            var part = core.appendChild(el("div", "pd-part"));
            part.dataset.part = p.id;
            part.appendChild(el("b", "", p.name));
            part.appendChild(el("span", "", p.own));
            if (p.rest.length) part.appendChild(el("code", "pd-rest", p.rest.join("  ")));
        });
        var sides = [[], []];
        all.forEach(function (x) {
            var side = tall[0] <= tall[1] ? 0 : 1;
            tall[side] += 2 + Math.max(1, x.plugs.length);
            sides[side].push(x);
        });
        // Those that plug in higher up stand higher up, so that fewer lines cross
        sides.forEach(function (s, i) {
            function middle(x) {
                return x.plugs.length ? x.plugs.reduce(function (n, p) { return n + PARTS.findIndex(function (q) { return q.id === p.part; }); }, 0) / x.plugs.length : 99;
            }
            s.sort(function (a, b) { return middle(a) - middle(b); }).forEach(function (x) { (i ? right : left).appendChild(box(x)); });
        });
        root.classList.toggle("pd-one-side", !sides[1].length);
        root.appendChild(left);
        root.appendChild(core);
        root.appendChild(right);
        if (!all.length) left.appendChild(el("p", "pd-none", "Nothing is plugged in. HARIS does all of this by itself."));
        root.querySelectorAll(".pd-module").forEach(function (b) {
            ["mouseenter", "focus"].forEach(function (e) { b.addEventListener(e, function () { pick(root, b.dataset.id); }); });
            ["mouseleave", "blur"].forEach(function (e) { b.addEventListener(e, function () { pick(root, null); }); });
        });
        if (window.ResizeObserver) new ResizeObserver(function () { wires(root); }).observe(root);
        wires(root);
    }

    return {draw: draw};
})();
