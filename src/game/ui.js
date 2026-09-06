import { WIDTH, HEIGHT, TOTAL_CELLS } from '../engine/config.js';
import { LOSE_MATE_BASE, WIN_MATE_BASE } from '../engine/score-encoding.js';
import { COLOR_HEX } from './constants.js';

const COLOR_LABELS = ['B', 'Y', 'G', 'P', 'R'];

const DISPLAY_WIDTH = 800;
const DISPLAY_HEIGHT = 540;
const CELL_WIDTH = DISPLAY_WIDTH / WIDTH;
const CELL_HEIGHT = DISPLAY_HEIGHT / HEIGHT;

export function createUI(elements) {
  const {
    canvas,
    colorPicker,
    statusBanner,
    p1Swatch,
    p2Swatch,
    p1Territory,
    p2Territory,
    p1Percent,
    p2Percent,
    p1Progress,
    p2Progress,
    p1Card,
    p2Card,
    moveLog,
    undoBtn,
    redoBtn,
    resumeBtn,
  } = elements;

  const ctx = canvas.getContext('2d');
  let moveLogHandlers = null;

  function setupCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${DISPLAY_WIDTH}px`;
    canvas.style.height = `${DISPLAY_HEIGHT}px`;
    canvas.width = Math.round(DISPLAY_WIDTH * dpr);
    canvas.height = Math.round(DISPLAY_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
  }

  setupCanvas();
  window.addEventListener('resize', setupCanvas);

  function drawBoard(board) {
    ctx.clearRect(0, 0, DISPLAY_WIDTH, DISPLAY_HEIGHT);

    for (let r = 0; r < HEIGHT; r++) {
      for (let c = 0; c < WIDTH; c++) {
        const idx = r * WIDTH + c;
        const x = c * CELL_WIDTH;
        const y = r * CELL_HEIGHT;

        ctx.fillStyle = COLOR_HEX[board.getCellColor(idx)];
        ctx.fillRect(x, y, CELL_WIDTH, CELL_HEIGHT);

        const ownerId = board.owner[idx];
        if (ownerId === 1) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.beginPath();
          ctx.arc(
            x + CELL_WIDTH / 2,
            y + CELL_HEIGHT / 2,
            Math.min(CELL_WIDTH, CELL_HEIGHT) * 0.18,
            0,
            Math.PI * 2
          );
          ctx.fill();
        } else if (ownerId === 2) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
          ctx.beginPath();
          ctx.arc(
            x + CELL_WIDTH / 2,
            y + CELL_HEIGHT / 2,
            Math.min(CELL_WIDTH, CELL_HEIGHT) * 0.18,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }

        if (ownerId !== 0) {
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 1;
          ctx.beginPath();

          if (r > 0 && board.owner[(r - 1) * WIDTH + c] !== ownerId) {
            ctx.moveTo(x, y + 0.5);
            ctx.lineTo(x + CELL_WIDTH, y + 0.5);
          }
          if (r < HEIGHT - 1 && board.owner[(r + 1) * WIDTH + c] !== ownerId) {
            ctx.moveTo(x, y + CELL_HEIGHT - 0.5);
            ctx.lineTo(x + CELL_WIDTH, y + CELL_HEIGHT - 0.5);
          }
          if (c > 0 && board.owner[r * WIDTH + (c - 1)] !== ownerId) {
            ctx.moveTo(x + 0.5, y);
            ctx.lineTo(x + 0.5, y + CELL_HEIGHT);
          }
          if (c < WIDTH - 1 && board.owner[r * WIDTH + (c + 1)] !== ownerId) {
            ctx.moveTo(x + CELL_WIDTH - 0.5, y);
            ctx.lineTo(x + CELL_WIDTH - 0.5, y + CELL_HEIGHT);
          }

          ctx.stroke();
        }
      }
    }
  }

  function setupColorPicker(onColorClick) {
    colorPicker.innerHTML = '';
    for (let c = 0; c < 5; c++) {
      const btn = document.createElement('button');
      btn.className = 'color-btn';
      btn.style.backgroundColor = COLOR_HEX[c];
      btn.dataset.color = c;
      btn.innerHTML = `<span class="color-label">${['B', 'Y', 'G', 'P', 'R'][c]}</span><span class="eval-tooltip" hidden></span>`;

      let hoverTimer = null;

      btn.addEventListener('mouseenter', () => {
        if (btn.disabled) return;
        const delay = analysisMode ? 0 : 2000;
        hoverTimer = setTimeout(() => showEvalTooltip(btn), delay);
      });

      btn.addEventListener('mouseleave', () => {
        clearTimeout(hoverTimer);
        hoverTimer = null;
        hideEvalTooltip(btn);
      });

      btn.addEventListener('click', () => {
        if (analysisMode) return;
        onColorClick(c);
      });
      colorPicker.appendChild(btn);
    }
  }

  let currentMoveEvaluations = null;
  let analysisMode = false;

  function hideAllEvalTooltips() {
    for (const btn of colorPicker.children) {
      hideEvalTooltip(btn);
    }
  }

  function showEvalTooltip(btn) {
    const c = parseInt(btn.dataset.color, 10);
    if (!currentMoveEvaluations || currentMoveEvaluations[c] === undefined) return;

    const tooltip = btn.querySelector('.eval-tooltip');
    tooltip.textContent = formatEvalScore(currentMoveEvaluations[c]);
    tooltip.hidden = false;
  }

  function hideEvalTooltip(btn) {
    const tooltip = btn.querySelector('.eval-tooltip');
    tooltip.hidden = true;
    tooltip.textContent = '';
  }

  function formatEvalScore(score) {
    if (score >= WIN_MATE_BASE) return 'Win';
    if (score <= LOSE_MATE_BASE) return 'Loss';
    const rounded = Math.round(score);
    return rounded >= 0 ? `+${rounded}` : `${rounded}`;
  }

  function updateScoreboard(board, currentPlayer, isGameOver, isAIWorking, mode, moveEvaluations, isAnalysis = false) {
    analysisMode = isAnalysis;
    const p1PctVal = ((board.p1Count / TOTAL_CELLS) * 100).toFixed(1);
    const p2PctVal = ((board.p2Count / TOTAL_CELLS) * 100).toFixed(1);

    p1Swatch.style.backgroundColor = COLOR_HEX[board.p1Color];
    p2Swatch.style.backgroundColor = COLOR_HEX[board.p2Color];

    p1Territory.innerText = `${board.p1Count} / ${TOTAL_CELLS} cells`;
    p2Territory.innerText = `${board.p2Count} / ${TOTAL_CELLS} cells`;

    p1Percent.innerText = `${p1PctVal}%`;
    p2Percent.innerText = `${p2PctVal}%`;

    p1Progress.style.width = `${p1PctVal}%`;
    p1Progress.style.backgroundColor = COLOR_HEX[board.p1Color];

    p2Progress.style.width = `${p2PctVal}%`;
    p2Progress.style.backgroundColor = COLOR_HEX[board.p2Color];

    p1Card.classList.toggle('active', currentPlayer === 1 && !isGameOver);
    p2Card.classList.toggle('active', currentPlayer === 2 && !isGameOver);

    const buttons = colorPicker.children;
    const isHumanTurn = !isAnalysis && !isGameOver && !isAIWorking && ((mode === 1 && currentPlayer === 1) || mode === 2);

    currentMoveEvaluations = moveEvaluations || null;
    hideAllEvalTooltips();

    for (const btn of buttons) {
      const c = parseInt(btn.dataset.color, 10);
      const isValid = c !== board.p1Color && c !== board.p2Color;
      const hasEval = currentMoveEvaluations?.[c] !== undefined;

      if (isAnalysis) {
        btn.disabled = false;
        const showEval = isValid && hasEval;
        btn.classList.toggle('analysis-readonly', showEval);
        btn.style.opacity = showEval ? '' : '0.25';
        btn.style.pointerEvents = showEval ? 'auto' : 'none';
      } else {
        btn.classList.remove('analysis-readonly');
        btn.style.opacity = '';
        btn.style.pointerEvents = '';
        btn.disabled = !isHumanTurn || !isValid;
      }
    }
  }

  function setStatus(text) {
    statusBanner.innerText = text;
  }

  function formatEngineScore(score, matePlies) {
    if (matePlies !== null && matePlies !== undefined) {
      if (score >= WIN_MATE_BASE) return `Win in ${matePlies}`;
      if (score <= LOSE_MATE_BASE) return `Loss in ${matePlies}`;
    }
    if (score >= WIN_MATE_BASE) return 'Win';
    if (score <= LOSE_MATE_BASE) return 'Loss';
    const rounded = Math.round(score);
    return rounded >= 0 ? `+${rounded}` : `${rounded}`;
  }

  function renderMoveStats(stats, chosenColor) {
    const { depth, nodes, evaluations } = stats;
    const engineLine = document.createElement('div');
    engineLine.className = 'move-log-engine';
    engineLine.textContent = `depth ${depth} · ${nodes.toLocaleString()} nodes (${evaluations.length} lines)`;

    const evals = document.createElement('div');
    evals.className = 'move-log-evals';
    evals.innerHTML = renderEngineEvaluations(evaluations, chosenColor);

    return [engineLine, evals];
  }

  function renderEngineEvaluations(evaluations, chosenColor) {
    const sorted = [...evaluations].sort((a, b) => a.color - b.color);
    const parts = sorted.map((ev) => {
      const label = COLOR_LABELS[ev.color];
      const score = formatEngineScore(ev.score, ev.matePlies);
      const chosen = ev.color === chosenColor ? ' chosen' : '';
      return `<span class="eval-chip${chosen}"><span class="eval-color" style="background:${COLOR_HEX[ev.color]}">${label}</span> ${score} <span class="eval-detail">(${ev.captures} cap, ${ev.oppDenied} deny · 1st move)</span></span>`;
    });
    return parts.join('');
  }

  function createCopyButton(ply) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'log-btn log-copy';
    btn.textContent = 'Copy';
    btn.title = 'Copy game record JSON';
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      moveLogHandlers?.onCopyState(ply);
    });
    return btn;
  }

  function renderStartEntry(historyIndex) {
    const row = document.createElement('div');
    row.className = 'move-log-entry move-log-start';
    if (historyIndex === 0) row.classList.add('active');

    const main = document.createElement('div');
    main.className = 'move-log-main';
    main.innerHTML = `<span class="move-ply">0.</span> <span class="move-player">Start</span>`;

    const actions = document.createElement('div');
    actions.className = 'move-log-actions';
    actions.appendChild(createCopyButton(0));

    main.appendChild(actions);
    row.appendChild(main);

    row.addEventListener('click', () => moveLogHandlers?.onGoToPly(0));
    return row;
  }

  function renderMoveEntry(entry, ply, historyIndex) {
    const row = document.createElement('div');
    row.className = `move-log-entry player-${entry.player}${entry.isEngine ? ' engine-move' : ''}${entry.analysisStats ? ' analysis-move' : ''}${entry.trainingStats ? ' training-move' : ''}`;
    if (ply === historyIndex) row.classList.add('active');
    if (ply > historyIndex) row.classList.add('future');

    const colorLabel = COLOR_LABELS[entry.color];
    const playerLabel = entry.isEngine ? `P${entry.player} (Greedy)` : `P${entry.player}`;

    const main = document.createElement('div');
    main.className = 'move-log-main';
    main.innerHTML = `<span class="move-ply">${entry.ply}.</span> <span class="move-player">${playerLabel}</span> <span class="move-color" style="background:${COLOR_HEX[entry.color]}">${colorLabel}</span>`;

    const actions = document.createElement('div');
    actions.className = 'move-log-actions';
    actions.appendChild(createCopyButton(ply));
    main.appendChild(actions);
    row.appendChild(main);

    if (entry.isEngine && entry.engineStats) {
      for (const node of renderMoveStats(entry.engineStats, entry.color)) {
        row.appendChild(node);
      }
    } else if (entry.analysisStats) {
      for (const node of renderMoveStats(entry.analysisStats, entry.color)) {
        row.appendChild(node);
      }
    } else if (entry.trainingStats) {
      for (const node of renderMoveStats(entry.trainingStats, entry.color)) {
        row.appendChild(node);
      }
    }

    row.addEventListener('click', () => moveLogHandlers?.onGoToPly(ply));
    return row;
  }

  function scrollActiveEntryIntoView() {
    const activeRow = moveLog.querySelector('.move-log-entry.active');
    if (!activeRow) return;

    const rowTop = activeRow.offsetTop;
    const rowBottom = rowTop + activeRow.offsetHeight;
    const viewTop = moveLog.scrollTop;
    const viewBottom = viewTop + moveLog.clientHeight;

    if (rowTop < viewTop) {
      moveLog.scrollTop = rowTop;
    } else if (rowBottom > viewBottom) {
      moveLog.scrollTop = rowBottom - moveLog.clientHeight;
    }
  }

  function renderMoveLog({ entries, historyIndex, canUndo, canRedo, canResume, onUndo, onRedo, onResume, onGoToPly, onCopyState, scrollToActive = false }) {
    moveLogHandlers = { onGoToPly, onCopyState };

    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
    resumeBtn.disabled = !canResume;

    undoBtn.onclick = onUndo;
    redoBtn.onclick = onRedo;
    resumeBtn.onclick = onResume;

    const previousScrollTop = moveLog.scrollTop;

    moveLog.innerHTML = '';

    for (let i = entries.length - 1; i >= 0; i--) {
      moveLog.appendChild(renderMoveEntry(entries[i], i + 1, historyIndex));
    }

    moveLog.appendChild(renderStartEntry(historyIndex));

    if (scrollToActive) {
      scrollActiveEntryIntoView();
    } else {
      moveLog.scrollTop = previousScrollTop;
    }
  }

  function update(board, currentPlayer, isGameOver, isAIWorking, mode, moveEvaluations, isAnalysis = false) {
    drawBoard(board);
    updateScoreboard(board, currentPlayer, isGameOver, isAIWorking, mode, moveEvaluations, isAnalysis);
  }

  return { setupColorPicker, update, setStatus, renderMoveLog };
}
