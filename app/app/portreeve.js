/* The Portreeve page: who is signed in, what each module asked for and got, the load order and the clashes.
 * It reads GET /portreeve once a second. Changing anything needs this computer (see PortreeveHandler).
 * Everything a module says about itself (name, title, labels) is text from another program: it is only ever put on the
 * page as text, never as HTML. */
(function () {
    "use strict";

    var $ = function (id) { return document.getElementById(id); };
    var state = null, busy = false;

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    function list(words) {
        if (words.length < 2) return words.join("");
        return words.slice(0, -1).join(", ") + " and " + words[words.length - 1];
    }

    function post(path, body) {
        if (busy) return;
        busy = true;
        fetch("/portreeve/" + path, {method: "POST", headers: {"Content-Type": "application/json", "X-HARIS-Portreeve": "1"}, body: JSON.stringify(body)})
            .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.statusText); }); })
            .catch(function (e) { banner("That didn't work: " + e.message); })
            .then(function () { busy = false; refresh(); });
    }

    function banner(text) {
        $("pr-banner").textContent = text || "";
        $("pr-banner").hidden = !text;
    }

    /** What a module asked for, as [key, words] in the order the page lists them. */
    function asked(wants, commands) {
        var out = [], world = wants && wants.world;
        if (world) {
            var a = world === true ? "own" : world.assets || "own";
            out.push(["world", "Send its own assets and areas"]);
            if (a === "all") out.push(["claims", "Own every simulated asset of the mission"]);
            else if (Array.isArray(a)) out.push(["claims", "Own " + list(a)]);
            if (world.clock) out.push(["clock", "Run the clock"]);
        }
        if (wants && wants.actions) out.push(["actions", "Take operator commands" + (commands.length ? " (" + list(commands.map(function (c) { return c.label || c.name; })) + ")" : "")]);
        if (wants && wants.view) out.push(["view", wants.view === true ? "Change the view of every seat" : "Change the view of " + list(wants.view.seats || [])]);
        if (wants && wants.watch) {
            if (wants.watch.indexOf("state") >= 0) out.push(["watch:state", "See the mission's drones and tasks"], ["watch:real", "See where real drones are"]);
            if (wants.watch.indexOf("actions") >= 0) out.push(["watch:actions", "See the commands given to modules"]);
            if (wants.watch.indexOf("events") >= 0) out.push(["watch:events", "See what operators do on their pages"]);
        }
        if (wants && wants.planner) out.push(["planner", "Propose who does which task"]);
        if (wants && wants.pictures) out.push(["pictures", "Draw the mission in 3D and take the drones' pictures"]);
        if (wants && wants.detector) out.push(["detector", "Say what it detects in scans"]);
        if (wants && wants.motion) out.push(["motion", "Move the simulated vehicles, in a mission with physics"]);
        if (wants && wants.radio) out.push(["radio", "Work out the radio links between the drones and the hub"]);
        if (wants && wants.seat) out.push(["seat:" + wants.seat, "Sit in the seat " + wants.seat + " and act as its operator"]);
        if (wants && wants.panels) out.push(["panels", "Show panels of its own"]);
        if (wants && wants.maps) out.push(["maps", "Offer basemaps and overlays for the map, loaded from addresses it gives"]);
        return out;
    }

    /** Whether the module holds what it asked for under this key, and if not, why. */
    function outcome(key, m) {
        var g = m.granted || {}, rulings = m.rulings || [];
        var against = rulings.filter(function (r) {
            if (r.ruling === "granted" || r.ruling === "ignored") return false;
            return r.what === key || (key === "claims" && r.what.indexOf("asset:") === 0) || (key === "view" && r.what.indexOf("view:") === 0);
        });
        var has = key === "claims" ? g.claims && g.claims !== "none" : key === "view" ? g.view && g.view !== "none"
            : key === "watch:real" ? g.watch && g.watch.indexOf("state") >= 0 && !against.length
            : key.indexOf("watch:") === 0 ? g.watch && g.watch.indexOf(key.slice(6)) >= 0 : key.indexOf("seat:") === 0 ? !!g.seat : g[key] === true;
        var note = rulings.filter(function (r) { return r.ruling === "granted" && r.what === key; }).map(function (r) { return r.reason; });
        var except = key === "claims" ? g.except : key === "view" ? g.viewExcept : [];
        if (has && except && except.length) note.push("All but " + list(except));
        return {has: !!has, against: against, note: note};
    }

    function moduleCard(m, i, count) {
        var card = el("div", "pr-module");
        card.style.borderLeft = "5px solid " + (m.state === "lost" ? "#8a949b" : m.colour);
        card.appendChild(el("div", "pr-rank", String(i + 1)));
        var head = el("div", "pr-name", m.title || m.name);
        head.appendChild(el("small", "", m.name + (m.version ? ", version " + m.version : "")));
        var words = m.state === "live" ? "answering" : m.state === "stale" ? "quiet for " + Math.round(m.quietFor) + " s" : "lost";
        head.appendChild(el("span", "pr-chip " + m.state, words));
        if (state.ring && !state.ring.off && !state.ring.keys.some(function (k) { return k.kind === "module" && k.id === m.name; })) head.appendChild(el("span", "pr-chip stale", "not on the key ring"));
        if (!m.placed) head.appendChild(el("span", "pr-chip new", "not placed yet"));
        card.appendChild(head);

        var moves = el("div", "pr-moves");
        var up = el("button", "", "Up"), down = el("button", "", "Down"), remove = el("button", "", "Remove");
        up.disabled = !state.local || i === 0;
        down.disabled = !state.local || i === count - 1;
        remove.disabled = !state.local;
        up.setAttribute("aria-label", "Move " + m.name + " up");
        down.setAttribute("aria-label", "Move " + m.name + " down");
        up.addEventListener("click", function () { move(m.name, -1); });
        down.addEventListener("click", function () { move(m.name, 1); });
        remove.addEventListener("click", function () { post("allow", {name: m.name, allow: false}); });
        moves.appendChild(up); moves.appendChild(down); moves.appendChild(remove);
        card.appendChild(moves);

        var lines = el("ul", "pr-lines");
        if (m.state === "lost") lines.appendChild(el("li", "note", "It has stopped calling, so it holds nothing. It gets its place back if it returns."));
        else {
            var wants = asked(m.wants, m.commands || []);
            if (!wants.length) lines.appendChild(el("li", "note", "Asks for nothing: it only follows the clock."));
            wants.forEach(function (w) {
                var o = outcome(w[0], m), li = el("li", o.has ? "yes" : "no", w[1]);
                o.against.forEach(function (r) { li.appendChild(el("span", "", r.reason)); });
                o.note.forEach(function (n) { li.appendChild(el("span", "", n)); });
                lines.appendChild(li);
            });
            if (m.sends) {
                var parts = [];
                [["assets", "asset"], ["areas", "area"], ["contacts", "contact"], ["lines", "line"], ["notices", "notice"]].forEach(function (k) {
                    if (m.sends[k[0]]) parts.push(m.sends[k[0]] + " " + k[1] + (m.sends[k[0]] === 1 ? "" : "s"));
                });
                lines.appendChild(el("li", "note", "On the map: " + (parts.length ? parts.join(", ") : "nothing of its own")
                    + (m.sends.clock ? ". HARIS is following its clock." : ".")));
            }
        }
        card.appendChild(lines);
        return card;
    }

    function move(name, by) {
        var names = state.modules.map(function (m) { return m.name; }), i = names.indexOf(name);
        names.splice(i, 1);
        names.splice(i + by, 0, name);
        // Modules in the order that are not signed in keep their places after the ones on the page
        state.order.forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
        post("order", {order: names});
    }

    function clashCard(c) {
        var card = el("div", "pr-clash" + (c.needsYou ? " needs" : ""));
        card.appendChild(el("p", "", c.text));
        if (c.rule === "order" || c.rule === "pinned") {
            var label = el("label", "", "Give it to"), select = el("select");
            var follow = el("option", "", "whoever is higher in the load order");
            follow.value = "";
            select.appendChild(follow);
            c.between.forEach(function (n) {
                var o = el("option", "", n);
                o.value = n;
                select.appendChild(o);
            });
            Array.prototype.forEach.call(select.options, function (o) { o.defaultSelected = o.value === (c.rule === "pinned" ? c.winner : ""); });
            select.disabled = !state.local;
            select.addEventListener("change", function () { post("pick", {clash: c.id, winner: select.value || null}); });
            label.appendChild(select);
            card.appendChild(label);
        } else {
            card.appendChild(el("span", "pr-rule", c.rule === "narrower" ? "Settled by rule: a named thing goes before \"all of them\"."
                : "Settled by rule: the module on the clock answers for the whole mission."));
        }
        return card;
    }

    function waitingCard(w) {
        var card = el("div", "pr-ask");
        var p = el("p");
        p.appendChild(el("strong", "", w.title || w.name));
        p.appendChild(document.createTextNode(" (" + w.name + ") " + (w.why === "mission" ? "is on the key ring, but this mission doesn't list it."
            : w.why === "removed" ? "was removed from this mission." : w.asks.length ? "wants to join, and to:" : "wants to join. It only follows the clock.")));
        card.appendChild(p);
        if (w.why === "changed") card.appendChild(el("p", "pr-warn", "Another program had this name before, with another key. Allow this one only if you know that the module was installed afresh."));
        var known = w.why === "mission" && w.code || w.why === "removed";
        var box = known ? null : ticks(w.asks, w.asks.filter(function (k) { return k !== "watch:real"; }));
        if (box) card.appendChild(box);
        if (w.code) {
            var code = el("p", "pr-hint", "Its code, which it shows too: ");
            code.appendChild(el("span", "pr-code", w.code));
            card.appendChild(code);
        } else card.appendChild(el("p", "pr-hint", "It has no key of its own, so HARIS will ask again in the next mission."));
        var moves = el("div", "pr-moves"), yes = el("button", "pr-main", w.code && !known ? "Allow" : "Allow for this mission"), no = el("button", "", "Don't allow");
        yes.disabled = no.disabled = !state.local;
        yes.addEventListener("click", function () { post("allow", {name: w.name, allow: true, may: box ? chosen(box) : undefined, code: w.code}); });
        no.addEventListener("click", function () { post("allow", {name: w.name, allow: false}); });
        moves.appendChild(yes); moves.appendChild(no);
        card.appendChild(moves);
        return card;
    }

    /** Something that is joined to HARIS by a way of its own. */
    function linkLine(l) {
        var li = el("li", "", l.kind === "vehicle" && l.name !== l.id ? l.id + ", " + l.name : l.kind === "pages" ? "Pages open on this computer" : l.name);
        var good = l.state === "ok";
        li.appendChild(el("span", "pr-chip " + (good ? "live" : l.state === "lost" ? "lost" : "stale"), good ? "connected" : l.state));
        li.appendChild(el("span", "", l.kind === "vehicle" ? "Real drone, through the vehicle gateway. " + (l.control === "haris" ? "HARIS is flying it." : "Its pilot has control.")
            : l.kind === "helper" ? "Finds the real drones on this computer's radios and cables."
            : l.kind === "feed" ? (l.simulated ? "Made-up camera feed" : "Camera feed") + (l.of ? " of " + l.of : "") + "."
            : l.kind === "replay" ? "A recorded flight is open."
            : l.kind === "witsmith" ? "Flies " + l.drones + (l.drones === 1 ? " drone" : " drones") + " by a program made in it."
            : l.kind === "device" ? "Another device with HARIS's pages open. " + (l.drones ? "It may command real drones." : "It may not command real drones.")
            : l.name));
        return li;
    }

    // ----- the key ring

    var MAY = {world: "Send its own assets and areas", claims: "Move the mission's own simulated drones", clock: "Run the clock", actions: "Take operator commands", view: "Change what a seat's screen shows",
        planner: "Propose who does which task", detector: "See scans, and say what it detects in them", motion: "Work out how simulated vehicles move", radio: "Work out the radio links",
        seat: "Sit in a seat and act as its operator", panels: "Show panels of its own", maps: "Offer basemaps and overlays for the map", pictures: "Draw the mission in 3D and take the drones' pictures", "watch:state": "See the mission's drones and tasks",
        "watch:real": "See where real drones are", "watch:actions": "See the commands given to modules", "watch:events": "See what operators do on their pages"};

    /** One tick for each permission. ticked says which are on; changed, if given, is called with the new list. */
    function ticks(asks, ticked, changed) {
        var box = el("div", "pr-ticks");
        asks.forEach(function (key) {
            var label = el("label"), tick = el("input");
            tick.type = "checkbox";
            tick.name = key;
            tick.defaultChecked = ticked.indexOf(key) >= 0;
            tick.disabled = !state.local;
            if (changed) tick.addEventListener("change", function () { changed(chosen(box)); });
            label.appendChild(tick);
            label.appendChild(document.createTextNode(" " + (MAY[key] || key)));
            box.appendChild(label);
        });
        return box;
    }

    function chosen(box) {
        return Array.prototype.filter.call(box.querySelectorAll("input"), function (t) { return t.checked; }).map(function (t) { return t.name; });
    }

    function deviceCard(d) {
        var card = el("div", "pr-ask"), p = el("p");
        p.appendChild(el("strong", "", d.title));
        p.appendChild(document.createTextNode(" (" + d.from + ") wants to open HARIS's pages. It shows the code "));
        p.appendChild(el("span", "pr-code", d.code));
        card.appendChild(p);
        var drones = el("label", "pr-tick"), tick = el("input");
        tick.type = "checkbox";
        drones.appendChild(tick);
        drones.appendChild(document.createTextNode(" It may also command real drones: hold, return home, steer and send on missions"));
        card.appendChild(drones);
        var moves = el("div", "pr-moves"), yes = el("button", "pr-main", "Allow"), no = el("button", "", "Don't allow");
        yes.addEventListener("click", function () { post("device/answer", {code: d.code, allow: true, drones: tick.checked}); });
        no.addEventListener("click", function () { post("device/answer", {code: d.code, allow: false}); });
        moves.appendChild(yes); moves.appendChild(no);
        card.appendChild(moves);
        return card;
    }

    function keyCard(k) {
        var card = el("details", "pr-key"), head = el("summary", "", k.title);
        head.appendChild(el("span", "pr-code", k.code));
        head.appendChild(el("small", "", (k.kind === "device" ? "device" : "module") + ", since " + k.since));
        card.appendChild(head);
        if (k.kind === "device") {
            var one = el("label", "pr-tick"), tick = el("input");
            tick.type = "checkbox";
            tick.defaultChecked = k.may.indexOf("drones") >= 0;
            tick.addEventListener("change", function () { post("permissions", {kind: "device", id: k.id, may: tick.checked ? ["drones"] : []}); });
            one.appendChild(tick);
            one.appendChild(document.createTextNode(" May command real drones"));
            card.appendChild(one);
        } else {
            var signed = state.modules.filter(function (m) { return m.name === k.id; })[0];
            var asks = k.asked.slice();
            // What a newer version of it asks for now, too
            if (signed) (signed.rulings || []).forEach(function (r) {
                var key = r.what.indexOf("seat:") === 0 ? "seat" : r.what;
                if (r.rule === "key" && asks.indexOf(key) < 0) asks.push(key);
            });
            card.appendChild(ticks(asks, k.may, function (may) { post("permissions", {kind: "module", id: k.id, may: may}); }));
            if (!asks.length) card.appendChild(el("p", "pr-hint", "It asks for nothing: it only follows the clock."));
        }
        var forget = el("button", "", "Take off the ring");
        forget.addEventListener("click", function () { post("forget", {kind: k.kind, id: k.id}); });
        card.appendChild(forget);
        return card;
    }

    function fill(id, nodes) {
        var box = $(id);
        // Leave an open drop-down alone while the person is choosing from it
        if (box.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
        // What hasn't changed stays: a button that is made again under the pointer, once a second, would lose the click
        nodes.forEach(function (n, i) {
            var old = box.childNodes[i];
            n.shown = n.outerHTML.replace(/^(<details[^>]*?) open=""/, "$1");
            if (!old) box.appendChild(n);
            else if (old.shown !== n.shown) box.replaceChild(n, old);
        });
        while (box.childNodes.length > nodes.length) box.removeChild(box.lastChild);
    }

    function draw() {
        var s = state;
        $("pr-sub").textContent = (s.mission ? "Mission: " + s.mission : "No mission loaded") + " · "
            + (s.allows === "any" ? "any module may sign in" : s.allows === "listed" ? "allows " + list(s.listed) : "lists no modules");
        if (!s.local) banner("You can look from here. To allow a module or change the load order, open this page on the computer that runs HARIS.");
        else if ($("pr-banner").textContent.indexOf("You can look") === 0) banner("");

        var you = [];
        s.waiting.forEach(function (w) { you.push((w.title || w.name) + " is asking to join."); });
        s.clashes.filter(function (c) { return c.needsYou; }).forEach(function (c) {
            you.push(c.what + " went to " + c.winner + " only because it signed in first. Move the modules into the order you want, or choose below.");
        });
        if (s.realVehicles && s.realVehicles.length) you.push("A real drone is connected (" + list(s.realVehicles) + "), so no module can have the clock or that drone.");
        var ring = s.ring || {keys: [], devices: []};
        ring.devices.forEach(function (d) { you.push(d.title + " is asking to open HARIS's pages."); });
        $("pr-you").hidden = !you.length;
        fill("pr-you-list", you.map(function (t) { return el("li", "", t); }));

        $("pr-waiting-card").hidden = !s.waiting.length && !ring.devices.length;
        fill("pr-waiting", s.waiting.map(waitingCard).concat(ring.devices.map(deviceCard)));
        $("pr-ring-card").hidden = !s.ring;
        fillKeys(ring);

        PortreeveDiagram.draw($("pr-diagram"), s);

        var cards = s.modules.map(function (m, i) { return moduleCard(m, i, s.modules.length); });
        if (!cards.length) {
            var empty = el("p", "pr-empty", "No module is signed in. To see one, run ");
            empty.appendChild(el("code", "", "python tools/portreeve/fake_module.py"));
            empty.appendChild(document.createTextNode(" on this computer."));
            cards = [empty];
        }
        fill("pr-modules", cards);
        $("pr-order-hint").hidden = s.modules.length < 2;

        $("pr-links-card").hidden = !(s.links || []).length;
        fill("pr-links", (s.links || []).map(linkLine));

        $("pr-clash-card").hidden = !s.clashes.length;
        fill("pr-clashes", s.clashes.map(clashCard));
        $("pr-stage").textContent = "This is the sixth stage of Portreeve (protocol " + s.protocol + "): what a module sends is drawn on the map, HARIS follows the clock of the module that holds it, "
            + "a module moves the simulated assets it holds, the operator gives a module's commands from the map, and a module may ask to hide detail on a seat's screen, watch the mission, propose who does which task, say what it detects in scans, show panels of its own, or sit in a seat and act as its operator.";
    }

    /** Cards that were opened stay open when their words change. */
    function fillKeys(ring) {
        var open = Array.prototype.filter.call($("pr-ring").children, function (c) { return c.open; }).map(function (c) { return c.dataset.key; });
        fill("pr-ring", ring.keys.length ? ring.keys.map(function (k) {
            var c = keyCard(k);
            c.dataset.key = k.kind + "/" + k.id;
            c.open = open.indexOf(c.dataset.key) >= 0;
            return c;
        }) : [el("p", "pr-empty", ring.off ? "Keys are switched off (HARIS_KEYS=off). Other devices still can't command a real drone." : "The ring is empty. A module or a device appears here once you allow it.")]);
    }

    function refresh() {
        fetch("/portreeve").then(function (r) {
            return r.json().then(function (j) {
                if (!r.ok) throw new Error(j.error || r.statusText);
                state = j;
                draw();
            });
        }).catch(function (e) {
            $("pr-sub").textContent = "HARIS isn't answering";
            banner(String(e.message || e));
        });
    }

    refresh();
    setInterval(refresh, 1000);
})();
