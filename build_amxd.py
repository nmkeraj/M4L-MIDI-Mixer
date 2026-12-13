import json, struct
orig = open('orig.amxd','rb').read()
hdr = orig[:orig.find(b'{')-4]          # ampf/meta/ptch header up to the size field
boxes, lines = [], []
n = [0]
def nid():
    n[0] += 1; return "obj-%d" % n[0]
def obj(text, x, y, nout=1, nin=1, **kw):
    i = nid()
    b = {"id": i, "maxclass": "newobj", "numinlets": nin, "numoutlets": nout,
         "outlettype": [""] * nout, "patching_rect": [x, y, 140, 22], "text": text}
    b.update(kw); boxes.append({"box": b}); return i
def ui(maxclass, x, y, pres, nout, outtype, **kw):
    i = nid()
    b = {"id": i, "maxclass": maxclass, "numinlets": 1, "numoutlets": nout, "outlettype": outtype,
         "patching_rect": [x, y, 120, 22], "presentation": 1, "presentation_rect": pres}
    b.update(kw); boxes.append({"box": b}); return i
def comment(text, x, y, pres, **kw):
    return ui("comment", x, y, pres, 0, [], text=text, **kw)
def param(name, ptype=2, **v):
    d = {"parameter_longname": name, "parameter_shortname": name, "parameter_type": ptype}
    if ptype == 2: d.update({"parameter_enum": ["off", "on"], "parameter_initial_enable": 1, "parameter_initial": [0]})
    d.update(v)
    return {"parameter_enable": 1, "saved_attribute_attributes": {"valueof": d}}
def line(s, so, t, ti=0): lines.append({"patchline": {"source": [s, so], "destination": [t, ti]}})

js = obj("js sysex_engine.js", 20, 420, nout=3)
# MIDI
mi = obj("midiin", 20, 20, nout=1, outlettype=["int"]); pr = obj("prepend rx", 20, 50); line(mi,0,pr); line(pr,0,js)
si = obj("sysexin", 180, 20, nout=1, outlettype=["int"]); ps = obj("prepend sx", 180, 50); line(si,0,ps); line(ps,0,js)
mo = obj("midiout", 300, 480, nout=0); line(js,2,mo)
td = obj("live.thisdevice", 340, 20, nout=3); ini = obj("init", 340, 50); boxes[-1]["box"].update(maxclass="message",numinlets=2); line(td,0,ini); line(ini,0,js)

# buttons: label, x, message (or callable)
def button(label, px, msg_or_target, x):
    b = ui("live.text", x, 120, [px, 4, 52, 22], 2, ["", "float"], text=label, texton=label, mode=0, **param(label))
    rb = obj("route bang", x, 150, nout=2); i_ = obj("i", x, 175); sel = obj("sel 1", x, 200, nout=2)
    line(b,0,rb); line(rb,1,i_); line(i_,0,sel)
    m = obj(msg_or_target, x, 230); boxes[-1]["box"].update(maxclass="message", numinlets=2)
    line(rb,0,m); line(sel,0,m)
    return m
for k,(lab,msg) in enumerate([("Load",None),("Send","sendreq"),("Save","savereq"),("Data","data"),("Clear","clear"),("Test","test")]):
    x = 20 + k*150; px = 8 + k*58
    if msg:
        m = button(lab, px, msg, x); line(m,0,js)
    else:
        m = button(lab, px, "bang", x)
        od = obj("opendialog", x, 260); pl = obj("prepend load", x, 290)
        line(m,0,od); line(od,0,pl); line(pl,0,js)

# row 2: cache info + pause
info = comment("Cache: empty", 330, 330, [8, 31, 250, 18], fontface=1, fontsize=12.0)
comment("Pause ms", 180, 330, [272, 32, 56, 18])
nb = ui("live.numbox", 180, 360, [328, 30, 70, 20], 2, ["", "float"],
        **param("Msg pause ms", 1, parameter_mmin=0, parameter_mmax=5000, parameter_unitstyle=0,
                parameter_initial_enable=1, parameter_initial=[100]))
pmp = obj("prepend mpause", 180, 390); line(nb,0,pmp); line(pmp,0,js)

# request box
comment("Request to synth, hex (Enter to send):", 480, 330, [8, 54, 390, 16])
te = ui("textedit", 480, 360, [8, 70, 390, 24], 4, ["", "int", "", ""])
rt = obj("route text", 480, 390, nout=2); ph = obj("prepend hex", 480, 420)
line(te,0,rt); line(rt,0,ph); line(ph,0,js)

# status + last message
st = comment("SysEx v6", 640, 520, [8, 98, 390, 20], fontsize=11.5, fontface=1)
last = comment("-", 640, 560, [8, 119, 390, 48], fontsize=11.0)

# UI router from js
r = obj("route status text dialog info last", 20, 480, nout=6)
line(js,0,r)
for k,tgt in enumerate([st, te, None, info, last]):
    if tgt is None: continue
    ps_ = obj("prepend set", 20 + k*150, 520); line(r,k,ps_); line(ps_,0,tgt)
