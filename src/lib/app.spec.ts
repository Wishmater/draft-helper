import { describe, expect, it } from 'vitest';
import { appDescription, appName, planUrl, repositoryUrl } from './app';

describe('app metadata', () => {
	it('provides a name, description, and repository links', () => {
		expect(appName).toBe('Draft Helper');
		expect(appDescription.length).toBeGreaterThan(0);
		expect(repositoryUrl).toMatch(/^https:\/\/github\.com\//);
		expect(planUrl).toBe(`${repositoryUrl}/blob/main/plan.md`);
	});
});
