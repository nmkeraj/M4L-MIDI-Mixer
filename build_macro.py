# build_macro.py - generates SysEx_Macro_Mixer.amxd (Max for Live MIDI effect), v2.9.1
# A macro panel: up to 16 knobs; a double click on a knob's name opens the editor window (message, range, monitor).
# All logic lives in sysex_macro.js. The knobs and the editor are shown, hidden and placed by the js
# (through [thispatcher] scripting), so only the knobs in use are seen.      Run:  python build_macro.py
import json, struct, os

boxes, lines = [], []
n = [0]
def nid():
    n[0] += 1; return "obj-%d" % n[0]
def obj(text, x, y, nout=1, nin=1, **kw):
    i = nid()
    b = {"id": i, "maxclass": "newobj", "numinlets": nin, "numoutlets": nout,
         "outlettype": [""] * nout, "patching_rect": [x, y, 140, 22], "text": text}
    b.update(kw); boxes.append({"box": b}); return i
def msg(text, x, y):
    return obj(text, x, y, maxclass="message", numinlets=2)
def ui(maxclass, x, y, pres, nout, outtype, nin=1, **kw):
    i = nid()
    b = {"id": i, "maxclass": maxclass, "numinlets": nin, "numoutlets": nout, "outlettype": outtype,
         "patching_rect": [x, y, 120, 22], "presentation": 1, "presentation_rect": pres}
    b.update(kw); boxes.append({"box": b}); return i
def comment(text, x, y, pres, **kw):
    return ui("comment", x, y, pres, 0, [], text=text, **kw)
def param(name, ptype=2, short=None, **v):
    d = {"parameter_longname": name, "parameter_shortname": short or name, "parameter_type": ptype}
    if ptype == 2: d.update({"parameter_enum": ["off", "on"], "parameter_initial_enable": 1, "parameter_initial": [0]})
    d.update(v)
    return {"parameter_enable": 1, "saved_attribute_attributes": {"valueof": d}}
def line(s, so, t, ti=0): lines.append({"patchline": {"source": [s, so], "destination": [t, ti]}})
def button(label, pres, x, y, message, var=None, **kw):      # a push button that sends one message to the js
    b = ui("live.text", x, y, pres, 2, ["", "float"], text=label, texton=label, mode=0, fontsize=9.0,
           **dict(param(label + " Button", parameter_invisible=2), **({"varname": var} if var else {}), **kw))
    rb = obj("route bang", x, y + 30, nout=2); m = msg(message, x, y + 55)
    line(b, 0, rb); line(rb, 0, m); line(m, 0, js)
    return b

NK, ROW, KW = 16, 8, 52
js = obj("js sysex_macro.js", 20, 900, nout=4)

# ---------------------------------------------------------------- MIDI, startup, state
mi = obj("midiin", 20, 20, outlettype=["int"]); pr = obj("prepend rx", 20, 50); line(mi,0,pr); line(pr,0,js)
si = obj("sysexin", 180, 20, outlettype=["int"]); ps = obj("prepend sx", 180, 50); line(si,0,ps); line(ps,0,js)
mo = obj("midiout", 20, 980, nout=0); line(js,2,mo)
td = obj("live.thisdevice", 340, 20, nout=3); ini = msg("init", 340, 50); line(td,0,ini); line(ini,0,js)
pt = obj("pattr macrostate", 500, 20, nout=3,
         **param("Macro State", 3, parameter_invisible=1, parameter_initial_enable=0))
prs = obj("prepend restore", 500, 50); line(pt,0,prs); line(prs,0,js)
thp = obj("thispatcher", 660, 980, nout=2)

