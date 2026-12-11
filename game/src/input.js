// Keyboard and pointer input for a turn-based game. Arrow keys, WASD and vi keys all
// move; one press is one turn. One-shot presses (start, pause, restart, throw, herb)
// are queued as bit flags and taken once, so a press between two frames is never lost
// and never counted twice.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_THROW = 8;
export const ACTION_HERB = 16;

const MOVES = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, -1],
  KeyS: [0, 1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
  KeyK: [0, -1],
  KeyJ: [0, 1],
  KeyH: [-1, 0],
  KeyL: [1, 0],
};
const WAIT = new Set(['Period', 'Space']);
const CONFIRM = new Set(['Enter']);
const PAUSE = new Set(['KeyP', 'Escape']);
const RESTART = new Set(['KeyR']);
const THROW = new Set(['KeyT']);
const HERB = new Set(['KeyU']);

export function createInput() {
  let moveQueue = [];
  let actions = 0;

  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (MOVES[event.code]) {
      moveQueue.push(MOVES[event.code]);
    } else if (WAIT.has(event.code)) {
      moveQueue.push([0, 0]);
    } else if (CONFIRM.has(event.code)) {
      actions |= ACTION_CONFIRM;
    } else if (PAUSE.has(event.code)) {
      actions |= ACTION_PAUSE;
    } else if (RESTART.has(event.code)) {
      actions |= ACTION_RESTART;
    } else if (THROW.has(event.code)) {
      actions |= ACTION_THROW;
    } else if (HERB.has(event.code)) {
      actions |= ACTION_HERB;
    } else {
      return;
    }
    event.preventDefault();
  });
  window.addEventListener('pointerdown', () => {
    actions |= ACTION_CONFIRM;
  });

  return {
    /** The next queued move, or null. */
    takeMove() {
      return moveQueue.shift() ?? null;
    },
    /** The one-shot presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
  };
}
