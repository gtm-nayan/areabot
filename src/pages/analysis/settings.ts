// The analysis board's settings, remembered by the browser.

import { loadJson } from '../../game/dom.ts';

const STORE = 'areabot.analysis';
const DEFAULTS = {
  engineOn: false,
  lines: 3,
  analysisTime: 30000, // ms a position; 0: no limit
  showBest: true,
  reviewTime: 500, // ms a move, in game analysis
};
export type Settings = typeof DEFAULTS;

export const loadSettings = (): Settings => ({ ...DEFAULTS, ...loadJson(localStorage, STORE) });
export const saveSettings = (settings: Settings): void => localStorage.setItem(STORE, JSON.stringify(settings));
