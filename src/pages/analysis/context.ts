import { createContext, useContext } from 'solid-js';
import type { GameState } from '../../engine/board.ts';
import type { MoveNode } from '../../game/tree.ts';
import type { AnalysisSession } from './session.ts';

/** A position shown on the board while the pointer is on an engine line. */
export interface Preview {
  state: GameState;
  label: string;
}

/** What the parts of the analysis page share. */
interface AnalysisContextValue {
  session: AnalysisSession;
  setPreview: (preview: Preview | null) => void;
  openMenu: (node: MoveNode, e: MouseEvent) => void;
}

export const AnalysisContext = createContext<AnalysisContextValue>();
export const useAnalysis = (): AnalysisContextValue => useContext(AnalysisContext);
