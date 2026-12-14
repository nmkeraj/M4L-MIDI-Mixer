# SysEx MIDI Mixer 1.3.0 (Max for Live)

A MIDI mixer for hardware synths, in the spirit of the old Atari Cubase MIDI Mixer: SysEx, CCs, program changes and NRPNs.
Built on the SysEx Dump Send 2.0.0 engine (formerly SysEx Record Send; repo `nmkeraj/M4L-Ableton-SysEx`), with the same "thin patch + js engine + build script" structure.

- **8 encoders, 8 faders and 8 switches.** Each control has its own message, name, value range and MIDI channel.
- When a control moves, by hand or from **Live automation**, the message is filled with the value and sent to the synth.
- **Messages:** SysEx (`F0 … F7`) or channel messages: CC `B0 07 xx`, program change `C0 xx`, RPN/NRPN strings (running status allowed).
- **Switches** work like the Cubase ones: From ≠ To is a toggle (off sends From, on sends To); From = To is a one-shot button.
- **8 preset slots** (like Cubase snapshots): store the values of every control, recall them with one click.
- **Learn:** move a knob on the synth (SysEx or CC) and the device works out the message, value byte(s), checksum and range by itself.
- **Follow:** when the synth sends a message that matches a control, the control moves with it. With automation arm on, Live records it.
- Settings are saved in the Live set. Notes and CCs pass through. Incoming SysEx is never echoed back.

## Install

1. Keep `SysEx_MIDI_Mixer.amxd` and `sysex_mixer.js` in the same folder (or freeze the device in Max). Don't rename `sysex_mixer.js`: the device loads it by that name.
2. Drag the .amxd onto a MIDI track. Set MIDI From and MIDI To to your synth, and arm the track (or set Monitor to In).
3. In Live Settings > Link, Tempo & MIDI, turn on **Track** for the synth's input and output ports. Don't set the synth as a Control Surface, and close MIDI-OX.

## Use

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
| Store, 1–8 | Preset slots. **Store**, then a slot, keeps every control's current value there (a stored slot shows `*`). Clicking a slot recalls it: the controls move, and the mix is sent one message every *Rate* ms. The last recalled slot stays lit. One-shot buttons are not stored. Presets are saved with the Live set; the slots are Live parameters, so a recall can be automated |
| On Play | When on, the mix is sent (as with Snap) each time Live starts playing from the start of the song (song position under half a beat). Starting in the middle of the song sends nothing. It does what the Cubase manual suggests by placing setup SysEx in a count-in before the song. Saved with the set |
| MIDI In | On (default): notes and CCs pass through, and incoming SysEx and CCs drive Follow and Learn. Off: everything from the synth is ignored. Sending still works. Saved with the set |
| Rate ms | Minimum time between messages while a control moves (default 20). Raise it if an old synth chokes; the Cubase manual advice was 20–40 ms between SysEx messages |

### Message tokens

Separate tokens with spaces. Case doesn't matter.

| Token | Meaning |
|---|---|
| `F0 41 10 …` | Fixed hex bytes |
| `xx` (or `vv`) | Value, 7 bit |
| `vh vl` | 14-bit value: high 7 bits, low 7 bits. Write `vl vh` for synths that send the LSB first |
| `nh nl` | Value as two nibbles |
| `ID` (or `dev`, `devid`) | The value of the ID box. Not `dd`: DD is a real hex byte |
| `ChckSm` (or `ck`, `cs`, `chk`, `checksum`, `sum`) | Roland checksum, worked out automatically. Sums from byte 5 (after `F0 41 dev model 12`), or from a `[` marker if one is present. SysEx only |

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

## Automation

The 24 controls are Live parameters named **Enc 1–8**, **Fader 1–8** and **Switch 1–8**. The preset slots are **Preset 1–8**. You can automate them, map them to a controller, or use them in clip envelopes. Live sees each control as 0–100 %. The device turns that into the From–To range and shows the real value under the control.

Moving the controls when the set loads sends nothing. Press **Snap** to send the whole mix to the synth, or turn on **On Play** to send it each time the song plays from the start.

## Files

- `SysEx_MIDI_Mixer.amxd`: the device
- `sysex_mixer.js`: all the logic (Max `js`, ES5)
- `build_amxd.py`: regenerates the .amxd (`python build_amxd.py`)

## Not yet tested in Live

The js engine was tested outside Max (message filling, Roland checksum, 14-bit signed values, CC/program/NRPN with running status, channel override, toggle and one-shot switches, Learn and Follow for SysEx and CC, throttling, state save/restore). The patch was generated by the build script and hasn't been opened in Live yet. Please check these:

- Settings come back after you save and reopen the Live set. They are stored by a hidden `[pattr]` blob parameter.
- SysEx reaches the synth from `[midiout]`. Sending SysEx from a Live track was still untested in SysEx Dump Send.
- The textedit boxes send their text when you press Enter (`outputmode` 1, as one symbol).
- Preset slots: a recall moves the controls without each one sending on its own, then sends the mix paced by Rate ms. Check that the synth gets each message once.
- On Play: the device watches Live's transport with `live.observer` (`is_playing`) and reads `current_song_time` with `live.object`.
- The ID box shows and takes hex (number box `format` Hex).
- The switches change between toggle and button when From = To (the device sends `mode 0/1` to the `live.text`), and show the name you type.
