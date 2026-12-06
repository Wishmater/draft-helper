import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { describe, expect, it } from 'vitest';
import * as schema from './schema';
import { providerCache } from './schema';

const DRIZZLE_KIT_BIN = join(process.cwd(), 'node_modules', 'drizzle-kit', 'bin.cjs');

describe('PGlite migration CLI', () => {
	it('creates a missing nested data directory before migrating', async () => {
		const tempRoot = mkdtempSync(join('/tmp/opencode', 'draft-helper-cli-migrate-'));
		const dataDir = join(tempRoot, 'missing', 'parents', 'pglite');

		try {
			const result = spawnSync(process.execPath, [DRIZZLE_KIT_BIN, 'migrate'], {
				cwd: process.cwd(),
				env: {
					...process.env,
					PROVIDER_CACHE_BACKEND: 'pglite',
					PGLITE_DATA_DIR: dataDir,
					VERCEL: '',
					DATABASE_URL: ''
				},
				encoding: 'utf8',
				timeout: 60_000
			});

			if (result.error) throw result.error;
			if (result.status !== 0) {
				throw new Error(
					`drizzle-kit migrate failed with status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`
				);
			}

			expect(result.status).toBe(0);

			const client = new PGlite(dataDir);
			try {
				const db = drizzle(client, { schema });
				const rows = await db.select().from(providerCache);
				expect(rows).toEqual([]);
			} finally {
				await client.close();
			}
		} finally {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	}, 60_000);
});
