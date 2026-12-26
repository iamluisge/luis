/** Agudo si va bien y grave si hay error, para no tener que mirar la pantalla al leer códigos. */
export function beep(context: AudioContext, good: boolean) {
  const sound = context.createOscillator();
  const volume = context.createGain();
  sound.frequency.value = good ? 1200 : 220;
  sound.type = good ? "sine" : "square";
  volume.gain.value = 0.15;
  sound.connect(volume).connect(context.destination);
  sound.start();
  sound.stop(context.currentTime + (good ? 0.1 : 0.5));
}
