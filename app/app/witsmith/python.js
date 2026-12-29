/**
 * A behaviour written out as Python, one way: blocks become Python, never back. It is the same behaviour in the words of the
 * witsmith module, so a person can see what blocks mean as code, copy it and grow it. docs/witsmith.md, "Python"
 */
window.WitsmithPython = (function () {
    "use strict";
    const DIRECTIONS = {"north": "N", "north-east": "NE", "east": "E", "south-east": "SE", "south": "S", "south-west": "SW", "west": "W", "north-west": "NW"};

    const str = s => JSON.stringify(String(s));
    const num = n => String(Math.round(n * 1000) / 1000);
    const place = p => p === "it" ? "FOUND" : p === "home" ? "HOME" : p === "task" ? "TASK" : typeof p === "object" ? "Place(north=" + num(p.north) + ", east=" + num(p.east) + ")" : str(p);
    const words = b => b.words ? ", words=" + str(b.words) : "";

    function check(c, top) {
        if (!c || !c.check) return "False  # a check is missing";
        const wrap = s => top ? s : "(" + s + ")";
        switch (c.check) {
            case "battery-below": return "d.battery < " + num(c.percent);       // "<" binds tighter than not, and and or
            case "found": return "d.find(within=" + num(c.within) + ")";
            case "free-task": return "d.free_task()";
            case "has-task": return "d.has_task()";
            case "at-home": return "d.at_home()";
            case "chance": return "d.chance(" + num(c.percent) + ")";
            case "heard": return "d.heard(" + str(c.word) + ", within=" + num(c.within) + ")";
            case "not": return "not " + check(c.of, false);
            case "both": return wrap(check(c.a, false) + " and " + check(c.b, false));
            case "either": return wrap(check(c.a, false) + " or " + check(c.b, false));
            default: return "False  # no check called " + c.check;
        }
    }

    function body(list, pad, out) {
        if (!list || !list.length) { out.push(pad + "pass"); return; }
        list.forEach(b => block(b, pad, out));
    }

    function block(b, pad, out) {
        const line = s => out.push(pad + s), more = pad + "    ";
        switch (b.block) {
            case "fly-to": return line("d.fly_to(" + place(b.place) + (b.height !== undefined ? ", height=" + num(b.height) : "") + (b.speed !== undefined ? ", speed=" + num(b.speed) : "") + ")");
            case "fly-by": return line("d.fly_by(" + num(b.metres) + ", " + (DIRECTIONS[b.direction] || str(b.direction)) + ")");
            case "go-home": return line("d.go_home()");
            case "stay": return line("d.stay(" + num(b.seconds) + ")");
            case "flock": return line("d.flock(" + num(b.seconds) + ", within=" + num(b.within) + ")");
            case "charge": return line("d.charge(to=" + num(b.percent) + ")");
            case "take-task": return line("d.take_task(" + (b.which === "most urgent" ? "most_urgent=True" : "") + ")");
            case "do-task": return line("d.do_task()");
            case "report": return line("d.report()");
            case "tell-team": return line("d.tell_team(" + str(b.word) + (b.about === "what I found" ? ", about=FOUND" : "") + ")");
            case "if":
                line("if " + check(b.check, true) + ":");
                body(b.do, more, out);
                if (b.else && b.else.length) { line("else:"); body(b.else, more, out); }
                return;
            case "repeat":
                line("for _ in range(" + num(b.times) + "):");
                return body(b.do, more, out);
            case "try":
                line("try:");
                out.push(more + "with time_limit(" + num(b.seconds) + "):");
                body(b.do, more + "    ", out);
                line("except CannotDo:");
                return body(b.else && b.else.length ? b.else : [], more, out);
            case "ask-first": {
                line("answer = d.ask_first(" + str(b.person) + ", seconds=" + num(b.seconds) + words(b) + ")");
                line("if answer == YES:");
                body(b.do, more, out);
                if (b.else && b.else.length) { line("elif answer == NO:"); body(b.else, more, out); }
                line("elif answer == SILENT:");
                return body(b.silent && b.silent.length ? b.silent : [{block: "go-home"}], more, out);
            }
            case "tell":
                line("if d.tell(" + str(b.person) + ", seconds=" + num(b.seconds) + words(b) + "):");
                body(b.do, more, out);
                if (b.else && b.else.length) { line("else:  # they stopped it"); body(b.else, more, out); }
                return;
            case "ask-to-fly":
                line("if not d.ask_to_fly(" + str(b.person) + ", seconds=" + num(b.seconds) + words(b) + "):  # nobody came");
                return body(b.else && b.else.length ? b.else : [{block: "go-home"}], more, out);
            default:
                return line("# no block called " + b.block);
        }
    }

    const ident = s => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "rule").replace(/^(\d)/, "_$1");

    /** The whole behaviour as a Python file. */
    function write(behaviour, id) {
        const out = ['"""' + (behaviour.name || id) + (behaviour.about ? "\n\n" + behaviour.about : "") + '\n\nWritten from Witsmith\'s blocks. The rules are checked from the top all the time; a higher one interrupts a lower one."""',
            "from witsmith import *"];
        (behaviour.rules || []).forEach((r, i) => {
            out.push("", "");
            out.push("@rule(" + (r.when ? "when=lambda d: " + check(r.when, true) : "") + ")");
            out.push("def rule_" + (i + 1) + (r.when ? "_" + ident(r.when.check) : "_otherwise") + "(d):");
            body(r.do, "    ", out);
        });
        return out.join("\n") + "\n";
    }

    return {write};
})();
