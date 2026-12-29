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
        if (wants && wants.watch && wants.watch.length) out.push(["watch", "Watch: " + list(wants.watch)]);
        if (wants && wants.planner) out.push(["planner", "Propose who does which task"]);
        if (wants && wants.pictures) out.push(["pictures", "Draw the mission in 3D and take the drones' pictures"]);
        if (wants && wants.detector) out.push(["detector", "Say what it detects in scans"]);
        if (wants && wants.motion) out.push(["motion", "Move the simulated vehicles, in a mission with physics"]);
        if (wants && wants.radio) out.push(["radio", "Work out the radio links between the drones and the hub"]);
        if (wants && wants.seat) out.push(["seat:" + wants.seat, "Sit in the seat " + wants.seat + " and act as its operator"]);
        if (wants && wants.panels) out.push(["panels", "Show panels of its own"]);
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
            : key === "watch" ? g.watch && g.watch.length > 0 : key.indexOf("seat:") === 0 ? !!g.seat : g[key] === true;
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
        var wants = asked(w.wants, []).map(function (x) { return x[1].charAt(0).toLowerCase() + x[1].slice(1); });
        p.appendChild(document.createTextNode(" (" + w.name + ") wants to " + (wants.length ? list(wants) : "follow the clock") + "."));
        card.appendChild(p);
        var moves = el("div", "pr-moves"), yes = el("button", "pr-main", "Allow for this mission"), no = el("button", "", "Don't allow");
        yes.disabled = no.disabled = !state.local;
        yes.addEventListener("click", function () { post("allow", {name: w.name, allow: true}); });
        no.addEventListener("click", function () { post("allow", {name: w.name, allow: false}); });
        moves.appendChild(yes); moves.appendChild(no);
        card.appendChild(moves);
        return card;
    }

    /** A real drone: joined to HARIS, but not through Portreeve. */
    function linkLine(l) {
        var li = el("li", "", l.name !== l.id ? l.id + ", " + l.name : l.name);
        var good = l.state === "ok";
        li.appendChild(el("span", "pr-chip " + (good ? "live" : l.state === "lost" ? "lost" : "stale"), good ? "answering" : l.state));
        li.appendChild(el("span", "", "Real drone, through the vehicle gateway. " + (l.control === "haris" ? "HARIS is flying it." : "Its pilot has control.")));
        return li;
    }

    function fill(id, nodes) {
        var box = $(id);
        // Leave an open drop-down alone while the person is choosing from it
        if (box.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
        // What hasn't changed stays: a button that is made again under the pointer, once a second, would lose the click
        nodes.forEach(function (n, i) {
            var old = box.childNodes[i];
            n.shown = n.outerHTML;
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
        $("pr-you").hidden = !you.length;
        fill("pr-you-list", you.map(function (t) { return el("li", "", t); }));

        $("pr-waiting-card").hidden = !s.waiting.length;
        fill("pr-waiting", s.waiting.map(waitingCard));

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
