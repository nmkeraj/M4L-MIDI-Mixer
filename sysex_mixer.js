// sysex_mixer.js  -  v1.3.0 for SysEx_MIDI_Mixer.amxd
// A MIDI mixer in the spirit of the old Atari Cubase MIDI Mixer:
// 8 encoders + 8 faders + 8 switches. Each control has its own message (SysEx, CC, program change,
// NRPN...); when the control moves (by hand or by Live automation) the message is filled with the
// value and sent to the synth.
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
//   ID            the device ID set in the "ID" box (one setting for the whole device), e.g. F0 41 ID 16 12 ...
//                 ("dd" can't be used: DD is a real hex byte)
// Example, Roland D-110 part 1 level:  F0 41 10 16 12 03 00 0B vv ck F7
//
// Messages that are not SysEx start with a channel status byte (80-EF):
//   B0 07 xx                      volume (CC 7)
//   C0 xx                         program change
//   B0 64 02 65 00 26 00 06 xx    RPN coarse tune; running status is allowed (sent as full messages)
// Ch 1-16 on a control replaces the channel of every status byte; Ch 0 sends them as typed.
//
// Presets: 8 slots. Store, then a slot = keep every control's value there; a slot = recall it
//          (controls move, the mix is sent one message every "rate" ms). One-shot buttons are not stored.
//
// Switches: From and To different = toggle (off sends From, on sends To).
//           From = To = one-shot button that sends that value on every press.
//
// In:  init, rx <byte> (midiin), sx <byte> (sysexin), p <ctrl> <0..1> (encoder/fader/switch),
//      select <ctrl>, name <text>, tpl <text>, min <n>, max <n>, chan <0-16>, learn, sendsel, snap,
//      setrate <ms>, midiin 0/1, devid <0-127>, autosnap 0/1, playing 0/1, songtime <beats>,
//      slot <0-7> <value>, storemode 0/1,
//      restore <state> (pattr)
// Out: 0 -> [route status tpltext nametext menu min max last store ch id gettime storebtn] (UI, live.object)
//      1 -> [route n0..n15 v0..v15 t16..t23 s0..s7] (labels, switch text/mode, preset slot text/light)
//      2 -> [midiout]
//      3 -> [route 0..23] (move a control, e.g. when the synth sends a matching message)

autowatch = 0;
inlets = 1;
outlets = 4;

var VERSION = "v1.3.0";
var N = 24;                                     // 0-7 encoders, 8-15 faders, 16-23 switches

var ctrls = [];                                 // {name, tpl, min, max, ch}
var xs = [];                                    // control positions 0..1 (as the Live parameters report them)
var lastSent = [];                              // last value sent per control (null = never)
var sel = 0;
var ready = false;
var rate = 20;                                  // ms between bursts while a control moves
var lastStore = "";
var devId = 0x10;                               // the ID token: Roland default 10h (device 17)
var autoSnap = false;                           // send the mix (Snap) when Live starts playing from the start
var NP = 8, presets = [], activeSlot = -1;      // presets[k] = [value per control] or null
var storeMode = false;                          // Store pressed: the next slot click stores
for (var p0 = 0; p0 < NP; p0++) presets.push(null);

var pending = {}, pendingOrder = [], flushArmed = false, lastFlush = 0;
var flushTask = new Task(flush, this);

var snapList = [], snapping = false, snapDone = "Snapshot sent";
var snapTask = new Task(snapStep, this);

var learning = false, learnMsgs = [];
var learnTask = new Task(learnIdle, this);

var cur = null, miInSx = false;
var rs = 0, rbuf = [], rneed = 0;               // channel message being assembled from [midiin]
var inOn = true;                                // MIDI In switch: off = ignore everything from the synth

for (var c0 = 0; c0 < N; c0++) {
    ctrls.push(defCtrl(c0));
    xs.push(0);
    lastSent.push(null);
}

