/* The remote's radio by Bluetooth LE. Its HC-04 module offers the same bytes two ways: as a classic serial port, which needs
 * pairing first, and as a low energy service (FFE0, one characteristic FFE1; the maker's manual, version 2.5). This dresses
 * the second up as the first, so that phone.js opens, reads, writes and closes either in the same way. */
var PhoneLowEnergy = (function () {
    "use strict";
    var SERVICE = 0xffe0, DATA = 0xffe1, PIECE = 20;        // bytes in one write: what every LE link takes

    function choose() {
        return navigator.bluetooth.requestDevice({optionalServices: [SERVICE],
            filters: [{namePrefix: "Matek"}, {namePrefix: "mLRS"}, {namePrefix: "HC-04"}, {services: [SERVICE]}, {services: [0xfff0]}]}).then(port);
    }

    function port(device) {
        var me = {readable: null, writable: null}, end = null;
        me.open = async function () {
            var data = await (await (await device.gatt.connect()).getPrimaryService(SERVICE)).getCharacteristic(DATA), over = false;
            var heard, gone;
            me.readable = new ReadableStream({
                start: function (c) {
                    heard = function () { var v = data.value; if (!over) c.enqueue(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))); };
                    gone = function () { if (!over) { over = true; c.error(new Error("the Bluetooth connection dropped")); } };
                },
                cancel: function () { over = true; }
            });
            me.writable = new WritableStream({write: async function (bytes) {
                for (var i = 0; i < bytes.length; i += PIECE) {
                    var piece = bytes.slice(i, i + PIECE);
                    await (data.properties.writeWithoutResponse ? data.writeValueWithoutResponse(piece) : data.writeValueWithResponse(piece));
                }
            }});
            data.addEventListener("characteristicvaluechanged", heard);
            device.addEventListener("gattserverdisconnected", gone);
            end = function () {
                over = true;
                data.removeEventListener("characteristicvaluechanged", heard);
                device.removeEventListener("gattserverdisconnected", gone);
            };
            await data.startNotifications();
        };
        me.close = async function () {
            if (end) end();
            end = me.readable = me.writable = null;
            device.gatt.disconnect();
        };
        return me;
    }

    return {available: function () { return !!navigator.bluetooth; }, choose: choose};
})();
