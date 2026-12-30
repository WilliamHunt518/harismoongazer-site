/*
 * Help for the pilot of a hand-flown vehicle (docs/hand-flight.md): the instrument cluster, an autopilot that circles a point
 * clicked on the small map, a camera held on a spot on the ground (right-click on the picture), a command menu for the
 * wingmen in the way of Arma 3's (F1 to F4 picks, a number gives the order), and a card with every key (?).
 *
 * Extends App.Flight.Pilot (flight.js); flight.js calls startAids, aidKey, aim, aidsAnswer, aidsFrame and mapAids.
 */
_.extend(App.Flight.Pilot.prototype, {
    startAids: function () {
        var self = this;
        this.gauges = new App.FlightInstruments(this.$el.find(".mg-fly-instruments")[0]);
        this.$el.find(".mg-fly-cam").on("contextmenu", function (e) { e.preventDefault(); self.holdAt(e.clientX, e.clientY); });
        this.$el.find(".mg-fly-keys-button").on("click", function () { self.keyCard(); });
        this.$el.find(".mg-fly-ap-button").on("click", function () { self.circleHere(); });
        this.$el.find(".mg-fly-gauges-toggle").on("click", function () { self.$el.toggleClass("no-gauges"); self.placeAids(); });
        this.$el.find(".mg-fly-menu").on("click", "li[data-n]", function () { self.menuPick(+$(this).data("n")); });
        this.$el.find(".mg-fly-card").on("click", function () { self.keyCard(false); });
        this.placeAids();
    },

    /** The wingmen's pictures stand below the instruments, never over them: they wrap into a second column first. */
    placeAids: function () {
        var g = this.$el.find(".mg-fly-gauges")[0];
        if (!g) return;
        var bottom = g.offsetTop + (this.$el.hasClass("no-gauges") ? 40 : g.offsetHeight) + 12;
        this.$el[0].style.setProperty("--below-gauges", bottom + "px");
        this.belowGauges = bottom;
    },

    /** Keys for these aids. True when the key was theirs. */
    aidKey: function (e) {
        var down = e.type === "keydown", once = down && !e.repeat, code = e.code;
        if (code === "Slash" || code === "F10") { if (once) this.keyCard(); return true; }
        if (this.card && code === "Escape") { if (once) this.keyCard(false); return true; }
        if (this.menu && code === "Escape") { if (once) this.closeMenu(); return true; }
        if (/^F[1-4]$/.test(code)) { if (once) this.pick(+code[1] - 1); return true; }
        if (/^(Digit|Numpad)[0-9]$/.test(code)) {
            if (!once) return true;
            var n = +code.slice(-1);
            if (this.menu) this.menuPick(n);
            else if (this.marking && !this.asking) this.aidNote("Pick a " + (this.teamed ? "team" : "wingman") + " first: F1 to F" + Math.min(4, this.teamed ? this.teamList.length : Math.max(1, (this.wingIds || []).length || 4)));
            else this.aidNote("Wingmen: + and − add and take away");
            return true;
        }
        if (code === "Equal" || code === "NumpadAdd" || code === "Minus" || code === "NumpadSubtract") { if (once) this.moreWingmen(code === "Equal" || code === "NumpadAdd" ? 1 : -1); return true; }
        if (code === "Tab") { if (once) { if (this.autopilot) this.autopilotOff(); else this.circleHere(); } return true; }
        if (code === "KeyH" && e.shiftKey) { if (once) { this.$el.toggleClass("no-gauges"); this.placeAids(); } return true; }
        return false;
    },

    // ----- Wingmen: + and −, and the command menu -----
    moreWingmen: function (by) {
        if (this.teamed) {
            var n = Math.max(0, Math.min(this.teamList.length, this.teamsFor(this.wing.count) + by));
            this.setTeams(n);
            this.aidNote(n ? n + (n === 1 ? " team: " : " teams: ") + _.pluck(this.teamList.slice(0, n), "name").join(", ") : "No teams");
        } else {
            var most = (App.Flight.limits(this.state) || {}).maxWingmen || 0, m = Math.max(0, Math.min(most, this.wing.count + by));
            this.setWing(m, this.wing.shape);
            this.aidNote(m ? m + (m === 1 ? " wingman" : " wingmen") : "No wingmen");
        }
    },
    /** F1 to F4: that wingman, or that team, is chosen, and the menu of orders opens for it. */
    pick: function (i) {
        if (this.asking) return this.aidNote("Enter sends the drone asked about, J another");
        if (this.teamed) {
            var live = _.filter(this.server && this.server.teams || [], function (t) { return t.members.length; });
            if (!live[i]) return this.aidNote(live.length ? "No team F" + (i + 1) : "No teams yet: press + to add one");
            this.chosenTeam = live[i].name;
            this.single = null;
        } else {
            var ids = this.wingIds || [];
            if (!ids[i]) return this.aidNote(ids.length ? "No wingman " + (i + 1) : "No wingmen yet: press + to add one");
            this.chosen = ids[i];
        }
        this.openMenu();
    },
    /** What the chosen wingman or team can be told now, numbered. */
    orders: function () {
        var self = this, out = [], name, away, there, asking;
        if (this.teamed) {
            var t = this.server && _.findWhere(this.server.teams || [], {name: this.chosenTeam});
            if (!t) return null;
            name = (this.single ? this.tag(this.single) + " of " : "") + t.name.toUpperCase() + " · " + App.Flight.ROLES[t.role].toUpperCase();
            var ws = this.single ? [this.wingman(this.single)] : _.map(t.members, function (id) { return self.wingman(id); });
            away = _.some(ws, function (w) { return w && w.state !== "formation"; });
            there = _.some(ws, function (w) { return w && w.state === "on-scene"; });
        } else {
            var w = this.wingman(this.chosen);
            if (!w) return null;
            name = "WINGMAN " + this.tag(this.chosen);
            away = w.state !== "formation";
            there = w.state === "on-scene";
        }
        asking = there && this.$el.find(".mg-fly-judge:visible").length > 0;
        var locked = this.locked ? (this.teamed ? this.markName(this.locked) : this.locked) : null;
        out.push({n: 1, text: locked ? "Go and look at " + locked : "Go and look (lock a mark with X first)", off: !locked, act: function () { self.teamed ? self.sendTeam() : self.sendWingman(); }});
        out.push({n: 2, text: "Come back", off: !away, act: function () { self.teamed ? self.recallTeam() : self.recall(); }});
        if (asking) {
            out.push({n: 3, text: "Casualty", act: function () { self.answerKey(0); }});
            out.push({n: 4, text: "No casualty", act: function () { self.answerKey(1); }});
            out.push({n: 5, text: "Not sure", act: function () { self.answerKey(2); }});
        }
        if (this.teamed) out.push({n: 6, text: this.single ? "Next of the team" : "Just one of the team", act: function () { self.chooseSingle(); }, keep: true});
        out.push({n: 0, text: "Close", act: function () { }});
        return {name: name, list: out};
    },
    openMenu: function () {
        this.menu = true;
        this.showMenu();
    },
    closeMenu: function () {
        this.menu = false;
        this.$el.find(".mg-fly-menu").removeClass("is-open");
    },
    showMenu: function () {
        if (!this.menu) return;
        var o = this.orders();
        if (!o) return this.closeMenu();
        var html = "<b>" + _.escape(o.name) + "</b><ol>" + o.list.map(function (i) {
            return "<li data-n='" + i.n + "'" + (i.off ? " class='is-off'" : "") + "><kbd>" + i.n + "</kbd>" + _.escape(i.text) + "</li>";
        }).join("") + "</ol>";
        var $m = this.$el.find(".mg-fly-menu").addClass("is-open");
        if ($m.data("html") !== html) $m.html(html).data("html", html);
    },
    menuPick: function (n) {
        var o = this.orders(), item = o && _.findWhere(o.list, {n: n});
        if (!item) return;
        if (item.off) return this.aidNote(item.text);
        item.act();
        if (!item.keep) this.closeMenu(); else this.showMenu();
    },

    // ----- Autopilot -----
    circleHere: function () {
        this.autopilotTo({here: true}, "Circling here");
    },
    /** Clicked on the small map, x and y in metres. The camera is held on the middle of the circle too. */
    circleAt: function (x, y) {
        var c = this.centre(), across = Math.cos(c.lat * Math.PI / 180), self = this;
        this.autopilotTo({lat: c.lat + y / 111320, lng: c.lng + x / (111320 * across)}, "Circling the point clicked").then(function () { self.hold = {x: x, y: y, auto: true}; self.startHold(); });
    },
    autopilotTo: function (body, words) {
        var self = this;
        return App.Flight.post("autopilot", _.extend({token: this.token}, body)).then(function (r) {
            self.autopilot = r;
            self.aidNote(words + " · " + self.far(r.radius) + " round · steer to take over");
            return r;
        }, function (why) { self.aidNote(why); return $.Deferred().reject(why); });
    },
    autopilotOff: function () {
        var self = this;
        App.Flight.post("autopilot", {token: this.token}).then(function () { self.autopilot = null; self.aidNote("Autopilot off"); });
        if (this.hold && this.hold.auto) this.release();
    },

    // ----- The camera held on a spot -----
    /** Right-click on the picture: the camera is held on that spot on the ground, whatever the aircraft does. Again: let go. */
    holdAt: function (cx, cy) {
        if (this.hold && !this.hold.auto) return this.release();
        var spot = this.groundAt(cx, cy);
        if (!spot) return this.aidNote("That is sky: right-click on the ground");
        this.hold = {x: spot[0], y: spot[1]};
        this.startHold();
    },
    startHold: function () {
        if (this.view && this.view !== "nose") { this.viewBeforeHold = this.view; this.view = "nose"; this.sayLook(); }
        this.holdZoomed = false;
        this.aidNote("Camera held on the spot · right-click again or double-click to let go");
        this.sendSoon();
    },
    release: function () {
        if (!this.hold) return;
        this.hold = null;
        if (this.viewBeforeHold) { this.view = this.viewBeforeHold; this.viewBeforeHold = null; this.sayLook(); }
        this.aidNote("Camera free");
    },
    /** Where on the ground a point of the page is, in metres, from the camera that drew the picture; null for the sky. */
    groundAt: function (cx, cy) {
        var cam = this.camera;
        if (!cam || !cam.view) return null;
        var box = this.$el.find(".mg-fly-cam")[0].getBoundingClientRect(), cut = this.cut();
        var nx = ((cx - box.left) / box.width * 2 - 1) / cut[0], ny = (1 - (cy - box.top) / box.height * 2) / cut[1];
        var inv = App.Flight.invert(cam.view);
        if (!inv) return null;
        var at = function (z) {
            var m = inv, v = [m[0] * nx + m[4] * ny + m[8] * z + m[12], m[1] * nx + m[5] * ny + m[9] * z + m[13], m[2] * nx + m[6] * ny + m[10] * z + m[14], m[3] * nx + m[7] * ny + m[11] * z + m[15]];
            return [v[0] / v[3], v[1] / v[3], v[2] / v[3]];
        };
        var near = at(-1), far = at(1), d = [far[0] - near[0], far[1] - near[1], far[2] - near[2]], t = 0;
        // Down the ray until it meets the ground, the hills counted
        for (var i = 0; i < 4; i++) {
            var p = [near[0] + d[0] * t, near[1] + d[1] * t], ground = cam.ground(p[0], p[1]);
            if (d[2] >= 0 && near[2] + d[2] * t > ground) return null;
            t = (ground - near[2]) / d[2];
            if (!(t > 0)) return null;
        }
        var hit = [near[0] + d[0] * t, near[1] + d[1] * t];
        return Math.hypot(hit[0] - (this.shown ? this.shown.x : 0), hit[1] - (this.shown ? this.shown.y : 0)) > 30000 ? null : hit;
    },
    /** Before each message of the sticks: turns the camera onto the held spot, as a stabilised gimbal would. */
    aim: function () {
        var h = this.hold, s = this.shown;
        if (!h || !s) return;
        var cam = this.camera, dx = h.x - s.x, dy = h.y - s.y, dist = Math.max(1, Math.hypot(dx, dy));
        var above = (cam ? cam.ground(s.x, s.y) - cam.ground(h.x, h.y) : 0) + s.z;
        var view = _.findWhere(App.Flight.VIEWS, {id: this.view || "nose"}) || App.Flight.VIEWS[0];
        var pan = ((Math.atan2(dx, dy) * 180 / Math.PI - s.heading) % 360 + 540) % 360 - 180;
        this.pan = Math.max(-view.pan, Math.min(view.pan, pan));
        this.tilt = Math.max(view.tilt[0], Math.min(view.tilt[1], Math.atan2(above, dist) * 180 / Math.PI));
        // Zoomed once, when it is first held, so that about 120 m across shows; the wheel changes it after that
        if (!this.holdZoomed) { this.zoom = Math.max(1, Math.min(8, 2 * Math.tan(35 * Math.PI / 180) * Math.hypot(dist, above) / 120)); this.holdZoomed = true; }
    },

    // ----- What comes back, and each frame -----
    aidsAnswer: function (r) {
        if (this.gauges) this.gauges.update(r);
        var was = !!this.autopilot;
        this.autopilot = r.autopilot || null;
        if (was && !this.autopilot) { this.aidNote("Autopilot off: you have it"); if (this.hold && this.hold.auto) this.release(); }
        this.$el.toggleClass("is-autopilot", !!this.autopilot);
        this.$el.find(".mg-fly-ap-button").text(this.autopilot ? "Autopilot on · Tab off" : "Circle here · Tab");
        this.showMenu();
    },
    aidsFrame: function (dt) {
        if (this.gauges && !this.$el.hasClass("no-gauges")) this.gauges.draw(this.shown ? this.shown.heading : 0, dt);
        var status = [];
        if (this.autopilot) status.push("AUTOPILOT · CIRCLING " + this.far(this.autopilot.radius) + (this.autopilot.dir > 0 ? " ↻" : " ↺"));
        if (this.hold) status.push("CAMERA HELD");
        var line = status.join(" · ");
        if (line !== this.lastStatus) this.$el.find(".mg-fly-status").text(this.lastStatus = line);
        // The held spot: a square on the picture
        var mark = this.$el.find(".mg-fly-hold")[0], p = this.hold && this.camera && this.camera.locate(this.hold.x, this.hold.y, 0.5), cut = this.cut();
        if (p) { mark.style.display = "block"; mark.style.left = ((0.5 + (p.x - 0.5) * cut[0]) * 100).toFixed(2) + "%"; mark.style.top = ((0.5 + (p.y - 0.5) * cut[1]) * 100).toFixed(2) + "%"; }
        else mark.style.display = "none";
        var note = this.$el.find(".mg-fly-aidnote");
        if (this.note && performance.now() > this.note.until) { note.removeClass("is-on"); this.note = null; }
    },
    /** The circle on the small map, and the held spot. */
    mapAids: function (g, w, h, scale) {
        var s = this.shown, a = this.autopilot, c = this.centre(), across = Math.cos(c.lat * Math.PI / 180);
        if (a) {
            var x = w / 2 + ((a.lng - c.lng) * 111320 * across - s.x) * scale, y = h / 2 - ((a.lat - c.lat) * 111320 - s.y) * scale;
            g.save();
            g.strokeStyle = "#5ad1ff"; g.lineWidth = 2; g.setLineDash([6, 4]);
            g.beginPath(); g.arc(x, y, Math.max(4, a.radius * scale), 0, Math.PI * 2); g.stroke();
            g.setLineDash([]); g.fillStyle = "#5ad1ff"; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
            g.restore();
        }
        if (this.hold) {
            var hx = w / 2 + (this.hold.x - s.x) * scale, hy = h / 2 - (this.hold.y - s.y) * scale;
            g.strokeStyle = "#ffd23c"; g.lineWidth = 2; g.strokeRect(hx - 5, hy - 5, 10, 10);
        }
    },
    /** A short line beside the instruments, for what an aid did or why a key did nothing. */
    aidNote: function (text) {
        this.note = {until: performance.now() + 3500};
        this.$el.find(".mg-fly-aidnote").text(text).addClass("is-on");
    },

    // ----- The card with every key -----
    keyCard: function (show) {
        this.card = show === undefined ? !this.card : show;
        var $c = this.$el.find(".mg-fly-card");
        if (!this.card) { $c.removeClass("is-open"); return; }
        var wing = this.jet || this.server && this.server.wing, driven = this.driven, row = function (k, t) { return "<tr><td>" + k.split(" ").map(function (x) { return "<kbd>" + _.escape(x) + "</kbd>"; }).join(" ") + "</td><td>" + _.escape(t) + "</td></tr>"; };
        var fly = driven ? [["W S", "drive forwards and back"], ["Q E", "steer"]]
            : wing ? [["W S", "throttle: faster, slower (it stays where you leave it)"], ["A D", "bank: the harder, the tighter the turn (and the more speed it costs)"], ["Q E", "rudder: swing the nose a little, to put it on something"], ["R F", "climb, descend"]]
                : [["W S", "forwards, back"], ["A D", "sideways"], ["Q E", "turn"], ["R F", "climb, descend"]];
        var html = "<div class='mg-fly-card-in'><h2>Keys</h2><p>Click anywhere or press <kbd>?</kbd> to close. A gamepad works like a drone's remote.</p><div class='cols'>" +
            "<table><caption>Flying</caption>" + fly.map(function (r) { return row(r[0], r[1]); }).join("") + row("Esc", "hand back") + "</table>" +
            (driven ? "" : "<table><caption>Autopilot</caption>" + row("Tab", "circle here; again: you have it") + "<tr><td>Click the map</td><td>circle that point, camera held on it</td></tr><tr><td>Steer</td><td>takes it off (throttle and climb don't)</td></tr></table>") +
            "<table><caption>Camera</caption>" + row("T G", "tilt") + "<tr><td>Drag, wheel</td><td>look round, zoom</td></tr><tr><td>Right-click</td><td>hold the camera on that spot; again: let go</td></tr>" + row("P", "next camera") + row("I", "next picture style") + row("M", "second picture") + (this.jet ? "" : row("L", "light")) + row("N", "feed data") + "</table>" +
            "<table><caption>Wingmen</caption>" + row("+ −", this.teamed ? "add or take away a team" : "add or take away a wingman") + row("V", "their places") + row("C", "their cameras") +
            (this.marking ? (this.asking ? row("Enter", "yes, send it") + row("Backspace", "no") + row("J", "another drone") :
                row("X", "lock the mark nearest the middle") + row("F1 F2 F3 F4", this.teamed ? "pick a team: the menu of orders opens" : "pick a wingman: the menu of orders opens") + row("1 2 …", "the order in the menu") +
                row("J", this.teamed ? "next team" : "next wingman") + row("Enter", "send it to the locked mark") + row("Backspace", "call it back") +
                (this.teamed ? row("Shift J", "one of the team") + row("Y O U", "casualty, none, not sure") + row("Space", "hold to talk") + row("K", "spoken callouts") : "") +
                (this.contracts ? row("Z", "take the offer") + row("Shift Z", "not now") + row("B", "what they do there") : "")) : "") + "</table>" +
            "<table><caption>Screen</caption>" + row("?", "this card") + row("H", "the line of keys") + row("Shift H", "the instruments") + "</table>" +
            "</div></div>";
        $c.html(html).addClass("is-open");
    }
});

/** The inverse of a 4 by 4 matrix in WebGL's order (columns first); null if there is none. */
App.Flight.invert = function (m) {
    var inv = new Array(16), i;
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    var det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if (!det) return null;
    for (i = 0; i < 16; i++) inv[i] /= det;
    return inv;
};
