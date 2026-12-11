// The world: nine seeded regions, one quest, gear that gates danger, and a pass that
// changes behind you. One keyboard action is one turn; every foe then takes its turn.
// Nothing here touches the screen: render.js draws the state this file keeps.

import { FOES, GEAR, HERB_HEAL, MAP, PLAYER, QUESTS, REGIONS, STONE_DAMAGE, STONE_RANGE } from './config.js';
import { createRandom, int, pick, shuffle } from './random.js';

const WALL = '#';
const FLOOR = '.';
const TREE = 'T';
const ROCK = 'o';
const CHASM = '~';
const RUBBLE = '%';

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < MAP.w && y < MAP.h;
}

/** A straight line of tiles between two points, for a thrown stone's path. */
function lineTiles(x0, y0, x1, y1) {
  const tiles = [];
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  for (;;) {
    tiles.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return tiles;
}

/** Breadth-first steps from (sx, sy) to (tx, ty) on passable tiles, or null. */
function findPath(region, sx, sy, tx, ty, gear, blockFoes) {
  if (sx === tx && sy === ty) return [];
  const key = (x, y) => y * MAP.w + x;
  const prev = new Map([[key(sx, sy), null]]);
  const queue = [[sx, sy]];
  const passable = (x, y) => {
    if (!inBounds(x, y)) return false;
    const t = region.tiles[y][x];
    if (t === WALL || t === TREE || t === ROCK) return false;
    if (t === CHASM && !gear.rope) return false;
    if (blockFoes && region.foes.some((f) => f.x === x && f.y === y && f.hp > 0)) return false;
    return true;
  };
  while (queue.length > 0) {
    const [x, y] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (!passable(nx, ny)) continue;
      const k = key(nx, ny);
      if (prev.has(k)) continue;
      prev.set(k, [x, y]);
      if (nx === tx && ny === ty) {
        const path = [];
        let cur = [nx, ny];
        while (cur) {
          path.unshift(cur);
          cur = prev.get(key(cur[0], cur[1]));
        }
        return path.slice(1);
      }
      queue.push([nx, ny]);
    }
  }
  return null;
}

/** One region: rooms joined by corridors, its stairs, its danger and what it holds. */
/** The whole pass must be walkable: clear any tree or rock that seals a pocket of floor. */
function ensureConnected(region) {
  const passable = (x, y) => {
    if (!inBounds(x, y)) return false;
    const t = region.tiles[y][x];
    return t !== WALL && t !== TREE && t !== ROCK; // rope assumed: a chasm is crossable
  };
  for (;;) {
    const seen = new Set([region.up.y * MAP.w + region.up.x]);
    const queue = [[region.up.x, region.up.y]];
    while (queue.length > 0) {
      const [x, y] = queue.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (!passable(nx, ny) || seen.has(ny * MAP.w + nx)) continue;
        seen.add(ny * MAP.w + nx);
        queue.push([nx, ny]);
      }
    }
    let cleared = 0;
    for (let y = 1; y < MAP.h - 1; y += 1) {
      for (let x = 1; x < MAP.w - 1; x += 1) {
        if (region.tiles[y][x] !== FLOOR || seen.has(y * MAP.w + x)) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const t = region.tiles[y + dy][x + dx];
          if (t === TREE || t === ROCK) {
            region.tiles[y + dy][x + dx] = FLOOR;
            cleared += 1;
          }
        }
      }
    }
    if (cleared === 0) return;
  }
}

