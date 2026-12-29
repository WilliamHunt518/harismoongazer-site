/**
 * The try in the corner of Witsmith's page: a pretend drone acts out the behaviour being built, in a small world of its own
 * (POST /witsmith/preview). It plays in a loop and starts again whenever the blocks change, from the same moment.
 */
window.WitsmithPreview = (function () {
    "use strict";
    const SPEEDS = [2, 4, 8];

    function create(box, onFrame) {
        box.innerHTML = '<div class="wp-head"><b>Try it</b><span class="wp-time" aria-live="off"></span>' +
            '<button type="button" class="wp-play" aria-label="Pause">❚❚</button>' +
            '<button type="button" class="wp-speed" title="How fast it plays">×4</button>' +
            '<button type="button" class="wp-new" title="Casualties and tasks in other places">New world</button></div>' +
            '<canvas width="440" height="330" aria-label="A pretend drone trying the behaviour"></canvas>' +
            '<div class="wp-bar"><span class="wp-battery"><i></i></span><span class="wp-doing"></span></div>' +
            '<input type="range" class="wp-scrub" min="0" max="0" value="0" aria-label="Moment of the try">' +
            '<ol class="wp-events"></ol>' +
            '<div class="wp-sum"><div class="wp-rules" aria-label="Time on each rule"></div><p class="wp-score"></p></div>';
        const q = s => box.querySelector(s), canvas = q("canvas"), pen = canvas.getContext("2d");
        let data = null, at = 0, playing = true, speed = 1, seed = 1, last = 0, note = "", places = [];

        q(".wp-play").onclick = () => { playing = !playing; q(".wp-play").textContent = playing ? "❚❚" : "▶"; q(".wp-play").setAttribute("aria-label", playing ? "Pause" : "Play"); };
        q(".wp-speed").onclick = () => { speed = (speed + 1) % SPEEDS.length; q(".wp-speed").textContent = "×" + SPEEDS[speed]; };
        q(".wp-new").onclick = () => { seed++; if (api.again) api.again(); };
        q(".wp-scrub").oninput = e => { at = Number(e.target.value); paint(); };

        const clock = s => Math.floor(s / 60) + ":" + ("0" + Math.floor(s % 60)).slice(-2);

        function xy(n, e) {
            const size = data.world.size * 1.08, k = Math.min(canvas.width, canvas.height) / (2 * size);
            return [canvas.width / 2 + e * k, canvas.height / 2 - n * k];
        }

        function done(t) {
            const out = {reported: new Set(), finished: new Set(), taken: null};
            data.events.forEach(v => {
                if (v.t > t) return;
                let m = /^Reports (.+)$/.exec(v.text); if (m) out.reported.add(m[1]);
                m = /^Finishes (.+)$/.exec(v.text); if (m) { out.finished.add(m[1]); out.taken = null; }
                m = /^Takes (.+)$/.exec(v.text); if (m) out.taken = m[1];
                m = /^Leaves (.+)$/.exec(v.text); if (m) out.taken = null;
            });
            return out;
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
                q(".wp-time").textContent = "";
                q(".wp-rules").textContent = "";
                q(".wp-score").textContent = "";
                q(".wp-doing").textContent = "";
                q(".wp-battery i").style.width = "0";
                return;
            }
            // Rings every 100 m
            pen.strokeStyle = "#d4dccd";
            pen.lineWidth = 1;
            const [cx, cy] = xy(0, 0);
            for (let r = 100; r <= data.world.size; r += 100) { const [x] = xy(0, r); pen.beginPath(); pen.arc(cx, cy, x - cx, 0, 7); pen.stroke(); }
            pen.font = "14px Segoe UI, system-ui, sans-serif";
            pen.textAlign = "left";
            pen.fillStyle = "#7d8a75";
            pen.fillText("H home · red: possible casualty · orange: task · rings 100 m apart", 10, H - 10);
            const f = data.frames[at], state = done(f.t);
            // Places of the plan
            places.forEach(p => {
                const [x, y] = xy(p.north, p.east);
                pen.fillStyle = "#3b6db3";
                pen.beginPath(); pen.moveTo(x, y - 10); pen.lineTo(x + 8, y); pen.lineTo(x, y + 10); pen.lineTo(x - 8, y); pen.fill();
                pen.fillText(p.name, x + 11, y + 6);
            });
            data.world.tasks.forEach(t => {
                const [x, y] = xy(t.n, t.e), fin = state.finished.has(t.id);
                pen.fillStyle = fin ? "#a9b3a2" : state.taken === t.id ? "#e07b00" : "#f0a030";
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
            // Home
            pen.fillStyle = "#17262f";
            pen.fillRect(cx - 11, cy - 11, 22, 22);
            pen.fillStyle = "#fff";
            pen.font = "bold 15px Segoe UI, system-ui, sans-serif";
            pen.textAlign = "center";
            pen.fillText("H", cx, cy + 5);
            // The last half minute of its path
            pen.strokeStyle = "rgba(23, 38, 47, .45)";
            pen.lineWidth = 3;
            pen.beginPath();
            for (let i = Math.max(0, at - Math.round(30 / data.step)); i <= at; i++) { const [x, y] = xy(data.frames[i].n, data.frames[i].e); i === Math.max(0, at - Math.round(30 / data.step)) ? pen.moveTo(x, y) : pen.lineTo(x, y); }
            pen.stroke();
            // The drone, pointing the way it goes
            const prev = data.frames[Math.max(0, at - 2)], [x, y] = xy(f.n, f.e);
            let a = Math.atan2(-(f.n - prev.n), f.e - prev.e);
            if (f.n === prev.n && f.e === prev.e) a = api.heading || -Math.PI / 2;
            api.heading = a;
            pen.save();
            pen.translate(x, y);
            pen.rotate(a);
            pen.fillStyle = "#ffb300";
            pen.strokeStyle = "#17262f";
            pen.lineWidth = 2.5;
            pen.beginPath(); pen.moveTo(16, 0); pen.lineTo(-11, -11); pen.lineTo(-5, 0); pen.lineTo(-11, 11); pen.closePath(); pen.fill(); pen.stroke();
            pen.restore();

            q(".wp-time").textContent = clock(f.t) + " of " + clock(data.frames[data.frames.length - 1].t);
            q(".wp-doing").textContent = f.d;
            const bi = q(".wp-battery i");
            bi.style.width = f.b + "%";
            bi.style.background = f.b < 25 ? "#d23a3a" : f.b < 50 ? "#f0a030" : "#2e7d32";
            q(".wp-battery").title = "Battery " + Math.round(f.b) + " %";
            q(".wp-scrub").value = at;
            const ol = q(".wp-events");
            const seen = data.events.filter(v => v.t <= f.t).slice(-3).reverse();
            const text = seen.map(v => clock(v.t) + " " + v.text).join("|");
            if (ol.dataset.text !== text) {
                ol.dataset.text = text;
                ol.textContent = "";
                seen.forEach(v => { const li = document.createElement("li"); li.textContent = v.text; const t = document.createElement("time"); t.textContent = clock(v.t); li.prepend(t); ol.appendChild(li); });
            }
            if (onFrame) onFrame(f);
        }

        /** How the whole try went: time on each rule, and what came of it. */
        function summary() {
            const count = {}, n = data.frames.length;
            data.frames.forEach(f => { const k = f.r || "-"; count[k] = (count[k] || 0) + 1; });
            const bar = q(".wp-rules");
            bar.textContent = "";
            Object.keys(count).sort((a, b) => a === "-" ? 1 : b === "-" ? -1 : Number(a.slice(1)) - Number(b.slice(1))).forEach((k, i) => {
                const s = document.createElement("span"), pc = Math.round(100 * count[k] / n);
                s.style.flex = String(count[k]);
                s.className = k === "-" ? "wp-r-none" : "wp-r" + (Number(k.slice(1)) - 1) % 5;
                s.textContent = pc >= 12 ? (k === "-" ? "waiting" : "Rule " + k.slice(1)) : "";
                s.title = (k === "-" ? "Waiting, between rules" : "Rule " + k.slice(1)) + ": " + pc + " % of the time";
                bar.appendChild(s);
            });
            const reports = data.events.filter(v => v.text.startsWith("Reports ")).length, tasks = data.events.filter(v => v.text.startsWith("Finishes ")).length;
            const asks = data.events.filter(v => v.text.startsWith("Asks ") || v.text.startsWith("Tells ")).length, low = Math.min(...data.frames.map(f => f.b));
            q(".wp-score").textContent = "In 3 minutes: " + reports + " of " + data.world.finds.length + " casualties reported, " + tasks + " of " + data.world.tasks.length + " tasks done"
                + (asks ? ", " + asks + " question" + (asks > 1 ? "s" : "") + " to people" : "") + "; battery as low as " + Math.round(low) + " %.";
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
            /** A new try; it goes on from the same moment. */
            show(d, plannedPlaces) {
                data = d;
                places = plannedPlaces || [];
                note = "";
                if (at >= d.frames.length) at = 0;
                q(".wp-scrub").max = d.frames.length - 1;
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
            seed: () => seed,
            again: null
        };
        paint();
        return api;
    }

    return {create};
})();
