import type { FaceLandmarker, FaceLandmarkerResult } from "@mediapipe/tasks-vision";

const folder = "/rostro";
type Point = { x: number; y: number };
export type FaceReader = {
  /** Los rostros que se ven y sus gestos. */
  look: (source: HTMLVideoElement | HTMLCanvasElement) => FaceLandmarkerResult;
  /** Las medidas que distinguen a una persona de otra. */
  describe: (source: HTMLVideoElement | HTMLCanvasElement, face: Point[], width: number, height: number) => Promise<number[]>;
};

const center = (points: Point[]): Point => ({ x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length });
const eyePoints = [[33, 160, 158, 133, 153, 144], [362, 385, 387, 263, 373, 380]];
const mouthPoints = [61, 39, 0, 269, 291, 405, 17, 181, 78, 13, 308, 14];

/** El recorte que espera el reconocedor: según dónde quedan los ojos y la boca. */
function faceSquare(face: Point[], width: number, height: number) {
  const at = (indexes: number[]) => center(indexes.map((index) => ({ x: face[index].x * width, y: face[index].y * height })));
  const eyes = eyePoints.map(at);
  const mouth = at(mouthPoints);
  const size = eyes.reduce((sum, eye) => sum + Math.hypot(eye.x - mouth.x, eye.y - mouth.y), 0) / 2 / 0.45;
  const middle = center([...eyes, mouth]);
  return { x: Math.max(0, middle.x - size * 0.5), y: Math.max(0, middle.y - size * 0.43), size };
}

async function load(): Promise<FaceReader> {
  const [api, vision] = await Promise.all([import("@vladmandic/face-api/dist/face-api.esm.js"), import("@mediapipe/tasks-vision")]);
  const [gestures] = await Promise.all([
    vision.FaceLandmarker.createFromOptions(
      { wasmLoaderPath: `${folder}/vision_wasm_internal.js`, wasmBinaryPath: `${folder}/vision_wasm_internal.wasm` },
      { baseOptions: { modelAssetPath: `${folder}/face_landmarker.task` }, runningMode: "VIDEO", numFaces: 2, outputFaceBlendshapes: true },
    ) as Promise<FaceLandmarker>,
    api.nets.faceRecognitionNet.loadFromUri(folder),
  ]);
  const crop = document.createElement("canvas");
  crop.width = crop.height = 150;
  const context = crop.getContext("2d", { willReadFrequently: true })!;
  const measure = async () => [...await api.nets.faceRecognitionNet.computeFaceDescriptor(crop) as Float32Array];
  // La primera lectura es la lenta: se hace ahora, en blanco, y no con la persona esperando.
  context.fillRect(0, 0, 150, 150);
  gestures.detectForVideo(crop, performance.now());
  await measure();
  return {
    look: (source) => gestures.detectForVideo(source, performance.now()),
    describe: (source, face, width, height) => {
      const { x, y, size } = faceSquare(face, width, height);
      context.fillRect(0, 0, 150, 150);
      context.drawImage(source, x, y, size, size, 0, 0, 150, 150);
      return measure();
    },
  };
}

let reader: Promise<FaceReader> | null = null;

/** Prepara el lector una sola vez. Se llama antes de abrir la cámara para que ya esté listo. */
export function prepareFaceReader() {
  reader ??= load().catch((error) => {
    reader = null;
    throw error;
  });
  return reader;
}