function genRegion(rnd, index, quest) {
  const tiles = Array.from({ length: MAP.h }, () => Array(MAP.w).fill(WALL));
  const rooms = [];
  const corridorTiles = new Set();
  for (let n = 0; n < 6; n += 1) {
    const w = 6 + int(rnd, 9);
    const h = 4 + int(rnd, 5);
    const x = 1 + int(rnd, MAP.w - w - 2);
    const y = 1 + int(rnd, MAP.h - h - 2);
    for (let yy = y; yy < y + h; yy += 1) {
      for (let xx = x; xx < x + w; xx += 1) tiles[yy][xx] = FLOOR;
    }
    rooms.push({ x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2) });
  }
  const carve = (x, y) => {
    if (inBounds(x, y) && tiles[y][x] === WALL) tiles[y][x] = FLOOR;
    if (inBounds(x, y)) corridorTiles.add(y * MAP.w + x);
  };
  for (let i = 1; i < rooms.length; i += 1) {
    let [x, y] = [rooms[i - 1].cx, rooms[i - 1].cy];
    const [tx, ty] = [rooms[i].cx, rooms[i].cy];
    while (x !== tx) { carve(x, y); x += Math.sign(tx - x); }
    while (y !== ty) { carve(x, y); y += Math.sign(ty - y); }
    carve(x, y);
  }
  const floorTiles = [];
  for (let y = 1; y < MAP.h - 1; y += 1) {
    for (let x = 1; x < MAP.w - 1; x += 1) {
      if (tiles[y][x] === FLOOR) floorTiles.push([x, y]);
    }
  }
  const far = (from) => floorTiles.reduce((best, t) => {
    const d = Math.abs(t[0] - from[0]) + Math.abs(t[1] - from[1]);
    const bd = Math.abs(best[0] - from[0]) + Math.abs(best[1] - from[1]);
    return d > bd ? t : best;
  });
  const region = {
    index,
    name: REGIONS[index].name,
    danger: REGIONS[index].danger,
    tiles,
    rooms,
    dark: index === 3,
    cold: index === 6,
    foes: [],
    items: [],
    tablet: null,
    site: null,
    up: null,
    down: null,
    changed: false,
    rubble: [],
  };
  // Stairs: down far from up, so every region is a crossing, not a step.
  const upRoom = rooms[0];
  region.up = { x: upRoom.cx, y: upRoom.cy };
  const downAt = far([upRoom.cx, upRoom.cy]);
  region.down = { x: downAt[0], y: downAt[1] };
  // Theme dressing: trees in the green regions, rocks on the scree, a chasm band at Region 6.
  // Dressing stays inside rooms, never in a corridor: corridors are one tile wide, and a
  // tree in one would seal the pass.
  const scatter = (glyph, count, where) => {
    const roomTiles = [];
    for (const room of rooms) {
      for (let y = room.y; y < room.y + room.h; y += 1) {
        for (let x = room.x; x < room.x + room.w; x += 1) roomTiles.push([x, y]);
      }
    }
    const spots = shuffle(rnd, roomTiles.filter(([x, y]) => !corridorTiles.has(y * MAP.w + x) && where([x, y])));
    for (let i = 0; i < Math.min(count, spots.length); i += 1) {
      const [x, y] = spots[i];
      if ((x === region.up.x && y === region.up.y) || (x === region.down.x && y === region.down.y)) continue;
      tiles[y][x] = glyph;
    }
  };
  if (index <= 1) scatter(TREE, 26, () => true);
  if (index === 4) scatter(ROCK, 20, () => true);
  if (index === 5) {
    const band = 16 + int(rnd, 6);
    for (let x = 1; x < MAP.w - 1; x += 1) {
      tiles[band][x] = CHASM;
      tiles[band + 1][x] = CHASM;
    }
  }
  ensureConnected(region);
  return region;
}

