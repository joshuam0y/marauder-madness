# Yearbook Puffer 🐡

A pass-the-phone party game played like hot potato, using your yearbook superlatives.

- Each round shows a category, like *Class Clown*.
- Whoever holds the puffer types a classmate who made that list. A correct answer passes the puffer to the next player.
- The fuse is hidden. If it pops in your hands, you lose a life. Everyone starts with 2.
- Rarer answers fill your bar more (Common +12 up to Legendary +45). A full bar earns a life.
- Last player alive wins.

## Editing the class data

Everything lives in [`data.js`](data.js):

```js
categories: {
  "Class Clown": [
    "Most Obvious Pick",          // most common → least points
    "Second Pick",
    { name: "Deep Cut", rarity: 95 } // optional manual rarity, 0–100
  ]
}
```

By default, rarity comes from list order. Put the most common answer first and the rarest last.

## Run locally

Open `index.html`, or run `python3 -m http.server` and go to http://localhost:8000.
