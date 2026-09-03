# Arithmetic Sprint

A focused mental-math game built with React and TypeScript. Configure operand
ranges, choose addition, subtraction, multiplication, or division, and race a
30-second, 1-minute, 2-minute, 5-minute, or 10-minute clock.

Every valid answer is submitted with Enter and advances to the next problem.
Correctness stays hidden while the round is active. When time expires, the app
shows the complete ordered problem log, including the final unanswered prompt,
and saves the run to a duration-specific personal leaderboard in local storage.

## Run locally

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Verify

```bash
npm test
npm run lint
npx tsc --noEmit
```

`npm test` builds the production app and runs the rendered-page, game-domain,
and history-persistence suites.
