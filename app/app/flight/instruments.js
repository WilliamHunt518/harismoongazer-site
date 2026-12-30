_.provide("App.FlightInstruments");

/*
 * The instrument cluster in the corner of every hand-flying view (docs/hand-flight.md, "Instruments"): an artificial horizon,
 * a compass with north and the way the aircraft really goes, speed and height with how fast they change, and a small model of
 * the aircraft as seen from a fixed place south of it and above, turned as it is turned. All from what HARIS answers the
 * sticks with, so it shows what the pilot's own aircraft reports, as a real ground station would: no camera from outside.
 *
 *   var gauges = new App.FlightInstruments(canvas);
 *   gauges.update(answer);                      // each answer to /flight/stick
 *   gauges.draw(heading, seconds);              // each frame, with the heading as drawn
 */
App.FlightInstruments = function (canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.roll = 0;          // degrees, right wing down
    this.pitch = 0;         // degrees, nose up
    this.vn = 0; this.ve = 0; this.vu = 0;
    this.speed = 0; this.height = 0;
    this.trend = 0;         // m/s each second the speed changes
    this.kind = "drone";
};

App.FlightInstruments.GREEN = "#7dff9a";
App.FlightInstruments.DIM = "rgba(125, 255, 154, .45)";
App.FlightInstruments.AMBER = "#ffbf3c";

