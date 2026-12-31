/**
 * HARIS Moongazer launch page: showcase tiles (from showcase/showcase.json), sandbox, and a searchable list of all
 * scenario files.
 *
 * Each tile offers "Play it yourself" (launch the scenario) and "Watch an example" (a recorded run of the selected
 * variant, from replays/index.json; hidden when there is no recording).
 *
 * Online demo (window.MG_DEMO, set by the GitHub Pages build): there is no server, so Play opens the scenario on the
 * live demo server instead, Watch plays the recording here, and the parts that need a live server are hidden.
 * On a public server, Watch opens the recording on the Pages demo so a visitor doesn't hold a simulator while watching.
 *
 * Main menu (a HARIS of one's own, not hosted): the demos grouped by what they show and the tool pages, from
 * launcher/launcher.json, a search over all of it, and a "now running" bar that goes back to the loaded mission's own
 * page and offers the pages that go with it. The online demo (hosted mode or the Pages build) shows only the studies.
 */
var MG_LIVE_DEMO = "https://haris-moongazer.fly.dev/";
var MG_PAGES_DEMO = "https://harismoongazer.uk/app/";

function menuInit() {
    var demo = !!window.MG_DEMO;
    var recordings = {};  // scenario file -> replay id
    var localHost = /^(localhost|127\.0\.0\.1|\[::1\]|)$/.test(window.location.hostname);
    var watchUrl = function (fileName) {
        var id = recordings[fileName];
        if (!id) return null;
        var page = "sandbox.html?replay=" + encodeURIComponent(id);
        return (demo || localHost) ? page : MG_PAGES_DEMO + page;
    };
    var playUrl = function (fileName) {
        return MG_LIVE_DEMO + "play?scenario=" + encodeURIComponent(fileName);
    };
    var showError = function (msg) {
        var el = $("#loadScenarioErrorText");
        el.text(msg).fadeIn(200);
        setTimeout(function () { el.fadeOut(300); }, 3500);
    };

    // One launch per page: a second click (or a click on another tile) while one is loading is ignored,
    // otherwise the later scenario silently replaces the first on the server.
    // opts.page: open this page instead of the scenario's own; opts.start: start the clock first, for a page that has no
    // start button of its own (the handover page). Loading replaces whatever mission is loaded.
    var launching = false;
    var launchScenario = function (fileName, button, opts) {
        opts = opts || {};
        if (demo) {
            window.location = playUrl(fileName);
            return;
        }
        if (launching) return;
        launching = true;
        if (button) button.prop("disabled", true).text("Loading…");
        var failed = function (what) {
            launching = false;
            if (button) button.prop("disabled", false).text(button.data("label") || "Launch");
            showError(what);
        };
        var go = function (page) {
            if (!opts.start) { window.location = page; return; }
            $.post('/mode/scenario/start').done(function () { window.location = page; })
                .fail(function () { failed("Loaded " + fileName + ", but it would not start."); });
        };
        // Reset first: loading a scenario on top of another one fails on the server.
        // Then set the engine tick rate for the chosen look (classic keeps the original 5 Hz).
        $.post('/reset').always(function () {
            setLookTiming().always(function () {
                $.post('/mode/scenario', {'file-name': fileName}, function () {
                    if (opts.page) return go(opts.page);
                    // A scenario can name its own page (the strategic/tactical study opens HARIS Studio)
                    $.getJSON('/mode/page').done(function (r) {
                        go((r && r.page) || "sandbox.html");
                    }).fail(function () {
                        go("sandbox.html");
                    });
                }).fail(function () {
                    failed("Unable to load " + fileName + ".");
                });
            });
        });
    };

    // Deployment mode (deploy.html): carry on with the mission that is running, or start an empty one
    var openDeploy = function () {
        var open = function () { window.location = "deploy.html"; };
        $.getJSON("/mission").done(function (m) {
            if (m && m.active) return open();
            $.ajax({url: "/mission/start", type: "POST", contentType: "application/json", data: "{}", headers: {"X-HARIS-Mission": "1"}})
                .done(open).fail(function (x) { showError((x.responseJSON && x.responseJSON.error) || "Unable to start deployment mode."); });
        }).fail(function () { showError("Unable to start deployment mode."); });
    };

    var setLookTiming = function () {
        return $.post('/mode/timing', {speed: 1, tickRate: window.MG_LOOK_TICK_RATE || 10});
    };

    // ------ Look switch (modern / classic) ------
    var showLook = function () {
        $(".mg-look button[data-look]").each(function () {
            $(this).attr("aria-pressed", String($(this).data("look") === window.MG_LOOK));
        });
    };
    $(".mg-look button[data-look]").on("click", function () {
        window.MG_LOOK = $(this).data("look");
        window.MG_LOOK_TICK_RATE = window.MG_LOOK === "classic" ? 5 : 10;
        try { window.localStorage.setItem("mg-look", window.MG_LOOK); } catch (e) { /* not remembered */ }
        document.documentElement.setAttribute("data-look", window.MG_LOOK);
        showLook();
    });
    showLook();

    // ------ Map switch (Google / HARIS's own), the same choice as the Map button on a map ------
    var mapChoice = function () {
        try { return window.localStorage.getItem("mg-map-engine") === "google" ? "google" : "maplibre"; } catch (e) { return "maplibre"; }
    };
    var showMap = function () {
        $(".mg-map-pick button").each(function () { $(this).attr("aria-pressed", String($(this).data("map") === mapChoice())); });
    };
    $(".mg-map-pick button").on("click", function () {
        try { window.localStorage.setItem("mg-map-engine", $(this).data("map")); } catch (e) { /* not remembered */ }
        showMap();
    });
    showMap();

    var esc = function (s) { return $("<div>").text(s == null ? "" : String(s)).html(); };

    // ------ Showcase tiles ------
    var renderTile = function (t) {
        var years = (t.papers || []).map(function (p) { return p.year; });
        var year = years.length ? Math.max.apply(null, years) : "";
        var papers = (t.papers || []).map(function (p) {
            return "<li>" + esc(p.cite) + " · <em>" + esc(p.venue) + "</em>, " + esc(p.year) + "</li>";
        }).join("");
        var variants = (t.variants || []).map(function (v, i) {
            // "needs": a file under web/ that must exist (data kept out of the repository); hidden until it is found
            return '<button class="mg-chip" type="button" data-file="' + esc(v.file) + '" aria-pressed="' + (v.file === t.file) + '"' +
                (v.needs ? ' data-needs="' + esc(v.needs) + '" hidden' : '') + '>' + esc(v.label) + '</button>';
        }).join("");

        var tile = $(
            '<article class="mg-tile" id="tile_' + esc(t.id) + '">' +
            '  <div class="mg-tile-media" role="button" tabindex="-1" aria-hidden="true">' +
            '    <img src="' + esc(t.image) + '" alt="" loading="lazy">' +
            (year ? '<span class="mg-year">' + esc(year) + '</span>' : '') +
            '  </div>' +
            '  <div class="mg-tile-body">' +
            '    <p class="mg-eyebrow">Showcasing</p>' +
            '    <h2>' + esc(t.title) + '</h2>' +
            '    <p class="mg-showcasing">' + esc(t.showcasing) + '</p>' +
            '    <p class="mg-desc">' + esc(t.description) + '</p>' +
            (variants ? '<div class="mg-variants" role="group" aria-label="Variant">' + variants + '</div>' : '') +
            (papers ? '<ul class="mg-papers">' + papers + '</ul>' : '') +
            (t.note ? '<p class="mg-note">' + esc(t.note) + '</p>' : '') +
            '  </div>' +
            '  <div class="mg-tile-foot">' +
            '    <span class="mg-file" title="Scenario file">' + esc(t.file) + '</span>' +
            '    <span class="mg-tile-actions">' +
            '      <button class="mg-btn mg-btn-primary mg-play" type="button" data-label="Play it yourself">Play it yourself</button>' +
            '      <a class="mg-btn mg-btn-secondary mg-watch" hidden>Watch an example</a>' +
            '    </span>' +
            '  </div>' +
            '</article>');

        var selected = t.file;
        var button = tile.find(".mg-play");
        var watch = tile.find(".mg-watch");
        var showWatch = function () {
            var url = watchUrl(selected);
            watch.prop("hidden", !url);
            if (url) watch.attr("href", url);
        };
        tile.on("mg:recordings", showWatch);
        showWatch();
        tile.find(".mg-chip").on("click", function () {
            selected = $(this).data("file");
            tile.find(".mg-chip").attr("aria-pressed", "false");
            $(this).attr("aria-pressed", "true");
            tile.find(".mg-file").text(selected);
            showWatch();
        });
        tile.find(".mg-chip[data-needs]").each(function () {
            var chip = $(this);
            $.ajax({url: chip.data("needs"), dataType: "text", cache: false}).done(function () { chip.prop("hidden", false); });
        });
        button.on("click", function () { launchScenario(selected, button); });
        tile.find(".mg-tile-media").on("click", function () { launchScenario(selected, button); });
        return tile;
    };

    $.getJSON("replays/index.json", function (data) {
        (data.replays || []).forEach(function (r) { recordings[r.file] = r.id; });
        $(".mg-tile").trigger("mg:recordings");
    });

    $.getJSON("showcase/showcase.json", function (data) {
        var sandbox = $("#sandboxTile");
        (data.tiles || []).forEach(function (t) { sandbox.before(renderTile(t)); });
        $(document).trigger("mg:tiles");
    }).fail(function () {
        showError("Unable to load the showcase list.");
    });

    // ------ Sandbox ------
    $("#sandboxMedia").on('click', function () { $("#buttonSandboxMode").click(); });
    $("#buttonSandboxMode").on('click', function () {
        if (launching) return;
        launching = true;
        setLookTiming().always(function () {
            $.post('/mode/sandbox', function () {
                window.location = "sandbox.html";
            }).fail(function () { launching = false; showError("Unable to open the sandbox."); });
        });
    });

    // ------ The mission that is loaded or running ------
    var running = null;   // GET /mode/page while a scenario or the sandbox is loaded
    $("#buttonResumeOperation").on('click', function () {
        $.getJSON("/mission").always(function (m) {
            if (m && m.active === true) { window.location = "deploy.html"; return; }
            $.getJSON("/mode/page").done(function (r) { window.location = (r && r.page) || "sandbox.html"; })
                .fail(function () { window.location = "sandbox.html"; });
        });
    });
    $("#buttonAbortOperation").on('click', function () {
        $.post('/reset', function () {
            running = null;
            $("#inProgressBanner").prop("hidden", true);
        });
    });

    // ------ All scenarios ------
    var modal = $("#loadScenarioDiv");
    var list = $("#scenarioList");
    var search = $("#scenarioSearch");
    var startButton = $("#buttonStartScenario");
    var selectedFile = null;

    $("#buttonLoadScenario, #buttonLoadScenarioNav, #buttonLoadScenarioEmpty").on('click', function () {
        modal.prop("hidden", false);
        search.val($("#menuSearch").val() || "").trigger("input").focus();
    });
    var closeModal = function () {
        modal.prop("hidden", true);
        list.children().removeClass("selected");
        selectedFile = null;
        startButton.prop("disabled", true);
    };
    $("#buttonCancelLoadScenario").on('click', closeModal);
    modal.on('click', function (e) { if (e.target === modal[0]) closeModal(); });
    $(document).on('keydown', function (e) { if (e.key === "Escape" && !modal.prop("hidden")) closeModal(); });

    search.on('input', function () {
        var q = search.val().toLowerCase();
        list.children().each(function () {
            $(this).toggle($(this).text().toLowerCase().indexOf(q) !== -1);
        });
    });
    startButton.on('click', function () {
        if (selectedFile) launchScenario(selectedFile, startButton);
    });

    if (demo) {
        $("#sandboxTile, .mg-more, #inProgressBanner").prop("hidden", true);
        $("#demoNote").prop("hidden", false);
        return;
    }

    $.get("/mode/scenario-list", {}, function (data) {
        var items = [];
        for (var i in data) items.push(data[i]);
        items.sort(function (a, b) { return String(a.gameId).localeCompare(String(b.gameId)); });
        items.forEach(function (s) {
            var li = $("<li>").append($("<span>").text(s.gameId)).append($("<small>").text(s.fileName));
            li.on('click', function () {
                list.children().removeClass("selected");
                li.addClass("selected");
                selectedFile = s.fileName;
                startButton.prop("disabled", false);
            });
            li.on('dblclick', function () { launchScenario(s.fileName, startButton); });
            list.append(li);
        });
    }).fail(function () {
        showError("Unable to get the scenario list.");
    });

    // What is loaded, and whether this is the online demo. The main menu's demos and tools wait for the answer, so the
    // online demo never shows them, not even for a moment.
    $.getJSON("/mode/page").done(function (r) {
        if (!r || r.hosted) return;
        mainMenu(r);
    });

    $.get("/mode/in-progress", {}, function (data) {
        // No reset here when nothing is running: every launch resets first, and a reset sent from page load
        // could land after a quick click's scenario load and wipe it.
        if (String(data) === 'true') {
            $("#inProgressBanner").prop("hidden", false);
        }
    }).fail(function () {
        showError("Unable to connect to the server.");
    });

    // ------ Main menu: demos by what they show, tools, search ------
    function mainMenu(page) {
        var local = localHost;
        $("#menuTitle").text("HARIS main menu");
        $("#menuIntro").text("Open a tool, or start a demo or a study. Starting one ends the mission that is loaded now.");
        $("#menuNav, #studiesTitle, #studiesBlurb").prop("hidden", false);

        $.getJSON("launcher/launcher.json").done(function (menu) {
            var tools = {};
            (menu.tools || []).forEach(function (t) { tools[t.id] = t; });
            var shown = function (x) { return x && (!x.local || local); };
            var toolLink = function (id, cls) {
                var t = tools[id];
                if (!shown(t)) return null;
                if (t.action === "deploy")
                    return $('<button type="button">').addClass(cls).text(t.title).on("click", openDeploy);
                return $('<a>').addClass(cls).attr({href: t.href, target: "haris-" + t.id}).text(t.title);
            };

            // The demos
            var demos = $("#demos").empty().prop("hidden", false);
            demos.append('<h2 class="mg-section-title">Demos</h2>',
                '<p class="mg-section-blurb">Newer features, each in a mission of its own. Start loads it and opens the page it needs.</p>');
            var byFile = {};
            (menu.groups || []).forEach(function (g) {
                if (!shown(g)) return;
                var box = $('<div class="mg-group">').attr("id", "group_" + g.id);
                box.append($('<h3>').text(g.title), $('<p class="mg-group-blurb">').text(g.blurb || ""));
                var cards = $('<div class="mg-cards">');
                (g.items || []).forEach(function (it) {
                    if (!shown(it)) return;
                    byFile[it.file] = it;
                    var card = $('<article class="mg-card">').attr("data-file", it.file);
                    card.append($('<h4>').text(it.title), $('<p>').text(it.line || ""));
                    var foot = $('<div class="mg-card-foot">');
                    (it.opens && it.opens.length ? it.opens : [{label: "Start"}]).forEach(function (o, i) {
                        var b = $('<button type="button" class="mg-btn">').addClass(i ? "mg-btn-secondary" : "mg-btn-primary")
                            .text(o.label).data("label", o.label);
                        b.on("click", function () { launchScenario(it.file, b, o); });
                        foot.append(b);
                    });
                    foot.append($('<span class="mg-file">').text(it.file).attr("title", "Scenario file"));
                    card.append(foot);
                    if (it.needs) {
                        card.prop("hidden", true);
                        $.ajax({url: it.needs, dataType: "text", cache: false}).done(function () { card.prop("hidden", false); });
                    }
                    cards.append(card);
                });
                box.append(cards);
                var extra = (g.tools || []).map(function (id) { return toolLink(id, "mg-chip mg-chip-link"); }).filter(Boolean);
                if (extra.length) box.append($('<p class="mg-group-tools">').append("Pages for this: ", extra));
                demos.append(box);
            });

            // The tools, in their groups
            var groups = {}, order = [];
            (menu.tools || []).forEach(function (t) {
                if (!shown(t)) return;
                if (!groups[t.group]) { groups[t.group] = []; order.push(t.group); }
                groups[t.group].push(t);
            });
            var tg = $("#toolGroups").empty();
            order.forEach(function (name) {
                var row = $('<div class="mg-tools">');
                groups[name].forEach(function (t) {
                    var a = t.action === "deploy" ? $('<button type="button" class="mg-tool">').on("click", openDeploy)
                        : $('<a class="mg-tool">').attr("href", t.href);
                    a.attr("id", "tool_" + t.id).append($('<strong>').text(t.title), $('<span>').text(t.line || ""));
                    if (t.mission) a.append('<em>with a mission</em>');
                    row.append(a);
                });
                tg.append($('<div class="mg-group">').append($('<h3>').text(name), row));
            });
            $("#tools").prop("hidden", false);

            showRunning(page, byFile, toolLink);
            if (location.hash) { var el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }
        }).fail(function () { showError("Unable to load the main menu's list."); });

        // Search over demos, studies and tools
        $("#menuSearch").on("input", function () {
            var q = $(this).val().toLowerCase().trim(), any = false;
            $(".mg-card, .mg-tile, .mg-tool").each(function () {
                var hit = !q || $(this).text().toLowerCase().indexOf(q) !== -1 || String($(this).data("file") || "").toLowerCase().indexOf(q) !== -1;
                $(this).toggleClass("mg-miss", !hit);
                if (hit) any = true;
            });
            $(".mg-group").each(function () { $(this).toggleClass("mg-miss", !!q && !$(this).find(".mg-card:not(.mg-miss), .mg-tool:not(.mg-miss)").length); });
            $("#studies").toggleClass("mg-miss", !!q && !$("#tiles .mg-tile:not(.mg-miss)").length);
            $("#menuEmpty").prop("hidden", any);
        }).on("keydown", function (e) {
            if (e.key !== "Enter") return;
            var first = $(".mg-card:not(.mg-miss):not([hidden]) .mg-btn-primary, .mg-tool:not(.mg-miss)").first();
            if (first.length) first[0].click();
        });
    }

    /** The "now running" bar: the scenario by name, back to its own page, and the pages that go with it. */
    function showRunning(page, byFile, toolLink) {
        if (!page || !page.file) return;
        var it = byFile[page.file] || {};
        $("#inProgressTitle").text(page.inProgress ? "Now running:" : "Loaded, not started yet:");
        $("#inProgressName").text(it.title || page.name || page.file);
        var w = $("#inProgressWith").empty();
        (it.with || []).forEach(function (id) {
            var l = toolLink(id, "mg-btn mg-btn-secondary");
            if (l) w.append(l);
        });
        $("#inProgressBanner").prop("hidden", false);
    }
}
