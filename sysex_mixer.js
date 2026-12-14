// sysex_mixer.js  -  v1.5.0 for SysEx_MIDI_Mixer.amxd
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
//   bit           bit-mask switch: every switch with the same message (and Ch) shares one byte; the value
//                 sent is the On values (To) of the switches that are on, added together (OR).
//                 E.g. D-110 partial mute, 4 switches: F0 41 10 16 12 04 00 0C bit ck F7, To = 1, 2, 4, 8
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
//           With "bit" in the message: bit-mask switch (see above).
//
// Master groups (as in Cubase): give controls the same Group (1-127). One of them can be the group's master:
//   Link = every member goes where the master goes;  Prop = members keep their distances from each other
//   while the master moves them up and down. Rev on a member = it moves the opposite way.
//   The master sends its own message too (leave its message empty for a master that only moves the others).
//
// Import: Import map reads an Atari Cubase MIDI Mixer map (.mix): its controls are spread over pages of
//         8 encoders + 8 faders + 8 switches; the Page menu picks one. Each page keeps its own
//         messages, values and presets.
//
// In:  init, rx <byte> (midiin), sx <byte> (sysexin), p <ctrl> <0..1> (encoder/fader/switch),
//      select <ctrl>, name <text>, tpl <text>, min <n>, max <n>, chan <0-16>, learn, sendsel, snap,
//      setrate <ms>, midiin 0/1, devid <0-127>, autosnap 0/1, playing 0/1, songtime <beats>,
//      slot <0-7> <value>, storemode 0/1, loadmap <path>, page <n>, group <0-127>, mastermode <0-2>, grprev 0/1,
//      restore <state> (pattr)
// Out: 0 -> [route status tpltext nametext menu min max last store ch id gettime storebtn pages mapname grp mmode grev]
//      1 -> [route n0..n15 v0..v15 t16..t23 s0..s7] (labels, switch text/mode, preset slot text/light)
//      2 -> [midiout]
//      3 -> [route 0..23] (move a control, e.g. when the synth sends a matching message)

autowatch = 0;
inlets = 1;
outlets = 4;

var VERSION = "v1.5.0";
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
var quiet = false;                              // true while the device itself moves controls (no master groups)
var propBase = {}, propTime = {};               // Prop master groups: positions when the master started moving
var mapName = "", mapPages = [], curPage = -1;  // imported Cubase map: pages of {t, c, x, p, a}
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
function defCtrl(i) { return { name: ["Enc ", "Fader ", "Switch "][kind(i)] + ((i % 8) + 1), tpl: "", min: 0, max: 127, ch: 0, grp: 0, mm: 0, rev: 0 }; }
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
    id: "id", dev: "id", devid: "id", bit: "bit", bits: "bit", mask: "bit" };                      // other spellings are kept as typed

