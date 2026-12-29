/* The phone page (phone.html): connects this phone to the remote's radio over Bluetooth, shows what the drone reports and says
 * it aloud, with no laptop. The Bluetooth is Chrome's Web Serial, which on Android reaches paired serial devices from Chrome
 * 137. This file is the only one that knows about it: see "On your phone, without the laptop" in docs/real-vehicles.md. */
(function () {
    "use strict";
    var $ = function (id) { return document.getElementById(id); };
    var BAUD = 115200, SILENT = 25000, SILENT_FLYING = 5000, AGAIN = 2000;   // as fleet.py treats a stuck Bluetooth port
    var port = null, wanted = false, open = false, reader = null, writing = null, lastByte = 0, queue = [], trying = 0, trouble = "", lock = null;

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
        if (writing) return;
        var w = port.writable.getWriter();
        writing = (async function () { while (queue.length) await w.write(queue.shift()); })().catch(function () { queue = []; }).then(function () { w.releaseLock(); writing = null; });
    }

    async function keepListening() {
        while (wanted) {
            trying = Date.now();
            try {
                await port.open({baudRate: BAUD, bufferSize: 4096});
                open = true; trouble = ""; lastByte = Date.now();
                reader = port.readable.getReader();
                for (;;) {
                    var r = await reader.read();
                    if (r.done) break;
                    lastByte = Date.now();
                    feed(r.value);
                }
            } catch (e) {
                if (!open) trouble = String(e && e.message || e);
            }
            open = false;
            if (reader) { try { reader.releaseLock(); } catch (e) { /* already let go */ } reader = null; }
            if (writing) await Promise.race([writing, pause(1000)]);
            try { await port.close(); } catch (e) { /* it wasn't open */ }
            if (wanted) await pause(AGAIN);
        }
    }

    function pause(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

    var running = null;
    async function connect(choose) {
        HarisVoice.say("Readouts on");                                      // Chrome only lets a page speak once it has been tapped
        var known = choose ? [] : await navigator.serial.getPorts();
        try {
            port = known.length === 1 ? known[0] : await navigator.serial.requestPort();
        } catch (e) {
            if (!e || e.name !== "NotFoundError") trouble = String(e && e.message || e);
            $("ph-hint").textContent = "No radio was chosen. If the list was empty, pair the remote in the phone's Bluetooth settings first.";
            return draw();
        }
        $("ph-hint").textContent = "";
        wanted = true;
        awake();
        draw();
        if (running) await running;
        running = keepListening();
        await running;
        running = null;
    }

    function stop() {
        wanted = false;
        if (reader) reader.cancel().catch(function () { /* gone */ });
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
    var MODES = {ALT_HOLD: "Alt Hold", LAND: "Landing", RTL: "Returning", SMART_RTL: "Returning", POSHOLD: "Pos Hold"};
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
        if (!wanted) return can ? state("", "Not connected", "The phone isn't listening to a radio.") : state("bad", "Not on this browser", why());
        if (!open) state(now - trying > 8000 || trouble ? "bad" : "", d ? "Phone lost the remote" : "Connecting…", d ? "The drone may be fine: only the phone's Bluetooth is gone. Trying again by itself."
            : trouble ? "The remote didn't answer. Is it switched on, and is the laptop's Bluetooth off? Trying again by itself." : "Opening the remote's Bluetooth.");
        else if (!d) state("", v.radio ? "Remote on, no drone yet" : "Connected, nothing heard yet", v.radio ? "Put the drone down still and level, then connect its battery." : "Waiting for the remote's radio.");
        else if (d.quiet) state("bad", d.name + " not heard", "Nothing for " + Math.round(d.heard) + " seconds. What is below is the last that arrived.");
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
    $("ph-other").onclick = function () { connect(true); };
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
