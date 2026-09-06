import { DEFAULT_MAX_DEPTH } from './greedy-engine.js';

const DEFAULT_WORKER_COUNT = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 4));
const ANALYSIS_WORKER_COUNT = Math.max(4, navigator.hardwareConcurrency || 8);

export function getAnalysisWorkerCount() {
  return ANALYSIS_WORKER_COUNT;
}

function mergeEvaluations(evaluations, depth) {
  if (evaluations.length === 0) {
    return { bestMove: -1, captures: 0, oppDenied: 0, depth, nodes: 0, evaluations: [] };
  }

  let best = evaluations[0];
  for (const evaluation of evaluations) {
    if (evaluation.value > best.value) best = evaluation;
  }

  return {
    bestMove: best.color,
    captures: best.captures,
    oppDenied: best.oppDenied,
    depth,
    nodes: evaluations.reduce((sum, evaluation) => sum + evaluation.nodes, 0),
    evaluations: evaluations.map(({ color, score, matePlies, captures, oppDenied }) => ({
      color,
      score,
      matePlies,
      captures,
      oppDenied,
    })),
  };
}

export function createSearchClient(workerCount = DEFAULT_WORKER_COUNT) {
  const workers = Array.from({ length: workerCount }, () => {
    const worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    return worker;
  });

  const pending = new Map();
  let requestId = 0;
  let nextWorker = 0;

  function attachHandlers(worker) {
    worker.onmessage = (event) => {
      const { id, result, colors, evaluation, error } = event.data;
      const entry = pending.get(id);
      if (!entry) return;

      pending.delete(id);
      if (error) entry.reject(new Error(error));
      else entry.resolve({ result, colors, evaluation });
    };

    worker.onerror = (event) => {
      const message = event.message || 'Worker error';
      for (const [id, entry] of pending) {
        if (entry.worker === worker) {
          entry.reject(new Error(message));
          pending.delete(id);
        }
      }
    };
  }

  for (const worker of workers) {
    attachHandlers(worker);
  }

  function getWorker() {
    const worker = workers[nextWorker];
    nextWorker = (nextWorker + 1) % workers.length;
    return worker;
  }

  function post(worker, payload) {
    const id = ++requestId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, worker });
      worker.postMessage({ id, ...payload });
    });
  }

  return {
    async search(snapshot, player, depth = DEFAULT_MAX_DEPTH, gamePly = 0) {
      const { colors } = await post(workers[0], { type: 'listMoves', snapshot, player, depth, gamePly });

      if (colors.length === 0) {
        return mergeEvaluations([], depth);
      }

      const evaluations = await Promise.all(
        colors.map((color, index) =>
          post(workers[index % workers.length], { type: 'evaluate', snapshot, player, color, depth, gamePly }).then(
            (response) => response.evaluation
          )
        )
      );

      return mergeEvaluations(evaluations, depth);
    },

    cancelAll() {
      for (const entry of pending.values()) {
        entry.reject(new Error('cancelled'));
      }
      pending.clear();
    },

    terminate() {
      this.cancelAll();
      for (const worker of workers) {
        worker.terminate();
      }
    },
  };
}
