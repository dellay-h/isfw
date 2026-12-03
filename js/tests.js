// Dev tests: player emulations against one enemy each. Written by the
// dev/tests screen on every edit, but can also be edited by hand.
//
//   id, name
//   enemy     enemy id the emulated player fights
//   target    seconds the fight is expected to take
//   slots     [skill id] equipped skills (their levels come from the kills;
//             specials learned from the kills are active too)
//   kills     { enemy id: n } enemies defeated (n kills each)
//
// The emulated player is a fresh save with these kills: no prestige or
// essence shop items, player level 0, full hp. Results (time, outcome, the
// patch they ran on) stay in the browser, never in this file.
export const TESTS = [

];
