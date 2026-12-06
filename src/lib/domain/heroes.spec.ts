import { describe, expect, it } from 'vitest';
import { DOTA_HEROES, findHero, heroDisplayName, HERO_OPTIONS } from './heroes';

/**
 * Canonical OpenDota `hero_id` values from the 2026-12-06 constants snapshot.
 * Ids are intentionally non-sequential; this literal guards completeness and
 * prevents a future edit from silently renumbering any hero again.
 */
const CANONICAL_HERO_IDS = [
	1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28,
	29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52,
	53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76,
	77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100,
	101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 119, 120, 121, 123, 126,
	128, 129, 131, 135, 136, 137, 138, 145, 155
];

describe('hero catalogue', () => {
	it('matches the current OpenDota hero id snapshot', () => {
		expect(DOTA_HEROES.map((hero) => hero.id)).toEqual(CANONICAL_HERO_IDS);
		expect(DOTA_HEROES).toHaveLength(127);
	});

	it('has unique ids and canonical names', () => {
		const names = DOTA_HEROES.map((hero) => hero.name);

		expect(new Set(names).size).toBe(DOTA_HEROES.length);
		expect(findHero(1)?.name).toBe('Anti-Mage');
		expect(findHero(23)?.name).toBe('Kunkka');
		expect(findHero(25)?.name).toBe('Lina');
		expect(findHero(76)?.name).toBe('Outworld Devourer');
		expect(findHero(109)?.name).toBe('Terrorblade');
		expect(findHero(114)?.name).toBe('Monkey King');
	});

	it('keeps canonical ids for newer heroes instead of sequential slots', () => {
		expect(findHero(119)?.name).toBe('Dark Willow');
		expect(findHero(120)?.name).toBe('Pangolier');
		expect(findHero(121)?.name).toBe('Grimstroke');
		expect(findHero(123)?.name).toBe('Hoodwink');
		expect(findHero(126)?.name).toBe('Void Spirit');
		expect(findHero(128)?.name).toBe('Snapfire');
		expect(findHero(129)?.name).toBe('Mars');
		expect(findHero(131)?.name).toBe('Ring Master');
		expect(findHero(135)?.name).toBe('Dawnbreaker');
		expect(findHero(136)?.name).toBe('Marci');
		expect(findHero(137)?.name).toBe('Primal Beast');
		expect(findHero(138)?.name).toBe('Muerta');
		expect(findHero(145)?.name).toBe('Kez');
		expect(findHero(155)?.name).toBe('Largo');

		expect(findHero(121)?.name).not.toBe('Mars');
		expect(findHero(127)).toBeUndefined();
	});

	it('offers an alphabetical select list with every hero', () => {
		expect(HERO_OPTIONS).toHaveLength(DOTA_HEROES.length);
		expect(HERO_OPTIONS[0]?.name).toBe('Abaddon');
		expect(HERO_OPTIONS.at(-1)?.name).toBe('Zeus');
		expect(findHero(155)?.name).toBe('Largo');
	});

	it('falls back for unknown or stored hero names', () => {
		expect(heroDisplayName(10)).toBe('Morphling');
		expect(heroDisplayName(10, 'Custom name')).toBe('Custom name');
		expect(heroDisplayName(999)).toBe('Hero 999');
	});
});
