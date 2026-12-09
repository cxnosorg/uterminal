import { useState } from 'react';
import { DEFAULT_SETTINGS, TERMINAL_FONT_SIZE, type Settings } from '../../shared/models';
import type { SystemFont } from '../lib/system-fonts';
import { Modal } from './modal';

type FontSettings = Pick<Settings, 'fontFamily' | 'fontSize'>;
type PreviewColors = { background?: string; foreground?: string };

export function FontSizeControl({ size, onChange }: { size: number; onChange: (size: number) => void }) {
  return (
    <label>
      Terminal font size
      <div className="size-row">
        <input
          type="range"
          min={TERMINAL_FONT_SIZE.min}
          max={TERMINAL_FONT_SIZE.max}
          step={1}
          value={size}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
        <span>{size} px</span>
      </div>
    </label>
  );
}

export function FontPreview({
  fontFamily,
  fontSize,
  colors,
  id
}: FontSettings & { colors: PreviewColors; id?: string }) {
  return (
    <pre
      id={id}
      className="font-preview"
      style={{
        backgroundColor: colors.background,
        color: colors.foreground,
        fontFamily: fontFamily || DEFAULT_SETTINGS.fontFamily,
        fontSize
      }}
    >
      {'Aa Bb Cc 0123456789\n{} [] () $ > ~'}
    </pre>
  );
}

export function FontPicker({
  families,
  settings,
  colors,
  onApply,
  onClose
}: {
  families: SystemFont[];
  settings: FontSettings;
  colors: PreviewColors;
  onApply: (selection: FontSettings) => void;
  onClose: () => void;
}) {
  const [fontFamily, setFontFamily] = useState(settings.fontFamily);
  const [fontSize, setFontSize] = useState(settings.fontSize);
  const defaultFamily = settings.fontFamily === '' ? '' : DEFAULT_SETTINGS.fontFamily;
  const options = new Map([[defaultFamily, 'System monospace']]);
  for (const { value, family } of families) options.set(value, family);
  if (!options.has(settings.fontFamily)) options.set(settings.fontFamily, settings.fontFamily);

  return (
    <Modal id="font-picker-dialog" className="small-dialog" labelledBy="font-picker-title" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onApply({ fontFamily, fontSize });
        }}
      >
        <h2 id="font-picker-title">Choose terminal font</h2>
        <div className="fields">
          <label>
            Font family
            <select size={6} value={fontFamily} onChange={(event) => setFontFamily(event.currentTarget.value)}>
              {[...options].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <FontSizeControl size={fontSize} onChange={setFontSize} />
        </div>
        <FontPreview fontFamily={fontFamily} fontSize={fontSize} colors={colors} />
        <div className="dialog-actions">
          <button type="submit" className="accent">
            Apply
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}
