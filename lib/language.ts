import { useSyncExternalStore } from "react";
import { isRegionCode, regions, type Language, type RegionCode } from "@/lib/i18n";

const regionKey = "winkel-region";
const changed = "winkel-region-cambio";

/** El país elegido con la banderita, el mismo en la tienda y en el panel. */
export function chosenRegion(): RegionCode {
  const saved = window.localStorage.getItem(regionKey);
  return isRegionCode(saved) ? saved : "do";
}
export function chooseRegion(region: RegionCode) {
  window.localStorage.setItem(regionKey, region);
  window.dispatchEvent(new Event(changed));
}
export const chosenLanguage = (): Language => regions[chosenRegion()].language;

function listen(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("storage", update);
  return () => { window.removeEventListener(changed, update); window.removeEventListener("storage", update); };
}
export const useRegion = () => useSyncExternalStore(listen, chosenRegion, () => "do" as const);
export const useLanguage = () => regions[useRegion()].language;
