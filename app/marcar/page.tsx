import type { Metadata } from "next";
import { PanelTranslation } from "@/components/panel-language";
import PunchClock from "@/components/punch-clock";

export const metadata: Metadata = { title: "Marcar asistencia", robots: { index: false } };

export default function Page() {
  return <><PanelTranslation /><PunchClock /></>;
}
