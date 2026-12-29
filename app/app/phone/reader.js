/* What the phone knows about the drone it hears, and what it says about it. Fed with messages from app/phone/mavlink.js and
 * told the time; gives phone.js the figures to show and app/voice.js the facts to speak. No browser parts and no Bluetooth,
 * so that an app could use it unchanged with its own way of reaching the radio. */
var PhoneReader = (function () {
    "use strict";
    var COPTERS = [2, 4, 13, 14, 15], ARDUPILOT = 3, RADIO = 68;
    var MODES = {0: "STABILIZE", 1: "ACRO", 2: "ALT_HOLD", 3: "AUTO", 4: "GUIDED", 5: "LOITER", 6: "RTL", 7: "CIRCLE", 9: "LAND", 11: "DRIFT", 13: "SPORT", 14: "FLIP",
        15: "AUTOTUNE", 16: "POSHOLD", 17: "BRAKE", 18: "THROW", 19: "AVOID_ADSB", 20: "GUIDED_NOGPS", 21: "SMART_RTL", 22: "FLOWHOLD", 23: "FOLLOW", 24: "ZIGZAG", 27: "AUTO_RTL", 28: "TURTLE"};
    var GYROS = 1, COMPASS = 4, CHECKS = 0x10000000;    // bits of SYS_STATUS
    var QUIET = 5000;           // as the laptop's test flight page
    var COMPLAINT = 45000;      // the drone repeats what stops it arming every 30 s
    var SATELLITES = 8, HDOP = 1.5;
    // A reading near its limit flickers. A fault is said at once, but counts as gone only after a while without it, and "ready
    // to arm" waits as long. One that keeps coming back in that time is said once more, as one that comes and goes.
    var GONE = 10000, GONE_FLICKERING = 30000, FLICKERS = 3, GPS_STEADY = 5000;
    var PACK = ["BATT_CAPACITY", "BATT_LOW_MAH"];       // together they give the charge at which it lands by itself
    // What to do about a complaint, where that is short enough to be said with it
    var HELP = [[/gyros? not calibrated/i, "put it down still, then unplug the battery and plug it in again"], [/gcs failsafe/i, "it misses the laptop, unplug the battery and plug it in again"]];

    function dbm(v) { return v === 255 ? null : Math.round(-120 + v * 70 / 254); }     // how mLRS packs them

    /** say(text, urgent): speaks. tell(name, facts): HarisVoice.status. send(bytes): to the radio. */
    function create(say, tell, send) {
        var d = null, radio = {seen: 0, down: null, up: null}, lines = [], asked = 0, lost = false, back = 0;

        function fresh(system) {
            return {system: system, name: "Drone " + system, heard: 0, first: 0, armed: false, armedAt: null, mode: null, battery: null, volts: null, fix: null, satellites: 0, hdop: null, height: null,
                at: null, from: null, boot: null, complaints: {}, faults: {}, gps: undefined, gpsGood: 0, wasReady: false, doubt: 0, health: {}, low: false, parts: {}, pack: {}, told: false, spoke: {}};
        }

        function line(now, text, bad) {
            if (lines.length && lines[0].text === text) { lines[0].at = now; return; }
            lines.unshift({at: now, text: text, bad: !!bad});
            lines.length = Math.min(lines.length, 40);
        }

        function complaint(text) {
            text = text.replace(/^(Compass|Gyro|Accel) \d+ /, "$1 ");       // which of several inside the drone doesn't matter here
            var help = HELP.filter(function (h) { return h[0].test(text); })[0];
            return text + (help ? ", " + help[1] : "");
        }

        function words(now, m) {
            // Long ones come in pieces of fifty letters
            var text = m.text;
            if (m.id) {
                var p = d.parts[m.id] = d.parts[m.id] || [];
                p[m.chunk] = m.text;
                if (m.text.length === 50) return;
                text = p.join("");
                delete d.parts[m.id];
            }
            text = text.trim();
            if (!text) return;
            line(now, text, m.severity <= 4);
            var refused = text.match(/^(PreArm|Arm): *(.*)$/i);
            if (refused) {
                if (/^pre/i.test(refused[1])) d.complaints[refused[2]] = now;
                else if (!d.spoke[text] || now - d.spoke[text] > 3000) { d.spoke[text] = now; say(d.name + ", not arming, " + speakable(complaint(refused[2])), true); }
                return;
            }
            var low = text.toLowerCase();
            if (d.armed && /battery/.test(low) && / is low| is critical|battery failsafe/.test(low)) { d.low = true; return; }
            // Anything else it calls an error or worse is said in its own words, though not over and over
            if (m.severity <= 3 && (!d.spoke[text] || now - d.spoke[text] > 30000)) { d.spoke[text] = now; say(d.name + ", " + speakable(text), true); }
        }

        function speakable(text) { return text.replace(/\bGPS\b/g, "G P S").replace(/\bEKF\d?\b/g, "position estimate").replace(/_/g, " "); }

        /** One message from the radio. */
        function message(m, now) {
            if (m.component === RADIO) {                    // the remote's own radio module, on whether or not a drone is
                radio.seen = now;
                if (m.name === "RADIO_STATUS") {
                    var none = m.rssi === 254 && m.remrssi === 254;     // what it reports with no drone at the other end
                    radio.down = none ? null : dbm(m.rssi); radio.up = none ? null : dbm(m.remrssi); radio.at = now;
                }
                return;
            }
            if (m.component !== 1) return;
            if (m.name === "HEARTBEAT" && COPTERS.indexOf(m.type) >= 0 && (!d || (d.system !== m.system && now - d.heard > QUIET))) { d = fresh(m.system); asked = 0; }
            if (!d || m.system !== d.system) return;
            d.heard = now;
            if (!d.first) d.first = now;
            if (m.boot !== undefined) {
                if (d.boot !== null && m.boot + 2000 < d.boot) { d.low = false; d.complaints = {}; d.faults = {}; d.wasReady = false; d.gps = undefined; d.gpsGood = 0; d.pack = {}; asked = 0; }      // switched off and on
                d.boot = m.boot;
            }
            if (m.name === "HEARTBEAT") {
                var armed = !!(m.base & 128);
                if (armed !== d.armed) { d.armedAt = armed ? now : null; d.from = armed ? d.at : null; d.complaints = {}; d.faults = {}; d.wasReady = false; }
                d.armed = armed;
                d.mode = m.autopilot === ARDUPILOT ? MODES[m.custom] || "mode " + m.custom : null;
            } else if (m.name === "SYS_STATUS") {
                d.battery = m.battery >= 0 ? m.battery : null;
                d.volts = m.millivolts && m.millivolts !== 65535 ? m.millivolts / 1000 : null;
                var judge = function (bit) { return m.present & bit && m.enabled & bit ? !!(m.health & bit) : null; };
                d.health = {gyros: judge(GYROS), compass: judge(COMPASS), checks: judge(CHECKS)};
                if (d.health.checks) d.complaints = {};
            } else if (m.name === "GPS_RAW_INT") {
                d.fix = m.fix; d.satellites = m.satellites === 255 ? 0 : m.satellites; d.hdop = m.eph === 65535 ? null : m.eph / 100;
            } else if (m.name === "GLOBAL_POSITION_INT") {
                d.height = m.height;
                if (m.lat || m.lng) d.at = [m.lat, m.lng];
                if (d.armed && !d.from && d.fix >= 3) d.from = d.at;
            } else if (m.name === "PARAM_VALUE") d.pack[m.setting] = m.value;
            else if (m.name === "STATUSTEXT") words(now, m);
        }

        function landsAt() {
            var c = d.pack.BATT_CAPACITY, low = d.pack.BATT_LOW_MAH;
            return c > 0 && low > 0 ? Math.round(100 * low / c) : null;
        }

        function complaints(now) {
            var all = Object.keys(d.complaints).filter(function (t) { return now - d.complaints[t] < COMPLAINT; }).map(complaint);
            // The drone shows a sick sensor at once, and puts it into words only every half minute
            if (d.health.compass === false && !all.some(function (t) { return /compass/i.test(t); })) all.push("Compass not healthy");
            if (d.health.gyros === false && !all.some(function (t) { return /gyro/i.test(t); })) all.push("Gyros not healthy");
            // Its checks can stop passing up to half a minute before it says why
            if (d.wasReady && d.health.checks === false && d.gps && !all.length) { d.doubt = d.doubt || now; if (now - d.doubt > 3000) all.push("its own checks stopped passing"); }
            else d.doubt = 0;
            return held(all, now);
        }

        /** The faults there are now, and those that went away too recently to be sure. */
        function held(present, now) {
            present.forEach(function (t) {
                var f = d.faults[t] = d.faults[t] || {times: 0, there: false};
                if (!f.there) f.times++;
                f.last = now;
            });
            return Object.keys(d.faults).sort().filter(function (t) {
                var f = d.faults[t];
                f.there = present.indexOf(t) >= 0;
                if (now - f.last < (f.times >= FLICKERS ? GONE_FLICKERING : GONE)) return true;
                delete d.faults[t];
                return false;
            }).map(function (t) { return d.faults[t].times >= FLICKERS ? t + ", comes and goes" : t; });
        }

        /** Good enough for Loiter and the fence. Once it is, it must get clearly worse to stop being so. */
        function gps(now) {
            if (d.fix === null) return undefined;
            var slack = d.gps ? 1 : 0;
            var good = d.fix >= 3 && d.satellites >= SATELLITES - slack && d.hdop !== null && d.hdop <= HDOP + 0.3 * slack;
            d.gpsGood = good ? d.gpsGood || now : 0;
            d.gps = good && (!!d.gps || now - d.gpsGood >= GPS_STEADY);
            return d.gps;
        }

        function away() {
            if (!d.at || !d.from) return null;
            var k = Math.PI / 180 * 6371000;
            return Math.hypot((d.at[0] - d.from[0]) * k, (d.at[1] - d.from[1]) * k * Math.cos(d.at[0] * Math.PI / 180));
        }

        function facts(now) {
            var position = gps(now), bad = complaints(now), ready = !d.armed && position === true && !bad.length && d.health.checks !== false;
            if (ready) d.wasReady = true;
            return {quiet: now - d.heard > QUIET, armed: d.armed, mode: d.mode, battery: d.battery, landsAt: landsAt(), low: d.low, stored: d.armed && d.mode === "AUTO", gps: position, satellites: d.satellites,
                complaints: bad, ready: ready, control: "pilot"};
        }

        /** Once a second or so: asks for what is missing and speaks what has changed. connected: is the radio itself there? */
        function tick(now, connected) {
            // The phone losing the remote is not the remote losing the drone, and must not sound like it
            var gone = !connected || (radio.seen > 0 && now - radio.seen > QUIET && (!d || now - d.heard > QUIET));
            if (gone !== lost && d && d.told) say(gone ? "The phone has lost the remote's Bluetooth. No readouts" : "The phone hears the remote again", true);
            if (lost && !gone) back = now;
            lost = gone;
            if (gone || !d) return;
            if (d.heard < back && now - back < QUIET) return;       // just reconnected: the drone's next message is on its way
            if (now - d.heard < QUIET ? now - asked > (missing() ? 3000 : 30000) : now - asked > 3000) {
                asked = now;
                send(PhoneMavlink.every(d.system, 33, 2)); send(PhoneMavlink.every(d.system, 1, 0.5)); send(PhoneMavlink.every(d.system, 24, 1));
                PACK.forEach(function (p) { if (d.pack[p] === undefined) send(PhoneMavlink.setting(d.system, p)); });
            }
            var f = facts(now);
            if (!d.told) {                                  // first where things stand, in one breath; from then on, changes
                if (now - d.first < 6000 && (d.battery === null || d.fix === null)) return;
                d.told = true;
                f.complaints = [];
                tell(d.name, f, true);
                return;
            }
            tell(d.name, f, false);
        }

        function missing() { return d.battery === null || d.fix === null || d.height === null || PACK.some(function (p) { return d.pack[p] === undefined; }); }

        /** Everything the page shows, or null for the drone if none has been heard. */
        function view(now) {
            var signal = radio.at && now - radio.at < 5000 ? {down: radio.down, up: radio.up} : {down: null, up: null};
            var out = {radio: radio.seen > 0 && now - radio.seen < QUIET, signal: signal, lines: lines, drone: null};
            if (!d) return out;
            out.drone = facts(now);
            out.drone.name = d.name; out.drone.heard = (now - d.heard) / 1000; out.drone.volts = d.volts; out.drone.fix = d.fix; out.drone.hdop = d.hdop; out.drone.height = d.height;
            out.drone.away = away(); out.drone.flying = d.armedAt ? (now - d.armedAt) / 1000 : null;
            return out;
        }

        return {message: message, tick: tick, view: view, armed: function () { return !!(d && d.armed); }};
    }

    return {create: create};
})();
