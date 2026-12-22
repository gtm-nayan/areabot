import type { Worker as NodeWorker } from 'node:worker_threads';

/** A worker that is sent `Out` messages and answers with `In`. */
export interface WorkerHandle<Out, In> {
  post(msg: Out): void;
  onMessage(cb: (msg: In) => void): void;
  terminate(): void;
}

/** One interface to a browser's Web Worker and Node's worker_threads. */
export const handleOf = <Out, In>(worker: Worker | NodeWorker): WorkerHandle<Out, In> => ({
  post: (msg) => worker.postMessage(msg),
  onMessage: (cb) => {
    if ('on' in worker) worker.on('message', cb);
    else worker.onmessage = (e) => cb(e.data);
  },
  terminate: () => worker.terminate(),
});
