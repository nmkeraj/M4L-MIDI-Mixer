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

N = 24                                        # 0-7 encoders, 8-15 faders, 16-23 switches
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

# ---------------------------------------------------------------- 8 switches (a column next to the strips)
# toggle (From != To) or one-shot button (From = To); js sets the text and the mode
SWX = 8 * SW + 8
for k in range(8):
    ci = 16 + k; px = 20 + k * 110
    ctrl_ids[ci] = ui("live.text", px, 380, [SWX, 2 + k * 20, 66, 18], 2, ["", "float"],
                      text="Switch %d" % (k+1), texton="Switch %d" % (k+1), mode=1, fontsize=9.0,
                      **param("Switch %d" % (k+1)))
    rb = obj("route bang", px, 410, nout=2); one = msg("1", px, 435)
    pp = obj("prepend p %d" % ci, px, 460)
    line(ctrl_ids[ci], 0, rb); line(rb, 0, one); line(one, 0, pp); line(rb, 1, pp); line(pp, 0, js)

# js outlet 3: move a control (synth sent a matching message)
rc = obj("route " + " ".join(str(i) for i in range(N)), 20, 760, nout=N+1)
line(js, 3, rc)
for ci in range(N): line(rc, ci, ctrl_ids[ci])

# js outlet 1: strip labels
NP = 8                                        # preset slots
keys = ["n%d" % i for i in range(16)] + ["v%d" % i for i in range(16)] + ["t%d" % i for i in range(16, N)] + ["s%d" % k for k in range(NP)]
slot_out = {}
rl = obj("route " + " ".join(keys), 20, 820, nout=len(keys)+1)
line(js, 1, rl)
for k_, key in enumerate(keys):
    ci = int(key[1:])
    if key[0] == "s": slot_out[ci] = k_; continue                    # preset slots: connected below
    if key[0] == "t": line(rl, k_, ctrl_ids[ci]); continue          # "text ...", "texton ...", "mode 0/1"
    tgt = name_ids[ci] if key[0] == "n" else val_ids[ci]
    ps_ = obj("prepend set", 20 + k_ * 50, 850); line(rl, k_, ps_); line(ps_, 0, tgt)

# ---------------------------------------------------------------- editor (right side)
X = SWX + 66 + 10
menu = ui("umenu", 900, 400, [X, 2, 108, 20], 3, ["int", "", ""], items=["E1", "Enc", "1"])
comment("ID", 900, 470, [X + 110, 4, 16, 16])
nid_ = ui("number", 900, 500, [X + 126, 2, 28, 20], 2, ["", "bang"], minimum=0, maximum=127, format=1)   # hex
pid = obj("prepend devid", 900, 530); line(nid_,0,pid); line(pid,0,js)
psel = obj("prepend select", 900, 430); line(menu, 0, psel); line(psel, 0, js)

def button(label, px, pw, message, x):
    b = ui("live.text", x, 400, [px, 2, pw, 20], 2, ["", "float"], text=label, texton=label, mode=0,
           **param(label, parameter_invisible=2))
    rb = obj("route bang", x, 430, nout=2); i_ = obj("i", x, 455); sel = obj("sel 1", x, 480, nout=2)
    line(b,0,rb); line(rb,1,i_); line(i_,0,sel)
    m = msg(message, x, 510); line(rb,0,m); line(sel,0,m); line(m,0,js)
button("Learn", X + 158, 44, "learn", 1060)
button("Send", X + 204, 38, "sendsel", 1200)
button("Snap", X + 244, 38, "snap", 1340)

# On Play: send the mix each time Live starts playing from the start (live.observer is_playing + current_song_time)
onp = ui("live.text", 1480, 400, [X + 284, 2, 46, 20], 2, ["", "float"], text="On Play", texton="On Play", mode=1,
         fontsize=9.0, **param("Snap On Play"))
pas = obj("prepend autosnap", 1480, 430); line(onp,0,pas); line(pas,0,js)
mpath = msg("path live_set", 1620, 400); lpath = obj("live.path", 1620, 430, nout=3)
lobs = obj("live.observer @property is_playing", 1620, 470, nin=2, nout=2)
lobj = obj("live.object", 1800, 470, nin=2, nout=1)
pplay = obj("prepend playing", 1620, 500); rst = obj("route current_song_time", 1800, 500, nout=2)
pst = obj("prepend songtime", 1800, 530); gst = msg("get current_song_time", 1800, 440)
line(td,0,mpath); line(mpath,0,lpath); line(lpath,0,lobs,1); line(lpath,0,lobj,1)
line(lobs,0,pplay); line(pplay,0,js); line(gst,0,lobj); line(lobj,0,rst); line(rst,0,pst); line(pst,0,js)

comment("Name", 900, 560, [X, 27, 32, 16])
nte = ui("textedit", 900, 590, [X + 32, 25, 86, 20], 4, ["", "int", "", ""], outputmode=1, lines=1)
comment("Ch", 980, 560, [X + 122, 27, 18, 16])
nch = ui("number", 980, 590, [X + 140, 25, 30, 20], 2, ["", "bang"], minimum=0, maximum=16)
pch = obj("prepend chan", 980, 620); line(nch,0,pch); line(pch,0,js)
rtn = obj("route text", 900, 620, nout=2); pn = obj("prepend name", 900, 650)
line(nte,0,rtn); line(rtn,0,pn); line(pn,0,js)
comment("From", 1060, 560, [X + 174, 27, 30, 16])
nmin = ui("number", 1060, 590, [X + 204, 25, 44, 20], 2, ["", "bang"])
pmin = obj("prepend min", 1060, 620); line(nmin,0,pmin); line(pmin,0,js)
comment("To", 1200, 560, [X + 252, 27, 18, 16])
nmax = ui("number", 1200, 590, [X + 270, 25, 60, 20], 2, ["", "bang"])
pmax = obj("prepend max", 1200, 620); line(nmax,0,pmax); line(pmax,0,js)