function placeItemsAndFoes(world, rnd) {
  const place = (regionIndex, kind, name, glyph, x, y) => {
    world.regions[regionIndex].items.push({ kind, name, glyph, x, y });
  };
  const freeFloor = (region) => {
    const spots = [];
    for (let y = 1; y < MAP.h - 1; y += 1) {
      for (let x = 1; x < MAP.w - 1; x += 1) {
        if (region.tiles[y][x] !== FLOOR) continue;
        if (region.foes.some((f) => f.x === x && f.y === y)) continue;
        if (region.items.some((it) => it.x === x && it.y === y)) continue;
        if (region.up && region.up.x === x && region.up.y === y) continue;
        if (region.down && region.down.x === x && region.down.y === y) continue;
        spots.push([x, y]);
      }
    }
    return spots;
  };
  const drop = (regionIndex, kind, name, glyph) => {
    const spots = freeFloor(world.regions[regionIndex]);
    if (spots.length === 0) return;
    const [x, y] = pick(rnd, spots);
    place(regionIndex, kind, name, glyph, x, y);
  };
  // The gear the pass demands, each one region before the danger that needs it.
  drop(2, 'gear', 'Torch', GEAR.torch.glyph);
  drop(4, 'gear', 'Rope', GEAR.rope.glyph);
  drop(5, 'gear', 'Warm cloak', GEAR.cloak.glyph);
  // Herbs and stones to find on the way.
  for (const r of [1, 2, 3, 4, 5, 6, 7]) {
    drop(r, 'herb', 'Herb', '+');
    drop(r, 'stones', 'Stones', '*');
  }
  drop(0, 'stones', 'Stones', '*');
  // The true clue, on a stone tablet in Region 2.
  const tabletSpots = freeFloor(world.regions[1]);
  const [tx, ty] = pick(rnd, tabletSpots);
  world.regions[1].tablet = { x: tx, y: ty, read: false };
  // The quest site, in Region 9. For a beast quest the beast itself is the site.
  if (world.quest.site !== 'beast') {
    const siteSpots = freeFloor(world.regions[8]);
    const [sx, sy] = pick(rnd, siteSpots);
    world.regions[8].site = { x: sx, y: sy, kind: world.quest.site };
  }
  // Foes, few early, more and harder later.
  const foePlan = [
    [['crow', 1]],
    [['crow', 2]],
    [['wolf', 1], ['crow', 1]],
    [['wraith', 2]],
    [['sprite', 2], ['wolf', 1]],
    [['wolf', 1]],
    [['wraith', 1], ['sprite', 1]],
    [['wolf', 3]],
    [['wolf', 2]],
  ];
  foePlan.forEach((plan, regionIndex) => {
    const region = world.regions[regionIndex];
    for (const [kind, count] of plan) {
      for (let i = 0; i < count; i += 1) {
        const spots = freeFloor(region);
        if (spots.length === 0) break;
        const [x, y] = pick(rnd, spots);
        const def = FOES[kind];
        region.foes.push({ kind, glyph: def.glyph, name: def.name, x, y, hp: def.hp, maxHp: def.hp, pace: def.pace, notice: def.notice, fearsTorch: def.fearsTorch, attack: def.attack, step: 0 });
      }
    }
  });
  if (world.quest.site === 'beast') {
    const spots = freeFloor(world.regions[8]);
    const [x, y] = pick(rnd, spots);
    const def = FOES.beast;
    world.regions[8].foes.push({ kind: 'beast', glyph: def.glyph, name: def.name, x, y, hp: def.hp, maxHp: def.hp, pace: def.pace, notice: def.notice, fearsTorch: false, attack: def.attack, step: 0 });
  }
}

export function createWorld(seed) {
  const rnd = createRandom(seed);
  const quest = QUESTS[seed % QUESTS.length];
  const world = {
    seed,
    quest,
    clueKnown: false,
    turns: 0,
    kills: 0,
    furthest: 1,
    log: [],
    over: false,
    won: false,
    cause: '',
    questDone: false,
    passChanged: false,
    regions: [],
    player: { x: 0, y: 0, hp: PLAYER.hp, maxHp: PLAYER.hp, herbs: 0, stones: 0, gear: { torch: false, rope: false, cloak: false }, region: 0 },
  };
  for (let i = 0; i < 9; i += 1) world.regions.push(genRegion(rnd, i, quest));
  placeItemsAndFoes(world, rnd);
  const start = world.regions[0].up;
  world.player.x = start.x;
  world.player.y = start.y;
  world.say = (message) => {
    world.log.push(message);
    if (world.log.length > 4) world.log.shift();
  };
  world.say(`Seed ${seed}. Quest: ${quest.name}.`);
  world.say('Reach Region 9, then come home. Arrows or WASD to move.');
  return world;
}

function regionOf(world) {
  return world.regions[world.player.region];
}

function foeAt(region, x, y) {
  return region.foes.find((f) => f.x === x && f.y === y && f.hp > 0) ?? null;
}

