// The matcher only does what it can justify: appid, exact title, and edition
// suffixes. Anything else a human decides here, so every non-obvious match in
// this script is one a reviewer can check.
//
//   key    the store's title, run through normalize()
//   value  a Steam appid (number, most precise), or a normalized Steam title
//
// To add one: open the store's page, run steamowned.unmatched() in the console and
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

  // GOG drops the subtitle Steam keeps.
  'fallout': 38400,                          // "Fallout: A Post Nuclear Role Playing Game"
  'fallout 2': 38410,                        // "Fallout 2: A Post Nuclear Role Playing Game"
  'fallout tactics': 38420,                  // "Fallout Tactics: Brotherhood of Steel"
  'the witcher enhanced edition': 20900,     // "The Witcher: Enhanced Edition Director's Cut"

  // The same games under another name on GOG.
  'assassins creed directors cut': 15100,    // "Assassin's Creed: Director's Cut Edition"
  'bioshock remastered': 409710,             // "BioShock: Legacy Edition"
  'bioshock 2 remastered': 409720,           // "BioShock 2: Legacy Edition"
  'doom 2016': 379720,                       // "DOOM"
  'gothic': 65540,                           // "Gothic 1 Classic"
  'xiii remake': 1154790,                    // "XIII"
  'zeus poseidon acropolis': 566050,         // "Zeus + Poseidon"

  // The same games under another name on Fanatical.
  'mafia i definitive edition': 1030840,     // "Mafia: Definitive Edition"
  'resident evil hd remaster': 304240,       // "Resident Evil"
  'resident evil 2 biohazard re 2': 883710,  // "Resident Evil 2"

  // The same games under another name on Green Man Gaming.
  'aliens vs predator classic 2000': 3730,   // "Aliens versus Predator Classic 2000"
  'final fantasy v 2d pixel remaster': 1173810,  // "FINAL FANTASY V"
  'final fantasy vi 2d pixel remaster': 1173820, // "FINAL FANTASY VI"
  'final fantasy xv': 637650,                // "FINAL FANTASY XV WINDOWS EDITION"
  'just cause 4 reloaded edition': 517630,   // "Just Cause 4 Reloaded"
  'life is strange complete season episodes 1 5': 319630, // see above
  'resident evil 0 hd remaster': 339340,     // "Resident Evil 0"
  'resident evil 7': 418370,                 // "Resident Evil 7 Biohazard"
  // "ROW" is "rest of world": it only says where the edition is sold.
  'dragon quest xi s echoes of an elusive age definitive edition row edition': 1295510,

  // Steam added the year when the remaster came out: "... Edition (2009)".
  'the elder scrolls iv oblivion game of the year edition': 22330,
  'the elder scrolls iv oblivion game of the year edition deluxe': 900883,
  'system shock 2': 238210,                  // "System Shock 2 (1999)"
};
