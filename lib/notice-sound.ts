/** El toque corto de «entró un pedido confirmado». No usa el reproductor de Winky, para no cortarle la palabra. */
let context: AudioContext | null = null;
const gestures = ["pointerup", "touchend", "keydown"] as const;

/** El navegador solo deja sonar después de un toque en la página. */
export function prepareNotice() {
  const wake = () => {
    context ??= new AudioContext();
    if (context.state !== "running") void context.resume().catch(() => {});
  };
  for (const gesture of gestures) window.addEventListener(gesture, wake, { passive: true });
  return () => { for (const gesture of gestures) window.removeEventListener(gesture, wake); };
}

/** Dos notas suaves, como la campanita de un mensaje. Devuelve si se pudo oír. */
export function playNotice() {
  if (context?.state !== "running") return false;
  for (const [at, pitch] of [[0, 880], [0.13, 1318.5]]) {
    const start = context.currentTime + at;
    for (const [times, loud] of [[1, 0.32], [2, 0.08]]) {
      const note = context.createOscillator();
      const volume = context.createGain();
      note.frequency.value = pitch * times;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(loud, start + 0.01);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.55);
      note.connect(volume).connect(context.destination);
      note.start(start);
      note.stop(start + 0.6);
    }
  }
  return true;
}
