/* demo.js — a built-in score so the room is never empty. */

const note = (midi, startQ, durQ, vel = 0.8) => ({ midi, startQ, durQ, vel });

export function demoScore() {
  const melody = [
    /* Ode to Joy, first phrase */
    [64, 0, 1], [64, 1, 1], [65, 2, 1], [67, 3, 1],
    [67, 4, 1], [65, 5, 1], [64, 6, 1], [62, 7, 1],
    [60, 8, 1], [60, 9, 1], [62, 10, 1], [64, 11, 1],
    [64, 12, 1.5], [62, 13.5, 0.5], [62, 14, 2],
    [64, 16, 1], [64, 17, 1], [65, 18, 1], [67, 19, 1],
    [67, 20, 1], [65, 21, 1], [64, 22, 1], [62, 23, 1],
    [60, 24, 1], [60, 25, 1], [62, 26, 1], [64, 27, 1],
    [62, 28, 1], [60, 29, 1], [60, 30, 2],
  ];

  const bassRoots = [48, 43, 48, 43, 48, 43, 48, 48];
  const bass = [];
  bassRoots.forEach((root, bar) => {
    const third = root === 48 ? 52 : 47;
    const fifth = root === 48 ? 55 : 50;
    const start = bar * 4;
    bass.push(note(root, start, 1, 0.62));
    bass.push(note(fifth, start + 1, 1, 0.55));
    bass.push(note(third, start + 2, 1, 0.55));
    bass.push(note(fifth, start + 3, 1, 0.5));
  });

  return {
    title: "Ode to Joy",
    composer: "L. van Beethoven",
    tempo: 100,
    keyFifths: 0,
    time: { beats: 4, beatType: 4 },
    tracks: [
      { id: "R", clef: "G", notes: melody.map(([m, s, d]) => note(m, s, d, 0.86)) },
      { id: "L", clef: "F", notes: bass },
    ],
  };
}
