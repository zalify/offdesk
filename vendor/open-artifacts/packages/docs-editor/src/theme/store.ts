/**
 * State for the Theme and Format right-hand panel, saved custom themes (up to 20 in localStorage),
 * default theme for new docs, and undo/redo history for theme changes.
 */
import {
  BUILT_IN_THEME_MAP,
  type DocTheme,
  resolveDocTheme,
  sanitizeDocTheme,
} from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { displayOf, getDocs, setDocs, useDisplay, useDocs } from '../app/store.ts';
import { maybeSession } from '../app/session.ts';
import { initialTheme } from './initial.ts';
import { writeDisplay } from '../page/display.ts';
import { ensureWebFontLoaded } from '../page/web-fonts.ts';

export type InspectorMode = 'closed' | 'theme' | 'format';

export const MAX_CUSTOM_THEMES = 20;
const CUSTOM_THEMES_KEY = 'open-artifacts.docs.custom-themes';
const DEFAULT_THEME_KEY = 'open-artifacts.docs.default-theme';
const DEFAULT_SINCE_KEY = DEFAULT_THEME_KEY + '.since';

export interface SavedCustomTheme extends DocTheme {
  id: string;
  name: string;
}

function readCustomThemes(): SavedCustomTheme[] {
  try {
    const raw = globalThis.localStorage?.getItem(CUSTOM_THEMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: SavedCustomTheme[] = [];
    for (const item of parsed) {
      const cleaned = sanitizeDocTheme(item);
      if (cleaned?.id && cleaned.name) out.push(cleaned as SavedCustomTheme);
    }
    return out.slice(0, MAX_CUSTOM_THEMES);
  } catch {
    return [];
  }
}

function persistCustomThemes(list: SavedCustomTheme[]): boolean {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(list));
  } catch {
    toast.add({ title: 'Couldn\u2019t change your themes. Try again.', type: 'error' });
    return false;
  }
  useThemeUi.setState({ customThemes: list });
  return true;
}

function readDefaultThemeId(): string | null {
  try {
    return globalThis.localStorage?.getItem(DEFAULT_THEME_KEY) || null;
  } catch {
    return null;
  }
}

function persistDefaultThemeId(id: string | null): boolean {
  try {
    if (id) {
      localStorage.setItem(DEFAULT_SINCE_KEY, String(Date.now()));
      localStorage.setItem(DEFAULT_THEME_KEY, id);
    } else {
      localStorage.removeItem(DEFAULT_THEME_KEY);
      localStorage.removeItem(DEFAULT_SINCE_KEY);
    }
    return true;
  } catch {
    toast.add({ title: 'Couldn\u2019t save the default theme. Try again.', type: 'error' });
    return false;
  }
}

interface ThemeUiState {
  panel: InspectorMode;
  customThemes: SavedCustomTheme[];
  defaultThemeId: string | null;
  undoStack: Array<DocTheme | null>;
  redoStack: Array<DocTheme | null>;
}

export const useThemeUi = create<ThemeUiState>(() => ({
  panel: 'closed',
  customThemes: readCustomThemes(),
  defaultThemeId: readDefaultThemeId(),
  undoStack: [],
  redoStack: [],
}));

export function openRightPanel(mode: 'theme' | 'format'): void {
  // Close mutually exclusive right-hand panels (history, comments list).
  const docs = getDocs();
  if (docs.history || docs.comments === 'all') {
    setDocs({
      history: false,
      comments: docs.comments === 'all' ? (docs.listOverHidden ? 'hidden' : 'margin') : docs.comments,
    });
  }
  useThemeUi.setState({ panel: mode });
}

export function toggleRightPanel(mode: 'theme' | 'format'): void {
  const current = useThemeUi.getState().panel;
  if (current === mode) useThemeUi.setState({ panel: 'closed' });
  else openRightPanel(mode);
}

export function closeRightPanel(): void {
  if (useThemeUi.getState().panel !== 'closed') useThemeUi.setState({ panel: 'closed' });
}

// When History or Comments list opens, close the Theme / Format panel.
useDocs.subscribe((state, before) => {
  if (state.phase.kind === 'ready' && before.phase.kind === 'opening' && state.project && state.writable && maybeSession()?.viewer.role === 'owner') {
    let since: number;
    try {
      since = Number(globalThis.localStorage?.getItem(DEFAULT_SINCE_KEY));
    } catch {
      since = 0;
    }
    const { defaultThemeId, customThemes } = useThemeUi.getState();
    const theme = initialTheme(state.project, since, defaultThemeId, customThemes);
    if (theme) void writeDisplay('theme', theme);
  }
  if ((state.history && !before.history) || (state.comments === 'all' && before.comments !== 'all')) {
    closeRightPanel();
  }
});

