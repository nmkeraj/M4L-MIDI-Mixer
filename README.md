# SysEx Macro Mixer 2.9.1 (Max for Live)

A macro panel for hardware synths, like a Live Rack's macro knobs. Each knob sends its own message (SysEx, CC, pitch bend, program change, aftertouch, NRPN/RPN) when it moves, by hand or by Live automation. Notes are not used.

Files: `SysEx_Macro_Mixer.amxd`, `sysex_macro.js` (keep them in the same folder), `build_macro.py` (regenerates the .amxd).

## If nothing happens

Under **+** and **Jump/Pickup** on the device are two small lines:

| Line | Shows | If not |
|---|---|---|
| top (orange) | `v2.9.1`: the script is running | `no script`: Live can't find `sysex_macro.js`. Put it in the **same folder** as `SysEx_Macro_Mixer.amxd` and load the device again (delete it from the track, then drag it in again) |
| bottom | `In: CC7 100`, `In: Note`, `In: SysEx` …: the last MIDI message that reached the device | `In: -`: no MIDI reaches the device. See below |

For MIDI to reach a MIDI effect in Live:

1. The device is on a **MIDI track**.
2. The track's **MIDI From** is your synth or keyboard port (or All Ins), all channels.
3. The track is **armed**, or **Monitor** is set to **In**. With Monitor on Auto and the track not armed, Live sends the device nothing.
4. In Live's **Settings → Link, Tempo & MIDI**, the port's **Input** has **Track** turned on.

Double-click a knob's **name** (the button above the dial) for the message editor, and the **value** under the dial for its Range. The dial itself can't take double-clicks, and its right-click is Live's own menu (automation, MIDI map).

## Knobs

- 8 knobs to start with, up to 16. **+** adds a knob. **Delete** (in the editor) removes the knob being edited. The device has 2 rows of 8 places; put each knob where you want it with **Place** in the editor.
- The knobs are Live parameters **Knob 1–16**: automate them, map them, use them in clip envelopes. A deleted knob keeps its number; **+** brings the lowest free one back, empty. The knob's name is also shown in Live's automation chooser.
- The value under each knob is the value sent, in decimal.
- The device is narrow: the knobs, then **+** and **Jump/Pickup**, then Snap, On Play, Store and the preset slots. **Double-click a knob's name** to open its editor in a floating window, as EQ Eight opens its large window. Close the window when you're done.

## Snap, On Play and presets

The column on the right:

| Part | What it does |
|---|---|
| Snap | Sends every knob's message, one every 20 ms, so the synth matches the knobs (e.g. after loading the set or switching the synth on). Press again to stop |
| On Play | When on, a Snap happens each time Live starts playing from the start of the song (song position under half a beat), so the synth is set up when the song begins. Starting in the middle of the song sends nothing. This is what the Cubase manual did with setup SysEx in a count-in bar. Saved with the set, and a Live parameter (**Snap On Play**) |
| Store, 1–8 | Preset slots. **Store**, then a slot, keeps the value of every knob there (a stored slot shows `*`). Clicking a slot recalls it: the knobs move, then the values are sent one every 20 ms, each knob once. The last recalled slot stays lit |

- Presets keep values, not messages: editing a knob's message keeps its stored values. A deleted knob is skipped.
- The slots are Live parameters (**Preset 1–8**), so a recall can be automated. With automation arm on, Live records the knob moves of a recall.
- Moving the knobs when the set loads sends nothing: press **Snap**, or turn on **On Play**.
- Presets are saved with the Live set.

## The editor window

Double-click a knob's name to open the editor for that knob. With the window open, double-click another knob's name to switch to it. The window shows:

| Part | What it does |
|---|---|
| K2, name | The selected knob and its name |
| Learn | Learn the selected knob's message from the synth. See *Learn* |
| HEX / DEC | Shows how the message is read: **HEX SysEx**, or **DEC CC**, **DEC Pitch bend** … It follows what you type, so there is no switch to set |
| Message window | The message. Type or paste it, then press **Enter** |
| Ck | Roland checksum on/off (SysEx only). On: `Ck` appears before F7 in the message and the checksum is worked out there. Off: `Ck` is taken out |
| Snap | The same as the device's Snap: sends every knob's message, paced, so the synth matches the knobs. Handy while editing |
| Group | **-** (none) or **A–D**. See *Groups* |
| Place | Where the knob sits on the device: **R1 C1** … **R2 C8** (row, column). Gaps are fine. A knob already in that place swaps with it |
| Monitor | What arrives at MIDI In, newest on top (notes are not shown). Click a line to copy it into the message window |
| Status line | What just happened (errors, Learn, presets, Jump/Pickup) |

### Groups

Knobs in the same group (A, B, C or D) move together: move one and the others go to the same place in **their own** range, from From (0 %) to To (100 %).

| K1 `CC 1 74 x`, 0..127 | K2 Korg `xl xh`, −99..+99 | K3 `PB 1 x`, ±8192 | K4 `CC 1 7 x`, 100..0 |
|---|---|---|---|
| 0 % → 0 | −99 | −8192 | 100 |
| 50 % → 64 | 0 | 0 | 50 |
| 100 % → 127 | +99 | +8191 | 0 |

- The value under a grouped knob starts with its group letter (`A  64`).
- **Reverse** (next to Group in the editor): this knob moves the opposite way to the rest of its group (the others at 20 %, it goes to 80 %), like Cubase's Master Reverse.
- Any knob of the group can lead, by hand or by automation. Automate only one knob of a group, or they fight. With automation arm on, Live may also record the knobs that follow.
- Messages from the synth (Follow), preset recalls and Snap move only their own knob.

### Messages

**SysEx is hex** and starts with `F0`. Write `xx` (lowercase is fine) where the value goes:

```
F0 41 10 16 12 04 00 00 25 xx F7          press Ck on: it becomes ... 25 xx Ck F7
                                          and sends F0 41 10 16 12 04 00 00 25 40 17 F7 at 64
F0 42 30 19 41 00 00 xl xh F7             14-bit value, low 7 bits first (xh xl = high first)
F0 43 10 01 22 nh nl F7                   value as two nibbles
```

