/* The phone page (phone.html): connects this phone to the remote's radio over Bluetooth, shows what the drone reports and says
 * it aloud, with no laptop. The Bluetooth is Chrome's Web Serial, which on Android reaches paired serial devices from Chrome
 * 137. This file is the only one that knows about it: see "On your phone, without the laptop" in docs/real-vehicles.md. */
(function () {
    "use strict";
    var $ = function (id) { return document.getElementById(id); };
    var BAUD = 115200, SILENT = 25000, SILENT_FLYING = 5000, AGAIN = 2000, OPENING = 20000;   // as fleet.py treats a stuck Bluetooth port
    var port = null, wanted = false, open = false, reader = null, writer = null, turn = 0, lastByte = 0, queue = [], trying = 0, trouble = "", lock = null;

    var drone = PhoneReader.create(function (text, urgent) { HarisVoice.say(text, urgent); said(text); }, function (name, facts, first) {
        HarisVoice.status(name, facts).forEach(said);
        if (first) { var s = HarisVoice.summary(name); HarisVoice.say(s); said(s); }
    }, send);
    var feed = PhoneMavlink.parser(function (m) { drone.message(m, Date.now()); });

    function said(text) { $("ph-said").textContent = text.replace(/G P S/g, "GPS"); }

    // ----- The Bluetooth link -----
    function why() {
        if (navigator.serial) return "";
        if (!window.isSecureContext) return "Chrome only allows Bluetooth on secure pages. Open this page at its https address.";
        return /iPhone|iPad/.test(navigator.userAgent) ? "iPhones and iPads don't let a web page use this kind of Bluetooth. Use an Android phone."
            : "This browser can't reach the remote's Bluetooth. Use Chrome on Android, version 137 or newer (Play Store, Chrome, Update).";
    }

    function send(bytes) {
        if (!open || !port.writable || queue.length > 20) return;           // one that doesn't get away is asked for again later
        queue.push(bytes);
        if (writer) return;
        var w = writer = port.writable.getWriter();
        (async function () { while (queue.length) await w.write(queue.shift()); })().catch(function () { queue = []; }).then(function () { letGo(w); if (writer === w) writer = null; });
    }

    function letGo(lock) { try { lock.releaseLock(); } catch (e) { /* let go already */ } }
    function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    /** Waits for a promise, but not for ever: a Bluetooth port whose other end has gone may never answer. */
    function within(ms, promise) {
        return Promise.race([promise, pause(ms).then(function () { throw new Error("no answer in " + ms / 1000 + " seconds"); })]);
    }

    /** Lets go of everything, so that the port can be opened again. A port with a read or a write still under way refuses to
     *  close, and one that isn't closed refuses to open, so both are broken off first. */
    async function shut(p) {
        var r = reader, w = writer;
        open = false; reader = writer = null; queue = [];
        if (r) { await within(1000, r.cancel()).catch(function () { /* gone */ }); letGo(r); }
        if (w) { await within(1000, w.abort()).catch(function () { /* gone */ }); letGo(w); }
        await within(3000, p.close()).catch(function () { /* it wasn't open */ });
    }

    /** Listens until told to stop, opening the port again whenever it drops. go numbers the tap on Connect that began this:
     *  a later tap takes over, even from one that is stuck. */
    async function keepListening(p, go) {
        while (wanted && go === turn) {
            trying = Date.now();
            try {
                await within(OPENING, p.open({baudRate: BAUD, bufferSize: 4096}));
                if (go !== turn) return;
                open = true; trouble = ""; lastByte = Date.now();
                reader = p.readable.getReader();
                for (;;) {
                    var r = await reader.read();
                    if (r.done) break;
                    lastByte = Date.now();
                    feed(r.value);
                }
            } catch (e) {
                if (go === turn) trouble = String(e && e.message || e);
            }
            if (go !== turn) return;
            await shut(p);
            if (wanted && go === turn) await pause(AGAIN);
        }
    }

    function serial() { return navigator.serial.requestPort(); }

    /** choose: a function that lets the person pick a radio. Without one, the serial port picked last time if there is one. */
    async function connect(choose) {
        HarisVoice.say("Readouts on");                                      // Chrome only lets a page speak once it has been tapped
        var known = choose ? [] : await navigator.serial.getPorts(), chosen;
        try {
            chosen = known.length === 1 ? known[0] : await (choose || serial)();
        } catch (e) {
            $("ph-hint").textContent = "No radio was chosen. If the list was empty, see below."
                + (e && e.name !== "NotFoundError" ? " (" + (e.message || e) + ")" : "");
            return draw();
        }
        $("ph-hint").textContent = trouble = "";
        $("ph-other").hidden = !navigator.serial;
        var go = ++turn;
        wanted = true;
        awake();
        draw();
        if (port) await shut(port);
        port = chosen;
        if (go === turn) keepListening(port, go);
    }

    function stop() {
        wanted = false;
        turn++;
        if (port) shut(port);
        if (lock) { lock.release(); lock = null; }
        draw();
    }

    /** The screen stays on: Chrome stops a page's work soon after the phone locks, and the readouts with it. */
    async function awake() {
        if (!wanted || lock || !navigator.wakeLock || document.visibilityState !== "visible") return;
        try {
            lock = await navigator.wakeLock.request("screen");
            lock.addEventListener("release", function () { lock = null; });
        } catch (e) { $("ph-hint").textContent = "The phone wouldn't keep its screen on (battery saver?). Touch it now and then: the readouts stop when it locks."; }
    }

    // ----- What is shown -----
    var MODES = {ALT_HOLD: "Alt Hold", AUTO: "Stored path", LAND: "Landing", RTL: "Returning", SMART_RTL: "Returning", POSHOLD: "Pos Hold"};
    function mode(m) { return !m ? "–" : MODES[m] || m.charAt(0) + m.slice(1).toLowerCase().replace(/_/g, " "); }
    function clock(s) { return Math.floor(s / 60) + ":" + ("0" + Math.floor(s % 60)).slice(-2); }
    function put(id, value, note, bad) {
        $(id).textContent = value;
        $(id + "-note").textContent = note || "";
        $(id).parentNode.className = bad ? "bad" : "";
    }

    function state(tone, word, more) { $("ph-state").className = "rg-state " + tone; $("ph-word").textContent = word; $("ph-why").textContent = more || ""; }

    function draw() {
        var now = Date.now(), v = drone.view(now), d = v.drone, can = !why();
        $("ph-setup").hidden = wanted;
        $("ph-live").hidden = !wanted;
        $("ph-connect").disabled = !can;
        $("ph-low").disabled = !PhoneLowEnergy.available();
        if (!wanted) return can || PhoneLowEnergy.available() ? state("", "Not connected", "The phone isn't listening to a radio.") : state("bad", "Not on this browser", why());
        var exact = trouble ? " (Chrome says: " + trouble + ")" : "";
        if (!open) state(now - trying > 8000 || trouble ? "bad" : "", d ? "Phone lost the remote" : "Connecting…", d ? "The drone may be fine: only the phone's Bluetooth is gone. Trying again by itself." + exact
            : trouble ? "The remote didn't answer. Is it switched on, and is the laptop's Bluetooth off? Trying again by itself." + exact : "Opening the remote's Bluetooth.");
        else if (!d) state("", v.radio ? "Remote on, no drone yet" : "Connected, nothing heard yet", v.radio ? "Put the drone down still and level, then connect its battery." : "Waiting for the remote's radio.");
        else if (d.quiet) state("bad", d.name + " not heard", "Nothing for " + Math.round(d.heard) + " seconds. " + (d.stored ? "It was flying its stored path, and goes on without the link. " : "") + "What is below is the last that arrived.");
        else if (d.low) state("bad", d.name + ": battery low", "It is landing by itself.");
        else if (d.armed) state("armed", d.name + " armed", d.complaints[0] || "");
        else if (d.complaints.length) state("weak", d.name + " not ready", d.complaints.join(". "));
        else if (d.ready) state("good", d.name + " ready to arm");
        else state("", d.name + " disarmed", d.gps === false ? "Waiting for GPS." : d.gps ? "Its own checks haven't passed yet." : "Waiting for its readings.");
        d = d || {};
        put("ph-battery", d.battery == null ? "–" : d.battery + "%", (d.volts ? d.volts.toFixed(1) + " V" : "") + (d.landsAt ? " · lands at " + d.landsAt + "%" : ""), d.battery != null && (d.battery < 30 || d.battery <= d.landsAt));
        put("ph-mode", mode(d.mode), d.armed ? "armed" : d.name ? "disarmed" : "");
        put("ph-gps", d.fix == null ? "–" : String(d.satellites), d.fix == null ? "" : "satellites" + (d.gps ? ", good" : d.fix >= 3 ? ", not good enough yet" : ", no position yet"), d.gps === false);
        put("ph-height", d.height == null ? "–" : (Math.round(d.height * 10) / 10 || 0).toFixed(1) + " m", "above take-off");
        put("ph-time", d.flying == null ? "–" : clock(d.flying), d.away == null ? "since arming" : "armed · " + Math.round(d.away) + " m away");
        put("ph-signal", v.signal.down == null ? "–" : v.signal.down + " dBm", v.signal.up == null ? "drone to remote" : "drone to remote · " + v.signal.up + " back", v.signal.down != null && v.signal.down < -93);
        var key = v.lines.map(function (l) { return l.at + l.text; }).join();
        if (key !== shown) {
            shown = key;
            $("ph-lines").replaceChildren.apply($("ph-lines"), v.lines.map(function (l) {
                var li = document.createElement("li"), t = document.createElement("time");
                t.textContent = new Date(l.at).toTimeString().slice(0, 8);
                li.className = l.bad ? "bad" : "";
                li.append(t, l.text);
                return li;
            }));
            $("ph-none").hidden = v.lines.length > 0;
        }
    }
    var shown = null;

    setInterval(function () {
        var now = Date.now();
        // A Bluetooth link can die without a word. The remote's module chatters every second, so silence means it has
        if (open && reader && now - lastByte > (drone.armed() ? SILENT_FLYING : SILENT)) { lastByte = now; reader.cancel().catch(function () { /* gone */ }); }
        if (wanted) drone.tick(now, open);
        draw();
    }, 500);

    // ----- Buttons, the voice, and working with no internet -----
    $("ph-connect").onclick = function () { connect(false); };
    $("ph-other").onclick = function () { connect(serial); };
    $("ph-low").onclick = function () { connect(PhoneLowEnergy.choose); };
    $("ph-stop").onclick = stop;
    $("ph-test").onclick = function () { HarisVoice.setOn(true); voice(); HarisVoice.say("Drone 1, battery 80 percent. This is a test"); };
    $("ph-speak").onchange = function () { HarisVoice.setOn(this.checked); if (this.checked) HarisVoice.say("Readouts on"); };
    function voice() {
        $("ph-speak").checked = HarisVoice.available() && HarisVoice.on();
        $("ph-speak").disabled = $("ph-test").disabled = !HarisVoice.available();
    }
    try { if (window.localStorage.getItem("haris-voice") === null) HarisVoice.setOn(true); } catch (e) { /* private window */ }
    HarisVoice.start({rank: 3});
    voice();
    document.addEventListener("visibilitychange", awake);
    if (navigator.serial) navigator.serial.getPorts().then(function (p) { $("ph-other").hidden = !p.length; });
    if (navigator.serviceWorker && window.isSecureContext) navigator.serviceWorker.register("phone-offline.js", {scope: "phone.html"}).then(function () { return navigator.serviceWorker.ready; })
        .then(function () { $("ph-offline").hidden = false; }).catch(function () { /* it still works with the internet */ });
    draw();
})();