# ---------------------------------------------------------------- 16 knobs: name button, dial, value
lab = dict(fontsize=9.0, textjustification=1)
kn, kd, kv, ks, kb, kl, kh = [], [], [], [], [], [], []
for k in range(NK):
    col, row = k % ROW, k // ROW
    x, y = 4 + col * KW, row * 85
    px = 20 + k * 100
    kn.append(ui("live.text", px, 120, [x + 2, y + 1, 48, 14], 2, ["", "float"], text="Knob %d" % (k+1),
                 texton="Knob %d" % (k+1), mode=1, fontsize=8.5, varname="kn%d" % k,
                 **param("Knob %d Name" % (k+1), parameter_invisible=2)))
    pp = obj("prepend pick %d" % k, px, 150); line(kn[k], 0, pp); line(pp, 0, js)
    kd.append(ui("live.dial", px, 190, [x + 7, y + 16, 38, 40], 2, ["", "float"], showname=0, shownumber=0,
                 varname="kd%d" % k,
                 **param("Knob %d" % (k+1), 0, parameter_mmin=0.0, parameter_mmax=1.0,
                         parameter_initial_enable=1, parameter_initial=[0.0], parameter_unitstyle=1)))
    pd = obj("prepend p %d" % k, px, 240); line(kd[k], 0, pd); line(pd, 0, js)
    clear = [0.0, 0.0, 0.0, 0.0]                # a value label that can be clicked: transparent live.text toggle
    kv.append(ui("live.text", px, 270, [x, y + 58, 50, 13], 2, ["", "float"], text="-", texton="-", mode=1,
                 fontsize=9.0, varname="kv%d" % k, parameter_enable=0, bgcolor=clear, bgoncolor=clear,
                 activebgcolor=clear, activebgoncolor=clear, bordercolor=clear, focusbordercolor=clear))
    tb = obj("t b", px, 300); mv = msg("vclick %d" % k, px, 325); line(kv[k], 0, tb); line(tb, 0, mv); line(mv, 0, js)
    # the other looks of the same knob (Type): a fader and a switch. They are not Live parameters: they move the
    # (then hidden) dial, which stays the Live parameter "Knob k", so automation and mappings are kept.
    nop = {"parameter_enable": 0}
    sp = param("Knob %d Fader" % (k+1), 0, parameter_mmin=0.0, parameter_mmax=1.0, parameter_unitstyle=1); sp.update(nop)
    ks.append(ui("live.slider", px, 360, [x + 8, y + 16, 16, 41], 2, ["", "float"], showname=0, shownumber=0,
                 orientation=0, varname="ks%d" % k, hidden=1, **sp))
    pf = obj("prepend fs %d" % k, px, 390); line(ks[k], 0, pf); line(pf, 0, js)
    bp = param("Knob %d Switch" % (k+1)); bp.update(nop)
    kb.append(ui("live.text", px, 420, [x + 4, y + 26, 44, 20], 2, ["", "float"], text="Off", texton="On", mode=1,
                 fontsize=9.0, varname="kb%d" % k, hidden=1, **bp))
    pw = obj("prepend sw %d" % k, px, 450); line(kb[k], 0, pw); line(pw, 0, js)
    kl.append(comment("", px, 480, [x, y + 46, 24, 11], fontsize=7.5, varname="kl%d" % k))
    kh.append(comment("", px, 500, [x + 28, y + 46, 24, 11], fontsize=7.5, varname="kh%d" % k, textjustification=2))

r3 = obj("route " + " ".join(str(k) for k in range(NK)), 20, 860, nout=NK + 1)
line(js, 3, r3)
for k in range(NK): line(r3, k, kd[k])
NP = 8                                        # preset slots
keys = ["n%d" % k for k in range(NK)] + ["v%d" % k for k in range(NK)] + ["d%d" % k for k in range(NK)] + ["s%d" % k for k in range(NP)] \
       + ["f%d" % k for k in range(NK)] + ["b%d" % k for k in range(NK)] + ["l%d" % k for k in range(NK)] + ["h%d" % k for k in range(NK)]
r1 = obj("route " + " ".join(keys), 20, 820, nout=len(keys) + 1)
line(js, 1, r1)
for i, key in enumerate(keys):
    k = int(key[1:])
    if key[0] == "s": continue                 # preset slots: connected below
    line(r1, i, {"n": kn, "v": kv, "d": kd, "f": ks, "b": kb, "l": kl, "h": kh}[key[0]][k])

