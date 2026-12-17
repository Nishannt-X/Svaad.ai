"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { Camera, Mic, Square, VolumeX } from "lucide-react";
import { api, fromLedger, wsUrl } from "@/lib/api";
import { openSession, type LinkSession } from "@/lib/api/session";
import { dictate } from "@/lib/dictate";
import { microphone, Playback, speak } from "@/lib/media";
import { useKitchen } from "@/lib/kitchen-context";
import { sourceLabels, type Recipe } from "@/lib/recipes";
import type { ServerMessage } from "@svaad/contracts";
import { Heading, Wave } from "./common";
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
          cook: [name, name],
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
        if (cam.current) snap();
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
        if (guide) speak(p(guide.steps[step]), lang);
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
  return (
    <section className="section">
      <Heading
        kicker={
          guide
            ? t("Cook along", "साथ पकाएँ")
            : wsUrl
              ? t("Live kitchen", "लाइव रसोई")
              : t("Kitchen studio · scripted demo", "रसोई स्टूडियो · नमूना सत्र")
        }
        title={guide ? p(guide.title) : t("At the stove", "चूल्हे के पास")}
      />
      <div className="studio">
        <div className="voice">
          <small>
            {running
              ? (
                  {
                    listening: t("Listening", "सुन रहा है"),
                    speaking: t("Speaking", "बोल रहा है"),
                    thinking: t("Thinking", "सोच रहा है"),
                    watching: t("Looking", "देख रहा है"),
                  } as Record<string, string>
                )[state] || t("Connecting", "जुड़ रहा है")
              : t("Ready when you are", "जब आप तैयार हों")}
          </small>
          <Wave />
          <h2 aria-live="polite">
            {guide
              ? p(guide.steps[step] || ["", ""])
              : agent || t("What’s cooking today?", "आज क्या बन रहा है?")}
          </h2>
          {guide && agent && <p aria-live="polite">{agent}</p>}
          {caption && <p>“{caption}”</p>}
          {!running ? (
            <Button onClick={start}>
              <Mic />
              {wsUrl
                ? t("Start microphone", "माइक शुरू करें")
                : t("Start demo", "डेमो शुरू करें")}
            </Button>
          ) : (
            <div className="actions">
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
                }}
              >
                <VolumeX />
                {t("Interrupt", "रोकें")}
              </Button>
            </div>
          )}
        </div>
        <div className="paper">
          <small>
            {guide
              ? t("Guide", "मार्गदर्शक")
              : t("Live recipe notes", "लाइव रेसिपी नोट्स")}
          </small>
          <h2>
            {guide
              ? t("Step", "चरण") + " " + (step + 1) + " / " + guide.steps.length
              : r?.title[0]
                ? p(r.title)
                : t("Your recipe", "आपकी रेसिपी")}
          </h2>
          {r && !guide && <Ingredients r={r} />}
          {guide && (
            <>
              <div className="actions">
                <Button
                  variant="secondary"
                  disabled={step === 0}
                  onClick={() => move(step - 1)}
                >
                  {t("Previous", "पिछला")}
                </Button>
                {step + 1 < guide.steps.length ? (
                  <Button onClick={() => move(step + 1)}>
                    {t("Next step", "अगला चरण")}
                  </Button>
                ) : (
                  <Button onClick={() => router.push("/book/" + guide.id)}>
                    {t("Finish cooking", "खाना तैयार")}
                  </Button>
                )}
              </div>
              <Button variant="quiet" onClick={() => setTimer(timer ? 0 : 60)}>
                {timer
                  ? timer + " s · " + t("Cancel", "रद्द करें")
                  : t("Set a 1-minute timer", "१ मिनट का टाइमर लगाएँ")}
              </Button>
            </>
          )}
          {running && (
            <div className="camera">
              <p>{prompt}</p>
              {camera ? (
                <>
                  <video
                    ref={video}
                    muted
                    playsInline
                    autoPlay
                    onLoadedData={() => {
                      if (request.current.id) snap();
                    }}
                  />
                  <Button variant="secondary" onClick={snap}>
                    <Camera />
                    {t("Take photo", "फ़ोटो लें")}
                  </Button>
                </>
              ) : (
                <Button variant="secondary" onClick={enableCamera}>
                  <Camera />
                  {t("Enable camera", "कैमरा खोलें")}
                </Button>
              )}
              {prompt && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    ws.current?.send({
                      type: "camera.unavailable",
                      requestId: request.current.id,
                    });
                    setPrompt("");
                  }}
                >
                  {t("Skip", "छोड़ें")}
                </Button>
              )}
            </div>
          )}
          {photos.map((src, i) => (
            <Image
              unoptimized
              key={i}
              src={src}
              alt={t("Captured step", "चरण की फ़ोटो")}
              width={90}
              height={70}
            />
          ))}
          {running && !guide && (
            <Button
              disabled={!ready}
              onClick={() => ws.current?.send({ type: "session.end" })}
            >
              <Square size={15} />
              {t("Finish and review", "समाप्त करें और जाँचें")}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </section>
  );
}
