// sysex_mixer.js  -  v1.0.0 for SysEx_MIDI_Mixer.amxd
// A SysEx MIDI mixer in the spirit of the old Atari Cubase MIDI Mixer:
// 8 encoders + 8 faders. Each control has its own SysEx template; when the control moves
// (by hand or by Live automation) the template is filled with the value and sent to the synth.
// Built on the SysEx Dump Send 2.0.0 engine, formerly SysEx Record Send (same js + thin patch structure).
// Keep this file in the same folder as the .amxd (or freeze the device).
//
// Template tokens (separated by spaces, case does not matter):
//   F0 41 10 ...  fixed hex bytes
//   vv or xx      value, 7 bit (0-127; negative values as 7-bit two's complement)
//   vh vl         value as 14 bit: high 7 bits, low 7 bits (use "vl vh" for LSB-first synths)
//   nh nl         value as nibbles: high 4 bits, low 4 bits
//   ck            Roland checksum (also ChckSm, cs, chk, checksum, sum ...). Sums the bytes after the "[" marker, or from byte 5 if there is
//                 no marker (F0 41 dev model 12 [address data] ck F7)
//   [             marks where the checksum starts (not a byte)
// Example, Roland D-110 part 1 level:  F0 41 10 16 12 03 00 0B vv ck F7
//
// In:  init, rx <byte> (midiin), sx <byte> (sysexin), p <ctrl> <0..1> (encoder/fader),
//      select <ctrl>, name <text>, tpl <text>, min <n>, max <n>, learn, sendsel, snap, setrate <ms>, midiin 0/1,
//      restore <state> (pattr)
// Out: 0 -> [route status tpltext nametext menu min max last store] (UI)
//      1 -> [route n0..n15 v0..v15] (strip name and value labels)
//      2 -> [midiout]
//      3 -> [route 0..15] (move a control, e.g. when the synth sends a matching message)

autowatch = 0;
inlets = 1;
outlets = 4;

var VERSION = "v1.0.0";
var N = 16;                                     // 0-7 encoders, 8-15 faders

var ctrls = [];                                 // {name, tpl, min, max}
var xs = [];                                    // control positions 0..1 (as the Live parameters report them)
var lastSent = [];                              // last value sent per control (null = never)
var sel = 0;
var ready = false;
var rate = 20;                                  // ms between bursts while a control moves
var lastStore = "";

var pending = {}, pendingOrder = [], flushArmed = false, lastFlush = 0;
var flushTask = new Task(flush, this);

var snapList = [], snapping = false;
var snapTask = new Task(snapStep, this);

var learning = false, learnMsgs = [];
var learnTask = new Task(learnIdle, this);

var cur = null, miInSx = false;
var inOn = true;                                // MIDI In switch: off = ignore everything from the synth

for (var c0 = 0; c0 < N; c0++) {
    ctrls.push(defCtrl(c0));
    xs.push(0);
    lastSent.push(null);
}

// ------------------------------------------------------------------ helpers
function defCtrl(i) { return { name: (i < 8 ? "Enc " : "Fader ") + ((i % 8) + 1), tpl: "", min: 0, max: 127 }; }
function ui(kind, text) { outlet(0, [kind].concat(String(text).replace(/^\s+|\s+$/g, "").split(/\s+/))); }
function status(s) { ui("status", s); post("Mixer: " + s + "\n"); }
function hx(b) { return (b < 16 ? "0" : "") + b.toString(16).toUpperCase(); }
function now() { return new Date().getTime(); }
function tag(i) { return (i < 8 ? "E" : "F") + ((i % 8) + 1); }
function head(m, n) {
    var out = [], i;
    for (i = 0; i < m.length && i < n; i++) out.push(hx(m[i]));
    return out.join(" ") + (m.length > n ? " ..." : "");
}
function clip(v, a, b) { return v < a ? a : (v > b ? b : v); }

