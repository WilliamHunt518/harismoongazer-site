/**
 * The handover tutorial (handover.html?tutorial, or the Tutorial button; docs/handover.md): one handover from start to finish,
 * on the real search. Each step lights up the part of the page it is about and says what to do there. A step that asks
 * for something goes on by itself once HARIS shows it was done; a step that only explains has Next. Where it got to is
 * kept in this browser, so a reload carries on.
 */
(function () {
    "use strict";
    var $ = function (id) { return document.getElementById(id); }, page = function () { return window.HandoverPage; };
    var KEY = "haris.handover.tutorial", at = 0, open = false, waitFrom = 0, mark = {}, box, card, light;

    function state() { return page() && page().state(); }
    function seat(id) { var s = state(); return s && s.seats.filter(function (x) { return x.id === id; })[0]; }
    function mine() { var s = state(); return s && s.operatorSeat ? seat(s.operatorSeat) : null; }
    /** Not in the north seat any more (so the steps about giving orders there go back to taking it). */
    function holding() { var m = mine(); return !m || m.id !== "north" || m.holder !== "operator"; }
    function orders(id) { var s = seat(id); return s ? s.record.filter(function (r) { return r.kind === "order"; }).length : 0; }
    /** The button in a part of the page whose words match. */
    function button(within, words) {
        var root = typeof within === "string" ? document.querySelector(within) : within;
        return root && [].filter.call(root.querySelectorAll("button"), function (b) { return words.test(b.textContent) && b.offsetParent; })[0];
    }
    function seatCard(id) { return document.querySelector('#ho-seats .ho-seat[data-seat="' + id + '"]'); }

    // Each step: what it lights up, what it says, and (for one that asks) when it is done.
    // "skip" lets the operator pass over a part they don't need; "unless" sends them back to step "back" when it stops being possible.
    var STEPS = [
        {title: "Handover, step by step",
            text: "This takes you through one handover on the real search, in about five minutes. You are in charge of a mountain rescue: two walkers are missing on Helvellyn, and agents run every part of the search. You'll watch, ask a part to brief you, take it over, give your own orders, and hand it back.<br><br>Nothing here is a mock-up: what you do changes the search. Close the tutorial at any time with ×; the <b>Tutorial</b> button brings it back where you left it."},
        {target: "#ho-map", title: "The map",
            text: "Each drone is a dot with its name, the base is the orange square on the east, and Striding Edge is the dark line between the two sectors. Areas are shaded by how likely a walker is there, and turn green as the drones see them.<br><br>The wheel zooms, a drag moves the map, <b>Fit</b> shows all of it."},
        {target: "#ho-seats", title: "Who runs what",
            text: "Each part of the work is a <b>seat</b>: two search sectors, an image analyst who judges the thermal pictures, and a pilot who flies one drone by hand. An agent runs every seat until you take it. You can be in one seat at a time; the rest go on without you."},
        {target: ".ho-feed", title: "What is happening",
            text: "Everything the agents and you do is written here, newest at the top. The agents say what they decided and why."},
        {target: "#ho-start-go", fallback: ".ho-run", title: "Start the search",
            text: "Press <b>Start the search</b>. The agents send the drones out at once.",
            done: function (s) { return s.running || s.time > 0; }},
        {target: "#ho-map", title: "Let it run for a moment",
            text: "The drones head for the likeliest areas first. Nothing needs you yet. Watch for a few seconds, then go on.",
            next: 6},
        {target: function () { return button(seatCard("north"), /Brief me/) || seatCard("north"); }, title: "Ask a seat to brief you",
            text: "Press <b>Brief me on this seat</b> on the <b>North sector commander</b>. Its agent goes on running the seat while it tells you how things stand.",
            done: function () { var m = mine(); return m && m.id === "north"; }},
        {target: "#ho-panel", title: "The briefing",
            text: "The agent says what it has done, what changed since you last looked, what it would do next and what to look out for. The map plays the last minute again in seven seconds (<b>Replay the last minute</b> plays it again).<br><br>Read it, then go on."},
        {target: function () { return button("#ho-panel", /Take over/) || button(seatCard("north"), /Take over/); }, title: "Take over the seat",
            text: "Press <b>Take over this seat</b>. The seat is yours now: its agent stops choosing, and writes down what you do instead.",
            done: function () { var m = mine(); return m && m.id === "north" && m.holder === "operator"; }},
        {target: ".ho-part-work", title: "Choose a drone and when",
            text: "<b>1.</b> Choose one of the sector's drones (or click it on the map).<br><b>2.</b> Choose when: <b>Go now</b> drops what it is doing, <b>After its last order</b> queues it.<br><br>Then go on to pick an area.",
            unless: holding, back: 8},
        {target: "#ho-map", title: "Give it an order",
            text: "Move the pointer over the north sector: an area lights up orange. Click it to send the drone there.",
            done: function () { return orders("north") >= 1; }, unless: holding, back: 8},
        {target: "#ho-map", title: "Two more, in a pattern",
            text: "Give two more orders, picking the areas the way you'd want the search to go on: along the foot of the ridge, say, or from the low ground up. The agent works out which pattern explains your choices.",
            done: function () { return orders("north") >= 3; }, unless: holding, back: 8},
        {target: ".ho-part-record", title: "Your plan, as the agent has it",
            text: "This is what the agent has written down while you worked: your <b>orders</b>, what they <b>need</b> (a link to the base, say), and the <b>pattern</b> it sees, with how sure it is. When it is at least half sure, it will carry the pattern on after you leave."},
        {target: function () { return button("#ho-panel", /Hand back/); }, title: "Hand the seat back",
            text: "Above the button the agent asks <b>Is this how I should go on?</b>: keep the pattern it saw, choose another, or tell it to go its own way, and add anything it should know. Then press <b>Hand back to the agent</b>. It carries out your orders first, then goes on in your pattern, and calls you if something your plan needs fails.<br><br>Leave a seat alone for 45 seconds and its agent offers to take it back anyway.",
            done: function () { var s = seat("north"); return s && s.holder === "agent"; }},
        {target: function () { return seatCard("north"); }, title: "It carries your plan on",
            text: "The seat card now says <b>Carrying your plan on</b>. Its line in the feed says which pattern it took. That is a handover, both ways."},
        {target: "#ho-calls", fallback: ".ho-side", title: "When an agent needs you",
            text: "Some things only you may decide: sending the helicopter to a walker, or what to do when the relay drone must leave to charge. Those arrive here as a question with buttons. Until you answer, the agent holds what depends on it.<br><br>If a question is showing, answer it now; otherwise go on.",
        },
        {target: function () { return seatCard("analyst"); }, title: "Try the image analyst",
            text: "Brief the <b>Image analyst</b> and take it over. For each thermal picture, say what it shows: <b>Walker</b>, <b>Clue</b>, <b>Look closer</b> or <b>Not a walker</b>. Then hand it back.<br><br>Pictures come in as drones pass something warm, so there may be none yet.",
            done: function () { var s = seat("analyst"); return mark.analyst && s && s.holder === "agent"; },
            watch: function () { var s = seat("analyst"); if (s && s.holder === "operator") mark.analyst = true; }, skip: true},
        {target: function () { return seatCard("pilot"); }, title: "Try the pilot",
            text: "Brief the <b>Pilot</b>, pick a drone in the briefing, and press <b>Take over the drone</b>. The camera fills the middle.<br><br><b>W S</b> forward and back, <b>A D</b> sideways, <b>Q E</b> turn, <b>R F</b> climb and descend. Fly a short way, then hand it back: the agent reads what you were doing (a close search, or following the ridge) and carries it on.",
            done: function () { var s = seat("pilot"); return mark.pilot && s && s.holder === "agent"; },
            watch: function () { var s = seat("pilot"); if (s && s.holder === "operator") mark.pilot = true; }, skip: true},
        {target: "#ho-settings-open", title: "How the agents behave",
            text: "<b>Agents and speed</b> says what an agent does after a handback (go back to its own way, carry out your orders only, or carry your orders and your pattern on) and how often it calls you about your plan. The search speed is there too."},
        {target: "#ho-screens", title: "More than one screen",
            text: "<b>Spread over 3 screens</b> puts the seats and the details in windows of their own, to drag onto other monitors, and leaves the map here."},
        {title: "That's the loop",
            text: "Watch, ask for a briefing, take a seat, show the agent what you want, and hand it back. The search goes on until both walkers are reached.<br><br><b>Steps</b> in the header keeps a short list of the same actions. The tutorial starts again from the <b>Tutorial</b> button."}
    ];

    function keep() { try { localStorage.setItem(KEY, JSON.stringify({at: at, open: open})); } catch (e) { } }
    function target(st) {
        var t = st.target, e = typeof t === "function" ? t() : t && document.querySelector(t);
        if ((!e || !e.offsetParent) && st.fallback) e = document.querySelector(st.fallback);
        return e && e.offsetParent ? e : null;
    }
    function go(i) {
        at = Math.max(0, Math.min(STEPS.length - 1, i));
        waitFrom = Date.now();
        keep();
        draw();
    }
    function close() { open = false; keep(); box.hidden = true; document.body.classList.remove("tut-on"); $("ho-tutorial-open").setAttribute("aria-pressed", "false"); }
    function start() {
        open = true;
        if (at >= STEPS.length - 1) { at = 0; mark = {}; }
        box.hidden = false;
        document.body.classList.add("tut-on");
        $("ho-tutorial-open").setAttribute("aria-pressed", "true");
        go(at);
    }

    function build() {
        box = document.createElement("div");
        box.className = "ho-tut";
        box.hidden = true;
        light = document.createElement("div");
        light.className = "ho-tut-light";
        card = document.createElement("section");
        card.className = "ho-tut-card";
        card.setAttribute("role", "dialog");
        card.setAttribute("aria-label", "Tutorial");
        box.append(light, card);
        document.body.append(box);
    }

    /** The card's words, built again only when the step or what it waits on changes. */
    var drawn = "";
    function draw() {
        if (!open) return;
        var st = STEPS[at], s = state(), waits = !!st.done, ok = waits && s && st.done(s), wait = st.next ? Math.max(0, st.next - Math.floor((Date.now() - waitFrom) / 1000)) : 0;
        var key = [at, ok, wait].join();
        if (key !== drawn) {
            drawn = key;
            card.innerHTML = "";
            var top = document.createElement("header");
            top.innerHTML = "<small>Tutorial · " + (at + 1) + " of " + STEPS.length + "</small>";
            var x = document.createElement("button");
            x.type = "button"; x.className = "ho-tut-x"; x.textContent = "×"; x.setAttribute("aria-label", "Close the tutorial");
            x.onclick = close;
            top.append(x);
            var h = document.createElement("h2"); h.textContent = st.title;
            var p = document.createElement("p"); p.innerHTML = st.text;
            card.append(top, h, p);
            if (waits) {
                var w = document.createElement("p");
                w.className = "ho-tut-wait" + (ok ? " ok" : "");
                w.textContent = ok ? "Done." : "Waiting for you to do this…";
                card.append(w);
            }
            var row = document.createElement("div");
            row.className = "ho-tut-row";
            if (at > 0) row.append(btn("Back", "", function () { go(at - 1); }));
            if (st.skip) row.append(btn("Skip this one", "", function () { go(at + 1); }));
            if (at === STEPS.length - 1) row.append(btn("Finish", "main", close));
            else if (!waits) {
                var n = btn(wait ? "Next (" + wait + ")" : "Next", "main", function () { go(at + 1); });
                n.disabled = wait > 0;
                row.append(n);
            }
            card.append(row);
        }
        place(target(st));
    }
    function btn(text, cls, click) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "ho-btn " + cls; b.textContent = text; b.onclick = click;
        return b;
    }
    /** Lights the target up and puts the card beside it, on whichever side has room. */
    function place(e) {
        var W = window.innerWidth, H = window.innerHeight, cw = card.offsetWidth || 360, ch = card.offsetHeight || 200, pad = 14;
        if (!e) {
            light.hidden = true;
            card.style.left = Math.round((W - cw) / 2) + "px";
            card.style.top = Math.round((H - ch) / 2) + "px";
            box.classList.add("dim");
            return;
        }
        box.classList.remove("dim");
        var r = e.getBoundingClientRect(), m = 6;
        if (r.bottom > H || r.top < 0) { e.scrollIntoView({block: "nearest"}); r = e.getBoundingClientRect(); }
        light.hidden = false;
        light.style.left = (r.left - m) + "px"; light.style.top = (r.top - m) + "px";
        light.style.width = (r.width + 2 * m) + "px"; light.style.height = (r.height + 2 * m) + "px";
        var x, y;
        if (r.right + pad + cw < W) { x = r.right + pad; y = r.top; }
        else if (r.left - pad - cw > 0) { x = r.left - pad - cw; y = r.top; }
        else if (r.bottom + pad + ch < H) { x = r.left; y = r.bottom + pad; }
        else if (r.top - pad - ch > 0) { x = r.left; y = r.top - pad - ch; }
        else { x = r.left + r.width / 2 - cw / 2; y = r.top + r.height / 2 - ch / 2; }      // a big target: the card sits on it
        card.style.left = Math.round(Math.max(8, Math.min(W - cw - 8, x))) + "px";
        card.style.top = Math.round(Math.max(8, Math.min(H - ch - 8, y))) + "px";
    }

    /** Several times a second: has the step been done, and has its target moved. */
    function tick() {
        if (!open || !state()) return;
        var st = STEPS[at], s = state();
        if (st.watch) st.watch(s);
        if (st.unless && st.unless()) { go(st.back !== undefined ? st.back : at - 1); return; }
        if (st.done && st.done(s)) {
            if (!st.doneAt) st.doneAt = Date.now();
            draw();
            if (Date.now() - st.doneAt > 900) { st.doneAt = 0; go(at + 1); }
            return;
        }
        st.doneAt = 0;
        draw();
    }

    build();
    try { var was = JSON.parse(localStorage.getItem(KEY) || "{}"); at = was.at || 0; open = !!was.open; } catch (e) { }
    if (/[?&]tutorial\b/.test(location.search)) { open = true; if (!/[?&]tutorial=on\b/.test(location.search) && at >= STEPS.length - 1) at = 0; }
    var b = $("ho-tutorial-open");
    if (b) b.addEventListener("click", function () { if (open) close(); else start(); });
    window.addEventListener("resize", draw);
    window.addEventListener("keydown", function (e) { if (open && e.key === "Escape") close(); });
    var ready = setInterval(function () {
        if (!state()) return;
        clearInterval(ready);
        if (open && /[?&]screen=(seats|details)/.test(location.search)) open = false;     // the guide lives in the window with the map
        if (open) start();
        setInterval(tick, 250);
    }, 200);
    window.HandoverTutorial = {start: start, close: close, go: go, at: function () { return at; }, steps: STEPS.length};
})();