function tilePassable(world, region, x, y) {
  if (!inBounds(x, y)) return false;
  const t = region.tiles[y][x];
  if (t === WALL || t === TREE || t === ROCK) return false;
  if (t === CHASM && !world.player.gear.rope) return false;
  return true;
}

/** The pass changes behind you once the quest is done: rockfalls and new foes. */
function changePass(world, rnd) {
  if (world.passChanged) return;
  world.passChanged = true;
  for (let i = 0; i < 8; i += 1) {
    const region = world.regions[i];
    region.changed = true;
    const spots = [];
    for (let y = 1; y < MAP.h - 1; y += 1) {
      for (let x = 1; x < MAP.w - 1; x += 1) {
        if (region.tiles[y][x] !== FLOOR) continue;
        if (region.up && region.up.x === x && region.up.y === y) continue;
        if (region.down && region.down.x === x && region.down.y === y) continue;
        spots.push([x, y]);
      }
    }
    const falls = shuffle(rnd, spots).slice(0, 3);
    for (const [x, y] of falls) {
      region.tiles[y][x] = RUBBLE;
      region.rubble.push([x, y]);
    }
    const kind = i === 3 ? 'wraith' : 'wolf';
    const def = FOES[kind];
    const free = spots.filter(([x, y]) => region.tiles[y][x] === FLOOR);
    if (free.length > 0) {
      const [x, y] = pick(rnd, free);
      region.foes.push({ kind, glyph: def.glyph, name: def.name, x, y, hp: def.hp, maxHp: def.hp, pace: def.pace, notice: def.notice, fearsTorch: def.fearsTorch, attack: def.attack, step: 0 });
    }
  }
  world.say('The pass has changed behind you: rockfalls block the old way.');
}

