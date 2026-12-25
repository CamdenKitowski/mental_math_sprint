import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const gameRuns = sqliteTable(
  "game_runs",
  {
    id: text("id").primaryKey(),
    duration: integer("duration").notNull(),
    endedAt: text("ended_at").notNull(),
    score: integer("score").notNull(),
    accuracy: real("accuracy").notNull(),
    averageResponseTimeMs: real("average_response_time_ms"),
    payload: text("payload").notNull(),
  },
  (table) => [index("idx_game_runs_duration").on(table.duration)],
);

export const eightyAttempts = sqliteTable(
  "eighty_attempts",
  {
    id: text("id").primaryKey(),
    endedAt: text("ended_at").notNull(),
    score: integer("score").notNull(),
    payload: text("payload").notNull(),
  },
  (table) => [index("idx_eighty_attempts_ended_at").on(table.endedAt)],
);
