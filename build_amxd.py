# build_amxd.py - generates SysEx_MIDI_Mixer.amxd (Max for Live MIDI effect)
# Same approach as SysEx Record Send 2.0.0: the patch is JSON written into the ampf/meta/ptch container,
# all logic lives in sysex_mixer.js.   Run:  python build_amxd.py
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

N = 16
js = obj("js sysex_mixer.js", 20, 700, nout=4)

# ---------------------------------------------------------------- MIDI in / out, startup
mi = obj("midiin", 20, 20, outlettype=["int"]); pr = obj("prepend rx", 20, 50); line(mi,0,pr); line(pr,0,js)
si = obj("sysexin", 180, 20, outlettype=["int"]); ps = obj("prepend sx", 180, 50); line(si,0,ps); line(ps,0,js)
mo = obj("midiout", 20, 780, nout=0); line(js,2,mo)
td = obj("live.thisdevice", 340, 20, nout=3); ini = msg("init", 340, 50); line(td,0,ini); line(ini,0,js)

# mixer settings are stored in the Live set by a hidden parameter-enabled [pattr] (blob)
pt = obj("pattr mixstate", 500, 20, nout=3,
         **param("Mixer State", 3, parameter_invisible=1, parameter_initial_enable=0))
prs = obj("prepend restore", 500, 50); line(pt,0,prs); line(prs,0,js)

# ---------------------------------------------------------------- strips: 8 encoders + 8 faders
SW = 52                                       # strip width
lab = dict(fontsize=9.0, textjustification=1)
ctrl_ids, name_ids, val_ids = [None]*N, [None]*N, [None]*N
for k in range(8):
    x = 4 + k * SW
    for row, ci in ((0, k), (1, 8 + k)):
        px = 20 + ci * 90
        if row == 0:
            name_ids[ci] = comment("Enc %d" % (k+1), px, 120, [x, 0, SW-2, 13], **lab)
            ctrl_ids[ci] = ui("live.dial", px, 150, [x + 6, 13, 38, 30], 2, ["", "float"],
                              showname=0, shownumber=0,
                              **param("Enc %d" % (k+1), 0, parameter_mmin=0.0, parameter_mmax=1.0,
                                      parameter_initial_enable=1, parameter_initial=[0.0], parameter_unitstyle=1))
            val_ids[ci] = comment("-", px, 180, [x, 43, SW-2, 13], **lab)
        else:
            name_ids[ci] = comment("Fader %d" % (k+1), px, 240, [x, 57, SW-2, 13], **lab)
            ctrl_ids[ci] = ui("live.slider", px, 270, [x + 16, 70, 18, 80], 2, ["", "float"],
                              showname=0, shownumber=0,
                              **param("Fader %d" % (k+1), 0, parameter_mmin=0.0, parameter_mmax=1.0,
                                      parameter_initial_enable=1, parameter_initial=[0.0], parameter_unitstyle=1))
            val_ids[ci] = comment("-", px, 300, [x, 151, SW-2, 14], **lab)
        pp = obj("prepend p %d" % ci, px, 330 if row else 210); line(ctrl_ids[ci], 0, pp); line(pp, 0, js)

# js outlet 3: move a control (synth sent a matching message)
rc = obj("route " + " ".join(str(i) for i in range(N)), 20, 760, nout=N+1)
line(js, 3, rc)
for ci in range(N): line(rc, ci, ctrl_ids[ci])

# js outlet 1: strip labels
keys = ["n%d" % i for i in range(N)] + ["v%d" % i for i in range(N)]
rl = obj("route " + " ".join(keys), 20, 820, nout=len(keys)+1)
line(js, 1, rl)
for k_, key in enumerate(keys):
    ci = int(key[1:]); tgt = name_ids[ci] if key[0] == "n" else val_ids[ci]
    ps_ = obj("prepend set", 20 + k_ * 50, 850); line(rl, k_, ps_); line(ps_, 0, tgt)

# ---------------------------------------------------------------- editor (right side)
X = 8 * SW + 14
menu = ui("umenu", 900, 400, [X, 2, 150, 20], 3, ["int", "", ""], items=["E1", "Enc", "1"])
psel = obj("prepend select", 900, 430); line(menu, 0, psel); line(psel, 0, js)

def button(label, px, pw, message, x):
    b = ui("live.text", x, 400, [px, 2, pw, 20], 2, ["", "float"], text=label, texton=label, mode=0,
           **param(label, parameter_invisible=2))
    rb = obj("route bang", x, 430, nout=2); i_ = obj("i", x, 455); sel = obj("sel 1", x, 480, nout=2)
    line(b,0,rb); line(rb,1,i_); line(i_,0,sel)
    m = msg(message, x, 510); line(rb,0,m); line(sel,0,m); line(m,0,js)
