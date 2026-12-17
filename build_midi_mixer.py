# build_midi_mixer.py - generates MIDI_Mixer.amxd (Max for Live MIDI effect), v3.2.0
# A MIDI mixer: up to 16 knobs; Edit shows the editor beside them (message, range, type, labels, group, monitor).
# All logic lives in midi_mixer.js. The knobs and the editor are shown, hidden and placed by the js
# (through [thispatcher] scripting), so only the knobs in use are seen.      Run:  python build_midi_mixer.py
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
js = obj("js midi_mixer.js", 20, 900, nout=4)

# ---------------------------------------------------------------- MIDI, startup, state
mi = obj("midiin", 20, 20, outlettype=["int"]); pr = obj("prepend rx", 20, 50); line(mi,0,pr); line(pr,0,js)
si = obj("sysexin", 180, 20, outlettype=["int"]); ps = obj("prepend sx", 180, 50); line(si,0,ps); line(ps,0,js)
mo = obj("midiout", 20, 980, nout=0); line(js,2,mo)
td = obj("live.thisdevice", 340, 20, nout=3); ini = msg("init", 340, 80)
tbb = obj("t b b", 340, 50, nout=2); line(td,0,tbb); line(tbb,0,ini); line(ini,0,js)   # edrects (right) first, then init
pt = obj("pattr mixerstate", 500, 20, nout=3,
         **param("Mixer State", 3, parameter_invisible=1, parameter_initial_enable=0))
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
    ks.append(ui("live.slider", px, 360, [3000, 0, 16, 41], 2, ["", "float"], showname=0, shownumber=0,
                 orientation=0, varname="ks%d" % k, **sp))
    pf = obj("prepend fs %d" % k, px, 390); line(ks[k], 0, pf); line(pf, 0, js)
    bp = param("Knob %d Switch" % (k+1)); bp.update(nop)
    kb.append(ui("live.text", px, 420, [3000, 0, 44, 20], 2, ["", "float"], text="Off", texton="On", mode=1,
                 fontsize=9.0, varname="kb%d" % k, **bp))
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

# ---------------------------------------------------------------- the editor: inside the device, right of the knobs.
# Edit shows and hides it (the js does it by [thispatcher] scripting, so the space is empty when not editing).
# Its objects talk to the js through device-local send/receive (---).
def tojs(src, outl=0):                          # editor object -> [s ---mm_js] -> js
    line(src, outl, obj("s ---mm_js", 2900, 900, nout=0))
def fromjs(key, tgt, x=1500, y=20):              # js -> [s ---mm_<key>] ... [r ---mm_<key>] -> editor object
    r = obj("r ---mm_" + key, x, y); line(r, 0, tgt); return r
X, EW = 4 + ROW * KW + 4, 360                   # the editor: x and width
f9 = dict(fontsize=9.0)
# row 1: knob, name, Learn, Delete, HEX/DEC, Place
etag = comment("K1", 1900, 400, [X, 4, 24, 16], varname="e_tag", fontface=1)
ename = ui("textedit", 1900, 430, [X + 24, 2, 100, 18], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1,
           varname="e_name", fontsize=10.0)
rtn = obj("route text", 1900, 460, nout=2); pn = obj("prepend name", 1900, 490); line(ename,0,rtn); line(rtn,0,pn); tojs(pn)
elrn = ui("live.text", 1960, 400, [X + 128, 2, 40, 18], 2, ["", "float"], text="Learn", texton="Learn", mode=1,
          varname="e_learn", **dict(f9, **param("Learn", parameter_invisible=2)))
rb_l = obj("route bang", 1960, 520, nout=2); ml = msg("learn", 1960, 545)
line(elrn, 0, rb_l); line(rb_l, 1, ml); tojs(ml)                   # any click (on or off) = learn
dlb = ui("live.text", 2050, 400, [X + 172, 2, 44, 18], 2, ["", "float"], text="Delete", texton="Delete", mode=0,
         varname="e_del", **dict(f9, **param("Delete Button", parameter_invisible=2)))
rbd = obj("route bang", 2050, 430, nout=2); mdl = msg("del", 2050, 455); line(dlb,0,rbd); line(rbd,0,mdl); tojs(mdl)
eind = comment("HEX or DEC", 2200, 400, [X + 220, 4, 80, 16], varname="e_ind", fontface=1, fontsize=9.5,
               textcolor=[1.0, 0.68, 0.34, 1.0])
eplc = ui("umenu", 2450, 400, [X + 302, 2, 58, 18], 3, ["int", "", ""], items=['R1 C1', ',', 'R1 C2', ',', 'R1 C3', ',', 'R1 C4', ',', 'R1 C5', ',', 'R1 C6', ',', 'R1 C7', ',', 'R1 C8', ',', 'R2 C1', ',', 'R2 C2', ',', 'R2 C3', ',', 'R2 C4', ',', 'R2 C5', ',', 'R2 C6', ',', 'R2 C7', ',', 'R2 C8'], varname="e_place", **f9)
ppl = obj("prepend place", 2450, 430); line(eplc,0,ppl); tojs(ppl)
# row 2: the message, Ck, Snap
eent = ui("textedit", 1900, 560, [X, 22, 314, 32], 4, ["", "int", "", ""], outputmode=1, keymode=1, wordwrap=1,
          varname="e_entry", fontsize=10.5)
