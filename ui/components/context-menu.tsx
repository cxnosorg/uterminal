import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { MenuState } from './menu.types';

export function ContextMenu({
  menu,
  close,
  report
}: {
  menu: MenuState;
  close: () => void;
  report: (error: unknown) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    // Positioning/focus are imperative DOM effects, not application state.
    element.style.left = Math.max(0, Math.min(menu.x, innerWidth - bounds.width)) + 'px';
    element.style.top = Math.max(0, Math.min(menu.y, innerHeight - bounds.height)) + 'px';
    element.focus({ preventScroll: true, focusVisible: menu.focusVisible });
  }, [menu]);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        close();
        if (event.key === 'Escape') {
          event.preventDefault();
          menu.after?.();
        }
      }
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', close);
    };
  }, [close, menu]);
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        if (!items.length) return;
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : index === -1
                ? event.key === 'ArrowDown'
                  ? 0
                  : items.length - 1
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
      }}
    >
      {menu.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          disabled={action.disabled}
          onClick={async () => {
            close();
            try {
              await action.run();
            } catch (error) {
              report(error);
            } finally {
              menu.after?.();
            }
          }}
        >
          {action.label}
        </button>
      ))}
    </div>,
    document.body
  );
}
