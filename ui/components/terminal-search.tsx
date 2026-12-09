import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { UiSettings } from '../../shared/ipc';
import type { SessionTab } from '../session-store';
import type { SearchDirection } from '../terminal-search-addon';
import { Icon } from './icons';

export interface TerminalSearchHandle {
  open: () => void;
}

export function TerminalSearch({
  tab,
  platform,
  ref
}: {
  tab: SessionTab;
  platform: UiSettings['platform'];
  ref: Ref<TerminalSearchHandle>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [regex, setRegex] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const openSearch = useCallback(() => {
    if (input.current) {
      input.current.focus();
      input.current.select();
    } else setOpen(true);
  }, []);
  useImperativeHandle(ref, () => ({ open: openSearch }), [openSearch]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.key.toLowerCase() !== 'f') return;
      // Microsoft Pinyin uses Ctrl+Shift+F to switch character sets on Windows.
      const matches =
        platform === 'darwin'
          ? event.metaKey && !event.ctrlKey && !event.shiftKey
          : event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!matches || document.querySelector('dialog[open], .context-menu')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) openSearch();
    };
    // Capture before xterm can send the keystroke to the session.
    document.addEventListener('keydown', handleShortcut, true);
    return () => document.removeEventListener('keydown', handleShortcut, true);
  }, [openSearch, platform]);

  useLayoutEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return () => {
      if (!tab.closing) tab.search.clear();
    };
  }, [open, tab]);

  const find = (value: string, direction: SearchDirection = 'query', matchCase = caseSensitive, useRegex = regex) => {
    if (!value) {
      tab.search.clear();
      setInvalid(false);
      return;
    }
    let pattern: RegExp;
    try {
      const source = useRegex ? value : value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern = new RegExp(source, matchCase ? 'gu' : 'giu');
    } catch {
      tab.search.clear();
      setInvalid(true);
      return;
    }
    setInvalid(false);
    tab.search.find(pattern, direction, setFound);
  };
  const close = () => {
    setOpen(false);
    setQuery('');
    setInvalid(false);
    tab.terminal.focus();
  };

  if (!open) return null;
  return (
    <div
      className="terminal-search"
      role="search"
      aria-label="Terminal output"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (event.key === 'Enter' && event.target === input.current && query && !invalid) {
          event.preventDefault();
          find(query, event.shiftKey ? 'previous' : 'next');
        }
      }}
    >
      <input
        ref={input}
        type="text"
        aria-label="Search terminal output"
        aria-invalid={invalid || undefined}
        placeholder="Search terminal output…"
        value={query}
        onChange={(event) => {
          const value = event.target.value;
          setQuery(value);
          find(value);
        }}
      />
      <button
        type="button"
        title="Match case"
        aria-label="Match case"
        aria-pressed={caseSensitive}
        onClick={() => {
          setCaseSensitive(!caseSensitive);
          find(query, 'query', !caseSensitive);
        }}
      >
        Aa
      </button>
      <button
        type="button"
        title="Use regular expression"
        aria-label="Use regular expression"
        aria-pressed={regex}
        onClick={() => {
          setRegex(!regex);
          find(query, 'query', caseSensitive, !regex);
        }}
      >
        .*
      </button>
      <span role="status">{invalid ? 'Invalid regular expression' : query && !found ? 'No matches' : ''}</span>
      <button
        type="button"
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        disabled={!query || invalid}
        onClick={() => find(query, 'previous')}
      >
        <Icon name="chevron-up" />
      </button>
      <button
        type="button"
        title="Next match (Enter)"
        aria-label="Next match"
        disabled={!query || invalid}
        onClick={() => find(query, 'next')}
      >
        <Icon name="chevron-down" />
      </button>
      <button type="button" title="Close search (Esc)" aria-label="Close search" onClick={close}>
        <Icon name="close" />
      </button>
    </div>
  );
}