rte = obj("route text", 1900, 590, nout=2); pe = obj("prepend entry", 1900, 620); line(eent,0,rte); line(rte,0,pe); tojs(pe)
eck = ui("live.text", 2100, 560, [X + 318, 22, 42, 15], 2, ["", "float"], text="Ck off", texton="Ck on", mode=1,
         varname="e_ck", **dict(f9, **param("Checksum", parameter_invisible=2)))
pck = obj("prepend ck", 2100, 590); line(eck,0,pck); tojs(pck)
esn = ui("live.text", 2100, 650, [X + 318, 39, 42, 15], 2, ["", "float"], text="Snap", texton="Snap", mode=0,
         varname="e_snap", **dict(f9, **param("Editor Snap Button", parameter_invisible=2)))
rbs = obj("route bang", 2100, 680, nout=2); msn = msg("snap", 2100, 705); line(esn,0,rbs); line(rbs,0,msn); tojs(msn)
# row 3: Range, From, To, Type
comment("Range", 2300, 560, [X, 60, 32, 15], varname="e_l1", **f9)
erng = ui("umenu", 2300, 590, [X + 32, 58, 108, 17], 3, ["int", "", ""], items=["0", "..", "127"], varname="e_range", **f9)
prg = obj("prepend range", 2300, 620); line(erng,0,prg); tojs(prg)
comment("From", 2450, 560, [X + 144, 60, 26, 15], varname="e_l2", **f9)
efr = ui("number", 2450, 590, [X + 170, 58, 44, 17], 2, ["", "bang"], minimum=-16384, maximum=16383, varname="e_from", **f9)
pfr = obj("prepend from", 2450, 620); line(efr,0,pfr); tojs(pfr)
comment("To", 2600, 560, [X + 218, 60, 16, 15], varname="e_l3", **f9)
eto = ui("number", 2600, 590, [X + 234, 58, 44, 17], 2, ["", "bang"], minimum=-16384, maximum=16383, varname="e_to", **f9)
pto = obj("prepend to", 2600, 620); line(eto,0,pto); tojs(pto)
etyp = ui("umenu", 2750, 560, [X + 282, 58, 78, 17], 3, ["int", "", ""], items=["Knob", ",", "Fader", ",", "Switch"],
          varname="e_type", **f9)
pty = obj("prepend type", 2750, 590); line(etyp,0,pty); tojs(pty)
# row 4: Low and High labels, Centered, Group, Reverse
comment("Low", 2300, 660, [X, 80, 24, 15], varname="e_l4", **f9)
elo = ui("textedit", 2300, 690, [X + 24, 78, 52, 17], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1,
         varname="e_lo", **f9)
rlo = obj("route text", 2300, 720, nout=2); plo = obj("prepend lolab", 2300, 750); line(elo,0,rlo); line(rlo,0,plo); tojs(plo)
comment("High", 2450, 660, [X + 80, 80, 26, 15], varname="e_l5", **f9)
ehi = ui("textedit", 2450, 690, [X + 106, 78, 52, 17], 4, ["", "int", "", ""], outputmode=1, keymode=1, lines=1,
         varname="e_hi", **f9)
rhi = obj("route text", 2450, 720, nout=2); phi = obj("prepend hilab", 2450, 750); line(ehi,0,rhi); line(rhi,0,phi); tojs(phi)
ecen = ui("live.text", 2600, 660, [X + 162, 78, 54, 17], 2, ["", "float"], text="Centered", texton="Centered", mode=1,
          varname="e_cent", parameter_enable=0, fontsize=8.5)
pce = obj("prepend cent", 2600, 720); line(ecen,0,pce); tojs(pce)
egrp = ui("umenu", 2750, 660, [X + 220, 78, 62, 17], 3, ["int", "", ""],
          items=["No group", ",", "Group A", ",", "Group B", ",", "Group C", ",", "Group D"], varname="e_grp", **f9)
pgr = obj("prepend group", 2750, 720); line(egrp,0,pgr); tojs(pgr)
egrv = ui("live.text", 2900, 660, [X + 286, 78, 74, 17], 2, ["", "float"], text="Reverse", texton="Reverse", mode=1,
          varname="e_grev", parameter_enable=0, fontsize=8.5)
pgv = obj("prepend grev", 2900, 720); line(egrv,0,pgv); tojs(pgv)
# the monitor: incoming events, newest on top, in the same form as the message window; a click copies a line
mon = ui("chooser", 2100, 780, [X, 98, EW, 54], 6, ["", "", "", "", "", ""], varname="mon", fontsize=9.0,
         bgcolor=[0.12, 0.12, 0.12, 1.0], stripecolor=[0.16, 0.16, 0.16, 1.0], textcolor=[0.86, 0.86, 0.86, 1.0])
