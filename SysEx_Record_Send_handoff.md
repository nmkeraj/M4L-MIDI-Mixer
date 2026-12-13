# Handoff: SysEx Record Send 2.0.0 → MIDI mixer project

## Who / setup
- Producer working in Ableton Live 12 Suite (Max for Live, bundled Max 8.6+) on Windows 11.
- Hardware synths: Novation Xio (USB, several MIDI ports), Roland D-110, Korg 03R/W, Novation UltraNova, X-Station.
- GitHub: `nmkeraj/M4L-Ableton-SysEx`, main branch = 2.0.0 (README.md, SysEx_Record_Send.amxd, sysex_engine.js).
- Download page (zip): https://claude.ai/artifact/CoSm5gUeSBzutTVLY6t7VL
- Version 1 = CF SysEx Recorder (the base device). 2.0.0 = this device.

## What SysEx Record Send 2.0.0 does
A Max for Live MIDI effect that:
- Always listens to the track input; every SysEx message (F0 … F7) goes into a cache (until Clear/Load). Notes/CCs pass through; SysEx is never echoed back.
- Buttons: Load (.syx) · Send (cache → synth, "Pause ms" between messages) · Save (.syx via dialog) · Data · Clear · Test (Identity Request F0 7E 7F 06 01 F7).
- Request box: type hex F0 … F7 + Enter to send a request.
- Bottom line identifies the message: maker, model, channel, message type, program, name (each with its bytes).
- Data window ("SysEx Data", floating, resizes with the window): hex grid with offset, 16 byte columns and a text column on the right. Known header bytes green, name bytes blue. Double-click a byte or the text to edit; bytes and text update each other; Roland DT1 checksums are recalculated.

## Architecture (reusable for a mixer)
- Device = `SysEx_Record_Send.amxd` (patch) + `sysex_engine.js` (all logic, Max `js`, ES5). Keep both in one folder.
- Patch → js messages: `init`, `rx <byte>` (from [midiin]), `sx <byte>` (from [sysexin]), `sendreq`, `mpause`, `test`, `hex …`, `savereq`, `save <path>`, `load <path>`, `clear`, `data`, `edit <col row value>`.
- js outlets: 0 → [route status text dialog info last] (UI: comments via `prepend set`, savedialog), 1 → [route open] → `open` to [pcontrol] → [p hexview], everything else → [s ---hexview] (data window), 2 → [midiout].
- Data window: subpatcher [p hexview] opened with [pcontrol]; inside [r ---hexview] → [jit.cellblock varname grid]; edits come back via cellblock outlet 0 → [deferlow] → [s ---hexedit] → main [r ---hexedit] → [prepend edit] → js. A [qmetro 500] → `window getsize` → [thispatcher] loop resizes the grid with `script sendbox grid presentation_rect …`.
- The .amxd was generated from a Python build script (JSON patcher inside the `ampf/meta/ptch` header; ptch length = little-endian uint32 before the JSON).

## Lessons learned (Live 12 / Max for Live)
- SysEx reaches a M4L device only if: Live Settings → Link, Tempo & MIDI → the port's **Track** is On, the synth isn't a Control Surface, the track is **armed or Monitor In**, and no other app (MIDI-OX) holds the port.
- Use [sysexin] for SysEx; [midiin] for pass-through of notes/CCs.
- Ableton says one track may not both send and receive SysEx; in practice receiving works; sending/restore still untested.
- jit.cellblock: saved attributes in the JSON were largely ignored — set `cols`, `rows`, `colwidth`, `col N width W`, `rowheight` by message at runtime. `readonly 1` also blocked the script's own updates — don't use it. Typing needs `selmode 5` (inline edit, double-click). Per-cell colour: `cell col row frgb r g b`. Send data to the grid by name ([s]/[r] with `---` prefix), not via a subpatcher inlet.
- js `File` writes binary fine (`writebytes`), save path comes from [savedialog].
- Status text in comments: keep to one line (~55 chars).
- Downloads from claude.ai artifacts only allow certain extensions (zip yes, amxd/js no).

## SysEx facts collected
- Maker IDs: 1 byte (Roland 41, Korg 42, Yamaha 43 …) or 3 bytes starting 00 (Novation 00 20 29, Behringer 00 20 32 …). Universal 7E (non-realtime) / 7F (realtime).
- Novation (K-Station layout, matches the Xio): F0 00 20 29 01(type: synth) 42(model: Xio; 41 = K-Station) SyCh(7F = all) MsgType(00 = current sound) Control Ver VerInc Bank Prog data… F7. Xio sound dump = 270 bytes; text fields at 00A4 (name, 16 chars) and 00CD ("K-STATION PROG", 16 chars).
- Xio did not answer request messages F0 00 20 29 01 42 7F 40/41/42 F7 — dumps are started from the Xio's menu.
- Roland: F0 41 dev(10 = device 17) model(16 = D-10/D-110/MT-32 family) cmd(12 DT1 data, 11 RQ1 request) address(3) data checksum F7; checksum = (128 − (sum of address+data) mod 128) mod 128.

## Still open
- Test a restore (Load → Send) and a renamed sound sent to the Xio.
- Find which Xio USB port receives (Test reply or restore).
- D-110 and other synths.

## Next project: MIDI mixer based on this device
Ideas to carry over: the js-engine + thin-patch structure, the floating data window, the identify/decoder tables, pass-through handling, message pacing (Pause ms), and the build-script approach for generating the .amxd.
