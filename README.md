# Arithmetic Sprint

A focused mental-math game built with React and TypeScript. Configure operand
ranges, choose addition, subtraction, multiplication, or division, and race a
30-second, 1-minute, 2-minute, 5-minute, or 10-minute clock.

Press Esc to submit an answer and move on. A brief glow behind the
next problem is green if you got it right and red if you didn't. When time runs
out you get the full problem log, including the last
unanswered prompt. Every finished round is saved to the app's D1 database, so
scores survive browser restarts, reboots, and new app sessions.

## Pages

- **Sprint**: set up and play a round. Start from Classic, Times tables or
  Challenge, or choose your own operations, ranges and length. Turn on **Sudden
  death** to end the round at your first wrong answer; those rounds
  are ranked with the rest of their category.
- **80 in 8**: a multiple-choice quiz, described below.
- **Missed**: every problem you got wrong in a saved round, most missed first
  and grouped by section. Play a timed round of one section's misses, or of all
  of them together; each has its own ranking.
- **Dashboard**: your rankings, scores and progress in each game, one at a time.

## 80 in 8

A quiz in the style of a trading-firm numeracy test: 80 questions in 8 minutes
over integers, decimals and fractions, four options each, one question at a time
with no going back. A right answer scores +1 and a wrong one −1 or −2 (your
choice, since accounts of the real test differ). Every question you don't reach
in time costs 1 point, and there is no skipping. Pick an option with a click or
the keys 1–4. After each answer the quiz shows the same green or red glow.

Every finished attempt is saved to the same database.

## Dashboard

**Sprint** opens with a ranking and a score chart for the category and round
length you pick, followed by results by operation, your round history and
personal bests. **80 in 8** has your score over time, the quiz's 12 skills, pace
through the quiz and your most recent misses. Each is where you clear that
game's history.

You can narrow any view to the last 10 or 30 rounds.

## The 3D look

The pages sit in a 3D scene, drawn with WebGL, that moves as you go from one to
the next. If WebGL isn't available the app uses a flat background and everything
else works the same; add `?nogl` to the address to see that version. With reduced
motion turned on in your system settings, the animations are off.

## Run locally

Requires [Bun](https://bun.sh) and Node.js 22.13 or newer (Wrangler and the
test runner still use Node under the hood).

```bash
bun install
bun run dev
```

Open `http://localhost:3000`.

Run the checks with `bun run lint` and `bun run test`.

The app is configured for local use. Saved rounds and quiz attempts are kept in
the local `.wrangler` state directory and survive normal app restarts and reboots.

<img width="825" height="999" alt="Screenshot 2026-09-02 at 8 46 29 PM" src="https://github.com/user-attachments/assets/fdbc6b45-cf8b-42ed-874f-780040bc603e" />
