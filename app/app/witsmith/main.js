/**
 * Witsmith's page: a plan is built here (groups of drones, each with a behaviour of blocks), given to the drones, and watched.
 * What is on the page is a draft, kept in this browser. The drones get it with "Use on the drones". docs/witsmith.md
 */
(function () {
    "use strict";
    const $ = id => document.getElementById(id), W = window.WitsmithBlocks, HEAD = {"X-HARIS-Witsmith": "1", "Content-Type": "application/json"};
    let ws = null;                  // the Blockly canvas
    let mission = null;             // GET /witsmith/mission
    let live = null;                // GET /witsmith
    let draft = null;               // the plan on the page
    let checked = null;             // what the server says of it: faults, and its rules in words
    let group = 0, drone = null, tab = "blocks", ids = {}, shown = null, before = null, checking = 0, drawing = false;

    const copy = o => JSON.parse(JSON.stringify(o));
    const behaviourId = () => draft && draft.groups[group] ? draft.groups[group].behaviour : null;
    const behaviour = () => behaviourId() ? draft.behaviours[behaviourId()] : null;
    /** The code of a behaviour written in Python or Java, or undefined for one of blocks. */
    const code = b => b ? (b.java !== undefined ? b.java : b.cpp !== undefined ? b.cpp : b.python) : undefined;
    const lang = b => b && b.java !== undefined ? "java" : b && b.cpp !== undefined ? "cpp" : "python";
    const NAME = {python: "Python", java: "Java", cpp: "C++"};
    const CPP = ["#include \"witsmith.hpp\"", "using namespace witsmith;", "", "void rules(Rules& r) {",
        "    r.rule(\"low battery\", [](Drone& d) { return d.battery() < 25; }, [](Drone& d) { d.go_home(); d.charge(90); });",
        "    r.otherwise(\"wait\", [](Drone& d) { d.stay(10); });", "}", ""].join("\n");
    const JAVA = ["import witsmith.*;", "", "public class NewBehaviour implements Behaviour {", "    public void rules(Rules r) {",
        "        r.rule(\"low battery\", d -> d.battery() < 25, d -> { d.goHome(); d.charge(90); });",
        "        r.otherwise(\"wait\", d -> d.stay(10));", "    }", "}", ""].join("\n");

    function add(to, tag, text, cls) {
        const e = document.createElement(tag);
        if (text !== undefined) e.textContent = text;
        if (cls) e.className = cls;
        to.appendChild(e);
        return e;
    }

    function clock(s) {
        s = Math.floor(s);
        return Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2);
    }

    async function get(path) {
        const r = await fetch(path);
        if (!r.ok) throw new Error(r.status);
        return r.json();
    }

    /** The answer, also of a plan that is refused with its faults. */
    async function post(path, body) {
        const r = await fetch(path, {method: "POST", headers: HEAD, body: JSON.stringify(body)}), o = await r.json().catch(() => ({}));
        if (!r.ok && !o.faults) throw new Error(o.error || "HARIS answered " + r.status);
        return o;
    }

    const form = (path, fields) => fetch(path, {method: "POST", body: new URLSearchParams(fields || {})});

    function note(text, action, act) {
        $("ws-note").hidden = !text;
        $("ws-note").firstElementChild.textContent = text || "";
        $("ws-note-do").hidden = !action;
        $("ws-note-do").textContent = action || "";
        $("ws-note-do").onclick = () => { note(); act(); };
    }

    // The draft ----------------------------------------------------------------------------------------------------------

    /** A plan with everything the page counts on, whatever is missing from it. */
    function whole(p) {
        const d = Object.assign({format: 1, name: "", about: "", places: {}, people: {}, groups: [], behaviours: {}}, copy(p));
        d.groups.forEach((g, i) => { g.name = g.name || "Group " + (i + 1); g.drones = g.drones || []; });
        for (const id in d.behaviours) {
            const b = d.behaviours[id];
            b.name = b.name || id;
            // Positions in blocks become places, which the canvas can name
            (function look(o) {
                if (!o || typeof o !== "object") return;
                if (o.place && typeof o.place === "object") {
                    let n = 1;
                    while (d.places["Place " + n]) n++;
                    d.places["Place " + n] = o.place;
                    o.place = "Place " + n;
                }
                if (b.places && b.places[o.place] && !d.places[o.place]) d.places[o.place] = b.places[o.place];
                Object.values(o).forEach(look);
            })(b.rules);
            delete b.places;
        }
        return d;
    }

    /** The draft without the behaviours that no group uses: nobody should have to mend those. */
    function toSend(d) {
        const out = copy(d);
        for (const id in out.behaviours) if (!out.groups.some(g => g.behaviour === id)) delete out.behaviours[id];
        if (!Object.keys(out.people).length) delete out.people;
        return out;
    }

    const store = () => "witsmith:" + (mission && mission.file || "");

    function changed() {
        try { localStorage.setItem(store(), JSON.stringify(draft)); } catch (e) { /* only not kept */ }
        clearTimeout(checking);
        checking = setTimeout(check, 250);
    }

    async function check() {
        const sent = draft;
        let c;
        try { c = await post("witsmith/check", toSend(sent)); } catch (e) { return; }
        if (sent !== draft) return;
        checked = c;
        drawState();
        if (tab === "flow") drawFlow();
        tell({});
        if (tab === "python" && behaviour() && code(behaviour()) === undefined) drawPython();
        tryIt();
    }

    // The try in the corner ------------------------------------------------------------------------------------------------

    let trying = null, tries = 0, liveLit = false, tryFrame = null, flowView = null;

    async function tryIt() {
        if (!trying) return;
        const b = behaviour(), n = ++tries;
        if (!b) return trying.empty("Choose a group to try its behaviour");
        if (code(b) !== undefined) return trying.empty(NAME[lang(b)] + " is tried on the mission itself");
        let o;
        try { o = await post("witsmith/preview", {plan: toSend(draft), behaviour: behaviourId(), seed: trying.seed()}); } catch (e) { return trying.empty("HARIS can't try it now"); }
        if (n !== tries) return;
        if (o.faults) return trying.empty("Fix the blocks to see them tried");
        const ps = Object.entries(draft.places || {}).filter(([, p]) => typeof p.north === "number").map(([name, p]) => ({name: name, north: p.north, east: p.east}));
        trying.show(o, ps);
    }

    /** Lights the block the pretend drone is on, unless a drone in the mission is lit there. */
    function lightTry(f) {
        tryFrame = f;
        if (!ws) return;
        document.querySelectorAll("#ws-canvas .ws-try").forEach(e => e.classList.remove("ws-try"));
        const on = f && !liveLit && f.behaviour === behaviourId() && f.r;
        const k = on && ws.getBlockById(ids[f.k || f.r]);
        if (k) k.getSvgRoot().classList.add("ws-try");
        if (flowView) flowView.tried(on ? f.r : null, on ? f.k : null);
        tell({tried: on ? {behaviour: f.behaviour, rule: f.r, block: f.k} : null});
    }

    /** What makes two plans the same to a drone. */
    const essence = c => c && JSON.stringify([c.behaviours.map(b => [b.id, b.name, b.rules]).sort(), c.plan.groups.map(g => [g.name, g.behaviour, g.drones]), Object.entries(c.plan.places || {}).sort(), Object.entries(c.plan.people || {}).sort()]);

    function take(plan, say) {
        before = draft;
        draft = whole(plan);
        group = 0;
        drone = null;
        checked = null;
        shown = null;
        draw();
        changed();
        if (say) note(say, before && before.groups.length ? "Bring back what I had" : null, () => take(before));
    }

    async function load() {
        mission = await get("witsmith/mission");
        mission.words = await post("witsmith/check", mission.plan).catch(() => null);
    }

    /** Another mission, or this one loaded again. */
    async function loadMission() {
        await load();
        // What the page knows of the mission is what it loaded: if HARIS was loading another meanwhile, the next question sees it
        live.loaded = mission.loaded;
        let kept = null;
        try { kept = JSON.parse(localStorage.getItem(store())); } catch (e) { /* none */ }
        draft = whole(kept && Array.isArray(kept.groups) && kept.behaviours ? kept : mission.plan);
        group = 0;
        drone = null;
        checked = null;
        shown = null;
        draw();
        await check();
        if (kept && !inUse()) note("This is the plan you were working on. The drones don't have it yet.");
    }

    const inUse = () => !!checked && !!mission.words && essence(checked) === essence(mission.words);

    // Drawing ------------------------------------------------------------------------------------------------------------

    function draw() {
        $("ws-plan-name").value = draft.name;
        $("ws-about").textContent = draft.about;
        $("ws-about").hidden = !draft.about;
        drawGroups();
        const was = shown;
        drawMiddle();
        drawState();
        if (shown !== was) tryIt();
    }

    function select(options, value, label, change) {
        const s = document.createElement("select");
        s.setAttribute("aria-label", label);
        options.forEach(o => {
            const e = add(s, "option", o[1]);
            e.value = o[0];
            e.disabled = !!o[2];
        });
        s.value = value;
        s.addEventListener("change", () => change(s.value));
        return s;
    }

    function drawGroups() {
        const nav = $("ws-drones"), free = mission.vehicles.filter(v => !draft.groups.some(g => g.drones.includes(v.id)));
        nav.textContent = "";
        draft.groups.forEach((g, i) => {
            const box = add(nav, "section", undefined, "ws-group" + (i === group ? " on" : ""));
            box.addEventListener("click", e => { if (i !== group && !e.target.closest("select, button")) { choose(i, null); } });
            const head = add(box, "div", undefined, "ws-group-head"), name = add(head, "input");
            name.value = g.name;
            name.maxLength = 60;
            name.setAttribute("aria-label", "Name of the group");
            name.addEventListener("change", () => { g.name = name.value.trim() || g.name; name.value = g.name; changed(); });
            const x = add(head, "button", "×");
            x.type = "button";
            x.setAttribute("aria-label", "Remove the group " + g.name);
            x.addEventListener("click", () => { draft.groups.splice(i, 1); choose(Math.min(group, draft.groups.length - 1), null); changed(); });
            const known = Object.entries(draft.behaviours).map(([id, b]) => [id, b.name]);
            const more = Object.entries(mission.library).filter(([id]) => !draft.behaviours[id]).map(([id, b]) => ["+" + id, b.name]);
            box.appendChild(select([["", "Choose a behaviour", true]].concat(known, more, [["*new", "New behaviour"], ["*py", "New behaviour in Python"], ["*java", "New behaviour in Java"], ["*cpp", "New behaviour in C++"]], g.behaviour ? [["*copy", "Copy of this one"]] : []), g.behaviour || "", "Behaviour of " + g.name, v => {
                give(g, v);
                choose(i, null);
                changed();
            }));
            g.drones.forEach(id => droneRow(box, id, i));
            if (!g.drones.length) add(box, "p", "No drones yet", "ws-small");
        });
        const b = add(nav, "button", "+ Add a group", "ws-add");
        b.type = "button";
        b.addEventListener("click", () => {
            const g = {name: "Group " + (draft.groups.length + 1), drones: [], behaviour: null};
            give(g, "*new");
            draft.groups.push(g);
            choose(draft.groups.length - 1, null);
            changed();
        });
        if (free.length) {
            const box = add(nav, "section", undefined, "ws-group ws-free");
            add(box, "b", "In no group");
            free.forEach(v => droneRow(box, v.id, -1));
        }
        drawLive();
    }

    function droneRow(box, id, at) {
        const v = mission.vehicles.find(x => x.id === id), row = add(box, "div", undefined, "ws-drone"), b = add(row, "button");
        b.type = "button";
        b.dataset.id = id;
        b.setAttribute("aria-pressed", id === drone);
        const name = add(b, "b");
        add(name, "i", undefined, "ws-state");
        name.appendChild(document.createTextNode(id));
        if (v && v.kind) add(name, "small", v.kind, "ws-kind");
        add(add(name, "em", undefined, "ws-bat"), "i");
        add(b, "span", v && v.unable ? v.unable : !v ? "Not in this mission" : "");
        if (at >= 0) b.addEventListener("click", () => choose(at, id));
        else b.disabled = true;
        if (v && v.unable && at < 0) return;
        row.appendChild(select(draft.groups.map((g, i) => [String(i), g.name]).concat([["-1", "In no group"]]), String(at), "Group of " + id, to => {
            draft.groups.forEach(g => { g.drones = g.drones.filter(d => d !== id); });
            if (to !== "-1") draft.groups[to].drones.push(id);
            choose(to === "-1" ? group : Number(to), to === "-1" ? null : id);
            changed();
        }));
    }

    function give(g, v) {
        const fresh = () => { let n = 1; while (draft.behaviours["behaviour-" + n]) n++; return "behaviour-" + n; };
        if (v === "*cpp") { g.behaviour = fresh(); draft.behaviours[g.behaviour] = {name: "New behaviour", about: "", cpp: CPP}; }
        else if (v === "*java") { g.behaviour = fresh(); draft.behaviours[g.behaviour] = {name: "New behaviour", about: "", java: JAVA}; }
        else if (v === "*py") { g.behaviour = fresh(); draft.behaviours[g.behaviour] = {name: "New behaviour", about: "", python: WitsmithPython.write({name: "New behaviour", rules: [{do: [{block: "stay", seconds: 10}]}]}, g.behaviour)}; }
        else if (v === "*new") { g.behaviour = fresh(); draft.behaviours[g.behaviour] = {name: "New behaviour", about: "", rules: []}; }
        else if (v === "*copy") { const id = fresh(), was = draft.behaviours[g.behaviour]; draft.behaviours[id] = Object.assign(copy(was), {name: was.name + " (copy)"}); g.behaviour = id; }
        else if (v[0] === "+") { g.behaviour = v.slice(1); draft.behaviours[g.behaviour] = whole({behaviours: {b: mission.library[g.behaviour]}}).behaviours.b; }
        else g.behaviour = v;
    }

    function choose(g, d) {
        const was = behaviourId();
        group = Math.max(0, g);
        drone = d;
        if (trying && behaviourId() !== was) { trying.look(behaviourId()); tryIt(); }
        drawGroups();
        drawMiddle();
        drawState();
    }

    function drawMiddle() {
        const b = behaviour(), places = tab === "places", people = tab === "people";
        document.querySelectorAll("[data-tab]").forEach(t => t.setAttribute("aria-selected", t.dataset.tab === tab));
        $("ws-b-name").value = b ? b.name : "";
        $("ws-b-name").disabled = !b;
        const py = !!b && code(b) !== undefined && (tab === "blocks" || tab === "flow");
        $("ws-canvas").hidden = !b || tab !== "blocks" || py;
        $("ws-flow").hidden = !b || tab !== "flow" || py;
        $("ws-python").hidden = !b || tab !== "python";
        $("ws-places").hidden = !places;
        $("ws-people").hidden = !people;
        $("ws-empty").hidden = (!!b || places || people) && !py;
        $("ws-empty").textContent = py ? "This behaviour is written in " + NAME[lang(b)] + ", so it has no blocks. See the Code tab." : mission.off ? "Drones have no behaviours in this mission: " + mission.off + "."
            : mission.vehicles.length ? "Add a group on the left, put drones in it, and give it a behaviour. Or plan it with an AI." : "No mission is loaded. Load one from the launch page; “Witsmith: search and report” is a good start.";
        $("ws-undo").hidden = !b || tab !== "blocks" || py;
        $("ws-picture").hidden = !b || tab !== "flow";
        if (places) WitsmithPlaces.show(mission, draft.places, true);
        else if (people) drawPeople();
        else if (py) { /* nothing to draw */ }
        else if (b && tab === "flow") drawFlow();
        else if (b && tab === "python") drawPython();
        else if (b) drawBlocks();
        drawLive();
    }

    /** Python, made from the blocks or written by hand. */
    function drawPython() {
        const b = behaviour(), own = code(b) !== undefined, edit = $("ws-python-edit"), java = lang(b) === "java", cpp = lang(b) === "cpp";
        $("ws-python-from").hidden = own;
        $("ws-python-own").hidden = !own || java || cpp;
        $("ws-java-own").hidden = !own || !java;
        $("ws-cpp-own").hidden = !own || !cpp;
        $("ws-python-show").hidden = own;
        edit.hidden = !own;
        if (own) { if (document.activeElement !== edit || edit.dataset.of !== behaviourId()) { edit.value = code(b); edit.dataset.of = behaviourId(); } }
        else $("ws-python-code").textContent = WitsmithPython.write(b, behaviourId());
    }

    function drawBlocks() {
        Blockly.svgResize(ws);
        if (shown === behaviourId()) return;
        shown = behaviourId();
        drawing = true;
        try {
            W.draw(ws, behaviour().rules);
            ids = W.read(ws).ids;
            ws.scrollCenter();
            ws.scroll(20, 20);
        } finally { setTimeout(() => { drawing = false; drawFaults(); }); }
    }

    function drawPeople() {
        WitsmithPeople.show($("ws-people-list"), draft.people, {
            changed: changed,
            rename(name, to) {
                draft.people = Object.fromEntries(Object.entries(draft.people).map(([k, v]) => [k === name ? to : k, v]));
                Object.values(draft.people).forEach(p => { if (p.backup === name) p.backup = to; });
                rename(name, to, "person");
                shown = null;
                changed();
                drawPeople();
            },
            remove(name) {
                delete draft.people[name];
                Object.values(draft.people).forEach(p => { if (p.backup === name) delete p.backup; });
                shown = null;
                changed();
                drawPeople();
            }
        });
    }

    /** The first block that asks somebody brings the plan its first person. */
    function firstPerson() {
        if (Object.keys(draft.people).length || !/"person":"Player 1"/.test(JSON.stringify(draft.behaviours))) return;
        draft.people["Player 1"] = {};
    }

    function drawFlow() {
        const b = checked && checked.behaviours.find(x => x.id === behaviourId());
        flowView.show(b || null, checked ? "The flowchart is drawn once everything on the right is fixed." : "…");
        $("ws-picture").disabled = !b;
        drawLive();
    }

    // Flowcharts in windows of their own (behaviours/flowchart.html): they are told what this page knows, whenever it changes -------

    let channel = null, told = {}, windows = false;       // windows: one has opened, so it is worth telling
    try { channel = new BroadcastChannel("witsmith-flow"); } catch (e) { /* an old browser: no windows of their own */ }
    if (channel) channel.onmessage = e => { if (e.data && e.data.type === "hello") { windows = true; told.key = null; tell({}); } };

    function tell(part) {
        if (!channel) return;
        if (!windows) { Object.assign(told, part); return; }
        const now = {live: told.live || null, tried: told.tried || null};
        Object.assign(now, part, {behaviours: checked ? checked.behaviours : [], selected: behaviourId(), plan: draft ? draft.name : ""});
        const key = JSON.stringify(now);
        if (key === told.key) return;
        told = Object.assign(now, {key: key});
        channel.postMessage({type: "state", live: now.live, tried: now.tried, behaviours: now.behaviours, selected: now.selected, plan: now.plan});
    }

    function openFlowWindow() {
        window.open("behaviours/flowchart.html", "_blank", "popup,width=1200,height=800");
    }

    function drawState() {
        const chip = $("ws-chip"), some = draft.groups.length > 0, faults = checked ? checked.faults : [], used = inUse();
        chip.textContent = !checked ? "" : used ? some ? "The drones have this plan" : "" : faults.length ? "Something to fix" : "Changed: the drones don't have this yet";
        chip.className = "ws-chip" + (used ? " on" : faults.length ? " bad" : "");
        $("ws-use").disabled = !checked || !!faults.length || used;
        $("ws-revert").hidden = used || !mission.plan.groups.length;
        drawFaults();
        drawLive();
    }

    function drawFaults() {
        const faults = checked ? checked.faults : [], ul = $("ws-faults").querySelector("ul");
        $("ws-faults").hidden = !faults.length;
        ul.textContent = "";
        faults.forEach(f => {
            const b = add(add(ul, "li"), "button", (f.behaviour ? (draft.behaviours[f.behaviour] || {}).name + ": " : "") + f.text);
            b.type = "button";
            b.addEventListener("click", () => {
                const g = draft.groups.findIndex(x => x.behaviour === f.behaviour);
                if (g < 0) return;
                if (f.at === "python" || f.at === "java" || f.at === "cpp") {
                    tab = "python";
                    choose(g, null);
                    const line = Number((f.text.match(/^line (\d+)/) || [])[1]), edit = $("ws-python-edit");
                    if (line) { const at = edit.value.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0); edit.focus(); edit.setSelectionRange(at, edit.value.indexOf("\n", at) < 0 ? edit.value.length : edit.value.indexOf("\n", at)); }
                    return;
                }
                if (tab !== "blocks") tab = "blocks";
                choose(g, null);
                setTimeout(() => {
                    const k = ws.getBlockById(ids[f.at]);
                    if (k) { ws.centerOnBlock(k.id); Blockly.common.setSelected(k); }
                }, 50);
            });
        });
        if (!shown || drawing) return;
        const mine = {};
        faults.filter(f => f.behaviour === shown).forEach(f => { const k = ids[f.at]; if (k) mine[k] = (mine[k] ? mine[k] + "\n" : "") + f.text; });
        ws.getAllBlocks(false).forEach(b => b.setWarningText(mine[b.id] || null));
    }

    /** What the drones are doing now, wherever it shows. */
    function drawLive() {
        if (!live || !mission || !draft) return;
        document.querySelectorAll("#ws-drones [data-id]").forEach(b => {
            const d = live.drones.find(x => x.id === b.dataset.id), v = mission.vehicles.find(x => x.id === b.dataset.id);
            if (!v || v.unable) return;
            b.lastElementChild.textContent = !d ? "No behaviour yet" : d.lost ? "Out of contact" : d.byHand ? "Flown by hand" : d.heldBy ? "Held by the module " + d.heldBy : live.running ? d.doing : "Ready";
            b.title = d ? "Battery " + d.battery + " %" : "";
            const dot = b.querySelector(".ws-state"), bat = b.querySelector(".ws-bat i"), level = d ? d.battery : v.battery;
            if (dot) dot.className = "ws-state" + (!d ? "" : d.lost ? " lost" : d.byHand || d.heldBy ? " hand" : live.running ? " run" : "");
            if (bat && level !== undefined) { bat.style.width = level + "%"; bat.style.background = level < 25 ? "#d23a3a" : level < 50 ? "#f0a030" : "#2e7d32"; }
        });
        const id = drone || (draft.groups[group] || {drones: []}).drones[0], d = live.drones.find(x => x.id === id);
        // Lit only if the drone runs just what is drawn here
        const drawn = checked && checked.behaviours.find(b => b.id === behaviourId()), runs = d && live.behaviours.find(b => b.id === d.behaviour);
        const same = d && !d.lost && !d.byHand && !d.heldBy && live.running && drawn && runs && d.behaviour === behaviourId() && JSON.stringify(drawn.rules) === JSON.stringify(runs.rules);
        document.querySelectorAll("#ws-canvas .ws-live").forEach(e => e.classList.remove("ws-live"));
        const k = same && ws.getBlockById(ids[d.block || d.rule]);
        if (k) k.getSvgRoot().classList.add("ws-live");
        liveLit = !!same;
        lightTry(tryFrame);
        if (flowView) flowView.live(same ? d.rule : null, same ? d.block : null);
        tell({live: same ? {behaviour: d.behaviour, rule: d.rule, block: d.block, drone: d.id} : null});
        $("ws-why-title").textContent = d ? "Why is " + d.id + " doing this?" : "Why is it doing this?";
        $("ws-now").textContent = d ? (live.running ? d.doing : "Not started") + " · battery " + d.battery + " %" : "Choose a drone that has a behaviour.";
        const ol = $("ws-why");
        ol.textContent = "";
        (d ? d.why : []).forEach(w => {
            const li = add(ol, "li");
            add(li, "time", clock(w.time));
            li.appendChild(document.createTextNode(w.text));
        });
    }

    function drawClock() {
        $("ws-asking").hidden = !live.asking.people.length;
        if (document.activeElement !== $("ws-mode")) $("ws-mode").value = live.asking.mode;
        WitsmithAsk.show(live.asking, live.time);
        $("ws-mission").textContent = live.mission ? live.mission + " · " + (!live.running ? "not started" : live.paused ? "paused" : "running") + " · " + clock(live.time) : "No mission loaded";
        $("ws-start").disabled = !live.mission;
        $("ws-start").textContent = !live.running ? "Start" : live.paused ? "Carry on" : "Pause";
        $("ws-step").hidden = !live.running || !live.paused;
        $("ws-again").hidden = !live.running || !live.file;
        if (document.activeElement !== $("ws-speed")) $("ws-speed").value = String(live.speed);
    }

    // Asking HARIS ---------------------------------------------------------------------------------------------------------

    let busy = false, places = 0;

    async function poll() {
        const was = live;
        try {
            const now = await get("witsmith");
            if (!busy) {
                live = now;
                if (!was || was.loaded !== now.loaded) await loadMission();
                else if (was.planNumber !== now.planNumber) {
                    // Somebody else gave the drones another plan, or the mission was still being loaded. A draft of one's own stays
                    const mine = !inUse();
                    await load();
                    if (mine) draw();
                    else { draft = whole(mission.plan); group = 0; drone = shown = checked = null; draw(); await check(); }
                }
                else if (tab === "places" && ++places % 4 === 0) { Object.assign(mission, await get("witsmith/mission")); WitsmithPlaces.show(mission, draft.places); }
                drawClock();
                drawLive();
            }
        } catch (e) {
            live = was;         // what was new in it is looked at again
            $("ws-mission").textContent = "HARIS isn't answering. Trying again…";
        }
        setTimeout(poll, document.hidden ? 2000 : 400);
    }

    /** Does something with the mission, with the regular question held back meanwhile. */
    async function doing(what) {
        busy = true;
        try { await what(); } catch (e) { note(e.message); }
        busy = false;
    }

    async function use(plan) {
        const o = await post("witsmith/plan", plan);
        if (o.faults.length) { checked = o; drawState(); return false; }
        await load();
        // Only the regular question decides that another mission has been loaded meanwhile
        live = Object.assign(await get("witsmith"), {loaded: live.loaded});
        return true;
    }

    // What the person does ---------------------------------------------------------------------------------------------------

    function rename(from, to, what = "place") {
        (function look(o) {
            if (!o || typeof o !== "object") return;
            if (o[what] === from) o[what] = to;
            Object.values(o).forEach(look);
        })(draft.behaviours);
    }

    async function copyText(text, say) {
        try { await navigator.clipboard.writeText(text); } catch (e) {
            const t = add($("ws-ai-box"), "textarea", text);      // not every browser lets a page do it the other way
            t.select();
            document.execCommand("copy");
            t.remove();
        }
        say();
    }

    /** The plan in whatever an assistant wrote around it. */
    function planIn(text) {
        const fence = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/), a = text.indexOf("{"), z = text.lastIndexOf("}");
        if (!fence && (a < 0 || z < a)) throw new Error("There is no plan in this. A plan starts with { and ends with }.");
        try { return JSON.parse(fence ? fence[1] : text.slice(a, z + 1)); } catch (e) { throw new Error("The plan isn't whole, or not written the right way (" + e.message + ")."); }
    }

    function listen() {
        $("ws-note-x").addEventListener("click", () => note());
        $("ws-plan-name").addEventListener("change", e => { draft.name = e.target.value.trim(); changed(); });
        $("ws-b-name").addEventListener("change", e => { if (behaviour()) { behaviour().name = e.target.value.trim() || behaviour().name; changed(); drawGroups(); } });
        document.querySelectorAll("[data-tab]").forEach(t => t.addEventListener("click", () => { tab = t.dataset.tab; if (draft) drawMiddle(); }));
        $("ws-undo").addEventListener("click", () => ws.undo(false));
        $("ws-picture").addEventListener("click", () => { const svg = flowView.picture(); if (svg) save(new XMLSerializer().serializeToString(svg), behaviour().name + ".svg", "image/svg+xml"); });
        $("ws-room").addEventListener("click", () => {
            const on = !document.body.classList.contains("ws-roomy");
            document.body.classList.toggle("ws-roomy", on);
            $("ws-room").setAttribute("aria-pressed", on);
            $("ws-room").textContent = on ? "Less room" : "More room";
            setTimeout(() => Blockly.svgResize(ws));
        });
        $("ws-start").addEventListener("click", () => doing(async () => {
            if (!live.running) await form("mode/scenario/start");
            else await post("witsmith/clock", {pause: !live.paused});
        }));
        $("ws-step").addEventListener("click", () => doing(() => post("witsmith/clock", {pause: true, seconds: 1})));
        $("ws-speed").addEventListener("change", e => doing(() => form("mode/timing", {speed: e.target.value})));
        $("ws-mode").addEventListener("change", e => doing(async () => { await post("witsmith/asking", {mode: e.target.value}); e.target.blur(); }));
        $("ws-again").addEventListener("click", () => doing(async () => {
            const plan = mission.plan, mode = live.asking.mode;
            const file = live.file;
            await form("reset");
            await form("mode/scenario", {"file-name": file});
            if (!await use(plan)) return;
            await post("witsmith/asking", {mode: mode});
            await form("mode/scenario/start");
            draw();
        }));
        $("ws-use").addEventListener("click", () => doing(async () => {
            note();
            if (await use(toSend(draft))) {
                await check();
                draw();
            }
        }));
        $("ws-revert").addEventListener("click", () => take(mission.plan, "This is what the drones run."));
        $("ws-save").addEventListener("click", () => save(JSON.stringify(toSend(draft), null, 2), (draft.name || "plan") + ".witsmith.json", "application/json"));
        $("ws-open").addEventListener("click", () => $("ws-file").click());
        $("ws-file").addEventListener("change", async e => {
            const f = e.target.files[0];
            e.target.value = "";
            if (!f) return;
            try {
                const plan = JSON.parse(await f.text()), o = await post("witsmith/check", plan);
                // Drones that another mission had are no reason to refuse it
                const bad = o.faults.filter(x => !/no such drone/.test(x.text));
                if (bad.length) throw new Error(bad[0].words);
                take(o.plan, "Opened “" + (plan.name || f.name) + "”.");
            } catch (x) { note("This file can't be opened: " + x.message); }
        });
        $("ws-ai").addEventListener("click", () => {
            $("ws-with-plan").checked = draft.groups.length > 0 && !!checked && !checked.faults.length;
            $("ws-with-plan").disabled = !draft.groups.length;
            $("ws-copied").textContent = "";
            $("ws-ai-box").showModal();
        });
        $("ws-copy").addEventListener("click", async () => {
            const wish = $("ws-wish").value.trim();
            let text = (await get("witsmith/briefing")).text;
            if ($("ws-with-plan").checked) text += "\nTHE PRESENT PLAN, to be changed\n" + JSON.stringify(toSend(draft)) + "\n";
            text += "\nWHAT THE PERSON WANTS\n" + (wish || "They haven't said yet. Ask them.") + "\n";
            copyText(text, () => { $("ws-copied").textContent = "Copied. Paste it into your assistant."; });
        });
        let faults = "";
        $("ws-read").addEventListener("click", async () => {
            const box = $("ws-answer-faults"), ul = box.querySelector("ul"), show = list => {
                ul.textContent = "";
                list.forEach(t => add(ul, "li", t));
                faults = "HARIS can't use this plan yet:\n" + list.map(t => "- " + t).join("\n") + "\nPlease give the whole corrected plan as one JSON code block.";
                box.hidden = !list.length;
            };
            try {
                const o = await post("witsmith/check", planIn($("ws-answer").value));
                show(o.faults.map(f => f.words));
                if (o.faults.length) return;
                $("ws-ai-box").close();
                $("ws-answer").value = "";
                take(o.plan, "Here is the plan as blocks. Look through each group, then press “Use on the drones”.");
            } catch (e) { show([e.message]); }
        });
        talk();
        $("ws-copy-faults").addEventListener("click", e => copyText(faults, () => { e.target.textContent = "Copied"; setTimeout(() => { e.target.textContent = "Copy the mistakes"; }, 2000); }));
        const placed = () => { WitsmithPlaces.show(mission, draft.places, false); shown = null; changed(); };
        WitsmithPlaces.start($("ws-map"), $("ws-place-list"), {
            add(at) { let n = 1; while (draft.places["Place " + n]) n++; draft.places["Place " + n] = at; placed(); },
            move(name, at) { draft.places[name] = at; placed(); },
            remove(name) { delete draft.places[name]; placed(); },
            rename(name, to) {
                draft.places = Object.fromEntries(Object.entries(draft.places).map(([k, v]) => [k === name ? to : k, v]));
                rename(name, to);
                placed();
            }
        });
        $("ws-to-python").addEventListener("click", () => {
            const b = behaviour();
            b.python = WitsmithPython.write(b, behaviourId());
            delete b.rules;
            shown = null;
            changed();
            drawMiddle();
        });
        let typing = 0;
        $("ws-python-edit").addEventListener("input", e => {
            const b = draft.behaviours[e.target.dataset.of];
            if (!b) return;
            b[lang(b)] = e.target.value;
            clearTimeout(typing);
            typing = setTimeout(changed, 400);
        });
        $("ws-python-edit").addEventListener("keydown", e => {
            if (e.key !== "Tab" || e.shiftKey) return;       // four spaces, as Python likes; Esc then Tab leaves the box
            e.preventDefault();
            document.execCommand("insertText", false, "    ");
        });
        $("ws-copy-python").addEventListener("click", e => copyText($("ws-python-code").textContent, () => { e.target.textContent = "Copied"; setTimeout(() => { e.target.textContent = "Copy"; }, 2000); }));
        $("ws-person").addEventListener("click", () => {
            let n = 1;
            while (draft.people["Player " + n]) n++;
            draft.people["Player " + n] = {};
            changed();
            drawPeople();
        });
        WitsmithAsk.start({box: $("ws-asked"), all: true, fly: id => window.open("sandbox.html?fly=" + encodeURIComponent(id), "haris-mission")});
        window.addEventListener("resize", () => Blockly.svgResize(ws));
    }

    /**
     * Planning by talking (POST /witsmith/talk): what the person says, by microphone or typed, goes to an assistant inside HARIS with
     * the same briefing as "Plan it with an AI". HARIS checks every plan it writes, sends faults back to it, and only a plan with
     * none comes here, where it is shown as blocks. Nothing runs until "Use on the drones".
     */
    function talk() {
        const box = $("ws-talk-box"), log = $("ws-talk-log"), say = $("ws-say"), mic = $("ws-mic"), SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        let turns = [], waiting = false, hearing = null, before = "", noKey = false;

        function line(cls, text, small) {
            const li = add(log, "li", undefined, "ws-talk-" + cls);
            if (small) add(li, "b", small);
            add(li, "span", text);
            li.scrollIntoView({block: "nearest"});
            return li;
        }

        function shown() {
            log.querySelectorAll(".ws-talk-person, .ws-talk-assistant, .ws-talk-done, .ws-talk-bad").forEach(e => e.remove());
            // The plan itself is shown as blocks, not as JSON
            const words = t => t.role === "assistant" ? t.text.replace(/```(?:json)?\s*\{[\s\S]*?\}\s*```/g, "").replace(/\n{3,}/g, "\n\n").trim() || "Here is the plan." : t.text;
            turns.filter(t => !t.hidden).forEach(t => line(t.role, words(t), t.role === "person" ? "You" : "Assistant"));
        }

        async function send() {
            const text = say.value.trim();
            if (!text || waiting) return;
            if (hearing) { hearing.onend = null; hearing.stop(); listening(false); }
            turns.push({role: "person", text: text});
            say.value = "";
            shown();
            waiting = true;
            $("ws-send").disabled = true;
            const wait = line("wait", "Thinking… (this can take a minute)");
            try {
                const body = {turns: turns, present: $("ws-talk-plan").checked && draft.groups.length ? toSend(draft) : null};
                const r = await fetch("witsmith/talk", {method: "POST", headers: HEAD, body: JSON.stringify(body)}), o = await r.json().catch(() => ({}));
                wait.remove();
                if (r.status === 503) { noKey = true; turns.pop(); say.value = text; shown(); $("ws-talk-nokey").hidden = false; return; }
                if (!r.ok) { turns.pop(); say.value = text; shown(); line("bad", o.error || "HARIS answered " + r.status); return; }
                turns = o.turns;
                shown();
                if (o.plan) {
                    take(o.plan, "The assistant’s plan is shown as blocks. Look through each group, then press “Use on the drones”.");
                    $("ws-talk-plan").checked = true;
                    line("done", "Shown as blocks. The drones don't have it yet.");
                } else if (o.faults) line("bad", "Still to fix: " + o.faults.join("; "));
            } catch (e) {
                wait.remove();
                turns.pop();
                say.value = text;
                shown();
                line("bad", "HARIS isn't answering: " + e.message);
            } finally {
                waiting = false;
                $("ws-send").disabled = false;
            }
        }

        function listening(on) {
            mic.setAttribute("aria-pressed", on);
            mic.classList.toggle("on", on);
            mic.lastElementChild.textContent = on ? "Stop" : "Talk";
            mic.title = on ? "Listening: press to stop and send" : "Start listening; press again to stop and send";
            if (!on) hearing = null;
        }

        function listen() {
            if (hearing) {                                 // a second press: stop, and send what was heard
                hearing.onend = () => { listening(false); send(); };
                hearing.stop();
                return;
            }
            const r = new SR();
            r.lang = navigator.language || "en-GB";
            r.continuous = true;
            r.interimResults = true;
            before = say.value.trim() ? say.value.trim() + " " : "";
            r.onresult = e => {
                let heard = "";
                for (let i = 0; i < e.results.length; i++) heard += e.results[i][0].transcript;
                say.value = before + heard.trim();
            };
            r.onerror = e => {
                const why = {"not-allowed": "The browser wasn't allowed to use the microphone. Allow it for this page, or type instead.", "no-speech": "Nothing was heard.", "audio-capture": "No microphone was found.", network: "The browser couldn't reach its speech service. Type instead."}[e.error];
                line("bad", why || "Listening stopped: " + e.error);
            };
            r.onend = () => listening(false);
            try { r.start(); } catch (e) { line("bad", "Listening couldn't start: " + e.message); return; }
            hearing = r;
            listening(true);
        }

        if (!SR) {
            mic.hidden = true;
            $("ws-talk-small").textContent = "This browser can't turn speech into words: type instead, or open this page in Chrome or Edge. The words, and this mission's drones, tasks and places, go to the assistant. It only writes a draft: nothing runs until you press “Use on the drones”.";
        }
        mic.addEventListener("click", listen);
        $("ws-send").addEventListener("click", send);
        say.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
        $("ws-talk-x").addEventListener("click", () => { if (hearing) hearing.abort(); box.close(); });
        $("ws-talk-new").addEventListener("click", () => { turns = []; shown(); say.focus(); });
        $("ws-talk-copy").addEventListener("click", () => {
            $("ws-wish").value = turns.filter(t => t.role === "person").map(t => t.text).concat(say.value.trim() ? [say.value.trim()] : []).join("\n");
            box.close();
            $("ws-ai").click();
        });
        $("ws-talk").addEventListener("click", async () => {
            if (box.open) { box.close(); return; }
            $("ws-talk-plan").checked = draft.groups.length > 0 && (!!turns.length || !!checked && !checked.faults.length);
            box.show();
            say.focus();
            try {
                const o = await get("witsmith/talk");
                noKey = !o.model;
                $("ws-talk-model").textContent = o.model ? "with " + o.model : "";
                $("ws-talk-nokey").hidden = !noKey;
            } catch (e) { /* said when it is sent */ }
        });
    }

    function save(text, name, type) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([text], {type: type}));
        a.download = name.replace(/[\\/:*?"<>|]+/g, "-");
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    async function begin() {
        W.define(await get("behaviours/blocks.json"), () => draft ? Object.keys(draft.places) : [], () => draft ? Object.keys(draft.people) : []);
        ws = Blockly.inject("ws-canvas", {
            toolbox: W.toolbox(), renderer: "zelos", media: "lib/blockly/media/", sounds: false, trashcan: true,
            zoom: {controls: true, wheel: false, startScale: 0.75, minScale: 0.4, maxScale: 1.6}, move: {scrollbars: true, drag: true, wheel: true},
            grid: {spacing: 24, length: 2, colour: "#d4dee1", snap: false}
        });
        ws.addChangeListener(Blockly.Events.disableOrphans);
        ws.addChangeListener(e => {
            if (drawing || e.isUiEvent || !shown || ws.isDragging() || !draft.behaviours[shown]) return;
            W.number(ws);
            const now = W.read(ws);
            ids = now.ids;
            if (JSON.stringify(now.rules) === JSON.stringify(draft.behaviours[shown].rules)) return;
            draft.behaviours[shown].rules = now.rules;
            firstPerson();
            changed();
        });
        flowView = WitsmithFlow.viewer($("ws-flow"), {window: openFlowWindow});
        trying = WitsmithPreview.create($("ws-try"), lightTry);
        trying.again = tryIt;
        listen();
        poll();
    }

    begin().catch(e => { $("ws-mission").textContent = "Witsmith couldn't start: " + e.message; });
})();
