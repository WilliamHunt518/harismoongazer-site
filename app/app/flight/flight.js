_.provide("App.Flight");

/*
 * Flying one simulated drone of the swarm by hand (docs/hand-flight.md), for scenarios with a "handFlight" block.
 *
 * Clicking a drone on the map offers "Fly UAV-n". The pilot's view covers the page: the drone's camera, and a small map
 * of the whole swarm. The mission carries on. "Hand back" (or Escape) returns to the map; clicking another drone on the
 * small map hands this one back and takes that one. The page posts the sticks to /flight/stick seven times a second:
 * when it stops, the drone hovers, and after 10 s it goes back to the swarm.
 *
 * The camera is the drone's live feed when there is one (a camera feed with this drone as its "agent"), such as the 3D
 * companion's. Otherwise App.SketchCamera draws a simple view.
 */
App.Flight = {
    KEYS: {
        KeyW: ["forward", 1], ArrowUp: ["forward", 1], KeyS: ["forward", -1], ArrowDown: ["forward", -1],
        KeyD: ["right", 1], ArrowRight: ["right", 1], KeyA: ["right", -1], ArrowLeft: ["right", -1],
        KeyE: ["turn", 1], KeyQ: ["turn", -1], KeyR: ["climb", 1], PageUp: ["climb", 1], KeyF: ["climb", -1], PageDown: ["climb", -1]
    },
    PADS: [
        {name: "Move", up: ["forward", 1], down: ["forward", -1], left: ["right", -1], right: ["right", 1], signs: "▲▼◀▶"},
        {name: "Turn, climb", up: ["climb", 1], down: ["climb", -1], left: ["turn", -1], right: ["turn", 1], signs: "⤒⤓⟲⟳"}
    ],
    SHAPES: {v: "Behind", line: "Beside", ahead: "Ahead"},
    /** Each team's own colour, on the panel, the picture and the map. Never red or amber, which are for warnings. */
    TEAM_COLOURS: ["#5ad1ff", "#c9a2ff", "#f2f5f7", "#7dff9a"],
    ROLES: {look: "Look", watch: "Watch", relay: "Relay"},
    ROLE_HINTS: {look: "circle close, one picture", watch: "keep watch all round", relay: "carry the link"},
    SEND_MS: 140,
    MAP_METRES: 700,

    nextShape: function (shape) {
        var all = _.keys(this.SHAPES);
        return all[(_.indexOf(all, shape) + 1) % all.length];
    },

    limits: function (state) { return state.get("handFlight") || null; },

    /** The button for the drone that was clicked on the map; agent null takes it away. */
    offer: function (state, agent) {
        $("#mg-fly-offer").remove();
        if (!agent || !this.limits(state) || !this.canFly(agent)) return;
        var self = this;
        $("<button type='button' id='mg-fly-offer'></button>").text("Fly " + agent.getId()).appendTo("body")
            .on("click", function () { $(this).remove(); self.take(state, agent.getId()); });
    },
    canFly: function (agent) {
        return agent.isSimulated() && !agent.get("hub") && agent.get("type") !== "programmed" && !agent.isTimedOut();
    },

    take: function (state, id) {
        var self = this;
        this.taking = true;
        this.backWanted = false;
        return this.post("take", {id: id}).then(function (r) {
            self.taking = false;
            self.open(state, id, r.token);
            if (self.backWanted) self.giveBack();       // "Hand back" came before HARIS had answered
        }, function (why) { self.taking = false; self.say(why); });
    },
    post: function (what, body) {
        return $.ajax({url: "/flight/" + what, type: "POST", contentType: "application/json", data: JSON.stringify(body), dataType: "json"})
            .then(null, function (xhr) {
                return $.Deferred().reject((xhr.responseJSON && xhr.responseJSON.error) || "No answer from HARIS", xhr.status);
            });
    },
    say: function (text) { spop({template: _.escape(text), style: "warning", autoclose: 6000}); },

    open: function (state, id, token) {
        this.close();
        var pilot = this.pilot = new App.Flight.Pilot(state, id, token, this.tilt);
        pilot.start();
    },
    close: function () {
        if (!this.pilot) return;
        this.tilt = this.pilot.tilt;
        this.pilot.stop();
        this.pilot = null;
    },
    giveBack: function () {
        var pilot = this.pilot, self = this;
        if (!pilot && this.taking) this.backWanted = true;
        if (!pilot) return $.when();
        pilot.leaving = true;       // no more sticks: HARIS would refuse them
        return this.post("give-back", {token: pilot.token}).then(function (r) {
            self.close();
            self.say(pilot.id + (r.task === "null" ? " is back with the swarm" : " is back with the swarm and carries on with its task"));
        }, function (why, status) {
            if (status === 410) self.close();
            pilot.leaving = false;
            self.say(why);
        });
    }
};

/** Where a 3D companion's camera can sit, and the styles of its picture: as in server/controller/CompanionController.java */
// How far each can be turned: tilt from and to, and pan to either side. All but the nose camera look ahead, or down, by themselves at a tilt of 25
App.Flight.VIEWS = [{id: "nose", name: "nose camera", tilt: [0, 89], pan: 180}, {id: "chase", name: "from behind", tilt: [13, 86], pan: 180},
    {id: "cockpit", name: "cockpit", drone: "first person", tilt: [0, 89], pan: 120}, {id: "down", name: "straight down", tilt: [0, 25], pan: 180}];
App.Flight.MODES = [{id: "ordinary", name: "ordinary"}, {id: "thermal", name: "thermal, white is hot"}, {id: "thermal-black", name: "thermal, black is hot"}, {id: "night", name: "night vision"}];

App.Flight.Pilot = function (state, id, token, tilt) {
    this.state = state;
    this.id = id;
    this.token = token;
    this.tilt = tilt === undefined ? 25 : tilt;
    this.held = {};
    this.server = null;       // the last answer, and when it came
    this.shown = null;        // what is drawn: glides between the answers
};

