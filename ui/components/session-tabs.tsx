import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { SessionStore, SessionView } from '../session-store';
import { Icon } from './icons';

type DropTarget = { key: string; position: 'before' | 'after' };

export function SessionTabs({
  tabs,
  selected,
  sessions,
  onMaximize
}: {
  tabs: readonly SessionView[];
  selected: string | null;
  sessions: SessionStore;
  onMaximize: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    let frame = 0;
    const revealSelected = () => {
      element.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    revealSelected();
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(revealSelected);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [selected, tabs.length]);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const scroll = (event: WheelEvent) => {
      if (event.ctrlKey || element.scrollWidth <= element.clientWidth) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
      element.scrollLeft += delta * scale;
      event.preventDefault();
    };
    element.addEventListener('wheel', scroll, { passive: false });
    return () => element.removeEventListener('wheel', scroll);
  }, [tabs.length]);
  if (!tabs.length) return null;

  const dropTarget = (element: HTMLDivElement, clientX: number): DropTarget | null => {
    const sourceIndex = tabs.findIndex((tab) => tab.key === dragged);
    const children = element.children;
    const source = children[sourceIndex];
    if (!source) return null;

    let index = sourceIndex;
    const position = clientX < source.getBoundingClientRect().left ? 'before' : 'after';
    if (position === 'before') {
      while (index > 0 && clientX < children[index - 1].getBoundingClientRect().right) index--;
    } else {
      while (index + 1 < children.length && clientX >= children[index + 1].getBoundingClientRect().left) index++;
    }
    return index === sourceIndex ? null : { key: tabs[index].key, position };
  };

  return (
    <div
      ref={bar}
      className="tab-bar"
      role="tablist"
      aria-label="Terminal sessions"
      onDoubleClick={(event) => {
        if (event.target === event.currentTarget) onMaximize();
      }}
      onDragOver={(event) => {
        if (!dragged) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const target = dropTarget(event.currentTarget, event.clientX);
        setDrop((current) =>
          current?.key === target?.key && current?.position === target?.position ? current : target
        );
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
      }}
      onDrop={(event) => {
        if (!dragged) return;
        event.preventDefault();
        const target = dropTarget(event.currentTarget, event.clientX);
        if (target) sessions.reorder(dragged, target.key, target.position);
        setDragged(null);
        setDrop(null);
      }}
      onDragEnd={() => {
        setDragged(null);
        setDrop(null);
      }}
    >
      {tabs.map((tab) => (
        <div
          key={tab.key}
          className={
            'tab' +
            (selected === tab.key ? ' active' : '') +
            (tab.ended ? ' ended' : '') +
            (dragged === tab.key ? ' dragging' : '') +
            (drop?.key === tab.key ? ' drop-' + drop.position : '')
          }
          draggable
          onDragStart={(event) => {
            if ((event.target as HTMLElement).closest('.close')) {
              event.preventDefault();
              return;
            }
            setDragged(tab.key);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', tab.key);
          }}
        >
          {drop?.key === tab.key && <span className="tab-drop-marker" aria-hidden="true" />}
          <button
            id={'tab-' + tab.key}
            className="tab-select"
            role="tab"
            aria-selected={selected === tab.key}
            tabIndex={selected === tab.key ? 0 : -1}
            aria-controls={'terminal-' + tab.key}
            title={tab.title + ' — ' + tab.status}
            onClick={() => {
              flushSync(() => sessions.select(tab.key));
              sessions.getRuntime(tab.key)?.terminal.focus();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Delete') {
                event.preventDefault();
                void sessions.close(tab);
                return;
              }
            }}
          >
            <span className="dot" />
            <Icon name={tab.kind} className="kind-icon" />
            <span className="title">{tab.title}</span>
          </button>
          <button
            className="close"
            title="Close tab"
            aria-label={'Close ' + tab.title}
            onClick={() => void sessions.close(tab)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
