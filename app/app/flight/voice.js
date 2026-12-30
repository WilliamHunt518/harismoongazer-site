_.provide("App.FlightVoice");

/*
 * Speaking to the wingmen and hearing the cockpit's callouts (docs/hand-flight.md, "Voice"). As in fighter cockpits with
 * voice control, it is small and strict: a short set of words, the team's call sign first as on the radio, hold a key to
 * talk, and every order read back in words and on the display before it is carried out. Keys and buttons still do it all.
 *
 * parse() turns what was heard into an order and knows nothing of the page, so that it can be tested on its own. The
 * browser's own speech recognition hears, on the computer itself where it can (Chrome's on-device recognition), told the
 * words to expect; speech synthesis speaks.
 */
App.FlightVoice = {
    NUMBERS: {zero: 0, oh: 0, one: 1, won: 1, two: 2, to: null, too: 2, three: 3, tree: 3, four: 4, for: null, fore: 4, five: 5, fife: 5, six: 6, seven: 7, eight: 8, ate: 8,
        nine: 9, niner: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20},
    SEND: ["go", "send", "look", "check", "investigate", "proceed", "move", "head", "attack", "cover", "push", "engage", "search", "visit", "fly"],
    RECALL: ["return", "recall", "back", "rejoin", "home", "regroup", "abort", "join", "off"],
    /** Words that are only filling, as people say them. */
    FILL: ["to", "at", "the", "a", "on", "please", "now", "number", "mark", "possible", "casualty's", "over", "and", "your", "you", "team", "go-to", "for", "contact", "target", "point"],

    /** The words worth telling the recogniser to expect. */
    phrases: function (teams) {
        return _.map(teams, function (t) { return t.toLowerCase(); }).concat(["go", "return", "casualty", "no casualty", "not sure", "lock", "unlock", "status", "say again", "accept", "decline",
            "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "teams"]);
    },

    /**
     * What was heard, as an order: {act, team, member, mark, count, answer, readback}, or {act: "unknown"}.
     *
     * @param ctx {teams: the teams' names, members: {team: count}}
     */
    parse: function (text, ctx) {
        var self = this, teams = _.map(ctx.teams || [], function (t) { return t.toLowerCase(); });
        var words = String(text || "").toLowerCase().replace(/[#]/g, " ").replace(/(\d+)/g, " $1 ").replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
        var raw = words.join(" ");
        // Two words that are one
        raw = raw.replace(/\bnot sure\b/g, "notsure").replace(/\bno casualty\b|\bno casualties\b/g, "nocasualty").replace(/\bsay again\b/g, "sayagain").replace(/\bcome back\b|\bbreak off\b|\bcall back\b/g, "return")
            .replace(/\bun lock\b/g, "unlock").replace(/\ball teams\b|\beverybody\b|\beveryone\b/g, "allteams").replace(/\bgo to\b/g, "go");
        var all = raw.split(" ").filter(Boolean);
        var number = function (w) { if (/^\d+$/.test(w)) return +w; var n = self.NUMBERS[w]; return n === undefined ? undefined : n; };
        var team = _.find(all, function (w) { return _.contains(teams, w); });
        var named = function (t) { return ctx.teams[_.indexOf(teams, t)]; };
        var numbers = _.filter(_.map(all, number), function (n) { return n !== undefined && n !== null; });
        var has = function (list) { return _.some(all, function (w) { return _.contains(list, w); }); };
        var spoken = function (n) { return ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n] || String(n); };

        if (team) {
            var name = named(team), rest = all.slice(_.indexOf(all, team) + 1);
            var verbAt = -1;
            for (var i = 0; i < rest.length && verbAt < 0; i++) if (_.contains(self.SEND, rest[i]) || _.contains(self.RECALL, rest[i])) verbAt = i;
            var before = verbAt > 0 ? _.filter(_.map(rest.slice(0, verbAt), number), function (n) { return n !== undefined && n !== null; }) : [];
            var after = _.filter(_.map(verbAt >= 0 ? rest.slice(verbAt + 1) : rest, number), function (n) { return n !== undefined && n !== null; });
            var member = before.length ? before[0] : null, size = (ctx.members || {})[name];
            if (member !== null && (member < 1 || size !== undefined && member > size)) return {act: "unknown", heard: raw, why: "no " + name + " " + member};
            var who = name.toUpperCase() + (member ? " " + spoken(member).toUpperCase() : "");
            var recall = verbAt >= 0 && _.contains(self.RECALL, rest[verbAt]) || !numbers.length && has(self.RECALL);
            if (recall) return {act: "recall", team: name, member: member, heard: raw, readback: who + ", RETURNING"};
            if (has(["status", "report"])) return {act: "status", team: name, heard: raw, readback: name.toUpperCase() + ", STATUS"};
            if (verbAt >= 0 || after.length) {
                var mark = after.length ? after[0] : null;
                return {act: "send", team: name, member: member, mark: mark, heard: raw, readback: who + ", TO " + (mark === null ? "THE LOCKED ONE" : "#" + mark)};
            }
            return {act: "unknown", heard: raw, why: "no order for " + name};
        }
        if (has(["notsure", "unsure", "unknown", "maybe", "unclear", "uncertain"])) return {act: "answer", answer: 2, heard: raw, readback: "NOT SURE, STILL OPEN"};
        if (has(["nocasualty", "negative", "clear", "nothing", "none"])) return {act: "answer", answer: 1, heard: raw, readback: "NO CASUALTY"};
        if (has(["casualty", "casualties", "positive", "confirmed", "confirm"])) return {act: "answer", answer: 0, heard: raw, readback: "CASUALTY"};
        if (has(["unlock", "release"])) return {act: "unlock", heard: raw, readback: "UNLOCKED"};
        if (has(["lock", "locked", "select"])) return {act: "lock", mark: numbers.length ? numbers[0] : null, heard: raw, readback: numbers.length ? "LOCKED #" + numbers[0] : "LOCK"};
        if (has(["allteams"])) return {act: "teams", count: (ctx.teams || []).length, heard: raw, readback: "ALL TEAMS"};
        if (has(["teams", "team's"]) && numbers.length) return {act: "teams", count: numbers[0], heard: raw, readback: spoken(numbers[0]).toUpperCase() + " TEAMS"};
        if (has(["sayagain", "repeat", "again"])) return {act: "again", heard: raw};
        if (has(["status", "report", "sitrep"])) return {act: "status", heard: raw, readback: "STATUS"};
        if (has(["accept", "approve", "approved", "affirm", "affirmative", "wilco", "execute", "yes"])) return {act: "accept", heard: raw, readback: "ACCEPTED"};
        if (has(["decline", "reject", "skip", "cancel", "no", "unable"])) return {act: "decline", heard: raw, readback: "DECLINED"};
        return {act: "unknown", heard: raw};
    },

    // ----- Speaking -----
    speaking: false,
    queue: [],
    /** Says it, after what is being said; a callout that has waited too long is dropped, as it would only mislead. */
    say: function (text, urgent) {
        var s = window.speechSynthesis;
        if (!s || !text) return;
        this.last = text;
        var words = String(text).replace(/#(\d+)/g, "number $1").replace(/\bA(\d)\b/g, "Alpha $1").replace(/\bB(\d)\b/g, "Bravo $1").replace(/\bC(\d)\b/g, "Charlie $1").toLowerCase();
        if (urgent) { s.cancel(); this.queue = []; }
        this.queue.push({words: words, at: Date.now()});
        this.queue = this.queue.slice(-2);
        this.next();
    },
    next: function () {
        var self = this, s = window.speechSynthesis;
        if (this.speaking || this.held) return;
        var one = this.queue.shift();
        while (one && Date.now() - one.at > 6000) one = this.queue.shift();
        if (!one) return;
        var u = new SpeechSynthesisUtterance(one.words);
        u.rate = 1.15;
        u.lang = "en-GB";
        var voice = _.find(s.getVoices(), function (v) { return /^en-GB/.test(v.lang); }) || _.find(s.getVoices(), function (v) { return /^en/.test(v.lang); });
        if (voice) u.voice = voice;
        this.speaking = true;
        u.onend = u.onerror = function () { self.speaking = false; self.next(); };
        s.speak(u);
    },
    /** While the pilot talks, nothing is said. */
    hold: function (on) {
        this.held = on;
        if (on && window.speechSynthesis) { window.speechSynthesis.cancel(); this.speaking = false; }
        if (!on) this.next();
    },

    // ----- Hearing -----
    /** Whether this browser can hear at all. */
    canHear: function () { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },
    /**
     * Starts hearing, for as long as the key is held; heard(text) gets what was said once it is let go, and said(text) what
     * is heard so far. On the computer itself where the browser can, so that nothing goes to a server.
     */
    listen: function (phrases, heard, said, failed) {
        var R = window.SpeechRecognition || window.webkitSpeechRecognition, self = this;
        if (!R) { failed("This browser can't hear: use Chrome or Edge"); return; }
        var r = this.recogniser = new R(), best = "";
        r.lang = "en-GB";
        r.interimResults = true;
        r.continuous = true;
        r.maxAlternatives = 1;
        try { if ("processLocally" in r && this.local) r.processLocally = true; } catch (e) { }
        try { if ("phrases" in r && window.SpeechRecognitionPhrase) r.phrases = phrases.map(function (p) { return new window.SpeechRecognitionPhrase(p, 5); }); } catch (e) { }
        r.onresult = function (e) {
            var text = "";
            for (var i = 0; i < e.results.length; i++) text += e.results[i][0].transcript + " ";
            best = text.trim();
            said(best);
        };
        r.onerror = function (e) { if (e.error !== "aborted" && e.error !== "no-speech") failed(e.error === "not-allowed" ? "The microphone isn't allowed for this page" : "Hearing failed: " + e.error); };
        r.onend = function () { if (self.recogniser === r) { self.recogniser = null; heard(best); } };
        try { r.start(); } catch (e) { failed(e.message); }
    },
    stop: function () { if (this.recogniser) this.recogniser.stop(); },
    /** Finds out once whether the browser has on-device recognition for English, and asks for it if it can get it. */
    prepare: function () {
        var R = window.SpeechRecognition || window.webkitSpeechRecognition, self = this;
        if (!R || !R.available || this.prepared) return;
        this.prepared = true;
        Promise.resolve(R.available({langs: ["en-GB"], processLocally: true})).then(function (a) {
            if (a === "available") self.local = true;
            else if (a === "downloadable" && R.install) return R.install({langs: ["en-GB"], processLocally: true}).then(function (ok) { self.local = !!ok; });
        }).catch(function () { });
    }
};
