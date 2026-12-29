/**
 * The card that opens when a vehicle is right-clicked on the map: what it is, what it is doing, how it flies and who flies it,
 * kept up to date while it is open. Other parts of HARIS add sections to it with App.DronePopup.add: a drone's program
 * (Witsmith) what it is doing, the communication manager when it was last heard, Portreeve the module that holds it.
 */
_.provide("App.DronePopup");

App.DronePopup = (function () {
    "use strict";
    var parts = [], types = null, asked = false;
    var MODELS = {momentum: "a multirotor's momentum", wing: "a fixed wing's lift and drag", rolling: "speeding up and braking on its route"};

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = text;
        return e;
    }

    function row(table, label, value, note) {
        if (value === undefined || value === null || value === "") return;
        var tr = table.appendChild(el("tr"));
        tr.appendChild(el("th", null, label));
        var td = tr.appendChild(el("td", null, value));
        if (note) td.appendChild(el("span", "ac-note", " " + note));
    }

    function chip(to, text, kind) {
        to.appendChild(el("span", "ac-chip" + (kind ? " ac-" + kind : ""), text));
    }

    /** The library's figures for its type, from GET /vehicletypes, asked for once. */
    function typeOf(id, then) {
        if (!id) return null;
        if (types) return types[id] || null;
        if (!asked) {
            asked = true;
            $.getJSON("/vehicletypes", function (all) {
                types = {};
                (all.types || []).forEach(function (t) { types[t.id] = t; });
                if (then) then();
            });
        }
        return null;
    }

    function metres(a, b) {
        var r = Math.PI / 180, x = (b.lng() - a.lng()) * r * Math.cos((a.lat() + b.lat()) * r / 2), y = (b.lat() - a.lat()) * r;
        return Math.sqrt(x * x + y * y) * 6371000;
    }

    function far(m) {
        return m < 1000 ? Math.round(m) + " m" : (m / 1000).toFixed(1) + " km";
    }

    function time(s) {
        return s < 90 ? Math.round(s) + " s" : Math.round(s / 60) + " min";
    }

    function compass(d) {
        return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((d % 360) + 360) % 360 / 45) % 8];
    }

    function degrees(d) {
        return Math.round(((d % 360) + 360) % 360) + "° " + compass(d);
    }

    /** The part that changes, made again each time. */
    function live(agent, state, refresh) {
        var box = el("div"), f = agent.get("flight"), t = typeOf(agent.get("vehicleType"), refresh), contact = agent.getContact();
        var status = el("div", "ac-status");
        if (agent.get("crashed")) chip(status, "Crashed", "bad");
        else if (agent.isTimedOut()) chip(status, "Lost contact", "bad");
        if (contact && contact.age >= 1) chip(status, "Heard " + time(contact.age) + " ago", "warn");
        if (contact && contact.orderWaiting) chip(status, "Order waiting", "warn");
        if (agent.getManuallyControlled()) chip(status, "Flown by hand", "warn");
        if (agent.get("heldBy")) chip(status, "Moved by " + agent.get("heldBy"), "info");
        if (f && f.late) chip(status, "HARIS's own model is standing in", "warn");
        if (status.childNodes.length) box.appendChild(status);

        var doing = el("table", "ac-rows");
        var taskId = agent.getAllocatedTaskId(), task = taskId && state.tasks.get(taskId);
        if (task) {
            var d = metres(agent.getPosition(), task.getPosition()), v = f ? f.speed : 0;
            row(doing, "Task", taskId, far(d) + " away" + (v > 0.5 && d > 5 ? ", about " + time(d / v) : ""));
        } else row(doing, "Task", agent.isWorking() ? "Working" : "None");
        var queued = agent.getCoordQueue && agent.getCoordQueue();
        if (queued && queued.length) row(doing, "Then", queued.length + " more place" + (queued.length === 1 ? "" : "s"));
        box.appendChild(doing);

        var flight = el("table", "ac-rows");
        if (f) {
            row(flight, "Speed", f.speed.toFixed(1) + " m/s", f.air !== undefined ? "over the ground, " + f.air.toFixed(1) + " through the air" : "");
            row(flight, "Height", Math.round(agent.getAltitude()) + " m", f.climb && Math.abs(f.climb) >= 0.3 ? (f.climb > 0 ? "climbing " : "descending ") + Math.abs(f.climb).toFixed(1) + " m/s" : "");
            var crab = f.course !== null && f.course !== undefined ? ((f.course - f.heading + 540) % 360) - 180 : 0;
            row(flight, "Nose", degrees(f.heading), f.course !== null && f.course !== undefined ? (Math.abs(crab) >= 5
                ? "flying " + degrees(f.course) + ": it points " + Math.round(Math.abs(crab)) + "° " + (crab > 0 ? "left" : "right") + " into the wind"
                : "the way it flies") : "");
            if (f.roll !== undefined && (Math.abs(f.roll) >= 3 || Math.abs(f.pitch) >= 3))
                row(flight, f.model === "wing" ? "Bank" : "Lean", (f.model === "wing" ? Math.round(Math.abs(f.roll)) + "°" : Math.round(Math.hypot(f.roll, f.pitch)) + "°"),
                    f.model === "wing" ? (f.roll > 0 ? "turning right" : "turning left") : "");
            if (f.wind) row(flight, "Wind", f.wind.toFixed(1) + " m/s");
        } else {
            row(flight, "Height", Math.round(agent.getAltitude()) + " m");
            row(flight, "Heading", degrees(agent.getHeading()));
        }
        var battery = Math.round(agent.getBattery() * 100);
        row(flight, "Battery", battery + "%", f && f.minutesLeft !== undefined ? "about " + f.minutesLeft + " min left as it flies now" : "");
        if (flight.childNodes.length) box.appendChild(flight);

        if (f) {
            var who = el("div", "ac-who");
            who.textContent = (f.by === "HARIS" ? "HARIS flies it" : f.by + " flies it") + (f.model ? ", modelling " + (MODELS[f.model] || f.model) : "") + ".";
            box.appendChild(who);
        }
        return box;
    }

    /** The part that stays: name, type and what its card says. */
    function head(agent) {
        var h = el("div", "ac-head"), t = typeOf(agent.get("vehicleType"));
        h.appendChild(el("div", "ac-id", agent.getId()));
        var chips = h.appendChild(el("div", "ac-chips"));
        chip(chips, agent.isSimulated() ? "Simulated" : "Real", agent.isSimulated() ? null : "real");
        if (t && t.categoryName) chip(chips, t.categoryName);
        if (agent.get("vehicleName")) {
            var a = h.appendChild(el("a", "ac-type", agent.get("vehicleName")));
            a.href = "vehicle-types.html#" + encodeURIComponent(agent.get("vehicleType") || "");
            a.target = "haris-types";
        }
        if (t) {
            var v = t.values || {}, said = [];
            if (v.cruiseSpeed) said.push(v.cruiseSpeed.value + " m/s usually" + (v.topSpeed ? ", " + v.topSpeed.value + " at most" : ""));
            if (v.flightMinutes) said.push(v.flightMinutes.value + " min a battery");
            if (v.mass) said.push(v.mass.value + " kg");
            if (said.length) h.appendChild(el("div", "ac-card", said.join(" · ")));
        }
        return h;
    }

    function style() {
        if (document.getElementById("ac-style")) return;
        var s = document.createElement("style");
        s.id = "ac-style";
        s.textContent = ".ac{font:13px/1.45 var(--mg-font,sans-serif);min-width:270px;max-width:340px;color:#1d2a33}" +
            ".ac-head{padding:2px 4px 6px;border-bottom:1px solid #d5dde3}.ac-id{font-weight:700;font-size:16px}" +
            ".ac-chips{display:inline-block;margin-left:6px}.ac-chip{display:inline-block;margin:2px 4px 2px 0;padding:0 7px;border-radius:9px;background:#e8eef2;color:#34495a;font-size:11px;font-weight:600}" +
            ".ac-real{background:#fde2cf;color:#8a3b00}.ac-bad{background:#f8d0d0;color:#8a1010}.ac-warn{background:#fff0c2;color:#6b4e00}.ac-info{background:#d7e8fb;color:#0d3f73}" +
            ".ac-type{font-weight:600}.ac-card{color:#5b6b77;font-size:12px}.ac-status{padding:4px 4px 0}" +
            ".ac-rows{width:100%;border-collapse:collapse;margin:4px 0}.ac-rows th{text-align:left;font-weight:600;color:#4a5a66;width:68px;padding:1px 4px;vertical-align:top}" +
            ".ac-rows td{padding:1px 4px}.ac-note{color:#6b7a85;font-size:12px}.ac-who{padding:4px;color:#4a5a66;font-size:12px;border-top:1px solid #e3e9ed}" +
            ".ac-part{border-top:1px solid #d5dde3;padding:4px}";
        document.head.appendChild(s);
    }

    return {
        /**
         * Adds a section to every pop-up: {id, shown(agent, state), draw(el, agent, state)}. shown says whether it has anything
         * for this vehicle; draw fills el, which is empty each time. Both are called again while the pop-up is open, about twice a
         * second. A second section with the same id takes the place of the first.
         */
        add: function (section) {
            parts = parts.filter(function (p) { return p.id !== section.id; });
            parts.push(section);
        },
        /** The card for one vehicle, which keeps itself up to date until it leaves the page. */
        build: function (agent, state) {
            style();
            var card = el("div", "ac"), top = card.appendChild(el("div")), body = card.appendChild(el("div")), extra = card.appendChild(el("div"));
            var timer;

            function draw() {
                if (timer && !document.body.contains(card)) {
                    clearInterval(timer);
                    return;
                }
                top.replaceChildren(head(agent));
                body.replaceChildren(live(agent, state, draw));
                extra.replaceChildren();
                parts.forEach(function (section) {
                    try {
                        if (section.shown && !section.shown(agent, state)) return;
                        var p = el("div", "ac-part ac-part-" + section.id);
                        section.draw(p, agent, state);
                        extra.appendChild(p);
                    } catch (e) {
                        console.warn("The section " + section.id + " of the drone pop-up failed", e);
                    }
                });
            }

            draw();
            timer = setInterval(draw, 500);
            return card;
        }
    };
})();
