import { TERMINAL_FONT_FAMILY_MAX_LENGTH } from '../../shared/models';

export interface SystemFont {
  family: string;
  value: string;
}

// Quote installed names that could be interpreted as CSS syntax or generic families.
function fontFamilyValue(family: string): string {
  const words = /^-?[\p{L}_][\p{L}\p{M}\p{N}_-]*( +-?[\p{L}_][\p{L}\p{M}\p{N}_-]*)*$/u;
  const keyword =
    /^(inherit|initial|unset|revert|revert-layer|default|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong)$/i;
  return words.test(family) && !keyword.test(family) ? family : JSON.stringify(family);
}

export async function listSystemFonts(): Promise<SystemFont[]> {
  const fontWindow: Window & { queryLocalFonts?: () => Promise<{ family: string }[]> } = window;
  if (!fontWindow.queryLocalFonts) return [];
  const fonts = await fontWindow.queryLocalFonts();
  const families = new Set(fonts.map(({ family }) => family.trim()));
  const options: SystemFont[] = [];
  for (const family of families) {
    if (!family || /\p{Cc}/u.test(family)) continue;
    const value = fontFamilyValue(family);
    if (value.length <= TERMINAL_FONT_FAMILY_MAX_LENGTH) options.push({ family, value });
  }
  return options.sort((left, right) => left.family.localeCompare(right.family));
}
