// midi_mixer.js  -  the engine of MIDI_Mixer.amxd (MIDI Mixer)
// A MIDI mixer for hardware synths: up to 16 knobs, each sends its own message (SysEx, CC, pitch bend ...)
// when it moves, by hand or by Live automation.
//
// Edit shows the editor beside the knobs (or double-click a knob's name or value). The entry window takes the message:
//   SysEx, in hex (starts with F0):  F0 41 10 16 12 04 00 00 25 xx F7      xx = the value
//        xh xl  14-bit value (high 7 bits, low 7 bits)     nh nl  value as two nibbles
//        Ck switch on: the message shows Ck before F7 and the Roland checksum is worked out there
//        (type Ck somewhere else to move it; switch Ck off to take it out)
//   Everything else, in decimal (starts with a word):
//        CC 1 7 x          control change: channel 1, controller 7
//        PB 1 x            pitch bend, channel 1 (range -8192 to 8191, or 0 to 16383)
//        PC 1 x            program change          AT 1 x        channel aftertouch
//        PAT 1 60 x        poly aftertouch (key 60)
//        NRPN 1 1234 x     NRPN parameter 1234 (0-16383)          RPN 1 0 x     RPN 0 (bend range)
//   Notes are not supported.
// Snap sends every knob's message (one every 20 ms) to put the synth where the knobs are.
// On Play: a Snap each time Live starts playing from the start of the song (not from the middle).
// Presets: Store, then a slot 1-8 keeps every knob's value; a slot recalls it (the knobs move, then the values are sent).
// Learn (editor): press Learn, move the knob on the synth through its range, press Learn again (or stop
// for 2 s). The selected knob gets the message, with x where the bytes changed, Ck for a Roland checksum,
// and the range it saw.
// The monitor lists what arrives at MIDI In in the same form: click a line to put it in the entry window.
//
// In:  init, rx <byte> (midiin), sx <byte> (sysexin), p <k> <0..1> (knob), pick <k> (knob name clicked),
//      edit, add, del, name <text>, entry <text>, ck 0/1, range <menu index>, from <n>, to <n>,
//      mon <index> (monitor line clicked), snap, storemode 0/1, slot <0-7> <value>,
//      learn, autosnap 0/1, playing 0/1 (live.observer is_playing), songtime <beats> (live.object), restore <state>
// Out: 0 -> [route status tag nametext entry ck ind range from to mon store editbtn tp storebtn gettime learnbtn place grp info midiin type lolab hilab cent grev]
//      1 -> [route n0..n15 v0..v15 d0..d15 s0..s7 f0..f15 b0..b15 l0..l15 h0..h15] (knob name button, value label, dial, preset slot)
//      2 -> [midiout]
//      3 -> [route 0..15] (move a knob)

autowatch = 0;
inlets = 1;
outlets = 4;

var VERSION = "v3.2.0";
var NK = 16, ROW = 8;
var knobs = [];                                  // {on, name, tpl, ck, min, max}
var xs = [], lastSent = [], parsed = [];
var sel = 0, editMode = false, lastPick = -1, lastPickT = 0, DBL = 500, ready = false, lastStore = "", quiet = false;
var RATE = 20;

var RANGES = [                                   // the Range menu
    ["0 .. 127", 0, 127], ["0 .. 100", 0, 100], ["0 .. 99", 0, 99], ["-64 .. +63", -64, 63],
    ["-99 .. +99", -99, 99], ["-50 .. +50", -50, 50], ["0 .. 1 (off/on)", 0, 1], ["127 .. 0 (reversed)", 127, 0],
    ["0 .. 16383 (14-bit)", 0, 16383], ["-8192 .. +8191 (14-bit)", -8192, 8191], ["Custom", null, null]];
var CUSTOM = RANGES.length - 1;

var pending = {}, pendingOrder = [], flushArmed = false, lastFlush = 0;
var flushTask = new Task(flush, this);
var monList = [], monDirty = false;
var monTask = new Task(showMon, this);
var rs = 0, rbuf = [], rneed = 0, sxbuf = null;
var NP = 8, presets = [], activeSlot = -1, storeMode = false;    // presets[k] = [value per knob] or null
var snapList = [], snapping = false, snapDone = "", autoSnap = false;
var snapTask = new Task(snapStep, this);
var learning = false, learnMsgs = [];
var learnTask = new Task(learnIdle, this);
var inText = "", inDirty = false, inTask = new Task(showIn, this), rxsx = null;     // MIDI In readout on the device
var pickupMode = false, picked = [], lastIn = [];    // Jump / Pickup: picked[k] = the synth knob and ours agree

for (var i0 = 0; i0 < NK; i0++) { knobs[i0] = defKnob(i0, i0 < ROW); xs[i0] = 0; lastSent[i0] = null; parsed[i0] = null; picked[i0] = false; lastIn[i0] = null; }

// ------------------------------------------------------------------ helpers
function defKnob(k, on) { return { on: !!on, name: "Knob " + (k + 1), tpl: "", ck: 0, min: 0, max: 127, cell: -1, grp: 0, type: 0, lo: "", hi: "", cent: 0, grev: 0 }; }
var LOOKS = ["Knob", "Fader", "Switch"];
var GROUPS = ["-", "A", "B", "C", "D"], ROWS = 2;
function disp(k, v) {                           // a value as shown: switch label, or centred around 0
    var c = knobs[k];
    if (!c.tpl) return "-";
    if (c.type === 2) { var on = v === c.max; if (on && c.hi) return c.hi; if (!on && c.lo) return c.lo; return on ? "On" : "Off"; }
    if (c.cent) { var d = v - Math.floor((c.min + c.max + 1) / 2); return (d > 0 ? "+" : "") + d; }
    return String(v);
}
function vlab(k, t) {                           // the value label under a knob (a live.text), with the group letter
    t = (knobs[k].grp ? GROUPS[knobs[k].grp] + "  " : "") + t;
    outlet(1, ["v" + k, "text", t]); outlet(1, ["v" + k, "texton", t]);
}   // value label, with the group letter
function hx(b) { return (b < 16 ? "0" : "") + b.toString(16).toUpperCase(); }
function hexs(m) { var r = [], i; for (i = 0; i < m.length; i++) r.push(hx(m[i])); return r.join(" "); }
function clip(v, a, b) { return v < a ? a : (v > b ? b : v); }
function now() { return new Date().getTime(); }
function trim(s) { return String(s).replace(/^\s+|\s+$/g, ""); }
function words(s) { return trim(s) === "" ? [] : trim(s).split(/\s+/); }
function tag(k) { return "K" + (k + 1); }
function status(s) { outlet(0, ["status", "set"].concat(words(s))); post("MIDI Mixer: " + s + "\n"); }
function ui(key, s) { outlet(0, [key, "set"].concat(words(s))); }
function tp() { outlet(0, ["tp", "script"].concat(arrayfromargs(arguments))); }
function valueOf(k) { var c = knobs[k]; return Math.round(c.min + (c.max - c.min) * xs[k]); }
function posOf(k, v) { var c = knobs[k]; return c.max === c.min ? 0 : clip((v - c.min) / (c.max - c.min), 0, 1); }

