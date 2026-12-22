export const VERSION       = '__VERSION__'; // filled in by the build, from header.txt
export const STORE_KEY     = 'steamowned.library.v1';
export const UPDATE_KEY    = 'steamowned.update.v1';
export const SETTINGS_KEY  = 'steamowned.settings.v1';
export const UPDATE_EVERY  = 24 * 60 * 60 * 1000;
export const LOG           = '[HB Steam]';
export const STALE_AFTER   = 24 * 60 * 60 * 1000; // background refresh after a day
export const SCAN_DEBOUNCE = 250;
export const REQ_TIMEOUT   = 30000;

// l=english: the page names games in its own language, and stores are matched in English.
export const URL_GAMES_HTML = 'https://steamcommunity.com/my/games?tab=all&l=english';
export const URL_GAMES_XML  = 'https://steamcommunity.com/my/games?tab=all&xml=1';
export const URL_COMMUNITY = 'https://steamcommunity.com/';
export const URL_DEEP_PATH = 'https://steamcommunity.com/login/home/';
export const URL_MY_REDIR  = 'https://steamcommunity.com/my/';
export const URL_USERDATA  = 'https://store.steampowered.com/dynamicstore/userdata/';
export const URL_OWNED_API = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/';
export const URL_LOGIN     = 'https://steamcommunity.com/login/home/'; // not the store's: the library is read from here
export const URL_ISSUES    = 'https://github.com/ibrahim-mousa/game-ownership-checker/issues/new';
export const URL_SCRIPT    = 'https://raw.githubusercontent.com/ibrahim-mousa/game-ownership-checker/master/owned-on-steam.user.js';

export const log  = (...a) => console.log(LOG, ...a);
export const warn = (...a) => console.warn(LOG, ...a);
