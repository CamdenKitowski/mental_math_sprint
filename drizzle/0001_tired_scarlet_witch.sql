CREATE TABLE `eighty_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`ended_at` text NOT NULL,
	`score` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_eighty_attempts_ended_at` ON `eighty_attempts` (`ended_at`);