// ------------------------------------------------------------------ the entry window
// -> {kind, hex, toks|fields, ckOn, label} or {err}
var VALUE_TOKENS = { x: "v", xx: "v", xh: "h", xl: "l", nh: "nh", nl: "nl" };
var CK_TOKENS = { ck: 1, cs: 1, chk: 1, chks: 1, chksm: 1, chcksm: 1, chksum: 1, checksum: 1, sum: 1 };
var TYPES = {                                    // decimal messages: the fields after the word
    cc: { f: ["channel", "controller"], label: "CC" }, pb: { f: ["channel"], label: "Pitch bend" },
    pc: { f: ["channel"], label: "Program" }, at: { f: ["channel"], label: "Aftertouch" },
    pat: { f: ["channel", "key"], label: "Poly AT" },
    nrpn: { f: ["channel", "parameter"], label: "NRPN" }, rpn: { f: ["channel", "parameter"], label: "RPN" } };
var ALIASES = { prog: "pc", pgm: "pc", program: "pc", bend: "pb", pitchbend: "pb", ctrl: "cc", cp: "at", polyat: "pat" };

function parseEntry(s, ckOn) {
    var raw = words(String(s).replace(/[,;]/g, " ")), i, t;
    if (raw.length === 0) return { err: "empty" };
    var first = raw[0].toLowerCase();
    if (first === "f0") {                                        // SysEx, hex
        var toks = [], hasCk = false, hasV = false;
        for (i = 0; i < raw.length; i++) {
            t = raw[i].toLowerCase();
            if (VALUE_TOKENS[t]) { toks.push({ t: VALUE_TOKENS[t] }); hasV = true; continue; }
            if (CK_TOKENS[t]) { toks.push({ t: "ck" }); hasCk = true; continue; }
            if (!/^[0-9a-f]{1,2}$/.test(t)) return { err: "'" + raw[i] + "' is not a hex byte - use xx for the value (Ck switch for the checksum)" };
            toks.push({ b: parseInt(t, 16) });
        }
        if (toks[toks.length - 1].b !== 0xF7) return { err: "SysEx must end with F7" };
        for (i = 1; i < toks.length - 1; i++)
            if (toks[i].b !== undefined && toks[i].b > 0x7F) return { err: "byte " + (i + 1) + " (" + hx(toks[i].b) + ") must be 00-7F inside SysEx" };
        if (ckOn && !hasCk) toks.splice(toks.length - 1, 0, { t: "ck" });
        return { kind: "sysex", hex: true, toks: toks, ckOn: ckOn || hasCk, hasV: hasV, label: "SysEx" };
    }
    var kw = ALIASES[first] || first;
    if (kw === "note" || kw === "on" || kw === "off" || kw === "noteon" || kw === "noteoff") return { err: "notes are not supported" };
    var ty = TYPES[kw];
    if (!ty) {
        if (/^[89a-e][0-9a-f]$/.test(first)) return { err: "type channel messages in decimal, e.g. CC 1 7 x or PB 1 x" };
        return { err: "start with F0 (SysEx, hex) or CC, PB, PC, AT, PAT, NRPN, RPN (decimal)" };
    }
    var need = ty.f.length + 1;
    if (raw.length !== need + 1) return { err: ty.label + " needs " + need + " numbers: " + kw.toUpperCase() + " " + ty.f.join(" ") + " value, e.g. " + example(kw) };
    var fields = [], nx = 0;
    for (i = 1; i < raw.length; i++) {
        t = raw[i].toLowerCase();
        if (t === "x" || t === "xx") { fields.push(null); nx++; continue; }
        if (!/^-?[0-9]+$/.test(t)) return { err: "'" + raw[i] + "' - " + ty.label + " numbers are decimal (x = the value)" };
        fields.push(parseInt(t, 10));
    }
    if (fields[0] === null || fields[0] < 1 || fields[0] > 16) return { err: "channel must be 1-16" };
    for (i = 1; i < fields.length - 1; i++) {
        var top = (kw === "nrpn" || kw === "rpn") ? 16383 : 127;
        if (fields[i] !== null && (fields[i] < 0 || fields[i] > top)) return { err: ty.f[i] + " must be 0-" + top };
    }
    if (fields[fields.length - 1] !== null && fields.length > 0 && nx === 0) { /* fixed value: allowed */ }
    return { kind: kw, hex: false, fields: fields, ckOn: false, hasV: nx > 0, label: ty.label };
}
function example(kw) { return { cc: "CC 1 7 x", pb: "PB 1 x", pc: "PC 1 x", at: "AT 1 x", pat: "PAT 1 60 x", nrpn: "NRPN 1 1234 x", rpn: "RPN 1 0 x" }[kw]; }

// the text shown back in the entry window (tidy, as the user wrote it)
function entryText(p) {
    if (p.hex) {
        var r = [], i, t;
        for (i = 0; i < p.toks.length; i++) {
            t = p.toks[i];
            if (t.b !== undefined) r.push(hx(t.b));
            else if (t.t === "ck") r.push("Ck");
            else r.push({ v: "xx", h: "xh", l: "xl", nh: "nh", nl: "nl" }[t.t]);
        }
        return r.join(" ");
    }
    var out = [p.kind.toUpperCase()];
    for (var j = 0; j < p.fields.length; j++) out.push(p.fields[j] === null ? "x" : String(p.fields[j]));
    return out.join(" ");
}

// bits the value has to fit in: [lowest, highest]
function limits(p) {
    if (!p) return [-8192, 16383];
    if (p.hex) {
        var b = 7, i;
        for (i = 0; i < p.toks.length; i++) { if (p.toks[i].t === "h" || p.toks[i].t === "l") b = 14; else if (p.toks[i].t === "nh" || p.toks[i].t === "nl") b = Math.max(b, 8); }
        return [-(1 << (b - 1)), (1 << b) - 1];
    }
    if (p.kind === "pb") return [-8192, 16383];
    if (p.kind === "nrpn" || p.kind === "rpn") return [0, 16383];
    return [0, 127];
}
function defaultRange(p) {
    if (p.kind === "pb") return [-8192, 8191];
    if (p.kind === "nrpn" || p.kind === "rpn") return [0, 16383];
    return [0, 127];
}

// fill the message with value v -> bytes
function build(p, k, v) {
    var m = [], i, t;
    if (p.hex) {
        var u14 = v & 0x3FFF, sum = 0;
        for (i = 0; i < p.toks.length; i++) {
            t = p.toks[i];
            if (t.b !== undefined) { m.push(t.b); continue; }
            switch (t.t) {
                case "v": m.push(v & 0x7F); break;
                case "h": m.push((u14 >> 7) & 0x7F); break;
                case "l": m.push(u14 & 0x7F); break;
                case "nh": m.push(((v & 0xFF) >> 4) & 0x0F); break;
                case "nl": m.push(v & 0x0F); break;
                case "ck":                              // Roland: 128 - (sum of the bytes after F0 41 dev model cmd) mod 128
                    sum = 0;
                    for (var j = 5; j < m.length; j++) sum += m[j];
                    m.push((128 - (sum % 128)) % 128);
                    break;
            }
        }
        return m;
    }
    var f = [];
    for (i = 0; i < p.fields.length; i++) f.push(p.fields[i] === null ? v : p.fields[i]);
    var ch = clip(f[0], 1, 16) - 1, c7 = function (n) { return clip(n, 0, 127); };
    switch (p.kind) {
        case "cc": return [0xB0 | ch, c7(f[1]), c7(f[2])];
        case "pc": return [0xC0 | ch, c7(f[1])];
        case "at": return [0xD0 | ch, c7(f[1])];
        case "pat": return [0xA0 | ch, c7(f[1]), c7(f[2])];
        case "pb":
            var raw = Math.min(knobs[k].min, knobs[k].max) < 0 ? f[1] + 8192 : f[1];   // -8192..8191 or 0..16383
            raw = clip(raw, 0, 16383);
            return [0xE0 | ch, raw & 0x7F, raw >> 7];
        case "nrpn": case "rpn":
            var pn = clip(f[1], 0, 16383), val = clip(f[2], 0, 16383), st = 0xB0 | ch;
            var a = p.kind === "nrpn" ? [99, 98] : [101, 100];
            m = [st, a[0], pn >> 7, st, a[1], pn & 0x7F];
            if (Math.max(Math.abs(knobs[k].min), Math.abs(knobs[k].max)) > 127) m = m.concat([st, 6, val >> 7, st, 38, val & 0x7F]);
            else m = m.concat([st, 6, val & 0x7F]);
            return m;
    }
    return [];
}