button("Learn", X + 156, 52, "learn", 1060)
button("Send", X + 212, 52, "sendsel", 1200)
button("Snap", X + 268, 62, "snap", 1340)

comment("Name", 900, 560, [X, 27, 36, 16])
nte = ui("textedit", 900, 590, [X + 36, 25, 114, 20], 4, ["", "int", "", ""], outputmode=1, lines=1)
rtn = obj("route text", 900, 620, nout=2); pn = obj("prepend name", 900, 650)
line(nte,0,rtn); line(rtn,0,pn); line(pn,0,js)
comment("From", 1060, 560, [X + 156, 27, 30, 16])
nmin = ui("number", 1060, 590, [X + 186, 25, 48, 20], 2, ["", "bang"], minimum=-8192, maximum=16383)
pmin = obj("prepend min", 1060, 620); line(nmin,0,pmin); line(pmin,0,js)
comment("To", 1200, 560, [X + 240, 27, 20, 16])
nmax = ui("number", 1200, 590, [X + 262, 25, 68, 20], 2, ["", "bang"], minimum=-8192, maximum=16383)
pmax = obj("prepend max", 1200, 620); line(nmax,0,pmax); line(pmax,0,js)

comment("SysEx for this control (Enter to apply):", 1340, 560, [X, 48, 330, 16])
tte = ui("textedit", 1340, 590, [X, 64, 330, 36], 4, ["", "int", "", ""], outputmode=1, fontsize=11.0)
rtt = obj("route text", 1340, 620, nout=2); pt_ = obj("prepend tpl", 1340, 650)
line(tte,0,rtt); line(rtt,0,pt_); line(pt_,0,js)
comment("xx value | vh vl 14-bit hi lo | nh nl nibbles | ChckSm Roland checksum ( [ = checksum start )",
        1500, 560, [X, 101, 330, 27], fontsize=9.0)

st = comment("SysEx Mixer", 900, 700, [X, 127, 330, 18], fontface=1, fontsize=10.5)
last = comment("-", 1100, 700, [X, 148, 202, 18], fontsize=9.0)
mid = ui("live.text", 1450, 730, [X + 204, 148, 60, 18], 2, ["", "float"], text="MIDI In", texton="MIDI In", mode=1,
         **param("MIDI In", parameter_initial=[1]))
pmi = obj("prepend midiin", 1450, 760); line(mid,0,pmi); line(pmi,0,js)
comment("ms", 1300, 700, [X + 312, 149, 20, 16], fontsize=9.0)
rate = ui("live.numbox", 1300, 730, [X + 268, 148, 42, 18], 2, ["", "float"],
          **param("Rate ms", 1, parameter_mmin=0, parameter_mmax=500, parameter_unitstyle=0,
                  parameter_initial_enable=1, parameter_initial=[20]))
prt = obj("prepend setrate", 1300, 760); line(rate,0,prt); line(prt,0,js)

# js outlet 0: UI router
r = obj("route status tpltext nametext menu min max last store", 900, 800, nout=9)
line(js, 0, r)
p1 = obj("prepend set", 900, 830); line(r,0,p1); line(p1,0,st)
line(r,1,tte); line(r,2,nte); line(r,3,menu); line(r,4,nmin); line(r,5,nmax)
p6 = obj("prepend set", 1100, 830); line(r,6,p6); line(p6,0,last)
line(r,7,pt)

DEVW = X + 336
patcher = {"patcher": {"fileversion": 1,
  "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
  "classnamespace": "box", "rect": [60.0, 100.0, 1600.0, 900.0], "openinpresentation": 1,
  "gridonopen": 1, "gridsize": [15.0, 15.0], "devicewidth": float(DEVW),
  "boxes": boxes, "lines": lines,
  "dependency_cache": [{"name": "sysex_mixer.js", "bootpath": "", "patcherrelativepath": ".", "type": "TEXT", "implicit": 1}],
  "autosave": 0}}
body = (json.dumps(patcher, indent=1) + "\n").encode("latin1")
# container: 'ampf' + 'mmmm' (MIDI effect) + 'meta' + 'ptch' <little-endian size> <JSON>
hdr = b"ampf" + struct.pack("<I", 4) + b"mmmm" + b"meta" + struct.pack("<I", 4) + b"\x00" * 4 + b"ptch"
outp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "SysEx_MIDI_Mixer.amxd")
open(outp, "wb").write(hdr + struct.pack("<I", len(body)) + body)
print(len(boxes), "boxes", len(lines), "lines, device width", DEVW, "->", outp)
