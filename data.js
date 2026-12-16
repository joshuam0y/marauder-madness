// ─────────────────────────────────────────────────────────────
// YEARBOOK DATA: edit this file to load your real class.
// Rarity is SECRET: players never see it. It only sets how much
// a correct answer fills the hearts bar.
//
// Rank every person 0-5 (5 = rarest):
//   0 Plankton · 1 Too Clever · 2 Schooler · 3 Rare · 4 Deep Cut · 5 One in a Krillion
// Give one number, or one per ranker and they get averaged: "Name": [3, 4, 2]
// Points per level (Krillion's): 10/15/30/60/85/100; 600 points = +1 heart (max 5). Set in game.js (FILL, BAR_MAX).
// ─────────────────────────────────────────────────────────────
window.YEARBOOK = {
  sample: true, // flip to false once real names are in

  ranks: {
    "Sofia Reyes": [0, 0, 1], "Marcus Webb": [0, 0, 0], "Jordan Hale": [0, 1, 0],
    "Chloe Martin": [1, 0, 0], "Jake Rivera": [0, 1, 1], "Priya Nair": [1, 1, 0],
    "Ryan Foster": [1, 1, 1], "Hannah Kim": [1, 2, 1], "Ethan Park": [1, 1, 2],
    "Zoe Grant": [2, 1, 1], "Ben Carter": [1, 2, 2], "Olivia Chen": [2, 2, 1],
    "Diego Alvarez": [2, 2, 2], "Maya Patel": [2, 3, 2], "Tyler Nguyen": [2, 2, 3],
    "Grace Liu": [3, 2, 2], "Liam O'Connor": [2, 3, 3], "Nina Shah": [3, 3, 2],
    "Avery Brooks": [3, 3, 3], "Sam Ortiz": [3, 4, 3], "Isabel Cruz": [3, 3, 4],
    "Max Romero": [4, 3, 3], "Leah Thompson": [4, 4, 3], "Noah Bennett": [3, 4, 4],
    "Jade Wilson": [4, 4, 4], "Caleb Ward": [4, 5, 4], "Owen Mitchell": [5, 4, 4],
    "Emma Davis": [4, 4, 5], "Ava Sullivan": [5, 5, 4], "Lucas Moreau": [5, 5, 5]
  }
};
