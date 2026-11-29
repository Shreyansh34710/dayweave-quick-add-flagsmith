export type ThemeMode = 'light' | 'dark';

export const DAYWEAVE_THEME_STORAGE_KEY = 'dayweave.theme';

export function readStoredThemePreference(): ThemeMode | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(DAYWEAVE_THEME_STORAGE_KEY);
    return raw === 'dark' || raw === 'light' ? raw : null;
  } catch {
    return null;
  }
}

export function getSystemTheme(): ThemeMode {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    return 'light';
  }
  return 'light';
}

export function resolveInitialTheme(): {
  theme: ThemeMode;
  hasExplicitChoice: boolean;
} {
  const stored = readStoredThemePreference();
  if (stored) {
    return { theme: stored, hasExplicitChoice: true };
  }
  return { theme: getSystemTheme(), hasExplicitChoice: false };
}

export function saveThemePreference(theme: ThemeMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DAYWEAVE_THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Ignore storage write errors for theme preference
  }
}

export function applyDocumentTheme(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
}
