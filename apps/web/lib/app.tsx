"use client";
/**
 * App-wide state: language, signed-in user and small toasts. Screens read
 * it through useApp(). Data loading goes through useLoad() and the client.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DependencyList,
} from "react";
import { client } from "./api";
import { keepSignedIn, SIGNED_OUT_EVENT } from "./api/service";
import { load, save } from "./api/store";
import { pick, type Bi, type Lang, type User } from "./model";

type Toast = { id: number; text: string; tone?: "ok" | "error" };
type Theme = "light" | "dark";

export interface AppState {
  lang: Lang;
  setLang: (l: Lang) => void;
  toggleLang: () => void;
  theme: Theme;
  toggleTheme: () => void;
  /** Inline translation: t("Record", "रिकॉर्ड"). */
  t: (en: string, hi: string) => string;
  /** Pick a bilingual value in the current language. */
  b: (v: Bi | null | undefined) => string;
  user: User | null;
  setUser: (u: User | null) => void;
  ready: boolean;
  toast: (text: string, tone?: Toast["tone"]) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  const [theme, setThemeState] = useState<Theme>("light");
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    const u = client.current();
    const l = load<Lang | null>("lang", null) || u?.lang || "en";
    // Hydrate from browser storage once on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUserState(u);
    setLangState(l);
    const initialTheme = load<string>("theme", load<string>("landing-theme", "light")) === "dark" ? "dark" : "light";
    setThemeState(initialTheme);
    document.documentElement.dataset.theme = initialTheme;
    document.documentElement.lang = l === "hi" ? "hi" : "en";
    setReady(true);
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    save("lang", l);
    document.documentElement.lang = l === "hi" ? "hi" : "en";
  }, []);

  const toggleTheme = useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    save("theme", next);
    setThemeState(next);
  }, [theme]);

  const toast = useCallback((text: string, tone?: Toast["tone"]) => {
    const id = ++seq.current;
    setToasts((x) => [...x, { id, text, tone }]);
    setTimeout(() => setToasts((x) => x.filter((t) => t.id !== id)), 3800);
  }, []);

  // Renew the sign-in before it expires, and show a signed-out state (not a
  // stale name) when the server stops accepting it.
  useEffect(() => {
    const check = () => keepSignedIn().catch(() => undefined);
    void check();
    const timer = setInterval(check, 5 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && void check();
    const onSignedOut = () => {
      setUserState(null);
      const hi = (load<Lang | null>("lang", null) || "en") === "hi";
      toast(hi ? "आपका साइन-इन खत्म हो गया है। कृपया फिर से साइन इन कीजिए।" : "Your sign-in has expired. Please sign in again.", "error");
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
    };
  }, [toast]);

  const value = useMemo<AppState>(
    () => ({
      lang,
      setLang,
      toggleLang: () => setLang(lang === "hi" ? "en" : "hi"),
      theme,
      toggleTheme,
      t: (en, hi) => (lang === "hi" ? hi : en),
      b: (v) => pick(v, lang),
      user,
      setUser: (u) => setUserState(u),
      ready,
      toast,
    }),
    [lang, setLang, theme, toggleTheme, user, ready, toast],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <p key={t.id} className={"toast " + (t.tone || "")}>
            {t.text}
          </p>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw Error("useApp outside AppProvider");
  return v;
}

/** Load async data; reruns when deps change. */
export function useLoad<T>(fn: () => Promise<T>, deps: DependencyList) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({
    loading: true,
  });
  const [tick, setTick] = useState(0);
  const previousDeps = useRef<DependencyList | null>(null);
  useEffect(() => {
    let live = true;
    const same = previousDeps.current !== null && deps.length === previousDeps.current.length && deps.every((value, i) => Object.is(value, previousDeps.current?.[i]));
    previousDeps.current = [...deps];
    setState((s) => same ? { ...s, error: undefined, loading: true } : { loading: true });
    fn().then(
      (data) => live && setState({ data, loading: false }),
      (e) => live && setState((s) => ({ ...(same ? { data: s.data } : {}), error: e instanceof Error ? e.message : String(e), loading: false })),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((n) => n + 1) };
}

/** True when the user asked the OS for less motion. */
export function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReduce(m.matches);
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}
