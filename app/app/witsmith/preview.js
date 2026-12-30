/**
 * The try in the corner of Witsmith's page: pretend drones act out the whole plan, every group with its own behaviour, in a small
 * world of their own (POST /witsmith/preview). One drone is followed: its blocks light up, and its battery and what it does are shown
 * below. Click another drone, or choose it in the list, to follow that one. It plays in a loop and starts again whenever the blocks
 * change, from the same moment. "Bigger" lays it over the page, large.
 */
window.WitsmithPreview = (function () {
    "use strict";
    const SPEEDS = [2, 4, 8];
    // A colour for each group, in the order of the try (the group being looked at is first)
    const GROUP = ["#ffb300", "#3b8fd9", "#8e44ad", "#16a085", "#e8590c", "#c2255c", "#5c940d", "#495057"];

    function create(box, onFrame) {
        box.innerHTML = '<div class="wp-head"><b>Try it</b><span class="wp-time" aria-live="off"></span>' +
            '<button type="button" class="wp-play" aria-label="Pause">❚❚</button>' +
            '<button type="button" class="wp-speed" title="How fast it plays">×4</button>' +
            '<button type="button" class="wp-new" title="Casualties and tasks in other places">New world</button>' +
            '<button type="button" class="wp-big" aria-pressed="false" title="Show the try large, over the page (Esc to put it back)">Bigger</button></div>' +
            '<label class="wp-follow">Following <select aria-label="The drone to follow"></select></label>' +
            '<canvas width="440" height="330" aria-label="Pretend drones trying the plan"></canvas>' +
            '<p class="wp-key"></p>' +
            '<div class="wp-bar"><span class="wp-battery"><i></i></span><span class="wp-doing"></span></div>' +
            '<input type="range" class="wp-scrub" min="0" max="0" value="0" aria-label="Moment of the try">' +
            '<ol class="wp-events"></ol>' +
            '<div class="wp-sum"><div class="wp-rules" aria-label="Time on each rule"></div><p class="wp-score"></p></div>';
        const q = s => box.querySelector(s), canvas = q("canvas"), pen = canvas.getContext("2d"), pick = q(".wp-follow select");
        let data = null, at = 0, playing = true, speed = 1, seed = 1, last = 0, note = "", places = [], follow = 0, chosen = null, groups = [];
        const headings = [];

        q(".wp-play").onclick = () => { playing = !playing; q(".wp-play").textContent = playing ? "❚❚" : "▶"; q(".wp-play").setAttribute("aria-label", playing ? "Pause" : "Play"); };
        q(".wp-speed").onclick = () => { speed = (speed + 1) % SPEEDS.length; q(".wp-speed").textContent = "×" + SPEEDS[speed]; };
        q(".wp-new").onclick = () => { seed++; if (api.again) api.again(); };
        q(".wp-scrub").oninput = e => { at = Number(e.target.value); paint(); };
        q(".wp-big").onclick = () => big(!box.classList.contains("wp-large"));
        pick.onchange = () => { follow = Number(pick.value); chosen = data.drones[follow].id; summary(); paint(); };
        document.addEventListener("keydown", e => { if (e.key === "Escape" && box.classList.contains("wp-large")) big(false); });
        canvas.addEventListener("click", e => {
            if (!data) return;
            const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) * canvas.width / r.width, y = (e.clientY - r.top) * canvas.height / r.height;
            let best = -1, near = 24 * canvas.width / r.width;
            frame(at).forEach((d, i) => { const [dx, dy] = xy(d[0], d[1]), far = Math.hypot(dx - x, dy - y); if (far < near) { near = far; best = i; } });
            if (best < 0) return;
            follow = best;
            chosen = data.drones[best].id;
            pick.value = String(best);
            summary();
            paint();
        });

        function big(on) {
            box.classList.toggle("wp-large", on);
            q(".wp-big").setAttribute("aria-pressed", on);
            q(".wp-big").textContent = on ? "Smaller" : "Bigger";
            // Drawn at the size it is shown, so that it is sharp
            if (on) {
                const r = canvas.getBoundingClientRect();
                canvas.width = Math.round(r.width);
                canvas.height = Math.round(Math.max(330, r.height));
            } else { canvas.width = 440; canvas.height = 330; }
            paint();
        }

        const clock = s => Math.floor(s / 60) + ":" + ("0" + Math.floor(s % 60)).slice(-2);
        const frame = i => data.frames[i].d;
        const colour = i => GROUP[groups.indexOf(data.drones[i].group) % GROUP.length];
        const scale = () => Math.min(canvas.width, canvas.height) / (2 * data.world.size * 1.08);

        function xy(n, e) {
            const k = scale();
            return [canvas.width / 2 + e * k, canvas.height / 2 - n * k];
        }

        function done(t) {
            const out = {reported: new Set(), finished: new Set(), taken: new Set()};
            data.events.forEach(v => {
                if (v.t > t) return;
                let m = /^Reports (.+)$/.exec(v.text); if (m) out.reported.add(m[1]);
                m = /^Finishes (.+)$/.exec(v.text); if (m) { out.finished.add(m[1]); out.taken.delete(m[1]); }
                m = /^Takes (.+)$/.exec(v.text); if (m) out.taken.add(m[1]);
                m = /^Leaves (.+)$/.exec(v.text); if (m) out.taken.delete(m[1]);
            });
            return out;
        }

        function arrowhead(x, y, a, size, fill, edge) {
            pen.save();
            pen.translate(x, y);
            pen.rotate(a);
            pen.scale(size, size);
            pen.fillStyle = fill;
            pen.strokeStyle = edge;
            pen.lineWidth = 2.5 / size;
            pen.beginPath(); pen.moveTo(16, 0); pen.lineTo(-11, -11); pen.lineTo(-5, 0); pen.lineTo(-11, 11); pen.closePath(); pen.fill(); pen.stroke();
            pen.restore();
        }

        function paint() {
            const W = canvas.width, H = canvas.height;
            pen.fillStyle = "#eef3ea";
            pen.fillRect(0, 0, W, H);
            if (!data) {
                pen.fillStyle = "#56657f";
                pen.font = "18px Segoe UI, system-ui, sans-serif";
                pen.textAlign = "center";
                pen.fillText(note || "Add blocks to see them tried", W / 2, H / 2);
                ["wp-time", "wp-rules", "wp-score", "wp-doing", "wp-key"].forEach(c => { q("." + c).textContent = ""; });
                q(".wp-battery i").style.width = "0";
                q(".wp-follow").hidden = true;
                return;
            }
            // Rings every 100 m
            pen.strokeStyle = "#d4dccd";
            pen.lineWidth = 1;
            const [cx, cy] = xy(0, 0);
            for (let r = 100; r <= data.world.size; r += 100) { const [x] = xy(0, r); pen.beginPath(); pen.arc(cx, cy, x - cx, 0, 7); pen.stroke(); }
            const big = W > 500, fs = big ? 15 : 14;
            pen.font = fs + "px Segoe UI, system-ui, sans-serif";
            pen.textAlign = "left";
            const t = data.frames[at].t, state = done(t), ds = frame(at);
            places.forEach(p => {
                const [x, y] = xy(p.north, p.east);
                pen.fillStyle = "#3b6db3";
                pen.beginPath(); pen.moveTo(x, y - 10); pen.lineTo(x + 8, y); pen.lineTo(x, y + 10); pen.lineTo(x - 8, y); pen.fill();
                pen.fillText(p.name, x + 11, y + 6);
            });
            data.world.tasks.forEach(k => {
                const [x, y] = xy(k.n, k.e), fin = state.finished.has(k.id);
                pen.fillStyle = fin ? "#a9b3a2" : state.taken.has(k.id) ? "#e07b00" : "#f0a030";
                pen.fillRect(x - 9, y - 9, 18, 18);
                pen.fillStyle = "#fff";
                if (fin) pen.fillText("✓", x - 7, y + 7);
            });
            data.world.finds.forEach(c => {
                const [x, y] = xy(c.n, c.e), rep = state.reported.has(c.id);
                pen.fillStyle = rep ? "#a9b3a2" : "#d23a3a";
                pen.beginPath(); pen.arc(x, y, 8, 0, 7); pen.fill();
                if (rep) { pen.strokeStyle = "#2e7d32"; pen.lineWidth = 3; pen.beginPath(); pen.arc(x, y, 13, 0, 7); pen.stroke(); }
            });
            pen.fillStyle = "#17262f";
            pen.fillRect(cx - 11, cy - 11, 22, 22);
            pen.fillStyle = "#fff";
            pen.font = "bold 15px Segoe UI, system-ui, sans-serif";
            pen.textAlign = "center";
            pen.fillText("H", cx, cy + 5);
            // Each drone: a trail, then the drone pointing the way it goes. The followed one last, on top, larger, with a longer trail
            const order = ds.map((d, i) => i).filter(i => i !== follow).concat([follow]);
            order.forEach(i => {
                const mine = i === follow, back = Math.round((mine ? 30 : 10) / data.step), from = Math.max(0, at - back);
                pen.strokeStyle = mine ? "rgba(23, 38, 47, .5)" : "rgba(23, 38, 47, .18)";
                pen.lineWidth = mine ? 3 : 2;
                pen.beginPath();
                for (let j = from; j <= at; j++) { const d = frame(j)[i], [x, y] = xy(d[0], d[1]); j === from ? pen.moveTo(x, y) : pen.lineTo(x, y); }
                pen.stroke();
                const d = ds[i], p = frame(Math.max(0, at - 2))[i], [x, y] = xy(d[0], d[1]);
                let a = Math.atan2(-(d[0] - p[0]), d[1] - p[1]);
                if (d[0] === p[0] && d[1] === p[1]) a = headings[i] === undefined ? -Math.PI / 2 : headings[i];
                headings[i] = a;
                if (mine) { pen.strokeStyle = "#17262f"; pen.lineWidth = 2; pen.beginPath(); pen.arc(x, y, 20, 0, 7); pen.stroke(); }
                arrowhead(x, y, a, mine ? 1 : ds.length > 8 ? 0.6 : 0.75, colour(i), "#17262f");
                if (mine || big) {
                    pen.font = (mine ? "600 " : "") + (fs - 1) + "px Segoe UI, system-ui, sans-serif";
                    pen.textAlign = "left";
                    pen.fillStyle = "#17262f";
                    pen.fillText(data.drones[i].id, x + 14, y - 12);
                }
            });

            q(".wp-time").textContent = clock(t) + " of " + clock(data.frames[data.frames.length - 1].t);
            const f = ds[follow];
            q(".wp-doing").textContent = data.drones[follow].id + ": " + f[5];
            const bi = q(".wp-battery i");
            bi.style.width = f[2] + "%";
            bi.style.background = f[2] < 25 ? "#d23a3a" : f[2] < 50 ? "#f0a030" : "#2e7d32";
            q(".wp-battery").title = "Battery " + Math.round(f[2]) + " %";
            q(".wp-scrub").value = at;
            const ol = q(".wp-events");
            const seen = data.events.filter(v => v.t <= t).slice(-(big ? 8 : 3)).reverse();
            const text = seen.map(v => v.t + v.who + v.text).join("|");
            if (ol.dataset.text !== text) {
                ol.dataset.text = text;
                ol.textContent = "";
                seen.forEach(v => {
                    const li = document.createElement("li"), tm = document.createElement("time"), who = document.createElement("b");
                    tm.textContent = clock(v.t);
                    who.textContent = v.who + " ";
                    li.append(tm, who, document.createTextNode(v.text));
                    ol.appendChild(li);
                });
            }
            if (onFrame) onFrame({r: f[3], k: f[4], behaviour: data.drones[follow].behaviour});
        }

        /** How the whole try went: time on each rule for the followed drone's group, and what the team made of it. */
        function summary() {
            const count = {}, b = data.drones[follow].behaviour, mine = data.drones.map((d, i) => d.behaviour === b ? i : -1).filter(i => i >= 0);
            let n = 0;
            data.frames.forEach(f => mine.forEach(i => { const k = f.d[i][3] || "-"; count[k] = (count[k] || 0) + 1; n++; }));
            const bar = q(".wp-rules");
            bar.textContent = "";
            Object.keys(count).sort((a, z) => a === "-" ? 1 : z === "-" ? -1 : Number(a.slice(1)) - Number(z.slice(1))).forEach(k => {
                const s = document.createElement("span"), pc = Math.round(100 * count[k] / n);
                s.style.flex = String(count[k]);
                s.className = k === "-" ? "wp-r-none" : "wp-r" + (Number(k.slice(1)) - 1) % 5;
                s.textContent = pc >= 12 ? (k === "-" ? "waiting" : "Rule " + k.slice(1)) : "";
                s.title = (k === "-" ? "Waiting, between rules" : "Rule " + k.slice(1)) + ": " + pc + " % of the time";
                bar.appendChild(s);
            });
            bar.setAttribute("aria-label", "Time on each rule, for " + (mine.length > 1 ? "the " + mine.length + " drones of " + data.drones[follow].group : data.drones[follow].id));
            const reports = data.events.filter(v => v.text.startsWith("Reports ")).length, tasks = data.events.filter(v => v.text.startsWith("Finishes ")).length;
            const asks = data.events.filter(v => v.text.startsWith("Asks ") || v.text.startsWith("Tells ") && !v.text.startsWith("Tells the drones")).length;
            const low = Math.min(...data.frames.map(f => Math.min(...f.d.map(d => d[2]))));
            q(".wp-score").textContent = "In 3 minutes, " + (data.drones.length > 1 ? data.drones.length + " drones: " : "") + reports + " of " + data.world.finds.length + " casualties reported, " + tasks + " of " + data.world.tasks.length + " tasks done"
                + (asks ? ", " + asks + " question" + (asks > 1 ? "s" : "") + " to people" : "") + "; battery as low as " + Math.round(low) + " %."
                + (data.skipped && data.skipped.length ? " Not tried here: " + data.skipped.join(", ") + "." : "");
        }

        /** The key under the picture: one colour for each group. */
        function key() {
            const k = q(".wp-key");
            k.textContent = "";
            groups.forEach((g, i) => {
                const n = data.drones.filter(d => d.group === g).length, s = document.createElement("span"), dot = document.createElement("i");
                dot.style.background = GROUP[i % GROUP.length];
                s.append(dot, document.createTextNode((g || "Drone") + (n > 1 ? " ×" + n : "")));
                k.appendChild(s);
            });
            const more = document.createElement("span");
            more.className = "wp-muted";
            more.textContent = "H home · red: possible casualty · orange: task · rings 100 m";
            k.appendChild(more);
        }

        function tick(now) {
            if (data && playing && last) {
                const steps = (now - last) / 1000 * SPEEDS[speed] / data.step;
                api.carry = (api.carry || 0) + steps;
                const whole = Math.floor(api.carry);
                if (whole) { api.carry -= whole; at = (at + whole) % data.frames.length; paint(); }
            }
            last = now;
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);

        const api = {
            /** A new try; it goes on from the same moment, following the same drone if it is still there. */
            show(d, plannedPlaces) {
                // What each drone is doing is sent only when it changes
                d.drones.forEach((x, i) => { let was = ""; d.frames.forEach(f => { if (f.d[i][5] === null) f.d[i][5] = was; else was = f.d[i][5]; }); });
                data = d;
                places = plannedPlaces || [];
                note = "";
                groups = [...new Set(d.drones.map(x => x.group))];
                const again = d.drones.findIndex(x => x.id === chosen);
                follow = again >= 0 ? again : 0;
                if (at >= d.frames.length) at = 0;
                q(".wp-scrub").max = d.frames.length - 1;
                pick.textContent = "";
                d.drones.forEach((x, i) => { const o = document.createElement("option"); o.value = String(i); o.textContent = x.id + (x.group && x.group !== x.id ? " (" + x.group + ")" : ""); pick.appendChild(o); });
                pick.value = String(follow);
                q(".wp-follow").hidden = d.drones.length < 2;
                key();
                summary();
                paint();
            },
            /** Nothing to try, and why. */
            empty(why) {
                data = null;
                note = why;
                if (onFrame) onFrame(null);
                paint();
            },
            /** Follows the first drone of this behaviour, when the page turns to it. */
            look(behaviour) {
                chosen = null;
                if (!data) return;
                const i = data.drones.findIndex(x => x.behaviour === behaviour);
                if (i >= 0) { follow = i; pick.value = String(i); summary(); paint(); }
            },
            seed: () => seed,
            again: null
        };
        paint();
        return api;
    }

    return {create};
})();