function parseTpl(s, ch) {
    var raw = String(s).replace(/,/g, " ").replace(/\[/g, " [ ").split(/\s+/), toks = [], disp = [], ckStart = -1, i, t, v;
    for (i = 0; i < raw.length; i++) {
        t = raw[i].toLowerCase();
        if (t === "") continue;
        if (t === "[") { ckStart = toks.length; disp.push("["); continue; }
        if (VARS[t]) { toks.push({ t: VARS[t], s: raw[i] }); disp.push(raw[i]); continue; }
        if (!/^[0-9a-f]{1,2}$/.test(t)) return { err: "'" + raw[i] + "' is not a hex byte or xx/vv/vh/vl/nh/nl/ChckSm/ID/bit" };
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
            case "vv": case "bit": m.push(u7); break;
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
            case "vv": case "bit": v7 = m[i]; hasV = true; break;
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
// bit-mask switches: switches whose message has "bit" share one byte with every switch that has the same message
function isBit(i) { return isSwitch(i) && !oneShot(i) && /(^|\s)(bit|bits|mask)(\s|$)/i.test(ctrls[i].tpl); }
function groupKey(i) { return ctrls[i].tpl.toLowerCase() + "|" + ctrls[i].ch; }
function groupOfBit(i) {
    var g = [], k = groupKey(i), j;
    for (j = 16; j < N; j++) if (isBit(j) && groupKey(j) === k) g.push(j);
    return g;
}
function sendValue(i) {                         // the value the control's message carries
    if (!isBit(i)) return valueOf(i);
    var g = groupOfBit(i), v = 0, j;
    for (j = 0; j < g.length; j++) v |= valueOf(g[j]);
    return v;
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
    outlet(1, ["n" + i].concat(fitLabel(ctrls[i].name || " ", 9).split(" ")));
    outlet(1, ["v" + i, ctrls[i].tpl ? valueOf(i) : "-"]);
}

function fitLabel(t, n) {                       // a long name, shortened to fit under a knob: "Structure1&2" -> "Strctr1&2"
    t = String(t);
    if (t.length <= n) return t;
    t = t.replace(/\s+/g, "");
    while (t.length > n && /[a-z][aeiou]/.test(t.substr(1))) t = t.charAt(0) + t.substr(1).replace(/([^\s])[aeiou]/, "$1");
    return t.length > n ? t.substr(0, n) : t;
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
    outlet(0, ["grp", "set", c.grp]);
    outlet(0, ["mmode", "set", c.mm]);
    outlet(0, ["grev", "set", c.rev ? 1 : 0]);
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
    var o = { v: 1, sel: sel, id: devId, c: ctrls, p: presets, a: activeSlot };
    if (mapPages.length) o.m = { f: mapName, k: curPage, g: packPages(mapPages) };
    var s = encodeURIComponent(JSON.stringify(o)).replace(/%20/g, "+");     // "+" itself is stored as %2B
    if (s === lastStore) return;
    lastStore = s;
    outlet(0, ["store", s]);
}

function restore() {
    var s = arrayfromargs(arguments).join(" ");
    if (s === "" || s === "0" || s === lastStore) return;
    var o;
    try { o = JSON.parse(decodeURIComponent(s.replace(/\+/g, "%20"))); } catch (e) { post("Mixer: stored state unreadable\n"); return; }
    if (!o || !o.c) return;
    lastStore = s;
    for (var i = 0; i < N; i++) { ctrls[i] = cleanCtrl(o.c[i], i); lastSent[i] = null; }
    sel = clip(o.sel | 0, 0, N - 1);
    if (typeof o.id === "number") devId = clip(o.id | 0, 0, 127);
    if (o.p && o.p.length) for (var k = 0; k < NP; k++) presets[k] = o.p[k] && o.p[k].length ? o.p[k] : null;
    if (typeof o.a === "number") activeSlot = clip(o.a | 0, -1, NP - 1);
    mapPages = []; mapName = ""; curPage = -1;
    if (o.m && o.m.g && o.m.g.length) { mapPages = unpackPages(o.m.g); mapName = String(o.m.f || ""); curPage = clip(o.m.k | 0, 0, mapPages.length - 1); }
    showPages();
    showAll();
}

// map pages are stored compactly: a control is [name, message, min, max, ch] (0 = an empty control)
function packPages(pages) {
    var r = [], k, i, c, cc;
    for (k = 0; k < pages.length; k++) {
        cc = [];
        for (i = 0; i < N; i++) { c = pages[k].c[i]; cc.push(c && (c.tpl || c.grp) ? [c.name, c.tpl, c.min, c.max, c.ch].concat(c.grp ? [c.grp, c.mm || 0, c.rev || 0] : []) : 0); }
        r.push({ t: pages[k].t, c: cc, x: pages[k].x, p: pages[k].p, a: pages[k].a });
    }
    return r;
}
function unpackPages(g) {
    var r = [], k, i, c, cc;
    for (k = 0; k < g.length; k++) {
        cc = [];
        for (i = 0; i < N; i++) { c = g[k].c && g[k].c[i]; cc.push(c && c.length ? { name: c[0], tpl: c[1], min: c[2], max: c[3], ch: c[4], grp: c[5] || 0, mm: c[6] || 0, rev: c[7] || 0 } : null); }
        r.push({ t: String(g[k].t), c: cc, x: g[k].x || [], p: g[k].p || [], a: typeof g[k].a === "number" ? g[k].a : -1 });
    }
    return r;
}

function cleanCtrl(d, i) {                      // a stored control -> a valid one
    var c = defCtrl(i);
    if (!d) return c;
    if (typeof d.name === "string") c.name = d.name;
    if (typeof d.tpl === "string") c.tpl = d.tpl;
    if (typeof d.min === "number") c.min = d.min;
    if (typeof d.max === "number") c.max = d.max;
    if (typeof d.ch === "number") c.ch = clip(d.ch | 0, 0, 16);
    if (typeof d.grp === "number") c.grp = clip(d.grp | 0, 0, 127);
    if (typeof d.mm === "number") c.mm = clip(d.mm | 0, 0, 2);
    if (d.rev) c.rev = 1;
    return c;
}

// ------------------------------------------------------------------ startup / settings
function init() {
    ready = true;
    showPages();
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
    var old = xs[i];
    xs[i] = clip(+x, 0, 1);
    if (!ready) return;
    if (!quiet) {
        if (isMaster(i)) drive(i, old);
        else if (ctrls[i].grp) propBase[ctrls[i].grp] = null;     // a member moved by itself: Prop starts from here
    }
    if (isSwitch(i)) { if (ctrls[i].tpl && sendValue(i) !== lastSent[i]) queue(i); return; }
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
    var v = sendValue(i);
    if (!force && v === lastSent[i]) return false;
    var m = build(pr, v), j;
    for (j = 0; j < m.length; j++) outlet(2, m[j]);
    lastSent[i] = v;
    if (isBit(i)) { var g = groupOfBit(i); for (j = 0; j < g.length; j++) lastSent[g[j]] = v; }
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
    if (isSwitch(sel)) {
        if (isBit(sel)) status(tag(sel) + " bit-mask switch: on adds " + b + " to the byte" + (a ? ", off adds " + a : ""));
        else status(tag(sel) + (a === b ? " one-shot button: sends " + a + " on every press" : " switch: off sends " + a + ", on sends " + b));
        return;
    }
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
    var seen = {};
    for (var i = 0; i < N; i++) {
        if (!ctrls[i].tpl || oneShot(i)) continue;     // buttons are actions, not settings
        if (isBit(i)) { if (seen[groupKey(i)]) continue; seen[groupKey(i)] = true; }    // one message per bit-mask byte
        snapList.push(i);
    }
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

// ------------------------------------------------------------------ master groups (Cubase: Master Mode No / Link / Prop)
function isMaster(i) { var c = ctrls[i]; return c.grp > 0 && c.mm > 0 && !oneShot(i); }
function membersOf(g, m) {                      // the controls of group g, the master m excepted
    var r = [], i;
    for (i = 0; i < N; i++) if (i !== m && ctrls[i].grp === g && !ctrls[i].mm && !oneShot(i)) r.push(i);
    return r;
}
function masterOf(g) { for (var i = 0; i < N; i++) if (ctrls[i].grp === g && isMaster(i)) return i; return -1; }

function drive(m, old) {                        // the master m moved from old to xs[m]: move its group
    var g = ctrls[m].grp, mem = membersOf(g, m), k, j, t, d = xs[m] - old;
    if (mem.length === 0) return;
    if (ctrls[m].mm === 2) {                    // Prop: start from where everything was when the master started moving
        if (!propBase[g] || now() - (propTime[g] || 0) > 600) {
            propBase[g] = { m0: old, x: {} };
            for (k = 0; k < mem.length; k++) propBase[g].x[mem[k]] = xs[mem[k]];
        }
        propTime[g] = now();
        d = xs[m] - propBase[g].m0;
    }
    quiet = true;
    for (k = 0; k < mem.length; k++) {
        j = mem[k];
        if (ctrls[m].mm === 1) t = ctrls[j].rev ? 1 - xs[m] : xs[m];                 // Link: where the master is
        else {                                                                         // Prop: the master's move, added
            var b = propBase[g].x[j];
            if (b === undefined) b = propBase[g].x[j] = xs[j];
            t = clip(b + (ctrls[j].rev ? -d : d), 0, 1);
        }
        if (Math.abs(t - xs[j]) < 1e-9) continue;
        outlet(3, [j, t]);                      // the control outputs -> p() sends its message (and Live can record it)
    }
    quiet = false;
}

function group(v) {                             // Group box: 0 = none, 1-127
    var c = ctrls[sel], g = clip(Math.round(v), 0, 127);
    c.grp = g;
    if (!g) c.mm = 0;
    else if (c.mm) { var o = masterOf(g); if (o >= 0 && o !== sel) { c.mm = 0; } }
    propBase = {};
    showSel(); store();
    groupStatus();
}

function mastermode(v) {                        // Mode menu: 0 No (member), 1 Link master, 2 Prop master
    var c = ctrls[sel], mm = clip(v | 0, 0, 2), note = "";
    if (mm && oneShot(sel)) { status(tag(sel) + ": a one-shot button can't be a master"); showSel(); return; }
    if (mm && !c.grp) { status(tag(sel) + ": set a Group (1-127) first, then make it the master"); showSel(); return; }
    if (mm) {
        var o = masterOf(c.grp);
        if (o >= 0 && o !== sel) { ctrls[o].mm = 0; note = " (" + tag(o) + " is now a member)"; }
    }
    c.mm = mm; propBase = {};
    showSel(); store();
    groupStatus(note);
}

function grprev(v) {                            // Rev box: this member moves the opposite way to its master
    ctrls[sel].rev = +v ? 1 : 0;
    store();
    groupStatus();
}

function groupStatus(note) {
    var c = ctrls[sel];
    if (!c.grp) { status(tag(sel) + ": no master group"); return; }
    var m = masterOf(c.grp), n = membersOf(c.grp, m).length;
    if (c.mm) status(tag(sel) + " is the " + (c.mm === 1 ? "Link" : "Prop") + " master of group " + c.grp + " (" + n + " member" + (n === 1 ? "" : "s") + ")" + (note || ""));
    else status(tag(sel) + " in group " + c.grp + (m >= 0 ? ", master " + tag(m) + " " + (ctrls[m].mm === 1 ? "Link" : "Prop") : " - no master yet") + (c.rev ? ", reversed" : ""));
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

// set every control to the values in vals (null = leave it) and move the Live controls, without sending
function setValues(vals) {
    var i, set = [];
    for (i = 0; i < N; i++) {
        if (oneShot(i) || !vals || vals[i] === null || vals[i] === undefined) continue;
        xs[i] = posOf(i, vals[i]);
        if (isSwitch(i)) xs[i] = xs[i] >= 0.5 ? 1 : 0;
        set.push(i);
    }
    for (i = 0; i < set.length; i++) lastSent[set[i]] = sendValue(set[i]);     // after all xs: bit-mask bytes
    quiet = true;                               // the values are all set here: masters must not move their groups
    for (i = 0; i < set.length; i++) {
        var j = set[i];
        if (!isSwitch(j)) outlet(1, ["v" + j, ctrls[j].tpl ? valueOf(j) : "-"]);
        outlet(3, [j, xs[j]]);                  // move the control (Live records it when automation is armed)
    }
    quiet = false;
    propBase = {};
}

function recallSlot(k) {
    if (!presets[k]) {
        showSlots();
        status("Preset " + (k + 1) + " is empty - press Store, then " + (k + 1));
        return;
    }
    setValues(presets[k]);                      // the control's own output must not send: the paced send below does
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
        if (isBit(i)) xs[i] = c.max !== c.min && (v & c.max) === c.max ? 1 : 0;    // is this switch's bit set?
        else {
            xs[i] = posOf(i, v);
            if (isSwitch(i)) { xs[i] = xs[i] >= 0.5 ? 1 : 0; v = valueOf(i); }
        }
        if (!isSwitch(i)) outlet(1, ["v" + i, v]);
        lastSent[i] = v;                        // so moving the control does not send it straight back
        quiet = true;                           // the synth moved one control: its group stays where it is
        outlet(3, [i, xs[i]]);                  // the control outputs -> Live records it when arming automation
        quiet = false;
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
// ------------------------------------------------------------------ Import an Atari Cubase MIDI Mixer map (.mix)
// File: "S400", object count (2 bytes), record size (4 bytes, 58 or 57), then one record per object:
//   [0] type 1 value box, 2 vertical fader, 3 horizontal fader, 4 switch, 5 knob, 6 text label
//   [2..9] x y w h   [10..21] name   [22..37] message (ends with FF)   [38] value position (FF = none)
//   [40] flags: 10 = Reverse (the Cubase "DIR" box), 08 = Centered, 40/20 = show name/instrument
//   [41] master group   [43] MIDI channel (0-15; Cubase puts it in the status byte)   [45] min   [46] max
//   [47..50] [51..54] labels for the min and max ends
// Cubase recalculated Roland checksums when it sent, so the map's checksum byte becomes ck.
function readFile(path) {
    var f = new File(path, "read"), b = [], part;
    if (!f.isopen) return null;
    while (f.position < f.eof) {
        part = f.readbytes(Math.min(4096, f.eof - f.position));
        if (!part || part.length === 0) break;
        for (var i = 0; i < part.length; i++) b.push(part[i] & 255);
    }
    f.close();
    return b;
}

function cleanText(b, from, len) {               // null-terminated text, printable characters only
    var t = "", i, c;
    for (i = from; i < from + len && i < b.length; i++) {
        c = b[i];
        if (c === 0) break;
        if (c >= 32 && c < 127 && c !== 44 && c !== 59 && c !== 92) t += String.fromCharCode(c);
        else if (c >= 32) t += " ";
    }
    return t.replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
}

function parseMix(b) {                           // -> {ctrls: [...], labels: [...]} or {err}
    if (!b || b.length < 10) return { err: "file is empty or unreadable" };
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== "S400") return { err: "not a Cubase mixer map (.mix)" };
    var n = (b[4] << 8) | b[5], size = ((b[6] << 24) | (b[7] << 16) | (b[8] << 8) | b[9]) >>> 0;
    if (size < 47 || size > 256) return { err: "unknown map record size " + size };
    var out = { ctrls: [], labels: [], skipped: 0 }, k, r, o, typ;
    for (k = 0; k < n; k++) {
        o = 10 + k * size;
        if (o + 47 > b.length) break;
        r = b.slice(o, o + size);
        typ = r[0];
        var x = (r[2] << 8) | r[3], y = (r[4] << 8) | r[5], w = (r[6] << 8) | r[7], h = (r[8] << 8) | r[9];
        var nm = cleanText(r, 10, 12);
        if (typ === 6) { if (nm) out.labels.push({ t: nm, x: x, y: y, w: w }); continue; }
        if (typ < 1 || typ > 5) continue;
        var m = [], i;
        for (i = 22; i < 38 && r[i] !== 0xFF; i++) m.push(r[i]);
        if (m.length === 0) continue;
        if (m[0] === 0xF0 && m[m.length - 1] !== 0xF7) m.push(0xF7);
        var pos = r[38], init = null, toks = [], ch = 0;
        for (i = 0; i < m.length; i++) toks.push(hx(m[i]));
        if (pos < m.length && pos > 0 && m[pos] < 0x80) { init = m[pos]; toks[pos] = "xx"; }
        if (m[0] === 0xF0 && m[1] === 0x41 && m[4] === 0x12 && m.length >= 10 && pos !== m.length - 2) toks[m.length - 2] = "ck";
        if (m[0] >= 0x80 && m[0] <= 0xEF) ch = (r[43] & 15) + 1;
        var tpl = toks.join(" "), pr = parseTpl(tpl, ch);
        if (pr.err) { out.skipped++; continue; }
        var rev = (r[40] & 0x10) !== 0;          // Reverse: the bottom of the control (or a switch's off) is the max value
        out.ctrls.push({ kind: typ === 4 ? 2 : (typ === 2 || typ === 3 ? 1 : 0), name: nm, tpl: pr.disp, ch: ch,
            min: rev ? r[46] : r[45], max: rev ? r[45] : r[46], init: init, x: x, y: y, w: w, h: h });
    }
    return out;
}

function sectionOf(c, labels) {                 // the nearest label above the control that overlaps it sideways
    var best = -1, i, L;
    for (i = 0; i < labels.length; i++) {
        L = labels[i];
        if (L.y > c.y + 4 || L.x > c.x + c.w || L.x + L.w < c.x) continue;
        if (best < 0 || L.y > labels[best].y) best = i;
    }
    return best;
}

function shortTag(t) {                          // "PARTIAL 1" -> "PART1", "TVF 1" -> "TVF1"
    var w = t.split(" ");
    return (w[0].substr(0, 4) + w.slice(1).join("")).substr(0, 6);
}

function buildPages(map, title) {
    var cs = map.ctrls, labels = map.labels, i, j;
    // sections (text labels), column by column; controls inside a section column by column
    var secs = [], sx;
    for (i = 0; i < labels.length; i++) secs.push({ t: labels[i].t, l: labels[i], c: [] });
    var loose = { t: "", l: { x: 0, y: -1 }, c: [] };
    for (i = 0; i < cs.length; i++) { sx = sectionOf(cs[i], labels); (sx < 0 ? loose : secs[sx]).c.push(cs[i]); }
    secs.push(loose);
    var colKey = function (o) { return Math.round(o.x / 24); };
    secs.sort(function (a, b) { return a.l.y < 0 ? -1 : (b.l.y < 0 ? 1 : (colKey(a.l) - colKey(b.l)) || (a.l.y - b.l.y)); });
    // a section's controls stay on one page if they can
    var groups = [];
    for (i = 0; i < secs.length; i++) {
        secs[i].c.sort(function (a, b) { return (colKey(a) - colKey(b)) || (a.y - b.y) || (a.x - b.x); });
        var su = [];
        for (j = 0; j < secs[i].c.length; j++) {
            c = secs[i].c[j];
            c.sec = secs[i].t; su.push([c]);
        }
        if (su.length) groups.push(su);
    }
    // pack into pages of 8 encoders, 8 faders, 8 switches (encoders and faders take each other's overflow)
    var pages = [], pg = null;
    var newPage = function () { pg = { e: [], f: [], s: [] }; pages.push(pg); };
    var need = function (us) { var n = { d: 0, s: 0 }; for (var a = 0; a < us.length; a++) { if (us[a][0].kind === 2) n.s += us[a].length; else n.d++; } return n; };
    var fits = function (us) { var n = need(us); return pg.s.length + n.s <= 8 && pg.e.length + pg.f.length + n.d <= 16; };
    var empty = function () { return !pg.s.length && !pg.e.length && !pg.f.length; };
    newPage();
    for (i = 0; i < groups.length; i++) {
        if (!fits(groups[i]) && !empty()) {
            var nn = need(groups[i]);
            if (nn.s <= 8 && nn.d <= 16) newPage();     // the section fits on a page of its own: start one
        }
        placeAll(groups[i]);
    }
    function placeAll(us) { for (var a = 0; a < us.length; a++) place(us[a]); }
    function place(u) {
        if (!fits([u])) newPage();
        if (u[0].kind === 2) { for (var a = 0; a < u.length && pg.s.length < 8; a++) pg.s.push(u[a]); return; }
        var c1 = u[0];
        if (c1.kind === 1) (pg.f.length < 8 ? pg.f : pg.e).push(c1);
        else (pg.e.length < 8 ? pg.e : pg.f).push(c1);
    }
    // to stored pages
    var res = [];
    for (var p = 0; p < pages.length; p++) {
        var slots = [], vals = [], names = {}, secNames = [];
        for (i = 0; i < 8; i++) { slots[i] = pages[p].e[i] || null; slots[8 + i] = pages[p].f[i] || null; slots[16 + i] = pages[p].s[i] || null; }
        for (i = 0; i < N; i++) if (slots[i]) {
            names[slots[i].name] = (names[slots[i].name] || 0) + 1;
            if (slots[i].sec && secNames.join("|").indexOf(slots[i].sec) < 0 && secNames.length < 4) secNames.push(slots[i].sec);
        }
        var cc = [];
        for (i = 0; i < N; i++) {
            c = slots[i];
            if (!c) { cc.push(null); vals.push(null); continue; }
            var nm = c.name || "";
            if (c.sec && (nm === "" || names[nm] > 1)) nm = (shortTag(c.sec) + " " + nm).replace(/\s+$/, "");
            if (nm === "") nm = defCtrl(i).name;
            cc.push({ name: nm, tpl: c.tpl, min: c.min, max: c.max, ch: c.ch });
            if (c.kind === 2) vals.push(c.min === c.max ? null : (c.init === c.max ? c.max : c.min));
            else vals.push(c.init === null ? c.min : c.init);
        }
        res.push({ t: (p + 1) + " " + (secNames.length ? secNames.join(" / ") : title + " " + (p + 1)), c: cc, x: vals, p: [], a: -1 });
    }
    return res;
}

function currentPage(t) {                       // the controls as they are now, as a page
    var vals = [], cc = [], i;
    for (i = 0; i < N; i++) {
        var c = ctrls[i];
        cc.push({ name: c.name, tpl: c.tpl, min: c.min, max: c.max, ch: c.ch, grp: c.grp, mm: c.mm, rev: c.rev });
        vals.push((c.tpl || c.grp) && !oneShot(i) ? valueOf(i) : null);
    }
    return { t: t, c: cc, x: vals, p: presets.slice(0), a: activeSlot };
}

function loadmap() {
    var path = arrayfromargs(arguments).join(" ");
    if (path === "") return;
    var file = path.replace(/^.*[\/\\:]/, "");
    var map = parseMix(readFile(path));
    if (map.err) { status("Import " + file + ": " + map.err); return; }
    if (map.ctrls.length === 0) { status("Import " + file + ": no controls with a message in it"); return; }
    var pages = buildPages(map, file.replace(/\.[^.]*$/, ""));
    var keep = false;
    for (var i = 0; i < N; i++) if (ctrls[i].tpl) keep = true;
    if (keep) pages.unshift(currentPage("Before import"));     // never lose the controls you had
    mapPages = pages; mapName = file; curPage = -1;
    loadPage(keep ? 1 : 0);
    status("Imported " + file + ": " + map.ctrls.length + " controls on " + (pages.length - (keep ? 1 : 0)) + " pages" +
        (map.skipped ? " (" + map.skipped + " skipped)" : "") + " - Snap sends the page");
}

function page(k) {                              // the Page menu
    k = k | 0;
    if (k < 0 || k >= mapPages.length || k === curPage) return;
    loadPage(k);
    status("Page " + mapPages[k].t + " - Snap sends it");
}

function loadPage(k) {
    if (curPage >= 0 && curPage < mapPages.length) mapPages[curPage] = currentPage(mapPages[curPage].t);
    var pg = mapPages[k], i;
    snapping = false; snapTask.cancel(); pending = {}; pendingOrder = [];
    for (i = 0; i < N; i++) { ctrls[i] = cleanCtrl(pg.c[i], i); lastSent[i] = null; xs[i] = 0; }
    for (i = 0; i < NP; i++) presets[i] = pg.p && pg.p[i] && pg.p[i].length ? pg.p[i] : null;
    activeSlot = typeof pg.a === "number" ? pg.a : -1;
    curPage = k;
    sel = 0;
    showAll();
    setValues(pg.x);
    showPages();
    store();
}

function showPages() {
    outlet(0, ["pages", "clear"]);
    if (mapPages.length === 0) { outlet(0, ["pages", "append", "(no map)"]); outlet(0, ["mapname", "Import a Cubase .mix map"]); return; }
    for (var k = 0; k < mapPages.length; k++) outlet(0, ["pages", "append"].concat(String(mapPages[k].t).split(" ")));
    outlet(0, ["pages", "set", curPage]);
    outlet(0, ["mapname"].concat(mapName.split(" ")));
}

function anything() { status("Engine got unknown message: " + messagename); }

function notifydeleted() { flushTask.cancel(); snapTask.cancel(); learnTask.cancel(); }
