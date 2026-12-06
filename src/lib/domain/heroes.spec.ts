import { describe, expect, it } from 'vitest';
import { DOTA_HEROES, findHero, heroDisplayName, HERO_OPTIONS } from './heroes';

describe('hero catalogue', () => {
	it('has unique ids and names', () => {
		const ids = DOTA_HEROES.map((hero) => hero.id);
		const names = DOTA_HEROES.map((hero) => hero.name);

		expect(new Set(ids).size).toBe(DOTA_HEROES.length);
		expect(new Set(names).size).toBe(DOTA_HEROES.length);
		expect(ids).toContain(1);
		expect(ids).toContain(127);
	});

	it('offers an alphabetical select list with every hero', () => {
		expect(HERO_OPTIONS).toHaveLength(DOTA_HEROES.length);
		expect(HERO_OPTIONS[0]?.name).toBe('Abaddon');
		expect(findHero(127)?.name).toBe('Kez');
	});

	it('falls back for unknown or stored hero names', () => {
		expect(heroDisplayName(10)).toBe('Morphling');
		expect(heroDisplayName(10, 'Custom name')).toBe('Custom name');
		expect(heroDisplayName(999)).toBe('Hero 999');
	});
});