// read the value out of an incoming message that fits knob k (Follow); null if it does not fit
function decode(p, k, m) {
    var i, t, v7 = null, h = 0, l = 0, nh = 0, nl = 0, has14 = false, hasN = false;
    if (p.hex) {
        if (m.length !== p.toks.length) return null;
        for (i = 0; i < m.length; i++) {
            t = p.toks[i];
            if (t.b !== undefined) { if (m[i] !== t.b) return null; continue; }
            if (t.t === "v") v7 = m[i]; else if (t.t === "h") { h = m[i]; has14 = true; } else if (t.t === "l") { l = m[i]; has14 = true; }
            else if (t.t === "nh") { nh = m[i]; hasN = true; } else if (t.t === "nl") { nl = m[i]; hasN = true; }
        }
        var v, bits;
        if (has14) { v = (h << 7) | l; bits = 14; } else if (hasN) { v = (nh << 4) | nl; bits = 8; } else if (v7 !== null) { v = v7; bits = 7; } else return null;
        if (Math.min(knobs[k].min, knobs[k].max) < 0 && v > Math.max(knobs[k].min, knobs[k].max)) v -= (1 << bits);
        return v;
    }
    if (p.kind === "nrpn" || p.kind === "rpn" || p.fields[p.fields.length - 1] !== null) return null;
    var want = build(p, k, 0);                  // compare the fixed bytes
    if (m.length !== want.length || m[0] !== want[0]) return null;
    switch (p.kind) {
        case "cc": case "pat": return m[1] === want[1] ? m[2] : null;
        case "pc": case "at": return m[1];
        case "pb": var r = m[1] | (m[2] << 7); return Math.min(knobs[k].min, knobs[k].max) < 0 ? r - 8192 : r;
    }
    return null;
}

// ------------------------------------------------------------------ knobs
function p(k, x) {                              // a knob moved (hand or automation)
    k = k | 0;
    if (k < 0 || k >= NK) return;
    xs[k] = clip(+x, 0, 1);
    if (knobs[k].type === 2) xs[k] = xs[k] >= 0.5 ? 1 : 0;              // a switch is off or on
    if (!ready) return;
    views(k);
    var v = valueOf(k);
    if (!quiet && v !== lastSent[k]) picked[k] = false;      // moved here: the synth's knob no longer matches
    vlab(k, disp(k, v));
    if (k === sel && editMode) showSends();
    if (!quiet && knobs[k].grp) drag(k);
    if (!parsed[k] || v === lastSent[k]) return;
    if (!pending[k]) { pending[k] = true; pendingOrder.push(k); }
    if (flushArmed) return;
    var wait = RATE - (now() - lastFlush);
    if (wait <= 0) flush(); else { flushArmed = true; flushTask.schedule(wait); }
}

function views(k) {                            // the fader and switch show what the (hidden) dial holds
    if (knobs[k].type === 1) outlet(1, ["f" + k, "set", xs[k]]);
    else if (knobs[k].type === 2) outlet(1, ["b" + k, "set", xs[k] >= 0.5 ? 1 : 0]);
}
function fs(k, x) { k = k | 0; if (k >= 0 && k < NK) outlet(3, [k, clip(+x, 0, 1)]); }    // the fader was moved: move the dial (Live parameter)
function sw(k, v) { k = k | 0; if (k >= 0 && k < NK) outlet(3, [k, +v ? 1 : 0]); }          // the switch was clicked

function drag(k) {                              // a group: the other knobs go to the same place in their own range (0-100 %)
    for (var j = 0; j < NK; j++) {
        if (j === k || !knobs[j].on || knobs[j].grp !== knobs[k].grp) continue;
        var x = knobs[j].grev !== knobs[k].grev ? 1 - xs[k] : xs[k];         // Reverse: this one moves the other way
        if (xs[j] === x) continue;
        picked[j] = false;
        quiet = true; outlet(3, [j, x]); quiet = false;          // the dial moves, and p() sends its message
    }
}

function flush() {
    flushArmed = false; lastFlush = now();
    var list = pendingOrder; pending = {}; pendingOrder = [];
    for (var i = 0; i < list.length; i++) send(list[i]);
}

function send(k) {
    var pr = parsed[k];
    if (!pr) return;
    var v = valueOf(k), m = build(pr, k, v);
    for (var i = 0; i < m.length; i++) outlet(2, m[i]);
    lastSent[k] = v;
}

function pick(k) {                              // a knob's name was clicked: in Edit, select it; a double click opens Edit
    k = k | 0;
    var t = now(), dbl = k === lastPick && t - lastPickT < DBL;
    lastPick = dbl ? -1 : k; lastPickT = t;
    if (editMode) { select(k); return; }
    showNames();                                // the name button doesn't stay lit
    if (dbl) { setEdit(1); select(k); }
}
var lastV = -1, lastVT = 0;
function vclick(k) {                            // the value under a knob was clicked: the same as its name
    k = k | 0;
    outlet(1, ["v" + k, "set", 0]);             // the label doesn't stay lit
    var t = now(), dbl = k === lastV && t - lastVT < DBL;
    lastV = dbl ? -1 : k; lastVT = t;
    if (!knobs[k].on) return;
    if (editMode) { select(k); return; }
    if (dbl) { setEdit(1); select(k); }
}

function select(k) {
    if (learning && (k | 0) !== sel) stopLearn();
    sel = clip(k | 0, 0, NK - 1);
    showNames(); showEditor(); store();
    var c = knobs[sel];
    status(tag(sel) + " " + c.name + (c.tpl ? "" : " - type its message and press Enter, or click a line in the monitor"));
}

function add() {
    for (var k = 0; k < NK; k++) if (!knobs[k].on) {
        knobs[k] = defKnob(k, true); parsed[k] = null; lastSent[k] = null; picked[k] = false; lastIn[k] = null;
        xs[k] = 0; quiet = true; outlet(3, [k, 0]); quiet = false;
        showKnob(k); layout();
        if (!editMode) setEdit(1);
        select(k);
        status(tag(k) + " added - type its message and press Enter");
        return;
    }
    status("All 16 knobs are in use");
}

function del() {
    var k = sel, n = 0, j;
    for (j = 0; j < NK; j++) if (knobs[j].on) n++;
    if (n <= 1) { status("The last knob can't be deleted"); return; }
    knobs[k] = defKnob(k, false); parsed[k] = null; lastSent[k] = null; picked[k] = false; lastIn[k] = null;
    for (j = k - 1; j >= 0 && !knobs[j].on; j--);
    if (j < 0) for (j = 0; j < NK && !knobs[j].on; j++);
    layout(); select(j);
    status(tag(k) + " deleted. + adds a knob");
}

