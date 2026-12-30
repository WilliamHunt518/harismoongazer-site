/*
 * The corner view of the clicked drone (Monitor, or an area of a custom layout), in the Modern look:
 *
 *  - beside its camera, its figures as the physics has them: type, speed over the ground and through the air, height and climb,
 *    where its nose points and where it really goes (crabbing into a crosswind), lean or bank, wind, battery and the minutes left
 *    as it flies now, and who flies it;
 *  - when an outside flight model moves it, such as Feldhus (Gazebo, modules/feldhus), a "Gazebo" view over the camera: that
 *    model's drone from behind and from the side, leaning as it leans, its track and nose from above, and the push of each rotor
 *    when the module says (motion "detail", docs/physics.md). It says plainly that Gazebo, not HARIS, moves it.
 *
 * Drawn twice a second while the corner view is on the screen. docs/layouts.md
 */
(function () {
    "use strict";
    var EVERY = 500, KEY = "haris.corner.view";
    var box = null, tabs = null, canvas = null, timer = 0, shownFor = null, want = null;

    try { want = localStorage.getItem(KEY); } catch (e) { /* private browsing */ }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined && text !== null) e.textContent = text;
        return e;
    }

    function compass(d) {
        return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((d % 360) + 360) % 360 / 45) % 8];
    }

    function deg(d) {
        return ("00" + Math.round(((d % 360) + 360) % 360)).slice(-3) + "° " + compass(d);
    }

    function agentNow() {
        var sim = window.simulator;
        if (!sim || !sim.views || !sim.state || !sim.views.clickedAgent) return null;
        return sim.state.agents.get(sim.views.clickedAgent) || null;
    }

    /** A module, not HARIS, moves it: its title, such as "Feldhus (Gazebo)", else null. */
    function mover(f) {
        if (!f || !f.by || f.by === "HARIS" || f.by === "another part of HARIS") return null;
        var mods = window.simulator && simulator.state && simulator.state.get("modules") || [];
        var m = mods.filter(function (x) { return x.name === f.by; })[0];
        return m && m.title ? m.title : f.by;
    }

    // ---------- Figures ----------

    function row(to, label, value, note, cls) {
        var r = to.appendChild(el("div", "mg-cf-row" + (cls ? " " + cls : "")));
        r.appendChild(el("span", "mg-cf-l", label));
        var v = r.appendChild(el("span", "mg-cf-v", value));
        if (note) v.appendChild(el("small", null, note));
    }

    function figures(a) {
        var out = el("div"), f = a.get("flight");
        var head = out.appendChild(el("div", "mg-cf-head"));
        head.appendChild(el("b", null, a.getId()));
        if (a.get("vehicleName")) {
            var link = head.appendChild(el("a", "mg-cf-type", a.get("vehicleName")));
            link.href = "vehicle-types.html#" + encodeURIComponent(a.get("vehicleType") || "");
            link.target = "haris-types";
        }
        var chips = out.appendChild(el("div", "mg-cf-chips"));
        if (a.get("crashed")) chips.appendChild(el("span", "mg-cf-chip is-bad", "Crashed"));
        else if (a.isTimedOut && a.isTimedOut()) chips.appendChild(el("span", "mg-cf-chip is-bad", "Lost contact"));
        if (a.getManuallyControlled && a.getManuallyControlled()) chips.appendChild(el("span", "mg-cf-chip is-warn", "Flown by hand"));
        if (f && f.late) chips.appendChild(el("span", "mg-cf-chip is-warn", "Stand-in model"));

        var rows = out.appendChild(el("div", "mg-cf-rows"));
        var task = a.getAllocatedTaskId && a.getAllocatedTaskId();
        row(rows, "Task", task || "None");
        if (f) {
            row(rows, "Speed", f.speed.toFixed(1) + " m/s", f.air !== undefined ? "air " + f.air.toFixed(1) : null);
            var climb = f.climb && Math.abs(f.climb) >= 0.3 ? (f.climb > 0 ? "▲ " : "▼ ") + Math.abs(f.climb).toFixed(1) + " m/s" : null;
            row(rows, "Height", Math.round(a.getAltitude()) + " m", climb);
            row(rows, "Nose", deg(f.heading));
            if (f.course !== null && f.course !== undefined) {
                var crab = ((f.course - f.heading + 540) % 360) - 180;
                row(rows, "Track", deg(f.course), Math.abs(crab) >= 5 ? "crabs " + Math.round(Math.abs(crab)) + "° " + (crab > 0 ? "left" : "right") : null, Math.abs(crab) >= 5 ? "is-note" : "");
            }
            if (f.roll !== undefined) row(rows, f.model === "wing" ? "Bank" : "Lean", (f.model === "wing" ? Math.round(Math.abs(f.roll)) : Math.round(Math.hypot(f.roll, f.pitch || 0))) + "°",
                f.model === "wing" ? (Math.abs(f.roll) >= 3 ? (f.roll > 0 ? "turning right" : "turning left") : null) : null);
            if (f.wind !== undefined) row(rows, "Wind", f.wind ? f.wind.toFixed(1) + " m/s" : "calm");
        } else {
            row(rows, "Speed", a.getSpeed ? (+a.getSpeed()).toFixed(1) : "");
            row(rows, "Height", Math.round(a.getAltitude()) + " m");
            row(rows, "Heading", deg(a.getHeading ? a.getHeading() : 0));
        }
        var battery = Math.round(a.getBattery() * 100);
        row(rows, "Battery", battery + "%", f && f.minutesLeft !== undefined ? "~" + f.minutesLeft + " min" : null, battery < 25 ? "is-low" : "");
        var by = mover(f);
        out.appendChild(el("div", "mg-cf-who" + (by ? " is-module" : ""), !f ? (a.getMode && a.getMode() === "teleop" ? "Teleoperated" : "HARIS flies it")
            : by ? by + " moves it" : "HARIS's own physics moves it"));
        return out;
    }

    // ---------- Gazebo's model of it ----------

    function setView(v) {
        want = v;
        try { localStorage.setItem(KEY, v); } catch (e) { /* private browsing */ }
        tick();
    }

    function buildGazebo(square) {
        tabs = el("div", "mg-cf-tabs");
        ["camera", "model"].forEach(function (v) {
            var b = tabs.appendChild(el("button", "mg-cf-tab", v === "camera" ? "Camera" : "Gazebo"));
            b.type = "button";
            b.dataset.view = v;
            b.addEventListener("click", function () { setView(v); });
        });
        square.appendChild(tabs);
        canvas = el("canvas", "mg-cf-model");
        square.appendChild(canvas);
    }

    function size(c) {
        var r = c.getBoundingClientRect(), k = window.devicePixelRatio || 1;
        var w = Math.max(1, Math.round(r.width * k)), h = Math.max(1, Math.round(r.height * k));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        return {w: r.width, h: r.height, k: k};
    }

    /** The quadcopter as a bar with two rotor discs, tilted by angle (degrees, positive = right side down), with its rotors' pushes. */
    function quad(g, x, y, span, angle, pushes, label, sub) {
        g.save();
        g.translate(x, y);
        g.fillStyle = "#b9cfdd";
        g.font = "600 11px " + getComputedStyle(document.body).fontFamily;
        g.textAlign = "center";
        g.fillText(label, 0, -span * 0.95);
        g.fillStyle = "#7f97a8";
        g.font = "11px " + getComputedStyle(document.body).fontFamily;
        g.fillText(sub, 0, span * 1.05);
        // the horizon
        g.strokeStyle = "rgba(185, 207, 221, .35)";
        g.setLineDash([4, 4]);
        g.beginPath();
        g.moveTo(-span * 0.9, 0);
        g.lineTo(span * 0.9, 0);
        g.stroke();
        g.setLineDash([]);
        g.rotate(angle * Math.PI / 180);
        g.strokeStyle = "#e8eef2";
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(-span * 0.55, 0);
        g.lineTo(span * 0.55, 0);
        g.stroke();
        g.fillStyle = "#1d2a33";
        g.fillRect(-span * 0.14, -span * 0.07, span * 0.28, span * 0.14);
        [-1, 1].forEach(function (s, i) {
            g.fillStyle = "rgba(255, 175, 70, .85)";
            g.fillRect(s * span * 0.55 - span * 0.2, -span * 0.08, span * 0.4, span * 0.04);
            if (pushes) {      // how hard that side's rotors push, up from the disc
                var p = Math.max(0, Math.min(1, pushes[i]));
                g.fillStyle = "rgba(91, 196, 27, .8)";
                g.fillRect(s * span * 0.55 - 3, -span * 0.1, 6, -p * span * 0.6);
            }
        });
        g.restore();
    }

    function arrow(g, x, y, r, d, colour, width) {
        var a = (d - 90) * Math.PI / 180;
        g.strokeStyle = colour;
        g.fillStyle = colour;
        g.lineWidth = width || 2;
        g.beginPath();
        g.moveTo(x - Math.cos(a) * r * 0.3, y - Math.sin(a) * r * 0.3);
        g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        g.stroke();
        g.beginPath();
        g.moveTo(x + Math.cos(a) * (r + 5), y + Math.sin(a) * (r + 5));
        g.lineTo(x + Math.cos(a + 2.6) * 8 + Math.cos(a) * r, y + Math.sin(a + 2.6) * 8 + Math.sin(a) * r);
        g.lineTo(x + Math.cos(a - 2.6) * 8 + Math.cos(a) * r, y + Math.sin(a - 2.6) * 8 + Math.sin(a) * r);
        g.closePath();
        g.fill();
    }

    function drawModel(a, by) {
        var s = size(canvas), g = canvas.getContext("2d"), f = a.get("flight") || {}, d = f.detail || {}, font = getComputedStyle(document.body).fontFamily;
        g.setTransform(s.k, 0, 0, s.k, 0, 0);
        g.fillStyle = "#0b1c2a";
        g.fillRect(0, 0, s.w, s.h);
        g.fillStyle = "#fff";
        g.font = "600 12px " + font;
        g.textAlign = "left";
        g.fillText(/gazebo/i.test(by) ? "Gazebo's model of " + a.getId() : by + "'s model of " + a.getId(), 8, 42);
        g.fillStyle = "#ffaf46";
        g.font = "11px " + font;
        g.fillText(by + " moves it, not HARIS's own physics", 8, 57);
        if (f.late) {
            g.fillStyle = "#ffd27a";
            g.fillText("No answer from it just now: HARIS's own model stands in", 8, 71);
        }
        var rotors = Array.isArray(d.rotors) && d.rotors.length === 4 ? d.rotors : null;       // front left, front right, back right, back left
        var top = 80, room = s.h - top - 8, span = Math.min(s.w / 4.6, room / 3.9);
        var y = top + span * 1.1;
        // From behind: the roll. Its left and right rotors
        quad(g, s.w * 0.26, y, span, f.roll || 0, rotors ? [(rotors[0] + rotors[3]) / 2, (rotors[1] + rotors[2]) / 2] : null,
            "From behind", "roll " + Math.round(f.roll || 0) + "°");
        // From its right side: the pitch, nose to the right. Its back and front rotors
        quad(g, s.w * 0.74, y, span, -(f.pitch || 0), rotors ? [(rotors[2] + rotors[3]) / 2, (rotors[0] + rotors[1]) / 2] : null,
            "From the right", "pitch " + Math.round(f.pitch || 0) + "°");
        // From above: nose, track and the wind
        var cy = y + span * 2.2, r = Math.min(span * 0.9, (s.h - cy) - 10);
        if (r > 18) {
            var cx = s.w * 0.26;
            g.strokeStyle = "rgba(185, 207, 221, .4)";
            g.lineWidth = 1;
            g.beginPath();
            g.arc(cx, cy, r, 0, Math.PI * 2);
            g.stroke();
            g.fillStyle = "#7f97a8";
            g.font = "10px " + font;
            g.textAlign = "center";
            g.fillText("N", cx, cy - r - 3);
            arrow(g, cx, cy, r * 0.8, f.heading || 0, "#e8eef2", 3);
            if (f.course !== null && f.course !== undefined) arrow(g, cx, cy, r * 0.8, f.course, "#ffaf46", 2);
            g.textAlign = "left";
            g.font = "11px " + font;
            var tx = s.w * 0.5;
            g.fillStyle = "#e8eef2";
            g.fillText("— nose " + deg(f.heading || 0), tx, cy - 14);
            g.fillStyle = "#ffaf46";
            if (f.course !== null && f.course !== undefined) g.fillText("— track " + deg(f.course), tx, cy + 2);
            g.fillStyle = "#b9cfdd";
            g.fillText((f.speed || 0).toFixed(1) + " m/s" + (f.climb ? ", climb " + f.climb.toFixed(1) : ""), tx, cy + 18);
            if (rotors) {
                g.fillStyle = "#5bc41b";
                g.fillText("rotors " + rotors.map(function (x) { return Math.round(x * 100); }).join(" ") + " %", tx, cy + 34);
            }
        }
        if (!rotors) {
            g.fillStyle = "#7f97a8";
            g.font = "10px " + font;
            g.textAlign = "left";
            g.fillText("Its lean and heading come from Gazebo at each step.", 8, s.h - 8);
        }
    }

    // ---------- Each half second ----------

    function tick() {
        clearTimeout(timer);
        timer = setTimeout(tick, EVERY);
        var info = document.getElementById("canvas_small_info"), square = document.getElementById("camera_canvas_s");
        if (!info || !square || window.MG_LOOK === "classic") return;
        if (!info.offsetParent && !document.querySelector(".mg-dock-area[data-piece=drone]")) return;
        var a = agentNow();
        if (!box) {
            box = el("div", "mg-cf");
            box.id = "mg-corner-figures";
            info.insertBefore(box, info.firstChild);
            buildGazebo(square);
        }
        info.classList.toggle("mg-has-figures", !!a);
        if (!a) {
            box.textContent = "";
            tabs.hidden = true;
            canvas.hidden = true;
            return;
        }
        box.replaceChildren(figures(a));
        var by = mover(a.get("flight"));
        tabs.hidden = !by;
        var model = !!by && want !== "camera";
        canvas.hidden = !model;
        [].forEach.call(tabs.children, function (b) { b.classList.toggle("is-on", (b.dataset.view === "model") === model); });
        if (model) drawModel(a, by);
        if (shownFor !== a.getId()) shownFor = a.getId();
    }

    function style() {
        var s = document.createElement("style");
        s.textContent = "#canvas_small_info.mg-has-figures > :not(#mg-corner-figures){display:none}" +
            ".mg-cf{text-align:left;padding:4px 6px;font:12px/1.35 var(--mg-font,sans-serif);color:var(--mg-text,#17262f)}" +
            ".mg-cf-head b{display:block;font-size:14px;color:var(--mg-navy,#133d5b)}.mg-cf-type{font-size:11px;font-weight:600;color:var(--mg-blue,#26759e)}" +
            ".mg-cf-chips{margin:2px 0}.mg-cf-chip{display:inline-block;margin:1px 3px 1px 0;padding:0 6px;border-radius:8px;font-size:10px;font-weight:700;background:#e8eef2}" +
            ".mg-cf-chip.is-bad{background:#f8d0d0;color:#8a1010}.mg-cf-chip.is-warn{background:#fff0c2;color:#6b4e00}" +
            ".mg-cf-row{display:flex;gap:4px;padding:1px 0;border-bottom:1px solid rgba(0,0,0,.05)}.mg-cf-l{flex:0 0 44px;color:var(--mg-muted,#5a6b76)}" +
            ".mg-cf-v{font-weight:600;font-variant-numeric:tabular-nums}.mg-cf-v small{display:block;font-weight:400;color:var(--mg-muted,#5a6b76);font-size:11px}" +
            ".mg-cf-row.is-note small{color:#8a4b00}.mg-cf-row.is-low .mg-cf-v{color:#a32020}" +
            ".mg-cf-who{margin-top:4px;font-size:11px;color:var(--mg-muted,#5a6b76)}.mg-cf-who.is-module{color:#8a4b00;font-weight:700}" +
            ".mg-cf-tabs{position:absolute;right:4px;top:4px;z-index:7;display:flex;gap:2px}.mg-cf-tabs[hidden]{display:none}" +
            ".mg-cf-tab{padding:2px 8px;border:0;border-radius:4px;background:rgba(13,42,64,.85);color:#fff;font:600 11px var(--mg-font,sans-serif);cursor:pointer}" +
            ".mg-cf-tab.is-on{background:#ffaf46;color:#0d2a40}" +
            ".mg-cf-model{position:absolute;inset:0;width:100%;height:100%;z-index:6;display:block}.mg-cf-model[hidden]{display:none}";
        document.head.appendChild(s);
    }

    window.MGCorner = {
        start: function () {
            if (window.MG_LOOK === "classic") return;
            style();
            tick();
        }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { MGCorner.start(); });
    else MGCorner.start();
})();
