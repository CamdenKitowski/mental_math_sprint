# Arithmetic Sprint

A focused mental-math game built with React and TypeScript. Configure operand
ranges, choose addition, subtraction, multiplication, or division, and race a
30-second, 1-minute, 2-minute, 5-minute, or 10-minute clock.

Every valid answer is submitted with Esc and advances to the next problem.
Correctness stays hidden while the round is active. When time expires, the app
shows the complete ordered problem log, including the final unanswered prompt,
and saves the run to a duration-specific leaderboard in the app's D1 database,
so scores survive browser restarts, reboots, and new app sessions.

## Run locally

Requires [Bun](https://bun.sh) and Node.js 22.13 or newer (Wrangler and the
test runner still use Node under the hood).

```bash
bun install
bun run dev
```

Run the checks with `bun run lint` and `bun run test`.

Open `http://localhost:3000`.

The app is configured for local use. Leaderboard data is kept in the local
`.wrangler` state directory and survives normal app restarts and reboots.

<img width="825" height="999" alt="Screenshot 2026-09-02 at 8 46 29 PM" src="https://github.com/user-attachments/assets/fdbc6b45-cf8b-42ed-874f-780040bc603e" />