// ------------------------------------------------------------------ the editor
function edit(v) { setEdit(+v); }              // the Edit button
var edRect = {};                                // the editor parts' places, sent by the patch at load ("edrects")
function edrects() { var a = arrayfromargs(arguments); for (var i = 0; i + 4 < a.length; i += 5) edRect[a[i]] = a.slice(i + 1, i + 5); }
var BUTTONS = ["b_edit", "b_add", "b_pickup", "b_info", "b_midiin", "b_snap", "b_onplay", "b_store",
               "b_slot0", "b_slot1", "b_slot2", "b_slot3", "b_slot4", "b_slot5", "b_slot6", "b_slot7"];
var EDITOR = ["e_tag", "e_name", "e_learn", "e_del", "e_ind", "e_place", "e_entry", "e_ck", "e_snap", "e_l1", "e_range",
              "e_l2", "e_from", "e_l3", "e_to", "e_type", "e_l4", "e_lo", "e_l5", "e_hi", "e_cent", "e_grp", "e_grev", "mon", "e_status"];
function setEdit(v) {                           // show or hide the editor beside the knobs
    editMode = !!v;
    if (!editMode && learning) stopLearn();
    outlet(0, ["editbtn", "set", editMode ? 1 : 0]);
    if (!knobs[sel].on) for (sel = 0; sel < NK && !knobs[sel].on; sel++);
    for (var i = 0; i < EDITOR.length; i++) {
        var r = edRect[EDITOR[i]];
        if (editMode && r) put(EDITOR[i], r[0], r[1], r[2], r[3]); else park(EDITOR[i]);
    }
    var shift = edRect.b_edit && edRect.e_tag ? edRect.b_edit[0] - edRect.e_tag[0] : 0;   // the editor's width
    for (i = 0; i < BUTTONS.length; i++) {      // collapsed: the buttons move beside the knobs
        r = edRect[BUTTONS[i]];
        if (r) put(BUTTONS[i], r[0] - (editMode ? 0 : shift), r[1], r[2], r[3]);
    }
    showNames(); showEditor();
    if (editMode) status("EDIT " + tag(sel) + " " + knobs[sel].name + ": click a knob's name or value to edit another");
}
function countOn() { var n = 0; for (var k = 0; k < NK; k++) if (knobs[k].on) n++; return n; }

function name() {
    var t = trim(arrayfromargs(arguments).join(" "));
    if (t === "") t = "Knob " + (sel + 1);
    knobs[sel].name = t.substr(0, 24);
    showKnob(sel); store();
}

function entry() {                              // Enter in the message window
    setEntry(arrayfromargs(arguments).join(" "), knobs[sel].ck);
}

function setEntry(text, ckOn) {
    var c = knobs[sel];
    if (trim(text) === "") {
        c.tpl = ""; parsed[sel] = null; lastSent[sel] = null;
        showKnob(sel); showEditor(); store();
        status(tag(sel) + ": message cleared");
        return;
    }
    var pr = parseEntry(text, ckOn);
    if (pr.err) { status(tag(sel) + ": " + pr.err); showInd(null, pr.err); return; }
    var oldKind = parsed[sel] ? parsed[sel].kind : null, lim = limits(pr);
    if (oldKind !== pr.kind) {                  // a new kind of message: its usual range, unless a range that fits was chosen
        var fits = Math.min(c.min, c.max) >= lim[0] && Math.max(c.min, c.max) <= lim[1];
        if (!fits || (c.min === 0 && c.max === 127)) {
            var d = defaultRange(pr); c.min = d[0]; c.max = d[1];
            if (c.min < 0) moveTo(sel, posOf(sel, 0));              // bipolar: start in the middle
        }
    }
    c.ck = pr.ckOn ? 1 : 0;
    c.tpl = entryText(pr);                      // Ck on: the message shows Ck where the checksum goes (before F7 unless typed elsewhere)
    parsed[sel] = pr; lastSent[sel] = null;
    showKnob(sel); showEditor(); store();
    status(tag(sel) + ": " + pr.label + " set" + (pr.hasV ? "" : " - no x in it, it always sends the same bytes") + rangeWarn(sel));
}

function moveTo(k, x) { picked[k] = false; xs[k] = x; lastSent[k] = valueOf(k); quiet = true; outlet(3, [k, x]); quiet = false; }

function ck(v) {                                // Ck switch
    var c = knobs[sel], on = +v ? 1 : 0;
    if (!c.tpl) { c.ck = on; store(); return; }
    if (parsed[sel] && !parsed[sel].hex) { c.ck = 0; outlet(0, ["ck", "set", 0]); if (on) status("Ck (checksum) is only for SysEx"); return; }
    var t = c.tpl;
    if (!on) {                                  // off: also take out a Ck typed in the message
        var w = words(t), r = [];
        for (var i = 0; i < w.length; i++) if (!CK_TOKENS[w[i].toLowerCase()]) r.push(w[i]);
        t = r.join(" ");
    }
    setEntry(t, on);
}

function range(i) {                             // Range menu
    i = i | 0;
    if (i < 0 || i >= CUSTOM) { showEditor(); return; }
    setRange(RANGES[i][1], RANGES[i][2]);
}
function from(v) { setRange(Math.round(v), knobs[sel].max); }
function to(v) { setRange(knobs[sel].min, Math.round(v)); }

function setRange(a, b) {
    var c = knobs[sel], keep = valueOf(sel);
    c.min = a; c.max = b; lastSent[sel] = null;
    moveTo(sel, posOf(sel, clip(keep, Math.min(a, b), Math.max(a, b))));
    lastSent[sel] = null;
    showKnob(sel); showEditor(); store();
    status(tag(sel) + " range " + a + " to " + b + (b < a ? " (reversed)" : "") + rangeWarn(sel));
}

function rangeWarn(k) {
    var pr = parsed[k], c = knobs[k];
    if (!pr) return "";
    var lim = limits(pr), lo = Math.min(c.min, c.max), hi = Math.max(c.min, c.max);
    if (lo >= lim[0] && hi <= lim[1]) return "";
    return " - WARNING: " + pr.label + (pr.hex ? " with this value format" : "") + " takes " + lim[0] + " to " + lim[1];
}

// ------------------------------------------------------------------ display
function showKnob(k) {
    var c = knobs[k];
    outlet(1, ["n" + k, "text", c.name]);
    outlet(1, ["n" + k, "texton", c.name]);
    vlab(k, disp(k, valueOf(k)));
    outlet(1, ["d" + k, "_parameter_shortname", c.name]);
    var lo = c.lo || (c.type === 2 ? "Off" : ""), hi = c.hi || (c.type === 2 ? "On" : "");
    outlet(1, ["l" + k, "set", c.type === 2 ? "" : c.lo]);
    outlet(1, ["h" + k, "set", c.type === 2 ? "" : c.hi]);
    outlet(1, ["b" + k, "text", lo]); outlet(1, ["b" + k, "texton", hi]);
    views(k);      // the name Live shows for automation
}

function showNames() {
    for (var k = 0; k < NK; k++) outlet(1, ["n" + k, "set", editMode && k === sel ? 1 : 0]);   // the knob being edited is lit
}