# ---------------------------------------------------------------- the editor: a floating window ([p Editor]), opened by
# a double click on a knob's name (js: "edwin front"). Inside it, objects talk to the js through device-local
# send/receive (---), because they live in a subpatcher.
main_boxes, main_lines = boxes, lines
boxes, lines = [], []
X = 4
def tojs(src, outl=0):                          # editor object -> [s ---mm_js] -> js
    line(src, outl, obj("s ---mm_js", 2900, 900, nout=0))
def fromjs(key, tgt, x=1500, y=20):              # js -> [s ---mm_<key>] (main) ... [r ---mm_<key>] -> target (editor)
    r = obj("r ---mm_" + key, x, y); line(r, 0, tgt); return r
ewin = obj("thispatcher", 1500, 950, nout=2)
fromjs("edwin", ewin)
lb = obj("loadbang", 1700, 900); wf = msg("window flags float, window flags nogrow, window exec", 1700, 930)
line(lb, 0, wf); line(wf, 0, ewin)

etag = comment("K1", 1900, 400, [X, 4, 26, 16], varname="e_tag", fontface=1)
ename = ui("textedit", 1900, 430, [X + 26, 2, 112, 18], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1,
           varname="e_name", fontsize=10.0)
rtn = obj("route text", 1900, 460, nout=2); pn = obj("prepend name", 1900, 490); line(ename,0,rtn); line(rtn,0,pn); tojs(pn)
elrn = ui("live.text", 1960, 400, [X + 142, 2, 44, 18], 2, ["", "float"], text="Learn", texton="Learn", mode=1,
          fontsize=9.0, varname="e_learn", **param("Learn", parameter_invisible=2))
rb_l = obj("route bang", 1960, 520, nout=2); ml = msg("learn", 1960, 545)
line(elrn, 0, rb_l); line(rb_l, 1, ml); tojs(ml)                   # any click (on or off) = learn
dlb = ui("live.text", 2050, 400, [X + 190, 2, 48, 18], 2, ["", "float"], text="Delete", texton="Delete", mode=0,
         fontsize=9.0, varname="e_del", **param("Delete Button", parameter_invisible=2))
rbd = obj("route bang", 2050, 430, nout=2); mdl = msg("del", 2050, 455); line(dlb,0,rbd); line(rbd,0,mdl); tojs(mdl)
eind = comment("HEX or DEC", 2200, 400, [X + 244, 4, 98, 16], varname="e_ind", fontface=1, fontsize=10.0,
               textcolor=[1.0, 0.68, 0.34, 1.0])

eent = ui("textedit", 1900, 560, [X, 24, 292, 36], 4, ["", "int", "", ""], outputmode=1, keymode=1, wordwrap=1,
          varname="e_entry", fontsize=11.0)
rte = obj("route text", 1900, 590, nout=2); pe = obj("prepend entry", 1900, 620); line(eent,0,rte); line(rte,0,pe); tojs(pe)
eck = ui("live.text", 2100, 560, [X + 296, 24, 46, 18], 2, ["", "float"], text="Ck off", texton="Ck on", mode=1,
         fontsize=9.0, varname="e_ck", **param("Checksum", parameter_invisible=2))
pck = obj("prepend ck", 2100, 590); line(eck,0,pck); tojs(pck)
esn = ui("live.text", 2100, 650, [X + 296, 43, 46, 17], 2, ["", "float"], text="Snap", texton="Snap", mode=0,
         fontsize=9.0, varname="e_snap", **param("Editor Snap Button", parameter_invisible=2))
rbs = obj("route bang", 2100, 680, nout=2); msn = msg("snap", 2100, 705); line(esn,0,rbs); line(rbs,0,msn); tojs(msn)

# Group (knobs that move together, each in its own range) and the knob's place on the device (2 rows of 8)
comment("Group", 2300, 640, [X, 66, 36, 16], fontsize=9.0)
egrp = ui("umenu", 2300, 660, [X + 36, 64, 50, 18], 3, ["int", "", ""], items=["-", ",", "A", ",", "B", ",", "C", ",", "D"],
          varname="e_grp", fontsize=9.0)