comment("Message (SysEx, CC, program...) - Enter to apply:", 1340, 560, [X, 48, 330, 16])
tte = ui("textedit", 1340, 590, [X, 64, 330, 36], 4, ["", "int", "", ""], outputmode=1, fontsize=11.0)
rtt = obj("route text", 1340, 620, nout=2); pt_ = obj("prepend tpl", 1340, 650)
line(tte,0,rtt); line(rtt,0,pt_); line(pt_,0,js)
comment("xx value | vh vl 14-bit | nh nl nibbles | ChckSm checksum | ID box | bit = switches add their To | B0 07 xx = CC | Ch 0 = as typed",
        1500, 560, [X, 101, 330, 27], fontsize=9.0)

st = comment("MIDI Mixer", 900, 700, [X, 127, 330, 18], fontface=1, fontsize=10.5)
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
# ---------------------------------------------------------------- presets: Store + 8 slots (a column on the right)
PX = X + 338
stb = ui("live.text", 1900, 400, [PX, 2, 44, 18], 2, ["", "float"], text="Store", texton="Store", mode=1, fontsize=9.0,
         **param("Preset Store", parameter_invisible=2))
pstm = obj("prepend storemode", 1900, 430); line(stb,0,pstm); line(pstm,0,js)
for k in range(NP):
    sb_ = ui("live.text", 1900 + k * 90, 480, [PX, 22 + k * 18, 44, 16], 2, ["", "float"],
             text=str(k+1), texton=str(k+1), mode=1, fontsize=9.0, **param("Preset %d" % (k+1)))
    psl = obj("prepend slot %d" % k, 1900 + k * 90, 510); line(sb_,0,psl); line(psl,0,js)
    line(rl, slot_out[k], sb_)                                     # "text ...", "texton ...", "set 0/1"

# ---------------------------------------------------------------- Import a Cubase map + Page menu (a column on the right)
IX = PX + 50
imb = ui("live.text", 2700, 400, [IX, 2, 100, 18], 2, ["", "float"], text="Import map", texton="Import map", mode=0,
         fontsize=9.0, **param("Import Map", parameter_invisible=2))
irb = obj("route bang", 2700, 430, nout=2); iod = obj("opendialog", 2700, 460, nout=2)
ipl = obj("prepend loadmap", 2700, 490); line(imb,0,irb); line(irb,0,iod); line(iod,0,ipl); line(ipl,0,js)
comment("Page", 2850, 400, [IX, 24, 30, 16], fontsize=9.0)
pgm = ui("umenu", 2850, 430, [IX, 40, 100, 20], 3, ["int", "", ""], items=["(no map)"], fontsize=9.0)
ppg = obj("prepend page", 2850, 460); line(pgm,0,ppg); line(ppg,0,js)
mapn = comment("Import a Cubase .mix map", 2850, 490, [IX, 62, 100, 28], fontsize=9.0)

# ---------------------------------------------------------------- master group of the selected control (Cubase "Master")
comment("Master group (sel.)", 3000, 400, [IX, 90, 100, 16], fontsize=9.0)
comment("Grp", 3000, 430, [IX, 110, 22, 16], fontsize=9.0)
ngrp = ui("number", 3000, 460, [IX + 22, 108, 32, 18], 2, ["", "bang"], minimum=0, maximum=127, fontsize=9.0)
pgrp = obj("prepend group", 3000, 490); line(ngrp,0,pgrp); line(pgrp,0,js)
grv = ui("live.text", 3150, 430, [IX + 58, 108, 42, 18], 2, ["", "float"], text="Rev", texton="Rev", mode=1, fontsize=9.0,
         **param("Group Reverse", parameter_invisible=2))
pgrv = obj("prepend grprev", 3150, 460); line(grv,0,pgrv); line(pgrv,0,js)
mmu = ui("umenu", 3300, 430, [IX, 130, 100, 20], 3, ["int", "", ""], items=["No", "master", ",", "Link", "master", ",", "Prop", "master"], fontsize=9.0)
pmm = obj("prepend mastermode", 3300, 460); line(mmu,0,pmm); line(pmm,0,js)

r = obj("route status tpltext nametext menu min max last store ch id gettime storebtn pages mapname grp mmode grev", 900, 800, nout=18)
line(js, 0, r)
p1 = obj("prepend set", 900, 830); line(r,0,p1); line(p1,0,st)
line(r,1,tte); line(r,2,nte); line(r,3,menu); line(r,4,nmin); line(r,5,nmax)
p6 = obj("prepend set", 1100, 830); line(r,6,p6); line(p6,0,last)
line(r,7,pt); line(r,8,nch); line(r,9,nid_); line(r,10,gst); line(r,11,stb); line(r,12,pgm)
pmn = obj("prepend set", 2850, 830); line(r,13,pmn); line(pmn,0,mapn)
line(r,14,ngrp); line(r,15,mmu); line(r,16,grv)

DEVW = IX + 104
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