function showEditor() {
    var c = knobs[sel];
    ui("tag", tag(sel));
    outlet(0, ["nametext", "set"].concat(words(c.name)));
    outlet(0, ["entry", "set"].concat(words(c.tpl)));
    outlet(0, ["ck", "set", c.ck ? 1 : 0]);
    outlet(0, ["from", "set", c.min]);
    outlet(0, ["to", "set", c.max]);
    var r = CUSTOM;
    for (var i = 0; i < CUSTOM; i++) if (RANGES[i][1] === c.min && RANGES[i][2] === c.max) r = i;
    outlet(0, ["range", "set", r]);
    showInd(parsed[sel]);
    showSends();
    showPlace();
    showSettings();
}

function showInd(pr, err) {                     // HEX / DEC indicator
    if (err) { ui("ind", "?"); return; }
    if (!pr) { ui("ind", "HEX or DEC"); return; }
    ui("ind", (pr.hex ? "HEX " : "DEC ") + pr.label);
}

function showSends() {}                         // (the Sends line was removed from the editor in 2.7.1)

// show the knobs that are on, packed in order, 8 per row; the editor only in Edit mode
// Parts not in use are parked outside the device's visible area (moved, not hidden): moving works in Live,
// where showing a hidden object did not.
var OFF = 3000;
function park(v) { tp("sendbox", v, "presentation_rect", OFF, 0, 20, 20); }
function put(v, x, y, w, h) { tp("sendbox", v, "presentation_rect", x, y, w, h); }

function layout() {                             // each knob sits in its own place: 2 rows of 8
    fixCells();
    for (var k = 0; k < NK; k++) {
        var on = knobs[k].on, t = knobs[k].type;
        if (!on) { park("kn" + k); park("kv" + k); park("kd" + k); park("ks" + k); park("kb" + k); park("kl" + k); park("kh" + k); continue; }
        var cell = knobs[k].cell, x = 4 + (cell % ROW) * 52, y = Math.floor(cell / ROW) * 85;
        put("kn" + k, x + 2, y + 1, 48, 14);
        put("kv" + k, x, y + 58, 50, 13);
        if (t === 0) {                          // knob: low label bottom left, high label bottom right
            put("kd" + k, x + 7, y + 16, 38, 40); park("ks" + k); park("kb" + k);
            put("kl" + k, x, y + 46, 24, 11);
            put("kh" + k, x + 28, y + 46, 24, 11);
            tp("sendbox", "kh" + k, "textjustification", 2);
        } else if (t === 1) {                   // fader: high label top right, low label bottom right
            put("ks" + k, x + 8, y + 16, 16, 41); park("kd" + k); park("kb" + k);
            put("kh" + k, x + 26, y + 16, 26, 11);
            tp("sendbox", "kh" + k, "textjustification", 0);
            put("kl" + k, x + 26, y + 46, 26, 11);
        } else {                                // switch: the labels are on the button
            put("kb" + k, x + 4, y + 26, 44, 20); park("kd" + k); park("ks" + k); park("kl" + k); park("kh" + k);
        }
    }
}

function fixCells() {                           // every knob in use gets a free place (the first free one if it has none)
    var used = {}, k, c;
    for (k = 0; k < NK; k++) {
        c = knobs[k].cell;
        if (!knobs[k].on) { knobs[k].cell = -1; continue; }
        if (c < 0 || c >= NK || used[c]) knobs[k].cell = -1; else used[c] = true;
    }
    for (k = 0; k < NK; k++) if (knobs[k].on && knobs[k].cell < 0) {
        for (c = 0; used[c]; c++);
        knobs[k].cell = c; used[c] = true;
    }
}

function place(i) {                             // the Place menu (R1 C1 .. R2 C8): move the knob; a knob already there swaps with it
    var to = clip(i | 0, 0, ROWS * ROW - 1), from = knobs[sel].cell;
    for (var j = 0; j < NK; j++) if (j !== sel && knobs[j].on && knobs[j].cell === to) { knobs[j].cell = from; status(tag(sel) + " swapped places with " + tag(j) + " " + knobs[j].name); }
    knobs[sel].cell = to;
    layout(); showPlace(); store();
}
function showPlace() {
    outlet(0, ["place", "set", knobs[sel].cell]);
    outlet(0, ["grp", "set", knobs[sel].grp]);
}

function type(i) {                             // Type: Knob, Fader, Switch (the Live parameter stays the same dial)
    var c = knobs[sel]; c.type = clip(i | 0, 0, LOOKS.length - 1);
    if (c.type === 2) p(sel, xs[sel]);         // a switch snaps to off or on
    layout(); showKnob(sel); showSettings(); store();
    status(tag(sel) + " is a " + LOOKS[c.type].toLowerCase() + (c.type === 2 ? ": off sends From, on sends To" : ""));
}
function labText(a) { var t = trim(a.join(" ")); return t === "bang" ? "" : t; }
function lolab() { knobs[sel].lo = labText(arrayfromargs(arguments)); showKnob(sel); store(); }
function hilab() { knobs[sel].hi = labText(arrayfromargs(arguments)); showKnob(sel); store(); }
function cent(v) {                              // Centered: show the value around 0, send the same as before
    knobs[sel].cent = +v ? 1 : 0; showKnob(sel); store();
    if (+v) status(tag(sel) + " shown centred: " + disp(sel, knobs[sel].min) + " .. " + disp(sel, knobs[sel].max) + " (sends " + knobs[sel].min + " .. " + knobs[sel].max + ")");
}
function grev(v) {                              // Reverse in its group
    knobs[sel].grev = +v ? 1 : 0; store();
    status(tag(sel) + (knobs[sel].grev ? " moves the opposite way to its group" : " moves with its group"));
}
function showSettings() {
    var c = knobs[sel];
    outlet(0, ["type", "set", c.type]);
    outlet(0, ["lolab", "set"].concat(words(c.lo)));
    outlet(0, ["hilab", "set"].concat(words(c.hi)));
    outlet(0, ["cent", "set", c.cent]);
    outlet(0, ["grev", "set", c.grev]);
}

function group(i) {                             // the Group menu: - (none), A, B, C, D
    var c = knobs[sel]; c.grp = clip(i | 0, 0, GROUPS.length - 1);
    vlab(sel, disp(sel, valueOf(sel)));
    store();
    if (!c.grp) { status(tag(sel) + " is in no group"); return; }
    var n = 0; for (var j = 0; j < NK; j++) if (knobs[j].on && knobs[j].grp === c.grp) n++;
    status("Group " + GROUPS[c.grp] + ": " + n + " knob" + (n === 1 ? "" : "s") + ". Moving one moves the others to the same % of their range");
}

// ------------------------------------------------------------------ Snap and presets
function snap() {                               // send every knob, paced; press again to stop
    if (snapping) { snapping = false; snapTask.cancel(); status("Snap stopped"); return; }
    startSnap("Snap: ");
}

function startSnap(why) {
    snapping = false; snapTask.cancel();
    snapList = [];
    for (var k = 0; k < NK; k++) if (knobs[k].on && parsed[k]) snapList.push(k);
    if (snapList.length === 0) { status("No knob has a message yet"); return; }
    snapping = true;
    snapDone = why + "sent " + snapList.length + " knob" + (snapList.length === 1 ? "" : "s");
    status(why + "sending " + snapList.length + "...");
    snapStep();
}