sd = obj("savedialog", 320, 520); psv = obj("prepend save", 320, 550); line(r,2,sd); line(sd,0,psv); line(psv,0,js)

# Data window: floating subpatcher; data goes in by name ([s ---hexview] -> [r ---hexview])
W = 44 + 16*30 + 300 + 18
def sb(i, text, x, y, nin=1, nout=1, cls="newobj"):
    return {"box": {"id": i, "maxclass": cls, "numinlets": nin, "numoutlets": nout,
            "outlettype": [""] * nout, "patching_rect": [x, y, 200, 22], "text": text}}
sub_boxes = [
    {"box": {"id": "s-0", "maxclass": "inlet", "index": 1, "comment": "", "numinlets": 0, "numoutlets": 1,
             "outlettype": [""], "patching_rect": [900, 20, 30, 30]}},
    sb("s-1", "r ---hexview", 900, 60),
    sb("s-17", "deferlow", 0, 580),
    sb("s-16", "s ---hexedit", 0, 610, nout=0),
    {"box": {"id": "s-2", "maxclass": "jit.cellblock", "varname": "grid", "numinlets": 2, "numoutlets": 4,
             "outlettype": ["list", "", "", ""],
             "patching_rect": [0, 0, W, 540], "presentation": 1, "presentation_rect": [0, 0, W, 540],
             "cols": 18, "rows": 1, "colwidth": 30, "rowheight": 18, "vscroll": 1, "hscroll": 1,
             "fontname": "Consolas", "fontsize": 11.0}},
    # follow the window size: poll it, and resize the grid when it changes
    sb("s-3", "loadmess 1", 900, 120, nin=1),
    sb("s-4", "qmetro 500", 900, 150, nin=2),
    sb("s-5", "window getsize", 900, 180, nin=2, cls="message"),
    sb("s-6", "thispatcher", 900, 210, nin=1, nout=2),
    sb("s-7", "route window", 900, 240, nout=2),
    sb("s-8", "route size", 900, 270, nout=2),
    sb("s-9", "t l l", 900, 300, nout=2),
    sb("s-10", "expr $i3 - $i1", 900, 330),
    sb("s-11", "expr $i4 - $i2", 1120, 330),
    sb("s-12", "pack 0 0", 900, 360, nin=2),
    sb("s-13", "zl change", 900, 390, nin=2, nout=2),
    sb("s-14", "prepend script sendbox grid presentation_rect 0 0", 900, 420),
    sb("s-15", "prepend script sendbox grid patching_rect 0 0", 1120, 420),
]
def sl(a, ao, b, bi=0): return {"patchline": {"source": [a, ao], "destination": [b, bi]}}
sub_lines = [sl("s-2",0,"s-17"), sl("s-17",0,"s-16"), sl("s-1",0,"s-2"), sl("s-3",0,"s-4"), sl("s-4",0,"s-5"), sl("s-5",0,"s-6"),
    sl("s-6",0,"s-7"), sl("s-7",0,"s-8"), sl("s-8",0,"s-9"), sl("s-9",1,"s-11"), sl("s-9",0,"s-10"),
    sl("s-11",0,"s-12",1), sl("s-10",0,"s-12",0), sl("s-12",0,"s-13"), sl("s-13",0,"s-14"), sl("s-13",0,"s-15"),
    sl("s-14",0,"s-6"), sl("s-15",0,"s-6")]
sub = {"fileversion": 1, "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
  "classnamespace": "box", "rect": [120.0, 120.0, W + 10, 560.0], "openinpresentation": 1,
  "toolbarvisible": 0, "statusbarvisible": 0, "title": "SysEx Data",
  "boxes": sub_boxes, "lines": sub_lines}
re_ = obj("r ---hexedit", 400, 600); pe = obj("prepend edit", 400, 630); line(re_,0,pe); line(pe,0,js)
hv = obj("p hexview", 20, 640, nout=0, nin=1); boxes[-1]["box"]["patcher"] = sub
ro = obj("route open", 20, 600, nout=2); line(js,1,ro)
sh = obj("s ---hexview", 20, 670, nout=0); line(ro,1,sh)
om = obj("open", 200, 600); boxes[-1]["box"].update(maxclass="message", numinlets=2)
pc = obj("pcontrol", 200, 630); line(ro,0,om); line(om,0,pc); line(pc,0,hv)

patcher = {"patcher": {"fileversion": 1,
  "appversion": {"major": 8, "minor": 6, "revision": 0, "architecture": "x64", "modernui": 1},
  "classnamespace": "box", "rect": [60.0, 100.0, 1300.0, 900.0], "openinpresentation": 1,
  "gridonopen": 1, "gridsize": [15.0, 15.0], "devicewidth": 406.0,
  "boxes": boxes, "lines": lines,
  "dependency_cache": [{"name": "sysex_engine.js", "bootpath": "", "patcherrelativepath": ".", "type": "TEXT", "implicit": 1}],
  "autosave": 0}}
body = (json.dumps(patcher, indent=1) + "\n").encode("latin1")
open('out/SysEx_Record_Send.amxd','wb').write(hdr + struct.pack('<I', len(body)) + body)
print(len(boxes), "boxes", len(lines), "lines")
