import { useEffect } from 'react';
import type { UiSettings } from '../../shared/ipc';

export function useAppearance(settings?: UiSettings | null) {
  const theme = settings?.effectiveTheme;
  const platform = settings?.platform;
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    if (platform) document.documentElement.dataset.platform = platform;
  }, [theme, platform]);
}