function snapStep() {
    if (!snapping) return;
    send(snapList.shift());
    if (snapList.length === 0) { snapping = false; status(snapDone); return; }
    snapTask.schedule(Math.max(RATE, 10));
}

function autosnap(v) {                          // On Play switch
    autoSnap = !!(+v);
    if (ready) status(autoSnap ? "On Play: the knobs are sent each time Live plays from the start" : "On Play off");
}

function playing(v) {                           // Live's transport started or stopped
    if (+v && autoSnap && ready) outlet(0, ["gettime", "bang"]);     // ask live.object where playback starts
}

function songtime(t) {                          // where playback started, in beats
    if (+t < 0.5) startSnap("Play from the start: ");
}

function storemode(v) {
    storeMode = !!(+v);
    if (storeMode) status("STORE: click a slot 1-8 to keep the knob values there (Store again cancels)");
    else if (ready) status("Store cancelled");
}

function slot(k, v) {                           // a slot was clicked (or automated)
    k = k | 0;
    if (k < 0 || k >= NP || !ready) return;
    if (storeMode) storeSlot(k); else recallSlot(k);
}

function storeSlot(k) {
    var vals = [];
    for (var i = 0; i < NK; i++) vals.push(knobs[i].on && parsed[i] ? valueOf(i) : null);
    presets[k] = vals; activeSlot = k; storeMode = false;
    outlet(0, ["storebtn", "set", 0]);
    showSlots(); store();
    status("Preset " + (k + 1) + " stored");
}

function recallSlot(k) {
    if (!presets[k]) { showSlots(); status("Preset " + (k + 1) + " is empty - press Store, then " + (k + 1)); return; }
    var vals = presets[k], i;
    quiet = true;                               // the knobs move without sending one by one: the paced send below does it
    for (i = 0; i < NK; i++) {
        if (!knobs[i].on || !parsed[i] || vals[i] === null || vals[i] === undefined) continue;
        xs[i] = posOf(i, vals[i]);
        lastSent[i] = valueOf(i); picked[i] = false;
        outlet(3, [i, xs[i]]);                  // Live records the move when automation is armed
        vlab(i, disp(i, valueOf(i)));
    }
    quiet = false;
    activeSlot = k;
    showSlots(); store();
    if (editMode) showSends();
    startSnap("Preset " + (k + 1) + ": ");
}

function showSlots() {
    for (var k = 0; k < NP; k++) {
        var t = String(k + 1) + (presets[k] ? " *" : "");
        outlet(1, ["s" + k, "text", t]);
        outlet(1, ["s" + k, "texton", t]);
        outlet(1, ["s" + k, "set", k === activeSlot ? 1 : 0]);
    }
}

// ------------------------------------------------------------------ Learn
function learn() {                              // the Learn button (Edit mode)
    if (learning) { finishLearn(); return; }
    learning = true; learnMsgs = [];
    outlet(0, ["learnbtn", "set", 1]);
    status("LEARN " + tag(sel) + ": move the knob on the synth through its range, then press Learn again");
}

function stopLearn() {
    learning = false; learnTask.cancel();
    outlet(0, ["learnbtn", "set", 0]);
}

function learnAdd(m) {
    learnMsgs.push(m.slice(0));
    if (learnMsgs.length > 500) learnMsgs.shift();
    status("LEARN " + tag(sel) + ": " + learnMsgs.length + " messages - press Learn when done");
    learnTask.cancel();
    learnTask.schedule(2000);
}

function learnIdle() {                          // 2 s without anything new: finish if there is enough
    if (learning && (nrpnOf(learnMsgs) || distinct(groupOf(learnMsgs)) >= 2)) finishLearn();
}

function groupOf(msgs) {                        // the most common kind of message
    var groups = {}, best = null, i, k, m;
    for (i = 0; i < msgs.length; i++) {
        m = msgs[i];                            // SysEx: length + first 4 bytes; CC and poly AT: status + number; others: status
        var hi = m[0] & 0xF0;
        k = m.length + ":" + hexs(m.slice(0, m[0] === 0xF0 ? 4 : ((hi === 0xB0 || hi === 0xA0) ? 2 : 1)));
        (groups[k] = groups[k] || []).push(m);
        if (!best || groups[k].length > groups[best].length) best = k;
    }
    return best ? groups[best] : [];
}

function distinct(g) {
    var seen = {}, n = 0;
    for (var i = 0; i < g.length; i++) { var k = g[i].join(","); if (!seen[k]) { seen[k] = 1; n++; } }
    return n;
}

function rolandOk(g) {                          // does the byte before F7 hold a Roland checksum in every message?
    for (var i = 0; i < g.length; i++) {
        var m = g[i], sum = 0, j;
        if (m.length < 9 || m[1] !== 0x41) return false;
        for (j = 5; j < m.length - 2; j++) sum += m[j];
        if ((128 - (sum % 128)) % 128 !== m[m.length - 2]) return false;
    }
    return true;
}

// NRPN / RPN: CC 99+98 (or 101+100) choose the parameter, CC 6 (+38) carry the value
function nrpnOf(msgs) {
    var i, m, ch = -1, sel_ = {}, kind = null, vals = [], msb = null, lsb = 0, fine = false;
    for (i = 0; i < msgs.length; i++) {
        m = msgs[i];
        if ((m[0] & 0xF0) !== 0xB0) continue;
        var c = m[1], v = m[2];
        if (c === 99 || c === 98) { kind = "nrpn"; sel_[c] = v; ch = m[0] & 15; }
        else if (c === 101 || c === 100) { kind = "rpn"; sel_[c] = v; ch = m[0] & 15; }
        else if (kind && (m[0] & 15) === ch && c === 6) { msb = v; vals.push(fine ? (msb << 7) | lsb : msb); }
        else if (kind && (m[0] & 15) === ch && c === 38) { lsb = v; fine = true; if (msb !== null) vals[vals.length ? vals.length - 1 : 0] = (msb << 7) | lsb; }
    }
    if (!kind || vals.length === 0) return null;
    var hiC = kind === "nrpn" ? 99 : 101, loC = kind === "nrpn" ? 98 : 100;
    return { kind: kind, ch: ch + 1, param: ((sel_[hiC] || 0) << 7) | (sel_[loC] || 0), vals: vals, fine: fine };
}