function foesAct(world, rnd) {
  const region = regionOf(world);
  const p = world.player;
  for (const foe of region.foes) {
    if (foe.hp <= 0) continue;
    foe.step += 1;
    if (foe.pace === 2 && foe.step % 2 === 1) continue;
    const dist = Math.abs(foe.x - p.x) + Math.abs(foe.y - p.y);
    if (dist === 1) {
      p.hp -= foe.attack;
      world.say(`The ${foe.name} hits you for ${foe.attack}.`);
      if (p.hp <= 0) {
        world.over = true;
        world.won = false;
        world.cause = `Slain by a ${foe.name} in Region ${region.index + 1}.`;
      }
      continue;
    }
    if (dist > foe.notice) {
      // Wander.
      const dirs = shuffle(rnd, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
      for (const [dx, dy] of dirs) {
        const nx = foe.x + dx;
        const ny = foe.y + dy;
        if (tilePassable(world, region, nx, ny) && !foeAt(region, nx, ny) && !(nx === p.x && ny === p.y)) {
          foe.x = nx;
          foe.y = ny;
          break;
        }
      }
      continue;
    }
    // Chase, or keep its distance from a lit torch.
    const path = findPath(region, foe.x, foe.y, p.x, p.y, { rope: true }, true);
    if (!path || path.length === 0) continue;
    let [nx, ny] = path[0];
    if (foe.fearsTorch && p.gear.torch && dist <= 3) {
      // Back away instead of closing in.
      const away = [[foe.x + Math.sign(foe.x - p.x), foe.y], [foe.x, foe.y + Math.sign(foe.y - p.y)]]
        .find(([ax, ay]) => tilePassable(world, region, ax, ay) && !foeAt(region, ax, ay));
      if (away) { [nx, ny] = away; }
    }
    if (!(nx === p.x && ny === p.y)) {
      foe.x = nx;
      foe.y = ny;
    }
  }
  region.foes = region.foes.filter((f) => f.hp > 0);
}

function endTurn(world, rnd) {
  world.turns += 1;
  const region = regionOf(world);
  if (region.cold && !world.player.gear.cloak && world.turns % 4 === 0) {
    world.player.hp -= 1;
    world.say('The cold bites you (-1 HP). A warm cloak would stop it.');
    if (world.player.hp <= 0) {
      world.over = true;
      world.won = false;
      world.cause = 'Frozen at the falls in Region 7.';
    }
  }
  if (!world.over) foesAct(world, rnd);
}

function takeItem(world, region) {
  const p = world.player;
  const idx = region.items.findIndex((it) => it.x === p.x && it.y === p.y);
  if (idx === -1) return;
  const item = region.items[idx];
  region.items.splice(idx, 1);
  if (item.kind === 'gear') {
    if (item.name === 'Torch') p.gear.torch = true;
    if (item.name === 'Rope') p.gear.rope = true;
    if (item.name === 'Warm cloak') p.gear.cloak = true;
    world.say(`Picked up the ${item.name}. ${GEAR[item.name === 'Torch' ? 'torch' : item.name === 'Rope' ? 'rope' : 'cloak'].blurb}.`);
  } else if (item.kind === 'herb') {
    p.herbs += 1;
    world.say('Picked up a herb (U to use, +6 HP).');
  } else if (item.kind === 'stones') {
    p.stones += 3;
    world.say('Picked up 3 stones (T to throw).');
  }
}

function readTablet(world, region) {
  const t = region.tablet;
  if (!t || t.read) return;
  if (world.player.x !== t.x || world.player.y !== t.y) return;
  t.read = true;
  world.clueKnown = true;
  world.say(`Tablet: "${world.quest.clue}"`);
}

/** One turn. action: {type:'move',dx,dy} | {type:'wait'} | {type:'throw'} | {type:'herb'} | {type:'stairs'} */
export function step(world, rnd, action) {
  if (world.over) return;
  const p = world.player;
  const region = regionOf(world);
  if (action.type === 'stairs') {
    // Stairs are used on purpose, never by walking over them: the way down can run
    // straight through the room you entered by, and an accidental step would drag
    // you back a region.
    if (region.down && p.x === region.down.x && p.y === region.down.y && p.region < 8) {
      p.region += 1;
      world.furthest = Math.max(world.furthest, p.region + 1);
      const next = regionOf(world);
      p.x = next.up.x;
      p.y = next.up.y;
      world.say(`Region ${p.region + 1}: ${next.name} - ${next.danger}.`);
    } else if (region.up && p.x === region.up.x && p.y === region.up.y && p.region > 0) {
      p.region -= 1;
      const prev = regionOf(world);
      p.x = prev.down.x;
      p.y = prev.down.y;
      world.say(`Back to Region ${p.region + 1}: ${prev.name}.`);
    } else {
      world.say('No stairs here. Stand on < or > and press Enter.');
    }
    endTurn(world, rnd);
    return;
  }
  if (action.type === 'herb') {
    if (p.herbs > 0 && p.hp < p.maxHp) {
      p.herbs -= 1;
      p.hp = Math.min(p.maxHp, p.hp + HERB_HEAL);
      world.say(`Used a herb. HP ${p.hp}/${p.maxHp}.`);
    } else {
      world.say(p.herbs === 0 ? 'No herbs.' : 'Already at full health.');
    }
    endTurn(world, rnd);
    return;
  }
  if (action.type === 'throw') {
    if (p.stones <= 0) {
      world.say('No stones to throw.');
      endTurn(world, rnd);
      return;
    }
    const target = nearestFoeInRange(world, region);
    if (!target) {
      world.say('Nothing in range to throw at.');
      endTurn(world, rnd);
      return;
    }
    p.stones -= 1;
    target.hp -= STONE_DAMAGE;
    world.say(`Threw a stone at the ${target.name} (${STONE_DAMAGE} damage).`);
    if (target.hp <= 0) {
      world.kills += 1;
      world.say(`The ${target.name} falls.`);
    }
    endTurn(world, rnd);
    return;
  }
  if (action.type === 'wait') {
    world.say('You wait and listen.');
    endTurn(world, rnd);
    return;
  }
  // Move.
  const nx = p.x + action.dx;
  const ny = p.y + action.dy;
  if (!inBounds(nx, ny) || !tilePassable(world, region, nx, ny)) {
    const t = inBounds(nx, ny) ? region.tiles[ny][nx] : WALL;
    if (t === CHASM) world.say('A chasm blocks the way. You need a rope.');
    endTurn(world, rnd);
    return;
  }
  const foe = foeAt(region, nx, ny);
  if (foe) {
    foe.hp -= PLAYER.attack;
    world.say(`You strike the ${foe.name} (${PLAYER.attack} damage).`);
    if (foe.hp <= 0) {
      world.kills += 1;
      world.say(`The ${foe.name} falls.`);
      if (foe.kind === 'beast' && world.quest.site === 'beast') {
        world.questDone = true;
        world.say(world.quest.done);
        changePass(world, rnd);
      }
    }
    endTurn(world, rnd);
    return;
  }
  p.x = nx;
  p.y = ny;
  takeItem(world, region);
  readTablet(world, region);
  // Quest site.
  const site = region.site;
  if (site && p.x === site.x && p.y === site.y && !world.questDone) {
    if (site.kind === 'relic') {
      world.questDone = true;
      world.say(world.quest.done);
      changePass(world, rnd);
    } else if (site.kind === 'shrine') {
      world.questDone = true;
      world.say(world.quest.done);
      changePass(world, rnd);
    }
  }
  // Home again with the quest done: the run is won.
  if (world.questDone && p.region === 0 && region.up && p.x === region.up.x && p.y === region.up.y) {
    world.over = true;
    world.won = true;
    world.cause = world.quest.win;
  }
  endTurn(world, rnd);
}

/** The nearest living foe within throwing range with a clear line, or null. */
export function nearestFoeInRange(world, region) {
  const p = world.player;
  let best = null;
  let bestDist = Infinity;
  for (const foe of region.foes) {
    if (foe.hp <= 0) continue;
    const d = Math.max(Math.abs(foe.x - p.x), Math.abs(foe.y - p.y));
    if (d > STONE_RANGE || d === 0 || d >= bestDist) continue;
    const clear = lineTiles(p.x, p.y, foe.x, foe.y).slice(1, -1)
      .every(([x, y]) => region.tiles[y][x] !== WALL && region.tiles[y][x] !== TREE && region.tiles[y][x] !== ROCK);
    if (!clear) continue;
    best = foe;
    bestDist = d;
  }
  return best;
}

/** The foe adjacent to the player, if any. */
export function adjacentFoe(world) {
  const region = regionOf(world);
  const p = world.player;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const foe = foeAt(region, p.x + dx, p.y + dy);
    if (foe) return foe;
  }
  return null;
}

