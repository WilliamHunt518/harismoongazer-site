/* The little of MAVLink that the phone's readouts need: finding whole messages in the bytes from a radio, and asking for some.
 * No browser parts, so that it runs under Node (tools/check_phone.js) and could move into an app as it is.
 *
 * It can write two messages: "send me this reading so often" and "tell me the value of this setting". There is nothing here
 * that arms, flies or changes a setting, and no heartbeat. The last matters: a drone that has heard a ground station's
 * heartbeat takes its silence for a lost laptop and stops in the air (FS_GCS_ENABLE), and phones fall asleep. */
var PhoneMavlink = (function () {
    "use strict";

    // By message number: name, the seed of its checksum, its shortest and longest payload, and how to read it
    var KNOWN = {
        0: ["HEARTBEAT", 50, 9, 9, function (d) { return {custom: d.getUint32(0, true), type: d.getUint8(4), autopilot: d.getUint8(5), base: d.getUint8(6)}; }],
        1: ["SYS_STATUS", 124, 31, 43, function (d) {
            return {present: d.getUint32(0, true), enabled: d.getUint32(4, true), health: d.getUint32(8, true), millivolts: d.getUint16(14, true), battery: d.getInt8(30)};
        }],
        22: ["PARAM_VALUE", 220, 25, 25, function (d) { return {value: d.getFloat32(0, true), setting: text(d, 8, 16)}; }],
        24: ["GPS_RAW_INT", 24, 30, 52, function (d) { return {eph: d.getUint16(20, true), fix: d.getUint8(28), satellites: d.getUint8(29)}; }],
        33: ["GLOBAL_POSITION_INT", 104, 28, 28, function (d) {
            return {boot: d.getUint32(0, true), lat: d.getInt32(4, true) / 1e7, lng: d.getInt32(8, true) / 1e7, height: d.getInt32(16, true) / 1000};
        }],
        109: ["RADIO_STATUS", 185, 9, 9, function (d) { return {rssi: d.getUint8(4), remrssi: d.getUint8(5)}; }],
        253: ["STATUSTEXT", 83, 51, 54, function (d) { return {severity: d.getUint8(0), text: text(d, 1, 50), id: d.getUint16(51, true), chunk: d.getUint8(53)}; }]
    };

    function text(d, at, most) {
        var s = "";
        for (var i = 0; i < most && d.getUint8(at + i); i++) s += String.fromCharCode(d.getUint8(at + i));
        return s;
    }

    function checksum(bytes, from, to, seed) {
        var crc = 0xffff, add = function (b) {
            b ^= crc & 0xff;
            b = (b ^ (b << 4)) & 0xff;
            crc = ((crc >> 8) ^ (b << 8) ^ (b << 3) ^ (b >> 4)) & 0xffff;
        };
        for (var i = from; i < to; i++) add(bytes[i]);
        add(seed);
        return crc;
    }

    /** Takes bytes as they come, in pieces of any size, and calls got({name, system, component, ...}) for each whole message
     *  it knows. Anything else, noise included, is stepped over. */
    function parser(got) {
        var kept = new Uint8Array(0);
        return function (more) {
            var b = new Uint8Array(kept.length + more.length), i = 0;
            b.set(kept); b.set(more, kept.length);
            while (i < b.length) {
                if (b[i] !== 0xfd && b[i] !== 0xfe) { i++; continue; }
                var two = b[i] === 0xfd, head = two ? 10 : 6, left = b.length - i;
                if (left < head) break;
                var length = b[i + 1], id = two ? b[i + 7] | b[i + 8] << 8 | b[i + 9] << 16 : b[i + 5], known = KNOWN[id];
                if (!known || length > known[3] || (!two && length !== known[2])) { i++; continue; }
                var end = i + head + length, whole = end + 2 + (two && b[i + 2] & 1 ? 13 : 0);     // a signature follows some
                if (b.length < whole) break;
                if (checksum(b, i + 1, end, known[1]) !== (b[end] | b[end + 1] << 8)) { i++; continue; }
                var full = new Uint8Array(known[3]);                        // the second version leaves off zeros at the end
                full.set(b.subarray(i + head, end));
                var m = known[4](new DataView(full.buffer));
                m.name = known[0]; m.system = b[i + (two ? 5 : 3)]; m.component = b[i + (two ? 6 : 4)];
                i = whole;
                got(m);
            }
            kept = b.slice(i);
        };
    }

    // The phone calls itself number 254. The laptop is 255, which is the one whose silence the drone acts on
    var ME = 254, sequence = 0;

    function pack(id, seed, payload) {
        var n = payload.length;
        while (n > 1 && !payload[n - 1]) n--;                               // zeros at the end are left off
        payload = payload.subarray(0, n);
        var out = new Uint8Array(12 + payload.length);
        out.set([0xfd, payload.length, 0, 0, sequence++ & 255, ME, 190, id, 0, 0]);
        out.set(payload, 10);
        var crc = checksum(out, 1, 10 + payload.length, seed);
        out[10 + payload.length] = crc & 255; out[11 + payload.length] = crc >> 8;
        return out;
    }

    /** Asks a drone to send message number `id` so many times a second. */
    function every(system, id, hertz) {
        var p = new Uint8Array(33), d = new DataView(p.buffer);
        d.setFloat32(0, id, true); d.setFloat32(4, 1e6 / hertz, true);
        d.setUint16(28, 511, true);                                         // MAV_CMD_SET_MESSAGE_INTERVAL
        p[30] = system; p[31] = 1;
        return pack(76, 152, p);
    }

    /** Asks a drone for the value of one setting. */
    function setting(system, name) {
        var p = new Uint8Array(20);
        new DataView(p.buffer).setInt16(0, -1, true);
        p[2] = system; p[3] = 1;
        for (var i = 0; i < name.length; i++) p[4 + i] = name.charCodeAt(i);
        return pack(20, 214, p);
    }

    return {parser: parser, every: every, setting: setting, checksum: checksum};
})();