// ------------------------------------------------------------------ helpers
function defCtrl(i) { return { name: ["Enc ", "Fader ", "Switch "][kind(i)] + ((i % 8) + 1), tpl: "", min: 0, max: 127, ch: 0 }; }
function kind(i) { return i < 8 ? 0 : (i < 16 ? 1 : 2); }          // 0 encoder, 1 fader, 2 switch
function isSwitch(i) { return i >= 16; }
function oneShot(i) { return isSwitch(i) && ctrls[i].min === ctrls[i].max; }
function ui(kind, text) { outlet(0, [kind].concat(String(text).replace(/^\s+|\s+$/g, "").split(/\s+/))); }
function status(s) { ui("status", s); post("Mixer: " + s + "\n"); }
function hx(b) { return (b < 16 ? "0" : "") + b.toString(16).toUpperCase(); }
function now() { return new Date().getTime(); }
function tag(i) { return ["E", "F", "S"][kind(i)] + ((i % 8) + 1); }
function head(m, n) {
    var out = [], i;
    for (i = 0; i < m.length && i < n; i++) out.push(hx(m[i]));
    return out.join(" ") + (m.length > n ? " ..." : "");
}
function brief(m) {                             // fits the one-line monitor: start .. end (value and checksum are near the end)
    if (m.length <= 10) return head(m, 10);
    return head(m.slice(0, 3), 3) + " .. " + head(m.slice(m.length - 5), 5);
}
function clip(v, a, b) { return v < a ? a : (v > b ? b : v); }

// ------------------------------------------------------------------ templates
// parse "F0 41 10 vv ck F7" or "B0 07 xx" -> {toks: [{b: byte} | {t: "vv"}], ckStart, disp, sysex} or {err}
// ch 1-16 replaces the channel of every status byte (80-EF)
var VARS = { vv: "vv", xx: "vv", vh: "vh", vl: "vl", nh: "nh", nl: "nl",
    ck: "ck", cs: "ck", chk: "ck", chks: "ck", chksm: "ck", chcksm: "ck", chksum: "ck", chcksum: "ck",
    cksm: "ck", cksum: "ck", sum: "ck", checksum: "ck",
    id: "id", dev: "id", devid: "id" };                      // other spellings are kept as typed

