// Enemy power: tier power levels and enemy profiles. Written by the
// dev/enemies screen on every edit, but can also be edited by hand.
//
//   { kind: 'tier', tier, base }      power level of a tier: the base
//                                     attributes of every enemy of that tier
//                                     that has a profile (keys: data.js ATTRS)
//   { kind: 'tier', tier, mult }      every tier but tier 1: tier 1's base
//                                     attributes x mult (tier 2 mult 5 = 5x
//                                     tier 1); also multiplies the base of
//                                     every action of its enemies (hits,
//                                     shields...): damage and magic power
//                                     are not tier attributes
//   { kind: 'profile', id, name, mult, add, skills }
//                                     an enemy profile: each attribute =
//                                     tier base x mult (default 1) + add
//                                     (default 0); the enemy's own base is
//                                     added on top. Damage / magic power:
//                                     mult is a % on hits (2 = +100%), add
//                                     is points. skills [{ skill, level }]:
//                                     every enemy with the profile has them
//   { kind: 'rank', rank, bonus }     elites / bosses: +bonus (0.5 = +50%)
//                                     on the base stats (tier power x
//                                     profile), before the enemy's own
//                                     extra attributes and its skills, and
//                                     on the base of its actions
export const POWER = [
  { kind: 'tier', tier: 1, base: { maxHp: 20, attackSpeed: 0, maxMana: 4, manaRegen: 0.5 } },
  { kind: 'profile', id: 'default', name: 'default', mult: { magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M03', level: 1 }] },
  { kind: 'profile', id: 'defensive', name: 'defensive', mult: { maxHp: 1.8, damage: 0.6, magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M03', level: 1 }] },
  { kind: 'profile', id: 'offensive', name: 'offensive', mult: { maxHp: 0.6, damage: 2, magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M03', level: 1 }] },
  { kind: 'profile', id: 'exploder', name: 'exploder', mult: { damage: 1, maxHp: 2, magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M01', level: 1 }] },
  { kind: 'profile', id: 'quick', name: 'quick', mult: { magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M03', level: 1 }, { skill: 'M02', level: 1 }] },
  { kind: 'rank', rank: 'elite', bonus: 0.5 },
  { kind: 'rank', rank: 'boss', bonus: 1 },
  { kind: 'tier', tier: 2, mult: 4.7 },
  { kind: 'tier', tier: 3, mult: 12 },
  { kind: 'profile', id: 'tank', name: 'tank', mult: { maxHp: 2.5, damage: 0.4, magicPower: 0, maxMana: 0, manaRegen: 0 }, add: {}, skills: [{ skill: 'M03', level: 1 }] },
  { kind: 'profile', id: 'magic', name: 'default magic', mult: { damage: 0.2 }, add: {}, skills: [{ skill: 'M03', level: 1 }, { skill: 'M05', level: 1 }] },
];
