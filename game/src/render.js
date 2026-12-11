// The renderer: one canvas, one monospace grid, 80 by 40 cells. The map fills columns
// 0-55, the side panel columns 57-79. Every screen the game has (title, play, paused,
// over) is drawn from the same state, so a screenshot is always what a player sees.

import { CREDITS, FONT, MAP, PALETTE, PANEL, PLAYER, SCREEN, TITLE_FONT } from './config.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const GLYPH_COLOR = {
  '#': PALETTE.wall,
  '.': PALETTE.floor,
  T: PALETTE.tree,
  o: PALETTE.rock,
  '~': PALETTE.chasm,
  '%': '#c98a4b',
  '>': PALETTE.stairs,
  '<': PALETTE.stairs,
  '(': PALETTE.gear,
  '=': PALETTE.gear,
  '[': PALETTE.gear,
  '+': PALETTE.herb,
  '*': PALETTE.stone,
  '"': PALETTE.bright,
  $: PALETTE.relic,
  '&': PALETTE.shrine,
  '@': PALETTE.player,
};

/** Wrap text to lines of at most `width` characters, keeping words whole where it can. */
function wrap(text, width) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line + (line ? ' ' : '') + word).length > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  canvas.width = SCREEN.width;
  canvas.height = SCREEN.height;

  function cell(col, row, ch, fg, bg) {
    const x = col * SCREEN.cellW;
    const y = row * SCREEN.cellH;
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, SCREEN.cellW, SCREEN.cellH);
    }
    ctx.fillStyle = fg;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, x + 3, y + SCREEN.cellH / 2 + 1);
  }

  function text(col, row, str, color, font) {
    ctx.fillStyle = color ?? PALETTE.text;
    ctx.font = font ?? FONT;
    ctx.textBaseline = 'middle';
    ctx.fillText(str, col * SCREEN.cellW, row * SCREEN.cellH + SCREEN.cellH / 2 + 1);
  }

  function hline(col, row, len, color) {
    ctx.fillStyle = color ?? PALETTE.line;
    ctx.fillRect(col * SCREEN.cellW, row * SCREEN.cellH + 8, len * SCREEN.cellW, 1);
  }

  function foeColor(foe) {
    return PALETTE[foe.kind === 'wolf' ? 'wolf' : foe.kind === 'crow' ? 'crow' : foe.kind === 'sprite' ? 'sprite' : foe.kind === 'wraith' ? 'wraith' : 'beast'];
  }

  function drawMap(world) {
    const region = world.regions[world.player.region];
    const p = world.player;
    const dark = region.dark && !p.gear.torch;
    const sight = dark ? PLAYER.darkSight : PLAYER.sight;
    ctx.fillStyle = PALETTE.mapBg;
    ctx.fillRect(0, 0, MAP.w * SCREEN.cellW, SCREEN.height);
    for (let y = 0; y < MAP.h; y += 1) {
      for (let x = 0; x < MAP.w; x += 1) {
        const dist = Math.max(Math.abs(x - p.x), Math.abs(y - p.y));
        if (dark && dist > sight) continue;
        const t = region.tiles[y][x];
        const dim = dark && dist === sight;
        cell(x, y, t, dim ? PALETTE.dim : GLYPH_COLOR[t] ?? PALETTE.text);
      }
    }
    if (region.tablet && !region.tablet.read) {
      const t = region.tablet;
      if (!dark || Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)) <= sight) {
        cell(t.x, t.y, '"', PALETTE.bright);
      }
    }
    if (region.site && !world.questDone) {
      const s = region.site;
      const glyph = s.kind === 'relic' ? '$' : s.kind === 'shrine' ? '&' : 'B';
      if (!dark || Math.max(Math.abs(s.x - p.x), Math.abs(s.y - p.y)) <= sight) {
        cell(s.x, s.y, glyph, s.kind === 'beast' ? PALETTE.beast : GLYPH_COLOR[glyph]);
      }
    }
    for (const item of region.items) {
      if (dark && Math.max(Math.abs(item.x - p.x), Math.abs(item.y - p.y)) > sight) continue;
      cell(item.x, item.y, item.glyph, GLYPH_COLOR[item.glyph] ?? PALETTE.gear);
    }
    if (region.up) cell(region.up.x, region.up.y, '<', PALETTE.stairs);
    if (region.down) cell(region.down.x, region.down.y, '>', PALETTE.stairs);
    for (const foe of region.foes) {
      if (foe.hp <= 0) continue;
      if (dark && Math.max(Math.abs(foe.x - p.x), Math.abs(foe.y - p.y)) > sight) continue;
      cell(foe.x, foe.y, foe.glyph, foeColor(foe));
    }
    cell(p.x, p.y, '@', '#141210', PALETTE.player);
  }

  function drawPanel(world) {
    const p = world.player;
    const region = world.regions[p.region];
    const x = PANEL.x;
    ctx.fillStyle = PALETTE.panelBg;
    ctx.fillRect(x * SCREEN.cellW, 0, PANEL.w * SCREEN.cellW, SCREEN.height);
    ctx.fillStyle = PALETTE.line;
    ctx.fillRect(x * SCREEN.cellW - 4, 0, 2, SCREEN.height);
    let row = 0;
    text(x, row, 'WHEN THE MOUNTAIN CALLS', PALETTE.bright);
    row += 1;
    hline(x, row, PANEL.w);
    row += 1;
    text(x, row, `SEED ${world.seed}`, PALETTE.text);
    row += 1;
    text(x, row, `REGION ${p.region + 1}/9 ${region.name}`, PALETTE.text);
    row += 1;
    text(x, row, `Danger: ${region.danger}`, PALETTE.muted);
    row += 1;
    hline(x, row, PANEL.w);
    row += 1;
    text(x, row, `QUEST: ${world.quest.short}`, world.questDone ? PALETTE.good : PALETTE.bright);
    row += 1;
    const questLines = wrap(world.quest.name, PANEL.w);
    for (const line of questLines) { text(x, row, line, PALETTE.text); row += 1; }
    if (world.questDone) { text(x, row, 'DONE - head home!', PALETTE.good); row += 1; }
    row += 1;
    text(x, row, 'CLUE:', PALETTE.muted);
    row += 1;
    const clue = world.clueKnown ? world.quest.clue : 'A tablet in Region 2 tells the truth. Find it.';
    for (const line of wrap(clue, PANEL.w)) { text(x, row, line, world.clueKnown ? PALETTE.text : PALETTE.dim); row += 1; }
    row += 1;
    hline(x, row, PANEL.w);
    row += 1;
    text(x, row, 'GEAR:', PALETTE.muted);
    row += 1;
    const gearLines = [
      `Torch  ${p.gear.torch ? '[x]' : '[ ]'}`,
      `Rope   ${p.gear.rope ? '[x]' : '[ ]'}`,
      `Cloak  ${p.gear.cloak ? '[x]' : '[ ]'}`,
      `Herbs ${p.herbs}  Stones ${p.stones}`,
    ];
    for (const line of gearLines) { text(x, row, line, PALETTE.text); row += 1; }
    row += 1;
    const filled = Math.round((p.hp / p.maxHp) * 12);
    text(x, row, `HP [${'#'.repeat(filled)}${'-'.repeat(12 - filled)}] ${p.hp}/${p.maxHp}`, p.hp <= 8 ? PALETTE.bad : PALETTE.text);
    row += 1;
    text(x, row, `Turns ${world.turns}   Foes slain ${world.kills}`, PALETTE.text);
    row += 1;
    hline(x, row, PANEL.w);
    row += 1;
    text(x, row, 'LOG:', PALETTE.muted);
    row += 1;
    for (const message of world.log.slice(-4)) {
      for (const line of wrap(message, PANEL.w)) {
        if (row >= SCREEN.rows - 4) break;
        text(x, row, line, PALETTE.muted);
        row += 1;
      }
    }
    const legendRow = SCREEN.rows - 4;
    hline(x, legendRow, PANEL.w);
    text(x, legendRow + 1, '@ you  w wolf  c crow', PALETTE.dim);
    text(x, legendRow + 2, 's sprite  W wraith  B beast', PALETTE.dim);
    text(x, legendRow + 3, 'Enter: stairs  T throw  U herb', PALETTE.dim);
    // Credits, always on screen.
    text(0, SCREEN.rows - 1, CREDITS, PALETTE.dim);
  }

  function drawTitle(world) {
    ctx.fillStyle = PALETTE.backdrop;
    ctx.fillRect(0, 0, SCREEN.width, SCREEN.height);
    const cx = 10;
    text(cx, 8, 'WHEN THE MOUNTAIN CALLS', PALETTE.bright, TITLE_FONT);
    text(cx, 11, 'An original ASCII roguelike', PALETTE.text);
    text(cx, 13, `Seed ${world.seed}  -  Quest: ${world.quest.name}`, PALETTE.muted);
    text(cx, 15, 'Nine regions. One adventurer. One quest.', PALETTE.text);
    text(cx, 16, 'The gear you find opens the way; the pass changes behind you.', PALETTE.text);
    text(cx, 18, 'Arrows or WASD to move, one turn at a time.', PALETTE.text);
    text(cx, 19, 'Bump a foe to attack. T throws a stone. U uses a herb.', PALETTE.text);
    text(cx, 20, '. waits. P pauses. Enter uses stairs (< to go up, > to go down).', PALETTE.text);
    text(cx, 23, 'Press Enter to begin.', PALETTE.bright);
    text(cx, 25, 'Death ends the run. Come home with the quest done to win.', PALETTE.muted);
    text(0, SCREEN.rows - 1, CREDITS, PALETTE.dim);
  }

  function drawPaused() {
    ctx.fillStyle = 'rgba(20, 18, 16, 0.75)';
    ctx.fillRect(0, 0, SCREEN.width, SCREEN.height);
    text(32, 18, 'PAUSED', PALETTE.bright, TITLE_FONT);
    text(30, 21, 'Press P or Enter to carry on.', PALETTE.text);
  }

  function drawOver(world) {
    ctx.fillStyle = PALETTE.backdrop;
    ctx.fillRect(0, 0, SCREEN.width, SCREEN.height);
    const cx = 10;
    if (world.won) {
      text(cx, 8, 'THE PASS IS OPEN', PALETTE.good, TITLE_FONT);
      text(cx, 11, world.cause, PALETTE.text);
    } else {
      text(cx, 8, 'THE MOUNTAIN KEEPS YOU', PALETTE.bad, TITLE_FONT);
      text(cx, 11, world.cause, PALETTE.text);
    }
    text(cx, 14, `Quest: ${world.quest.name} - ${world.questDone ? 'done' : 'not done'}`, PALETTE.text);
    text(cx, 15, `Turns ${world.turns}   Regions reached ${world.furthest}/9   Foes slain ${world.kills}`, PALETTE.text);
    text(cx, 16, `Seed ${world.seed}`, PALETTE.muted);
    text(cx, 19, 'Press R to try again with a new seed.', PALETTE.bright);
    text(0, SCREEN.rows - 1, CREDITS, PALETTE.dim);
  }

  return {
    draw(world, screen) {
      if (screen === SCREEN_TITLE) drawTitle(world);
      else if (screen === SCREEN_OVER) drawOver(world);
      else {
        drawMap(world);
        drawPanel(world);
        if (screen === SCREEN_PAUSED) drawPaused();
      }
    },
  };
}
