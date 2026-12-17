"use client";
export default function ErrorScreen({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <section className="content" role="alert" style={{ paddingTop: 64 }}>
      <h1 className="display h2">Something went wrong · कुछ गड़बड़ हो गई</h1>
      <p className="muted">{error.message}</p>
      <button className="btn secondary" onClick={reset}>
        Try again · फिर कोशिश करें
      </button>
    </section>
  );
}
