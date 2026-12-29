/** The plan's people: who the drones may ask, who stands in for them, and which of them HARIS only pretends. docs/witsmith.md */
window.WitsmithPeople = (function () {
    "use strict";

    function add(to, tag, more) { return to.appendChild(Object.assign(document.createElement(tag), more)); }

    function number(to, before, after, value, max, change) {
        const l = add(to, "label", {textContent: before + " "}), n = add(l, "input", {type: "number", min: 0, max: max, value: value});
        l.appendChild(document.createTextNode(" " + after));
        n.addEventListener("change", () => { n.value = Math.min(max, Math.max(0, Number(n.value) || 0)); change(Number(n.value)); });
    }

    /** @param on is told of what the person does: changed(), rename(name, to), remove(name) */
    function show(ul, people, on) {
        ul.textContent = "";
        for (const [name, p] of Object.entries(people)) {
            const li = add(ul, "li"), head = add(li, "div"), input = add(head, "input", {value: name, maxLength: 40});
            input.setAttribute("aria-label", "Name of the person");
            input.addEventListener("change", () => {
                const to = input.value.trim();
                if (!to || to !== name && people[to]) input.value = name;
                else if (to !== name) on.rename(name, to);
            });
            const gone = add(head, "button", {type: "button", textContent: "Remove"});
            gone.setAttribute("aria-label", "Remove " + name);
            gone.addEventListener("click", () => on.remove(name));

            const row = add(li, "div"), backup = add(add(row, "label", {textContent: "If they don't answer, ask "}), "select");
            backup.setAttribute("aria-label", "Backup of " + name);
            [["", "nobody else"]].concat(Object.keys(people).filter(n => n !== name).map(n => [n, n])).forEach(o => add(backup, "option", {value: o[0], textContent: o[1]}));
            backup.value = p.backup || "";
            backup.addEventListener("change", () => { if (backup.value) p.backup = backup.value; else delete p.backup; on.changed(); });

            const seat = add(add(row, "label", {textContent: "Seat "}), "input", {value: p.seat || "operator", maxLength: 40});
            seat.title = "operator is the Mission page. Any other word is a screen of its own";
            seat.addEventListener("change", () => {
                const s = seat.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
                if (s && s !== "operator") p.seat = s; else delete p.seat;
                on.changed();
                show(ul, people, on);
            });
            if (!p.pretend) add(row, "a", {href: "people.html?seat=" + encodeURIComponent(p.seat || "operator"), target: "_blank", textContent: "Open their screen"});

            const third = add(li, "div"), l = add(third, "label"), box = add(l, "input", {type: "checkbox", checked: !!p.pretend});
            l.appendChild(document.createTextNode(" Pretend person, who answers alone"));
            box.addEventListener("change", () => { if (box.checked) p.pretend = {seconds: 5, answers: 100, yes: 80}; else delete p.pretend; on.changed(); show(ul, people, on); });
            if (p.pretend) {
                const q = Object.assign({seconds: 5, answers: 100, yes: 100}, p.pretend), set = k => v => { p.pretend = Object.assign(q, {[k]: v}); on.changed(); };
                number(third, "after", "s,", q.seconds, 3600, set("seconds"));
                number(third, "", "times in 100,", q.answers, 100, set("answers"));
                number(third, "and says yes", "times in 100", q.yes, 100, set("yes"));
            }
        }
    }

    return {show};
})();