/** Steps from the player to a tile, or null when unreachable. */
export function pathTo(world, tx, ty, blockFoes = true) {
  const region = regionOf(world);
  const p = world.player;
  return findPath(region, p.x, p.y, tx, ty, p.gear, blockFoes);
}

/** Where the player should head next: gear, then the tablet, then the quest, then the stairs. */
export function currentGoal(world) {
  const region = regionOf(world);
  const p = world.player;
  const needGear = [];
  if (!p.gear.torch) needGear.push('Torch');
  if (!p.gear.rope) needGear.push('Rope');
  if (!p.gear.cloak) needGear.push('Warm cloak');
  for (const item of region.items) {
    if (item.kind === 'gear' && needGear.includes(item.name)) return { x: item.x, y: item.y, what: item.name };
  }
  if (region.tablet && !region.tablet.read) return { x: region.tablet.x, y: region.tablet.y, what: 'tablet' };
  if (!world.questDone) {
    if (p.region === 8) {
      if (world.quest.site === 'beast') {
        const beast = region.foes.find((f) => f.kind === 'beast' && f.hp > 0);
        if (beast) return { x: beast.x, y: beast.y, what: 'beast' };
      }
      if (region.site) return { x: region.site.x, y: region.site.y, what: 'quest' };
    }
    if (region.down) return { x: region.down.x, y: region.down.y, what: 'down' };
  }
  if (world.questDone) {
    if (p.region === 0 && region.up) return { x: region.up.x, y: region.up.y, what: 'home' };
    if (region.up) return { x: region.up.x, y: region.up.y, what: 'up' };
  }
  return null;
}

export { regionOf, foeAt };