function parseTpl(s, ch) {
    var raw = String(s).replace(/,/g, " ").replace(/\[/g, " [ ").split(/\s+/), toks = [], disp = [], ckStart = -1, i, t, v;
    for (i = 0; i < raw.length; i++) {
        t = raw[i].toLowerCase();
        if (t === "") continue;
        if (t === "[") { ckStart = toks.length; disp.push("["); continue; }
        if (VARS[t]) { toks.push({ t: VARS[t], s: raw[i] }); disp.push(raw[i]); continue; }
        if (!/^[0-9a-f]{1,2}$/.test(t)) return { err: "'" + raw[i] + "' is not a hex byte or xx/vv/vh/vl/nh/nl/ChckSm/ID" };
        v = parseInt(t, 16);
        toks.push({ b: v }); disp.push(hx(v));
    }
    if (toks.length === 0) return { err: "empty" };
    var first = toks[0].b, sysex = first === 0xF0;
    if (sysex) {
        if (toks[toks.length - 1].b !== 0xF7) return { err: "a SysEx message must end with F7" };
        for (i = 1; i < toks.length - 1; i++)
            if (toks[i].b !== undefined && toks[i].b > 0x7F) return { err: "byte " + (i + 1) + " (" + hx(toks[i].b) + ") must be 00-7F" };
    } else {
        if (first === undefined || first < 0x80 || first > 0xEF) return { err: "start with F0 (SysEx) or a status byte 80-EF (B0 = CC, C0 = program...)" };
        var ex = [], st = 0, cnt = 0, need = 0;   // expand running status into full messages
        for (i = 0; i < toks.length; i++) {
            t = toks[i];
            if (t.t === "ck") return { err: "ChckSm only works in SysEx" };
            if (t.b !== undefined && t.b >= 0x80) {
                if (t.b > 0xEF) return { err: hx(t.b) + " can only start a SysEx message" };
                if (st && cnt < need) return { err: "the " + hx(st) + " message before " + hx(t.b) + " is incomplete" };
                st = t.b; cnt = 0; need = ((st & 0xF0) === 0xC0 || (st & 0xF0) === 0xD0) ? 1 : 2;
                ex.push({ b: st });
                continue;
            }
            if (cnt === need) { ex.push({ b: st }); cnt = 0; }          // running status: repeat the status byte
            ex.push(t); cnt++;
        }
        if (cnt < need) return { err: "the " + hx(st) + " message is incomplete (needs " + need + " data bytes)" };
        toks = ex;
    }
    if (ch >= 1 && ch <= 16)
        for (i = 0; i < toks.length; i++)
            if (toks[i].b !== undefined && toks[i].b >= 0x80 && toks[i].b <= 0xEF) toks[i] = { b: (toks[i].b & 0xF0) | (ch - 1) };
    return { toks: toks, ckStart: ckStart < 0 ? 5 : ckStart, disp: disp.join(" "), sysex: sysex };
}

function tplText(p) { return p.disp; }          // tidy text, as typed (running status kept)

function build(p, v) {                          // fill a parsed template with value v (may be negative)
    var u14 = v & 0x3FFF, u7 = v & 0x7F, u8 = v & 0xFF, m = [], i, t, sum;
    for (i = 0; i < p.toks.length; i++) {
        t = p.toks[i];
        if (t.b !== undefined) { m.push(t.b); continue; }
        switch (t.t) {
            case "vv": m.push(u7); break;
            case "id": m.push(devId); break;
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
            case "id": if (m[i] !== devId) return null; break;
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
    var nm = String(ctrls[i].name || " ").split(" ");
    if (isSwitch(i)) {                          // the name is the button text; From = To makes it a one-shot button
        outlet(1, ["t" + i, "text"].concat(nm));
        outlet(1, ["t" + i, "texton"].concat(nm));
        outlet(1, ["t" + i, "mode", oneShot(i) ? 0 : 1]);
        return;
    }
    outlet(1, ["n" + i].concat(nm));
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
    outlet(0, ["ch", "set", c.ch]);
    outlet(0, ["menu", "set", sel]);
}

function showSlots() {
    for (var k = 0; k < NP; k++) {
        var t = String(k + 1) + (presets[k] ? " *" : "");
        outlet(1, ["s" + k, "text", t]);
        outlet(1, ["s" + k, "texton", t]);
        outlet(1, ["s" + k, "set", k === activeSlot ? 1 : 0]);
    }
}

function showAll() {
    showSlots();
    outlet(0, ["id", "set", devId]);
    for (var i = 0; i < N; i++) showStrip(i);
    showMenu();
    showSel();
}

// ------------------------------------------------------------------ state (stored in the Live set by [pattr])
function store() {
    var s = encodeURIComponent(JSON.stringify({ v: 1, sel: sel, id: devId, c: ctrls, p: presets, a: activeSlot }));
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
        if (typeof d.ch === "number") c.ch = clip(d.ch | 0, 0, 16);
        ctrls[i] = c;
        lastSent[i] = null;
    }
    sel = clip(o.sel | 0, 0, N - 1);
    if (typeof o.id === "number") devId = clip(o.id | 0, 0, 127);
    if (o.p && o.p.length) for (var k = 0; k < NP; k++) presets[k] = o.p[k] && o.p[k].length ? o.p[k] : null;
    if (typeof o.a === "number") activeSlot = clip(o.a | 0, -1, NP - 1);
    showAll();
}

// ------------------------------------------------------------------ startup / settings
function init() {
    ready = true;
    showAll();
    status("MIDI Mixer " + VERSION + " ready - pick a control, type its message");
}

function setrate(v) { rate = clip(Math.round(v), 0, 1000); }

function midiin(v) {                            // MIDI In switch
    inOn = !!v;
    cur = null; miInSx = false;
    if (!inOn && learning) { learning = false; learnTask.cancel(); }
    if (ready) status(inOn ? "MIDI In on - pass-through, Follow and Learn active" : "MIDI In off - incoming MIDI is ignored");
}

// ------------------------------------------------------------------ controls
function p(i, x) {                              // a control moved (hand or automation)
    i = i | 0;
    if (i < 0 || i >= N) return;
    if (isSwitch(i)) {
        if (oneShot(i)) {                       // button: send on every press, nothing on release
            if (+x > 0 && ready && ctrls[i].tpl) { xs[i] = 1; sendCtrl(i, true); }
            return;
        }
        x = +x >= 0.5 ? 1 : 0;
    }
    xs[i] = clip(+x, 0, 1);
    if (!ready) return;
    if (isSwitch(i)) { if (ctrls[i].tpl && valueOf(i) !== lastSent[i]) queue(i); return; }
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
    var pr = parseTpl(c.tpl, c.ch);
    if (pr.err) { status(tag(i) + ": " + pr.err); return false; }
    var v = valueOf(i);
    if (!force && v === lastSent[i]) return false;
    var m = build(pr, v), j;
    for (j = 0; j < m.length; j++) outlet(2, m[j]);
    lastSent[i] = v;
    if (i === sel) ui("last", "Out " + tag(i) + "=" + v + ": " + brief(m));
    return true;
}

// ------------------------------------------------------------------ editor
function select(i) {
    sel = clip(i | 0, 0, N - 1);
    showSel();
    var c = ctrls[sel];
    status(tag(sel) + " " + c.name + (c.tpl ? "" : " - type its message (xx = value) and press Enter"));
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
        status(tag(sel) + ": message cleared");
        return;
    }
    var pr = parseTpl(t, c.ch);
    if (pr.err) { status(tag(sel) + ": " + pr.err); return; }
    c.tpl = tplText(pr);
    lastSent[sel] = null;
    showSel(); showStrip(sel); store();
    var vars = 0;
    for (var i = 0; i < pr.toks.length; i++) if (pr.toks[i].t && pr.toks[i].t !== "ck") vars++;
    status(tag(sel) + ": " + (pr.sysex ? "SysEx" : "message") + " set (" + pr.toks.length + " bytes)" + (vars ? "" : " - no xx in it, it sends the same bytes"));
}

// Min = value at the bottom of the control, Max = value at the top. Max below Min reverses it (127 to 0).
function min(v) { setRange(Math.round(v), ctrls[sel].max); }
function max(v) { setRange(ctrls[sel].min, Math.round(v)); }

function bitsOf(tpl) {                          // how many bits the template's value tokens hold
    var pr = parseTpl(tpl, 0), bits = 7, i;
    if (pr.err) return 7;
    for (i = 0; i < pr.toks.length; i++) { if (pr.toks[i].t === "vh") bits = 14; else if (pr.toks[i].t === "nh" && bits < 14) bits = 8; }
    return bits;
}

function setRange(a, b) {
    var c = ctrls[sel];
    c.min = a; c.max = b;
    lastSent[sel] = null;
    outlet(0, ["min", "set", a]); outlet(0, ["max", "set", b]);
    showStrip(sel); store();
    if (isSwitch(sel)) { status(tag(sel) + (a === b ? " one-shot button: sends " + a + " on every press" : " switch: off sends " + a + ", on sends " + b)); return; }
    var lo = Math.min(a, b), hi = Math.max(a, b), bits = bitsOf(c.tpl), warn = "";
    var top = lo < 0 ? (1 << (bits - 1)) - 1 : (1 << bits) - 1, bottom = lo < 0 ? -(1 << (bits - 1)) : 0;
    if (c.tpl && (hi > top || lo < bottom)) warn = " - too big for " + bits + "-bit (" + bottom + " to " + top + ")";
    status(tag(sel) + " range " + a + " to " + b + (b < a ? " (reversed)" : "") + warn);
}

function devid(v) {                            // the ID token, for every control
    devId = clip(Math.round(v), 0, 127);
    for (var i = 0; i < N; i++) lastSent[i] = null;
    outlet(0, ["id", "set", devId]);
    store();
    if (ready) status("Device ID " + hx(devId) + "h - used where a message has ID");
}

function autosnap(v) {
    autoSnap = !!v;
    if (ready) status(autoSnap ? "On Play: the mix is sent each time Live plays from the start" : "On Play off");
}

function playing(v) {                           // Live's transport (live.observer is_playing)
    if (+v && autoSnap && ready) outlet(0, ["gettime", "bang"]);    // ask live.object for current_song_time
}

function songtime(t) {                          // where playback started, in beats
    if (+t < 0.5) startSnap("Play from the start: ");
}

function chan(v) {                             // 0 = status bytes as typed, 1-16 = this channel
    var c = ctrls[sel];
    c.ch = clip(Math.round(v), 0, 16);
    lastSent[sel] = null;
    outlet(0, ["ch", "set", c.ch]);
    store();
    status(tag(sel) + (c.ch ? " sends on channel " + c.ch : " sends the status bytes as typed"));
}

function sendsel() {
    if (!ctrls[sel].tpl) { status(tag(sel) + ": no message yet"); return; }
    if (sendCtrl(sel, true)) status(tag(sel) + " sent: " + valueOf(sel));
}

function snap() {                               // send every control, one message every "rate" ms
    if (snapping) { snapping = false; snapTask.cancel(); status("Snapshot stopped"); return; }
    startSnap("Snapshot: ");
}

function startSnap(why) {
    snapping = false; snapTask.cancel();
    snapList = [];
    for (var i = 0; i < N; i++) if (ctrls[i].tpl && !oneShot(i)) snapList.push(i);     // buttons are actions, not settings
    if (snapList.length === 0) { status("No control has a message yet"); return; }
    snapping = true;
    snapDone = why + "sent " + snapList.length + " controls";
    status(why + "sending " + snapList.length + " controls...");
    snapStep();
}

function snapStep() {
    if (!snapping) return;
    var i = snapList.shift();
    sendCtrl(i, true);
    if (snapList.length === 0) { snapping = false; status(snapDone); return; }
    snapTask.schedule(Math.max(rate, 10));
}

// ------------------------------------------------------------------ presets
function storemode(v) {
    storeMode = !!(+v);
    if (storeMode) status("STORE: click a slot 1-8 to keep the current values there (Store again cancels)");
    else if (ready) status("Store cancelled");
}

function slot(k, v) {                           // a slot button was clicked (or automated)
    k = k | 0;
    if (k < 0 || k >= NP || !ready) return;
    if (storeMode) storeSlot(k); else recallSlot(k);
}

function storeSlot(k) {
    var vals = [], i;
    for (i = 0; i < N; i++) vals.push(oneShot(i) ? null : valueOf(i));
    presets[k] = vals;
    activeSlot = k;
    storeMode = false;
    outlet(0, ["storebtn", "set", 0]);
    showSlots(); store();
    status("Preset " + (k + 1) + " stored");
}

function recallSlot(k) {
    if (!presets[k]) {
        showSlots();
        status("Preset " + (k + 1) + " is empty - press Store, then " + (k + 1));
        return;
    }
    var vals = presets[k], i;
    for (i = 0; i < N; i++) {
        if (oneShot(i) || vals[i] === null || vals[i] === undefined) continue;
        xs[i] = posOf(i, vals[i]);
        if (isSwitch(i)) xs[i] = xs[i] >= 0.5 ? 1 : 0;
        lastSent[i] = valueOf(i);               // the control's own output must not send: the paced send below does
        if (!isSwitch(i)) outlet(1, ["v" + i, ctrls[i].tpl ? valueOf(i) : "-"]);
        outlet(3, [i, xs[i]]);                  // move the control (Live records it when automation is armed)
    }
    activeSlot = k;
    showSlots(); store();
    startSnap("Preset " + (k + 1) + ": ");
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
    // assemble channel messages (running status too) for Follow and Learn
    if (b >= 0x80 && b <= 0xEF) { rs = b; rbuf = [b]; rneed = ((b & 0xF0) === 0xC0 || (b & 0xF0) === 0xD0) ? 1 : 2; return; }
    if (b >= 0xF0) { rs = 0; rbuf = []; return; }
    if (!rs) return;
    if (rbuf.length === 0) rbuf = [rs];
    rbuf.push(b);
    if (rbuf.length === rneed + 1) { gotShort(rbuf); rbuf = []; }
}

function gotShort(m) {                          // a complete channel message from the synth / keyboard
    var type = m[0] & 0xF0;
    if (learning) { if (type >= 0xB0) learnAdd(m); return; }   // CC, program, aftertouch, pitch bend (not notes)
    if (follow(m)) ui("last", "In: " + brief(m));
}

function feed(b) {
    if (b === 240) { cur = [240]; return; }
    if (cur === null) return;
    if (b < 128) { cur.push(b); return; }
    if (b === 247) { cur.push(247); gotMsg(cur); cur = null; return; }
    cur = null;
}

function learnAdd(m) {
    learnMsgs.push(m);
    if (learnMsgs.length > 400) learnMsgs.shift();
    ui("last", "Learn " + learnMsgs.length + ": " + brief(m));
    learnTask.cancel();
    learnTask.schedule(2000);
}

function gotMsg(m) {
    if (learning) { learnAdd(m); return; }
    ui("last", "In " + m.length + "b: " + brief(m));
    follow(m);
}

function follow(m) {                            // the synth sent a message one of our controls sends: move it
    var hit = false;
    for (var i = 0; i < N; i++) {
        var c = ctrls[i];
        if (!c.tpl || oneShot(i)) continue;
        var pr = parseTpl(c.tpl, c.ch);
        if (pr.err) continue;
        var v = decode(pr, m, c);
        if (v === null) continue;
        hit = true;
        xs[i] = posOf(i, v);
        if (isSwitch(i)) { xs[i] = xs[i] >= 0.5 ? 1 : 0; v = valueOf(i); }
        else outlet(1, ["v" + i, v]);
        lastSent[i] = v;                        // so moving the control does not send it straight back
        outlet(3, [i, xs[i]]);                  // the control outputs -> Live records it when arming automation
    }
    return hit;
}

// ------------------------------------------------------------------ Learn
// Press Learn, move the knob on the synth through its range, press Learn again
// (or stop for 2 s). The bytes that changed become the value.
function learn() {
    if (learning) { finishLearn(); return; }
    if (!inOn) { status("LEARN needs MIDI In - turn it on first"); return; }
    learning = true; learnMsgs = [];
    status("LEARN " + tag(sel) + ": move the synth knob (SysEx or CC), then press Learn again");
}

function learnIdle() {
    if (learning && distinct(groupOf(learnMsgs)) >= 2) finishLearn();
}

function groupOf(msgs) {                        // the most common kind of message (same length + header)
    var groups = {}, best = null, i, k;
    for (i = 0; i < msgs.length; i++) {
        var m = msgs[i];                        // SysEx: length + header; CC: status + number; others: status
        k = m.length + ":" + head(m, m[0] === 0xF0 ? 4 : ((m[0] & 0xF0) === 0xB0 ? 2 : 1));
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
    var sysex = g[0][0] === 0xF0;
    if (sysex && g[0][1] === 0x41 && changes[L - 2] > 0 && rolandOk(g, 5)) ck = L - 2;
    var pos = [];
    for (j = 1; j < (sysex ? L - 1 : L); j++) if (changes[j] > 0 && j !== ck) pos.push(j);
    if (pos.length === 0) { status("LEARN: no value byte found"); return; }
    var toks = [], warn = "";
    for (j = 0; j < L; j++) toks.push(hx(last[j]));
    if (ck >= 0) toks[ck] = "ChckSm";
    if (sysex && g[0][1] === 0x41 && last[2] === devId && pos.indexOf(2) < 0) toks[2] = "ID";   // Roland device ID
    if (pos.length === 1) toks[pos[0]] = "xx";
    else {
        var a = pos[0], b = pos[1], lo, hi, small = true;
        if (pos.length === 2) {
            lo = changes[b] >= changes[a] ? b : a;      // the byte that changes most is the low part
            if (!sysex) lo = a;                         // channel messages (pitch bend): LSB comes first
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
    var c = ctrls[sel], pr = parseTpl(toks.join(" "), 0);
    if (pr.err) { status("LEARN: " + pr.err); return; }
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
        if (sysex && bits === 14 && hi2 > 8191) {   // two's complement negatives (Korg style SysEx)
            lo2 = null; hi2 = null; signed = true;
            for (i = 0; i < g.length; i++) {
                v = decode(pr, g[i], probe);
                if (v > 8191) v -= 16384;
                if (lo2 === null || v < lo2) lo2 = v;
                if (hi2 === null || v > hi2) hi2 = v;
            }
        }
        if (hi2 > lo2 && !(isSwitch(sel) && oneShot(sel))) { c.min = lo2; c.max = hi2; }
    }
    lastSent[sel] = null;
    showSel(); showStrip(sel); store();
    status("LEARNED " + tag(sel) + " from " + g.length + " msgs, range " + c.min + " to " + c.max + (signed ? " (signed)" : "") + warn);
    ui("last", "-");
}

// ------------------------------------------------------------------ misc
function anything() { status("Engine got unknown message: " + messagename); }

function notifydeleted() { flushTask.cancel(); snapTask.cancel(); learnTask.cancel(); }