function finishLearn() {
    stopLearn();
    var text = null, ckOn = 0, vals = [], warn = "", g, i, j;
    var nr = nrpnOf(learnMsgs);
    if (nr) {                                   // NRPN / RPN
        text = nr.kind.toUpperCase() + " " + nr.ch + " " + nr.param + " x";
        vals = nr.vals;
    } else {
        g = groupOf(learnMsgs);
        if (g.length === 0) { status("LEARN: nothing arrived - check MIDI From and arm the track (or Monitor In)"); return; }
        if (distinct(g) < 2) { status("LEARN: only one value arrived - move the synth knob further and try again"); return; }
        var m0 = g[0], last = g[g.length - 1], hi = m0[0] & 0xF0, ch = (m0[0] & 15) + 1;
        if (m0[0] !== 0xF0) {                   // channel messages: the value field is known
            for (i = 0; i < g.length; i++) {
                var m = g[i];
                vals.push(hi === 0xE0 ? ((m[2] << 7) | m[1]) - 8192 : (hi === 0xB0 || hi === 0xA0) ? m[2] : m[1]);
            }
            text = { 176: "CC " + ch + " " + m0[1] + " x", 160: "PAT " + ch + " " + m0[1] + " x", 192: "PC " + ch + " x",
                     208: "AT " + ch + " x", 224: "PB " + ch + " x" }[hi];
            if (!text) { status("LEARN: that kind of message can't be used"); return; }
        } else {                                // SysEx: the bytes that changed are the value
            var L = m0.length, changes = [], ck = -1;
            for (j = 0; j < L; j++) changes[j] = 0;
            for (i = 1; i < g.length; i++) for (j = 0; j < L; j++) if (g[i][j] !== g[i - 1][j]) changes[j]++;
            if (changes[L - 2] > 0 && rolandOk(g)) { ck = L - 2; ckOn = 1; }
            var pos = [];
            for (j = 1; j < L - 1; j++) if (changes[j] > 0 && j !== ck) pos.push(j);
            if (pos.length === 0) { status("LEARN: no value byte found"); return; }
            var toks = [];
            for (j = 0; j < L; j++) toks.push(hx(last[j]));
            if (ck >= 0) toks[ck] = "Ck";
            var lo = -1, hiB = -1, small = true;
            if (pos.length === 1) toks[pos[0]] = "xx";
            else if (pos.length === 2) {
                lo = changes[pos[1]] >= changes[pos[0]] ? pos[1] : pos[0];    // the byte that changes most is the low part
                hiB = lo === pos[0] ? pos[1] : pos[0];
                for (i = 0; i < g.length; i++) if (g[i][lo] > 15 || g[i][hiB] > 15) small = false;
                toks[hiB] = small ? "nh" : "xh"; toks[lo] = small ? "nl" : "xl";
            } else {
                var most = pos[0];
                for (i = 1; i < pos.length; i++) if (changes[pos[i]] > changes[most]) most = pos[i];
                toks[most] = "xx"; pos = [most];
                warn = " - several bytes changed, check the message";
            }
            text = toks.join(" ");
            for (i = 0; i < g.length; i++) {
                var v;
                if (lo >= 0) v = small ? ((g[i][hiB] & 15) << 4) | (g[i][lo] & 15) : (g[i][hiB] << 7) | g[i][lo];
                else v = g[i][pos[0]];
                vals.push(v);
            }
            if (lo >= 0 && !small) {            // 14-bit: values above 8191 that jump around zero are negatives (Korg)
                var top = 0, bottom = 16383;
                for (i = 0; i < vals.length; i++) { top = Math.max(top, vals[i]); bottom = Math.min(bottom, vals[i]); }
                if (top > 12000 && bottom < 4000) for (i = 0; i < vals.length; i++) if (vals[i] > 8191) vals[i] -= 16384;
            }
        }
    }
    knobs[sel].ck = ckOn;
    setEntry(text, ckOn);
    if (!parsed[sel]) return;                   // setEntry said what was wrong
    var c = knobs[sel], a = vals[0], b = vals[0];
    for (i = 1; i < vals.length; i++) { a = Math.min(a, vals[i]); b = Math.max(b, vals[i]); }
    if (parsed[sel].kind === "pb") { a = -8192; b = 8191; }            // a bend wheel: the whole range
    if (b > a) { c.min = a; c.max = b; }
    moveTo(sel, posOf(sel, vals[vals.length - 1]));                  // the knob goes where the synth's knob is
    picked[sel] = true; lastIn[sel] = vals[vals.length - 1];
    vlab(sel, disp(sel, valueOf(sel)));
    showKnob(sel); showEditor(); store();
    status("LEARNED " + tag(sel) + ": " + c.tpl + ", range " + c.min + " to " + c.max + warn);
}

// ------------------------------------------------------------------ MIDI In: pass-through, monitor, Follow
function rx(b) {                                // [midiin]: everything but SysEx passes through
    b = b & 255;
    if (b >= 0xF8) { outlet(2, b); return; }    // clock etc. at once
    if (b === 0xF0) { rxsx = [0xF0]; return; }  // SysEx: from [midiin] here, and from [sysexin] (a repeat is merged)
    if (rxsx) {
        if (b === 0xF7) { var sm = rxsx; sm.push(0xF7); rxsx = null; gotMsg(sm); return; }
        if (b >= 0x80) rxsx = null; else { rxsx.push(b); if (rxsx.length > 512) rxsx = null; return; }
    }
    if (sxbuf) return;
    if (b >= 0x80) {
        if (b >= 0xF0) { rs = 0; rbuf = []; outlet(2, b); return; }
        rs = b; rbuf = [b]; rneed = ((b & 0xF0) === 0xC0 || (b & 0xF0) === 0xD0) ? 1 : 2;
        return;
    }
    if (!rs) { outlet(2, b); return; }
    if (rbuf.length === 0) rbuf = [rs];         // running status
    rbuf.push(b);
    if (rbuf.length - 1 >= rneed) {             // a whole message: pass it on unless Pickup holds it back
        var m = rbuf; rbuf = [];
        if (gotMsg(m) !== false) for (var i = 0; i < m.length; i++) outlet(2, m[i]);
    }
}

function sx(b) {                                // [sysexin]
    b = b & 255;
    if (b === 0xF0) { sxbuf = [0xF0]; return; }
    if (!sxbuf) return;
    sxbuf.push(b);
    if (b === 0xF7) { var m = sxbuf; sxbuf = null; gotMsg(m); }
    else if (sxbuf.length > 512) sxbuf = null;
}

function gotMsg(m) {
    var hi = m[0] & 0xF0;
    inShow(m);
    if (m[0] !== 0xF0 && (hi === 0x80 || hi === 0x90)) return true;   // notes: not shown, not used
    monAdd(m);
    if (learning) { learnAdd(m); return true; }
    return follow(m);
}

function monText(m) {                           // an incoming message in entry-window form
    if (m[0] === 0xF0) return hexs(m);
    var ch = (m[0] & 15) + 1;
    switch (m[0] & 0xF0) {
        case 0xB0: return "CC " + ch + " " + m[1] + " " + m[2];
        case 0xC0: return "PC " + ch + " " + m[1];
        case 0xD0: return "AT " + ch + " " + m[1];
        case 0xA0: return "PAT " + ch + " " + m[1] + " " + m[2];
        case 0xE0: return "PB " + ch + " " + (((m[2] << 7) | m[1]) - 8192);
    }
    return hexs(m);
}
function monKey(m) {                            // repeated movements of the same thing share one line
    if (m[0] === 0xF0) return m.length + ":" + hexs(m.slice(0, m.length > 8 ? m.length - 3 : m.length));
    var hi = m[0] & 0xF0;
    return hexs((hi === 0xB0 || hi === 0xA0) ? m.slice(0, 2) : m.slice(0, 1));
}

function inShow(m) {                            // the device's MIDI In readout: the last message, short
    var hi = m[0] & 0xF0;
    inText = m[0] === 0xF0 ? "SysEx" : hi === 0xB0 ? "CC" + m[1] + " " + m[2] : hi === 0x90 || hi === 0x80 ? "Note" :
             hi === 0xE0 ? "PB" : hi === 0xC0 ? "PC " + m[1] : "AT";
    if (!inDirty) { inDirty = true; inTask.schedule(60); }
}
function showIn() { inDirty = false; outlet(0, ["midiin", "set", "In:", inText]); }

