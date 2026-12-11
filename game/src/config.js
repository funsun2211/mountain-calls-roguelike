// Every tuning number, name and colour for When the Mountain Calls, in one place.
// The screen is a fixed 80 by 40 text grid (16 by 18 pixels a cell, 1280 by 720 total):
// columns 0-55 are the map (39 rows), columns 57-79 are the side panel with the quest and
// the gear, and the last row across the whole width is the credits line.

export const SCREEN = { cols: 80, rows: 40, cellW: 16, cellH: 18, width: 1280, height: 720 };
export const MAP = { x: 0, y: 0, w: 56, h: 39 };
export const PANEL = { x: 57, w: 23 };

export const PLAYER = { hp: 30, attack: 4, sight: 9, darkSight: 3 };

// One enemy kind: glyph, hit points, damage, how far it notices the player, and whether it
// moves every turn (1) or every other turn (2). Wolves keep their distance from a lit torch.
export const FOES = {
  wolf: { glyph: 'w', name: 'wolf', hp: 6, attack: 2, notice: 8, pace: 1, fearsTorch: true },
  crow: { glyph: 'c', name: 'crow', hp: 3, attack: 1, notice: 6, pace: 1, fearsTorch: false },
  sprite: { glyph: 's', name: 'rock sprite', hp: 10, attack: 3, notice: 7, pace: 2, fearsTorch: false },
  wraith: { glyph: 'W', name: 'wraith', hp: 5, attack: 2, notice: 7, pace: 1, fearsTorch: false },
  beast: { glyph: 'B', name: 'beast', hp: 14, attack: 3, notice: 9, pace: 1, fearsTorch: false },
};

export const GEAR = {
  torch: { glyph: '(', name: 'Torch', blurb: 'wolves keep their distance; lights the dark hollow' },
  rope: { glyph: '=', name: 'Rope', blurb: 'cross the chasm at Region 6' },
  cloak: { glyph: '[', name: 'Warm cloak', blurb: 'no cold drain at the frozen falls' },
};
export const HERB_HEAL = 6;
export const STONE_DAMAGE = 3;
export const STONE_RANGE = 4;

// The nine regions of the pass, in order, with the danger each one is known for.
export const REGIONS = [
  { name: 'Meadow Gate', danger: 'open ground' },
  { name: 'Pinewood', danger: 'crows in the trees' },
  { name: 'Old Bridge', danger: 'a torch lies here' },
  { name: 'Dark Hollow', danger: 'dark: bring a torch' },
  { name: 'Scree Slope', danger: 'rock sprites' },
  { name: 'Chasm Crossing', danger: 'a gap: bring a rope' },
  { name: 'Frozen Falls', danger: 'cold: bring a warm cloak' },
  { name: "Beast's Approach", danger: 'wolves in packs' },
  { name: 'The Summit', danger: 'the quest waits here' },
];

// The seed picks exactly one quest: the clue is true, and the gear it names is the gear the
// pass demands. The quest site is always Region 9.
export const QUESTS = [
  {
    key: 'relic',
    name: 'Recover the Sun Relic',
    short: 'Relic',
    clue: 'The Sun Relic sleeps in Region 9, past the frozen falls. Bring the warm cloak, or the cold will take you.',
    site: 'relic',
    done: 'The Sun Relic is yours.',
    win: 'THE SUN RELIC IS HOME: the pass is open again.',
  },
  {
    key: 'curse',
    name: 'Break the mountain curse',
    short: 'Curse',
    clue: 'The curse breaks at the shrine in Region 9, beyond the dark hollow. Bring a torch, or the dark will take you.',
    site: 'shrine',
    done: 'The curse is broken.',
    win: 'THE CURSE IS BROKEN: the mountain breathes again.',
  },
  {
    key: 'beast',
    name: 'Drive out the beast',
    short: 'Beast',
    clue: 'The beast dens in Region 9, past the chasm crossing. Bring a rope, or the gap will stop you.',
    site: 'beast',
    done: 'The beast is driven out.',
    win: 'THE BEAST IS GONE: the pass is safe again.',
  },
];

export const PALETTE = {
  backdrop: '#141210',
  mapBg: '#1a1712',
  panelBg: '#211d16',
  line: '#4a4234',
  text: '#e8dcc0',
  bright: '#ffd97a',
  muted: '#9a8f78',
  dim: '#6b6252',
  player: '#ffd97a',
  wall: '#8a7a5c',
  floor: '#3a332a',
  stairs: '#7ec8e3',
  chasm: '#3d6a8a',
  tree: '#6fae5e',
  rock: '#9a8f78',
  wolf: '#c9a227',
  crow: '#8a8f98',
  sprite: '#b0a090',
  wraith: '#b48ce0',
  beast: '#e5534b',
  relic: '#ffd700',
  shrine: '#7ec8e3',
  gear: '#7ee2a8',
  herb: '#7ee2a8',
  stone: '#c9b458',
  hp: '#e5534b',
  hpBack: '#3a2a26',
  good: '#7ee2a8',
  bad: '#e5534b',
};

export const FONT = '16px "DejaVu Sans Mono", "Courier New", monospace';
export const TITLE_FONT = 'bold 28px "DejaVu Sans Mono", "Courier New", monospace';

export const CREDITS = 'When the Mountain Calls - an original ASCII roguelike by Muse for make.fun.';
