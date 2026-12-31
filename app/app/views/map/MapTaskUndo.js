// Ctrl+Z (Cmd+Z on a Mac) takes back the last task added on this page, then the one before, and so on.
// It notes every task HARIS answers it made for a POST from here (point tasks, patrols, regions) and removes the latest
// that still exists. Not while typing in a box, and not in the Classic look's study pages (they have no undo).
(function () {
    "use strict";
    var added = [];
    $(document).ajaxComplete(function (ev, xhr, settings) {
        if (!settings || String(settings.type).toUpperCase() !== "POST" || xhr.status !== 201) return;
        var url = String(settings.url || "").split("?")[0];
        if (!/^\/tasks(\/region|\/patrol)?$/.test(url)) return;
        var id = String(xhr.responseText || "").replace(/^Created new task\s*/, "").trim();
        if (/^[\w.-]{1,80}$/.test(id)) added.push(id);
    });
    function exists(id) {
        var sim = window.app || window.simulator;
        var tasks = sim && sim.state && sim.state.tasks;
        return !tasks || !!tasks.get(id);
    }
    document.addEventListener("keydown", function (e) {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
        var t = e.target, tag = t && t.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
        while (added.length && !exists(added[added.length - 1])) added.pop();
        var id = added.pop();
        if (!id) return;
        e.preventDefault();
        $.ajax({url: "/tasks/" + encodeURIComponent(id), type: "DELETE"}).done(function () {
            if (window.spop) spop({template: "Removed " + _.escape(id) + " <small>(Ctrl+Z)</small>", autoclose: 3000});
        }).fail(function () {
            if (window.spop) spop({template: "Could not remove " + _.escape(id), style: "warning", autoclose: 4000});
        });
    });
})();