function monAdd(m) {
    var key = monKey(m), item = { m: m.slice(0), key: key, t: monText(m) };
    if (monList.length && monList[0].key === key) monList[0] = item;
    else { monList.unshift(item); if (monList.length > 30) monList.length = 30; }
    if (!monDirty) { monDirty = true; monTask.schedule(80); }
}

function showMon() {
    monDirty = false;
    outlet(0, ["mon", "clear"]);
    for (var i = 0; i < monList.length; i++) outlet(0, ["mon", "append"].concat(words(monList[i].t)));
}

function mon() {                                // a monitor line was clicked: copy it into the entry window
    var a = arrayfromargs(arguments), item = null;
    if (typeof a[0] === "number") item = monList[a[0] | 0];
    if (!item) return;
    var m = item.m, text, ckOn = 0, note = "";
    if (m[0] === 0xF0) {
        if (isRolandDT1(m)) {                   // Roland: drop the checksum (Ck on), the last data byte is the value
            var b = m.slice(0, m.length - 2), w = [];
            for (var i = 0; i < b.length; i++) w.push(i === b.length - 1 ? "xx" : hx(b[i]));
            w.push("F7"); text = w.join(" "); ckOn = 1;
            note = " - Roland: value byte = xx, checksum = Ck (check the value position)";
        } else { text = hexs(m); note = " - now replace the value byte with xx"; }
    } else {
        var parts = words(monText(m));
        parts[parts.length - 1] = "x";
        text = parts.join(" ");
    }
    knobs[sel].ck = ckOn;
    setEntry(text, ckOn);
    if (parsed[sel]) status(tag(sel) + ": " + knobs[sel].tpl + note);
}

function isRolandDT1(m) {
    if (m.length < 10 || m[1] !== 0x41 || m[4] !== 0x12 || m[m.length - 1] !== 0xF7) return false;
    var sum = 0;
    for (var i = 5; i < m.length - 2; i++) sum += m[i];
    return (128 - (sum % 128)) % 128 === m[m.length - 2];
}

function follow(m) {                            // the synth sent a knob's message: move the knob (Jump) or wait (Pickup)
    var pass = true;
    for (var k = 0; k < NK; k++) {
        if (!knobs[k].on || !parsed[k]) continue;
        var v = decode(parsed[k], k, m);
        if (v === null) continue;
        if (pickupMode && !picked[k] && !catches(k, v)) {
            var cur = valueOf(k);
            lastIn[k] = v;
            vlab(k, (v < cur ? "^ " : "v ") + disp(k, cur));   // turn the synth's knob up / down to here
            pass = false;
            continue;
        }
        picked[k] = true; lastIn[k] = v;
        xs[k] = posOf(k, v);
        lastSent[k] = valueOf(k);
        vlab(k, disp(k, lastSent[k]));
        quiet = true; outlet(3, [k, xs[k]]); quiet = false;          // Live records it when automation is armed
        if (k === sel && editMode) showSends();
    }
    return pass;
}

function catches(k, v) {                        // Pickup: does the synth's knob reach ours?
    var cur = valueOf(k), last = lastIn[k], c = knobs[k];
    if (v === cur) return true;
    if (last !== null && last !== undefined && (v - cur) * (last - cur) <= 0) return true;   // it passed over our value
    var tol = Math.max(1, Math.round(Math.abs(c.max - c.min) * 0.02));
    return Math.abs(v - cur) <= tol;            // first message, already close
}

function pickup(v) {                            // the Jump / Pickup switch
    pickupMode = !!(+v);
    for (var k = 0; k < NK; k++) { picked[k] = false; lastIn[k] = null; if (ready && knobs[k].on) vlab(k, disp(k, valueOf(k))); }
    if (ready) status(pickupMode ? "Pickup: a synth knob moves ours only after it reaches our value" : "Jump: a synth knob moves ours at once");
}

// ------------------------------------------------------------------ state (hidden [pattr] blob in the Live set)
function store() {
    var ks = [];
    for (var k = 0; k < NK; k++) { var c = knobs[k]; ks.push(c.on ? [c.name, c.tpl, c.ck, c.min, c.max, c.cell, c.grp, c.type, c.lo, c.hi, c.cent, c.grev] : 0); }
    var s = encodeURIComponent(JSON.stringify({ v: 2, sel: sel, k: ks, p: presets, a: activeSlot })).replace(/%20/g, "+");
    if (s === lastStore) return;
    lastStore = s;
    outlet(0, ["store", s]);
}

function restore() {
    var s = arrayfromargs(arguments).join(" ");
    if (s === "" || s === "0" || s === lastStore) return;
    var o;
    try { o = JSON.parse(decodeURIComponent(s.replace(/\+/g, "%20"))); } catch (e) { post("MIDI Mixer: stored state unreadable\n"); return; }
    if (!o || !o.k) return;
    lastStore = s;
    for (var k = 0; k < NK; k++) {
        var d = o.k[k];
        knobs[k] = defKnob(k, !!d);
        if (d) {
            knobs[k].name = String(d[0]); knobs[k].tpl = String(d[1] || ""); knobs[k].ck = d[2] ? 1 : 0;
            knobs[k].min = +d[3] || 0; knobs[k].max = typeof d[4] === "number" ? d[4] : 127;
            knobs[k].cell = typeof d[5] === "number" ? d[5] : -1; knobs[k].grp = clip(d[6] | 0, 0, GROUPS.length - 1);
            knobs[k].type = clip(d[7] | 0, 0, LOOKS.length - 1); knobs[k].lo = String(d[8] || ""); knobs[k].hi = String(d[9] || "");
            knobs[k].cent = d[10] ? 1 : 0; knobs[k].grev = d[11] ? 1 : 0;
        }
        var pr = knobs[k].tpl ? parseEntry(knobs[k].tpl, knobs[k].ck) : null;
        parsed[k] = pr && !pr.err ? pr : null;
        lastSent[k] = null;
    }
    sel = clip(o.sel | 0, 0, NK - 1);
    presets = [];
    if (o.p && o.p.length) for (var q = 0; q < NP; q++) presets[q] = o.p[q] && o.p[q].length ? o.p[q] : null;
    activeSlot = typeof o.a === "number" ? clip(o.a | 0, -1, NP - 1) : -1;
    if (ready) showAll();
}

// ------------------------------------------------------------------ startup
function showAll() {
    showSlots();
    for (var k = 0; k < NK; k++) showKnob(k);
    var any = false;
    for (k = 0; k < NK; k++) if (knobs[k].tpl) any = true;
    if (sel < 0 || !knobs[sel].on) for (sel = 0; sel < NK && !knobs[sel].on; sel++);
    layout();
    setEdit(!any);                              // nothing set up yet: start in Edit
    status(any ? "MIDI Mixer " + VERSION + " - " + countOn() + " knobs" : "Type the selected knob's message and press Enter");
}

function init() {
    ready = true;
    outlet(0, ["info", "set", VERSION]);         // shows that the script runs
    outlet(0, ["midiin", "set", "In: -"]);
    outlet(0, ["range", "clear"]);
    for (var i = 0; i < RANGES.length; i++) outlet(0, ["range", "append"].concat(words(RANGES[i][0])));
    showMon();
    showAll();
}

function anything() { status("Engine got unknown message: " + messagename); }
function notifydeleted() { flushTask.cancel(); monTask.cancel(); snapTask.cancel(); learnTask.cancel(); }