App.FlightInstruments.prototype = {
    /** What HARIS says now. A drone's lean is worked out from how its velocity changes; a fixed wing's bank is told. */
    update: function (r) {
        var now = performance.now() / 1000, dt = this.at ? Math.max(0.05, now - this.at) : 0, speedNow = Math.hypot(r.north, r.east);
        var wing = r.wing || r.aircraft === "jet" || r.aircraft === "plane";
        this.kind = r.aircraft === "jet" || r.aircraft === "plane" ? "jet" : r.wing ? "wing" : r.aircraft === "helicopter" ? "helicopter" : r.aircraft === "boat" || r.aircraft === "vehicle" ? "ground" : "drone";
        var climb = r.climb || 0, h = r.heading * Math.PI / 180;
        if (wing) {
            this.wantRoll = r.bank || 0;
            this.wantPitch = Math.atan2(climb, Math.max(1, speedNow)) * 180 / Math.PI;
        } else if (dt && this.kind !== "ground") {
            // A multirotor leans into how it speeds up: forwards to speed up, back to brake, sideways to slide
            var an = (r.north - this.vn) / dt, ae = (r.east - this.ve) / dt;
            var forward = an * Math.cos(h) + ae * Math.sin(h), right = -an * Math.sin(h) + ae * Math.cos(h);
            // and holds a little lean against the air at speed
            var along = r.north * Math.cos(h) + r.east * Math.sin(h);
            this.wantPitch = Math.max(-35, Math.min(35, -Math.atan2(forward, 9.81) * 180 / Math.PI - along * 0.8));
            this.wantRoll = Math.max(-35, Math.min(35, Math.atan2(right, 9.81) * 180 / Math.PI));
        } else if (this.kind === "ground") { this.wantRoll = 0; this.wantPitch = 0; }
        if (dt) this.trend += ((speedNow - this.speed) / dt - this.trend) * 0.4;
        this.vn = r.north; this.ve = r.east; this.vu = climb;
        this.speed = speedNow; this.height = r.height;
        this.battery = r.battery;
        this.at = now;
    },

    /** @param heading degrees, as the page draws it (it glides between answers) */
    draw: function (heading, dt) {
        var c = this.canvas, k = Math.min(window.devicePixelRatio || 1, 2), w = c.clientWidth, hgt = c.clientHeight;
        if (!w || !hgt) return;
        if (c.width !== Math.round(w * k) || c.height !== Math.round(hgt * k)) { c.width = Math.round(w * k); c.height = Math.round(hgt * k); }
        var g = this.ctx, ease = 1 - Math.exp(-(dt || 0.016) * 6);
        this.roll += ((this.wantRoll || 0) - this.roll) * ease;
        this.pitch += ((this.wantPitch || 0) - this.pitch) * ease;
        g.setTransform(k, 0, 0, k, 0, 0);
        g.clearRect(0, 0, w, hgt);
        var size = Math.min(hgt - 8, (w - 140) / 3), y = hgt / 2;
        this.horizon(g, 4 + size / 2, y, size / 2);
        this.tape(g, 10 + size, 4, 52, hgt - 8, this.speed, this.trend, "SPD", "m/s", 10);
        this.compass(g, 70 + size * 1.5, y, size / 2, heading);
        this.tape(g, 76 + size * 2, 4, 52, hgt - 8, this.height, this.vu, "ALT", "m", 20);
        this.model(g, 136 + size * 2.5, y, size / 2, heading);
    },

    /** Sky above, ground below, turned by the roll and moved by the pitch; the aircraft is the fixed yellow mark. */
    horizon: function (g, x, y, r) {
        var F = App.FlightInstruments;
        g.save();
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.clip();
        g.translate(x, y);
        g.rotate(-this.roll * Math.PI / 180);
        var per = r / 30, off = this.pitch * per;       // 30 degrees of pitch from the middle to the edge
        g.fillStyle = "#1d5f8a"; g.fillRect(-2 * r, -2 * r + off, 4 * r, 2 * r);
        g.fillStyle = "#5b4325"; g.fillRect(-2 * r, off, 4 * r, 2 * r);
        g.strokeStyle = "#fff"; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(-2 * r, off); g.lineTo(2 * r, off); g.stroke();
        g.lineWidth = 1; g.fillStyle = "#fff"; g.font = "9px sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
        for (var p = -20; p <= 20; p += 10) {
            if (!p) continue;
            var py = off - p * per, half = r * (p % 20 ? 0.18 : 0.3);
            g.beginPath(); g.moveTo(-half, py); g.lineTo(half, py); g.stroke();
            g.fillText(Math.abs(p), half + 3, py);
        }
        g.restore();
        // The bank scale on the rim, and the pointer that turns with the roll
        g.save();
        g.translate(x, y);
        g.strokeStyle = F.GREEN; g.lineWidth = 1.2;
        [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60].forEach(function (b) {
            var a = (b - 90) * Math.PI / 180, inner = r * (b % 30 ? 0.9 : 0.84);
            g.beginPath(); g.moveTo(Math.cos(a) * inner, Math.sin(a) * inner); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); g.stroke();
        });
        g.rotate(-this.roll * Math.PI / 180);
        g.fillStyle = F.GREEN;
        g.beginPath(); g.moveTo(0, -r * 0.82); g.lineTo(-5, -r * 0.68); g.lineTo(5, -r * 0.68); g.closePath(); g.fill();
        g.restore();
        // The aircraft: wings and a dot
        g.strokeStyle = "#ffd23c"; g.lineWidth = 3;
        g.beginPath(); g.moveTo(x - r * 0.55, y); g.lineTo(x - r * 0.18, y); g.lineTo(x - r * 0.1, y + 6); g.moveTo(x + r * 0.55, y); g.lineTo(x + r * 0.18, y); g.lineTo(x + r * 0.1, y + 6); g.stroke();
        g.fillStyle = "#ffd23c"; g.fillRect(x - 2, y - 2, 4, 4);
        g.strokeStyle = "rgba(255,255,255,.25)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
        this.label(g, x - r, y + r - 2, Math.abs(Math.round(this.roll)) + "° " + (Math.round(this.roll) > 0 ? "R" : Math.round(this.roll) < 0 ? "L" : ""));
    },

    /** A rose that turns so that the nose is always at the top: north in amber, and a diamond for the way it really goes over the ground. */
    compass: function (g, x, y, r, heading) {
        var F = App.FlightInstruments, h = heading * Math.PI / 180;
        g.save();
        g.translate(x, y);
        g.fillStyle = "rgba(0, 12, 6, .55)"; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
        g.rotate(-h);
        g.strokeStyle = F.GREEN; g.fillStyle = F.GREEN; g.lineWidth = 1; g.textAlign = "center"; g.textBaseline = "middle";
        for (var d = 0; d < 360; d += 10) {
            var a = d * Math.PI / 180, inner = r * (d % 30 ? 0.9 : 0.8);
            g.beginPath(); g.moveTo(Math.sin(a) * inner, -Math.cos(a) * inner); g.lineTo(Math.sin(a) * r, -Math.cos(a) * r); g.stroke();
        }
        ["N", "E", "S", "W"].forEach(function (n, i) {
            var a = i * Math.PI / 2;
            g.save(); g.translate(Math.sin(a) * r * 0.62, -Math.cos(a) * r * 0.62); g.rotate(a);
            g.font = (n === "N" ? "bold 15px" : "11px") + " sans-serif"; g.fillStyle = n === "N" ? F.AMBER : F.GREEN;
            g.fillText(n, 0, 0); g.restore();
        });
        // North's pointer
        g.fillStyle = F.AMBER; g.beginPath(); g.moveTo(0, -r); g.lineTo(-5, -r + 9); g.lineTo(5, -r + 9); g.closePath(); g.fill();
        // The track: where it really goes, which differs from where the nose points in a crosswind or a slide
        if (this.speed > 1) {
            var t = Math.atan2(this.ve, this.vn);
            g.save(); g.rotate(t);
            g.strokeStyle = "#5ad1ff"; g.lineWidth = 2; g.setLineDash([4, 3]);
            g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -r * 0.78); g.stroke(); g.setLineDash([]);
            g.fillStyle = "#5ad1ff"; g.beginPath(); g.moveTo(0, -r * 0.86); g.lineTo(-4, -r * 0.78); g.lineTo(0, -r * 0.7); g.lineTo(4, -r * 0.78); g.closePath(); g.fill();
            g.restore();
        }
        g.restore();
        // The nose, fixed at the top
        g.strokeStyle = "#ffd23c"; g.lineWidth = 2.5;
        g.beginPath(); g.moveTo(x, y - r * 0.55); g.lineTo(x, y + r * 0.3); g.moveTo(x - r * 0.3, y - r * 0.05); g.lineTo(x + r * 0.3, y - r * 0.05); g.moveTo(x - r * 0.12, y + r * 0.3); g.lineTo(x + r * 0.12, y + r * 0.3); g.stroke();
        var hdg = ((Math.round(heading) % 360) + 360) % 360;
        g.fillStyle = "rgba(0, 12, 6, .85)"; g.fillRect(x - 22, y - r - 1, 44, 16);
        g.strokeStyle = F.GREEN; g.lineWidth = 1; g.strokeRect(x - 22, y - r - 1, 44, 16);
        g.fillStyle = F.GREEN; g.font = "bold 12px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(("00" + hdg).slice(-3) + "°", x, y - r + 7);
    },

    /** A short moving tape with the figure in a box, and an arrow for how fast it changes. */
    tape: function (g, x, y, w, h, value, change, name, unit, step) {
        var F = App.FlightInstruments, mid = y + h / 2, per = h / (step * 4);
        g.save();
        g.fillStyle = "rgba(0, 12, 6, .55)"; g.fillRect(x, y, w, h);
        g.beginPath(); g.rect(x, y, w, h); g.clip();
        g.strokeStyle = F.DIM; g.fillStyle = F.DIM; g.font = "10px sans-serif"; g.textAlign = "right"; g.textBaseline = "middle"; g.lineWidth = 1;
        var first = Math.floor((value - step * 2.5) / (step / 2)) * (step / 2);
        for (var v = first; v <= value + step * 2.5; v += step / 2) {
            var ty = mid - (v - value) * per, big = Math.abs(v / step - Math.round(v / step)) < 1e-6;
            g.beginPath(); g.moveTo(x, ty); g.lineTo(x + (big ? 9 : 5), ty); g.stroke();
            if (big && Math.abs(ty - mid) > 10) g.fillText(Math.round(v), x + w - 4, ty);
        }
        // How fast it changes: an arrow up or down from the box, as long as it will have changed in 5 s
        if (Math.abs(change) > 0.05) {
            var to = Math.max(y + 2, Math.min(y + h - 2, mid - change * 5 * per));
            g.strokeStyle = "#5ad1ff"; g.lineWidth = 3;
            g.beginPath(); g.moveTo(x + 3, mid); g.lineTo(x + 3, to); g.stroke();
        }
        g.restore();
        g.fillStyle = "rgba(0, 12, 6, .92)"; g.fillRect(x - 2, mid - 10, w + 4, 20);
        g.strokeStyle = F.GREEN; g.lineWidth = 1.2; g.strokeRect(x - 2, mid - 10, w + 4, 20);
        g.fillStyle = F.GREEN; g.font = "bold 13px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(value >= 100 ? Math.round(value) : value.toFixed(1), x + w / 2, mid);
        this.label(g, x, y + 1, name);
        g.font = "10px sans-serif";
        this.label(g, x + w - g.measureText(unit).width - 4, y + h - 12, unit);
        if (Math.abs(change) > 0.05) this.label(g, x, mid + 12, (change > 0 ? "+" : "") + change.toFixed(1) + (name === "ALT" ? " m/s" : ""));
    },

    label: function (g, x, y, text) {
        g.font = "10px sans-serif"; g.textAlign = "left"; g.textBaseline = "top"; g.fillStyle = App.FlightInstruments.GREEN;
        g.fillText(text, x + 2, y);
    },

    /**
     * The aircraft as a small wire model, seen from a fixed place to the south and above, on a ground grid with north marked:
     * its heading, pitch and roll at a glance, the way a 3D model on a ground station shows it.
     */
    model: function (g, x, y, r, heading) {
        var F = App.FlightInstruments, h = heading * Math.PI / 180, p = this.pitch * Math.PI / 180, b = this.roll * Math.PI / 180, view = 25 * Math.PI / 180;
        g.save();
        g.fillStyle = "rgba(0, 12, 6, .55)"; g.fillRect(x - r, y - r, 2 * r, 2 * r);
        g.beginPath(); g.rect(x - r, y - r, 2 * r, 2 * r); g.clip();
        // World: x east, y north, z up. Seen from the south, looking north and down
        var scale = r * 0.5, cy = y + r * 0.05;
        var screen = function (q) {
            // Further north is further away, and higher up is nearer the eye above; nearer the viewer is lower on the screen
            var depth = q[1] * Math.cos(view) - q[2] * Math.sin(view), up = q[2] * Math.cos(view) + q[1] * Math.sin(view), s = scale * 3 / (3 + depth);
            return [x + q[0] * s, cy - up * s, depth];
        };
        // The aircraft's own axes, as forward, right, up, turned by roll, then pitch, then heading
        var body = function (f, rt, u) {
            var r1 = rt * Math.cos(b) + u * Math.sin(b), u1 = -rt * Math.sin(b) + u * Math.cos(b);      // roll, right wing down when b > 0
            var f2 = f * Math.cos(p) - u1 * Math.sin(p), u2 = f * Math.sin(p) + u1 * Math.cos(p);         // pitch, nose up
            return [f2 * Math.sin(h) + r1 * Math.cos(h), f2 * Math.cos(h) - r1 * Math.sin(h), u2];  // heading clockwise from north
        };
        // Ground grid and north
        g.strokeStyle = "rgba(125, 255, 154, .18)"; g.lineWidth = 1;
        for (var i = -2; i <= 2; i++) {
            var a1 = screen([i * 0.5, -1.2, -0.9]), a2 = screen([i * 0.5, 1.2, -0.9]), b1 = screen([-1.2, i * 0.5, -0.9]), b2 = screen([1.2, i * 0.5, -0.9]);
            g.beginPath(); g.moveTo(a1[0], a1[1]); g.lineTo(a2[0], a2[1]); g.moveTo(b1[0], b1[1]); g.lineTo(b2[0], b2[1]); g.stroke();
        }
        var n = screen([0, 1.05, -0.9]);
        g.fillStyle = F.AMBER; g.font = "bold 11px sans-serif"; g.textAlign = "center"; g.textBaseline = "bottom"; g.fillText("N", n[0], n[1]);
        // Its shadow on the ground, straight below, then the aircraft
        var lines = this.shape(), self = this;
        g.strokeStyle = "rgba(0, 0, 0, .55)"; g.lineWidth = 2;
        lines.forEach(function (l) {
            var s1 = body.apply(null, l[0]), s2 = body.apply(null, l[1]), q1 = screen([s1[0], s1[1], -0.9]), q2 = screen([s2[0], s2[1], -0.9]);
            g.beginPath(); g.moveTo(q1[0], q1[1]); g.lineTo(q2[0], q2[1]); g.stroke();
        });
        lines.map(function (l) { var q1 = screen(body.apply(null, l[0])), q2 = screen(body.apply(null, l[1])); return {q1: q1, q2: q2, depth: (q1[2] + q2[2]) / 2, kind: l[2]}; })
            .sort(function (m, o) { return o.depth - m.depth; })
            .forEach(function (s) {
                g.strokeStyle = s.kind === "nose" ? "#ffd23c" : s.kind === "right" ? "#ff6b6b" : s.kind === "left" ? "#7dff9a" : "#e8f1f6";
                g.lineWidth = s.kind === "rotor" ? 1.2 : 2.4;
                g.beginPath(); g.moveTo(s.q1[0], s.q1[1]); g.lineTo(s.q2[0], s.q2[1]); g.stroke();
            });
        g.restore();
        self.label(g, x - r, y - r + 1, "ATTITUDE");
    },

    /** Lines of the model in its own axes (forward, right, up), each with what it is: wing tips in navigation-light colours. */
    shape: function () {
        if (this.shapes && this.shapes[this.kind]) return this.shapes[this.kind];
        var L = [];
        if (this.kind === "jet" || this.kind === "wing") {
            var jet = this.kind === "jet";
            L.push([[0.95, 0, 0], [-0.8, 0, 0], "body"], [[0.95, 0, 0], [0.45, 0, 0], "nose"]);
            L.push([[jet ? 0.15 : 0.1, 0, 0], [jet ? -0.35 : 0.05, -0.85, 0], "left"], [[jet ? 0.15 : 0.1, 0, 0], [jet ? -0.35 : 0.05, 0.85, 0], "right"]);
            L.push([[jet ? -0.35 : 0.05, -0.85, 0], [jet ? -0.5 : -0.1, -0.85, 0], "left"], [[jet ? -0.35 : 0.05, 0.85, 0], [jet ? -0.5 : -0.1, 0.85, 0], "right"]);
            L.push([[jet ? -0.5 : -0.1, -0.85, 0], [-0.3, 0, 0], "body"], [[jet ? -0.5 : -0.1, 0.85, 0], [-0.3, 0, 0], "body"]);
            L.push([[-0.6, 0, 0], [-0.85, -0.3, 0], "body"], [[-0.6, 0, 0], [-0.85, 0.3, 0], "body"], [[-0.6, 0, 0], [-0.85, 0, 0.35], "body"]);
        } else if (this.kind === "ground") {
            L.push([[0.6, -0.35, 0], [0.6, 0.35, 0], "nose"], [[0.6, 0.35, 0], [-0.6, 0.35, 0], "right"], [[-0.6, 0.35, 0], [-0.6, -0.35, 0], "body"], [[-0.6, -0.35, 0], [0.6, -0.35, 0], "left"]);
            L.push([[0.6, 0, 0], [0.95, 0, 0], "nose"]);
        } else {
            // A multirotor (or a helicopter, drawn the same): two arms, four rotors, the front ones yellow
            [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(function (c) {
                var f = c[0] * 0.5, rt = c[1] * 0.5, kind = c[0] > 0 ? "nose" : "body";
                L.push([[0, 0, 0], [f, rt, 0], c[0] > 0 ? "nose" : c[1] > 0 ? "right" : "left"]);
                for (var i = 0; i < 8; i++) {
                    var a1 = i / 8 * Math.PI * 2, a2 = (i + 1) / 8 * Math.PI * 2;
                    L.push([[f + Math.cos(a1) * 0.25, rt + Math.sin(a1) * 0.25, 0.03], [f + Math.cos(a2) * 0.25, rt + Math.sin(a2) * 0.25, 0.03], kind === "nose" ? "nose" : "rotor"]);
                }
            });
            L.push([[0, 0, 0], [0.75, 0, 0], "nose"]);
        }
        (this.shapes || (this.shapes = {}))[this.kind] = L;
        return L;
    }
};
