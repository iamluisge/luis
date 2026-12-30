import { lockVoice, voiceTurn, whenAudible, winkyPlayer } from "@/lib/winky-audio";
import { whenVisible } from "@/lib/winky-turn";

/**
 * La sirena del código cancelado. Suena por el reproductor de Winky, que es el que ya tiene permiso del teléfono y se oye
 * aunque el iPhone esté en silencio. Si nadie ha tocado la página todavía, suena con el primer toque. Devuelve cómo callarla.
 */
export function soundAlarm() {
  let stopped = false;
  let turn = -1;
  void (async () => {
    for (let tries = 0; tries < 4 && !stopped; tries += 1) {
      await whenVisible();
      await whenAudible();
      if (stopped) return;
      const audio = winkyPlayer();
      turn = voiceTurn.current += 1;
      audio.pause();
      voiceTurn.release?.();
      voiceTurn.release = null;
      audio.onended = audio.onerror = audio.onpause = null;
      audio.src = "/alarma.wav";
      audio.defaultPlaybackRate = audio.playbackRate = 1;
      try {
        await audio.play();
        // Solo Android vibra.
        navigator.vibrate?.([220, 90, 220, 90, 600]);
        return;
      } catch (error) {
        if (stopped || turn !== voiceTurn.current) return;
        if ((error as Error).name !== "NotAllowedError") return console.warn("No se pudo oír la alerta.", error);
        lockVoice();
      }
    }
  })();
  return () => {
    stopped = true;
    if (turn === voiceTurn.current) winkyPlayer().pause();
  };
}
