import { createSignal } from 'solid-js';

/**
 * A variable the pages follow. Unlike a signal, reading it right after
 * setting it gives the new value (signals update in a batch, a moment
 * later), so game and engine code can use it like any variable. It can hold
 * an object that is changed in place, such as the move tree: touch() then
 * says so.
 */
export interface Live<T> {
  (): T;
  set(value: T): void;
  touch(): void;
}

export function live<T>(initial: T): Live<T> {
  let value = initial;
  const [revision, setRevision] = createSignal(0);
  const read = (() => {
    revision();
    return value;
  }) as Live<T>;
  read.touch = () => { setRevision((n) => n + 1); };
  read.set = (next) => {
    value = next;
    read.touch();
  };
  return read;
}
