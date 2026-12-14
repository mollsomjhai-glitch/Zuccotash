# Zuccotash

A score-driven piano visualization. The sheet music sits at the top, a keyboard
with animated hands sits at the bottom, and the music plays as the page turns —
no falling notes, just a performer's view of the keys.

## What it does

- Renders the full score with OpenSheetMusicDisplay as engraved notation
- Shows a top-down keyboard with both hands reaching the right keys in time
- Plays the music with a synthesized piano voice, adjustable tempo and volume
- Follows the music: the keyboard scrolls with the hands, the sheet cursor tracks playback
- Imports **MIDI (.mid/.midi)**, **MusicXML (.musicxml/.xml)**, **compressed MusicXML (.mxl)**,
  and **MuseScore (.mscz/.mscx)**

## Running it

It is a static site with no build step. Serve the folder and open `index.html`:

```sh
python3 -m http.server 8123
```

Two libraries load from a CDN: `fflate` for archive unpacking and
`opensheetmusicdisplay` for notation.

## Layout

```
index.html        markup, panels, transport
css/style.css     warm recital-room theme, responsive layout
js/app.js         controller: import, playback clock, cursor, transport
js/scoreModel.js  simple score model + MusicXML writer
js/musicxml.js    MusicXML reader, tempo map
js/midi.js        MIDI file parser with quantisation and hand splitting
js/archive.js     .mxl and MuseScore container/Xml readers
js/audio.js       synthesized piano
js/stage.js       keyboard and hand rig rendering
js/demo.js        built-in Beethoven demo
dev/              Playwright QA scripts used during development
```

## Import notes

MIDI is quantised to sixteenth notes and split into hands by track, falling back
to a pitch split at middle C. MuseScore files support pitches, chords, rests,
dotted durations, time and key signatures and simple tuplets; MuseScore's tie
spanners are not read, so a note tied across a barline arrives as two notes.

## License

CC0, see [LICENSE](LICENSE).
