/**
 * A bot's app in a frame that can't reach Cindro (L03 red team): sandboxed to scripts and forms
 * (an opaque origin: no cookies, storage or IPC of ours), no permissions, no referrer, no name.
 * Only its own frame's ready/resize messages are read; Cindro tells it the theme and nothing else.
 */
import { useEffect, useRef, useState } from "react";
import { stageWords } from "../../copy/strings";
import { APP_SANDBOX, appFrameUrl, parseAppMessage, themeMessage } from "../../services/apps";
import * as s from "./stage.css";

export function AppFrame({ botId, name, theme }: { botId: string; name: string; theme: "dark" | "light" }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  const src = appFrameUrl(botId);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || e.source !== own) return;
      const msg = parseAppMessage(e.data);
      if (!msg) return;
      if (msg.type === "resize") setHeight(msg.height);
      else own.postMessage(themeMessage(theme), "*");
    };
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("message", onMessage); };
  }, [theme]);
  if (!src) return null;
  return (
    <iframe
      ref={frame}
      title={stageWords.app.frame(name)}
      src={src}
      sandbox={APP_SANDBOX}
      allow=""
      referrerPolicy="no-referrer"
      className={s.appFrame}
      style={height !== undefined ? { height: `${String(height)}px` } : undefined}
    />
  );
}
