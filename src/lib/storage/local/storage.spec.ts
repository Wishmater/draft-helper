import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace } from './workspace';
import { clearWorkspace, loadWorkspace, saveWorkspace, WORKSPACE_STORAGE_KEY } from './storage';

const NOW = '2026-12-06T12:00:00.000Z';

class MemoryStorage implements Storage {
	private items = new Map<string, string>();

	get length(): number {
		return this.items.size;
	}

	clear(): void {
		this.items.clear();
	}

	getItem(key: string): string | null {
		return this.items.get(key) ?? null;
	}

	key(index: number): string | null {
		return [...this.items.keys()][index] ?? null;
	}

	removeItem(key: string): void {
		this.items.delete(key);
	}

	setItem(key: string, value: string): void {
		this.items.set(key, value);
	}
}

function throwingStorage(): Storage {
	return {
		length: 0,
		clear: () => undefined,
		getItem: () => {
			throw new Error('blocked');
		},
		key: () => null,
		removeItem: () => {
			throw new Error('blocked');
		},
		setItem: () => {
			throw new Error('blocked');
		}
	};
}

describe('workspace storage adapter', () => {
	it('saves, loads, and clears a workspace', () => {
		const storage = new MemoryStorage();
		const workspace = createEmptyWorkspace({ id: 'workspace-1', name: 'Prep', now: NOW });

		expect(saveWorkspace(workspace, { storage })).toBe(true);
		expect(storage.getItem(WORKSPACE_STORAGE_KEY)).not.toBeNull();

		const loaded = loadWorkspace({ storage, now: NOW });
		expect(loaded.workspace).toEqual(workspace);
		expect(loaded.warnings).toEqual([]);

		expect(clearWorkspace({ storage })).toBe(true);
		expect(loadWorkspace({ storage }).workspace).toBeUndefined();
	});

	it('is safe when storage is unavailable, as during SSR', () => {
		const workspace = createEmptyWorkspace({ id: 'workspace-1', now: NOW });

		expect(loadWorkspace()).toEqual({ warnings: [] });
		expect(loadWorkspace({ storage: null }).workspace).toBeUndefined();
		expect(saveWorkspace(workspace, { storage: null })).toBe(false);
		expect(clearWorkspace({ storage: null })).toBe(false);
	});

	it('reports a corrupted stored value instead of throwing', () => {
		const storage = new MemoryStorage();
		storage.setItem(WORKSPACE_STORAGE_KEY, '{');

		const loaded = loadWorkspace({ storage });

		expect(loaded.workspace).toBeUndefined();
		expect(loaded.warnings[0]).toContain('JSON');
	});

	it('swallows blocked storage access', () => {
		const storage = throwingStorage();
		const workspace = createEmptyWorkspace({ id: 'workspace-1', now: NOW });

		expect(loadWorkspace({ storage }).warnings).toEqual(['Local storage could not be read.']);
		expect(saveWorkspace(workspace, { storage })).toBe(false);
		expect(clearWorkspace({ storage })).toBe(false);
	});

	it('supports a custom storage key', () => {
		const storage = new MemoryStorage();
		const workspace = createEmptyWorkspace({ id: 'workspace-1', now: NOW });

		expect(saveWorkspace(workspace, { storage, key: 'custom-key' })).toBe(true);
		expect(storage.getItem('custom-key')).not.toBeNull();
		expect(loadWorkspace({ storage, key: 'custom-key' }).workspace).toEqual(workspace);
	});
});