App.Flight.Pilot.prototype = {
    start: function () {
        var self = this, F = App.Flight;
        this.$el = $("<div class='mg-fly' role='dialog' aria-label='Flying by hand'></div>").html(
            "<canvas class='mg-fly-cam'></canvas><div class='mg-fly-feed'></div><div class='mg-fly-names'></div><svg class='mg-fly-headup' viewBox='0 0 1000 562' preserveAspectRatio='xMidYMid slice'></svg><svg class='mg-fly-marks'></svg><div class='mg-fly-wingviews'></div><div class='mg-fly-data'></div>" +
            "<div class='mg-fly-top'><b></b><span class='mg-fly-source'></span><button type='button' class='mg-fly-back'>Hand back <kbd>Esc</kbd></button></div>" +
            "<div class='mg-fly-cross'></div>" +
            // Shown while the picture is HARIS's own sketch (Will, 31 Dec: fine for tests, with a warning)
            "<div class='mg-fly-lowq' role='note' hidden><b>Low-quality view</b> A simple sketch drawn from the map, not a camera. Start Eardstapa, the 3D companion, for a real picture.</div>" +
            "<div class='mg-fly-gauges'><canvas class='mg-fly-instruments' aria-label='Instruments: horizon, speed, compass, height and a model of the aircraft'></canvas>" +
            "<dl class='mg-fly-hud'><dt>Height</dt><dd data-v='height'></dd><dt>Speed</dt><dd data-v='speed'></dd><dt>Heading</dt><dd data-v='heading'></dd><dt>Battery</dt><dd data-v='battery'></dd></dl>" +
            "<div class='mg-fly-aidbar'><span class='mg-fly-status'></span><button type='button' class='mg-fly-ap-button'>Circle here · Tab</button><button type='button' class='mg-fly-keys-button'>All keys · ?</button><button type='button' class='mg-fly-gauges-toggle' title='Instruments off and on (Shift H)'>▾</button></div>" +
            "<div class='mg-fly-aidnote' role='status'></div></div>" +
            "<div class='mg-fly-hold'></div><div class='mg-fly-menu' role='menu'></div><div class='mg-fly-card' role='dialog' aria-label='Keys'></div>" +
            "<div class='mg-fly-swarm'><h3>The rest of the swarm</h3><div class='mg-fly-chart'><canvas class='mg-fly-map' title='Click a point to circle it on autopilot, or another drone to fly that one instead'></canvas></div><p></p>" +
            "<div class='mg-fly-wing'><span>Wingmen</span><span class='mg-fly-count'></span><button type='button' class='mg-fly-shape'></button></div></div>" +
            "<div class='mg-fly-pads'></div>" +
            "<div class='mg-fly-help'></div>");
        var limits = F.limits(this.state) || {};       // they may not have arrived yet
        this.marking = !!limits.marks;       // this scenario shows possible casualties, for wingmen to look at
        this.asking = !!limits.ask;         // and offers them one at a time, for the pilot to answer
        this.teamList = limits.teams || [];       // with teams the pilot sends a team, not one wingman (docs/hand-flight.md)
        this.teamed = this.marking && this.teamList.length > 0;
        this.readouts = this.teamed && !!limits.voice;      // spoken callouts, K to switch
        this.contracts = this.teamed && !!limits.contracts; // a job offered for each find: Z take it, Shift Z not now, T what they do there, G overrule
        if (this.teamed && App.FlightVoice) App.FlightVoice.prepare();
        this.verdicts = {};
        this.unsure = {};       // marks that the pilot couldn't tell from the picture: still open
        this.answered = {};       // the offered ones that the pilot has answered
        this.$el.toggleClass("has-marks", this.marking).toggleClass("is-asking", this.asking);
        if (this.marking) this.$el.find(".mg-fly-swarm h3").text("Our wing");
        this.showHelp("W A S D move · Q E turn · R F climb");
        this.$el.find(".mg-fly-top b").text("You are flying " + this.id);
        this.$el.find(".mg-fly-back").on("click", function () { F.giveBack(); });
        this.wing = {count: 0, shape: "v"};
        if (this.teamed) {
            this.$el.addClass("is-teamed").find(".mg-fly-wing > span:first").text("Teams");
            _.times(this.teamList.length + 1, function (n) {
                $("<button type='button'></button>").text(n).attr("title", n ? _.pluck(self.teamList.slice(0, n), "name").join(", ") : "No wingmen").on("click", function () { self.setTeams(n); }).appendTo(self.$el.find(".mg-fly-count"));
            });
        } else _.times(((F.limits(this.state) || {}).maxWingmen || 0) + 1, function (n) {
            $("<button type='button'></button>").text(n).on("click", function () { self.setWing(n, self.wing.shape); }).appendTo(self.$el.find(".mg-fly-count"));
        });
        this.$el.find(".mg-fly-shape").on("click", function () { self.setWing(self.wing.count, F.nextShape(self.wing.shape)); });
        this.showWing();
        this.buildPads();
        this.map = this.$el.find(".mg-fly-map")[0];
        this.$el.find(".mg-fly-map").on("click", function (e) { self.switchTo(e); });
        $("body").append(this.$el).addClass("mg-flying");
        this.mountMap();
        this.sizes = window.ResizeObserver && new ResizeObserver(function () { self.clearHelp(); });
        if (this.sizes) { this.sizes.observe(this.$el[0]); this.sizes.observe(this.$el.find(".mg-fly-help")[0]); }

        // In the capture phase, so that the map and the scans window don't act on the same keys
        this.onKey = function (e) { self.key(e); };
        this.onBlur = function () { self.held = {}; };
        window.addEventListener("keydown", this.onKey, true);
        window.addEventListener("keyup", this.onKey, true);
        window.addEventListener("blur", this.onBlur);
        // Dragging on the picture turns a 3D companion's camera, the wheel zooms it, and a double click puts it back
        var cam = this.$el.find(".mg-fly-cam")[0], drag = null;
        this.pan = 0; this.zoom = 1;
        cam.addEventListener("pointerdown", function (e) { if (e.button !== 0) return; drag = {x: e.clientX, y: e.clientY}; cam.setPointerCapture(e.pointerId); });
        cam.addEventListener("pointermove", function (e) {
            if (!drag) return;
            if (self.hold) self.release();      // looking round by hand lets the held spot go
            var per = 0.15 / self.zoom;
            self.turnCamera((e.clientX - drag.x) * per, (e.clientY - drag.y) * per);
            drag = {x: e.clientX, y: e.clientY};
            self.sendSoon();
        });
        ["pointerup", "pointercancel"].forEach(function (n) { cam.addEventListener(n, function () { drag = null; }); });
        cam.addEventListener("wheel", function (e) { e.preventDefault(); self.zoom = Math.max(1, Math.min(8, self.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); self.sendSoon(); }, {passive: false});
        cam.addEventListener("dblclick", function () { self.release(); self.pan = 0; self.zoom = 1; self.tilt = 25; self.sendSoon(); });
        this.mountCamera();
        this.sender = setInterval(function () { self.send(); }, F.SEND_MS);
        this.send();
        var frame = function (t) { if (self.stopped) return; self.frame(t); self.raf = requestAnimationFrame(frame); };
        this.raf = requestAnimationFrame(frame);
        this.startAids();
    },
    stop: function () {
        this.stopped = true;
        if (this.sizes) this.sizes.disconnect();
        if (this.feeds) this.feeds.stop();
        clearInterval(this.sender);
        cancelAnimationFrame(this.raf);
        window.removeEventListener("keydown", this.onKey, true);
        window.removeEventListener("keyup", this.onKey, true);
        window.removeEventListener("blur", this.onBlur);
        if (this.feed && this.feed.renderer.unmount) this.feed.renderer.unmount(this.feed.handle);
        this.$el.remove();
        $("body").removeClass("mg-flying");
    },

    /** The pictures and the feed data stand above the line of keys, however many lines it takes; beside it if there is room. */
    clearHelp: function () {
        var el = this.$el[0], help = this.$el.find(".mg-fly-help")[0], high = help.offsetHeight;
        el.style.setProperty("--over-help", (high && help.offsetWidth > el.clientWidth - 560 ? high + 28 : 16) + "px");
        el.style.setProperty("--data-over-help", high + 24 + "px");
        if (this.placeAids) this.placeAids();
    },
    /** The line of keys at the bottom: first how this vehicle moves. */
    /** The line of keys at the bottom: first how this vehicle moves, then only what is used most. Everything else is on the card (?). */
    showHelp: function (moves) {
        this.$el.find(".mg-fly-help").text(moves + (this.driven ? "" : " · Tab autopilot · click the map to circle a point") + " · right-click to hold the camera · " + (this.teamed ? "+ − teams" : "+ − wingmen") + " · ? all keys · H hide this")
            .append(this.marking ? $("<div></div>").text(this.asking ? "J another drone · Enter yes · Backspace no" : this.teamed ? "X lock · F1 to F" + Math.min(4, this.teamList.length) + " pick a team, then a number for the order · Y casualty · O none · U not sure · hold Space to talk" + (this.contracts ? " · Z take the offer · Shift Z not now" : "")
                : "X lock · F1 to F4 pick a wingman, then a number for the order · Enter send · Backspace call back") : "");
    },

    // ----- Camera -----
    centre: function () {
        var c = this.state.get("gameCentre");
        return {lat: c.latitude, lng: c.longitude};
    },
    mountCamera: function () {
        var self = this, source = this.$el.find(".mg-fly-source"), id = this.id;
        var feed = _.find(this.state.get("cameraFeeds") || [], function (f) { return f.agent === id && f.kind !== "file"; });
        if (feed) {
            var renderer = App.SensorViewer.renderers[feed.kind];
            this.feed = {renderer: renderer, handle: renderer.mount(this.$el.find(".mg-fly-feed")[0], feed, function () { })};
            source.text(feed.label || "Live camera");
            return;
        }
        source.text("Simple sketch, not a real camera");
        this.$el.find(".mg-fly-lowq").prop("hidden", false);
        var file = this.state.get("terrainFile"), canvas = this.$el.find(".mg-fly-cam")[0];
        var get = function (url, otherwise) { return (url ? $.getJSON(url) : $.when(otherwise)).then(function (d) { return d; }, function () { return $.when(otherwise); }); };
        get(file, {features: []}).then(function (geo) {
            // The terrain file names the file with its heights and trees, if it has one (tools/world/make_world.py)
            var name = geo.haris && geo.haris.heights;
            get(name && file.replace(/[^\/]*$/, name), null).then(function (heights) {
                if (self.stopped) return;
                try { self.camera = new App.SketchCamera(canvas, self.centre(), geo.features, heights); }
                catch (e) { source.text(e.message); return; }
                if (heights) source.attr("title", heights.credits.join("\n")).append($("<small></small>").text(heights.credits.join(" · ")));
            });
        });
    },

    // ----- Sticks -----
    key: function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (this.aidKey(e)) { e.preventDefault(); e.stopPropagation(); return; }
        var F = App.Flight, k = F.KEYS[e.code], down = e.type === "keydown";
        if (e.code === "Escape") { if (down && !e.repeat) App.Flight.giveBack(); }
        // Only a 3D companion has these: where the camera sits, and the style of its picture
        else if (e.code === "KeyP") { if (down && !e.repeat) this.cycle("view", F.VIEWS); }
        else if (e.code === "KeyI") { if (down && !e.repeat) this.cycle("mode", F.MODES); }
        else if (e.code === "KeyL") { if (down && !e.repeat) this.light = !this.light; }
        else if (e.code === "KeyM") { if (down && !e.repeat) this.cycleSecond(); }
        else if (e.code === "KeyN") { if (down && !e.repeat) { this.feedData = !this.feedData; if (!this.feedData) this.$el.find(".mg-fly-data, .mg-fly-wingviews small").text(""); } }
        else if (e.code === "KeyH") { if (down && !e.repeat) this.$el.toggleClass("no-help"); }
        else if (e.code === "KeyC") { if (down && !e.repeat) this.wingViews = !this.wingViews; }  // likewise
        else if (this.teamed && e.code === "Space") { if (!e.repeat) this.talk(down); }
        else if (this.contracts && _.contains(["KeyZ", "KeyB"], e.code)) { if (down && !e.repeat) { if (e.code === "KeyB") this.nextProtocol(); else this.contractAnswer(!e.shiftKey); } }
        else if (this.teamed && e.code === "KeyK") { if (down && !e.repeat) { this.readouts = !this.readouts; this.voiceSays(this.readouts ? "CALLOUTS SPOKEN" : "CALLOUTS SILENT"); } }
        else if (this.teamed && _.contains(["KeyY", "KeyU", "KeyO"], e.code)) { if (down && !e.repeat) this.answerKey({KeyY: 0, KeyO: 1, KeyU: 2}[e.code]); }
        else if (this.marking && _.contains(["KeyX", "KeyJ", "Enter", "NumpadEnter", "Backspace"], e.code)) {
            if (this.asking) {
                if (down && !e.repeat && e.code === "KeyJ") this.choose();
                else if (down && !e.repeat && e.code !== "KeyX") this.answer(e.code !== "Backspace");
            }
            else if (down && !e.repeat && this.teamed) ({KeyX: this.lock, KeyJ: e.shiftKey ? this.chooseSingle : this.chooseTeam, Backspace: this.recallTeam}[e.code] || this.sendTeam).call(this);
            else if (down && !e.repeat) ({KeyX: this.lock, KeyJ: this.choose, Backspace: this.recall}[e.code] || this.sendWingman).call(this);
        }
        else if (e.code === "KeyT" || e.code === "KeyG") this.tilting = down ? (e.code === "KeyG" ? 1 : -1) : 0;
        // The number keys no longer set how many wingmen there are (+ and − do): they give the order in the menu (pilotaids.js)
        else if (e.code === "KeyV") { if (down && !e.repeat) this.setWing(this.wing.count, F.nextShape(this.wing.shape)); }
        else if (k) { if (down) this.held[e.code] = k; else delete this.held[e.code]; }
        else return;
        e.preventDefault();
        e.stopPropagation();
    },
    setWing: function (count, shape) {
        var self = this;
        this.wing = {count: count, shape: shape};       // at once, so that the next key builds on it
        this.wingAsked = (this.wingAsked || 0) + 1;
        this.showWing();
        App.Flight.post("wingmen", {token: this.token, count: count, shape: shape}).always(function () { self.wingAsked--; }).then(function (r) {
            if (r.wingmen < count) App.Flight.say(r.wingmen ? "Only " + r.wingmen + " can join now" : "No drone can join now");
        }, function (why) { if (!self.stopped) App.Flight.say(why); });
    },
    /** The first n of the scenario's teams join, all of each. */
    setTeams: function (n) {
        this.setWing(_.reduce(this.teamList.slice(0, n), function (sum, t) { return sum + t.size; }, 0), this.wing.shape);
    },
    /** How many teams that many wingmen make: one that is only partly there counts. */
    teamsFor: function (count) {
        var n = 0;
        while (n < this.teamList.length && count > 0) { count -= this.teamList[n].size; n++; }
        return n;
    },
    showWing: function () {
        var wing = this.wing, on = this.teamed ? this.teamsFor(wing.count) : wing.count;
        this.$el.find(".mg-fly-count button").each(function (n) { $(this).toggleClass("is-on", n === on).attr("aria-pressed", n === on); });
        this.$el.find(".mg-fly-shape").text("Places: " + App.Flight.SHAPES[wing.shape].toLowerCase());
    },
    buildPads: function () {
        var self = this, box = this.$el.find(".mg-fly-pads");
        App.Flight.PADS.forEach(function (pad, n) {
            var el = $("<div class='mg-fly-pad'></div>").attr("aria-label", pad.name).appendTo(box);
            ["up", "down", "left", "right"].forEach(function (side, i) {
                var hold = "pad" + n + side, b = $("<button type='button'></button>").addClass(side).text(pad.signs[i]).appendTo(el)[0];
                b.addEventListener("pointerdown", function (e) { e.preventDefault(); b.setPointerCapture(e.pointerId); self.held[hold] = pad[side]; });
                ["pointerup", "pointercancel", "lostpointercapture"].forEach(function (off) { b.addEventListener(off, function () { delete self.held[hold]; }); });
                b.addEventListener("contextmenu", function (e) { e.preventDefault(); });
            });
        });
    },
    sticks: function () {
        var s = {forward: 0, right: 0, climb: 0, turn: 0};
        _.each(this.held, function (k) { s[k[0]] += k[1]; });
        var pad = _.find(navigator.getGamepads ? navigator.getGamepads() : [], function (g) { return g && g.connected; });
        if (pad) {
            var axis = function (i) { var v = pad.axes[i] || 0; return Math.abs(v) < 0.12 ? 0 : v; };
            s.turn += axis(0); s.climb -= axis(1); s.right += axis(2); s.forward -= axis(3);      // as on a drone's remote
        }
        return _.mapObject ? _.mapObject(s, clamp) : _.reduce(s, function (m, v, k) { m[k] = clamp(v); return m; }, {});
        function clamp(v) { return Math.max(-1, Math.min(1, v)); }
    },
    /** Degrees to the right and down. Nothing but a 3D companion can look to the side. */
    turnCamera: function (right, down) {
        var view = _.findWhere(App.Flight.VIEWS, {id: this.view || "nose"}), pan = this.live && this.live.on ? (this.pan || 0) + right : 0;
        this.pan = view.pan < 180 ? Math.max(-view.pan, Math.min(view.pan, pan)) : ((pan + 180) % 360 + 360) % 360 - 180;
        // The drones beside a boat or a ground vehicle are high above it: its driver can look up to them
        var up = this.driven && (view.id === "cockpit" || view.id === "chase") ? -50 : view.tilt[0];
        this.tilt = Math.max(up, Math.min(view.tilt[1], this.tilt + down));
    },
    /** Before the next regular one, so that the picture follows the mouse, but not more than some 25 times a second. */
    sendSoon: function () {
        var self = this;
        if (this.soon) return;
        this.soon = setTimeout(function () { self.soon = 0; if (!self.stopped) self.send(); }, 40);
    },
    send: function () {
        var self = this;
        if (this.leaving) return;
        if (this.waiting && Date.now() - this.waiting < 1000) return;       // one at a time, so that none arrives late
        this.waiting = Date.now();
        this.aim();
        App.Flight.post("stick", _.extend({token: this.token, tilt: this.tilt, mode: this.mode || "ordinary", view: this.view || "nose", light: !!this.light, pan: this.pan || 0, zoom: this.zoom || 1, wingViews: !!this.wingViews, second: this.second || undefined}, this.sticks())).then(function (r) {
            // A boat or a ground vehicle is driven: it goes where it points and stays on the surface
            var driven = r && (r.aircraft === "boat" || r.aircraft === "vehicle");
            if (r && self.$el && (r.aircraft === "jet" || r.aircraft === "plane") && !self.jet) {
                self.jet = true;
                self.$el.addClass("is-jet");      // the jet's own glass has the heading, the horizon, speed and height
                if (self.asking && !self.view) { self.view = "cockpit"; self.sayLook(); }      // what is ahead shows from there, and not from under the nose
                self.showHelp("W S throttle · A D bank · Q E rudder · R F climb");
            }
            var wing = self.jet || r && r.wing;
            if (r && self.$el && driven !== self.driven) {
                self.driven = driven;
                self.$el.find(".mg-fly-top b").text((driven ? "You are driving " : "You are flying ") + self.id);
                if (!self.jet) self.showHelp(wing ? "W S throttle · A D bank · Q E rudder · R F climb" : driven ? "W S drive · Q E steer" : "W A S D move · Q E turn · R F climb");
            }
            self.waiting = 0;
            self.companion(r.camera);
            // A sent wingman's picture stays, as it last was, when its frames stop for a moment
            var away = _.pluck(_.filter(r.wingmen, function (w) { return w.target; }), "id");
            // With teams one picture a team: an old one stays only if its team has no other now
            var now = r.sentCameras || [], teamsNow = _.map(now, function (id) { var w = _.findWhere(r.wingmen, {id: id}); return w && w.team; });
            self.sentCameras = _.union(now, _.filter(self.sentCameras || [], function (id) { var w = _.findWhere(r.wingmen, {id: id}); return r.camera && _.contains(away, id) && !(w && w.team && _.contains(teamsNow, w.team)); }));
            self.wingCameras(self.sentCameras.concat(self.wingViews && r.wingCameras || []), r.secondCamera);
            r.at = performance.now();
            self.server = r;
            self.$el.removeClass("is-lost");
            self.readings(r);
            self.aidsAnswer(r);
        }, function (why, status) {
            self.waiting = 0;
            if (self.stopped) return;
            if (status === 410) { App.Flight.close(); App.Flight.say(self.id + ": " + why); }
            else self.$el.addClass("is-lost");
        });
    },

    /** A 3D companion's view of this drone takes the sketch's place for as long as its frames keep coming. */
    companion: function (frame) {
        if (this.feed) return;
        var self = this, live = this.live || (this.live = {canvas: $("<canvas class='mg-fly-live'>").hide().appendTo(this.$el.find(".mg-fly-feed"))[0], image: new Image()});
        if (!!frame !== !!live.on) {
            live.on = !!frame;
            $(live.canvas).toggle(live.on);
            var source = this.$el.find(".mg-fly-source");
            if (live.on) { live.before = source.html(); this.sayLook(); } else { source.html(live.before); this.$el.removeClass("is-cockpit is-chase"); }
            this.$el.find(".mg-fly-lowq").prop("hidden", live.on);
        }
        if (frame && !live.loading) this.next();
    },
    /** M: the same camera in a second style, small, beside the main picture: none, then each style but the main one's. */
    cycleSecond: function () {
        var main = this.mode || "ordinary", all = [null].concat(_.without(_.pluck(App.Flight.MODES, "id"), main));
        this.second = all[(all.indexOf(this.second || null) + 1) % all.length];
    },
    cycle: function (what, all) {
        var ids = _.pluck(all, "id");
        var looks = this.looks || (this.looks = {}), before = this[what] || ids[0];
        this[what] = ids[(ids.indexOf(before) + 1) % ids.length];
        if (what === "view") {      // each keeps the way it was turned
            looks[before] = _.pick(this, "tilt", "pan", "zoom");
            _.extend(this, looks[this.view] || {tilt: 25, pan: 0, zoom: 1});
        }
        this.sayLook();
    },
    /** Says which camera and which style of picture the companion is asked for. */
    sayLook: function () {
        if (!this.live || !this.live.on) return;
        var F = App.Flight, view = _.findWhere(F.VIEWS, {id: this.view || "nose"}), mode = _.findWhere(F.MODES, {id: this.mode || "ordinary"});
        this.$el.find(".mg-fly-source").text("Live from the 3D companion · " + (view.drone && (!this.server || !this.server.aircraft || this.server.aircraft === "drone" || this.server.aircraft === "plane-drone") ? view.drone : view.name) + (mode.id === "ordinary" ? "" : " · " + mode.name));
        this.$el.toggleClass("is-cockpit", view.id === "cockpit").toggleClass("is-chase", view.id === "chase");
    },
    /** The cockpit's head-up display: a heading tape, speed, height and the horizon, over the companion's picture. */
    headUp: function (r, v) {
        var svg = this.$el.find(".mg-fly-headup")[0];
        if (!svg.firstChild) {
            var ticks = "";
            for (var d = -360; d <= 720; d += 10) {
                var x = d * 4, name = d % 90 === 0 ? ["N", "E", "S", "W"][((d % 360) + 360) % 360 / 90] : ((d % 360) + 360) % 360;
                ticks += "<line x1='" + x + "' x2='" + x + "' y1='" + (d % 30 === 0 ? 110 : 116) + "' y2='122'/>" + (d % 30 === 0 ? "<text x='" + x + "' y='104' text-anchor='middle'>" + name + "</text>" : "");
            }
            svg.innerHTML = "<defs><clipPath id='mg-fly-tape'><rect x='320' y='84' width='360' height='44'/></clipPath></defs>" +
                "<g clip-path='url(#mg-fly-tape)'><g class='tape'>" + ticks + "</g></g><path d='M500 126 l-7 10 h14 z'/>" +
                "<g class='horizon'><line x1='200' x2='420' y1='0' y2='0'/><line x1='580' x2='800' y1='0' y2='0'/></g>" +
                "<path d='M470 281 h20 M510 281 h20 M500 271 v-8' /><circle cx='500' cy='281' r='3'/>" +
                "<g class='boxes'><rect x='290' y='262' width='96' height='38' rx='4'/><text class='big' data-h='speed' x='378' y='289' text-anchor='end'></text><text x='290' y='254'>m/s</text>" +
                "<rect x='614' y='262' width='96' height='38' rx='4'/><text class='big' data-h='height' x='702' y='289' text-anchor='end'></text><text x='614' y='254'>m above ground</text></g>";
        }
        // The tape has the way the drone points, also while the pilot looks to the side; the horizon goes with the pilot's eyes
        var heading = this.shown.heading, tilt = v ? v[4] : this.tilt, across = v && v[5] || 70, roll = v && v[6] || 0;
        // How far above the middle of the picture, which is 1000 wide and 562 high here whatever the window
        var above = 500 * Math.tan(tilt * Math.PI / 180) / Math.tan(across * Math.PI / 360);
        svg.querySelector(".tape").setAttribute("transform", "translate(" + (500 - (((heading % 360) + 360) % 360) * 4).toFixed(1) + ",0)");
        svg.querySelector(".horizon").setAttribute("transform", "rotate(" + (-roll).toFixed(2) + " 500 281) translate(0," + (281 - above).toFixed(1) + ")");
        // The panel of a helicopter, a boat or a ground vehicle has the speed (and the height), when the companion is the one drawing it
        svg.querySelector(".boxes").style.display = r.aircraft && r.aircraft !== "drone" && r.aircraft !== "plane-drone" ? "none" : "";
        svg.querySelector("[data-h=speed]").textContent = r.speed.toFixed(1);
        svg.querySelector("[data-h=height]").textContent = Math.round(r.height);
    },
    /** Small pictures: the pilot's own camera in a second style when asked for, and the wingmen's cameras. */
    wingCameras: function (ids, second) {
        var self = this, tiles = this.tiles || (this.tiles = {}), names = {};
        ids.forEach(function (id) { names[id] = _.contains(self.sentCameras, id) ? "" : id; });       // a sent one's name goes with its state
        if (second) names[second] = (_.findWhere(App.Flight.MODES, {id: this.second}) || {}).name || "second camera";
        _.each(tiles, function (t, id) { if (!_.has(names, id)) { t.$el.remove(); if (t.$judge) t.$judge.remove(); delete tiles[id]; if (self.feeds) self.feeds.drop(id); } });
        _.each(names, function (name, id) { self.small(id, name); });
        this.$el.find(".mg-fly-wingviews").toggleClass("has-two", ids.length === 2).toggleClass("has-many", ids.length > 2);
    },
    /** The pilot's picture, the small one beside it and the wingmen's all come down one connection (app/feeds.js). */
    next: function () {
        var self = this, live = this.live, feeds = this.feeds || (this.feeds = HarisFeeds());
        live.loading = true;
        feeds.want(this.id, function (image, about) {
            if (live.canvas.width !== image.width) { live.canvas.width = image.width; live.canvas.height = image.height; }
            live.canvas.getContext("2d").drawImage(image, 0, 0);
            // Where the companion drew this frame from (lat, lng, height, heading, tilt), and the other drones in it: id,lat,lng,height;...
            var view = (about.view || "").split(",").map(Number), seen = {};
            (about.seen || "").split(";").forEach(function (v) { v = v.split(","); if (v.length >= 4) seen[decodeURIComponent(v[0].replace(/\+/g, " "))] = v.slice(1).map(Number); });
            live.seen = seen;
            live.view = view.length >= 5 && view.every(isFinite) ? view : null;
            self.$el.find(".mg-fly-data").text(self.feedData ? HarisFeeds.say(about) + (self.server && self.server.gap !== undefined ? " · controls every " + self.server.gap + " ms" : "") : "");
        });
    },
    /** A small picture beside the main one: the same camera in another style, or a wingman's. */
    small: function (id, name) {
        var self = this, tiles = this.tiles || (this.tiles = {}), feeds = this.feeds || (this.feeds = HarisFeeds());
        var t = tiles[id] || (tiles[id] = {$el: $("<figure><canvas></canvas><figcaption></figcaption><small></small></figure>").appendTo(this.$el.find(".mg-fly-wingviews"))});
        t.$el.toggleClass("is-sent", !name).find("figcaption").text(name || this.caption(id));
        this.judging(id, t);
        if (feeds.wants(id)) return;
        feeds.want(id, function (image, about) {
            var c = t.$el.find("canvas")[0];
            if (c.width !== image.width) { c.width = image.width; c.height = image.height; }
            c.getContext("2d").drawImage(image, 0, 0);
            self.findWarm(t, c);
            t.$el.find("small").text(self.feedData ? HarisFeeds.say(about) : "");
        });
    },

    // ----- What a sent wingman's picture shows, for the pilot to judge -----
    /** Once it is there: a box round what is warm in the middle of its picture, and the question. */
    judging: function (id, t) {
        if (!this.asking && !this.teamed) return;
        var self = this, w = this.wingman(id), there = w && w.state === "on-scene";
        if (!t.$box) {
            t.$box = $("<div class='mg-fly-box'></div>").appendTo(t.$el);
            // With teams, "Not sure" too: the mark stays open, for a longer look or another team
            t.$judge = $("<div class='mg-fly-judge'><span>What do you see?</span><button type='button'>Casualty" + (this.teamed ? " <kbd>Y</kbd>" : "") + "</button><button type='button'>No casualty" + (this.teamed ? " <kbd>O</kbd>" : "") + "</button>" + (this.teamed ? "<button type='button' class='unsure'>Not sure <kbd>U</kbd></button>" : "") + "</div>").hide().insertAfter(t.$el);
            t.$judge.find("button").each(function (n) {
                $(this).on("click", function () { var b = $(this); b.addClass("is-picked").siblings().removeClass("is-picked"); setTimeout(function () { self.judge(id, n === 2 ? "unsure" : n === 0); }, self.paced(500)); });
            });
        }
        if (there && !t.there) t.there = performance.now();
        if (!there) t.there = 0;
        var ready = t.there && performance.now() - t.there > this.paced(1500), said = w && this.verdicts[w.target];
        t.$box.toggleClass("is-on", !!(ready && t.warm)).toggleClass("is-none", said === false);
        t.$judge.toggle(!!ready && said === undefined);
    },
    /**
     * With teams, the answer by key, so that the hands stay on the throttle and stick: Y casualty, O no casualty, U not sure.
     * For the picture that asks, the chosen team's first.
     */
    answerKey: function (n) {
        var self = this, asking = _.filter(_.keys(this.tiles || {}), function (id) { var t = self.tiles[id]; return t.$judge && t.$judge.is(":visible"); });
        // With no picture waiting, Y and O answer the wingmen's detector instead: the same word overrules it, if it said otherwise
        if (!asking.length && n < 2 && this.overrulable()) return this.overrule(n === 0);
        if (!asking.length) return this.tell("No picture to answer");
        var id = _.find(asking, function (id) { return (self.teamOf(id) || {}).name === self.chosenTeam; }) || asking[0];
        this.tiles[id].$judge.find("button").eq(n).trigger("click");
    },
    judge: function (id, casualty) {
        var self = this, w = this.wingman(id), n = _.indexOf(this.wingIds, id) + 1, open = casualty === "unsure";
        if (!w || !w.target || this.verdicts[w.target] !== undefined) return;
        App.Flight.post("judge", open ? {token: this.token, wingman: id, unsure: true} : {token: this.token, wingman: id, casualty: casualty}).then(function (r) {
            if (r.unsure) self.unsure[r.mark] = true; else { self.verdicts[r.mark] = r.casualty; delete self.unsure[r.mark]; }
            self.announce((self.teamed ? self.teamOf(id).name : "Drone " + n) + ": " + (open ? "not sure, still open" : casualty ? "casualty confirmed" : "no casualty"));
        }, function (why) { self.tell(why); });
    },
    /**
     * The warmest thing near the middle of a thermal picture, where its camera is aimed: found in the picture itself, so that
     * the box says no more than the picture does. In parts of the picture's width and height; none when nothing stands out.
     */
    findWarm: function (t, c) {
        var now = performance.now();
        if (!this.asking && !this.teamed || !t.there || now - (t.looked || 0) < 120) return;
        t.looked = now;
        var W = 160, H = 90, small = this.warm || (this.warm = $("<canvas width='160' height='90'></canvas>")[0]), g = small.getContext("2d", {willReadFrequently: true});
        g.drawImage(c, c.width * 0.3, c.height * 0.3, c.width * 0.4, c.height * 0.4, 0, 0, W, H);
        var d = g.getImageData(0, 0, W, H).data, v = new Float32Array(W * H), mean = 0, most = 0, i;
        for (i = 0; i < v.length; i++) { v[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; mean += v[i] / v.length; most = Math.max(most, v[i]); }
        var best = null, line = (mean + most) / 2, done = new Uint8Array(W * H);
        if (most - mean > 40) for (i = 0; i < v.length; i++) {
            if (done[i] || v[i] < line) continue;
            var todo = [i], n = 0, a = {l: W, r: 0, t: H, b: 0};
            done[i] = 1;
            while (todo.length) {
                var p = todo.pop(), x = p % W, y = (p - x) / W;
                n++;
                a.l = Math.min(a.l, x); a.r = Math.max(a.r, x); a.t = Math.min(a.t, y); a.b = Math.max(a.b, y);
                [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (s) {
                    var q = (y + s[1]) * W + x + s[0];
                    if (x + s[0] >= 0 && x + s[0] < W && y + s[1] >= 0 && y + s[1] < H && !done[q] && v[q] >= line) { done[q] = 1; todo.push(q); }
                });
            }
            var off = Math.hypot((a.l + a.r) / 2 / W - 0.5, (a.t + a.b) / 2 / H - 0.5), score = n / (1 + 40 * off * off);
            if (n >= 4 && n < W * H / 6 && (!best || score > best.score)) best = {score: score, at: a};
        }
        if (!best) { if (now - (t.warmAt || 0) > 1200) t.warm = null; return; }
        t.warmAt = now;
        var to = {l: 0.3 + (best.at.l - 5) / W * 0.4, r: 0.3 + (best.at.r + 6) / W * 0.4, t: 0.3 + (best.at.t - 5) / H * 0.4, b: 0.3 + (best.at.b + 6) / H * 0.4};
        t.warm = t.warm ? _.object(_.map(to, function (x, k) { return [k, t.warm[k] + (x - t.warm[k]) * 0.35]; })) : to;
        // The middle of the picture is shown larger (flight.css)
        var by = 1.8, pc = function (x) { return ((0.5 + (x - 0.5) * by) * 100).toFixed(1) + "%"; }, w = t.warm;
        t.$box.css({left: pc(w.l), top: pc(w.t), width: ((w.r - w.l) * by * 100).toFixed(1) + "%", height: ((w.b - w.t) * by * 100).toFixed(1) + "%"});
    },

    // ----- What is shown -----
    readings: function (r) {
        var self = this, set = function (k, v) { this.$el.find("[data-v=" + k + "]").text(v); }.bind(this), s = r.swarm;
        if (!this.wingAsked) this.wing = {count: r.wingmen.length, shape: r.shape};
        this.wingIds = _.pluck(r.wingmen, "id");
        // Which one the keys are for, and whether what is locked is still there
        if (!_.contains(this.wingIds, this.chosen)) this.chosen = this.wingIds[0];
        if (this.locked && !_.findWhere(r.marks || [], {id: this.locked})) this.locked = null;
        (r.marks || []).forEach(function (m) {
            if (m.casualty !== undefined) self.verdicts[m.id] = m.casualty;
            if (m.unsure) self.unsure[m.id] = true; else delete self.unsure[m.id];
            // Found by those keeping watch, out of the pilot's own sight
            if (m.by && self.teamed) self.announce(m.by + ": possible casualty " + self.markName(m.id));
        });
        this.showWing();
        set("height", Math.round(r.height) + " m");
        set("speed", r.speed.toFixed(1) + " m/s");
        set("heading", ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(r.heading / 45) % 8] + " " + Math.round(r.heading) + "°");
        set("battery", Math.round(r.battery * 100) + "%");
        if (this.teamed) {
            this.teamNews(r.teams || []);
            if (this.contracts) this.contractNews(r);
            var live = _.filter(r.teams || [], function (t) { return t.members.length; });
            if (!_.findWhere(live, {name: this.chosenTeam})) { this.chosenTeam = live.length ? live[0].name : null; this.single = null; }
            if (this.single && !_.contains((_.findWhere(live, {name: this.chosenTeam}) || {members: []}).members, this.single)) this.single = null;
            this.$el.find(".mg-fly-swarm p").html(live.length ? live.map(function (t) { return self.teamBlock(t); }).join("") : "No teams yet. Press + to add one, or a button below.");
        }
        else this.news(r.wingmen);
        // With wingmen to send, the panel is about the wing alone
        if (this.teamed) return;
        if (this.marking) this.$el.find(".mg-fly-swarm p").html(this.wingIds.length ? this.wingIds.map(function (id, i) {
            var w = _.findWhere(r.wingmen, {id: id});
            // The one that the keys are for has a frame
            return "<span class='mg-fly-member" + (w.state === "formation" ? "" : " is-away") + (id === self.chosen ? " is-chosen" : "") + "'><b>" + (i + 1) + "</b>" + App.Flight.DOING[w.state] +
                "<i>" + (w.eta === undefined ? "" : self.clock(w.eta)) + "</i></span>";
        }).join("") : "No wingmen yet. Press + to add one.");
        else this.$el.find(".mg-fly-swarm p").text(s.busy + " working, " + s.idle + " waiting. " + (s.tasks === 0 ? "No tasks open."
            : s.tasks + (s.tasks === 1 ? " task open" : " tasks open") + (s.unattended ? ", " + s.unattended + " with no drone." : "."))
            + (s.scans ? " " + s.scans + (s.scans === 1 ? " scan" : " scans") + " to review." : ""));
    },
    frame: function (t) {
        var r = this.server, dt = Math.min(0.1, (t - (this.last || t)) / 1000);
        this.last = t;
        if (this.tilting) this.turnCamera(0, this.tilting * 40 * dt);
        if (!r) return;
        var m = App.SketchCamera.prototype.metres.call({centre: this.centre()}, r.lat, r.lng);
        // Answers come seven times a second: carry on at the last speed, and close the gap to where the drone really is
        var speed = this.state.get("simSpeed") || 1, age = Math.min(0.4, Math.max(0, (performance.now() - r.at) / 1000)) * speed;
        var want = {x: m[0] + r.east * age, y: m[1] + r.north * age, z: r.height, heading: r.heading}, s = this.shown || (this.shown = want);
        var k = 1 - Math.exp(-dt * 7), turn = ((want.heading - s.heading) % 360 + 540) % 360 - 180;
        s.x += r.east * speed * dt; s.y += r.north * speed * dt;
        s.x += (want.x - s.x) * k; s.y += (want.y - s.y) * k; s.z += (want.z - s.z) * k; s.heading += turn * k;
        var others = this.others(1 - Math.exp(-dt * 4));
        this.aidsFrame(dt);
        if (this.camera) {
            // The sketch turns and zooms as a companion's camera does, so that a held spot stays in the middle there too
            var eye = {x: s.x, y: s.y, z: s.z, heading: s.heading + (this.pan || 0), tilt: this.tilt, fov: App.SketchCamera.FIELD_OF_VIEW / (this.zoom || 1)}, live = this.live && this.live.on && this.live.canvas, v = live && this.live.view;
            if (v) {        // the labels go where the picture was drawn from, which is a little behind the drone
                var at = App.SketchCamera.prototype.metres.call({centre: this.centre()}, v[0], v[1]);
                eye = {x: at[0], y: at[1], z: v[2], heading: v[3], tilt: v[4], fov: v[5], roll: v[6]};
            }
            // Under a live picture the sketch can't be seen, and drawing it would slow the picture down
            if (live) this.camera.look(eye, live.width / live.height); else this.camera.draw(eye, others);
            this.names(others);
            if (this.marking) this.drawMarks(others, t);
            if (live && this.view === "cockpit") this.headUp(r, v);
        }
        this.drawMap(others);
    },
    /** The other drones and the places being searched, in metres. The drones glide by k (0 to 1) to where HARIS last had them. */
    others: function (k) {
        var self = this, before = this.lastOthers || {}, out = [], to = function (p) { return App.SketchCamera.prototype.metres.call({centre: self.centre()}, p.lat(), p.lng()); };
        this.state.agents.each(function (a) {
            if (a.getId() === self.id || a.get("hub")) return;
            var wing = _.contains(self.wingIds || [], a.getId()), p = to(a.getPosition()), ground = a.get("movement") === "GROUND" || a.get("movement") === "WATER" || a.get("type") === "programmed";
            out.push({id: a.getId(), x: p[0], y: p[1], z: ground ? 1 : Math.max(a.getAltitude(), a.getAltitude() === 3 ? 30 : 0), size: 3,
                wing: wing, colour: ground ? [0.95, 0.75, 0.2] : wing ? [0.5, 0.85, 0.3] : [0.98, 0.6, 0.15], heading: a.getHeading(), drone: !ground, canFly: App.Flight.canFly(a)});
        });
        out.forEach(function (o) {
            var b = before[o.id];
            if (b && Math.hypot(b.x - o.x, b.y - o.y) < 200) ["x", "y", "z"].forEach(function (c) { o[c] = b[c] + (o[c] - b[c]) * k; });
        });
        this.lastOthers = _.indexBy ? _.indexBy(out, "id") : _.object(_.pluck(out, "id"), out);
        this.state.tasks.each(function (t) {
            var p = to(t.getPosition());
            out.push({x: p[0], y: p[1], z: 2, size: 4, colour: [0.2, 0.55, 0.85], task: true});
        });
        return out;
    },
    /** The live picture fills the page, so its sides or its top and bottom may be cut off: how much larger it is than what shows, across and down. */
    cut: function () {
        if (!this.live || !this.live.on) return [1, 1];
        var c = this.live.canvas, more = c.width / c.height / (c.clientWidth / Math.max(1, c.clientHeight));
        return [Math.max(1, more), Math.max(1, 1 / more)];
    },
    names: function (others) {
        var self = this, seen = this.live && this.live.on && this.live.seen || {}, box = this.$el.find(".mg-fly-names"), camera = this.camera, html = "", cut = this.cut(), wide = cut[0], high = cut[1];
        others.forEach(function (o) {
            // Where possible casualties are shown, only the wing has names
            if (self.marking && !o.wing) return;
            var there = o.id && seen[o.id];     // where it is in the picture, if the companion says
            if (there) { var m = App.SketchCamera.prototype.metres.call({centre: self.centre()}, there[0], there[1]); o = _.extend({}, o, {x: m[0], y: m[1], z: there[2]});
                // Over steep hills the page's ground is too coarse for a height above it: from the camera's own height, when that is told
                var eye = self.live.view, e = eye && there.length > 3 && App.SketchCamera.prototype.metres.call({centre: self.centre()}, eye[0], eye[1]);
                if (e) o.z = camera.ground(e[0], e[1]) + eye[2] + there[3] - camera.ground(o.x, o.y); }
            var on = function (z) {
                var p = o.id && camera.locate(o.x, o.y, z), x = p && 0.5 + (p.x - 0.5) * wide, y = p && 0.5 + (p.y - 0.5) * high;
                return p && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? "style='left:" + (x * 100).toFixed(2) + "%;top:" + (y * 100).toFixed(2) + "%'" : null;
            };
            // From behind and from the cockpit wingmen are small: brackets show where. The one that the keys are for always has them
            var team = self.teamed && o.wing && self.teamOf(o.id);
            var chosen = self.marking && o.wing && (self.teamed ? (self.single ? o.id === self.single : (self.teamOf(o.id) || {}).name === self.chosenTeam) : o.id === self.chosen), marked = self.marking && o.wing;
            var mark = o.wing && (chosen || there && (self.view === "chase" || self.view === "cockpit")) && on(o.z), at = on(o.z + 1.5);
            if (mark && team) mark = mark.replace("style='", "style='--c:linear-gradient(" + self.colour(team.name) + "," + self.colour(team.name) + ");");
            if (mark) html += "<i " + (chosen ? "class='is-chosen' " : "") + mark + "></i>";
            if (at && team) at = at.replace("style='", "style='--team:" + self.colour(team.name) + ";");
            if (at) html += "<span " + (marked ? "class='is-wing" + (chosen ? " is-chosen" : "") + (team ? " is-teamed" : "") + "' " : "") + at + ">" + (marked ? "<b>" + self.tag(o.id) + "</b>" + _.escape(self.said(o.id, true).replace(/^\d+ ?/, "")).replace(/^(.+)$/, "&nbsp;$1&nbsp;") : _.escape(o.id + (o.wing ? " · wingman" : ""))) + "</span>";
        });
        if (html !== this.lastNames) box.html(this.lastNames = html);
    },

    // ----- Possible casualties, and the wingmen sent to them -----
    // Names on the display: a wingman is its number, from 1, in the order of their places
    wingman: function (id) { return this.server && _.findWhere(this.server.wingmen, {id: id}); },
    /** "2 OUTBOUND 0:18". Short: only its number while it is in formation. */
    said: function (id, short) {
        var w = this.wingman(id), n = this.tag(id);
        if (!w) return id;
        if (short && w.state === "formation") return String(n);
        var left = w.eta === undefined ? "" : " " + this.clock(Math.max(0, w.eta - (performance.now() - this.server.at) / 1000 * (this.state.get("simSpeed") || 1)));
        return n + " " + w.state.replace("-", " ").toUpperCase() + left;
    },
    caption: function (id) {
        var t = this.teamed && this.teamOf(id);
        var w = t && this.wingman(id), link = w && w.link !== undefined && w.link < 0.95 ? " · LINK " + Math.round(w.link * 100) + "%" : "";
        return t ? t.name.toUpperCase() + " · " + App.Flight.ROLES[t.role].toUpperCase() + " · " + this.said(id) + " · THERMAL" + link : (this.asking ? "DRONE " : "WINGMAN ") + this.said(id) + " · THERMAL";
    },
    /** A wingman's name on the display: its number from 1, or with teams its team's letter and its number in the team, A1. */
    tag: function (id) {
        var t = this.teamed && this.teamOf(id);
        return t ? t.name.charAt(0).toUpperCase() + (_.indexOf(t.members, id) + 1) : String(_.indexOf(this.wingIds, id) + 1);
    },
    /** The team that a wingman is in, as the last answer has it. */
    teamOf: function (id) {
        return this.server && _.find(this.server.teams || [], function (t) { return _.contains(t.members, id); });
    },
    colour: function (team) {
        var i = _.findIndex ? _.findIndex(this.teamList, {name: team}) : _.indexOf(_.pluck(this.teamList, "name"), team);
        return App.Flight.TEAM_COLOURS[Math.max(0, i) % App.Flight.TEAM_COLOURS.length];
    },
    /** With teams a possible casualty is #12, as C12 would read as the twelfth of Charlie. */
    markName: function (id) { return this.teamed && /^C\d+$/.test(id || "") ? "#" + id.slice(1) : id; },
    /** A team on the panel: its letter, name and job, what it is doing, and a pip for each of it. The chosen one is framed. */
    teamBlock: function (t) {
        var self = this, F = App.Flight, clock = t.eta === undefined ? "" : this.clock(Math.max(0, t.eta - (performance.now() - this.server.at) / 1000 * (this.state.get("simSpeed") || 1)));
        var verdict = t.target && this.verdicts[t.target], doing = F.TEAM_DOING[t.state] + (t.target ? " " + this.markName(t.target) : "") + (t.state === "on-scene" && verdict !== undefined ? verdict ? " · casualty" : " · clear" : t.state === "on-scene" && this.unsure[t.target] ? " · not sure" : "");
        var single = t.name === this.chosenTeam && this.single;
        var pips = t.members.map(function (id) { var w = self.wingman(id); return "<s class='is-" + (w ? w.state : "formation") + (id === single ? " is-picked" : "") + "' title='" + _.escape(self.tag(id) + " " + id) + "'></s>"; }).join("");
        // How much of what it sees reaches the jet, while it is away: four bars, and words when it is poor
        var link = t.state === "formation" || t.link === undefined ? "" : "<q class='" + (t.link < 0.3 ? "is-lost" : t.link < 0.7 ? "is-weak" : "") + "' title='Link " + Math.round(t.link * 100) + "%'>" +
            [0.15, 0.4, 0.65, 0.9].map(function (b) { return "<s" + (t.link >= b ? " class='is-on'" : "") + "></s>"; }).join("") + (t.link < 0.3 ? "NO LINK" : t.link < 0.7 ? "WEAK LINK" : "") + "</q>";
        return "<span class='mg-fly-team is-" + t.state + (t.name === this.chosenTeam ? " is-chosen" : "") + "' style='--team:" + this.colour(t.name) + "'><b>" + _.escape(t.name.charAt(0)) + "</b>" +
            "<span title='" + _.escape(F.ROLES[t.role] + ": " + F.ROLE_HINTS[t.role]) + "'><strong>" + _.escape(t.name) + "</strong> <small>" + F.ROLES[t.role].toUpperCase() + "</small><em>" + _.escape(doing) + "</em></span><i>" + clock + "</i><u>" + pips + (single ? "<em>" + this.tag(single) + " only</em>" : "") + link + "</u></span>";
    },
    /** As news, for a whole team: it has been sent, is there, or is coming back. */
    teamNews: function (teams) {
        var self = this, before = this.teamDoing;
        this.teamDoing = {};
        teams.forEach(function (t) {
            var was = before && before[t.name], now = self.teamDoing[t.name] = t.state + (t.target || "");
            if (!was || was === now || !t.members.length) return;
            var words = {outbound: t.name + " sent to " + self.markName(t.target), "on-scene": t.name + " on scene", returning: t.name + " called back", formation: t.name + " back in formation"}[t.state];
            if (words) self.announce(words);
        });
    },
    // ----- Contracts: for each find, a job offered to take or turn down (docs/hand-flight.md, "Contracts") -----
    /** What the wingmen do there, said as the pilot would: in the loop, on the loop, and only the casualties. */
    PROTOCOL_WORDS: {ask: ["ASK ME", "you decide from the picture"], tell: ["TELL ME", "they decide, you hear it and can overrule"], log: ["JUST LOG IT", "they decide; you hear only of a casualty"]},
    contractNews: function (r) {
        var self = this, o = r.offer || null, was = this.offered;
        if (o && this.pickedProtocol && this.pickedProtocol.mark !== o.mark) this.pickedProtocol = null;
        this.offered = o;
        if (o && (!was || was.mark !== o.mark)) this.announce("Offer: " + this.crew(o.wingmen) + " to " + this.markName(o.mark) + ", " + this.spokenTime(o.eta) + ", " + this.PROTOCOL_WORDS[o.protocol][0].toLowerCase());
        // What their detector made of it, said once: with just log it, only a casualty
        this.heardAuto = this.heardAuto || {};
        (r.contracts || []).forEach(function (c) {
            if (c.auto === undefined || self.heardAuto[c.mark]) return;
            self.heardAuto[c.mark] = true;
            if (c.protocol === "log" && !c.auto) return;
            self.announce(self.markName(c.mark) + ": they say " + (c.auto ? "casualty" : "clear") + ", " + Math.round(c.confidence * 100) + " percent" + (c.protocol === "tell" ? ". Y or O to answer" : ""));
        });
        this.running = r.contracts || [];
        this.showOffer();
    },
    /** A1 + B2, from the wingmen's ids. */
    crew: function (ids) { var self = this; return _.map(ids, function (id) { return self.tag(id); }).join(" + "); },
    /** How long the job's wingmen take: a find already inside their circle is "now", one too far to tell has no time. */
    etaText: function (s) { return s < 0 ? "—" : s < 5 ? "NOW" : this.clock(s); },
    spokenTime: function (s) { if (s < 0) return "time unknown"; if (s < 5) return "there now"; s = Math.round(s); return s < 60 ? s + " seconds" : Math.floor(s / 60) + " minute" + (s >= 120 ? "s" : "") + (s % 60 >= 15 ? " " + s % 60 : ""); },
    protocolOf: function (o) { return this.pickedProtocol && this.pickedProtocol.mark === o.mark ? this.pickedProtocol.protocol : o.protocol; },
    /** The card under the voice line: the job on offer, and below it the last word of a detector that can still be overruled. */
    showOffer: function () {
        var self = this, $c = this.$el.find(".mg-fly-job"), o = this.offered;
        if (!$c.length) {
            $c = $("<div class='mg-fly-job'></div>").appendTo(this.$el);
            $c.on("click", "button", function () { var a = $(this).data("a"); if (a === "take") self.contractAnswer(true); else if (a === "skip") self.contractAnswer(false); else if (a === "how") self.nextProtocol(); else self.overrule(a === "yes"); });
        }
        var html = "";
        if (o) {
            var p = this.protocolOf(o), w = this.PROTOCOL_WORDS[p];
            html += "<div class='is-offer'><b>" + _.escape(this.markName(o.mark)) + "</b><span>SEND " + _.escape(this.crew(o.wingmen)) + "</span><i>" + this.etaText(o.eta) + "</i>" +
                "<button type='button' data-a='how' class='how is-" + p + "' title='" + _.escape(w[1]) + "'>" + w[0] + " <kbd>B</kbd></button>" +
                "<button type='button' data-a='take'>Take <kbd>Z</kbd></button><button type='button' data-a='skip'>Not now <kbd>⇧Z</kbd></button>" +
                "<small>" + _.escape(w[1]) + (p === o.protocol && p !== "ask" ? " · offered because " + _.escape(o.why) : "") + "</small></div>";
        }
        var last = _.find(this.running.slice().reverse(), function (c) { return c.auto !== undefined && c.protocol === "tell" && c.overrule > 0; });
        if (last) html += "<div class='is-auto" + (last.auto ? " is-casualty" : "") + "'><b>" + _.escape(this.markName(last.mark)) + "</b><span>THEY SAY " + (last.auto ? "CASUALTY" : "CLEAR") + " " + Math.round(last.confidence * 100) + "%</span><i>" + this.clock(last.overrule) + "</i>" +
            "<button type='button' data-a='yes'>Casualty <kbd>Y</kbd></button><button type='button' data-a='no'>Clear <kbd>O</kbd></button></div>";
        $c.html(html).toggle(!!html);
    },
    /** Z takes the job on offer, as it stands; Shift Z turns it down, and that find isn't offered again. */
    contractAnswer: function (take) {
        var self = this, o = this.offered, V = App.FlightVoice;
        var say = function (words) { self.voiceSays(words); if (self.readouts && V) V.say(words, true); };
        if (!o) return say("NOTHING ON OFFER");
        var p = this.protocolOf(o);
        this.offered = null;
        this.showOffer();
        if (!take) { say("NOT NOW " + this.markName(o.mark)); return App.Flight.post("decline", {token: this.token, mark: o.mark}); }
        say(this.crew(o.wingmen) + " TO " + this.markName(o.mark) + ", " + this.PROTOCOL_WORDS[p][0]);
        App.Flight.post("contract", {token: this.token, mark: o.mark, wingmen: o.wingmen, protocol: p}).fail(function () { self.tell("Could not send them"); });
    },
    nextProtocol: function () {
        var o = this.offered, all = _.keys(this.PROTOCOL_WORDS);
        if (!o) return this.tell("Nothing on offer");
        this.pickedProtocol = {mark: o.mark, protocol: all[(_.indexOf(all, this.protocolOf(o)) + 1) % all.length]};
        this.voiceSays(this.PROTOCOL_WORDS[this.pickedProtocol.protocol][0]);
        this.showOffer();
    },
    /** G: the detector's last word, turned round while there is still time. */
    overrulable: function () { return _.find((this.running || []).slice().reverse(), function (c) { return c.auto !== undefined && c.overrule > 0; }); },
    /** The detector's last word, turned round (or given as said, which settles it) while there is still time. */
    overrule: function (casualty) {
        var self = this, last = this.overrulable();
        if (!last) return this.tell("Nothing to overrule");
        if (casualty === undefined) casualty = !last.auto;
        if (casualty === last.auto) { this.voiceSays("AGREED " + this.markName(last.mark) + ": " + (casualty ? "CASUALTY" : "CLEAR")); }
        App.Flight.post("overrule", {token: this.token, mark: last.mark, casualty: casualty}).then(function (r) {
            self.verdicts[r.mark] = r.casualty;
            if (r.casualty !== last.auto) self.voiceSays("OVERRULED " + self.markName(r.mark) + ": " + (r.casualty ? "CASUALTY" : "CLEAR"));
        }, function () { self.tell("Too late to overrule"); });
    },
    clock: function (seconds) {
        var s = Math.ceil(seconds);
        return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + s % 60;
    },
    far: function (metres) { return metres < 1000 ? Math.round(metres / 10) * 10 + " m" : (metres / 1000).toFixed(1) + " km"; },
    /** A line on the display for a moment, such as why a key did nothing. */
    tell: function (text) { this.told = {text: text.toUpperCase(), until: performance.now() + 2500}; },
    /** In a frame at the top of the view for a few seconds: a wingman has been sent, has arrived, or is on its way back. */
    news: function (wingmen) {
        var self = this, before = this.doing;
        this.doing = {};
        wingmen.forEach(function (w) {
            var n = _.indexOf(self.wingIds, w.id) + 1, name = (self.asking ? "Drone " : "Wingman ") + n, was = before && before[w.id], now = self.doing[w.id] = w.state + (w.target || "");
            if (!was || was === now) return;
            var words = {outbound: name + " sent to possible casualty", "on-scene": name + " on scene", returning: name + " called back", formation: name + " back in formation"}[w.state];
            if (words) self.announce(words);
        });
    },
    announce: function (words) {
        this.latest = {text: words.toUpperCase(), until: performance.now() + this.paced(4500)};
        if (this.readouts && App.FlightVoice) App.FlightVoice.say(words);
    },

    // ----- Voice (app/flight/voice.js): hold Space to talk, K for spoken callouts -----
    talk: function (down) {
        var self = this, V = App.FlightVoice;
        if (!V) return;
        if (down) {
            V.hold(true);
            this.hearing = {text: "", since: performance.now()};
            this.showVoice();
            V.listen(V.phrases(_.pluck(this.teamList, "name")), function (text) { self.hearing = null; V.hold(false); if (!self.stopped) self.heard(text); },
                function (text) { if (self.hearing) { self.hearing.text = text; self.showVoice(); } },
                function (why) { self.hearing = null; V.hold(false); self.voiceSays(why.toUpperCase(), true); });
        } else V.stop();
    },
    /** What was heard: read back, in words and on the display, then done. Anything unclear is not guessed at. */
    heard: function (text) {
        var self = this, V = App.FlightVoice, F = App.Flight;
        if (!text) return this.voiceSays("NOTHING HEARD");
        var teams = _.filter(this.server && this.server.teams || [], function (t) { return t.members.length; });
        var o = V.parse(text, {teams: _.pluck(this.teamList, "name"), members: _.object(_.pluck(teams, "name"), _.map(teams, function (t) { return t.members.length; }))});
        var mark = function (n) { var id = "C" + n; return _.findWhere(self.server.marks || [], {id: id}) ? id : null; };
        var team = o.team && _.findWhere(teams, {name: o.team}), member = team && o.member ? team.members[o.member - 1] : null;
        var say = function (words) { self.voiceSays(words); if (self.readouts) V.say(words, true); };
        if (o.act === "unknown") return say("SAY AGAIN");
        if (o.team && !team) return say("NO " + o.team.toUpperCase() + " WITH YOU");
        if (o.act === "send") {
            var to = o.mark === null ? this.locked : mark(o.mark);
            if (!to) return say(o.mark === null ? "NOTHING LOCKED" : "NO #" + o.mark);
            this.locked = to;
            say(o.readback);
            this.chosenTeam = team.name; this.single = member;
            return this.order("send", member ? {token: this.token, wingman: member, target: to} : {token: this.token, team: team.name, target: to});
        }
        if (o.act === "recall") {
            say(o.readback);
            return this.order("recall", member ? {token: this.token, wingman: member} : {token: this.token, team: team.name});
        }
        if (o.act === "answer") { say(o.readback); return this.answerKey(o.answer); }
        if (o.act === "lock") {
            if (o.mark === null) { this.lock(); return say(this.locked ? "LOCKED " + this.markName(this.locked) : "NOTHING TO LOCK"); }
            if (!mark(o.mark)) return say("NO #" + o.mark);
            this.locked = mark(o.mark);
            return say(o.readback);
        }
        if (o.act === "unlock") { this.locked = null; return say(o.readback); }
        if (o.act === "teams") { say(o.readback); return this.setTeams(Math.min(o.count, this.teamList.length)); }
        if (o.act === "again") return V.last ? V.say(V.last, true) : say("NOTHING TO REPEAT");
        if (o.act === "status") return say(_.map(o.team ? [team] : teams, function (t) {
            return t.name + " " + F.TEAM_DOING[t.state].toLowerCase() + (t.target ? " " + self.markName(t.target) : "") + (t.state !== "formation" && t.link < 0.3 ? ", no link" : t.state !== "formation" && t.link < 0.7 ? ", weak link" : "");
        }).join(". ") || "No teams");
        if (o.act === "accept" || o.act === "decline") return this.contractAnswer ? this.contractAnswer(o.act === "accept") : say("NOTHING TO " + o.act.toUpperCase());
    },
    /** The line under the top of the view: what is being heard, then what was understood. */
    voiceSays: function (words) { this.voiceLine = {text: words, until: performance.now() + 4000}; this.showVoice(); },
    showVoice: function () {
        var $v = this.$el.find(".mg-fly-voice");
        if (!$v.length) $v = $("<div class='mg-fly-voice' aria-live='polite'></div>").appendTo(this.$el);
        var line = this.hearing ? "● " + (this.hearing.text ? "\u201c" + this.hearing.text + "\u201d" : "LISTENING") : this.voiceLine && performance.now() < this.voiceLine.until ? this.voiceLine.text : "";
        $v.text(line).toggleClass("is-hearing", !!this.hearing).toggle(!!line);
    },

    /** Milliseconds that this many are at the simulation's speed, so that the pilot's steps keep their pace in a slowed one. */
    paced: function (ms) { return ms / (this.state.get("simSpeed") || 1); },

    // ----- One possible casualty at a time, and the pilot's answer -----
    /** Offers the nearest one ahead that has not been answered, some seconds after the last answer. */
    offer: function () {
        var self = this, now = performance.now(), free = this.free();
        if (this.locked) {
            if (this.picked) return;
            if (!_.contains(free, this.chosen)) { if (free.length) this.chosen = free[0]; else this.locked = null; }
            return;
        }
        if (!free.length || !this.live || !this.live.on || now < (this.offerAt || (this.offerAt = now + this.paced(3000)))) return;
        var next = _.min(_.filter(this.inView, function (m) { return m.shown && Math.abs(m.dx) < innerWidth * 0.42 && !self.answered[m.id] && !m.jobs; }), function (m) { return m.far; });
        if (!next || !next.id) return;
        this.locked = next.id;
        if (!_.contains(free, this.chosen)) this.chosen = free[0];
    },
    /** The wingmen that are with the pilot. */
    free: function () { return _.pluck(_.filter(this.server.wingmen, function (w) { return w.state === "formation"; }), "id"); },
    /** Yes or no, by key or by click. The button shows it for a moment before anything happens. */
    answer: function (yes) {
        var self = this, mark = this.locked;
        if (!mark || this.picked) return;
        this.picked = yes ? "yes" : "no";
        setTimeout(function () {
            if (self.stopped) return;
            if (yes) self.order("send", {token: self.token, wingman: self.chosen, target: mark});
            self.answered[mark] = true;
            self.picked = self.locked = null;
            self.offerAt = performance.now() + self.paced(6000);
        }, this.paced(600));
    },
    /** The question, above the possible casualty it is about, or at the edge when that is out of view. */
    drawAsk: function (W, H) {
        var self = this, m = this.locked && _.findWhere(this.inView, {id: this.locked}), $ask = this.$ask;
        if (!$ask) {
            $ask = this.$ask = $("<div class='mg-fly-ask' role='group'><b></b><small></small><div><button type='button' class='yes'>Yes</button><button type='button' class='no'>No</button></div></div>").hide().appendTo(this.$el);
            $ask.find("button").on("click", function () { self.answer($(this).hasClass("yes")); });
        }
        $ask.toggle(!!m);
        if (!m) return;
        var n = _.indexOf(this.wingIds, this.chosen) + 1;
        if ($ask.said !== n) $ask.find("b").text("Send drone " + ($ask.said = n) + "?");
        $ask.find("small").text("Possible casualty · " + this.far(m.far));
        $ask.find(".yes").toggleClass("is-picked", this.picked === "yes").end().find(".no").toggleClass("is-picked", this.picked === "no");
        var x = Math.max(150, Math.min(this.$el.find(".mg-fly-swarm")[0].offsetLeft - 140, W / 2 + m.dx)), y = Math.max(190, Math.min(H - 60, H / 2 + (m.shown ? m.dy : 0)));
        $ask[0].style.transform = "translate(" + x.toFixed(1) + "px," + (y - 34).toFixed(1) + "px) translate(-50%,-100%)";
    },
    /** X: locks the mark nearest the middle of the view, or lets go when that is the locked one. */
    lock: function () {
        var near = _.min(_.filter(this.inView || [], function (m) { return m.shown; }), function (m) { return m.fromMiddle; });
        if (!near || !near.id) { if (this.locked) this.locked = null; else this.tell("Nothing in view to lock"); return; }
        this.locked = near.id === this.locked ? null : near.id;
    },
    /** J: the next wingman. */
    choose: function () {
        var ids = this.wingIds || [];
        if (!ids.length) return this.tell("No wingmen");
        this.chosen = ids[(_.indexOf(ids, this.chosen) + 1) % ids.length];
    },
    /** J with teams: the next team. */
    chooseTeam: function () {
        var live = _.pluck(_.filter(this.server && this.server.teams || [], function (t) { return t.members.length; }), "name");
        if (!live.length) return this.tell("No teams");
        this.chosenTeam = live[(_.indexOf(live, this.chosenTeam) + 1) % live.length];
        this.single = null;
    },
    /** Shift J: one wingman of the chosen team, then the next, then the whole team again. */
    chooseSingle: function () {
        var t = this.server && _.findWhere(this.server.teams || [], {name: this.chosenTeam});
        if (!t || !t.members.length) return this.tell("No teams");
        var i = this.single ? _.indexOf(t.members, this.single) + 1 : 0;
        this.single = i < t.members.length ? t.members[i] : null;
    },
    sendTeam: function () {
        if (!this.chosenTeam) return this.tell("No teams");
        if (!this.locked) return this.tell("Nothing locked");
        if (this.single) return this.order("send", {token: this.token, wingman: this.single, target: this.locked});
        this.order("send", {token: this.token, team: this.chosenTeam, target: this.locked});
    },
    recallTeam: function () {
        var t = this.server && _.findWhere(this.server.teams || [], {name: this.chosenTeam});
        if (!t) return this.tell("No teams");
        if (this.single) {
            var w = this.wingman(this.single);
            if (!w || w.state === "formation") return this.tell(this.tag(this.single) + " is with you");
            return this.order("recall", {token: this.token, wingman: this.single});
        }
        if (t.state === "formation") return this.tell(t.name + " is with you");
        this.order("recall", {token: this.token, team: t.name});
    },
    sendWingman: function () {
        if (!this.chosen) return this.tell("No wingmen");
        if (!this.locked) return this.tell("Nothing locked");
        this.order("send", {token: this.token, wingman: this.chosen, target: this.locked});
    },
    recall: function () {
        var w = this.chosen && this.wingman(this.chosen);
        if (!w) return this.tell("No wingmen");
        if (w.state === "formation") return this.tell(this.said(w.id, true) + " is with you");
        this.order("recall", {token: this.token, wingman: w.id});
    },
    order: function (what, body) {
        var self = this;
        App.Flight.post(what, body).then(function (w) {
            // At once, and not only with the next answer to the sticks
            if (!self.server) return;
            if (body.team) { self.server.teams = self.server.teams.map(function (t) { return t.name === w.name ? w : t; }); self.teamNews(self.server.teams); return; }
            self.server.wingmen = self.server.wingmen.map(function (o) { return o.id === w.id ? w : o; });
            self.news(self.server.wingmen);
        }, function (why) { self.tell(why); });
    },

    /**
     * Over the picture, in the lines of a head-up display: a diamond on every possible casualty, an arrow at the edge for
     * those out of view, the lock, and what the wingmen are doing.
     */
    drawMarks: function (others, t) {
        var self = this, svg = this.$el.find(".mg-fly-marks")[0], W = svg.clientWidth, H = svg.clientHeight, cut = this.cut(), s = this.shown, camera = this.camera, out = "";
        var text = function (x, y, words, anchor, kind) { return "<text x='" + x.toFixed(1) + "' y='" + y.toFixed(1) + "' text-anchor='" + (anchor || "middle") + "'" + (kind ? " class='" + kind + "'" : "") + ">" + _.escape(words) + "</text>"; };
        var high = camera.ground(s.x, s.y) + s.z, taken = [], arrows = [], jobs = _.groupBy(_.filter(this.server.wingmen, function (w) { return w.target; }), "target");
        var marks = this.inView = (this.server.marks || []).map(function (m) {
            var at = App.SketchCamera.prototype.metres.call({centre: self.centre()}, m.lat, m.lng), p = camera.project(at[0], at[1], 0.5);
            var far = Math.hypot(at[0] - s.x, at[1] - s.y, high - camera.ground(at[0], at[1]));
            // From the middle of the page, in pixels. Out of view only the direction counts
            var o = {id: m.id, x: at[0], y: at[1], far: far, locked: m.id === self.locked, jobs: jobs[m.id], casualty: self.verdicts[m.id], dx: p.x * cut[0] * W / 2, dy: -p.y * cut[1] * H / 2};
            if (p.w > 0) { o.dx /= p.w; o.dy /= p.w; }
            o.shown = p.w > 0 && Math.abs(o.dx) < W / 2 - 14 && Math.abs(o.dy) < H / 2 - 14;
            o.fromMiddle = Math.hypot(o.dx, o.dy);
            return o;
        });
        if (this.asking) { this.offer(); marks.forEach(function (m) { m.locked = m.id === self.locked; }); }
        // The locked one first, then the nearest: they have the room for their words
        _.sortBy(marks, function (m) { return m.locked ? -1 : m.far; }).forEach(function (m) {
            if (self.asking && !m.locked && !m.jobs) return;      // only what the pilot is asked about, or has sent a drone to
            if (!self.asking && self.locked && !m.locked && !(self.teamed && (m.jobs || m.casualty !== undefined || self.unsure[m.id]))) return;      // with one chosen, the others would only be in the way
            if (!m.shown) { arrows.push(m); return; }
            var x = W / 2 + m.dx, y = H / 2 + m.dy, r = m.locked ? 15 : 8;
            var diamond = function (r) { return "M" + x.toFixed(1) + " " + (y - r).toFixed(1) + " l" + r + " " + r + " l" + -r + " " + r + " l" + -r + " " + -r + " z"; };
            // With teams the pilot's word shows in its shape: a filled diamond for a casualty, a ring for nothing there
            var team = self.teamed && m.jobs && self.teamOf(m.jobs[0].id), tint = team ? " style='stroke:" + self.colour(team.name) + "'" : "";
            if (self.teamed && m.casualty === false && !m.locked) out += "<circle class='mark is-clear' cx='" + x.toFixed(1) + "' cy='" + y.toFixed(1) + "' r='6'/>";
            else out += "<path class='mark" + (m.locked ? " is-locked" : "") + (self.teamed && m.casualty ? " is-casualty" : "") + (self.teamed && self.unsure[m.id] && m.casualty === undefined ? " is-unsure" : "") + "'" + tint + " d='" + diamond(r) + (m.locked ? " " + diamond(4) + "'/>" : "'/>");
            if (m.locked) {      // four corners round the diamond
                var c = "";
                [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (k) { c += "M" + (x + k[0] * 24).toFixed(1) + " " + (y + k[1] * 15).toFixed(1) + " V" + (y + k[1] * 24).toFixed(1) + " H" + (x + k[0] * 15).toFixed(1) + " "; });
                out += "<path class='is-locked' d='" + c + "'/>";
            }
            // The locked one's words are below it: a wingman on its way there has its own above
            var words = self.far(m.far), below = y + (m.locked ? 64 : 24);
            if (m.locked && !self.asking) out += text(x, y + 45, "POSSIBLE CASUALTY" + (self.teamed ? " " + self.markName(m.id) : ""), "middle", "is-locked");
            if (self.teamed && !m.locked) words = m.casualty === true ? "CASUALTY" : m.casualty === false ? "CLEAR" : m.auto !== undefined ? "THEY SAY " + (m.auto ? "CASUALTY" : "CLEAR") : self.unsure[m.id] ? "NOT SURE · " + words : team ? team.name.toUpperCase() + " · " + words : words;
            if (self.asking) {
                below = y + (m.locked ? 44 : 26);
                if (m.jobs) words = m.casualty === undefined ? "DRONE " + (_.indexOf(self.wingIds, m.jobs[0].id) + 1) + " · " + words : m.casualty ? "CASUALTY" : "NO CASUALTY";
            }
            if (m.locked || !_.some(taken, function (b) { return Math.abs(b[0] - x) < 56 && Math.abs(b[1] - below) < 16; })) { out += text(x, below, words); taken.push([x, below]); }
        });
        // Round an oval, clear of the panels, and the locked one's further out. Arrows that would lie on each other become one, with
        // the distance of the nearest
        var groups = [], panel = this.$el.find(".mg-fly-swarm")[0], room = Math.max(60, panel.offsetLeft - W / 2 - 24);
        arrows.forEach(function (m) {
            var way = Math.atan2(m.dy, m.dx) || 0, g = !m.locked && _.find(groups, function (g) { return !g.locked && Math.abs(Math.atan2(Math.sin(g.way - way), Math.cos(g.way - way))) < 0.22; });
            if (g) g.far = Math.min(g.far, m.far); else groups.push({way: way, far: m.far, locked: m.locked});
        });
        groups.forEach(function (g) {
            var ring = g.locked ? 0.35 : 0.27, wide = Math.min(room - (g.locked ? 0 : 140), W * ring), x = W / 2 + Math.cos(g.way) * wide, y = H / 2 + Math.sin(g.way) * H * ring, size = g.locked ? 1.4 : 1;
            var tx = W / 2 + Math.cos(g.way) * (wide - 46), ty = H / 2 + Math.sin(g.way) * (H * ring - 24) + 5;
            out += "<path class='mark" + (g.locked ? " is-locked" : "") + "' transform='translate(" + x.toFixed(1) + "," + y.toFixed(1) + ") rotate(" + (g.way * 180 / Math.PI).toFixed(1) + ") scale(" + size + ")' d='M12 0 L-4 -8 L0 0 L-4 8 z'/>" +
                text(tx, ty, self.far(g.far), "middle", g.locked ? "is-locked" : "");
        });
        if (this.asking) this.drawAsk(W, H);
        if (this.latest && performance.now() < this.latest.until) {
            var long = this.latest.text.length * 14 + 44, top = Math.max(H * 0.243, long / 2 > W / 2 - 520 ? this.belowGauges || 0 : 0);      // below the instruments when it would reach them
            out += "<rect class='news' x='" + (W / 2 - long / 2).toFixed(1) + "' y='" + top.toFixed(1) + "' width='" + long.toFixed(1) + "' height='42'/>" + text(W / 2, top + 29, this.latest.text, "middle", "news");
        }
        if (this.told && performance.now() < this.told.until) out += text(W / 2, H * 0.68, this.told.text, "middle", "is-locked");
        if (out !== this.lastMarks) svg.innerHTML = this.lastMarks = out;
        // Where the sent ones have been, for the small map: a point every second
        var trails = this.trails || (this.trails = {});
        others.forEach(function (o) {
            var w = o.wing && self.wingman(o.id);
            if (!w || w.state === "formation") { delete trails[o.id]; return; }
            var trail = trails[o.id] || (trails[o.id] = {points: [], at: 0});
            if (t - trail.at > 1000) { trail.points.push([o.x, o.y]); trail.at = t; if (trail.points.length > 400) trail.points.shift(); }
        });
        this.$el.find(".mg-fly-wingviews .is-sent").length && _.each(this.tiles, function (tile, id) { if (_.contains(self.sentCameras, id)) { tile.$el.toggleClass("is-there", (self.wingman(id) || {}).state === "on-scene"); var words = self.caption(id); if (tile.said !== words) tile.$el.find("figcaption").text(tile.said = words); self.judging(id, tile); } });
    },
    /** How many metres the small map shows: enough for the locked mark and the wingmen that are away. */
    mapMetres: function (others) {
        var self = this, s = this.shown, far = App.Flight.MAP_METRES / 2.3;
        if (this.marking) {
            // With teams the whole wing is wide enough to need room on the map, also in formation
            others.forEach(function (o) { var w = o.wing && self.wingman(o.id); if (w && (w.state !== "formation" || self.teamed)) far = Math.max(far, Math.hypot(o.x - s.x, o.y - s.y) * (self.teamed ? 1.25 : 1)); });
            (this.inView || []).forEach(function (m) { if (m.locked || m.jobs) far = Math.max(far, Math.hypot(m.x - s.x, m.y - s.y)); });
        }
        // The autopilot's circle, all of it
        if (this.autopilot) {
            var c = this.centre(), ax = (this.autopilot.lng - c.lng) * 111320 * Math.cos(c.lat * Math.PI / 180), ay = (this.autopilot.lat - c.lat) * 111320;
            far = Math.max(far, Math.hypot(ax - s.x, ay - s.y) + this.autopilot.radius);
        }
        // Across the map's width, which is more than its height: what is ahead or behind has to fit in the height too
        var tall = this.map && this.map.clientHeight ? Math.max(1, this.map.clientWidth / this.map.clientHeight) : 1, want = Math.min(far * 2.3 * (this.marking ? tall : 1), 20000);
        this.mapWide = this.mapWide ? this.mapWide * Math.pow(want / this.mapWide, 0.06) : want;      // glides to it
        return this.mapWide;
    },
    /** On the small map: the marks, where each sent wingman has been, and a line to where it is going. */
    mapMarks: function (g, others, w, h, scale) {
        var self = this, s = this.shown, px = function (x) { return w / 2 + (x - s.x) * scale; }, py = function (y) { return h / 2 - (y - s.y) * scale; };
        g.save();
        g.strokeStyle = g.fillStyle = this.chart ? "#0b6b34" : "#7dff9a";
        if (this.chart) { g.shadowColor = "#fff"; g.shadowBlur = 3; }
        others.forEach(function (o) {
            var trail = o.wing && self.trails && self.trails[o.id], man = o.wing && self.wingman(o.id), team = self.teamed && self.teamOf(o.id);
            if (!trail) return;
            if (team) g.strokeStyle = self.chart ? "#0d2a40" : self.colour(team.name);
            g.globalAlpha = 0.8; g.lineWidth = 1.5; g.setLineDash([]);
            g.beginPath();
            trail.points.forEach(function (p, i) { g[i ? "lineTo" : "moveTo"](px(p[0]), py(p[1])); });
            g.lineTo(px(o.x), py(o.y));
            g.stroke();
            var to = man.state === "outbound" ? _.findWhere(self.inView, {id: man.target}) : man.state === "returning" ? s : null;
            if (to) { g.globalAlpha = 0.6; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(px(o.x), py(o.y)); g.lineTo(px(to.x), py(to.y)); g.stroke(); }
        });
        g.setLineDash([]); g.globalAlpha = 1;
        (this.inView || []).forEach(function (m) {
            if (!m.locked && !((self.asking || self.teamed) && (m.jobs || m.casualty !== undefined))) return;      // the map is for the wing and where it is sent
            var x = px(m.x), y = py(m.y), r = 6;
            if (x < 4 || y < 4 || x > w - 4 || y > h - 4) return;
            g.lineWidth = 2;
            g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
            g.stroke();
            g.fill();
        });
        g.restore();
    },

    /** The same map as the main one, under the small map's drones. It is made once and kept, because each new one counts with Google. */
    mountMap: function () {
        var F = App.Flight, main = window.google && google.maps && simulator.views.map && simulator.views.map.map;
        if (!main) return;
        if (!F.chart) {
            var div = $("<div class='mg-fly-ground'></div>")[0], c = this.centre();
            this.$el.find(".mg-fly-chart").prepend(div);
            F.chart = {div: div, map: new google.maps.Map(div, {center: c, zoom: 14, isFractionalZoomEnabled: true, disableDefaultUI: true, gestureHandling: "none",
                keyboardShortcuts: false, clickableIcons: false, styles: main.get("styles"), mapTypeId: main.getMapTypeId()})};
        } else {
            this.$el.find(".mg-fly-chart").prepend(F.chart.div);
            F.chart.map.setMapTypeId(main.getMapTypeId());
        }
        this.$el.find(".mg-fly-chart").addClass("has-ground");
        this.chart = F.chart;
    },
    /** Puts the flown drone in the middle. The map is only asked again after a few pixels; until then its picture is slid along. */
    moveMap: function (w, wide) {
        var c = this.chart, s = this.shown, at = c.at, scale = w / wide, middle = this.centre(), across = Math.cos(middle.lat * Math.PI / 180);
        var dx = at && (at.x - s.x) * scale, dy = at && (s.y - at.y) * scale, k = at && scale / at.scale;
        if (!at || Math.abs(dx) > 4 || Math.abs(dy) > 4 || Math.abs(k - 1) > 0.02 || at.w !== w) {
            var to = {center: {lat: middle.lat + s.y / 111320, lng: middle.lng + s.x / (111320 * across)}, zoom: Math.log(scale * 40075016 * across / 256) / Math.LN2};
            if (c.map.moveCamera) c.map.moveCamera(to); else c.map.setOptions(to);
            c.at = {x: s.x, y: s.y, scale: scale, w: w};
            dx = dy = 0; k = 1;
        }
        c.div.style.transform = "translate(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px) scale(" + k.toFixed(4) + ")";
    },

    /** North up, with the flown drone in the middle. */
    drawMap: function (others) {
        var c = this.map, k = Math.min(window.devicePixelRatio || 1, 2), w = c.clientWidth, h = c.clientHeight, s = this.shown, g = c.getContext("2d");
        if (c.width !== Math.round(w * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
        g.setTransform(k, 0, 0, k, 0, 0);
        g.clearRect(0, 0, w, h);
        var wide = this.mapMetres(others), scale = w / wide, chart = this.chart;
        if (chart) this.moveMap(w, wide);
        if (this.marking) others = _.filter(others, function (o) { return o.wing; });      // our wing only
        var self = this;
        this.onMap = others.map(function (o) {
            var x = w / 2 + (o.x - s.x) * scale, y = h / 2 - (o.y - s.y) * scale, off = x < 8 || y < 8 || x > w - 8 || y > h - 8;
            return _.extend({px: Math.max(8, Math.min(w - 8, x)), py: Math.max(8, Math.min(h - 8, y)), off: off}, o);
        });
        // What the camera covers
        var v = this.live && this.live.on && this.live.view, half = (v && v[5] || App.SketchCamera.FIELD_OF_VIEW) / 2 * Math.PI / 180, a = ((v ? v[3] : s.heading) - 90) * Math.PI / 180;
        g.fillStyle = chart ? "rgba(13,42,64,.22)" : "rgba(255,255,255,.14)";
        g.beginPath(); g.moveTo(w / 2, h / 2); g.arc(w / 2, h / 2, 55, a - half, a + half); g.fill();
        this.onMap.forEach(function (o) {
            g.globalAlpha = o.off && !(self.marking && o.wing) ? 0.5 : 1;
            if (o.task) { g.fillStyle = chart ? "#0b5f8f" : "#3093c7"; g.fillRect(o.px - 3, o.py - 3, 6, 6); }
            else App.Flight.arrow(g, o.px, o.py, o.heading, o.wing ? self.teamed && self.teamOf(o.id) ? self.colour(self.teamOf(o.id).name) : "#8fe05a" : o.drone ? "#ffaf46" : "#d4dee1", self.marking ? 8 : 6, chart);
            if (self.marking && o.wing) {      // its number, on a disc beside it
                var n = _.indexOf(self.wingIds, o.id) + 1, side = n % 2 ? 1 : -1, team = self.teamed && self.teamOf(o.id);      // on the side it flies on, so that two close together stay apart
                if (o.px < 30) side = 1; else if (o.px > w - 30) side = -1;
                var x = o.px + 16 * side, y = Math.max(10, o.py - 6);
                g.fillStyle = "#0d2a40"; g.beginPath(); g.arc(x, y, team ? 10 : 8, 0, 7); g.fill();
                g.fillStyle = team ? self.colour(team.name) : "#8fe05a"; g.font = "600 " + (team ? 10 : 11) + "px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(self.tag(o.id), x, y + 0.5);
            }
        });
        g.globalAlpha = 1;
        if (this.marking) this.mapMarks(g, others, w, h, scale);
        this.mapAids(g, w, h, scale);
        App.Flight.arrow(g, w / 2, h / 2, s.heading, "#ffffff", 8, chart);
    },
    switchTo: function (e) {
        var r = this.map.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, F = App.Flight, state = this.state;
        var near = _.min(_.filter(this.onMap || [], function (o) { return o.canFly; }), function (o) { return Math.hypot(o.px - x, o.py - y); });
        if (!near || !near.id || Math.hypot(near.px - x, near.py - y) > 18) {
            // Anywhere else: the autopilot circles that point, as a waypoint is set on Arma 3's map
            var scale = this.map.clientWidth / (this.mapWide || 1);
            if (!this.driven) this.circleAt(this.shown.x + (x - this.map.clientWidth / 2) / scale, this.shown.y - (y - this.map.clientHeight / 2) / scale);
            return;
        }
        F.post("give-back", {token: this.token}).then(function () { return F.take(state, near.id); }, F.say);
    }
};

App.Flight.DOING = {formation: "In formation", outbound: "Going to look", "on-scene": "On scene", returning: "Coming back"};
App.Flight.TEAM_DOING = {formation: "In formation", outbound: "On its way to", "on-scene": "There at", returning: "Coming back"};

App.Flight.arrow = function (g, x, y, heading, colour, size, edge) {
    g.save();
    g.translate(x, y);
    g.rotate(heading * Math.PI / 180);
    g.fillStyle = colour;
    g.beginPath(); g.moveTo(0, -size); g.lineTo(size * 0.7, size * 0.8); g.lineTo(0, size * 0.4); g.lineTo(-size * 0.7, size * 0.8); g.closePath();
    // A dark edge, to stand out on the map
    if (edge) { g.strokeStyle = "#0d2a40"; g.lineWidth = 3; g.lineJoin = "round"; g.stroke(); }
    g.fill();
    g.restore();
};
