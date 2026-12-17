"use client";
export default function ErrorScreen({ reset }: { reset: () => void }) {
  return (
    <section className="section">
      <h1>Couldn’t open this page</h1>
      <button className="btn secondary" onClick={reset}>
        Try again · फिर कोशिश करें
      </button>
    </section>
  );
}
