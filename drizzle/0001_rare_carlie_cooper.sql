CREATE TABLE "league_contexts" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"name" text,
	"url" text,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_draft_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"match_id" integer NOT NULL,
	"action_order" integer NOT NULL,
	"is_pick" boolean NOT NULL,
	"hero_id" integer NOT NULL,
	"side" text NOT NULL,
	"team_id" integer,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_match_players" (
	"id" serial PRIMARY KEY NOT NULL,
	"match_id" integer NOT NULL,
	"player_id" integer,
	"open_dota_account_id" integer,
	"player_name" text,
	"player_slot" integer NOT NULL,
	"team_id" integer,
	"side" text NOT NULL,
	"hero_id" integer NOT NULL,
	"lane_role" integer,
	"position" integer,
	"is_win" boolean NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_matches" (
	"id" serial PRIMARY KEY NOT NULL,
	"context_id" integer NOT NULL,
	"series_id" integer,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"url" text,
	"start_time" timestamp with time zone,
	"duration_seconds" integer,
	"radiant_win" boolean NOT NULL,
	"radiant_score" integer,
	"dire_score" integer,
	"radiant_team_id" integer,
	"dire_team_id" integer,
	"open_dota_radiant_team_id" integer,
	"open_dota_dire_team_id" integer,
	"radiant_team_name" text,
	"dire_team_name" text,
	"league_id" integer,
	"warnings" jsonb NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_players" (
	"id" serial PRIMARY KEY NOT NULL,
	"ggd2l_player_id" text,
	"open_dota_account_id" integer,
	"display_name" text,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_series" (
	"id" serial PRIMARY KEY NOT NULL,
	"context_id" integer NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"url" text,
	"label" text,
	"status" text,
	"scheduled_at" timestamp with time zone,
	"warnings" jsonb NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_series_teams" (
	"id" serial PRIMARY KEY NOT NULL,
	"series_id" integer NOT NULL,
	"team_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_teams" (
	"id" serial PRIMARY KEY NOT NULL,
	"context_id" integer NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"name" text,
	"url" text,
	"imported_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "league_draft_actions" ADD CONSTRAINT "league_draft_actions_match_id_league_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."league_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_draft_actions" ADD CONSTRAINT "league_draft_actions_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_match_players" ADD CONSTRAINT "league_match_players_match_id_league_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."league_matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_match_players" ADD CONSTRAINT "league_match_players_player_id_league_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."league_players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_match_players" ADD CONSTRAINT "league_match_players_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matches" ADD CONSTRAINT "league_matches_context_id_league_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."league_contexts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matches" ADD CONSTRAINT "league_matches_series_id_league_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."league_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matches" ADD CONSTRAINT "league_matches_radiant_team_id_league_teams_id_fk" FOREIGN KEY ("radiant_team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matches" ADD CONSTRAINT "league_matches_dire_team_id_league_teams_id_fk" FOREIGN KEY ("dire_team_id") REFERENCES "public"."league_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_series" ADD CONSTRAINT "league_series_context_id_league_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."league_contexts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_series_teams" ADD CONSTRAINT "league_series_teams_series_id_league_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."league_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_series_teams" ADD CONSTRAINT "league_series_teams_team_id_league_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_teams" ADD CONSTRAINT "league_teams_context_id_league_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "public"."league_contexts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "league_contexts_source_idx" ON "league_contexts" USING btree ("source","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_draft_actions_order_idx" ON "league_draft_actions" USING btree ("match_id","action_order");--> statement-breakpoint
CREATE INDEX "league_draft_actions_match_idx" ON "league_draft_actions" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_match_players_slot_idx" ON "league_match_players" USING btree ("match_id","player_slot");--> statement-breakpoint
CREATE INDEX "league_match_players_player_idx" ON "league_match_players" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "league_match_players_account_idx" ON "league_match_players" USING btree ("open_dota_account_id");--> statement-breakpoint
CREATE INDEX "league_match_players_match_idx" ON "league_match_players" USING btree ("match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_matches_source_idx" ON "league_matches" USING btree ("context_id","source","source_id");--> statement-breakpoint
CREATE INDEX "league_matches_context_start_idx" ON "league_matches" USING btree ("context_id","start_time");--> statement-breakpoint
CREATE INDEX "league_matches_series_idx" ON "league_matches" USING btree ("series_id");--> statement-breakpoint
CREATE INDEX "league_matches_radiant_team_idx" ON "league_matches" USING btree ("radiant_team_id");--> statement-breakpoint
CREATE INDEX "league_matches_dire_team_idx" ON "league_matches" USING btree ("dire_team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_players_ggd2l_idx" ON "league_players" USING btree ("ggd2l_player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_players_open_dota_idx" ON "league_players" USING btree ("open_dota_account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_series_source_idx" ON "league_series" USING btree ("context_id","source","source_id");--> statement-breakpoint
CREATE INDEX "league_series_context_idx" ON "league_series" USING btree ("context_id");--> statement-breakpoint
CREATE INDEX "league_series_scheduled_idx" ON "league_series" USING btree ("scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "league_series_teams_pair_idx" ON "league_series_teams" USING btree ("series_id","team_id");--> statement-breakpoint
CREATE INDEX "league_series_teams_series_idx" ON "league_series_teams" USING btree ("series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "league_teams_source_idx" ON "league_teams" USING btree ("context_id","source","source_id");--> statement-breakpoint
CREATE INDEX "league_teams_context_idx" ON "league_teams" USING btree ("context_id");