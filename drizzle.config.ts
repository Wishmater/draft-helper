import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	schema: './src/lib/server/storage/db/schema.ts',
	out: './drizzle',
	dialect: 'postgresql',
	// Only `db:migrate` needs a real URL. `db:generate` reads the schema alone.
	dbCredentials: { url: process.env.DATABASE_URL ?? '' },
	strict: true,
	verbose: true
});
