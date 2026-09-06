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
  restartBtn: document.getElementById('restartBtn'),
  trainingMode: document.getElementById('trainingMode'),
  depthInput: document.getElementById('depthInput'),
  moveLog: document.getElementById('moveLog'),
  undoBtn: document.getElementById('undoBtn'),
  redoBtn: document.getElementById('redoBtn'),
  resumeBtn: document.getElementById('resumeBtn'),
  analysisPanel: document.getElementById('analysisPanel'),
  analysisInput: document.getElementById('analysisInput'),
  loadRecordBtn: document.getElementById('loadRecordBtn'),
  loadPlayBtn: document.getElementById('loadPlayBtn'),
  analysisStatus: document.getElementById('analysisStatus'),
  initGroup: document.getElementById('initGroup'),
  trainingGroup: document.getElementById('trainingGroup'),
};

const game = createGame(elements);

if (import.meta.env.DEV) {
  globalThis.__areabot = {
    getGameRecord: () => game.getGameRecord(),
  };
}

elements.restartBtn.addEventListener('click', () => game.startNewGame());
elements.modeSelect.addEventListener('change', () => {
  if (parseInt(elements.modeSelect.value, 10) === 4) {
    game.enterAnalysisMode();
  } else {
    game.exitAnalysisMode();
    game.startNewGame();
  }
});
elements.initSelect.addEventListener('change', () => game.startNewGame());
elements.trainingMode.addEventListener('change', () => game.startNewGame());
elements.loadRecordBtn.addEventListener('click', () => game.loadGameRecord(elements.analysisInput.value));
elements.loadPlayBtn.addEventListener('click', () => game.loadGameRecordForPlay(elements.analysisInput.value));

game.startNewGame();