pgr = obj("prepend group", 2300, 690); line(egrp,0,pgr); tojs(pgr)
egrv = ui("live.text", 2380, 640, [X + 90, 64, 54, 18], 2, ["", "float"], text="Reverse", texton="Reverse", mode=1,
          fontsize=9.0, parameter_enable=0)
pgv = obj("prepend grev", 2380, 690); line(egrv,0,pgv); tojs(pgv)
comment("Place", 2450, 640, [X + 172, 66, 34, 16], fontsize=9.0)
eplc = ui("umenu", 2450, 660, [X + 206, 64, 70, 18], 3, ["int", "", ""], items=['R1 C1', ',', 'R1 C2', ',', 'R1 C3', ',', 'R1 C4', ',', 'R1 C5', ',', 'R1 C6', ',', 'R1 C7', ',', 'R1 C8', ',', 'R2 C1', ',', 'R2 C2', ',', 'R2 C3', ',', 'R2 C4', ',', 'R2 C5', ',', 'R2 C6', ',', 'R2 C7', ',', 'R2 C8'], varname="e_place", fontsize=9.0)
ppl = obj("prepend place", 2450, 690); line(eplc,0,ppl); tojs(ppl)


# the monitor: incoming events, newest on top, in the same form as the message window; a click copies a line
mon = ui("chooser", 2100, 700, [X, 86, 342, 112], 6, ["", "", "", "", "", ""], varname="mon", fontsize=9.0,
         bgcolor=[0.12, 0.12, 0.12, 1.0], stripecolor=[0.16, 0.16, 0.16, 1.0], textcolor=[0.86, 0.86, 0.86, 1.0])
pmon = obj("prepend mon", 2100, 760); line(mon,0,pmon); tojs(pmon)
st = comment("Macro Mixer", 2300, 700, [X, 202, 342, 14], fontsize=9.0, fontface=1, varname="b_status")

