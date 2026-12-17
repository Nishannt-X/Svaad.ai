"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { Camera, Mic, Square, VolumeX } from "lucide-react";
import { api, fromLedger, read, write, wsUrl } from "@/lib/api";
import { openSession, type LinkSession } from "@/lib/api/session";
import { dictate } from "@/lib/dictate";
import { microphone, Playback, speak } from "@/lib/media";
import { useKitchen } from "@/lib/kitchen-context";
import { seeds, sourceLabels, type Recipe } from "@/lib/recipes";
import type { ServerMessage } from "@svaad/contracts";
import { dialogue } from "@/lib/api/replay";
import { Art, Wave } from "./common";
import { Button } from "./ui/button";
export function Ingredients({ r }: { r: Recipe }) {
  const { p } = useKitchen();
  return (
    <ul className="ingredients">
      {r.ingredients.map((i, k) => (
        <li key={k}>
          <strong>{p(i.name)}</strong>
          <span>
            {p(i.amount)}{" "}
            <small className={"source " + i.source}>
              {p(sourceLabels[i.source])}
            </small>
          </span>
        </li>
      ))}
    </ul>
  );
}
export function Session({ id, guide }: { id?: string; guide?: Recipe }) {
  const { t, p, lang, shelf, user, refresh } = useKitchen();
  const router = useRouter();
  const [running, setRunning] = useState(false),
    [ready, setReady] = useState(false),
    [state, setState] = useState("idle"),
    [caption, setCaption] = useState(""),
    [agent, setAgent] = useState(""),
    [error, setError] = useState(""),
    [r, setR] = useState<Recipe>(),
    [photos, setPhotos] = useState<string[]>([]),
    [camera, setCamera] = useState(false),
    [prompt, setPrompt] = useState(""),
    [step, setStep] = useState(0),
    [clocks, setClocks] = useState<
      { id: string; label: string; until: number }[]
    >([]),
    [now, setNow] = useState(0),
    [timer, setTimer] = useState(0);
  const ws = useRef<LinkSession | null>(null),
    mic = useRef<(() => void) | null>(null),
    cam = useRef<MediaStream | null>(null),
    video = useRef<HTMLVideoElement>(null),
    audio = useRef<Playback | null>(null),
    alive = useRef(true),
    request = useRef({ id: "", step: "", photo: false }),
    pictures = useRef<string[]>([]),
    recog = useRef<(() => void) | null>(null),
    last = useRef<Recipe | null>(null),
    timerId = useRef(""),
    ending = useRef(false);
  const existing =
    guide ||
    shelf.recipes.find((x) => x.id === id && x.owner === (user?.id || "guest"));
  function cleanup() {
    ws.current?.close();
    ws.current = null;
    mic.current?.();
    mic.current = null;
    cam.current?.getTracks().forEach((x) => x.stop());
    cam.current = null;
    audio.current?.close();
    audio.current = null;
    recog.current?.();
    window.speechSynthesis?.cancel();
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      cleanup();
    };
  }, []);
  useEffect(() => {
    if (video.current) video.current.srcObject = cam.current;
  }, [camera]);
  useEffect(() => {
    if (timer <= 0) return;
    const tick = setTimeout(() => {
      setTimer(timer - 1);
      if (timer === 1 && timerId.current)
        ws.current?.send({ type: "timer.done", timerId: timerId.current });
    }, 1000);
    return () => clearTimeout(tick);
  }, [timer]);
  useEffect(() => {
    if (!running && !clocks.length) return;
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, [running, clocks.length]);
  const started = useRef(0);
  async function finish(book: Recipe) {
    if (ending.current) return;
    ending.current = true;
    try {
      if (!wsUrl) {
        const name = user?.name || t("Home cook", "घरेलू रसोइया");
        await api.save({
          ...book,
          title: book.title[0]
            ? book.title
            : ["Untitled recipe", "बिना नाम की रेसिपी"],
          cook:
            book.ledger?.cook.mode === "anonymous"
              ? ["Home cook", "घरेलू रसोइया"]
              : [name, name],
          photos: pictures.current,
          owner: user?.id || "guest",
          draft: true,
        });
      }
      cleanup();
      await refresh();
      router.push("/review/" + book.id);
    } catch (e) {
      setError(String(e));
      ending.current = false;
    }
  }
  function snap() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = Math.min(v.videoWidth, 720);
    c.height = Math.round((c.width * v.videoHeight) / v.videoWidth);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", 0.7);
    ws.current?.send({
      type: "camera.frame",
      jpeg: data.split(",")[1],
      requestId: request.current.id || undefined,
      stepId: request.current.step || undefined,
      reason: request.current.photo
        ? "photo"
        : request.current.id
          ? "requested"
          : "cook",
    });
    pictures.current = [...pictures.current, data];
    setPhotos(pictures.current);
    setPrompt("");
    request.current = { id: "", step: "", photo: false };
  }
  async function enableCamera() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      if (!alive.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      cam.current = s;
      setCamera(true);
    } catch {
      setError(
        t(
          "Camera unavailable. You can continue by voice.",
          "कैमरा उपलब्ध नहीं है। बोलकर जारी रखें।",
        ),
      );
      ws.current?.send({
        type: "camera.unavailable",
        requestId: request.current.id,
      });
    }
  }
  function receive(e: ServerMessage) {
    if (!alive.current) return;
    switch (e.type) {
      case "session.ready":
        setReady(true);
        setState("listening");
        break;
      case "agent.state":
        setState(e.state);
        if (e.state === "listening") audio.current?.stop();
        break;
      case "agent.say":
        setAgent(e.text);
        setState("speaking");
        if (!wsUrl) speak(e.text, lang);
        break;
      case "stt.partial":
      case "stt.final":
        setCaption(e.text);
        setState("listening");
        break;
      case "agent.capture_photo":
      case "agent.request_camera":
        request.current = {
          id: e.requestId,
          step: e.stepId || "",
          photo: e.type === "agent.capture_photo",
        };
        setPrompt(
          e.type === "agent.request_camera"
            ? e.prompt
            : t("Capture this step", "इस चरण की फ़ोटो लें"),
        );

        break;
      case "tts.stop":
        audio.current?.stop();
        break;
      case "tts.audio":
        audio.current?.play(e.data, e.encoding, e.sampleRate, () =>
          ws.current?.send({
            type: "client.playback",
            utteranceId: e.utteranceId,
            state: "ended",
          }),
        );
        if (e.seq === 0)
          ws.current?.send({
            type: "client.playback",
            utteranceId: e.utteranceId,
            state: "started",
          });
        break;
      case "guide.step":
        setStep(e.stepIndex);
        break;
      case "timer.set":
        timerId.current = e.timerId;
        setTimer(e.seconds);
        break;
      case "timer.cancel":
        setTimer(0);
        break;
      case "error":
        setError(e.message);
        break;
      case "session.ended":
        if (!guide) void finish(fromLedger(e.ledger));
        break;
    }
    if (e.type === "session.ready" || e.type === "ledger.update") {
      last.current = fromLedger(e.ledger);
      setR(last.current);
    }
  }
  async function start() {
    if (wsUrl && !user) {
      router.push("/auth?next=" + encodeURIComponent(location.pathname));
      return;
    }
    started.current = Date.now();
    setNow(started.current);
    setRunning(true);
    setError("");
    try {
      if (wsUrl) {
        audio.current = new Playback();
        const stop = await microphone((chunk) => ws.current?.send(chunk));
        if (!alive.current) {
          stop();
          return;
        }
        mic.current = stop;
      }
      pictures.current = existing?.photos || [];
      setPhotos(pictures.current);
      ws.current = openSession(
        lang,
        guide ? "guide" : "capture",
        existing,
        receive,
        (msg) => {
          cleanup();
          setError(msg);
          setRunning(false);
          setReady(false);
        },
      );
      if (guide && !wsUrl) speak(p(guide.steps[step]), lang);
    } catch {
      cleanup();
      setRunning(false);
      setError(
        t(
          "Allow microphone access and try again.",
          "माइक्रोफ़ोन की अनुमति देकर फिर से आज़माएँ।",
        ),
      );
    }
  }
  function ask() {
    if (wsUrl) {
      audio.current?.stop();
      ws.current?.send({ type: "client.interrupt" });
      setState("listening");
      return;
    }
    recog.current?.();
    recog.current = dictate(
      lang,
      (text) => {
        setCaption(text);
        ws.current?.send({ type: "text.input", text });
        if (guide) {
          if (/next|आगे/i.test(text))
            move(Math.min(guide.steps.length - 1, step + 1));
          else if (/repeat|दोहरा/i.test(text))
            speak(p(guide.steps[step]), lang);
          else answer();
        }
      },
      () =>
        setError(
          t(
            "Voice input is unavailable in this browser.",
            "इस ब्राउज़र में आवाज़ उपलब्ध नहीं है।",
          ),
        ),
    );
  }
  function move(n: number) {
    setStep(n);
    if (wsUrl)
      ws.current?.send({ type: "guide.control", action: "goto", stepIndex: n });
    else if (guide) speak(p(guide.steps[n]), lang);
  }
  function completeGuide() {
    if (!guide) return;
    const key = "cooked." + guide.id;
    write(key, read<number>(key, 0) + 1);
    router.push("/book/" + guide.id);
  }
  function answer() {
    const cue = guide?.ledger?.steps[step]?.sensoryCues[0];
    const response = cue
      ? p([cue.en, cue.hi])
      : t("Look closely at this step: ", "इस चरण पर ध्यान दें: ") +
        p(guide!.steps[step]);
    setAgent(response);
    speak(response, lang);
  }
  async function demoFrame() {
    try {
      const source = await createImageBitmap(
        await (await fetch("/art/kitchen.webp")).blob(),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 320;
      canvas.getContext("2d")?.drawImage(source, 0, 0, 480, 320);
      source.close();
      const data = canvas.toDataURL("image/jpeg", 0.75);
      ws.current?.send({
        type: "camera.frame",
        jpeg: data.split(",")[1],
        requestId: request.current.id,
        stepId: request.current.step,
        reason: "requested",
      });
      pictures.current = [...pictures.current, data];
      setPhotos(pictures.current);
      setPrompt("");
    } catch {
      setError(t("Sample frame unavailable.", "नमूना उपलब्ध नहीं है।"));
    }
  }
  const status =
    (
      {
        listening: t("Listening", "सुन रहा है"),
        thinking: t("Thinking", "सोच रहा है"),
        speaking: t("Speaking", "बोल रहा है"),
        watching: t("Watching", "देख रहा है"),
      } as Record<string, string>
    )[state] || t("Ready", "तैयार");
  function subtitles(text: string) {
    const line = dialogue.find(([en, hi]) => text === en || text === hi);
    return line && <span>{line[0] === text ? line[1] : line[0]}</span>;
  }
  const elapsed = Math.max(0, Math.floor((now - started.current) / 1000));
  return (
    <section className="record-room">
      <div className="record-heading">
        <small>
          {guide
            ? t("Cook along", "साथ पकाएँ")
            : t("Kitchen studio", "रसोई स्टूडियो")}
        </small>
        <h1>{guide ? p(guide.title) : t("At the stove", "चूल्हे के पास")}</h1>
      </div>
      <div className="record-grid">
        <div className={"viewfinder " + (guide ? "guide-view" : "")}>
          {camera ? (
            <video ref={video} muted autoPlay playsInline />
          ) : (
            <Art r={guide || { ...seeds[0], art: "kitchen" }} />
          )}
          <div className="frame-label">
            <span>
              <i className="dot" />{" "}
              {wsUrl
                ? t("Live kitchen", "लाइव रसोई")
                : t("Studio rehearsal", "नमूना सत्र")}
            </span>
            <time>
              {running
                ? Math.floor(elapsed / 60) +
                  ":" +
                  String(elapsed % 60).padStart(2, "0")
                : "0:00"}
            </time>
          </div>
          {photos.length > 0 && (
            <i key={photos.length} className="capture-flash" />
          )}
          <div className="frame-bottom">
            <div className={"presence " + state}>
              <span className="orb" />
              <Wave />
              <b>{status}</b>
            </div>
            {guide ? (
              <>
                <small>
                  {t("Step", "चरण")} {step + 1} / {guide.steps.length}
                </small>
                <h2>{p(guide.steps[step])}</h2>
                <progress value={step + 1} max={guide.steps.length} />
              </>
            ) : (
              <>
                <small>Svaad</small>
                <h2 aria-live="polite">
                  {agent || t("What’s cooking today?", "आज क्या बन रहा है?")}
                </h2>
                {agent && subtitles(agent)}
              </>
            )}
            {guide && agent && <p role="status">{agent}</p>}
            {caption && (
              <div className="cook-caption">
                <small>{t("Cook", "रसोइया")}</small>
                <p>{caption}</p>
                {subtitles(caption)}
              </div>
            )}
          </div>
          {prompt && (
            <div className="frame-request">
              <div className="frame-guide">
                <Camera size={30} />
              </div>
              <small>{t("Camera request", "कैमरे का अनुरोध")}</small>
              <h2>{prompt}</h2>
              <button
                className="btn primary"
                onClick={camera ? snap : enableCamera}
              >
                {camera
                  ? t("Capture frame", "फ़ोटो लें")
                  : t("Open camera", "कैमरा खोलें")}
              </button>
              {!wsUrl && (
                <button className="btn secondary" onClick={demoFrame}>
                  {t("Use sample frame", "नमूना फ़ोटो लें")}
                </button>
              )}
              <button
                onClick={() => {
                  ws.current?.send({
                    type: "camera.unavailable",
                    requestId: request.current.id,
                  });
                  setPrompt("");
                }}
              >
                {t("Skip this photo", "यह फ़ोटो छोड़ें")}
              </button>
            </div>
          )}
        </div>
        <aside className="ledger-panel">
          <small>
            {guide
              ? t("Step controls", "चरण के विकल्प")
              : t("Live recipe ledger", "लाइव रेसिपी नोट्स")}
          </small>
          <h2>
            {guide
              ? t("At your pace", "अपनी गति से")
              : r?.title[0]
                ? p(r.title)
                : t("Recipe notebook", "रेसिपी की कॉपी")}
          </h2>
          {!guide &&
            (!r?.ingredients.length ? (
              <p className="ledger-placeholder">
                {t(
                  "As you cook, ingredients and measures appear here in your own words.",
                  "पकाते समय सामग्री और माप आपके शब्दों में यहाँ दिखेंगे।",
                )}
              </p>
            ) : (
              <Ingredients r={r} />
            ))}
          {!guide &&
            r?.steps.map((entry, i) => (
              <p className="ledger-step" key={i}>
                <b>{String(i + 1).padStart(2, "0")}</b> {p(entry)}
              </p>
            ))}
          {photos.length > 0 && (
            <div className="filmstrip">
              {photos.map((src, i) => (
                <Image
                  key={i}
                  src={src}
                  width={85}
                  height={60}
                  unoptimized
                  alt={t("Captured frame ", "फ़ोटो ") + (i + 1)}
                />
              ))}
            </div>
          )}
          {guide && (
            <>
              <div className="actions">
                <Button
                  disabled={!step}
                  variant="secondary"
                  onClick={() => move(step - 1)}
                >
                  {t("Back", "पीछे")}
                </Button>
                <Button
                  onClick={() =>
                    step + 1 < guide.steps.length
                      ? move(step + 1)
                      : completeGuide()
                  }
                >
                  {step + 1 < guide.steps.length
                    ? t("Next step", "अगला चरण")
                    : t("Finish cooking", "खाना तैयार")}
                </Button>
              </div>
              <Button
                variant="quiet"
                onClick={() => speak(p(guide.steps[step]), lang)}
              >
                {t("Repeat aloud", "दोबारा सुनें")}
              </Button>
              <div className="timer-tray">
                <small>{t("Kitchen timers", "रसोई टाइमर")}</small>
                {[1, 3, 5].map((m) => (
                  <button
                    key={m}
                    onClick={() => {
                      setNow(Date.now());
                      setClocks([
                        ...clocks,
                        {
                          id: crypto.randomUUID(),
                          label: t("Step ", "चरण ") + (step + 1),
                          until: Date.now() + m * 60000,
                        },
                      ]);
                    }}
                  >
                    + {m} min
                  </button>
                ))}
                {clocks.map((c) => (
                  <button
                    key={c.id}
                    onClick={() =>
                      setClocks(clocks.filter((x) => x.id !== c.id))
                    }
                  >
                    {c.label} · {Math.max(0, Math.ceil((c.until - now) / 1000))}
                    s ×
                  </button>
                ))}
              </div>
            </>
          )}
          {timer > 0 && <p>{timer}s</p>}
          {!running ? (
            <>
              <p>
                {wsUrl
                  ? t(
                      "Start to share microphone audio with Svaad.",
                      "शुरू करने पर आपकी आवाज़ स्वाद से साझा होगी।",
                    )
                  : t(
                      "Replay a sample conversation. Your microphone stays off.",
                      "नमूना बातचीत चलाएँ। आपका माइक बंद रहेगा।",
                    )}
              </p>
              <Button onClick={start}>
                <Mic />
                {wsUrl
                  ? t("Start microphone", "माइक शुरू करें")
                  : t("Start demo", "डेमो शुरू करें")}
              </Button>
            </>
          ) : (
            <div className="studio-controls">
              <Button variant="secondary" onClick={ask}>
                <Mic />
                {guide ? t("Ask by voice", "बोलकर पूछें") : t("Speak", "बोलें")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  audio.current?.stop();
                  window.speechSynthesis?.cancel();
                  ws.current?.send({ type: "client.interrupt" });
                  setState("listening");
                }}
              >
                <VolumeX />
                {t("Interrupt", "रोकें")}
              </Button>
              <Button
                variant="secondary"
                onClick={
                  camera
                    ? () => {
                        snap();
                        if (guide && !wsUrl) answer();
                      }
                    : enableCamera
                }
              >
                <Camera />
                {camera
                  ? t("Take photo", "फ़ोटो लें")
                  : t("Enable camera", "कैमरा खोलें")}
              </Button>
              {guide && !wsUrl && (
                <Button variant="quiet" onClick={answer}>
                  {t("Ask about this step", "इस चरण पर सवाल")}
                </Button>
              )}
              {!guide && (
                <Button
                  disabled={!ready}
                  onClick={() => ws.current?.send({ type: "session.end" })}
                >
                  <Square />
                  {t("Finish and review", "समाप्त करें और जाँचें")}
                </Button>
              )}
            </div>
          )}
        </aside>
      </div>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </section>
  );
}