pmon = obj("prepend mon", 2100, 810); line(mon,0,pmon); tojs(pmon)
st = comment("MIDI Mixer", 2300, 780, [X, 154, EW, 14], fontsize=9.0, fontface=1, varname="e_status")
for i2, (key, tgt) in enumerate([("status", st), ("tag", etag), ("nametext", ename), ("entry", eent), ("ck", eck),
        ("ind", eind), ("mon", mon), ("learnbtn", elrn), ("place", eplc), ("grp", egrp), ("grev", egrv),
        ("range", erng), ("from", efr), ("to", eto), ("type", etyp), ("cent", ecen), ("lolab", elo), ("hilab", ehi)]):
    fromjs(key, tgt, 1500 + (i2 % 6) * 150, 20 + (i2 // 6) * 40)
rj = obj("r ---mm_js", 1300, 980); line(rj, 0, js)


# ---------------------------------------------------------------- the buttons, right of the editor: Edit, +, Jump/Pickup
X = X + EW + 4
edb = ui("live.text", 1700, 400, [X, 2, 44, 15], 2, ["", "float"], text="Edit", texton="Edit", mode=1, fontsize=9.0,
         varname="b_edit", **param("Edit Mode", parameter_invisible=2))
ped = obj("prepend edit", 1700, 430); line(edb,0,ped); line(ped,0,js)
button("+", [X, 19, 44, 15], 1800, 400, "add", var="b_add")
pku = ui("live.text", 2300, 740, [X, 36, 44, 15], 2, ["", "float"], text="Jump", texton="Pickup", mode=1,
         fontsize=8.5, varname="b_pickup", **param("Knob Pickup"))
ppk = obj("prepend pickup", 2300, 770); line(pku, 0, ppk); line(ppk, 0, js)
# readout: the js writes its version here when it runs ("no script" = midi_mixer.js not found), and the last MIDI In
inf = comment("no script", 2400, 740, [X, 55, 46, 13], fontsize=8.0, varname="b_info", textcolor=[1.0, 0.68, 0.34, 1.0])
inm = comment("In: -", 2400, 770, [X, 68, 46, 13], fontsize=8.0, varname="b_midiin")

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

# the places of the editor parts and of the buttons (expanded), for the js: it parks the editor and moves the buttons
# beside the knobs when Edit is off
EDNAMES = ["e_tag", "e_name", "e_learn", "e_del", "e_ind", "e_place", "e_entry", "e_ck", "e_snap", "e_l1", "e_range",
           "e_l2", "e_from", "e_l3", "e_to", "e_type", "e_l4", "e_lo", "e_l5", "e_hi", "e_cent", "e_grp", "e_grev", "mon", "e_status",
           "b_edit", "b_add", "b_pickup", "b_info", "b_midiin", "b_snap", "b_onplay", "b_store"] + ["b_slot%d" % k for k in range(NP)]
byvar = {b["box"].get("varname"): b["box"] for b in boxes}
edm = msg("edrects " + " ".join("%s %g %g %g %g" % ((v,) + tuple(byvar[v]["presentation_rect"])) for v in EDNAMES), 500, 80)
line(tbb, 1, edm); line(edm, 0, js)

# js outlet 0: UI. Editor keys go to the editor window through send/receive.
r0keys = "status tag nametext entry ck ind range from to mon store editbtn tp storebtn gettime learnbtn place grp info midiin type lolab hilab cent grev".split()
r0 = obj("route " + " ".join(r0keys), 1700, 820, nout=len(r0keys) + 1)
line(js, 0, r0)
local = {"store": pt, "tp": thp, "storebtn": stb, "gettime": gst, "info": inf, "midiin": inm, "editbtn": edb}
for i, key in enumerate(r0keys):
    if key in local: line(r0, i, local[key])
    else: line(r0, i, obj("s ---mm_" + key, 1700 + i * 60, 860, nout=0))

DEVW = PX + 48
patcher = {"patcher": {"fileversion": 1,
  "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
  "classnamespace": "box", "rect": [60.0, 100.0, 1600.0, 1000.0], "openinpresentation": 1,
  "gridonopen": 1, "gridsize": [15.0, 15.0], "devicewidth": float(DEVW),
  "boxes": boxes, "lines": lines,
  "dependency_cache": [{"name": "midi_mixer.js", "bootpath": "", "patcherrelativepath": ".", "type": "TEXT", "implicit": 1}],
  "autosave": 0}}
body = (json.dumps(patcher, indent=1) + "\n").encode("latin1")
# container: 'ampf' + 'mmmm' (MIDI effect) + 'meta' + 'ptch' <little-endian size> <JSON>
hdr = b"ampf" + struct.pack("<I", 4) + b"mmmm" + b"meta" + struct.pack("<I", 4) + b"\x00" * 4 + b"ptch"
outp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "MIDI_Mixer.amxd")
open(outp, "wb").write(hdr + struct.pack("<I", len(body)) + body)
print(len(boxes), "boxes", len(lines), "lines, device width", DEVW, "->", outp)
