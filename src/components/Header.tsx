import type { ParentProps } from 'solid-js';

/** The page's title, linking home. Children go at the right end. */
export function Header(props: ParentProps<{ subtitle: string }>) {
  return (
    <header>
      <h1><a class="home-link" href="./">Areabot</a></h1>
      <div class="subtitle">{props.subtitle}</div>
      {props.children}
    </header>
  );
}