// ------------------------------------------------------------------ templates
// parse "F0 41 10 vv ck F7" -> {toks: [{b: byte} | {t: "vv"}], ckStart: index or -1} or {err}
var VARS = { vv: "vv", xx: "vv", vh: "vh", vl: "vl", nh: "nh", nl: "nl",
    ck: "ck", cs: "ck", chk: "ck", chks: "ck", chksm: "ck", chcksm: "ck", chksum: "ck", chcksum: "ck",
    cksm: "ck", cksum: "ck", sum: "ck", checksum: "ck" };   // other spellings are kept as typed

function parseTpl(s) {
    var raw = String(s).replace(/,/g, " ").replace(/\[/g, " [ ").split(/\s+/), toks = [], ckStart = -1, i, t, v;
    for (i = 0; i < raw.length; i++) {
        t = raw[i].toLowerCase();
        if (t === "") continue;
        if (t === "[") { ckStart = toks.length; continue; }
        if (VARS[t]) { toks.push({ t: VARS[t], s: raw[i] }); continue; }
        if (!/^[0-9a-f]{1,2}$/.test(t)) return { err: "'" + raw[i] + "' is not a hex byte or xx/vv/vh/vl/nh/nl/ChckSm" };
        v = parseInt(t, 16);
        toks.push({ b: v });
    }
    if (toks.length === 0) return { err: "empty" };
    if (toks[0].b !== 0xF0 || toks[toks.length - 1].b !== 0xF7) return { err: "a SysEx template must start with F0 and end with F7" };
    for (i = 1; i < toks.length - 1; i++)
        if (toks[i].b !== undefined && toks[i].b > 0x7F) return { err: "byte " + (i + 1) + " (" + hx(toks[i].b) + ") must be 00-7F" };
    return { toks: toks, ckStart: ckStart < 0 ? 5 : ckStart };
}

function tplText(p) {                           // tokens -> tidy text
    var out = [], i;
    for (i = 0; i < p.toks.length; i++) {
        if (i === p.ckStart && hasCk(p) && p.ckStart !== 5) out.push("[");
        out.push(p.toks[i].t ? (p.toks[i].s || p.toks[i].t) : hx(p.toks[i].b));
    }
    return out.join(" ");
}
function hasCk(p) { for (var i = 0; i < p.toks.length; i++) if (p.toks[i].t === "ck") return true; return false; }

function build(p, v) {                          // fill a parsed template with value v (may be negative)
    var u14 = v & 0x3FFF, u7 = v & 0x7F, u8 = v & 0xFF, m = [], i, t, sum;
    for (i = 0; i < p.toks.length; i++) {
        t = p.toks[i];
        if (t.b !== undefined) { m.push(t.b); continue; }
        switch (t.t) {
            case "vv": m.push(u7); break;
            case "vh": m.push((u14 >> 7) & 0x7F); break;
            case "vl": m.push(u14 & 0x7F); break;
            case "nh": m.push((u8 >> 4) & 0x0F); break;
            case "nl": m.push(u8 & 0x0F); break;
            case "ck":
                sum = 0;
                for (var j = p.ckStart; j < m.length; j++) sum += m[j];
                m.push((128 - (sum % 128)) % 128);
                break;
        }
    }
    return m;
}

// read the value back out of a message that fits the template; null if it does not fit
function decode(p, m, c) {
    if (m.length !== p.toks.length) return null;
    var hasV = false, v7 = 0, h = 0, l = 0, nh = 0, nl = 0, has14 = false, hasN = false, i, t;
    for (i = 0; i < m.length; i++) {
        t = p.toks[i];
        if (t.b !== undefined) { if (m[i] !== t.b) return null; continue; }
        switch (t.t) {
            case "vv": v7 = m[i]; hasV = true; break;
            case "vh": h = m[i]; has14 = true; break;
            case "vl": l = m[i]; has14 = true; break;
            case "nh": nh = m[i]; hasN = true; break;
            case "nl": nl = m[i]; hasN = true; break;
        }
    }
    var v, bits;
    if (has14) { v = (h << 7) | l; bits = 14; }
    else if (hasN) { v = (nh << 4) | nl; bits = 8; }
    else if (hasV) { v = v7; bits = 7; }
    else return null;
    var lo = Math.min(c.min, c.max), hi = Math.max(c.min, c.max);   // the range may be reversed (127 to 0)
    if (lo < 0 && v > hi) v -= (1 << bits);           // negative values (two's complement)
    return v;
}

function valueOf(i) {                           // control position -> value to send
    var c = ctrls[i];
    return Math.round(c.min + (c.max - c.min) * xs[i]);
}
function posOf(i, v) {
    var c = ctrls[i];
    if (c.max === c.min) return 0;
    return clip((v - c.min) / (c.max - c.min), 0, 1);
}

// ------------------------------------------------------------------ UI
function showStrip(i) {
    outlet(1, ["n" + i].concat(String(ctrls[i].name || " ").split(" ")));
    outlet(1, ["v" + i, ctrls[i].tpl ? valueOf(i) : "-"]);
}

function showMenu() {
    outlet(0, ["menu", "clear"]);
    for (var i = 0; i < N; i++) outlet(0, ["menu", "append", tag(i)].concat(String(ctrls[i].name).split(" ")));
    outlet(0, ["menu", "set", sel]);
}

function showSel() {
    var c = ctrls[sel];
    outlet(0, ["nametext", "set"].concat(String(c.name).split(" ")));
    if (c.tpl) outlet(0, ["tpltext", "set"].concat(c.tpl.split(" ")));
    else outlet(0, ["tpltext", "set"]);
    outlet(0, ["min", "set", c.min]);
    outlet(0, ["max", "set", c.max]);
    outlet(0, ["menu", "set", sel]);
}

function showAll() {
    for (var i = 0; i < N; i++) showStrip(i);
    showMenu();
    showSel();
}

// ------------------------------------------------------------------ state (stored in the Live set by [pattr])
function store() {
    var s = encodeURIComponent(JSON.stringify({ v: 1, sel: sel, c: ctrls }));
    if (s === lastStore) return;
    lastStore = s;
    outlet(0, ["store", s]);
}

function restore() {
    var s = arrayfromargs(arguments).join(" ");
    if (s === "" || s === "0" || s === lastStore) return;
    var o;
    try { o = JSON.parse(decodeURIComponent(s)); } catch (e) { post("Mixer: stored state unreadable\n"); return; }
    if (!o || !o.c) return;
    lastStore = s;
    for (var i = 0; i < N; i++) {
        var d = o.c[i] || defCtrl(i), c = defCtrl(i);
        if (typeof d.name === "string") c.name = d.name;
        if (typeof d.tpl === "string") c.tpl = d.tpl;
        if (typeof d.min === "number") c.min = d.min;
        if (typeof d.max === "number") c.max = d.max;
        ctrls[i] = c;
        lastSent[i] = null;
    }
    sel = clip(o.sel | 0, 0, N - 1);
    showAll();
}

// ------------------------------------------------------------------ startup / settings
function init() {
    ready = true;
    showAll();
    status("SysEx Mixer " + VERSION + " ready - pick a control, type its SysEx");
}

function setrate(v) { rate = clip(Math.round(v), 0, 1000); }

function midiin(v) {                            // MIDI In switch
    inOn = !!v;
    cur = null; miInSx = false;
    if (!inOn && learning) { learning = false; learnTask.cancel(); }
    if (ready) status(inOn ? "MIDI In on - pass-through, Follow and Learn active" : "MIDI In off - incoming MIDI is ignored");
}

// ------------------------------------------------------------------ controls
function p(i, x) {                              // an encoder or fader moved (hand or automation)
    i = i | 0;
    if (i < 0 || i >= N) return;
    xs[i] = clip(+x, 0, 1);
    if (!ready) return;
    var v = valueOf(i);
    outlet(1, ["v" + i, ctrls[i].tpl ? v : "-"]);
    if (!ctrls[i].tpl) return;
    if (v === lastSent[i]) return;              // no change (or the synth just told us this value)
    queue(i);
}

function queue(i) {
    if (!pending[i]) { pending[i] = true; pendingOrder.push(i); }
    if (flushArmed) return;
    var wait = rate - (now() - lastFlush);
    if (wait <= 0) flush();
    else { flushArmed = true; flushTask.schedule(wait); }
}

function flush() {
    flushArmed = false;
    lastFlush = now();
    var list = pendingOrder;
    pending = {}; pendingOrder = [];
    for (var k = 0; k < list.length; k++) sendCtrl(list[k], false);
}

function sendCtrl(i, force) {
    var c = ctrls[i];
    if (!c.tpl) return false;
    var pr = parseTpl(c.tpl);
    if (pr.err) { status(tag(i) + ": " + pr.err); return false; }
    var v = valueOf(i);
    if (!force && v === lastSent[i]) return false;
    var m = build(pr, v), j;
    for (j = 0; j < m.length; j++) outlet(2, m[j]);
    lastSent[i] = v;
    if (i === sel) ui("last", "Out " + tag(i) + " = " + v + ":  " + head(m, 14));
    return true;
}

// ------------------------------------------------------------------ editor
function select(i) {
    sel = clip(i | 0, 0, N - 1);
    showSel();
    var c = ctrls[sel];
    status(tag(sel) + " " + c.name + (c.tpl ? "" : " - type its SysEx (vv = value) and press Enter"));
    store();
}

function name() {
    var t = arrayfromargs(arguments).join(" ").replace(/^\s+|\s+$/g, "");
    if (t === "") t = defCtrl(sel).name;
    ctrls[sel].name = t.substr(0, 24);
    showStrip(sel); showMenu();
    store();
}

function tpl() {
    var t = arrayfromargs(arguments).join(" ").replace(/^\s+|\s+$/g, "");
    var c = ctrls[sel];
    if (t === "") {
        c.tpl = ""; lastSent[sel] = null;
        showStrip(sel); store();
        status(tag(sel) + ": SysEx cleared");
        return;
    }
    var pr = parseTpl(t);
    if (pr.err) { status(tag(sel) + ": " + pr.err); return; }
    c.tpl = tplText(pr);
    lastSent[sel] = null;
    showSel(); showStrip(sel); store();
    var vars = 0;
    for (var i = 0; i < pr.toks.length; i++) if (pr.toks[i].t && pr.toks[i].t !== "ck") vars++;
    status(tag(sel) + ": SysEx set (" + pr.toks.length + " bytes)" + (vars ? "" : " - no vv in it, it sends the same bytes"));
}

// Min = value at the bottom of the control, Max = value at the top. Max below Min reverses it (127 to 0).
function min(v) { setRange(Math.round(v), ctrls[sel].max); }
function max(v) { setRange(ctrls[sel].min, Math.round(v)); }

function bitsOf(tpl) {                          // how many bits the template's value tokens hold
    var pr = parseTpl(tpl), bits = 7, i;
    if (pr.err) return 7;
    for (i = 0; i < pr.toks.length; i++) { if (pr.toks[i].t === "vh") bits = 14; else if (pr.toks[i].t === "nh" && bits < 14) bits = 8; }
    return bits;
}

function setRange(a, b) {
    var c = ctrls[sel];
    a = clip(a, -8192, 16383); b = clip(b, -8192, 16383);
    c.min = a; c.max = b;
    lastSent[sel] = null;
    outlet(0, ["min", "set", a]); outlet(0, ["max", "set", b]);
    showStrip(sel); store();
    var lo = Math.min(a, b), hi = Math.max(a, b), bits = bitsOf(c.tpl), warn = "";
    var top = lo < 0 ? (1 << (bits - 1)) - 1 : (1 << bits) - 1, bottom = lo < 0 ? -(1 << (bits - 1)) : 0;
    if (c.tpl && (hi > top || lo < bottom)) warn = " - too big for " + bits + "-bit (" + bottom + " to " + top + ")";
    status(tag(sel) + " range " + a + " to " + b + (b < a ? " (reversed)" : "") + warn);
}

function sendsel() {
    if (!ctrls[sel].tpl) { status(tag(sel) + ": no SysEx yet"); return; }
    if (sendCtrl(sel, true)) status(tag(sel) + " sent: " + valueOf(sel));
}

function snap() {                               // send every control, one message every "rate" ms
    if (snapping) { snapping = false; snapTask.cancel(); status("Snapshot stopped"); return; }
    snapList = [];
    for (var i = 0; i < N; i++) if (ctrls[i].tpl) snapList.push(i);
    if (snapList.length === 0) { status("No control has a SysEx yet"); return; }
    snapping = true;
    status("Snapshot: sending " + snapList.length + " controls...");
    snapStep();
}

function snapStep() {
    if (!snapping) return;
    var i = snapList.shift();
    sendCtrl(i, true);
    if (snapList.length === 0) { snapping = false; status("Snapshot sent"); return; }
    snapTask.schedule(Math.max(rate, 10));
}

// ------------------------------------------------------------------ incoming MIDI
function sx(b) { if (inOn) feed(b & 255); }

function rx(b) {                                // [midiin]: notes/CCs pass through, SysEx is not echoed
    if (!inOn) return;
    b = b & 255;
    if (b >= 248) { outlet(2, b); return; }
    if (b === 240) { miInSx = true; return; }
    if (miInSx) {
        if (b < 128 || b === 247) { if (b === 247) miInSx = false; return; }
        miInSx = false;
    }
    outlet(2, b);
}

function feed(b) {
    if (b === 240) { cur = [240]; return; }
    if (cur === null) return;
    if (b < 128) { cur.push(b); return; }
    if (b === 247) { cur.push(247); gotMsg(cur); cur = null; return; }
    cur = null;
}

function gotMsg(m) {
    if (learning) {
        learnMsgs.push(m);
        if (learnMsgs.length > 400) learnMsgs.shift();
        ui("last", "Learn: " + learnMsgs.length + " msgs  " + head(m, 12));
        learnTask.cancel();
        learnTask.schedule(2000);
        return;
    }
    ui("last", "In: " + head(m, 14) + " (" + m.length + ")");
    follow(m);
}

function follow(m) {                            // a synth knob sent a message one of our controls sends: move it
    for (var i = 0; i < N; i++) {
        var c = ctrls[i];
        if (!c.tpl) continue;
        var pr = parseTpl(c.tpl);
        if (pr.err) continue;
        var v = decode(pr, m, c);
        if (v === null) continue;
        lastSent[i] = v;                        // so moving the control does not send it straight back
        xs[i] = posOf(i, v);
        outlet(1, ["v" + i, v]);
        outlet(3, [i, xs[i]]);                  // the control outputs -> Live records it when arming automation
    }
}

// ------------------------------------------------------------------ Learn
// Press Learn, move the knob on the synth through its range, press Learn again
// (or stop for 2 s). The bytes that changed become the value.
function learn() {
    if (learning) { finishLearn(); return; }
    if (!inOn) { status("LEARN needs MIDI In - turn it on first"); return; }
    learning = true; learnMsgs = [];
    status("LEARN " + tag(sel) + ": move the synth knob, then press Learn again");
}

function learnIdle() {
    if (learning && distinct(groupOf(learnMsgs)) >= 2) finishLearn();
}

function groupOf(msgs) {                        // the most common kind of message (same length + header)
    var groups = {}, best = null, i, k;
    for (i = 0; i < msgs.length; i++) {
        k = msgs[i].length + ":" + head(msgs[i], 4);
        (groups[k] = groups[k] || []).push(msgs[i]);
        if (!best || groups[k].length > groups[best].length) best = k;
    }
    return best ? groups[best] : [];
}

function distinct(g) {
    var seen = {}, n = 0;
    for (var i = 0; i < g.length; i++) { var k = g[i].join(","); if (!seen[k]) { seen[k] = 1; n++; } }
    return n;
}

function rolandOk(g, start) {                   // does the 2nd-last byte hold a Roland checksum for every message?
    for (var i = 0; i < g.length; i++) {
        var m = g[i], sum = 0, j;
        if (m.length < start + 3) return false;
        for (j = start; j < m.length - 2; j++) sum += m[j];
        if ((128 - (sum % 128)) % 128 !== m[m.length - 2]) return false;
    }
    return true;
}

function finishLearn() {
    learning = false; learnTask.cancel();
    var g = groupOf(learnMsgs);
    if (g.length === 0) { status("LEARN: nothing arrived - check MIDI From, arm the track"); return; }
    if (distinct(g) < 2) {
        status("LEARN: only one value arrived - move the knob further and try again");
        return;
    }
    var L = g[0].length, last = g[g.length - 1], changes = [], i, j, ck = -1;
    for (j = 0; j < L; j++) changes[j] = 0;
    for (i = 1; i < g.length; i++) for (j = 0; j < L; j++) if (g[i][j] !== g[i - 1][j]) changes[j]++;
    if (g[0][1] === 0x41 && changes[L - 2] > 0 && rolandOk(g, 5)) ck = L - 2;
    var pos = [];
    for (j = 1; j < L - 1; j++) if (changes[j] > 0 && j !== ck) pos.push(j);
    if (pos.length === 0) { status("LEARN: no value byte found"); return; }
    var toks = [], warn = "";
    for (j = 0; j < L; j++) toks.push(hx(last[j]));
    if (ck >= 0) toks[ck] = "ChckSm";
    if (pos.length === 1) toks[pos[0]] = "xx";
    else {
        var a = pos[0], b = pos[1], lo, hi, small = true;
        if (pos.length === 2) {
            lo = changes[b] >= changes[a] ? b : a;      // the byte that changes most is the low part
            hi = lo === a ? b : a;
            for (i = 0; i < g.length; i++) if (g[i][lo] > 15 || g[i][hi] > 15) small = false;
            toks[hi] = small ? "nh" : "vh";
            toks[lo] = small ? "nl" : "vl";
        } else {
            var most = pos[0];
            for (i = 1; i < pos.length; i++) if (changes[pos[i]] > changes[most]) most = pos[i];
            toks[most] = "xx";
            warn = " - " + pos.length + " bytes changed, check it";
        }
    }
    var c = ctrls[sel], pr = parseTpl(toks.join(" "));
    c.tpl = tplText(pr);
    // range = what the knob sent
    var probe = { min: 0, max: 0 }, lo2 = null, hi2 = null, v, signed = false;
    for (i = 0; i < g.length; i++) {
        v = decode(pr, g[i], probe);
        if (v === null) continue;
        if (lo2 === null || v < lo2) lo2 = v;
        if (hi2 === null || v > hi2) hi2 = v;
    }
    if (pr.toks.length && hi2 !== null) {
        var bits = 7;
        for (i = 0; i < pr.toks.length; i++) { if (pr.toks[i].t === "vh") bits = 14; else if (pr.toks[i].t === "nh" && bits < 14) bits = 8; }
        if (bits === 14 && hi2 > 8191) {         // two's complement negatives (Korg style)
            lo2 = null; hi2 = null; signed = true;
            for (i = 0; i < g.length; i++) {
                v = decode(pr, g[i], probe);
                if (v > 8191) v -= 16384;
                if (lo2 === null || v < lo2) lo2 = v;
                if (hi2 === null || v > hi2) hi2 = v;
            }
        }
        if (hi2 > lo2) { c.min = lo2; c.max = hi2; }
    }
    lastSent[sel] = null;
    showSel(); showStrip(sel); store();
    status("LEARNED " + tag(sel) + " from " + g.length + " msgs, range " + c.min + " to " + c.max + (signed ? " (signed)" : "") + warn);
    ui("last", c.tpl);
}

// ------------------------------------------------------------------ misc
function anything() { status("Engine got unknown message: " + messagename); }

function notifydeleted() { flushTask.cancel(); snapTask.cancel(); learnTask.cancel(); }
