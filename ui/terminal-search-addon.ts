import type { IDisposable, ITerminalAddon, Terminal } from '@xterm/xterm';

interface Match {
  start: number;
  end: number;
}

export type SearchDirection = 'next' | 'previous' | 'query';

function collectMatches(terminal: Terminal, pattern: RegExp) {
  const buffer = terminal.buffer.active;
  const { cols } = terminal;
  const cell = buffer.getNullCell();
  const matches: Match[] = [];
  for (let row = 0; row < buffer.length;) {
    const firstRow = row;
    const columnsPerRow: number[] = [];
    let text = '';
    let line = buffer.getLine(row);
    while (line) {
      const next = buffer.getLine(++row);
      const wraps = !!next?.isWrapped;
      let width = Math.min(cols, line.length);
      // A wide glyph that wraps leaves an unused cell at the end of the preceding row.
      const lastCell = wraps ? line.getCell(width - 1, cell) : undefined;
      if (lastCell?.getWidth() === 1 && lastCell.getCode() === 0 && next.getCell(0, cell)?.getWidth() === 2) width--;
      text += line.translateToString(!wraps, 0, width);
      columnsPerRow.push(width);
      line = wraps ? next : undefined;
    }
    if (row === firstRow) row++;

    let offsets: number[] | undefined;
    for (const match of text.matchAll(pattern)) {
      if (!match[0].length) continue;
      // Build the mapping only for lines that match. Each UTF-16 offset maps to a whole terminal cell.
      if (!offsets) {
        offsets = [];
        for (const [index, width] of columnsPerRow.entries()) {
          const part = buffer.getLine(firstRow + index)!;
          for (let col = 0; col < width && offsets.length < text.length; col++) {
            const entry = part.getCell(col, cell);
            if (!entry?.getWidth()) continue;
            const offset = (firstRow + index) * cols + col;
            const chars = entry.getChars();
            for (let unit = 0; unit < (chars.length || 1); unit++) offsets.push(offset);
          }
        }
      }
      const start = offsets[match.index];
      const last = offsets[match.index + match[0].length - 1];
      const width = buffer.getLine(Math.floor(last / cols))?.getCell(last % cols, cell)?.getWidth() ?? 1;
      const end = last + width;
      const previous = matches.at(-1);
      if (previous?.start === start && previous?.end === end) continue;
      matches.push({ start, end });
    }
  }
  return matches;
}

export class TerminalSearchAddon implements ITerminalAddon {
  private terminal!: Terminal;
  private subscriptions: IDisposable[] = [];
  private highlightLayer: HTMLDivElement | undefined;
  private bufferLength = 0;
  private cursorRow = 0;
  private matches: Match[] = [];
  private current: Match | undefined;
  private search: { pattern: RegExp; showResult: (found: boolean) => void } | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  activate(terminal: Terminal) {
    this.terminal = terminal;
    this.subscriptions = [
      terminal.onScroll(() => {
        const { length, baseY, cursorY } = terminal.buffer.active;
        if (length !== this.bufferLength || baseY + cursorY !== this.cursorRow) this.scheduleRefresh();
        this.renderHighlights();
      }),
      terminal.onWriteParsed(() => this.scheduleRefresh()),
      terminal.onResize(() => this.scheduleRefresh()),
      terminal.buffer.onBufferChange(() => {
        this.matches = [];
        this.current = undefined;
        this.renderHighlights();
        this.scheduleRefresh();
      })
    ];
  }

  find(pattern: RegExp, direction: SearchDirection, showResult: (found: boolean) => void) {
    const same = this.search?.pattern.source === pattern.source && this.search.pattern.flags === pattern.flags;
    this.search = { pattern, showResult };
    if (!same || this.refreshTimer !== undefined) this.refresh();

    const { terminal, matches } = this;
    const index = same ? matches.indexOf(this.current) : -1;
    const step = direction === 'previous' ? -1 : direction === 'next' ? 1 : 0;
    const next = index < 0 ? matches.length - 1 : (index + step + matches.length) % matches.length;
    this.current = matches[next];
    if (this.current) {
      const { cols, rows } = terminal;
      const { start, end } = this.current;
      const row = Math.floor(start / cols);
      terminal.select(start % cols, row, end - start);
      const top = terminal.buffer.active.viewportY;
      if (row < top || row >= top + rows) terminal.scrollToLine(Math.max(0, row - Math.floor(rows / 2)));
    } else terminal.clearSelection();
    this.renderHighlights();
    showResult(matches.length > 0);
  }

  clear() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    if (this.search) this.terminal.clearSelection();
    this.search = undefined;
    this.current = undefined;
    this.matches = [];
    this.highlightLayer?.remove();
    this.highlightLayer = undefined;
  }

  dispose() {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.clear();
  }

  private scheduleRefresh() {
    if (!this.search || this.refreshTimer !== undefined) return;
    this.refreshTimer = setTimeout(() => {
      this.refresh();
      this.renderHighlights();
      this.search?.showResult(this.matches.length > 0);
    }, 150);
  }

  private refresh() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
    const { terminal } = this;
    const position = this.current && terminal.getSelectionPosition()?.start;
    this.matches = this.search ? collectMatches(terminal, this.search.pattern) : [];
    const { length, baseY, cursorY } = terminal.buffer.active;
    this.bufferLength = length;
    this.cursorRow = baseY + cursorY;
    this.current = position && this.matches.find(({ start }) => start === position.y * terminal.cols + position.x);
  }

  private renderHighlights() {
    if (!this.search) return;
    const { terminal } = this;
    const screen = terminal.element?.querySelector('.xterm-screen');
    if (!screen) return;
    const { cols, rows } = terminal;
    const { viewportY } = terminal.buffer.active;
    const viewportStart = viewportY * cols;
    const viewportEnd = viewportStart + rows * cols;
    const document = screen.ownerDocument;
    const highlights = document.createDocumentFragment();
    for (const match of this.matches) {
      if (match.end <= viewportStart) continue;
      if (match.start >= viewportEnd) break;
      const end = Math.min(match.end, viewportEnd);
      for (let offset = Math.max(match.start, viewportStart); offset < end;) {
        const row = Math.floor(offset / cols);
        const x = offset % cols;
        const width = Math.min(cols - x, end - offset);
        const element = document.createElement('span');
        element.className = match === this.current ? 'terminal-search-current' : 'terminal-search-match';
        element.style.left = `${(x / cols) * 100}%`;
        element.style.top = `${((row - viewportY) / rows) * 100}%`;
        element.style.width = `${(width / cols) * 100}%`;
        element.style.height = `${100 / rows}%`;
        highlights.append(element);
        offset += width;
      }
    }
    if (!this.highlightLayer) {
      this.highlightLayer = document.createElement('div');
      this.highlightLayer.className = 'terminal-search-highlights';
      this.highlightLayer.setAttribute('aria-hidden', 'true');
      screen.append(this.highlightLayer);
    }
    this.highlightLayer.replaceChildren(highlights);
  }
}
