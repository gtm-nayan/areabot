import { For } from 'solid-js';
import { useAnalysis } from './context.ts';
import type { Settings } from './settings.ts';

type NumberSetting = 'lines' | 'analysisTime' | 'reviewTime';

export function EngineSettings() {
  const { session } = useAnalysis();
  const select = (label: string, name: NumberSetting, choices: [value: number, text: string][]) => (
    <label class="setting">
      <span>{label}</span>
      <select onChange={(e) => session.change({ [name]: Number(e.currentTarget.value) } as Partial<Settings>)}>
        <For each={choices}>
          {([value, text]) => <option value={value} selected={session.settings()[name] === value}>{text}</option>}
        </For>
      </select>
    </label>
  );
  return (
    <div class="engine-settings">
      {select('Lines', 'lines', [[1, '1'], [3, '3 (every move)']])}
      {select('Think up to', 'analysisTime', [[5000, '5 s'], [15000, '15 s'], [30000, '30 s'], [120000, '2 min'], [0, 'no limit']])}
      <label class="setting">
        <span>Best move on board</span>
        <input
          type="checkbox"
          checked={session.settings().showBest}
          onChange={(e) => session.change({ showBest: e.currentTarget.checked })}
        />
      </label>
      {select('Game analysis, per move', 'reviewTime', [[250, '0.25 s'], [500, '0.5 s'], [1000, '1 s'], [3000, '3 s']])}
    </div>
  );
}
