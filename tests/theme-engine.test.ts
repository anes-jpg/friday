import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { ThemeEngine, EventBus, THEME_STORAGE_KEY, ThemeChangeEvent } from "../src/core/ThemeEngine";

describe("ThemeEngine & EventBus", () => {
  let localStorageMock: Record<string, string> = {};
  let classListMock: Set<string>;
  let attributesMock: Record<string, string>;

  beforeEach(() => {
    localStorageMock = {};
    classListMock = new Set<string>();
    attributesMock = {};

    vi.stubGlobal("localStorage", {
      getItem: (key: string) => localStorageMock[key] ?? null,
      setItem: (key: string, value: string) => {
        localStorageMock[key] = value;
      },
      removeItem: (key: string) => {
        delete localStorageMock[key];
      },
      clear: () => {
        localStorageMock = {};
      },
    });

    vi.stubGlobal("document", {
      documentElement: {
        classList: {
          add: (cls: string) => classListMock.add(cls),
          remove: (cls: string) => classListMock.delete(cls),
          contains: (cls: string) => classListMock.has(cls),
        },
        setAttribute: (key: string, val: string) => {
          attributesMock[key] = val;
        },
        getAttribute: (key: string) => attributesMock[key] ?? null,
      },
    });

    ThemeEngine.resetInstance();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    ThemeEngine.resetInstance();
  });

  it("initializes with default dark theme when storage is empty", () => {
    const engine = ThemeEngine.getInstance();
    expect(engine.getTheme()).toBe("dark");
    expect(classListMock.has("dark")).toBe(true);
    expect(classListMock.has("light")).toBe(false);
    expect(attributesMock["data-theme"]).toBe("dark");
  });

  it("initializes with stored light theme if persisted in localStorage", () => {
    localStorageMock[THEME_STORAGE_KEY] = "light";
    const engine = ThemeEngine.getInstance();
    expect(engine.getTheme()).toBe("light");
    expect(classListMock.has("light")).toBe(true);
    expect(classListMock.has("dark")).toBe(false);
    expect(attributesMock["data-theme"]).toBe("light");
  });

  it("updates theme, DOM classes, and localStorage on setTheme('light')", () => {
    const engine = ThemeEngine.getInstance();
    engine.setTheme("light");

    expect(engine.getTheme()).toBe("light");
    expect(localStorageMock[THEME_STORAGE_KEY]).toBe("light");
    expect(classListMock.has("light")).toBe(true);
    expect(classListMock.has("dark")).toBe(false);
    expect(attributesMock["data-theme"]).toBe("light");
  });

  it("toggles theme between dark and light with toggleTheme()", () => {
    const engine = ThemeEngine.getInstance();
    expect(engine.getTheme()).toBe("dark");

    const toggled1 = engine.toggleTheme();
    expect(toggled1).toBe("light");
    expect(engine.getTheme()).toBe("light");
    expect(localStorageMock[THEME_STORAGE_KEY]).toBe("light");

    const toggled2 = engine.toggleTheme();
    expect(toggled2).toBe("dark");
    expect(engine.getTheme()).toBe("dark");
    expect(localStorageMock[THEME_STORAGE_KEY]).toBe("dark");
  });

  it("emits 'theme:change' event with correct payload on theme switch", () => {
    const engine = ThemeEngine.getInstance();
    const events: ThemeChangeEvent[] = [];

    const unsubscribe = engine.subscribe((event) => {
      events.push(event);
    });

    engine.setTheme("light");

    expect(events.length).toBe(1);
    expect(events[0].theme).toBe("light");
    expect(events[0].previousTheme).toBe("dark");
    expect(typeof events[0].timestamp).toBe("number");

    unsubscribe();
  });

  it("does not emit duplicate event when setting the same theme", () => {
    const engine = ThemeEngine.getInstance();
    const events: ThemeChangeEvent[] = [];

    engine.subscribe((event) => {
      events.push(event);
    });

    engine.setTheme("dark"); // Already dark
    expect(events.length).toBe(0);
  });

  it("unsubscribes listener cleanly", () => {
    const engine = ThemeEngine.getInstance();
    let callCount = 0;

    const unsubscribe = engine.subscribe(() => {
      callCount++;
    });

    engine.setTheme("light");
    expect(callCount).toBe(1);

    unsubscribe();
    engine.setTheme("dark");
    expect(callCount).toBe(1);
  });

  it("isolates errors in event listeners so subsequent listeners still execute", () => {
    const engine = ThemeEngine.getInstance();
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    let secondListenerFired = false;

    EventBus.on("theme:change", () => {
      throw new Error("Broken listener");
    });

    EventBus.on("theme:change", () => {
      secondListenerFired = true;
    });

    engine.setTheme("light");

    expect(secondListenerFired).toBe(true);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
