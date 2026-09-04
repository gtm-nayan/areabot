import { createGame } from './game.js';
import './style.css';

const elements = {
  canvas: document.getElementById('boardCanvas'),
  colorPicker: document.getElementById('colorPicker'),
  statusBanner: document.getElementById('statusBanner'),
  p1Swatch: document.getElementById('p1Swatch'),
  p2Swatch: document.getElementById('p2Swatch'),
  p1Territory: document.getElementById('p1Territory'),
  p2Territory: document.getElementById('p2Territory'),
  p1Percent: document.getElementById('p1Percent'),
  p2Percent: document.getElementById('p2Percent'),
  p1Progress: document.getElementById('p1Progress'),
  p2Progress: document.getElementById('p2Progress'),
  p1Card: document.getElementById('p1Card'),
  p2Card: document.getElementById('p2Card'),
  modeSelect: document.getElementById('modeSelect'),
  initSelect: document.getElementById('initSelect'),
  engineSelect: document.getElementById('engineSelect'),
  depthSelect: document.getElementById('depthSelect'),
  depthControl: document.getElementById('depthControl'),
  timeSelect: document.getElementById('timeSelect'),
  timeControl: document.getElementById('timeControl'),
  restartBtn: document.getElementById('restartBtn'),
  trainingMode: document.getElementById('trainingMode'),
};

const game = createGame(elements);

if (import.meta.env.DEV) {
  globalThis.__areabot = {
    getGameRecord: () => game.getGameRecord(),
  };
}

elements.restartBtn.addEventListener('click', () => game.startNewGame());
elements.modeSelect.addEventListener('change', () => game.startNewGame());
elements.initSelect.addEventListener('change', () => game.startNewGame());
elements.engineSelect.addEventListener('change', () => {
  game.updateEngineControls();
  game.startNewGame();
});
elements.trainingMode.addEventListener('change', () => game.startNewGame());

game.startNewGame();
