import type { ITheme } from '@xterm/xterm';
import type { TerminalColorScheme, TerminalPalette } from '../shared/models';

// Palettes and color schemes from GNOME Terminal's terminal-profile-editor.cc.
// https://gitlab.gnome.org/GNOME/gnome-terminal/-/blob/master/src/terminal-profile-editor.cc
const ANSI_PALETTES: Record<TerminalPalette, readonly string[]> = {
  gnome: [
    '#1e1e1e',
    '#c01c28',
    '#26a269',
    '#a2734c',
    '#12488b',
    '#a347ba',
    '#2aa1b3',
    '#cfcfcf',
    '#5d5d5d',
    '#f66151',
    '#33d17a',
    '#e9ad0c',
    '#2a7bde',
    '#c061cb',
    '#33c7de',
    '#ffffff'
  ],
  tango: [
    '#2e3436',
    '#cc0000',
    '#4e9a06',
    '#c4a000',
    '#3465a4',
    '#75507b',
    '#06989a',
    '#d3d7cf',
    '#555753',
    '#ef2929',
    '#8ae234',
    '#fce94f',
    '#729fcf',
    '#ad7fa8',
    '#34e2e2',
    '#eeeeec'
  ],
  'linux-console': [
    '#000000',
    '#aa0000',
    '#00aa00',
    '#aa5500',
    '#0000aa',
    '#aa00aa',
    '#00aaaa',
    '#aaaaaa',
    '#555555',
    '#ff5555',
    '#55ff55',
    '#ffff55',
    '#5555ff',
    '#ff55ff',
    '#55ffff',
    '#ffffff'
  ],
  xterm: [
    '#000000',
    '#cd0000',
    '#00cd00',
    '#cdcd00',
    '#0000ee',
    '#cd00cd',
    '#00cdcd',
    '#e5e5e5',
    '#7f7f7f',
    '#ff0000',
    '#00ff00',
    '#ffff00',
    '#5c5cff',
    '#ff00ff',
    '#00ffff',
    '#ffffff'
  ],
  rxvt: [
    '#000000',
    '#cd0000',
    '#00cd00',
    '#cdcd00',
    '#0000cd',
    '#cd00cd',
    '#00cdcd',
    '#faebd7',
    '#404040',
    '#ff0000',
    '#00ff00',
    '#ffff00',
    '#0000ff',
    '#ff00ff',
    '#00ffff',
    '#ffffff'
  ],
  solarized: [
    '#073642',
    '#dc322f',
    '#859900',
    '#b58900',
    '#268bd2',
    '#d33682',
    '#2aa198',
    '#eee8d5',
    '#002b36',
    '#cb4b16',
    '#586e75',
    '#657b83',
    '#839496',
    '#6c71c4',
    '#93a1a1',
    '#fdf6e3'
  ]
};

const TERMINAL_COLOR_SCHEMES: Record<
  Exclude<TerminalColorScheme, 'auto'>,
  { foreground: string; background: string }
> = {
  'black-on-light-yellow': { foreground: '#000000', background: '#ffffdd' },
  'black-on-white': { foreground: '#000000', background: '#ffffff' },
  'gray-on-black': { foreground: '#aaaaaa', background: '#000000' },
  'green-on-black': { foreground: '#00ff00', background: '#000000' },
  'white-on-black': { foreground: '#ffffff', background: '#000000' },
  'gnome-light': { foreground: '#1e1e1e', background: '#ffffff' },
  'gnome-dark': { foreground: '#cfcfcf', background: '#1e1e1e' },
  'tango-light': { foreground: '#2e3436', background: '#eeeeec' },
  'tango-dark': { foreground: '#d3d7cf', background: '#2e3436' },
  'solarized-light': { foreground: '#657b83', background: '#fdf6e3' },
  'solarized-dark': { foreground: '#839496', background: '#002b36' }
};

const AUTOMATIC_COLOR_SCHEMES = {
  dark: { foreground: '#d7e0eb', background: '#0b1019', cursor: '#4bd8bc', selectionBackground: '#4bd8bc55' },
  light: { foreground: '#202d3c', background: '#f9fbfd', cursor: '#087d67', selectionBackground: '#087d6744' }
};

const ANSI_COLOR_NAMES = [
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

export function resolveTerminalTheme(
  colorScheme: TerminalColorScheme,
  paletteName: TerminalPalette,
  appAppearance: 'dark' | 'light'
): ITheme {
  const selectedColors: ITheme =
    colorScheme === 'auto'
      ? AUTOMATIC_COLOR_SCHEMES[appAppearance]
      : TERMINAL_COLOR_SCHEMES[colorScheme] || AUTOMATIC_COLOR_SCHEMES[appAppearance];
  const selectedPalette = ANSI_PALETTES[paletteName] || ANSI_PALETTES.gnome;
  return {
    ...selectedColors,
    cursor: selectedColors.cursor ?? selectedColors.foreground,
    selectionBackground: selectedColors.selectionBackground ?? '#7f7f7f66',
    ...Object.fromEntries(ANSI_COLOR_NAMES.map((colorName, index) => [colorName, selectedPalette[index]]))
  };
}