ED_W, ED_H = X + 342 + 4, 220
for i2, (key, tgt) in enumerate([("status", st), ("tag", etag), ("nametext", ename), ("entry", eent), ("ck", eck),
        ("ind", eind), ("mon", mon), ("learnbtn", elrn), ("place", eplc), ("grp", egrp), ("grev", egrv)]):
    fromjs(key, tgt, 1500 + (i2 % 6) * 150, 20 + (i2 // 6) * 40)
editor = {"fileversion": 1, "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
          "classnamespace": "box", "rect": [200.0, 200.0, float(ED_W), float(ED_H)], "openinpresentation": 1,
          "toolbarvisible": 0, "statusbarvisible": 0, "enablehscroll": 0, "enablevscroll": 0,
          "boxes": boxes, "lines": lines}
boxes, lines = main_boxes, main_lines
obj("p Editor", 1500, 980, nout=0, nin=0, patcher=editor)

# ---------------------------------------------------------------- the Range window ([p Range]): a double click on the
# value under a knob opens it (js: "rgwin front")
boxes, lines = [], []
rwin = obj("thispatcher", 1500, 950, nout=2)
fromjs("rgwin", rwin)
lb2 = obj("loadbang", 1700, 900); wf2 = msg("window flags float, window flags nogrow, window exec", 1700, 930)
line(lb2, 0, wf2); line(wf2, 0, rwin)
rtag = comment("K1", 1900, 400, [4, 4, 26, 16], fontface=1)
rnam = comment("Knob 1", 1950, 400, [30, 4, 146, 16], fontsize=10.0)
comment("Range", 2300, 560, [4, 26, 36, 16], fontsize=9.0)
erng = ui("umenu", 2300, 590, [40, 24, 136, 18], 3, ["int", "", ""], items=["0", "..", "127"], fontsize=9.0)
prg = obj("prepend range", 2300, 620); line(erng,0,prg); tojs(prg)
comment("From", 2450, 560, [4, 48, 30, 16], fontsize=9.0)
efr = ui("number", 2450, 590, [34, 46, 56, 18], 2, ["", "bang"], minimum=-16384, maximum=16383, fontsize=9.0)
pfr = obj("prepend from", 2450, 620); line(efr,0,pfr); tojs(pfr)
comment("To", 2600, 560, [96, 48, 18, 16], fontsize=9.0)
eto = ui("number", 2600, 590, [116, 46, 60, 18], 2, ["", "bang"], minimum=-16384, maximum=16383, fontsize=9.0)
pto = obj("prepend to", 2600, 620); line(eto,0,pto); tojs(pto)
comment("Type", 2300, 700, [4, 70, 30, 16], fontsize=9.0)
etyp = ui("umenu", 2300, 730, [34, 68, 70, 18], 3, ["int", "", ""], items=["Knob", ",", "Fader", ",", "Switch"], fontsize=9.0)
pty = obj("prepend type", 2300, 760); line(etyp,0,pty); tojs(pty)
ecen = ui("live.text", 2450, 700, [108, 68, 68, 18], 2, ["", "float"], text="Centered", texton="Centered", mode=1,
          fontsize=9.0, parameter_enable=0)
pce = obj("prepend cent", 2450, 760); line(ecen,0,pce); tojs(pce)
comment("Low", 2600, 700, [4, 92, 26, 16], fontsize=9.0)
elo = ui("textedit", 2600, 730, [30, 90, 56, 18], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1, fontsize=9.0)
rlo = obj("route text", 2600, 760, nout=2); plo = obj("prepend lolab", 2600, 790); line(elo,0,rlo); line(rlo,0,plo); tojs(plo)
comment("High", 2750, 700, [90, 92, 28, 16], fontsize=9.0)
ehi = ui("textedit", 2750, 730, [118, 90, 58, 18], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1, fontsize=9.0)
rhi = obj("route text", 2750, 760, nout=2); phi = obj("prepend hilab", 2750, 790); line(ehi,0,rhi); line(rhi,0,phi); tojs(phi)
for i2, (key, tgt) in enumerate([("tag", rtag), ("nametext", rnam), ("range", erng), ("from", efr), ("to", eto),
                                  ("type", etyp), ("cent", ecen), ("lolab", elo), ("hilab", ehi)]):
    fromjs(key, tgt, 1500 + i2 * 150, 20)
rangewin = {"fileversion": 1, "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
          "classnamespace": "box", "rect": [240.0, 240.0, 180.0, 112.0], "openinpresentation": 1,
          "toolbarvisible": 0, "statusbarvisible": 0, "enablehscroll": 0, "enablevscroll": 0,
          "boxes": boxes, "lines": lines}
boxes, lines = main_boxes, main_lines
obj("p Range", 1700, 980, nout=0, nin=0, patcher=rangewin)
rj = obj("r ---mm_js", 1300, 980); line(rj, 0, js)

# ---------------------------------------------------------------- the device panel: + and Jump/Pickup, then Snap,
# On Play, Store and the preset slots, right of the knobs
X = 4 + ROW * KW + 4
button("+", [X, 2, 44, 15], 1800, 400, "add", var="b_add")
pku = ui("live.text", 2300, 740, [X, 19, 44, 15], 2, ["", "float"], text="Jump", texton="Pickup", mode=1,
         fontsize=8.5, varname="b_pickup", **param("Knob Pickup"))
ppk = obj("prepend pickup", 2300, 770); line(pku, 0, ppk); line(ppk, 0, js)
# readout: the js writes its version here when it runs ("no script" = sysex_macro.js not found), and the last MIDI In
inf = comment("no script", 2400, 740, [X, 38, 46, 13], fontsize=8.0, varname="b_info", textcolor=[1.0, 0.68, 0.34, 1.0])
inm = comment("In: -", 2400, 770, [X, 51, 46, 13], fontsize=8.0, varname="b_midiin")

# ---------------------------------------------------------------- Snap, Store and 8 preset slots (a column on the right)
PX = X + 48
button("Snap", [PX, 2, 44, 15], 2800, 400, "snap", var="b_snap")
# On Play: Snap each time Live starts playing from the start (live.observer is_playing + live.object current_song_time)
onp = ui("live.text", 2800, 500, [PX, 19, 44, 15], 2, ["", "float"], text="On Play", texton="On Play", mode=1,
         fontsize=8.5, varname="b_onplay", **param("Snap On Play"))
pas = obj("prepend autosnap", 2800, 530); line(onp,0,pas); line(pas,0,js)
mpath = msg("path live_set", 2800, 570); lpath = obj("live.path", 2800, 600, nout=3)
lobs = obj("live.observer @property is_playing", 2800, 640, nin=2, nout=2)
lobj = obj("live.object", 2980, 640, nin=2, nout=1)
pplay = obj("prepend playing", 2800, 670); rst = obj("route current_song_time", 2980, 670, nout=2)
pst = obj("prepend songtime", 2980, 700); gst = msg("get current_song_time", 2980, 610)
line(td,0,mpath); line(mpath,0,lpath); line(lpath,0,lobs,1); line(lpath,0,lobj,1)
line(lobs,0,pplay); line(pplay,0,js); line(gst,0,lobj); line(lobj,0,rst); line(rst,0,pst); line(pst,0,js)
stb = ui("live.text", 2900, 400, [PX, 36, 44, 15], 2, ["", "float"], text="Store", texton="Store", mode=1, fontsize=9.0,
         varname="b_store", **param("Preset Store", parameter_invisible=2))
pstm = obj("prepend storemode", 2900, 430); line(stb,0,pstm); line(pstm,0,js)
for k in range(NP):
    sb = ui("live.text", 3000 + k * 90, 400, [PX, 53 + k * 14.5, 44, 13], 2, ["", "float"], text=str(k+1), texton=str(k+1),
            mode=1, fontsize=9.0, varname="b_slot%d" % k, **param("Preset %d" % (k+1)))
    psl = obj("prepend slot %d" % k, 3000 + k * 90, 430); line(sb,0,psl); line(psl,0,js)
    line(r1, keys.index("s%d" % k), sb)                           # "text ...", "texton ...", "set 0/1"

# js outlet 0: UI. Editor keys go to the editor window through send/receive.
r0keys = "status tag nametext entry ck ind range from to mon store edwin tp storebtn gettime learnbtn place grp info midiin rgwin type lolab hilab cent grev".split()
r0 = obj("route " + " ".join(r0keys), 1700, 820, nout=len(r0keys) + 1)
line(js, 0, r0)
local = {"store": pt, "tp": thp, "storebtn": stb, "gettime": gst, "info": inf, "midiin": inm}
for i, key in enumerate(r0keys):
    if key in local: line(r0, i, local[key])
    else: line(r0, i, obj("s ---mm_" + key, 1700 + i * 60, 860, nout=0))

DEVW = PX + 48
patcher = {"patcher": {"fileversion": 1,
  "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
  "classnamespace": "box", "rect": [60.0, 100.0, 1600.0, 1000.0], "openinpresentation": 1,
  "gridonopen": 1, "gridsize": [15.0, 15.0], "devicewidth": float(DEVW),
  "boxes": boxes, "lines": lines,
  "dependency_cache": [{"name": "sysex_macro.js", "bootpath": "", "patcherrelativepath": ".", "type": "TEXT", "implicit": 1}],
  "autosave": 0}}
body = (json.dumps(patcher, indent=1) + "\n").encode("latin1")
# container: 'ampf' + 'mmmm' (MIDI effect) + 'meta' + 'ptch' <little-endian size> <JSON>
hdr = b"ampf" + struct.pack("<I", 4) + b"mmmm" + b"meta" + struct.pack("<I", 4) + b"\x00" * 4 + b"ptch"
outp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "SysEx_Macro_Mixer.amxd")
open(outp, "wb").write(hdr + struct.pack("<I", len(body)) + body)
print(len(boxes), "boxes", len(lines), "lines, device width", DEVW, "->", outp)
