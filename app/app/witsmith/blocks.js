/**
 * Witsmith's blocks for Blockly, made from web/behaviours/blocks.json, and the way from a behaviour to blocks and back.
 * A block's place in the behaviour, such as r2.1.do.3, is what the server calls it: rule 2, first block, third in its "do". docs/witsmith.md
 */
window.WitsmithBlocks = (function () {
    "use strict";
    const COLOUR = {when: "#8a5a0c", fly: "#2461bd", look: "#0b766c", flow: "#ab4712", people: "#7a2ba8", team: "#4d6b1f"};
    const OWN = "usual";                                      // for a height or speed that is left out
    let spec = null, places = () => [], people = () => [];

    const args = s => Object.entries(s.args || {});
    const bodies = s => Object.entries(s.bodies || {});

    function placeOptions() {
        return [["what I found", "it"], ["home", "home"], ["my task", "task"]].concat(places().map(n => [n, n]));
    }

    /** A list of places that keeps one that has gone, so that nothing changes behind the person's back. */
    class PlaceField extends Blockly.FieldDropdown {
        constructor(options) { super(options || placeOptions); this.offered = options || placeOptions; }
        doClassValidation_(v) { return typeof v === "string" && v ? v : null; }
        getText_() {
            const v = this.getValue(), o = (this.offered || placeOptions)().find(x => x[1] === v);
            return o ? o[0] : v + " (gone)";
        }
        getOptions(cache) {
            const all = super.getOptions(cache), v = this.getValue && this.getValue();
            return !v || all.some(o => o[1] === v) ? all : all.concat([[v + " (gone)", v]]);
        }
    }

    const FIRST = "Player 1";                                 // offered while the plan has nobody
    const personOptions = () => (people().length ? people() : [FIRST]).map(n => [n, n]);

    class PersonField extends PlaceField {
        constructor() { super(personOptions); }
    }

    function optionalText(a) {
        const f = new Blockly.FieldTextInput(OWN, v => v.trim().slice(0, 200) || OWN);
        f.setTooltip("Leave it as \"" + OWN + "\" to say what the blocks do, or write your own words");
        return f;
    }

    function optionalNumber(a) {
        const f = new Blockly.FieldTextInput(OWN, v => {
            if (v.trim() === "" || v === OWN) return OWN;
            const n = Number(v.replace(",", "."));
            return isFinite(n) ? String(Math.min(a.max, Math.max(a.min, n))) : null;
        });
        f.setTooltip("Leave it as \"" + OWN + "\", or give a number from " + a.min + " to " + a.max);
        return f;
    }

    function field(a) {
        if (a.type === "number") return a.optional ? optionalNumber(a) : new Blockly.FieldNumber(a.default, a.min, a.max);
        if (a.type === "choice") return new Blockly.FieldDropdown(a.options.map(o => [o, o]));
        if (a.type === "person") return new PersonField();
        if (a.type === "text") return a.optional ? optionalText(a) : new Blockly.FieldTextInput(a.default || "", v => v.trim().slice(0, 40) || null);
        return new PlaceField();
    }

    /** Puts "Go to {place}" and its fields on the block. */
    function words(block, s) {
        let text = s.label;
        for (const [k, more] of Object.entries(s.optional || {})) text += more;
        let row = null;
        const line = () => row || (row = block.appendDummyInput());
        text.split(/(\{\w+\})/).forEach(part => {
            const m = part.match(/^\{(\w+)\}$/);
            if (!m) { if (part.trim()) line().appendField(part.trim()); return; }
            const a = s.args[m[1]];
            if (a.type === "check") { block.appendValueInput("A_" + m[1]).setCheck("check"); row = null; }
            else line().appendField(field(a), "A_" + m[1]);
        });
        block.setInputsInline(true);
    }

    function define(json, placeNames, peopleNames) {
        spec = json;
        places = placeNames;
        people = peopleNames;
        Blockly.Blocks.ws_start = {init() {
            this.appendDummyInput().appendField("All the time, do the first of these that applies");
            this.setNextStatement(true, "rule");
            this.setColour("#3f4a57");
            this.setDeletable(false);
            this.setMovable(false);
            this.setTooltip("The drone checks its rules from the top. A higher rule interrupts a lower one.");
        }};
        Blockly.Blocks.ws_rule = {init() {
            this.appendValueInput("WHEN").setCheck("check").appendField(new Blockly.FieldLabel("", "ws-number"), "N").appendField("When");
            this.appendStatementInput("DO").setCheck("act");
            this.setPreviousStatement(true, "rule");
            this.setNextStatement(true, "rule");
            this.setColour(COLOUR.when);
            this.setInputsInline(true);
            this.setTooltip("When this is true and no rule above applies, the drone does the blocks inside, to their end.");
        }};
        Blockly.Blocks.ws_otherwise = {init() {
            this.appendDummyInput().appendField(new Blockly.FieldLabel("", "ws-number"), "N").appendField("Otherwise");
            this.appendStatementInput("DO").setCheck("act");
            this.setPreviousStatement(true, "rule");
            this.setColour(COLOUR.when);
            this.setTooltip("What the drone does when no rule above applies. It is always the last.");
        }};
        for (const [name, s] of Object.entries(spec.checks)) Blockly.Blocks["c_" + name] = {init() {
            words(this, s);
            this.setOutput(true, "check");
            this.setColour(COLOUR.when);
            this.setTooltip(s.help);
        }};
        for (const [name, s] of Object.entries(spec.blocks)) Blockly.Blocks["b_" + name] = {init() {
            words(this, s);
            bodies(s).forEach(([b, label]) => {
                if (label) this.appendDummyInput().appendField(label);
                this.appendStatementInput("B_" + b).setCheck("act");
            });
            this.setPreviousStatement(true, "act");
            this.setNextStatement(true, "act");
            this.setColour(COLOUR[s.group]);
            this.setTooltip(s.help);
        }};
    }

    /** What is offered beside the canvas. */
    function toolbox() {
        const shadowless = (type, more) => Object.assign({kind: "block", type: type}, more);
        const cat = (name, colour, contents) => ({kind: "category", name: name, colour: colour, contents: contents});
        const of = g => Object.entries(spec.blocks).filter(([, s]) => s.group === g).map(([n]) => shadowless("b_" + n));
        return {kind: "categoryToolbox", contents: [
            cat("Rules", COLOUR.when, [
                shadowless("ws_rule", {inputs: {WHEN: {block: {type: "c_battery-below"}}}}),
                shadowless("ws_rule", {inputs: {WHEN: {block: {type: "c_found"}}}}),
                shadowless("ws_rule", {inputs: {WHEN: {block: {type: "c_heard"}}}}),
                shadowless("ws_rule"), shadowless("ws_otherwise")]),
            cat("Checks", COLOUR.when, Object.keys(spec.checks).map(n => shadowless("c_" + n))),
            cat(spec.groups.fly, COLOUR.fly, of("fly")),
            cat(spec.groups.look, COLOUR.look, of("look")),
            cat(spec.groups.flow, COLOUR.flow, of("flow")),
            cat(spec.groups.team, COLOUR.team, of("team")),
            cat(spec.groups.people, COLOUR.people, Object.entries(spec.blocks).filter(([, s]) => s.group === "people").map(([n, s]) => shadowless("b_" + n, {inputs:
                Object.fromEntries(Object.entries(s.usual || {}).map(([b, l]) => ["B_" + b, {block: chain(l, blockState)}]))})))]};
    }

    // From blocks to a behaviour --------------------------------------------------------------------------------------

    function values(block, s, out) {
        for (const [k, a] of args(s)) {
            if (a.type === "check") out[k] = checkOf(block.getInputTargetBlock("A_" + k));
            else {
                const v = block.getFieldValue("A_" + k);
                if (a.type === "text") { if (v !== OWN) out[k] = v; }
                else if (a.type !== "number") out[k] = v;
                else if (v !== OWN) out[k] = Number(v);
            }
        }
        return out;
    }

    /** One that is missing is said as such: without a check at all, the rule would always apply. */
    function checkOf(block) {
        if (!block) return {check: null};
        const name = block.type.slice(2);
        return values(block, spec.checks[name], {check: name});
    }

    function listOf(block, at, ids) {
        const out = [];
        for (let b = block, i = 1; b; b = b.getNextBlock(), i++) {
            const name = b.type.slice(2), s = spec.blocks[name], id = at + "." + i;
            ids[id] = b.id;
            const o = values(b, s, {block: name});
            for (const [k] of bodies(s)) {
                const l = listOf(b.getInputTargetBlock("B_" + k), id + "." + k, ids);
                if (l.length || k === "do") o[k] = l;
            }
            out.push(o);
        }
        return out;
    }

    /** The rules, and which Blockly block each of the server's names is. */
    function read(workspace) {
        const start = workspace.getTopBlocks(false).find(b => b.type === "ws_start"), rules = [], ids = {};
        for (let r = start && start.getNextBlock(), i = 1; r; r = r.getNextBlock(), i++) {
            const id = "r" + i, rule = {};
            ids[id] = r.id;
            if (r.type === "ws_rule") rule.when = checkOf(r.getInputTargetBlock("WHEN"));
            rule.do = listOf(r.getInputTargetBlock("DO"), id, ids);
            rules.push(rule);
        }
        return {rules: rules, ids: ids};
    }

    // From a behaviour to blocks --------------------------------------------------------------------------------------

    function state(type, s, from) {
        const b = {type: type, fields: {}, inputs: {}};
        for (const [k, a] of args(s)) {
            if (a.type === "check") { if (from[k] && from[k].check) b.inputs["A_" + k] = {block: checkState(from[k])}; }
            else if (from[k] !== undefined) b.fields["A_" + k] = a.optional ? String(from[k]) : from[k];
        }
        return b;
    }

    const checkState = c => state("c_" + c.check, spec.checks[c.check], c);

    function chain(list, make) {
        let next = null;
        for (let i = (list || []).length - 1; i >= 0; i--) {
            const b = make(list[i]);
            if (next) b.next = {block: next};
            next = b;
        }
        return next;
    }

    function blockState(o) {
        const s = spec.blocks[o.block], b = state("b_" + o.block, s, o);
        for (const [k] of bodies(s)) {
            const inside = chain(o[k], blockState);
            if (inside) b.inputs["B_" + k] = {block: inside};
        }
        return b;
    }

    function ruleState(r) {
        const b = {type: r.when ? "ws_rule" : "ws_otherwise", inputs: {}}, inside = chain(r.do, blockState);
        if (r.when && r.when.check) b.inputs.WHEN = {block: checkState(r.when)};
        if (inside) b.inputs.DO = {block: inside};
        return b;
    }

    /** Puts these rules on the canvas, in place of what is there. */
    function draw(workspace, rules) {
        const first = chain(rules, ruleState), start = {type: "ws_start", x: 24, y: 24};
        if (first) start.next = {block: first};
        Blockly.serialization.workspaces.load({blocks: {languageVersion: 0, blocks: [start]}}, workspace);
        number(workspace);
        workspace.clearUndo();
    }

    /** Writes each rule's number on it. */
    function number(workspace) {
        const start = workspace.getTopBlocks(false).find(b => b.type === "ws_start"), on = Blockly.Events.isEnabled();
        if (on) Blockly.Events.disable();
        workspace.getAllBlocks(false).forEach(b => { if (b.type === "ws_rule" || b.type === "ws_otherwise") b.setFieldValue("", "N"); });
        for (let r = start && start.getNextBlock(), i = 1; r; r = r.getNextBlock(), i++) r.setFieldValue(i + ".", "N");
        if (on) Blockly.Events.enable();
    }

    return {define, toolbox, read, draw, number, COLOUR};
})();
