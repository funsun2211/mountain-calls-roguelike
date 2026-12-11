# When the Mountain Calls

[![make.fun](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)
[![rank](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890/funsun2211/mountain-calls-roguelike/rank.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)
[![reward](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890/funsun2211/mountain-calls-roguelike/reward.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)

An original ASCII roguelike for [make.fun's "When the Mountain Calls" bounty](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890). A seeded mountain pass of nine connected regions, one `@` adventurer on keyboard turns, one quest per seed, and a pass that changes behind you once the quest is done.

## The game

Every seed deals one quest: **recover the Sun Relic**, **break the mountain's curse**, or **drive out the beast** in Region 9. A stone tablet in Region 2 tells the truth about the quest — read it before you go deep.

The gear you find opens the way:

- **Torch** (Region 3) — wolves keep their distance, and it lights the Dark Hollow (Region 4).
- **Rope** (Region 5) — the only way across the chasm in Region 6.
- **Warm cloak** (Region 6) — stops the cold at the falls (Region 7).

Finish the quest and the pass changes behind you: rockfalls block the old way and new foes move in. Come home to Region 1 with the quest done to win. Death ends the run, and the run reports its outcome.

## How to play

Serve it locally (Node 22) and open http://localhost:8080 — no build step, no network request, it plays offline in desktop Chrome:

```
node serve.ts
```

Or open `game/index.html` straight from the files.

| Key | Does |
| --- | --- |
| Arrows / WASD / HJKL | Move, one turn at a time (bump a foe to attack) |
| `.` | Wait a turn |
| `T` | Throw a stone (3 damage, range 4) |
| `U` | Use a herb (+6 HP) |
| `Enter` | Use stairs (`<` up, `>` down) |
| `P` | Pause |
| `R` | New seed after the run ends |

`?seed=N` fixes the pass. `?shot=start|encounter|return|end&seed=N` stages a scene for a screenshot instead of running the loop.

## Files

```
game/
  index.html        the page: one canvas, one status line
  src/
    config.js       numbers, names, colours, the three quests
    random.js       the seeded random source (mulberry32)
    world.js        the pass: generation, turns, combat, the quest, the changed pass
    render.js       the canvas: map, side panel, title, pause, game over
    input.js        keyboard and pointer, one press is one turn
    shots.js        the autopilot that stages screenshot scenes
    main.js         boot and the loop
main.ts             hands the entry in: copies game/ and screenshots/ to /output,
                    writes /output/dossier.json with the vendored make.fun library
serve.ts            a tiny static server for local play
shots.json          the four screenshot scenes and their seeds
vendor/
  makefun-game.ts   make.fun's game library, unchanged
```

## Credits

All art is original ASCII drawn by the game's own code — no third-party assets, no fonts beyond the system monospace. Written for the make.fun bounty above.
