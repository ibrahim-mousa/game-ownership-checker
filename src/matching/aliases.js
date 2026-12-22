// The matcher only does what it can justify: appid, exact title, and edition
// suffixes. Anything else a human decides here, so every non-obvious match in
// this script is one a reviewer can check.
//
//   key    the Humble title, run through normalize()
//   value  a Steam appid (number, most precise), or a normalized Steam title
//
// To add one: open the Humble page, run steamowned.unmatched() in the console and
// copy the `normalized` column as the key. Find the appid in the Steam store
// URL (store.steampowered.com/app/<APPID>/). Add a comment saying why.
// Please add a case to test/matcher.test.js too.

export const ALIASES = {
  // Multi-copy bundles: owning the game covers the pack.
  'among us 4 pack': 945360,                 // store.steampowered.com/app/945360
  'ultimate chicken horse 4 pack': 386940,   // .../app/386940

  // Steam keeps the year in the name and adds "40th Anniversary Edition",
  // which no amount of suffix-stripping reconciles with Humble's wording.
  'microsoft flight simulator 2020 premium deluxe edition': 1250410,

  // Steam still lists the 2015 season as five episodes; Humble sells it whole.
  'life is strange complete season': 319630, // "Life is Strange - Episode 1"

  // Humble drops the subtitle Steam keeps.
  'the witcher 3': 292030,                   // "The Witcher 3: Wild Hunt - Complete Edition"

  // The reverse: GetOwnedGames reports this app as "Dying Light 2: Reloaded
  // Edition", dropping the "Stay Human" that both stores keep. The library
  // name can lag the store name, and no normalisation bridges a missing word.
  'dying light 2 stay human': 534380,
  'dying light 2 stay human reloaded edition': 534380,
};
