// ─────────────────────────────────────────────────────────────
// YEARBOOK DATA — edit this file to load your real class.
//
// people:      everyone in the yearbook (used to tell "not on the
//              list" apart from "who's that?").
// categories:  each category lists the people who count as an answer,
//              ordered MOST COMMON first → RAREST last.
//              Rarity is figured from position automatically.
//              To set it by hand, use { name: "...", rarity: 0-100 }
//              (0 = everyone says it, 100 = nobody thinks of it).
// ─────────────────────────────────────────────────────────────
window.YEARBOOK = {
  sample: true, // flip to false once real names are in

  people: [
    "Avery Brooks", "Jordan Hale", "Priya Nair", "Marcus Webb", "Sofia Reyes",
    "Ethan Park", "Chloe Martin", "Diego Alvarez", "Hannah Kim", "Liam O'Connor",
    "Maya Patel", "Noah Bennett", "Olivia Chen", "Ryan Foster", "Zoe Grant",
    "Caleb Ward", "Isabel Cruz", "Tyler Nguyen", "Grace Liu", "Owen Mitchell",
    "Leah Thompson", "Jake Rivera", "Nina Shah", "Sam Ortiz", "Emma Davis",
    "Lucas Moreau", "Ava Sullivan", "Ben Carter", "Jade Wilson", "Max Romero"
  ],

  categories: {
    "Most Likely to Be Famous": [
      "Sofia Reyes", "Marcus Webb", "Chloe Martin", "Jake Rivera", "Zoe Grant",
      "Diego Alvarez", "Nina Shah", "Max Romero", "Ava Sullivan", "Owen Mitchell"
    ],
    "Class Clown": [
      "Jordan Hale", "Ryan Foster", "Ben Carter", "Tyler Nguyen", "Sam Ortiz",
      "Liam O'Connor", "Jade Wilson", "Caleb Ward", "Emma Davis"
    ],
    "Best Laugh": [
      "Hannah Kim", "Jordan Hale", "Maya Patel", "Leah Thompson", "Grace Liu",
      "Isabel Cruz", "Noah Bennett", "Lucas Moreau"
    ],
    "Most Likely to Run a Company": [
      "Priya Nair", "Ethan Park", "Olivia Chen", "Marcus Webb", "Nina Shah",
      "Avery Brooks", "Owen Mitchell", "Ava Sullivan", "Caleb Ward", "Grace Liu",
      "Lucas Moreau"
    ],
    "Best Dressed": [
      "Chloe Martin", "Sofia Reyes", "Isabel Cruz", "Zoe Grant", "Jade Wilson",
      "Max Romero", "Diego Alvarez", "Emma Davis"
    ],
    "Most Athletic": [
      "Marcus Webb", "Jake Rivera", "Avery Brooks", "Liam O'Connor", "Hannah Kim",
      "Caleb Ward", "Tyler Nguyen", "Leah Thompson", "Sam Ortiz", "Ben Carter"
    ],
    "Most Likely to Be Late to Graduation": [
      "Ryan Foster", "Sam Ortiz", "Ben Carter", "Max Romero", "Jordan Hale",
      "Noah Bennett", "Jade Wilson", "Ethan Park"
    ],
    "Biggest Heart": [
      "Grace Liu", "Maya Patel", "Noah Bennett", "Leah Thompson", "Avery Brooks",
      "Isabel Cruz", "Olivia Chen", "Emma Davis", "Lucas Moreau"
    ]
  }
};
