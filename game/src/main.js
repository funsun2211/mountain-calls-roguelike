// Boot and the one loop. The game is turn-based: every keypress is one turn, and the
// screen is painted after each one. The game moves between four screens: title, play,
// paused and game over.
//
// ?seed=N fixes the pass. ?shot=start|encounter|return|end (with &seed=N) stages that
// scene instead of running the loop, paints it twice and sets window.__shotReady for
// a screenshot.

import { createRandom } from './random.js';
import { createWorld, step } from './world.js';
import {
  ACTION_CONFIRM,
  ACTION_HERB,
  ACTION_PAUSE,
  ACTION_RESTART,
  ACTION_THROW,
  createInput,
} from './input.js';
import { createRenderer, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE } from './render.js';
import { stageShot } from './shots.js';

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const rnd = createRandom(seed);
const world = createWorld(seed);
const renderer = createRenderer(canvas);

function announce(message) {
  status.textContent = message;
}

function runShot(name) {
  const scene = stageShot(name, world, rnd);
  let painted = 0;
  function paint() {
    renderer.draw(world, scene.screen);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput();
  let screen = SCREEN_TITLE;
  let dirty = true;

  function startGame() {
    screen = SCREEN_PLAY;
    dirty = true;
    announce(`Playing. Quest: ${world.quest.name}.`);
  }

  function restart() {
    window.location.search = `?seed=${Math.floor(Math.random() * 4294967296)}`;
  }

  function frame() {
    requestAnimationFrame(frame);
    const actions = input.takeActions();
    if (screen === SCREEN_TITLE || screen === SCREEN_OVER) {
      if (actions & ACTION_CONFIRM) startGame();
      else if (actions & ACTION_RESTART && screen === SCREEN_OVER) restart();
    } else if (screen === SCREEN_PLAY) {
      if (actions & ACTION_PAUSE) {
        screen = SCREEN_PAUSED;
        dirty = true;
        announce('Paused.');
      } else if (actions & ACTION_CONFIRM) {
        step(world, rnd, { type: 'stairs' });
        dirty = true;
      } else if (actions & ACTION_THROW) {
        step(world, rnd, { type: 'throw' });
        dirty = true;
      } else if (actions & ACTION_HERB) {
        step(world, rnd, { type: 'herb' });
        dirty = true;
      } else {
        const move = input.takeMove();
        if (move) {
          if (move[0] === 0 && move[1] === 0) step(world, rnd, { type: 'wait' });
          else step(world, rnd, { type: 'move', dx: move[0], dy: move[1] });
          dirty = true;
        }
      }
      if (world.over) {
        screen = SCREEN_OVER;
        dirty = true;
        announce(world.won ? `Victory. ${world.cause}` : `Game over. ${world.cause}`);
      }
    } else if (screen === SCREEN_PAUSED) {
      if (actions & (ACTION_PAUSE | ACTION_CONFIRM)) {
        screen = SCREEN_PLAY;
        dirty = true;
        announce('Playing.');
      }
    }
    if (dirty) {
      renderer.draw(world, screen);
      dirty = false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      dirty = true;
    }
  });

  announce('When the Mountain Calls. Press Enter to begin.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
