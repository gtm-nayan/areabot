export const WIDTH = 40;
export const HEIGHT = 27;
export const TOTAL_CELLS = WIDTH * HEIGHT;
export const TARGET_WIN = Math.floor(TOTAL_CELLS / 2) + 1;

export const COLORS = ['B', 'Y', 'G', 'P', 'R'];
export const COLOR_NAMES = ['Blue', 'Yellow', 'Green', 'Purple', 'Red'];
export const CHAR_TO_INT = { B: 0, Y: 1, G: 2, P: 3, R: 4 };
export const INT_TO_CHAR = { 0: 'B', 1: 'Y', 2: 'G', 3: 'P', 4: 'R' };
