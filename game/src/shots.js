// The autopilot: plays the game by its own rules so a screenshot can be staged without
// a human at the keyboard. It follows the same goals a player would - gear before the
// danger that needs it, the tablet before the deep pass, the quest, then the way home -
// and it heals, throws and fights when it has to. Used only for ?shot= scenes.

import { adjacentFoe, currentGoal, nearestFoeInRange, pathTo, step } from './world.js';
import { SCREEN_OVER, SCREEN_PLAY } from './render.js';

function moveAlong(world, rnd, tx, ty, blockFoes = false) {
  // Walk straight at the goal, through foes: stepping onto a foe attacks it. Routing
  // around a chasing foe only makes it mirror every sidestep, forever.
  const path = pathTo(world, tx, ty, blockFoes);
  if (!path || path.length === 0) {
    step(world, rnd, { type: 'wait' });
    return;
  }
  const [nx, ny] = path[0];
  step(world, rnd, { type: 'move', dx: nx - world.player.x, dy: ny - world.player.y });
}

/** Play until `stop(world)` is true, the run ends, or maxTurns pass. */
export function drive(world, rnd, stop, maxTurns = 4000) {
  let turns = 0;
  while (!world.over && !stop(world) && turns < maxTurns) {
    turns += 1;
    const p = world.player;
    const region = world.regions[p.region];
    if (p.hp <= 12 && p.herbs > 0) {
      step(world, rnd, { type: 'herb' });
      continue;
    }
    const foe = adjacentFoe(world);
    if (foe) {
      step(world, rnd, { type: 'move', dx: Math.sign(foe.x - p.x), dy: Math.sign(foe.y - p.y) });
      continue;
    }
    const ranged = nearestFoeInRange(world, region);
    if (ranged && p.stones > 0 && (p.hp < p.maxHp || ranged.kind === 'beast')) {
      step(world, rnd, { type: 'throw' });
      continue;
    }
    const herb = p.hp < 18 ? region.items.find((it) => it.kind === 'herb') : null;
    const stones = p.stones === 0 ? region.items.find((it) => it.kind === 'stones') : null;
    const detour = herb ?? stones;
    if (detour) {
      moveAlong(world, rnd, detour.x, detour.y);
      continue;
    }
    const goal = currentGoal(world);
    if (!goal) {
      step(world, rnd, { type: 'wait' });
      continue;
    }
    if ((goal.what === 'down' || goal.what === 'up') && p.x === goal.x && p.y === goal.y) {
      step(world, rnd, { type: 'stairs' });
      continue;
    }
    moveAlong(world, rnd, goal.x, goal.y);
  }
  return { turns, stopped: stop(world), over: world.over };
}

/**
 * Stage one scene for a screenshot. Returns the screen to paint, and the world is
 * left standing in that scene.
 */
export function stageShot(name, world, rnd) {
  if (name === 'start') {
    return { screen: SCREEN_PLAY };
  }
  if (name === 'encounter') {
    // Stop the moment a foe stands next to the player: a real tactical choice,
    // not a screenshot taken just after a kill with nothing in frame.
    drive(world, rnd, (w) => adjacentFoe(w) !== null, 800);
    return { screen: SCREEN_PLAY };
  }
  if (name === 'return') {
    drive(world, rnd, (w) => w.questDone && w.passChanged && w.player.region <= 3, 4000);
    return { screen: SCREEN_PLAY };
  }
  if (name === 'end') {
    drive(world, rnd, (w) => w.over, 6000);
    return { screen: SCREEN_OVER };
  }
  throw new Error(`unknown shot: ${name}`);
}
