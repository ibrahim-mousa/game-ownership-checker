/*
 * Matcher tests — run with:  node test/matcher.test.js
 *
 * Adding an entry to ALIASES, or touching normalisation? Add a case here.
 * The "must NOT match" half is the important half: a wrong badge is worse
 * than a missing one.
 */

'use strict';

const { loadUserscript } = require('./load');

const M = loadUserscript([
  'normalize', 'preClean', 'tighten', 'stripEditions',
  'romanize', 'spellings', 'exactKeys', 'editionKeys', 'buildIndex', 'matchProduct', 'ALIASES',
]);

let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); }
  else { failures.push({ name, detail }); console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

// A stand-in Steam library. Entries are deliberately adjacent to each other
// (same franchise, sequels, expansions) so the guards get exercised.
const LIBRARY = [
  [292030,  'The Witcher 3: Wild Hunt'],
  [289070,  "Sid Meier's Civilization VI"],
  [8930,    "Sid Meier's Civilization V"],
  [377160,  'Fallout 4'],
  [2050650, 'Resident Evil 4'],
  [1145360, 'Hades'],
  [782330,  'DOOM Eternal'],
  [208650,  'Batman: Arkham Knight'],
  [22380,   'Fallout: New Vegas'],
  [220,     'Half-Life 2'],
  [620,     'Portal 2'],
  [1151340, 'Mega Man X'],
  [413150,  'Stardew Valley'],
];

const index = M.buildIndex({ games: LIBRARY, ownedAppIds: [] });

// [ humble title, should it badge?, why this case exists ]
const CASES = [
  // Should badge -------------------------------------------------------------
  ['The Witcher 3',                             true,  'covered by an ALIASES entry'],
  ['The Witcher® 3: Wild Hunt',            true,  'registered-trademark symbol'],
  ['The Witcher 3 - Wild Hunt',                 true,  'dash instead of colon'],
  ['The Witcher 3: Wild Hunt',                  true,  'identical titles'],
  ["Sid Meier's Civilization® VI",         true,  'apostrophe plus symbol'],
  ["Sid Meier's Civilization 6",                true,  'arabic numeral vs roman'],
  ['Fallout 4: Game of the Year Edition',       true,  'edition as a subtitle'],
  ['Fallout 4 Game of the Year Edition',        true,  'edition without a colon'],
  ['DOOM Eternal - Deluxe Edition',             true,  'edition after a dash'],
  ['RESIDENT EVIL 4',                           true,  'all caps'],
  ['Stardew  Valley',                           true,  'doubled whitespace'],

  // Must not badge -----------------------------------------------------------
  ['Batman: Arkham City',                       false, 'same franchise base, different game'],
  ['Fallout',                                   false, 'franchise name vs Fallout: New Vegas'],
  ['Half-Life 2: Episode One',                  false, 'expansion, not the base game'],
  ['Portal',                                    false, 'owning Portal 2 is not owning Portal'],
  ['The Witcher 2: Assassins of Kings',         false, 'wrong entry in the series'],
  ['DOOM Eternal: The Ancient Gods - Part One', false, 'DLC'],
  ['The Witcher 3: Wild Hunt - Soundtrack',     false, 'soundtrack'],
  ['Mega Man 10',                               false, 'must not collide with Mega Man X'],
  ["Sid Meier's Civilization VI - Season Pass", false, 'season pass'],
  ['Hades II',                                  false, 'sequel that is not owned'],
  ['Fallout 76',                                false, 'different number'],
  ['Resident Evil 4 Original Soundtrack',       false, 'soundtrack without punctuation'],
];

for (const [title, want, why] of CASES) {
  const match = M.matchProduct(index, title, null);
  check(`${(match ? match.tier : '-').padEnd(6)} ${title}`, Boolean(match) === want,
    `expected ${want ? 'a match' : 'no match'} — ${why}`);
}

// Tier 1 must win even when the names share nothing at all.
{
  const appIdIndex = M.buildIndex({ games: [], ownedAppIds: [292030] });
  const match = M.matchProduct(appIdIndex, 'A Title That Matches Nothing', 292030);
  check('appid  tier-1 appid match with no name overlap', Boolean(match) && match.tier === 'appid');
}

// --- Edition suffixes, taken from a real humblebundle.com/store page ---------
//
// Qualifiers stack. Matching only the last one leaves "borderlands 4 super",
// which matches nothing — every case below failed before that was fixed.
{
  const owned = M.buildIndex({
    ownedAppIds: [],
    games: [
      [1285190, 'Borderlands 4'],
      [253230,  'A Hat in Time'],
      [1771300, 'Kingdom Come: Deliverance II'],
      [2680010, 'WUCHANG: Fallen Feathers'],
      [534380,  'Dying Light 2 Stay Human'],
      [239140,  'Dying Light'],
    ],
  });

  const EDITIONS = [
    ['Borderlands 4 Super Deluxe Edition',               'stacked qualifiers'],
    ['A Hat in Time - Ultimate Edition',                 'edition after a dash'],
    ['Kingdom Come: Deliverance II Royal Edition',       'roman numeral plus edition'],
    ['WUCHANG: Fallen Feathers Deluxe Edition',          'subtitle plus edition'],
    ['Dying Light 2: Stay Human Digital Extras Edition', 'two qualifiers, colon subtitle'],
    ['Dying Light Essentials Edition',                   'single qualifier'],
    ['WUCHANG: Fallen Feathers - Digital Deluxe',        'Fanatical leaves out the word "Edition"'],
  ];
  for (const [title, why] of EDITIONS) {
    const match = M.matchProduct(owned, title, null);
    check(`${(match ? match.tier : '-').padEnd(6)} ${title}`, Boolean(match), why);
  }

  // Editions must not become a wildcard — these words are part of the name.
  const decoys = M.buildIndex({ ownedAppIds: [], games: [[1, 'Persona 5'], [2, 'Portal']] });
  for (const [title, why] of [
    ['Persona 5 Royal', 'Royal is the game name, not an edition'],
    ['Portal Reloaded', 'Reloaded is the game name, not an edition'],
    ['Portal - Digital Deluxe Upgrade', 'an upgrade is DLC, not the game'],
  ]) {
    check(`-      ${title}`, !M.matchProduct(decoys, title, null), why);
  }
}

// --- Demos and betas are not ownership ---------------------------------------
//
// GetOwnedGames is called with include_played_free_games=1, so playtests and
// open betas arrive as apps. Playing the Street Fighter 6 Open Beta badged
// Street Fighter 6 as owned.
{
  const withBeta = M.buildIndex({
    ownedAppIds: [],
    games: [
      [2246340, 'Street Fighter 6 Open Beta'],
      [1229490, 'ULTRAKILL Demo'],
      [2183900, 'Warhaven Playtest'],
      [34330,   'Total War: SHOGUN 2 Benchmark'],
      [96000,   'Alpha Protocol'],          // a real game, must survive
      [227300,  'Euro Truck Simulator 2'],
    ],
  });

  for (const [title, why] of [
    ['Street Fighter 6', 'an open beta is not the game'],
    ['ULTRAKILL',        'a demo is not the game'],
    ['Warhaven',         'a playtest is not the game'],
  ]) {
    check(`-      ${title}`, !M.matchProduct(withBeta, title, null), why);
  }

  check('exact  Alpha Protocol',
    Boolean(M.matchProduct(withBeta, 'Alpha Protocol', null)),
    'a bare /alpha/ filter would have thrown this real game away');
  check('exact  Euro Truck Simulator 2',
    Boolean(M.matchProduct(withBeta, 'Euro Truck Simulator 2', null)));
}

// --- Edition matches must not claim certainty --------------------------------
//
// Owning Borderlands 2 is not owning Borderlands 2 GOTY. Those still badge, but
// as an inferred match, never as tier "exact".
{
  const ownsBase = M.buildIndex({ ownedAppIds: [], games: [[49520, 'Borderlands 2']] });

  const goty = M.matchProduct(ownsBase, 'Borderlands 2 Game of the Year Edition', null);
  check('edition GOTY listing still matches the base game', Boolean(goty));
  check('edition match is not reported as exact', goty && goty.tier === 'edition',
    goty ? `tier was "${goty.tier}"` : 'no match at all');
  check('edition match is flagged uncertain', goty && goty.certain === false);
  check('edition match explains itself', goty && /base game/i.test(goty.how));

  // The reverse direction is NOT symmetric: an edition includes the base game,
  // so owning the GOTY does mean you own what is on sale. That must stay certain.
  const ownsGoty = M.buildIndex({
    ownedAppIds: [], games: [[49520, 'Borderlands 2 Game of the Year Edition']],
  });
  const plain = M.matchProduct(ownsGoty, 'Borderlands 2', null);
  check('owning an edition matches the plain listing', Boolean(plain));
  check('owning a superset is certain, not hedged', plain && plain.certain === true,
    plain ? `certain was ${plain.certain}` : 'no match');

  // Steam renames base apps outright: appid 292030 is the Witcher 3 people
  // bought in 2015, now titled "Complete Edition". Treating that as a different
  // product would break the case this project started from.
  const renamed = M.buildIndex({
    ownedAppIds: [], games: [[292030, 'The Witcher 3: Wild Hunt - Complete Edition']],
  });
  const witcher = M.matchProduct(renamed, 'The Witcher 3: Wild Hunt', null);
  check('a renamed Steam app still matches the plain listing', Boolean(witcher));
  check('and is not hedged, because you do own it', witcher && witcher.certain === true);

  const dl2 = M.buildIndex({
    ownedAppIds: [], games: [[534380, 'Dying Light 2 Stay Human: Reloaded Edition']],
  });
  check('same for Dying Light 2 Reloaded Edition',
    (M.matchProduct(dl2, 'Dying Light 2 Stay Human', null) || {}).certain === true);

  // A genuine exact match must stay certain.
  const exact = M.matchProduct(ownsBase, 'Borderlands 2', null);
  check('exact  a true title match stays certain',
    exact && exact.tier === 'exact' && exact.certain === true);
}

// --- Stores disagree about spacing -------------------------------------------
//
// Steam sells "HunterX" (app 1918450); a Humble bundle lists it as "Hunter X".
// Whitespace is no more meaningful in a title than the punctuation normalize()
// already strips, so both spellings are indexed.
{
  const owned = M.buildIndex({
    ownedAppIds: [],
    games: [
      [1918450, 'HunterX'],
      [413150,  'Stardew Valley'],
      [220,     'Half-Life 2'],
    ],
  });

  for (const [title, why] of [
    ['Hunter X',        'Humble adds a space Steam does not have'],
    ['HunterX',         'identical spelling still works'],
    ['Hunter  X',       'doubled whitespace'],
    ['Half Life 2',     'hyphen dropped as well as respaced'],
    ['Stardew Valley',  'ordinary titles are unaffected'],
  ]) {
    check(`spacing ${title}`, Boolean(M.matchProduct(owned, title, null)), why);
  }

  // Squashing spaces must not make unrelated titles collide.
  check('-      Hunter Y still does not match', !M.matchProduct(owned, 'Hunter Y', null));
  check('-      Hunter still does not match',   !M.matchProduct(owned, 'Hunter', null));

  // The variant is additive, never a replacement.
  const keys = M.exactKeys('Hunter X');
  check('keeps both the spaced and squashed spellings',
    keys.includes('hunter x') && keys.includes('hunterx'), keys.join(', '));
  check('adds nothing extra for a single-word title',
    M.exactKeys('Noita').length === 1, M.exactKeys('Noita').join(', '));
}

// --- Aliases carry what the matcher deliberately will not guess -------------
//
// There is no fuzzy or subtitle matching: anything normalisation cannot bridge
// lives in ALIASES, checked by a human. Every seeded entry must actually fire.
{
  const owned = M.buildIndex({
    ownedAppIds: [945360, 386940, 1250410, 319630, 292030, 38400, 38410, 38420, 20900,
                  15100, 409710, 409720, 379720, 65540, 566050,
                  1030840, 304240, 883710, 22330, 900883, 1154790, 238210,
                  3730, 1173810, 1173820, 637650, 517630, 339340, 418370, 1295510],
    games: [],
  });

  for (const [title, why] of [
    ['Among Us: 4-Pack',                                         'multi-copy pack'],
    ['Ultimate Chicken Horse 4 Pack',                            'multi-copy pack'],
    ['Microsoft Flight Simulator (2020) - Premium Deluxe Edition','Steam adds "40th Anniversary"'],
    ['Life Is Strange™ - Complete Season',                  'Steam lists five episodes'],
    ['The Witcher 3',                                            'Humble drops the subtitle'],
    ['Fallout',                                                  'GOG drops the subtitle'],
    ['Fallout 2',                                                'GOG drops the subtitle'],
    ['Fallout Tactics',                                          'GOG drops the subtitle'],
    ['The Witcher: Enhanced Edition',                            'Steam adds "Director\'s Cut"'],
    ["Assassin's Creed®: Director's Cut",                        'Steam adds "Edition"'],
    ['BioShock™ Remastered',                                     'Steam calls it "Legacy Edition"'],
    ['BioShock™ 2 Remastered',                                   'Steam calls it "Legacy Edition"'],
    ['DOOM (2016)',                                              'Steam leaves out the year'],
    ['Gothic',                                                   'Steam calls it "Gothic 1 Classic"'],
    ['Zeus + Poseidon (Acropolis)',                              'GOG adds the name of the expansion pack'],
    ['XIII - Remake',                                            'Steam calls it "XIII"'],
    ['Mafia I Definitive Edition',                               'Steam leaves out the number'],
    ['Resident Evil HD REMASTER',                                'Steam calls it "Resident Evil"'],
    ['RESIDENT EVIL 2 / BIOHAZARD RE:2',                         'Steam leaves out the Japanese name'],
    ['The Elder Scrolls IV: Oblivion® Game of the Year Edition', 'Steam adds "(2009)"'],
    ['The Elder Scrolls IV: Oblivion® Game of the Year Edition Deluxe', 'Steam adds "(2009)"'],
    ['System Shock 2',                                           'Steam adds "(1999)"'],
    ['Aliens vs Predator Classic 2000',                          'Steam writes out "versus"'],
    ['FINAL FANTASY V (2D Pixel Remaster)',                      'Steam calls it "FINAL FANTASY V"'],
    ['FINAL FANTASY VI (2D Pixel Remaster)',                     'Steam calls it "FINAL FANTASY VI"'],
    ['FINAL FANTASY XV',                                         'Steam adds "WINDOWS EDITION"'],
    ['Just Cause 4 Reloaded Edition',                            'Steam leaves out "Edition"'],
    ['Life is Strange: Complete Season (Episodes 1-5)',          'Steam lists five episodes'],
    ['Resident Evil 0 HD Remaster',                              'Steam calls it "Resident Evil 0"'],
    ['Resident Evil 7',                                          'Steam adds "Biohazard"'],
    ['DRAGON QUEST® XI S: Echoes of an Elusive Age™ - Definitive Edition (ROW Edition)', 'only there says for which countries'],
  ]) {
    const match = M.matchProduct(owned, title, null);
    check(`alias  ${title}`, Boolean(match) && match.tier === 'alias', why);
  }

  // The library name can lag the store name. GetOwnedGames reports app 534380
  // as "Dying Light 2: Reloaded Edition", while both Steam's store page and
  // Humble call it "Dying Light 2 Stay Human: Reloaded Edition" — a whole word
  // group that no normalisation can bridge.
  {
    const realLibrary = M.buildIndex({
      ownedAppIds: [],
      games: [[534380, 'Dying Light 2: Reloaded Edition']],
    });

    for (const title of [
      'Dying Light 2 Stay Human: Reloaded Edition',
      'Dying Light 2 Stay Human',
    ]) {
      const hit = M.matchProduct(realLibrary, title, null);
      check(`alias  ${title}`, Boolean(hit), 'library name is missing "Stay Human"');
      check(`  and is certain`, hit && hit.certain === true);
    }

    // The library's own spelling must still match directly.
    check('exact  the library spelling matches without an alias',
      (M.matchProduct(realLibrary, 'Dying Light 2: Reloaded Edition', null) || {}).tier === 'exact');
  }

  // An alias must not fire for a library that does not contain the appid.
  const empty = M.buildIndex({ ownedAppIds: [], games: [] });
  check('-      alias does not fire on an unowned appid',
    !M.matchProduct(empty, 'Among Us: 4-Pack', null));

  // Keys are normalized store titles; a raw title would silently never match.
  const badKeys = Object.keys(M.ALIASES).filter(k => M.normalize(k) !== k);
  check('every ALIASES key is already normalized', badKeys.length === 0, badKeys.join(', '));
}

// --- One name, two games -----------------------------------------------------
//
// GOG sells the original under the name Steam uses for the remake. Owning the
// remake must not put a badge on the original: Hidden mode would remove it.
{
  const elsewhere = global.location;
  const [GOG, GMG] = ['www.gog.com', 'www.greenmangaming.com'].map(hostname => {
    global.location = { hostname };
    return loadUserscript(['buildIndex', 'matchProduct', 'store']);
  });
  global.location = elsewhere;
  const match = (script, title, ...games) =>
    script.matchProduct(script.buildIndex({ ownedAppIds: [], games }), title, null);

  for (const [title, other, own, shop = GOG] of [
    // the store's title, Steam's other game, and the store's game on Steam
    ['Resident Evil',   [304240, 'Resident Evil'],   [4249100, 'Resident Evil (1996)']],
    ['Resident Evil 2', [883710, 'Resident Evil 2'], [4249110, 'Resident Evil 2 (1998)']],
    ['Resident Evil 3', [952060, 'Resident Evil 3'], [4249120, 'Resident Evil 3 Nemesis (1999)']],
    ['XIII',            [1154790, 'XIII'],           [1170760, 'XIII - Classic']],
    ['Screamer',        [2814990, 'Screamer'],       [697580, 'Screamer']],
    ['Leylines',        [529770, 'Ley Lines'],       [585820, 'Leylines']],
    ['Revenant',        [2317510, 'Revenant'],       null],
    ['FINAL FANTASY VII', [3837340, 'FINAL FANTASY VII'], [39140, 'FINAL FANTASY VII'], GMG],
  ]) {
    const there = `${title} on ${shop.store.host}`;
    check(`-      ${there} is not Steam's ${other[0]}`, !match(shop, title, other));
    if (own) check(`alias  ${there} is Steam's ${own[0]}`, match(shop, title, other, own)?.certain === true);
    check(`exact  ${title} elsewhere is Steam's ${other[0]}`, match(M, title, other)?.tier === 'exact');
  }
  check('alias  the remaster still counts on GOG, under its own name',
    match(GOG, 'Resident Evil HD REMASTER', [304240, 'Resident Evil'])?.certain === true);

  const badKeys = [GOG, GMG].flatMap(shop => Object.keys(shop.store.namesakes)).filter(k => M.normalize(k) !== k);
  check('every namesakes key is already normalized', badKeys.length === 0, badKeys.join(', '));

  // The same mix-up through the edition rule, and in both directions.
  for (const [older, newer] of [
    ['System Shock: Enhanced Edition', 'System Shock'],
    ['Layers of Fear Digital Deluxe', 'Layers of Fear'],
    ['Worms Reloaded: Game of the Year Edition', 'Worms'],
  ]) {
    check(`-      ${newer}, owning ${older}`, !match(M, newer, [1, older]));
    check(`-      ${older}, owning ${newer}`, !match(M, older, [1, newer]));
    check(`exact  ${older}, owning it`, match(M, older, [1, older])?.tier === 'exact');
  }
}

// --- Character handling ------------------------------------------------------
//
// These silently poison matching: NFKD expands "™" into the letters TM, and a
// dropped apostrophe is one of the commonest differences between the stores.
const NORMALISATION = [
  ['Pokémon Trading Card Game',        'pokemon trading card game'],
  ['Ōkami HD',                          'okami hd'],
  ['Sid Meier’s Civilization VI',       'sid meiers civilization vi'],
  ['Sid Meiers Civilization VI',             'sid meiers civilization vi'],
  ['The Witcher® 3',                    'the witcher 3'],
  ['Command & Conquer',                      'command and conquer'],
  ['Tom Clancy’s Splinter Cell™',  'tom clancys splinter cell'],
];

for (const [input, want] of NORMALISATION) {
  const got = M.normalize(input);
  check(`norm   ${input}`, got === want, `normalises to "${got}", expected "${want}"`);
}

const total = passed + failures.length;
console.log(`\n${passed}/${total} passed`);

if (failures.length) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  ${f.name}${f.detail ? '\n    ' + f.detail : ''}`);
  process.exit(1);
}
