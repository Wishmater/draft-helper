import { describe, expect, it } from 'vitest';
import {
	appDescription,
	appName,
	dota2Url,
	ggd2lUrl,
	openDotaUrl,
	planUrl,
	repositoryUrl
} from './app';

describe('app metadata', () => {
	it('provides a name, description, and repository links', () => {
		expect(appName).toBe('Draft Helper');
		expect(appDescription.length).toBeGreaterThan(0);
		expect(repositoryUrl).toMatch(/^https:\/\/github\.com\//);
		expect(planUrl).toBe(`${repositoryUrl}/blob/main/plan.md`);
	});

	it('provides public source attribution links', () => {
		expect(ggd2lUrl).toBe('https://us.ggd2l.com');
		expect(openDotaUrl).toBe('https://www.opendota.com');
		expect(dota2Url).toBe('https://www.dota2.com');
	});
});
