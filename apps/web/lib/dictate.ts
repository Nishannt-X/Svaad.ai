interface ResultEvent {
  results: { [index: number]: { [index: number]: { transcript: string } } };
}
interface Recognition {
  lang: string;
  onresult: ((e: ResultEvent) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  abort: () => void;
}
export function dictate(
  lang: string,
  result: (text: string) => void,
  error: () => void,
) {
  const w = window as Window & {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  const Engine = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Engine) {
    error();
    return () => {};
  }
  const r = new Engine();
  r.lang = lang === "hi" ? "hi-IN" : "en-IN";
  r.onresult = (e) => result(e.results[0][0].transcript);
  r.onerror = error;
  r.start();
  return () => r.abort();
}
