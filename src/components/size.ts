import { createSignal, onSettled, type Accessor } from 'solid-js';

/** The width of an element inside its padding, as it changes; 0 until it is on the page. Pass `ref` to the element. */
export function useWidth(): [width: Accessor<number>, ref: (el: HTMLElement) => void] {
  let element!: HTMLElement;
  const [width, setWidth] = createSignal(0);
  onSettled(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  });
  return [width, (el) => { element = el; }];
}
