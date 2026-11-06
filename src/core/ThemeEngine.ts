/**
 * ThemeEngine.ts — High-contrast Theme & EventBus Engine for FRIDAY
 * Persists theme state in localStorage['friday-theme'] and emits 'theme:change' on EventBus.
 * Compatible with Atmospheric Halftone OS and Watermelon tokens.
 */

export type ThemeMode = 'dark' | 'light';

export interface ThemeChangeEvent {
  theme: ThemeMode;
  previousTheme: ThemeMode;
  timestamp: number;
}

export type ThemeChangeListener = (event: ThemeChangeEvent) => void;

class ThemeEventBus {
  private listeners: Map<string, Set<(data: unknown) => void>> = new Map();

  on(event: string, callback: (data: unknown) => void): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
    return () => this.off(event, callback);
  }

  off(event: string, callback: (data: unknown) => void): void {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      callbacks.delete(callback);
      if (callbacks.size === 0) {
        this.listeners.delete(event);
      }
    }
  }

  emit(event: string, data: unknown): void {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      callbacks.forEach((cb) => {
        try {
          cb(data);
        } catch (err) {
          console.error(`[ThemeEventBus] Error in listener for event '${event}':`, err);
        }
      });
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const EventBus = new ThemeEventBus();

export const THEME_STORAGE_KEY = 'friday-theme';

export class ThemeEngine {
  private static instance: ThemeEngine | null = null;
  private currentTheme: ThemeMode = 'dark';
  private initialized = false;

  private constructor() {
    this.init();
  }

  public static getInstance(): ThemeEngine {
    if (!ThemeEngine.instance) {
      ThemeEngine.instance = new ThemeEngine();
    }
    return ThemeEngine.instance;
  }

  public init(): void {
    if (this.initialized) return;
    this.currentTheme = this.resolveInitialTheme();
    this.applyToDOM(this.currentTheme);
    this.initialized = true;
  }

  public getTheme(): ThemeMode {
    return this.currentTheme;
  }

  public setTheme(newTheme: ThemeMode): void {
    if (newTheme !== 'dark' && newTheme !== 'light') {
      return;
    }

    const previousTheme = this.currentTheme;
    if (newTheme === previousTheme && this.initialized) {
      return;
    }

    this.currentTheme = newTheme;
    this.persistTheme(newTheme);
    this.applyToDOM(newTheme);

    const event: ThemeChangeEvent = {
      theme: newTheme,
      previousTheme,
      timestamp: Date.now(),
    };

    EventBus.emit('theme:change', event);
  }

  public toggleTheme(): ThemeMode {
    const next: ThemeMode = this.currentTheme === 'dark' ? 'light' : 'dark';
    this.setTheme(next);
    return next;
  }

  public subscribe(listener: ThemeChangeListener): () => void {
    const busListener = (data: unknown) => {
      listener(data as ThemeChangeEvent);
    };
    return EventBus.on('theme:change', busListener);
  }

  private getStorage(): Storage | null {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return window.localStorage;
    }
    return null;
  }

  private resolveInitialTheme(): ThemeMode {
    try {
      const storage = this.getStorage();
      if (storage) {
        const stored = storage.getItem(THEME_STORAGE_KEY);
        if (stored === 'light' || stored === 'dark') {
          return stored;
        }
      }
    } catch {
      // Fallback on restricted storage environments
    }
    return 'dark';
  }

  private persistTheme(theme: ThemeMode): void {
    try {
      const storage = this.getStorage();
      if (storage) {
        storage.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch {
      // Safe ignore on storage quota or security restrictions
    }
  }

  private applyToDOM(theme: ThemeMode): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
    root.setAttribute('data-theme', theme);
  }

  /** Testing helper to reset singleton instance between tests */
  public static resetInstance(): void {
    ThemeEngine.instance = null;
    EventBus.clear();
  }
}

export const themeEngine = ThemeEngine.getInstance();