You can also type `Ck` yourself (anywhere, case doesn't matter): the Ck switch then turns on. While Ck is on, a message typed without `Ck` gets it before F7.

**Everything else is decimal** and starts with a word:

| Message | Meaning | Range when you type it |
|---|---|---|
| `CC 1 7 x` | Control change, channel 1, controller 7 | 0 … 127 |
| `PB 1 x` | Pitch bend, channel 1 | −8192 … +8191 (centre 0); with 0 … 16383 the raw value is sent |
| `PC 1 x` | Program change | 0 … 127 |
| `AT 1 x` | Channel aftertouch | 0 … 127 |
| `PAT 1 60 x` | Poly aftertouch, key 60 | 0 … 127 |
| `NRPN 1 1234 x` | NRPN parameter 1234 (0–16383), sent as CC 99, 98, 6 (and 38 when the range goes over 127) | 0 … 16383 |
| `RPN 1 0 x` | RPN 0 (bend range) | 0 … 16383 |

Channels are 1–16. `x` can also stand in another field, e.g. `CC 1 x 127` sweeps the controller number.

Mistakes are named in the status line, e.g. "'qq' is not a hex byte", "SysEx must end with F7", "notes are not supported". Hex channel messages (`B0 07 xx`) get a hint to type `CC 1 7 x`.

### Learn

1. Open the knob's editor (double-click its name) and press **Learn** (it lights).
2. Move the knob on the synth slowly through its whole range.
3. Press **Learn** again, or stop for 2 seconds.

The knob gets the message, its range (what the synth sent, lowest to highest) and the synth's last position:

| The synth sends | Learn writes |
|---|---|
| Roland SysEx | `F0 41 10 16 12 04 00 00 25 xx Ck F7`, Ck on (when every message has a correct checksum) |
| SysEx with a 14-bit value | `… xl xh F7` or `… xh xl F7` (the byte that changes most is the low part). Values that jump from 7F 7F to 00 00 are read as negatives (Korg −99 … +99) |
| SysEx with nibbles | `… nh nl F7` |
| CC | `CC 1 74 x` |
| Pitch bend | `PB 1 x`, range −8192 … +8191 |
| Program, aftertouch, poly aftertouch | `PC 1 x`, `AT 1 x`, `PAT 1 60 x` |
| NRPN / RPN (CC 99/98 or 101/100, then 6 and 38) | `NRPN 1 1234 x` |

- Notes are ignored, so you can play while learning.
- Nothing is sent to the synth while learning. Follow is off until Learn ends.
- If several bytes change, the one that changes most becomes `xx` and the status line says to check the message.
- "Nothing arrived": check MIDI From and arm the track (or set Monitor to In). "Only one value": move the synth's knob further.
- Switching the editor to another knob cancels Learn.

### Copy from the monitor

Click a monitor line in the editor window to copy it into the selected knob's message:

- CC, pitch bend, program, aftertouch: the value becomes `x` (e.g. `CC 1 74 87` → `CC 1 74 x`).
- Roland SysEx with a correct checksum: the checksum byte becomes `Ck` (Ck switch on), and the last data byte becomes `xx`. Check that this is the value byte.
- Other SysEx: copied as it is. Replace the value byte with `xx`.

You can also copy and paste text with the system keys (Ctrl+C / Ctrl+V) in the message window. See *Not yet tested in Live*.

### The Range window

Double-click the **value under a knob** to open a small window for that knob. It floats, so you can leave it open and double-click other values to switch knobs.

| Part | What it does |
|---|---|
| Range, From, To | The values the knob runs through: a suggestion from the menu (below), or any From and To, also reversed |
| Type | **Knob**, **Fader** (vertical) or **Switch** (two states: off sends From, on sends To). The Live parameter stays **Knob k** whatever the type, so automation and MIDI mappings are kept |
| Centered | Shows the value around 0 (0..127 is shown as −64..+63) but sends the same values as before. Unlike the −64..+63 range, which changes what is sent |
| Low, High | Short texts at the ends: beside a fader (High at the top, Low at the bottom), under a knob (Low left, High right), or on a switch (Low when off, High when on, e.g. SAWT / NOIS). Press Enter after typing. Empty: a switch shows Off / On |

These are the Cubase MIDI Mixer's object type, the text fields beside Min/Max, and Show Centered.

### Range (suggestions)

| Menu | Use |
|---|---|
| 0 .. 127 | CCs, most SysEx parameters |
| 0 .. 100 | Roland/Korg levels shown 0–100 |
| 0 .. 99 | Yamaha DX/TX, Korg M1 |
| -64 .. +63 | Signed 7-bit (sent as two's complement in SysEx) |
| -99 .. +99 | Korg signed parameters |
| -50 .. +50 | Fine tune, balance |
| 0 .. 1 (off/on) | On/off parameters: the knob works as a switch |
| 127 .. 0 (reversed) | Knob turned up sends less |
| 0 .. 16383 (14-bit) | `xh xl`, NRPN, raw pitch bend |
| -8192 .. +8191 (14-bit) | Pitch bend, signed 14-bit SysEx |
| Custom | Any From and To, also reversed |

Negative values are sent as two's complement in SysEx (−1 = 7F with `xx`). A Roland parameter that the synth shows as −64…+63 is usually sent as 0…127: use 0 .. 127 for it. If a range doesn't fit the message (e.g. −8192 with `xx`), the status line warns.

### Follow

When the synth sends a message a knob sends, the knob moves to it (with automation arm on, Live records it). NRPN/RPN knobs don't follow.

### Jump / Pickup

The switch at the bottom right of the panel says what a synth knob does when it disagrees with our knob. That happens after our knob was moved by hand, by automation or by a preset. It works like the knob modes on Novation synths, and it is saved with the set.

| Mode | What happens |
|---|---|
| Jump (default) | Our knob jumps to the synth knob's value at once. |
| Pickup | Our knob waits until the synth knob reaches its value (or passes over it), then follows. While it waits, the value shows `^ 80` (turn the synth knob up to 80) or `v 20` (turn it down to 20), and those messages are not passed on to MIDI out, so whatever comes after this device doesn't jump either. |

- A synth knob that starts within about 2% of our value is picked up at once.
- Learn leaves the knob picked up: it ends where the synth knob is.
- The synth's own sound still changes when you turn its knob. Pickup only keeps our knob, Live's automation and MIDI out from jumping.
- This is for messages that come in through the device's MIDI input. A controller mapped to the knobs with Live's own MIDI Map uses Live's setting instead (Preferences, Link/Tempo/MIDI, Takeover Mode: None, Pickup or Value Scaling).

## Not yet tested in Live

The js engine was tested outside Max. The patch is generated and hasn't been opened in Live. Please check:

- **Copy/paste** (Ctrl+C, Ctrl+V, Ctrl+X) in the message window. Live may take these keys before the device does. If it does, the monitor click still copies events into the message window.
- **Enter** in the message window and the name box applies the text (`textedit` with `keymode` 1).
- **The editor window**: a double click on a knob's name opens it (two clicks within 0.4 s; a `[p Editor]` subpatcher brought up with `front`). It should float above Live. Check that typing in it reaches the message window (Live may pass keys to a floating window more reliably than to the device itself), and that its buttons and the monitor work (they talk to the engine through `---` send/receive).
- **+**/**Delete** show and hide knobs with `[thispatcher]` scripting (`script show/hide/sendbox`).
- Each knob's name appears in Live's automation chooser (`_parameter_shortname`).
- The monitor (`chooser`) lists incoming events, and a click on a line copies it.
- Settings and presets come back after you save and reopen the set (hidden `[pattr]` blob).
- A preset recall moves the knobs without each one sending on its own, then sends them paced. Check that the synth gets each message once.
- On Play: the device watches Live's transport with `live.observer` (`is_playing`) and reads `current_song_time` with `live.object`. Play from the start sends; play from the middle doesn't.
- Learn: the Learn button lights while learning and goes off when it finishes (also after the 2-second pause).
- Jump / Pickup: in Pickup, a turned knob waits with `^`/`v` and then follows. Notes and CCs that match no knob still pass through without delay you can hear (channel messages now pass on as whole messages).
- SysEx reaches the synth from `[midiout]`.

---

# Previous device: SysEx MIDI Mixer 1.5.0

A MIDI mixer for hardware synths, in the spirit of the old Atari Cubase MIDI Mixer: SysEx, CCs, program changes and NRPNs.
Built on the SysEx Dump Send 2.0.0 engine (formerly SysEx Record Send; repo `nmkeraj/M4L-Ableton-SysEx`), with the same "thin patch + js engine + build script" structure.

- **8 encoders, 8 faders and 8 switches.** Each control has its own message, name, value range and MIDI channel.
- When a control moves, by hand or from **Live automation**, the message is filled with the value and sent to the synth.
- **Messages:** SysEx (`F0 … F7`) or channel messages: CC `B0 07 xx`, program change `C0 xx`, RPN/NRPN strings (running status allowed).
- **Switches** work like the Cubase ones: From ≠ To is a toggle (off sends From, on sends To); From = To is a one-shot button.
- **Bit-mask switches:** several switches share one byte, each switch sets its own bit (e.g. Roland D-110 partial mute: 4 switches, 1 2 4 8).
- **Master groups** like Cubase's: one control moves a whole group, in **Link** mode (all go where the master goes) or **Prop** mode (they keep their spacing). Members can be reversed.
- **Import Cubase maps:** loads an Atari Cubase MIDI Mixer map (`.mix`) and spreads its controls over pages of 24, chosen from the Page menu.
- **8 preset slots** (like Cubase snapshots): store the values of every control, recall them with one click.
- **Learn:** move a knob on the synth (SysEx or CC) and the device works out the message, value byte(s), checksum and range by itself.
- **Follow:** when the synth sends a message that matches a control, the control moves with it. With automation arm on, Live records it.
- Settings are saved in the Live set. Notes and CCs pass through. Incoming SysEx is never echoed back.

### Install

1. Keep `SysEx_MIDI_Mixer.amxd` and `sysex_mixer.js` in the same folder (or freeze the device in Max). Don't rename `sysex_mixer.js`: the device loads it by that name.
2. Drag the .amxd onto a MIDI track. Set MIDI From and MIDI To to your synth, and arm the track (or set Monitor to In).
3. In Live Settings > Link, Tempo & MIDI, turn on **Track** for the synth's input and output ports. Don't set the synth as a Control Surface, and close MIDI-OX.

### Use

| Part | What it does |
|---|---|
| Menu (top right) | Picks the control to edit: E1–E8 are encoders, F1–F8 are faders, S1–S8 are switches |
| Name | Label shown above the control (on a switch: its button text) |
| ID | Device ID for the whole device, in hex (default 10, Roland's default). Wherever a message has `ID`, this value is sent, so if you change the synth's device ID you only change this box. Learn puts `ID` into Roland messages by itself |
| Ch | MIDI channel 1–16 for CC, program and other channel messages: it replaces the channel of every status byte (`B0` on Ch 3 is sent as `B2`). 0 = send the status bytes as typed. No effect on SysEx |
| From / To | The range the control works in: From = value at the bottom (encoder fully left), To = value at the top. Any range: 0–100, 0–127, -99–99 (Korg) … Set To lower than From to reverse it (127–0). Each control has its own range, saved with the set. The device warns if the range doesn't fit the value format (e.g. over 127 with `xx`) |
| Message box | SysEx, CC, program change… Type it and press **Enter** |
| Switches S1–S8 | Toggle when From ≠ To: on sends To, off sends From (e.g. `B0 40 xx`, 0 / 127). One-shot button when From = To: every press sends that value (e.g. bank buttons `B0 00 xx 20 00` with From = To = 0, 64, 112, 127) |
| Learn | Press it, move the synth knob through its range, then press Learn again (or wait 2 s). Works with SysEx and with CC, program change, aftertouch and pitch bend (notes are ignored) |
| Send | Sends the selected control's current value |
| Snap | Sends every control (one-shot buttons excepted), one message every *Rate* ms, to recall the whole mix on the synth. Press again to stop |
| Import map | Opens an Atari Cubase MIDI Mixer map (`.mix`, e.g. from the `Atari` folder in this repo) and spreads its controls over **pages**. See *Importing Cubase maps* |
| Page | Picks a page of the imported map. Each page keeps its own messages, values and presets |
| Master group (sel.): Grp, Rev, mode menu | The selected control's master group, as in Cubase's Master section. **Grp** 1–127 puts it in a group (0 = none). The menu makes it the group's **Link master** or **Prop master** (one master per group; choosing a new one makes the old one a member). **Rev** on a member makes it move the opposite way. See *Master groups* |
| Store, 1–8 | Preset slots. **Store**, then a slot, keeps every control's current value there (a stored slot shows `*`). Clicking a slot recalls it: the controls move, and the mix is sent one message every *Rate* ms. The last recalled slot stays lit. One-shot buttons are not stored. Presets are saved with the Live set; the slots are Live parameters, so a recall can be automated |
| On Play | When on, the mix is sent (as with Snap) each time Live starts playing from the start of the song (song position under half a beat). Starting in the middle of the song sends nothing. It does what the Cubase manual suggests by placing setup SysEx in a count-in before the song. Saved with the set |
| MIDI In | On (default): notes and CCs pass through, and incoming SysEx and CCs drive Follow and Learn. Off: everything from the synth is ignored. Sending still works. Saved with the set |
| Rate ms | Minimum time between messages while a control moves (default 20). Raise it if an old synth chokes; the Cubase manual advice was 20–40 ms between SysEx messages |

#### Message tokens

Separate tokens with spaces. Case doesn't matter.

| Token | Meaning |
|---|---|
| `F0 41 10 …` | Fixed hex bytes |
| `xx` (or `vv`) | Value, 7 bit |
| `vh vl` | 14-bit value: high 7 bits, low 7 bits. Write `vl vh` for synths that send the LSB first |
| `nh nl` | Value as two nibbles |
| `ID` (or `dev`, `devid`) | The value of the ID box. Not `dd`: DD is a real hex byte |
| `ChckSm` (or `ck`, `cs`, `chk`, `checksum`, `sum`) | Roland checksum, worked out automatically. Sums from byte 5 (after `F0 41 dev model 12`), or from a `[` marker if one is present. SysEx only |
| `bit` (or `mask`) | Bit-mask switch. Every switch with the same message (and Ch) shares one byte: the value sent is the **To** values of the switches that are on, added together. Give each switch a different bit as To (1, 2, 4, 8 …) and From 0 |

Negative values are sent as two's complement in the given width.

Example: `F0 41 10 16 12 04 00 00 25 xx ChckSm F7` with From 0 and To 127. With the slider halfway it sends
`F0 41 10 16 12 04 00 00 25 40 17 F7` (04+00+00+25+40 = 69h, so the checksum is 80h − 69h = 17h).

Examples (check the addresses in your synth's manual). The Matrix 1000 and General MIDI ones are from the Sound On Sound "Cubase MIDI Mixer" articles (Oct/Nov 1992):

```
Roland D-110 (DT1):     F0 41 ID 16 12 aa aa aa xx ChckSm F7  from 0   to 100   (ID box = 10)
Korg 03R/W style:       F0 42 30 mm 41 pp pp vl vh F7         from -99 to 99
Yamaha DX/TX style:     F0 43 10 pp pp vv F7
Matrix 1000 VCF freq:   F0 10 06 06 15 xx F7                  from 0   to 127
Matrix 1000 bank:       F0 10 06 0B xx F7                     from 0   to 9
Volume (CC 7):          B0 07 xx                              set Ch for the part
Program change:         C0 xx
Bank select (MSB):      B0 00 xx 20 00
RPN coarse tune:        B0 64 02 65 00 26 00 06 xx            from 0 to 127, centre 64
Sustain switch:         B0 40 xx                              switch, from 0 to 127
```

Running status is allowed (`B0 64 02 65 00 …` is sent as `B0 64 02 B0 65 00 …`).

#### Bit-mask switches

Some synths pack several on/off settings into one byte. On the D-110, the partial mute byte (`04 00 0C`) has one bit per partial. Set up S1–S4 like this:

```
S1  F0 41 10 16 12 04 00 0C bit ck F7   From 0  To 1    (partial 1)
S2  F0 41 10 16 12 04 00 0C bit ck F7   From 0  To 2    (partial 2)
S3  F0 41 10 16 12 04 00 0C bit ck F7   From 0  To 4    (partial 3)
S4  F0 41 10 16 12 04 00 0C bit ck F7   From 0  To 8    (partial 4)
```

With S1 and S3 on, the byte is 1 + 4 = 05. A switch only changes its own bit, and Follow lights each switch from its bit. Snap and presets send the byte once.

Bit-mask switches are not a Cubase feature, so Import never creates them. The D-110 map's own Solo switches are plain toggles (see *Importing Cubase maps*). To get per-partial on/off instead, change their messages to `bit` as above.

### Master groups

As in the Cubase MIDI Mixer (handbook, 12.15.1), a master control moves the other controls of its group. Example, a master volume for parts 1–8:

1. Give F1–F8 the message `B0 07 xx`, Ch 1–8, and **Grp 1**.
2. Give E8 (or any free control) Grp 1 and choose **Link master** or **Prop master**. Its message can be empty: then it only moves the others. Give it a message too, and it also sends that.

| Mode | What the members do when the master moves |
|---|---|
| **Link** | Go to the master's position, all together (with **Rev**: the mirror position) |
| **Prop** | Move by the same amount as the master and keep their spacing. They stop at the top and the bottom, but while you keep moving the master they remember where they were: pull it back and the old spacing returns. After a pause (0.6 s) or when you move a member by hand, the spacing is taken from where the controls are now |

- Every member that moves sends its own message, paced by Rate ms.
- Automating the master moves the members. With automation arm on, Live records the members' movements as well. If a member already has its own automation, Live may treat the master's move as a manual override.
- A preset recall, a page change, or the synth moving the master (Follow) doesn't drag the group: each control goes to its own value.
- Switches can be members (on above half way). One-shot buttons can't be in a group.

### Importing Cubase maps

**Import map** reads the mixer maps of the Atari Cubase MIDI Mixer (`.mix`, the `S400` format). About 130 maps are in `Atari/Atari-Cubase-Mixer-Maps.zip`, for example `roland/d110tone.mix` (a D-110 tone editor with 98 controls).

- Each Cubase control becomes a mixer control with its name, message, range (From/To) and MIDI channel. The value byte becomes `xx`. In Roland DT1 messages the checksum byte becomes `ck`. Cubase worked the checksum out when sending, and most checksums stored in the maps are wrong.
- Knobs and value boxes go to the encoders, faders to the faders (each takes the other's overflow), and switches to the switches. One-shot buttons stay one-shot buttons.
- Cubase's **Reverse** option is kept by swapping From and To. For example, the D-110 map's Solo1 switch sends `7F` when off (all partials on) and `01` when on (partial 1 alone), the same as in Cubase.
- The controls are spread over pages of 8 + 8 + 8, in the map's own sections (its text labels, e.g. *PARTIAL 1*, *TVF 1*). A section is kept on one page when it fits. When two controls on a page have the same name, the section is added: *TVA1 Attack*, *TVF1 Attack*. The Page menu shows the sections on each page.
- The controls start at the values stored in the map. Nothing is sent when you import or change pages: press **Snap** to send the page.
- If you had controls set up, they are kept as the page **Before import**.
- The pages are saved with the Live set. Each page keeps its own edits, values and presets.
- Master groups in maps are not imported yet: the bytes that hold them still need checking against maps saved from Cubase.
- Live automation belongs to the control (Enc 1, Fader 3 …), not to the page. Changing pages while automation plays sends that automation to the new page's messages.

### Automation

The 24 controls are Live parameters named **Enc 1–8**, **Fader 1–8** and **Switch 1–8**. The preset slots are **Preset 1–8**. You can automate them, map them to a controller, or use them in clip envelopes. Live sees each control as 0–100 %. The device turns that into the From–To range and shows the real value under the control.

Moving the controls when the set loads sends nothing. Press **Snap** to send the whole mix to the synth, or turn on **On Play** to send it each time the song plays from the start.

### Files

- `SysEx_MIDI_Mixer.amxd`: the device
- `sysex_mixer.js`: all the logic (Max `js`, ES5)
- `build_amxd.py`: regenerates the .amxd (`python build_amxd.py`)

### Not yet tested in Live

The js engine was tested outside Max (message filling, Roland checksum, 14-bit signed values, CC/program/NRPN with running status, channel override, toggle and one-shot switches, Learn and Follow for SysEx and CC, throttling, state save/restore). The patch was generated by the build script and hasn't been opened in Live yet. Please check these:

- Settings come back after you save and reopen the Live set. They are stored by a hidden `[pattr]` blob parameter.
- SysEx reaches the synth from `[midiout]`. Sending SysEx from a Live track was still untested in SysEx Dump Send.
- The textedit boxes send their text when you press Enter (`outputmode` 1, as one symbol).
- Preset slots: a recall moves the controls without each one sending on its own, then sends the mix paced by Rate ms. Check that the synth gets each message once.
- On Play: the device watches Live's transport with `live.observer` (`is_playing`) and reads `current_song_time` with `live.object`.
- The ID box shows and takes hex (number box `format` Hex).
- The switches change between toggle and button when From = To (the device sends `mode 0/1` to the `live.text`), and show the name you type.
- Import map: the file dialog (`opendialog`) shows .mix files, and `js` reads them (the `File` object, `readbytes`). The Page menu fills in and the controls move to the map's values. Tested outside Max on all 130 maps in the zip.
- Master groups: Grp box, Rev and the mode menu show the selected control's settings, and moving a Link or Prop master moves its group in Live (the members are moved through their Live parameters).
- Bit-mask switches: with the four switches above, each one turns its own D-110 partial on and off without changing the others.
