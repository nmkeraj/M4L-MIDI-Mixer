# MIDI Mixer 3.0.0 (Max for Live)

A MIDI mixer for hardware synths, in the spirit of the Atari Cubase MIDI Mixer, laid out like a Live Rack's macro knobs. Each knob sends its own message (SysEx, CC, pitch bend, program change, aftertouch, NRPN/RPN) when it moves, by hand or by Live automation. Notes are not used.

Files: `MIDI_Mixer.amxd`, `midi_mixer.js` (keep them in the same folder), `build_midi_mixer.py` (regenerates the .amxd).

## If nothing happens

Under **+** and **Jump/Pickup** on the device are two small lines:

| Line | Shows | If not |
|---|---|---|
| top (orange) | `v3.0.0`: the script is running | `no script`: Live can't find `midi_mixer.js`. Put it in the **same folder** as `MIDI_Mixer.amxd` and load the device again (delete it from the track, then drag it in again) |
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
