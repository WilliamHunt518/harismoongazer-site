/**
 * The handover page (handover.html, docs/handover.md): one operator over a search that agents run seat by seat.
 * Everything shown comes from GET /handover/state; the pilot's seat uses HARIS's hand flight (docs/hand-flight.md).
 *
 * One screen shows everything. handover.html?screen=map, ?screen=seats and ?screen=details each show one part, for an
 * operator with several monitors; the windows tell each other which drone is chosen, so a click on the map in one
 * sends the drone chosen in another.
 */
(function () {
    "use strict";
    var $ = function (id) { return document.getElementById(id); }, state = null, stateAt = 0, map, sketch, features, heights;
    var chosen = null, after = false, aiming = false, hover = null, panelKey = "", replay = null, told = "", note = "";
    var token = null, held = {}, tilt = 14, server = null, serverAt = 0, waiting = 0, mode = "ordinary", shown = null, feeds = null, feedFor = null;
    var KEYS = {KeyW: ["forward", 1], ArrowUp: ["forward", 1], KeyS: ["forward", -1], ArrowDown: ["forward", -1], KeyD: ["right", 1], KeyA: ["right", -1],
        KeyE: ["turn", 1], ArrowRight: ["turn", 1], KeyQ: ["turn", -1], ArrowLeft: ["turn", -1], KeyR: ["climb", 1], KeyF: ["climb", -1]};
    var OWN = "own", KINDS = {order: "Order", condition: "Needs", promise: "Promise", intent: "Pattern", note: "Note"};
    var SCREEN = (/[?&]screen=(map|seats|details)/.exec(location.search) || [])[1] || "all", done = {}, cards = {};
    var VERDICTS = [["walker", "Walker", "One of the missing people. You'll be asked to send the helicopter."],
        ["clue", "Clue", "Something of theirs, such as a rucksack. The search spreads out from here."],
        ["look", "Look closer", "Not sure. A drone goes down for a nearer picture."],
        ["nothing", "Not a walker", "A sheep or a warm rock. Set aside."]];
    var ROLE = {analyst: "Judges the thermal pictures the drones send back", pilot: "Flies one drone by hand, for a close look"};
    document.body.className = "screen-" + SCREEN;
    try { done = JSON.parse(localStorage.getItem("haris.handover.steps") || "{}"); } catch (e) { done = {}; }

    // The other windows of the same page, when the operator spreads it over several screens
    var others = window.BroadcastChannel ? new BroadcastChannel("haris-handover") : null;
    function tell(what) { if (others) others.postMessage(what); }
    if (others) others.onmessage = function (e) {
        var m = e.data || {};
        if (m.chosen !== undefined) { chosen = m.chosen; after = m.after; aiming = m.aiming; if (state) show(); }
        if (m.play && state) play(true);
        if (m.step) step(m.step, true);
    };
    function choose(id, later, aim) {
        chosen = id;
        after = !!later;
        aiming = !!aim;
        tell({chosen: chosen, after: after, aiming: aiming});
        show();
    }
    /** Remembers that the operator has done a step of the guide, here and in the other windows. */
    function step(name, quiet) {
        if (done[name]) return;
        done[name] = true;
        try { localStorage.setItem("haris.handover.steps", JSON.stringify(done)); } catch (e) { }
        if (!quiet) tell({step: name});
    }

    function json(method, path, body) {
        return fetch(path, {method: method, cache: "no-store", headers: body ? {"Content-Type": "application/json"} : {}, body: body ? JSON.stringify(body) : undefined})
            .then(function (r) { return r.json().then(function (m) { return r.ok ? m : Promise.reject(m.error || "HARIS refused that"); }); });
    }
    function act(path, body) {
        return json("POST", "handover/" + path, body || {}).then(function (m) { return poll().then(function () { return m; }); }, function (why) { say(why); return Promise.reject(why); });
    }
    function say(what) {
        $("ho-toast").textContent = typeof what === "string" ? what : "HARIS isn't answering";
        $("ho-toast").hidden = false;
        clearTimeout(say.off);
        say.off = setTimeout(function () { $("ho-toast").hidden = true; }, 4000);
    }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }
    function button(text, cls, click) {
        var b = el("button", "ho-btn " + (cls || ""), text);
        b.type = "button";
        b.addEventListener("click", click);
        return b;
    }
    function clock(t) { return Math.floor(t / 60) + ":" + ("0" + Math.floor(t % 60)).slice(-2); }
    function seat(id) { return state.seats.filter(function (s) { return s.id === id; })[0]; }
    function mine() { return state.operatorSeat ? seat(state.operatorSeat) : null; }
    function sector(s) { return s && s.id !== "analyst" && s.id !== "pilot"; }
    function drone(id) { return state.drones.filter(function (d) { return d.id === id; })[0]; }
    /** "Sector north" is run by the North sector commander. */
    function role(s) {
        var m = /^Sector (\w)(.*)$/.exec(s.name);
        return m ? m[1].toUpperCase() + m[2] + " sector commander" : s.name;
    }
    function ago(t) { var a = Math.max(0, state.time - t); return a < 60 ? Math.round(a) + " s ago" : Math.round(a / 60) + " min ago"; }

    // ----- What HARIS says -----
    function poll() {
        return json("GET", "handover/state").then(function (s) {
            state = s;
            stateAt = performance.now();
            if (!map && !poll.loading) load();
            show();
        }, function (why) { $("ho-title").textContent = typeof why === "string" ? why : "HARIS isn't answering"; });
    }
    function load() {
        poll.loading = true;
        json("GET", state.terrain).then(function (geo) {
            return json("GET", state.terrain.replace(/[^\/]*$/, geo.haris.heights)).then(function (h) {
                features = geo.features;
                heights = h;
                map = HandoverMap($("ho-map"), features, heights);
                $("ho-credits").textContent = h.credits.join(" · ");
                App.SketchCamera.SKY = [0.78, 0.82, 0.85];
                try { sketch = new HandoverSketch($("ho-sketch"), state.centre, features, heights); } catch (e) { $("ho-cam-source").textContent = e.message; }
            });
        });
    }

    function show() {
        var started = state.running || state.time > 0;
        if (started) step("start", true);
        $("ho-run").textContent = state.over ? "Finished" : state.running ? "Running, " + state.speed + "× speed" : started ? "Paused" : "Not started";
        $("ho-run").className = "ho-run " + (state.over ? "over" : state.running ? "on" : "off");
        $("ho-start").hidden = started;
        $("ho-asks").hidden = !state.calls.length || SCREEN === "all" || SCREEN === "details";
        $("ho-asks").textContent = state.calls.length + (state.calls.length === 1 ? " question" : " questions") + " for you, on the details screen";
        $("ho-clock").textContent = clock(state.time);
        $("ho-walkers").textContent = state.walkers.reached + " of " + state.walkers.all;
        $("ho-title").textContent = state.over ? "Every walker has been reached, after " + clock(state.over) : {seats: "Seats", details: "Questions, camera and log"}[SCREEN] || "Mountain rescue: one operator, " + state.seats.length + " seats";
        $("ho-3d").textContent = state.companion ? "3D view connected" : "Simple 3D sketch";
        $("ho-3d").classList.toggle("on", state.companion);
        if (document.activeElement !== $("ho-keep")) $("ho-keep").value = state.keepUp;
        if (document.activeElement !== $("ho-call")) $("ho-call").value = state.calling;
        if (document.activeElement !== $("ho-speed")) $("ho-speed").value = String(state.speed);
        var m = mine();
        if (!drone(chosen) || sector(m) && m.holder === "operator" && drone(chosen).sector !== m.id) chosen = (state.drones.filter(function (d) { return !sector(m) || d.sector === m.id; })[0] || {}).id;
        if (m && m.id === "pilot") chosen = state.pilotDrone;
        var pilot = !!m && m.id === "pilot" && m.holder === "operator", cam = $("ho-cam");
        document.body.classList.toggle("is-pilot", pilot);
        if (pilot && SCREEN !== "seats" && cam.parentNode !== $("ho-map").parentNode) $("ho-map").parentNode.append(cam);
        else if ((!pilot || SCREEN === "seats") && cam.parentNode !== $("ho-panel").parentNode) $("ho-panel").before(cam);
        document.body.classList.toggle("is-aiming", aiming || sector(m) && m.holder === "operator");
        if (token && (!m || m.id !== "pilot")) { token = null; server = null; say("The agent has the drone back"); }
        seats();
        steps();
        calls();
        panel();
        feed();
    }

    /** Rebuilds a part of the page only when what it shows has changed, so that nothing moves under the pointer. */
    function changed(box, key) {
        key = JSON.stringify(key);
        if (box.dataset.key === key) return false;
        box.dataset.key = key;
        box.textContent = "";
        return true;
    }
    /**
     * Who runs what: the operator over two sector commanders and the two support seats. Each card is built again only
     * when who holds the seat changes; its words are brought up to date in place, so a click is never lost.
     */
    function seats() {
        var box = $("ho-seats");
        if (changed(box, state.seats.map(function (s) { return [s.id, s.holder, s.carries, s.program]; }))) {
            cards = {};
            var top = el("div", "ho-command");
            top.append(el("b", "", "You: in charge of the search"), el("small", "", "Every seat is run by an agent until you take it over. You can be in one seat at a time."));
            box.append(top);
            [["Search sectors", state.seats.filter(sector)], ["Support", state.seats.filter(function (s) { return !sector(s); })]].forEach(function (group) {
                if (!group[1].length) return;
                var g = el("section", "ho-group");
                g.append(el("h2", "", group[0]));
                group[1].forEach(function (s) { g.append(card(s)); });
                box.append(g);
            });
        }
        state.seats.forEach(function (s) {
            var c = cards[s.id];
            if (!c) return;
            var last = state.feed.filter(function (l) { return l.seat === s.id; }).slice(-1)[0];
            c.summary.textContent = s.summary;
            c.now.textContent = last ? ago(last.at) + ": " + last.text : "Nothing yet.";
            c.box.classList.toggle("busy", !!last && state.running && state.time - last.at < 8);
            if (c.drones) {
                var lines = state.drones.filter(function (d) { return d.sector === s.id; }).map(function (d) {
                    return [d.name, d.away ? "charging at the base" : d.doing, Math.round(d.battery * 100) + "%", d.linked || d.away ? "" : "no link"];
                });
                if (JSON.stringify(lines) !== c.drones.dataset.key) {
                    c.drones.dataset.key = JSON.stringify(lines);
                    c.drones.textContent = "";
                    lines.forEach(function (l) { var li = el("li"); li.append(el("b", "", l[0]), el("span", "", l[1]), el("small", l[3] ? "bad" : "", l[3] || l[2])); c.drones.append(li); });
                }
            }
            if (c.flies) c.flies.textContent = "Flies " + (drone(state.pilotDrone) || {name: "a drone"}).name + ", a small multirotor like the others";
        });
    }
    function card(s) {
        var e = el("article", "ho-seat is-" + s.holder + (s.carries ? " carries" : "")), h = el("header"), c = {box: e};
        e.setAttribute("data-seat", s.id);
        var who = s.holder === "operator" ? "You have it" : s.holder === "briefing" ? "Briefing you" : (s.program || "An agent") + " is running it";
        h.append(el("h3", "", role(s)), el("span", "ho-who", who));
        e.append(h);
        if (sector(s)) e.append(el("p", "ho-role", "Sends the sector's drones to search its areas"));
        else e.append(el("p", "ho-role", ROLE[s.id] || ""));
        c.summary = el("p", "ho-summary");
        e.append(c.summary);
        if (s.id === "pilot") { c.flies = el("p", "ho-summary"); e.append(c.flies); }
        if (sector(s)) { c.drones = el("ul", "ho-drones"); e.append(c.drones); }
        var now = el("p", "ho-now");
        now.append(el("i", "ho-dot"));
        c.now = el("span");
        now.append(c.now);
        e.append(now);
        if (s.carries && s.id !== "pilot") e.append(el("p", "plan", "Carrying your plan on"));
        if (s.holder === "agent") e.append(button("Brief me on this seat", "", function () { step("brief"); act("brief", {seat: s.id, drone: chosen || state.drones[0].id}).then(function () { play(); }); }));
        else if (s.holder === "briefing") e.append(button(s.id === "pilot" ? "Take over the drone" : "Take over this seat", "main", function () { take(s.id); }));
        cards[s.id] = c;
        return e;
    }

    /** The guide: one thing to do at a time, until the operator has done each once. */
    function steps() {
        var box = $("ho-steps"), m = mine(), hide = done.hidden;
        $("ho-steps-open").setAttribute("aria-pressed", String(!hide));
        if (m && m.holder === "briefing") step("brief", true);
        if (m && m.holder === "operator") step("take", true);
        var list = [
            ["start", "Start the search", "Press Start the search on the map. The agents begin at once."],
            ["brief", "Ask a seat to brief you", "Press Brief me on a seat on the left. Its agent says how things stand and replays the last minute on the map."],
            ["take", "Take over the seat", "Press Take over this seat. The agent stops choosing and writes down what you do."],
            ["order", "Give your own orders", "Choose a drone, then click areas on the map, picking them in a pattern. Each one is a search order."],
            ["back", "Hand the seat back", "Press Hand back to the agent. It carries your plan on and calls you if something it needs fails."]];
        var at = list.filter(function (l) { return !done[l[0]]; })[0];
        if (!changed(box, [hide, at && at[0], SCREEN])) return;
        box.hidden = hide || !at;
        if (box.hidden) return;
        box.append(el("h2", "", "Step by step"));
        var ol = el("ol");
        list.forEach(function (l) {
            var li = el("li", done[l[0]] ? "done" : l === at ? "now" : "");
            li.append(el("b", "", l[1]));
            if (l === at) li.append(el("p", "", l[2]));
            ol.append(li);
        });
        box.append(ol);
    }
    function calls() {
        var box = $("ho-calls");
        if (!changed(box, state.calls)) return;
        state.calls.forEach(function (c) {
            var e = el("article", "ho-call " + c.kind);
            e.append(el("strong", "", c.text), el("p", "", c.why));
            c.options.forEach(function (o, i) {
                var b = button(o.label, i === 0 ? "main" : "", function () { act("answer", {call: c.id, option: i}); });
                if (o.effect) b.append(el("small", "", o.effect));
                e.append(b);
            });
            box.append(e);
        });
    }
    function feed() {
        var box = $("ho-feed"), lines = state.feed.slice(-14).reverse();
        if (!changed(box, lines)) return;
        lines.forEach(function (l) {
            var e = el("li", l.who), s = l.seat && seat(l.seat);
            e.append(el("time", "", clock(l.at)), (s && s.id !== "pilot" ? s.name + ": " : "") + l.text);
            box.append(e);
        });
    }

    // ----- The seat the operator is in, or is being briefed on -----
    function panel() {
        var box = $("ho-panel"), s = mine();
        if (!s) {
            if (changed(box, "none")) box.append(el("h2", "", "The agents have every seat"), el("p", "ho-hint", "To take one over, press Brief me on it first. Its agent goes on running it while it briefs you, until you take it over."));
            return;
        }
        if (s.holder === "briefing") return briefing(box, s);
        // In parts, so that a battery that ticks down doesn't take the pointer or the keyboard out of the rest
        if (changed(box, ["seat", s.id, state.pilotDrone])) {
            box.append(el("h2", "ho-mine", "You are the " + role(s) + (s.id === "pilot" ? ", flying " + drone(state.pilotDrone).name : "")));
            ["work", "record", "back"].forEach(function (p) { box.append(el("div", "ho-part-" + p)); });
        }
        var work = box.querySelector(".ho-part-work"), plan = box.querySelector(".ho-part-record"), end = box.querySelector(".ho-part-back");
        if (sector(s)) {
            if (changed(work, [chosen, after, aiming, state.drones.map(function (d) { return [d.sector, d.id === chosen && d.doing, d.away]; })])) orders(work, s);
        } else if (s.id === "analyst") {
            if (changed(work, state.pictures)) pictures(work);
        } else if (changed(work, state.companion)) {
            work.append(el("p", "", "W A S D move, Q E turn, R F climb, T G tilt the camera" + (state.companion ? ", I changes the picture" : "") + "."), el("p", "ho-hint", "Keep this window in front while you fly: it has the keys. The agent watches how you fly, and when you hand back it finishes what you were doing, if it can tell."));
        }
        if (changed(plan, s.record) && s.record.length) plan.append(el("h3", "", "Your plan, as the agent has it"), record(s));
        if (changed(end, [s.best, s.usable])) back(end, s);
    }
    function briefing(box, s) {
        if (!changed(box, ["brief", s.id, state.pilotDrone, s.brief])) return;
        box.append(el("h2", "", "Briefing: " + role(s)), el("p", "ho-hint", "The agent keeps running the seat while it briefs you. Take it over when you are ready, or leave it with the agent."));
        if (s.id === "pilot") {
            var row = el("div", "ho-row");
            state.drones.forEach(function (d) { var b = button(d.name.replace("Drone ", ""), d.id === state.pilotDrone ? "on" : "", function () { choose(d.id); act("brief", {seat: "pilot", drone: d.id}).then(function () { play(); }); }); b.disabled = d.away; b.setAttribute("aria-label", d.name); row.append(b); });
            box.append(el("h3", "", "Which drone to fly"), row);
        }
        // Above the text, so that they stay where they are when it changes
        var r = el("div", "ho-row");
        r.append(button(s.id === "pilot" ? "Take over the drone" : "Take over this seat", "main big", function () { take(s.id); }), button("Replay the last minute", "", function () { play(); }), button("Not now", "", function () { replay = null; act("leave"); }));
        box.append(r);
        [["Now", s.brief.now], ["Since you last looked", s.brief.changed], ["What I would do next", s.brief.next], ["Look out for", s.brief.watch]].forEach(function (part) {
            if (!part[1].length) return;
            var ul = el("ul");
            part[1].forEach(function (t) { ul.append(el("li", "", t)); });
            box.append(el("h3", "", part[0]), ul);
        });
    }
    function orders(box, s) {
        var row = el("div", "ho-row");
        state.drones.filter(function (d) { return d.sector === s.id; }).forEach(function (d) {
            var b = button(d.name, d.id === chosen ? "on" : "", function () { choose(d.id, after, false); });
            b.disabled = d.away;
            row.append(b);
        });
        box.append(el("h3", "", "1. Choose a drone"), row, el("p", "ho-hint", drone(chosen) ? drone(chosen).name + " is on " + drone(chosen).doing + "." : ""));
        var how = el("div", "ho-row");
        how.append(button("Go now", !after && !aiming ? "on" : "", function () { choose(chosen, false, false); }), button("After its last order", after && !aiming ? "on" : "", function () { choose(chosen, true, false); }), button("Place as relay", aiming ? "on" : "", function () { choose(chosen, after, true); }));
        box.append(el("h3", "", "2. Choose when"), how, el("h3", "", "3. " + (aiming ? "Click where it should pass the link on" : "Click an area on the map")), el("p", "ho-hint", aiming ? "The base has to be able to see that spot." : "The area lights up orange under the pointer. Pick areas in a pattern, and the agent learns it."));
    }
    function record(s) {
        var ul = el("ul", "ho-record");
        s.record.forEach(function (r) { var li = el("li", r.state); li.append(el("b", "", KINDS[r.kind] || r.kind), el("span", "", r.text)); ul.append(li); });
        return ul;
    }
    function back(box, s) {
        var e = el("div", "ho-back");
        if (sector(s)) {
            var pick = el("select"), first = el("option", "", s.usable ? "Yes, " + state.patterns[s.best] : "Go by what you have seen");
            first.value = "";
            pick.append(first);
            Object.keys(state.patterns).forEach(function (p) { if (p !== "none" && !(s.usable && p === s.best)) { var o = el("option", "", "No, " + state.patterns[p]); o.value = p; pick.append(o); } });
            var own = el("option", "", "Drop my plan and go your own way");
            own.value = OWN;
            pick.append(own);
            pick.value = told;
            pick.addEventListener("change", function () { told = pick.value; });
            var l = el("label", "", s.usable ? "Is this how I should go on?" : "How should I go on?");
            l.append(pick);
            e.append(l);
        }
        if (s.id !== "pilot") {
            var n = el("input"), nl = el("label", "", "Anything else I should know");
            n.value = note;
            n.maxLength = 200;
            n.addEventListener("input", function () { note = n.value; });
            nl.append(n);
            e.append(nl);
        }
        e.append(button("Hand back to the agent", "main", handBack));
        box.append(e);
    }
    function take(id) {
        step("take");
        replay = null;
        told = note = "";
        act("take", {seat: id, drone: id === "pilot" ? state.pilotDrone : undefined}).then(function (m) { if (id === "pilot") { token = m.token; shown = null; server = null; sticks(); } });
    }
    function handBack() {
        var s = mine();
        token = null;
        server = null;
        held = {};
        act("back", {seat: s.id, pattern: sector(s) && told ? told : null, note: note || null}).then(function () { step("back"); told = note = ""; aiming = false; });
    }

    // ----- Pictures -----
    function pictures(box) {
        var all = state.pictures.slice().reverse();
        if (!all.length) box.append(el("p", "ho-hint", "No pictures yet. The drones send one whenever they pass something warm."));
        all.forEach(function (p) {
            var e = el("article", "ho-pic"), c = el("canvas"), r = el("div"), row = el("div", "ho-row");
            c.width = 448; c.height = 336;
            thermal(c, p);
            r.append(el("p", "", "Picture " + p.id + ", " + p.where + ", " + clock(p.at)), el("p", "ho-hint", "Detector: " + Math.round(p.score * 100) + "% a walker" + (p.near ? ", from near" : "")));
            var s = {looking: "Waiting for a closer look", find: "Waiting for your answer above", confirmed: "Helicopter sent", clue: "Marked as a clue", dismissed: "Set aside"}[p.status];
            if (p.status === "new" || p.status === "dismissed") VERDICTS.forEach(function (v) {
                if (p.status === "dismissed" && v[0] === "nothing") return;
                var b = button(v[1], "verdict", function () { act("judge", {picture: p.id, verdict: v[0]}); });
                b.append(el("small", "", v[2]));
                row.append(b);
            });
            if (s) r.append(el("p", "", s));
            r.append(row);
            e.append(c, r);
            box.append(e);
        });
        box.append(el("p", "ho-hint", "These pictures are drawn, not taken. White is warm."));
    }
    /** A warm shape on cold ground, as a thermal camera might show it from search height or from near. */
    function thermal(c, p) {
        var g = c.getContext("2d"), w = c.width, h = c.height, n = p.id * 7919, k = p.near ? 2.6 : 1;
        function rnd() { n = (n * 16807 + 11) % 2147483647; return n / 2147483647; }
        g.fillStyle = "#3a3d40"; g.fillRect(0, 0, w, h);
        for (var i = 0; i < 90; i++) { var v = 40 + rnd() * 45; g.fillStyle = "rgba(" + v + "," + v + "," + (v + 3) + ",.5)"; g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 8 + rnd() * 34, 5 + rnd() * 14, rnd() * 3, 0, 7); g.fill(); }
        g.save(); g.translate(w / 2 + rnd() * 16 - 8, h / 2 + rnd() * 12 - 6); g.rotate(rnd() * 2 - 1); g.scale(k, k);
        g.filter = "blur(" + (p.near ? 1.4 : 1.8) + "px)"; g.fillStyle = "#f4f4f0";
        function o(x, y, a, b) { g.beginPath(); g.ellipse(x, y, a, b, 0, 0, 7); g.fill(); }
        if (p.shape === "walker") { o(0, 0, 5, 9); o(0, -13, 3.6, 3.8); o(-3, 13, 2, 7); o(4, 12, 2, 7); o(-7, -1, 1.8, 6); }
        else if (p.shape === "sheep") { o(0, 0, 11, 7); o(12, -3, 3.4, 3); }
        else if (p.shape === "rucksack") { g.fillStyle = "#c9c9c4"; o(0, 0, 5, 7); }
        else { g.fillStyle = "#a9a9a4"; o(0, 0, 14, 8); }
        g.restore();
    }

    // ----- The last minute again -----
    function play(quiet) {
        if (!quiet) tell({play: true});
        var s = mine();
        if (!s || s.id === "analyst") return;
        var tracks = {};
        state.drones.forEach(function (d) { tracks[d.id] = d.track; });
        replay = {from: performance.now(), tracks: tracks, sector: sector(s) ? s.id : null, drone: s.id === "pilot" ? state.pilotDrone : null, length: Math.max.apply(null, state.drones.map(function (d) { return d.track.length; }))};
    }

    // ----- Flying -----
    function sticks() {
        if (!token) return;
        if (!waiting || Date.now() - waiting > 1000) {
            var s = {token: token, tilt: tilt, mode: mode, view: "nose", forward: 0, right: 0, climb: 0, turn: 0};
            Object.keys(held).forEach(function (k) { s[held[k][0]] += held[k][1]; });
            waiting = Date.now();
            json("POST", "flight/stick", s).then(function (r) { waiting = 0; server = r; serverAt = performance.now(); }, function () { waiting = 0; });
        }
        setTimeout(sticks, 140);
    }
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", function () { held = {}; });
    function key(e) {
        if (!token || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT/.test(e.target.tagName)) return;
        var down = e.type === "keydown";
        if (KEYS[e.code]) { if (down) held[e.code] = KEYS[e.code]; else delete held[e.code]; }
        else if (e.code === "KeyT" || e.code === "KeyG") { if (down) tilt = Math.max(0, Math.min(89, tilt + (e.code === "KeyG" ? 3 : -3))); }
        else if (e.code === "KeyI") { if (down && !e.repeat) mode = {ordinary: "thermal", thermal: "night", night: "ordinary"}[mode]; }
        else return;
        e.preventDefault();
    }

    // ----- Drawing -----
    function frame() {
        requestAnimationFrame(frame);
        if (!state || !map) return;
        var s = mine(), age = Math.min(0.6, (performance.now() - stateAt) / 1000) * (state.running ? state.speed : 0);
        var now = Object.assign({}, state, {drones: state.drones.map(function (d) { return Object.assign({}, d, {x: d.x + d.vx * age, y: d.y + d.vy * age}); })});
        var g = null;
        if (replay) {
            var part = (performance.now() - replay.from) / 7000;
            if (part > 1) replay = null; else g = Object.assign({part: part}, replay);
        }
        $("ho-replay").hidden = !g;
        if (g) $("ho-replay").textContent = "The last " + g.length + " seconds, in 7";
        var flown = token && server && state.pilotDrone && now.drones.filter(function (d) { return d.id === state.pilotDrone; })[0];
        if (flown) {
            var dt = (performance.now() - serverAt) / 1000 * state.speed, c = state.centre;
            var want = {x: (server.lng - c.lng) * 111320 * Math.cos(c.lat * Math.PI / 180) + server.east * Math.min(dt, 0.6), y: (server.lat - c.lat) * 111320 + server.north * Math.min(dt, 0.6), z: server.height, heading: server.heading};
            if (!shown) shown = want;
            var turn = ((want.heading - shown.heading) % 360 + 540) % 360 - 180;
            shown = {x: shown.x + (want.x - shown.x) * 0.25, y: shown.y + (want.y - shown.y) * 0.25, z: shown.z + (want.z - shown.z) * 0.2, heading: shown.heading + turn * 0.2};
            flown.x = shown.x; flown.y = shown.y; flown.heading = shown.heading;
        }
        map.draw(now, {seat: s && s.holder === "operator" ? s : null, drone: s ? chosen : null, hover: hover, ghosts: g, follow: flown ? {x: flown.x, y: flown.y} : null});
        camera(now, flown);
    }
    function camera(now, flown) {
        var d = flown || now.drones.filter(function (e) { return e.id === chosen; })[0];
        if (!d) return;
        $("ho-cam-name").textContent = d.name + (flown ? ", flown by you" : "");
        $("ho-hud").hidden = !flown;
        if (flown) $("ho-hud").innerHTML = "<span><b>" + Math.round(server.height) + "</b> m up</span><span><b>" + server.speed.toFixed(0) + "</b> m/s</span><span><b>" + ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(server.heading / 45) % 8] + "</b></span><span><b>" + Math.round(server.battery * 100) + "%</b></span>";
        live(d.id, flown);
        if (!$("ho-live").hidden) return;
        $("ho-cam-source").textContent = "sketch, not a real camera";
        if (!sketch) return;
        var things = now.drones.filter(function (e) { return e.id !== d.id; }).map(function (e) { return {x: e.x, y: e.y, z: e.h, size: 3, colour: [0.98, 0.6, 0.15], heading: e.heading, drone: true}; });
        state.pictures.forEach(function (p) { things.push({x: p.x, y: p.y, z: 1, size: 2.4, colour: p.status === "confirmed" ? [0.3, 0.8, 0.2] : [0.95, 0.35, 0.2]}); });
        if (now.helicopter && now.helicopter.h > 1) things.push({x: now.helicopter.x, y: now.helicopter.y, z: now.helicopter.h, size: 9, colour: [0.95, 0.8, 0.2], heading: now.helicopter.heading, drone: true});
        sketch.draw({x: d.x, y: d.y, z: flown ? shown.z : Math.max(2, d.h), heading: flown ? shown.heading : smooth(d), tilt: tilt}, things);
    }
    var turning = {};
    function smooth(d) {
        var was = turning[d.id] === undefined ? d.heading : turning[d.id], by = ((d.heading - was) % 360 + 540) % 360 - 180;
        return turning[d.id] = was + by * 0.08;
    }
    /** The 3D companion's (Eardstapa's) picture of the same drone takes the sketch's place for as long as its frames keep coming. */
    function live(id, flown) {
        var box = $("ho-live"), now = performance.now();
        if (!state.companion) { box.hidden = true; return; }
        if (!flown && now - (live.asked || 0) > 700) { live.asked = now; json("POST", "companion/look", {agent: id, view: "nose", mode: mode, tilt: tilt, small: false}).catch(function () { }); }
        if (feedFor !== id) {
            feeds = feeds || HarisFeeds();
            if (feedFor) feeds.drop(feedFor);
            feedFor = id;
            live.at = 0;
            feeds.want(id, function (image) {
                live.at = performance.now();
                if (box.width !== image.width) { box.width = image.width; box.height = image.height; }
                box.getContext("2d").drawImage(image, 0, 0);
            });
        }
        box.hidden = now - (live.at || -9999) > 3000;
        if (!box.hidden) $("ho-cam-source").textContent = "live from the 3D companion" + (mode === "ordinary" ? "" : ", " + mode);
    }

    $("ho-map").addEventListener("mousemove", function (e) {
        var s = state && mine(), p = map && map.at(e.clientX, e.clientY), a = sector(s) && s.holder === "operator" && !aiming ? state.areas.filter(function (a) { return a.sector === s.id && p.x > a.box[0] && p.x < a.box[2] && p.y > a.box[1] && p.y < a.box[3]; })[0] : null;
        hover = a ? a.id : null;
        $("ho-map").title = a ? a.name : "";
    });
    $("ho-map").addEventListener("mouseleave", function () { hover = null; });
    $("ho-map").addEventListener("click", function (e) {
        if (!map || token || map.dragged()) return;
        var p = map.at(e.clientX, e.clientY), s = mine(), near = state.drones.filter(function (d) { return map.near(p, d) < 14; })[0];
        if (sector(s) && s.holder === "operator") {
            if (aiming) { act("relay", {drone: chosen, x: p.x, y: p.y}).then(function () { step("order"); choose(chosen, after, false); }, function () { }); return; }
            // The area counts where a drone happens to be over it: the drones have their buttons as well
            if (hover) act("search", {drone: chosen, area: hover, after: after}).then(function () { step("order"); }, function () { });
            else if (near && near.sector === s.id) choose(near.id, after, false);
        } else if (near) choose(near.id, after, aiming);
    });
    $("ho-start-go").addEventListener("click", function () {
        this.disabled = true;
        var b = this;
        fetch("mode/scenario/start", {method: "POST"}).then(function (r) { if (!r.ok) say("HARIS wouldn't start the search"); return poll(); }, function () { say("HARIS isn't answering"); }).then(function () { b.disabled = false; });
    });
    $("ho-zoom-in").addEventListener("click", function () { if (map) map.zoom(1.4); });
    $("ho-zoom-out").addEventListener("click", function () { if (map) map.zoom(1 / 1.4); });
    $("ho-zoom-fit").addEventListener("click", function () { if (map) map.fit(); });
    $("ho-steps-open").addEventListener("click", function () { done.hidden = !done.hidden; try { localStorage.setItem("haris.handover.steps", JSON.stringify(done)); } catch (e) { } if (state) steps(); });
    // Over several screens: the seats and the details in windows of their own, to drag onto the other monitors
    if (SCREEN !== "all") $("ho-screens").textContent = "Back to one screen";
    $("ho-screens").addEventListener("click", function () {
        if (SCREEN !== "all") { if (window.opener) window.close(); else location.search = ""; return; }
        var w = Math.round(screen.availWidth / 2), h = screen.availHeight;
        window.open("handover.html?screen=seats", "haris-handover-seats", "popup,width=" + w + ",height=" + h + ",left=0,top=0");
        window.open("handover.html?screen=details", "haris-handover-details", "popup,width=" + w + ",height=" + h + ",left=" + w + ",top=0");
        location.search = "?screen=map";
    });
    $("ho-settings-open").addEventListener("click", function () { var box = $("ho-settings"); box.hidden = !box.hidden; this.setAttribute("aria-expanded", String(!box.hidden)); });
    ["ho-keep", "ho-call"].forEach(function (id) { $(id).addEventListener("change", function () { act("settings", {keepUp: $("ho-keep").value, calling: $("ho-call").value}); }); });
    $("ho-speed").addEventListener("change", function () { fetch("mode/timing", {method: "POST", headers: {"Content-Type": "application/x-www-form-urlencoded"}, body: "speed=" + $("ho-speed").value}); });

    poll().then(function () { frame(); });
    setInterval(poll, 300);
    // For the video: the page can be told what to do by a script
    window.HandoverPage = {act: act, state: function () { return state; }, take: take, back: handBack, tell: function (p) { told = p; }, choose: function (id, later) { choose(id, later, false); }, keys: function (k) { held = k; }};
})();
