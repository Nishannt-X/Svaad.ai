import { createContext, useContext } from "react";
import type { User, Shelf } from "./api";
import type { Lang, Pair } from "./recipes";
export type Kitchen = {
  lang: Lang;
  switchLang: () => void;
  t: (en: string, hi: string) => string;
  p: (value: Pair) => string;
  user: User | null;
  shelf: Shelf;
  refresh: () => Promise<void>;
  ready: boolean;
  error: string;
};
export const KitchenContext = createContext<Kitchen | null>(null);
export function useKitchen() {
  const value = useContext(KitchenContext);
  if (!value) throw Error("Missing kitchen context");
  return value;
}
