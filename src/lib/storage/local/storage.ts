/**
 * Browser-only anonymous workspace persistence.
 *
 * Every public function is safe during SSR and in Node tests: when no storage
 * is available (or access throws, as in some private browsing modes), reads
 * return empty and writes report failure instead of throwing.
 */

import type { Workspace } from '../../domain/workspace';
import { parseStoredWorkspace, serializeWorkspace, type WorkspaceParseOptions } from './workspace';

export const WORKSPACE_STORAGE_KEY = 'draft-helper.workspace';

export interface WorkspaceStorageOptions {
	key?: string;
	/** Inject a Storage-like object in tests; omit to use `window.localStorage`. */
	storage?: Storage | null;
}

export interface LoadedWorkspace {
	workspace?: Workspace;
	warnings: string[];
	migratedFrom?: number;
}

export function loadWorkspace(
	options: WorkspaceStorageOptions & WorkspaceParseOptions = {}
): LoadedWorkspace {
	const storage = resolveStorage(options);
	if (!storage) return { warnings: [] };

	let serialized: string | null;
	try {
		serialized = storage.getItem(options.key ?? WORKSPACE_STORAGE_KEY);
	} catch {
		return { warnings: ['Local storage could not be read.'] };
	}

	if (serialized === null) return { warnings: [] };

	const result = parseStoredWorkspace(serialized, options);
	if (!result.ok) return { warnings: result.warnings };

	return {
		workspace: result.workspace,
		warnings: result.warnings,
		migratedFrom: result.migratedFrom
	};
}

export function saveWorkspace(
	workspace: Workspace,
	options: WorkspaceStorageOptions = {}
): boolean {
	const storage = resolveStorage(options);
	if (!storage) return false;

	try {
		storage.setItem(options.key ?? WORKSPACE_STORAGE_KEY, serializeWorkspace(workspace));
		return true;
	} catch {
		return false;
	}
}

export function clearWorkspace(options: WorkspaceStorageOptions = {}): boolean {
	const storage = resolveStorage(options);
	if (!storage) return false;

	try {
		storage.removeItem(options.key ?? WORKSPACE_STORAGE_KEY);
		return true;
	} catch {
		return false;
	}
}

function resolveStorage(options: WorkspaceStorageOptions): Storage | null {
	if (options.storage !== undefined) return options.storage;
	if (typeof window === 'undefined') return null;

	try {
		return window.localStorage;
	} catch {
		return null;
	}
}
