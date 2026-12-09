// Real Chromium layout checks: jsdom cannot detect viewport backgrounds or scrollbars.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const electron = require('electron');

if (typeof electron === 'string') {
  const { spawnSync } = require('node:child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(electron, [__filename], { env, stdio: 'inherit', timeout: 60000 });
  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
} else {
  const { app, BrowserWindow } = electron;
  let root;
  let window;
  let exitCode = 0;
  app.whenReady().then(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'uterminal-layout-'));
    require('esbuild').buildSync({
      stdin: {
        resolveDir: path.join(__dirname, '..'),
        contents: `
          import { Terminal } from '@xterm/xterm';
          import { FitAddon } from '@xterm/addon-fit';
          import { TerminalSearchAddon } from './ui/terminal-search-addon';
          import { DEFAULT_SETTINGS } from './shared/models';
          import { SessionStore } from './ui/session-store';
          import { resolveTerminalTheme } from './ui/terminal-color-schemes';
          import './ui/style.css';
          const pane = document.createElement('div');
          pane.className = 'terminal-pane active';
          document.body.append(pane);
          const terminal = new Terminal({ scrollback: 1000 });
          const fit = new FitAddon();
          const search = new TerminalSearchAddon();
          terminal.loadAddon(fit);
          terminal.loadAddon(search);
          terminal.open(pane);
          const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const check = (ok, message) => { if (!ok) throw new Error(message); };
          window.checkSearch = async () => {
            const write = data => new Promise(resolve => terminal.write(data, resolve));
            let found;
            const find = (pattern, direction = 'previous') => {
              search.find(pattern, direction, value => { found = value; });
              return found;
            };
            terminal.reset();
            await write('first needle\\r\\n' + 'line\\r\\n'.repeat(200) + 'last needle');
            const buffer = terminal.buffer.active;
            check(buffer.baseY > 0, 'search did not exercise scrollback');
            check(find(/NEEDLE/gi), 'search missed the recent output');
            check(terminal.getSelectionPosition()?.start.y === 201, 'search did not start at the newest match');
            check(find(/NEEDLE/gi), 'search missed the older output');
            check(terminal.getSelectionPosition()?.start.y === 0, 'search did not select the older match');
            check(buffer.viewportY === 0, 'search did not reveal the older match');
            check(find(/NEEDLE/gi, 'next'), 'search did not navigate to the next match');
            check(terminal.getSelectionPosition()?.start.y === 201, 'next match did not select the recent output');
            search.clear();
            check(!terminal.hasSelection(), 'closing search did not clear its selection');
            await write('\\r\\n'.repeat(terminal.rows) + 'bottom match');
            check(find(/bottom match/g), 'search missed the last row of the buffer');
            check(find(/bottom match/g), 'backward search lost the only match');

            search.clear();
            terminal.reset();
            await write('prefix ERROR 7\\r\\nERROR 12\\r\\nerror 34\\r\\nERROR 56 suffix\\r\\nERROR 78');
            check(find(/^ERROR \\d+$/g), 'anchored regex did not match');
            check(terminal.getSelection() === 'ERROR 78', 'regex did not select the latest match');
            check(find(/^ERROR \\d+$/g), 'case-sensitive regex did not find the previous match');
            check(terminal.getSelection() === 'ERROR 12', 'regex navigation ignored case or line boundaries');
            check(find(/^ERROR \\d+$/g, 'query') && terminal.getSelection() === 'ERROR 12',
              'reapplying an equivalent query moved the current match');
            await tick();
            const active = pane.querySelector('.terminal-search-current');
            const other = pane.querySelectorAll('.terminal-search-match');
            check(active && other.length === 1, 'current and other matches are not both highlighted');
            check(getComputedStyle(active).backgroundColor !== getComputedStyle(other[0]).backgroundColor,
              'current match has no distinct highlight');
            check(find(/^ERROR \\d+$/gi) && find(/^ERROR \\d+$/gi), 'case-insensitive regex did not match');
            check(terminal.getSelection() === 'error 34', 'changing case sensitivity did not refresh matches');
            check(!find(/^/g), 'zero-width matches should not be selected');
            check(!find(/new output/g), 'unexpected match before terminal output arrived');
            await write('\\r\\nnew output');
            await new Promise(resolve => setTimeout(resolve, 220));
            await tick();
            check(found && pane.querySelector('.terminal-search-match'), 'new output did not refresh highlights');
            search.clear();
            check(!pane.querySelector('.terminal-search-match, .terminal-search-current'), 'clearing search left highlights');

            terminal.reset();
            terminal.resize(12, 8);
            await write('12345678901界END');
            check(find(/1\\u754cEND$/g), 'regex missed a match across a wide glyph at a line wrap');
            const range = terminal.getSelectionPosition();
            check(range?.start.x === 10 && range.end.y === 1 && range.end.x === 5, 'wrapped match selected the wrong cells');
            search.clear();

            await write('\\x1b[?1049hAlt output');
            check(terminal.buffer.active.type === 'alternate' && find(/Alt output/gu), 'search missed the alternate screen');
            check(pane.querySelector('.terminal-search-current')?.getBoundingClientRect().width > 0,
              'alternate screen match has no visible highlight');
            await write('\\x1b[?1049l');
            check(!pane.querySelector('.terminal-search-current'), 'alternate screen left a highlight in the main buffer');
            search.clear();
          };
          window.checkSessionColors = async () => {
            const escape = String.fromCharCode(27);
            const osc = (command, data) => escape + ']' + command + ';' + data + String.fromCharCode(7);
            const responses = [];
            const store = new SessionStore({
              openSession: async kind => ({ id: kind, kind }),
              closeSession: async () => {},
              sendInput: (_id, response) => responses.push(response)
            }, () => ({ terminal: new Terminal(), fit: new FitAddon() }), error => { throw error; });
            try {
              for (const kind of ['ssh', 'serial']) {
                const tab = await store.open(kind);
                const settings = { ...DEFAULT_SETTINGS, effectiveTheme: 'light' };
                store.configure(tab.key, settings);
                tab.terminal.open(pane);
                store.event({ id: tab.id, event: 'status', value: 'Connected' });
                const write = data => new Promise(resolve => {
                  store.event({ id: tab.id, event: 'data', value: new TextEncoder().encode(data) });
                  tab.terminal.write('', resolve);
                });
                const query = osc(10, '?;?;?') + osc(4, '1;?');
                const expectColors = async colors => {
                  responses.length = 0;
                  await write(query);
                  const commands = ['10', '11', '12', '4;1'];
                  for (const [index, color] of colors.entries()) {
                    check(responses.some(response => response.includes(commands[index] + ';rgb:' + color)),
                      kind + ' did not report the expected color for OSC ' + commands[index] + ': ' + responses.join(' '));
                  }
                };
                const override = osc(10, '#010203;#040506;#070809') + osc(4, '1;#00ff00');
                await write(override + escape + '[31mR' + escape + '[0m');
                check(tab.terminal.buffer.active.getLine(0).getCell(0).getFgColor() === 1, 'ANSI red text lost its palette index');
                await expectColors(kind === 'serial'
                  ? ['2020/2d2d/3c3c', 'f9f9/fbfb/fdfd', '0808/7d7d/6767', 'c0c0/1c1c/2828']
                  : ['0101/0202/0303', '0404/0505/0606', '0707/0808/0909', '0000/ffff/0000']);
                if (kind === 'serial') {
                  store.configure(tab.key, { ...settings, effectiveTheme: 'dark', terminalPalette: 'tango' });
                  await write(osc(11, '#040506') + osc(12, '#070809'));
                  await expectColors(['d7d7/e0e0/ebeb', '0b0b/1010/1919', '4b4b/d8d8/bcbc', 'cccc/0000/0000']);
                  store.configure(tab.key, { ...settings, terminalColorScheme: 'solarized-dark' });
                  await write(override);
                  await expectColors(['8383/9494/9696', '0000/2b2b/3636', '8383/9494/9696', 'c0c0/1c1c/2828']);
                }
                await store.close(tab);
              }
            } finally {
              store.dispose();
            }
          };
          window.checkTabs = async () => {
            const bar = document.createElement('div');
            bar.className = 'tab-bar';
            bar.style.cssText = 'position:fixed;top:0;left:0;width:600px;z-index:100';
            bar.innerHTML = '<div class="tab active">Selected</div><div class="tab">Other</div><div class="tab">Another</div>';
            document.body.append(bar);
            const [selected, other] = bar.children;
            const colors = [];
            for (const appearance of ['light', 'dark']) {
              document.documentElement.dataset.theme = appearance;
              await tick();
              const active = getComputedStyle(selected);
              check(active.backgroundColor !== getComputedStyle(bar).backgroundColor, 'active tab blends into tab bar');
              check(getComputedStyle(other).backgroundColor === 'rgba(0, 0, 0, 0)', 'inactive tab should blend into tab bar');
              check(active.boxShadow === 'none' && active.fontWeight === '400', 'active tab still uses underline or bold');
              check(parseFloat(active.borderTopLeftRadius) > 0, 'active tab is not rounded');
              for (const pseudo of ['::before', '::after']) {
                const curve = getComputedStyle(selected, pseudo);
                check(curve.width === '8px' && curve.height === '8px', 'bottom curve size is incorrect');
                check(curve.backgroundImage.includes('radial-gradient'), 'outward bottom curve is missing');
                check(curve.pointerEvents === 'none', 'bottom curve intercepts neighboring tab clicks');
              }
              check(getComputedStyle(other, '::after').width === '1px', 'inactive tab separator is missing');
              colors.push(active.backgroundColor);
            }
            check(colors[0] !== colors[1], 'tab surface does not follow app theme');
            const wide = selected.getBoundingClientRect().width;
            bar.append(other.cloneNode(true));
            await tick();
            check(selected.getBoundingClientRect().width < wide, 'tabs do not compress as more are added');
            check(bar.scrollWidth === bar.clientWidth, 'tabs overflow before reaching minimum width');
            for (let i = 4; i < 20; i++) {
              const tab = document.createElement('div');
              tab.className = 'tab';
              tab.innerHTML = '<button class="tab-select"><span class="dot"></span><span class="kind-icon"></span><span class="title">A very long connection title</span></button><button class="close">×</button>';
              bar.append(tab);
            }
            await tick();
            check(selected.getBoundingClientRect().width === 96, 'tabs shrink below usable minimum width');
            check(bar.scrollWidth > bar.clientWidth, 'many tabs do not enable horizontal overflow');
            check(bar.scrollHeight === bar.clientHeight, 'tab row develops vertical overflow');
            const last = bar.lastElementChild;
            last.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            await tick();
            check(bar.scrollLeft > 0, 'overflowed tab cannot be scrolled into view');
            check(getComputedStyle(last.querySelector('.kind-icon')).display === 'none', 'compact tabs do not prioritize the title');
            const close = last.querySelector('.close').getBoundingClientRect();
            const bounds = last.getBoundingClientRect();
            check(close.width === 22 && close.right <= bounds.right, 'compact tab close button is clipped');
            bar.remove();
          };
          window.checkLayout = async (scheme, width, height) => {
            const theme = resolveTerminalTheme(scheme, 'gnome', 'light');
            document.documentElement.style.colorScheme = 'light';
            pane.style.cssText = 'width:' + width + 'px;height:' + height + 'px;background:' + theme.background;
            terminal.options.theme = theme;
            await document.fonts.ready;
            fit.fit();
            await new Promise(resolve => terminal.write('line\\r\\n'.repeat(200), resolve));
            await tick();
            const element = terminal.element;
            const viewport = element.querySelector('.xterm-viewport');
            const scrollable = element.querySelector('.xterm-scrollable-element');
            const screen = element.querySelector('.xterm-screen');
            const bg = getComputedStyle(pane).backgroundColor;
            check(getComputedStyle(element).backgroundColor === bg, 'terminal padding background differs');
            check(getComputedStyle(viewport).backgroundColor === bg, 'legacy viewport background differs');
            check(getComputedStyle(scrollable).backgroundColor === bg, 'scrollable background differs');
            check(getComputedStyle(viewport).overflowY === 'hidden', 'legacy viewport exposes native scrollbar');
            check(viewport.offsetWidth === viewport.clientWidth, 'legacy viewport reserves scrollbar space');
            const p = pane.getBoundingClientRect();
            const e = element.getBoundingClientRect();
            const s = screen.getBoundingClientRect();
            check(e.height === p.height && e.width === p.width, 'terminal does not fill panel');
            check(s.left - p.left === 8 && s.top - p.top === 4, 'text padding is incorrect');
            check(s.bottom <= p.bottom - 4 && s.right <= p.right - 8, 'terminal grid overflows padding');
            check(p.bottom - 4 - s.bottom < s.height / terminal.rows + 1, 'more than one unused row');
            terminal.scrollToTop();
            await tick();
            check(terminal.buffer.active.viewportY === 0, 'scroll to top failed');
            terminal.scrollToBottom();
            await tick();
            check(terminal.buffer.active.viewportY === terminal.buffer.active.baseY, 'scroll to bottom failed');
            check(terminal.buffer.active.baseY > 0, 'scrollback was not exercised');
            const slider = scrollable.querySelector('.scrollbar.vertical > .slider');
            const probe = document.createElement('div');
            document.body.append(probe);
            const colors = [];
            for (const appearance of ['light', 'dark']) {
              document.documentElement.dataset.theme = appearance;
              await tick();
              check(getComputedStyle(slider).width === '6px', 'scrollbar thumb is not slim');
              const thumb = slider.getBoundingClientRect();
              const track = slider.parentElement.getBoundingClientRect();
              check(thumb.left >= track.left && thumb.right <= track.right, 'thumb is outside drag target');
              probe.style.backgroundColor = 'var(--muted)';
              const color = getComputedStyle(slider).backgroundColor;
              check(color === getComputedStyle(probe).backgroundColor, 'thumb does not follow app theme');
              const luminance = css => {
                const rgb = css.match(/[\\d.]+/g).map(Number);
                check(rgb.length === 3 || rgb[3] === 1, 'thumb must be opaque');
                return rgb.slice(0, 3).map(v => {
                  v /= 255;
                  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
                }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
              };
              const foreground = luminance(color);
              const background = luminance(bg);
              check((Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) >= 3,
                'scrollbar contrast is below 3:1');
              colors.push(color);
              slider.classList.add('active');
              probe.style.backgroundColor = 'var(--muted)';
              check(getComputedStyle(slider).backgroundColor === getComputedStyle(probe).backgroundColor, 'drag color does not retain the readable app theme color');
              slider.classList.remove('active');
              check(getComputedStyle(scrollable).backgroundColor === bg, 'app theme changed terminal background');
            }
            check(colors[0] !== colors[1], 'app theme switch did not change thumb color');
            probe.remove();
            return { bg, width, height, viewportWidth: innerWidth, cols: terminal.cols, rows: terminal.rows };
          };
        `
      },
      bundle: true,
      outfile: path.join(root, 'fixture.js')
    });
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><link rel="stylesheet" href="fixture.css"><body><script src="fixture.js"></script></body>');
    window = new BrowserWindow({ show: false, width: 1000, height: 800, webPreferences: { backgroundThrottling: false } });
    await window.loadFile(path.join(root, 'index.html'));
    await window.webContents.executeJavaScript('window.checkSessionColors()');
    console.log('PASS serial settings control colors, ANSI text still uses the palette, and SSH can set its own colors');
    await window.webContents.executeJavaScript('window.checkTabs()');
    console.log('PASS tab curves, themes, compression and scrolling with 20 tabs');
    await window.webContents.executeJavaScript('window.checkSearch()');
    console.log('PASS terminal search covers scrollback, regex, case sensitivity, wrapped lines and highlights');
    for (const scheme of ['gnome-dark', 'gnome-light', 'solarized-dark']) {
      for (const [width, height] of [[800, 600], [613, 437]]) {
        const result = await window.webContents.executeJavaScript(`window.checkLayout(${JSON.stringify(scheme)}, ${width}, ${height})`);
        const image = await window.webContents.capturePage();
        const size = image.getSize();
        const pixels = image.toBitmap();
        const scale = size.width / result.viewportWidth;
        const expected = result.bg.match(/\d+/g).slice(0, 3).map(Number);
        for (const [x, y] of [[2, 2], [width - 2, 2], [2, height - 2], [width - 2, height - 2]]) {
          const offset = (Math.floor(y * scale) * size.width + Math.floor(x * scale)) * 4;
          assert.deepEqual([pixels[offset + 2], pixels[offset + 1], pixels[offset]], expected, `${scheme}: corner ${x},${y} background`);
        }
        console.log(`PASS ${scheme} ${width}x${height}: padding, corners, fit, scrollback and slim scrollbar in both app themes`);
      }
    }
  }).catch(error => {
    console.error(error);
    exitCode = 1;
  }).finally(() => {
    if (window && !window.isDestroyed()) window.destroy();
    if (root) fs.rmSync(root, { recursive: true, force: true });
    app.exit(exitCode);
  });
}
