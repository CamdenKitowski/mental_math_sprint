CREATE TABLE `game_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`duration` integer NOT NULL,
	`ended_at` text NOT NULL,
	`score` integer NOT NULL,
	`accuracy` real NOT NULL,
	`average_response_time_ms` real,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_game_runs_duration` ON `game_runs` (`duration`);