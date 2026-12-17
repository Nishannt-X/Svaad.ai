"use client";
/** Guided walkthrough overlay. Placeholder until the tour work lands. */
export function startTour() {
  window.dispatchEvent(new CustomEvent("svaad:tour"));
}
export function Tour() {
  return null;
}
