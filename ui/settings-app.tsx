import { useState } from 'react';
import type { Settings } from '../shared/models';
import {
  DEFAULT_SETTINGS,
  TERMINAL_COLOR_SCHEMES as schemes,
  TERMINAL_FONT_FAMILY_MAX_LENGTH,
  TERMINAL_PALETTES as palettes
} from '../shared/models';
import type { SettingsApi } from '../shared/ipc';
import { FontPicker, FontPreview, FontSizeControl } from './components/font-picker';
import { resolveTerminalTheme } from './terminal-color-schemes';
import { useAppearance } from './hooks/use-appearance';
import { useSettings } from './hooks/use-settings';
import { listSystemFonts, type SystemFont } from './lib/system-fonts';
const colors = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
] as const;

export function SettingsApp({ api }: { api: SettingsApi }) {
  const { settings, error, update } = useSettings(api);
  const [fontPickerBusy, setFontPickerBusy] = useState(false);
  const [fontPickerError, setFontPickerError] = useState('');
  const [fontFamilies, setFontFamilies] = useState<SystemFont[] | null>(null);
  useAppearance(settings);
  if (!settings) return <div className="settings-page">{error || 'Loading settings…'}</div>;
  const theme = resolveTerminalTheme(settings.terminalColorScheme, settings.terminalPalette, settings.effectiveTheme);
  async function pickSystemFont() {
    if (fontPickerBusy) return;
    setFontPickerBusy(true);
    setFontPickerError('');
    try {
      const families = await listSystemFonts();
      if (families.length) setFontFamilies(families);
      else setFontPickerError('No system fonts found. Enter a font family manually.');
    } catch {
      setFontPickerError('Could not list system fonts. Enter a font family manually.');
    } finally {
      setFontPickerBusy(false);
    }
  }
  return (
    <div className="settings-page">
      <h1>Appearance, font and cursor</h1>
      <div className="settings-section">
        <label>
          App theme
          <select value={settings.theme} onChange={(e) => void update({ theme: e.target.value as Settings['theme'] })}>
            <option value="system">Follow system</option>
            <option value="dark">Dark mode</option>
            <option value="light">Light mode</option>
          </select>
        </label>
        <label>
          Terminal color scheme
          <select
            value={settings.terminalColorScheme}
            onChange={(e) => {
              const terminalColorScheme = e.target.value as Settings['terminalColorScheme'];
              const terminalPalette = (['gnome', 'tango', 'solarized'] as const).find((p) =>
                terminalColorScheme.startsWith(p + '-')
              );
              void update(terminalPalette ? { terminalColorScheme, terminalPalette } : { terminalColorScheme });
            }}
          >
            {schemes.map((s) => (
              <option key={s} value={s}>
                {s === 'auto' ? 'Follow app theme' : s.replaceAll('-', ' ')}
              </option>
            ))}
          </select>
        </label>
        <label>
          ANSI palette
          <select
            value={settings.terminalPalette}
            onChange={(e) => void update({ terminalPalette: e.target.value as Settings['terminalPalette'] })}
          >
            {palettes.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <div className="terminal-swatches" aria-hidden="true">
          {colors.map((c) => (
            <span key={c} style={{ backgroundColor: theme[c] }} />
          ))}
        </div>
        <div className="font-field">
          <label>
            Terminal font
            <input
              key={settings.fontFamily}
              defaultValue={settings.fontFamily}
              maxLength={TERMINAL_FONT_FAMILY_MAX_LENGTH}
              list="font-options"
              placeholder="System monospace font"
              onBlur={(e) => {
                if (e.target.value !== settings.fontFamily) void update({ fontFamily: e.target.value });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <datalist id="font-options">
              {['Menlo', 'Monaco', 'SF Mono', 'Courier New', 'JetBrains Mono', 'Fira Code', 'Hack'].map((font) => (
                <option key={font} value={font} />
              ))}
            </datalist>
          </label>
          <button
            type="button"
            className="font-picker-button"
            disabled={fontPickerBusy}
            onClick={() => void pickSystemFont()}
          >
            {fontPickerBusy ? 'Loading fonts…' : 'Choose font'}
          </button>
        </div>
        {fontPickerError && (
          <p className="error" role="alert">
            {fontPickerError}
          </p>
        )}
        <FontSizeControl size={settings.fontSize} onChange={(fontSize) => void update({ fontSize })} />
        <label>
          Cursor shape
          <select
            value={settings.cursorStyle}
            onChange={(e) => void update({ cursorStyle: e.target.value as Settings['cursorStyle'] })}
          >
            <option value="block">Block</option>
            <option value="underline">Underline</option>
            <option value="bar">Vertical bar</option>
          </select>
        </label>
        <label>
          Cursor blinking
          <select
            value={String(settings.cursorBlink)}
            onChange={(e) => void update({ cursorBlink: e.target.value === 'true' })}
          >
            <option value="true">On</option>
            <option value="false">Off</option>
          </select>
        </label>
      </div>
      <FontPreview id="font-preview" fontFamily={settings.fontFamily} fontSize={settings.fontSize} colors={theme} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="reset" onClick={() => void update(DEFAULT_SETTINGS)}>
        Restore defaults
      </button>
      {fontFamilies && (
        <FontPicker
          families={fontFamilies}
          settings={settings}
          colors={theme}
          onApply={(selection) => {
            setFontFamilies(null);
            if (selection.fontFamily !== settings.fontFamily || selection.fontSize !== settings.fontSize)
              void update(selection);
          }}
          onClose={() => setFontFamilies(null)}
        />
      )}
    </div>
  );
}
