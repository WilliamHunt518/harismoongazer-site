/**
 * What the drones ask people: cards with buttons, on the Mission page (seat "operator"), on people.html for any seat, and on
 * witsmith.html for everybody. An answer goes to HARIS, which sends it to the drone. docs/witsmith.md, "People"
 */
window.WitsmithAsk = (function () {
    "use strict";
    const WORDS = {"answered-yes": "Yes, on its way to the drone", "answered-no": "No, on its way to the drone", yes: "Yes: it went ahead", no: "No: it left it", silent: "Nobody answered in time",
        ahead: "Nobody stopped it: it went ahead", withdrawn: "No longer needed", late: "The answer came too late", flown: "Flown by hand"};
    const BUTTONS = {"ask-first": ["Yes", "No"], tell: ["Go ahead now", "Stop it"], "ask-to-fly": ["Fly it", "No"]};
    let on = null, cards = {}, mine = {}, timer = 0;

    function add(to, tag, text, cls) {
        const e = document.createElement(tag);
        if (text) e.textContent = text;
        if (cls) e.className = cls;
        to.appendChild(e);
        return e;
    }

    const first = s => s.charAt(0).toUpperCase() + s.slice(1);

    async function answer(q, yes) {
        const card = cards[q.id];
        card.querySelectorAll("button").forEach(b => { b.disabled = true; });
        mine[q.id] = true;
        const body = {question: q.id, yes: yes};
        if (on.seat) body.seat = on.seat;
        let why = "HARIS isn't answering";
        try {
            const r = await fetch("/witsmith/answer", {method: "POST", headers: {"X-HARIS-Witsmith": "1", "Content-Type": "application/json"}, body: JSON.stringify(body)});
            why = r.ok ? null : (await r.json()).error;
        } catch (e) { /* said below */ }
        if (!why) return;
        card.querySelector(".wa-why").textContent = why;
        card.querySelectorAll("button").forEach(b => { b.disabled = false; });
    }

    function card(q) {
        const c = document.createElement("section"), tell = q.kind === "tell", head = add(c, "p", "", "wa-head");
        c.className = "wa-card" + (tell ? " wa-tell" : "");
        c.dataset.question = q.id;
        add(head, "b", q.drone + (tell ? " tells " : " asks ") + q.person);
        add(head, "span", "", "wa-left");
        add(c, "p", first(q.text) + (tell ? "" : "?"), "wa-text");
        add(c, "p", q.why ? "Because: " + q.why : "", "wa-why");
        if (q.pretend) add(c, "p", q.person + " is a pretend person and answers alone.", "wa-why");
        else {
            const row = add(c, "p", "", "wa-buttons");
            BUTTONS[q.kind].forEach((label, i) => {
                const b = add(row, "button", label, i ? "" : "wa-yes");
                b.type = "button";
                b.addEventListener("click", () => {
                    answer(q, !i);
                    if (q.kind === "ask-to-fly" && !i) on.fly(q.drone);
                });
            });
        }
        const bar = add(c, "div", "", "wa-bar");
        add(bar, "i");
        c.total = Math.max(1, q.until - q.now);
        return c;
    }

    /** Draws what HARIS says: GET /witsmith/people, or the same out of GET /witsmith. */
    function show(p, time) {
        const box = on.box, open = {};
        p.questions.forEach(q => {
            q.now = time;
            open[q.id] = true;
            if (!cards[q.id]) box.appendChild(cards[q.id] = card(q));
            const left = Math.max(0, q.until - time), c = cards[q.id];
            c.querySelector(".wa-left").textContent = Math.ceil(left) + " s";
            c.querySelector(".wa-bar i").style.width = Math.min(100, left / c.total * 100) + "%";
        });
        for (const id in cards) if (!open[id]) { cards[id].remove(); delete cards[id]; }
        // What came of the last ones, for a while
        let list = box.querySelector(".wa-past");
        if (!list) { list = document.createElement("ul"); list.className = "wa-past"; box.prepend(list); }
        const recent = p.past.filter(x => on.all || time - x.time < 8 && (mine[x.id] || x.outcome === "late")).slice(0, on.all ? 8 : 2);
        const key = JSON.stringify(recent);
        if (list.dataset.key !== key) {
            list.dataset.key = key;
            list.textContent = "";
            recent.forEach(x => {
                const li = add(list, "li");
                add(li, "b", x.drone + ": " + x.text);
                add(li, "span", x.person + ": " + (WORDS[x.outcome] || x.outcome) + (x.response !== undefined ? " (" + x.response + " s)" : ""));
            });
        }
        list.hidden = !recent.length;
        box.hidden = !p.questions.length && !recent.length && !on.always;
    }

    async function poll() {
        let wait = 3000;
        try {
            const r = await fetch("/witsmith/people?seat=" + encodeURIComponent(on.seat)), p = await r.json();
            if (p.people.length) wait = 500;
            show(p, p.time);
            if (on.told) on.told(p);
        } catch (e) { if (on.told) on.told(null); }
        timer = setTimeout(poll, wait);
    }

    /**
     * @param o box: where the cards go. seat: whose questions; without one the page gives them itself, with show(). fly(drone): takes
     * the controls. all: keeps a list of what came of them. told(answer): after each time HARIS was asked, null if it didn't answer
     */
    function start(o) {
        on = o;
        clearTimeout(timer);
        o.box.setAttribute("aria-live", "assertive");
        if (o.seat) poll();
    }

    return {start, show};
})();

// On the Mission page it starts by itself, and flying is right there. sandbox.html?fly=UAV-1 takes the controls at once
if (document.getElementById("map_canvas")) (function () {
    const take = id => window.App.Flight.take(window.simulator.state, id), wanted = new URLSearchParams(location.search).get("fly");
    if (new URLSearchParams(location.search).get("replay")) return;
    const box = document.createElement("div");
    box.className = "wa-box wa-over";
    box.hidden = true;
    document.body.appendChild(box);
    WitsmithAsk.start({box: box, seat: "operator", fly: take});
    if (!wanted) return;
    const wait = setInterval(() => {
        const s = window.simulator && window.simulator.state;
        if (!s || !s.agents || !s.agents.get(wanted) || !s.get("handFlight")) return;
        clearInterval(wait);
        take(wanted);
    }, 300);
})();
