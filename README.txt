SysEx Record Send - version 2.0.0 (13 Dec 2026)
Version 1 = CF SysEx Recorder, the device this one was built from.

INSTALL
Keep SysEx_Record_Send.amxd and sysex_engine.js in the same folder.
Drag the .amxd onto a MIDI track. MIDI From / MIDI To = your synth, arm the track (or Monitor In).
Live Settings > Link, Tempo & MIDI: synth input and output Track = On, not a Control Surface. Close MIDI-OX.
The status line should read: SysEx v2.0.0 ready - listening.

BUTTONS
Load  - open a .syx file into the cache
Send  - send the cache to the synth (Pause ms between messages); press again to stop
Save  - write the cache to a .syx file
Data  - hex window: known header bytes green, name bytes blue, labels on the right
Clear - empty the cache
Test  - Identity Request F0 7E 7F 06 01 F7
Request box - type hex F0 ... F7 and press Enter

EDITING (Data window)
Double-click a byte, type a hex value 00-7F, Enter.
Double-click the text on the right (or the name in the header row), type new letters, Enter.
Bytes and text update each other. F0/F7 can't be changed. Roland DT1 checksums are recalculated.
Then Save or Send. The cache is not stored in the Live set - always Save.