/** Writes `next` theme to `display.theme` and records the previous value for Undo/Redo. */
export async function applyDocTheme(next: DocTheme | null, note?: string): Promise<boolean> {
  const before = displayOf(getDocs().project?.display).theme;
  const cleaned = next ? sanitizeDocTheme(next) : null;
  if (JSON.stringify(before) === JSON.stringify(cleaned)) return true;
  if (cleaned?.id) {
    const builtIn = BUILT_IN_THEME_MAP.get(cleaned.id);
    if (builtIn) {
      ensureWebFontLoaded(builtIn.headingFont);
      ensureWebFontLoaded(builtIn.textFont);
    }
  }
  const ok = await writeDisplay('theme', cleaned);
  if (!ok) return false;
  useThemeUi.setState(state => ({
    undoStack: [...state.undoStack.slice(-24), before],
    redoStack: [],
  }));
  announce(note ?? (cleaned?.name ? `Theme changed to ${cleaned.name}` : 'Theme reset to Original'));
  return true;
}

export async function undoThemeChange(): Promise<boolean> {
  const { undoStack, redoStack } = useThemeUi.getState();
  if (!undoStack.length) return false;
  const prev = undoStack[undoStack.length - 1] ?? null;
  const current = displayOf(getDocs().project?.display).theme;
  const ok = await writeDisplay('theme', prev);
  if (!ok) return false;
  useThemeUi.setState({
    undoStack: undoStack.slice(0, -1),
    redoStack: [...redoStack.slice(-24), current],
  });
  announce('Theme undone');
  return true;
}

export async function redoThemeChange(): Promise<boolean> {
  const { undoStack, redoStack } = useThemeUi.getState();
  if (!redoStack.length) return false;
  const next = redoStack[redoStack.length - 1] ?? null;
  const current = displayOf(getDocs().project?.display).theme;
  const ok = await writeDisplay('theme', next);
  if (!ok) return false;
  useThemeUi.setState({
    undoStack: [...undoStack.slice(-24), current],
    redoStack: redoStack.slice(0, -1),
  });
  announce('Theme redone');
  return true;
}

export function saveCustomTheme(name: string, source: DocTheme): SavedCustomTheme | null {
  const trimmed = name.trim().slice(0, 80);
  if (!trimmed) return null;
  const current = useThemeUi.getState().customThemes;
  if (current.length >= MAX_CUSTOM_THEMES) {
    toast.add({ title: `You can save up to ${MAX_CUSTOM_THEMES} custom themes. Delete one to add another.`, type: 'error' });
    return null;
  }
  const id = `custom-${Date.now().toString(36)}`;
  const cleaned = sanitizeDocTheme({ ...source, preset: source.preset ?? source.id, id, name: trimmed });
  if (!cleaned) return null;
  const saved: SavedCustomTheme = { ...cleaned, id, name: trimmed };
  if (!persistCustomThemes([...current, saved])) return null;
  toast.add({ title: `Saved theme \u201c${trimmed}\u201d`, type: 'success' });
  return saved;
}

export function updateCustomTheme(theme: DocTheme): void {
  const { customThemes } = useThemeUi.getState();
  const saved = customThemes.find(item => item.id === theme.id);
  const clean = sanitizeDocTheme(theme);
  if (!saved || !clean) return;
  const updated = { ...clean, id: saved.id, name: saved.name };
  if (persistCustomThemes(customThemes.map(item => item === saved ? updated : item)))
    toast.add({ title: `Updated theme \u201c${saved.name}\u201d`, type: 'success' });
}

export function deleteCustomTheme(id: string): void {
  const state = useThemeUi.getState();
  const target = state.customThemes.find(item => item.id === id);
  if (!target) return;
  const next = state.customThemes.filter(item => item.id !== id);
  if (!persistCustomThemes(next)) return;
  if (state.defaultThemeId === id) setDefaultNewDocTheme(null);
  toast.add({ title: `Deleted theme \u201c${target.name}\u201d` });
}

export function setDefaultNewDocTheme(id: string | null): void {
  if (!persistDefaultThemeId(id)) return;
  useThemeUi.setState({ defaultThemeId: id });
  announce(id ? 'Theme set for new Docs' : 'Cleared default theme for new Docs');
}

/** Tracks whether the page currently renders in dark mode (`data-theme="dark"` or system dark scheme). */
export function useDarkMode(): boolean {
  const read = () => {
    if (typeof document === 'undefined') return false;
    const explicit = document.documentElement.getAttribute('data-theme');
    if (explicit === 'dark') return true;
    if (explicit === 'light') return false;
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
  };
  const [dark, setDark] = useState(read);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const update = () => setDark(read());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener('change', update);
    return () => {
      observer.disconnect();
      mq?.removeEventListener('change', update);
    };
  }, []);
  return dark;
}

/** Returns the resolved active theme for the current document. */
export function useResolvedDocTheme() {
  const { theme } = useDisplay();
  const dark = useDarkMode();
  return useMemo(() => resolveDocTheme(theme, dark), [theme, dark]);
}
