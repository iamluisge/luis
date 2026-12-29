import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const everyMs = 30_000;
/** Lo que se escribe, se elige, se pega, se suelta o se quita en el formulario. */
const touches = ["input", "change", "click", "drop", "paste"];

/** Lo que lleva lleno: los textos, las opciones y las fotos. */
function filled(form: HTMLFormElement) {
  const fields = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input:not([type=search]):not([type=password]), select, textarea")]
    .map((field) => field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type) ? field.checked : field.value);
  return JSON.stringify([fields, form.querySelectorAll("img, [aria-pressed=true]").length]);
}

async function markOf(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Llenar un formulario con "data-trabajo" (un producto, una compra) cuenta como trabajo aunque todavía no se guarde. Solo se avisa si algo cambió de verdad; cuánto vale lo decide la base de datos. */
export function useDrafting() {
  useEffect(() => {
    let form: HTMLFormElement | null = null;
    let known = "";
    function touched(event: Event) {
      const found = event.target instanceof Element ? event.target.closest<HTMLFormElement>("form[data-trabajo]") : null;
      if (!found || form) return;
      form = found;
    }
    async function tell() {
      const draft = form;
      form = null;
      if (!draft?.isConnected) return;
      const now = filled(draft);
      if (now === known) return;
      known = now;
      const { error } = await getSupabaseBrowserClient()!.rpc("staff_drafting", { p_mark: await markOf(now) });
      if (error) console.warn("No se pudo anotar que está llenando algo.", error);
    }
    const timer = window.setInterval(() => void tell(), everyMs);
    for (const name of touches) document.addEventListener(name, touched, true);
    return () => {
      window.clearInterval(timer);
      for (const name of touches) document.removeEventListener(name, touched, true);
    };
  }, []);
}
