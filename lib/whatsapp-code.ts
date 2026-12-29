import { sendWhatsApp } from "@/lib/whaticket";

/** Solo en el servidor. Manda un código de un solo uso; devuelve el motivo si no salió. */
export async function sendCode(phone: string, name: string, code: string, body: string) {
  const send = () => sendWhatsApp([{ phone, name: name || phone, variables: [code], body }], { campaign: "Código de confirmación", template: "code", urgent: true, needsCredits: true });
  let failure = await send();
  // Con muchas consultas a la vez WhaTicket rechaza por un momento.
  for (const pause of [3_000, 7_000]) {
    if (failure !== "rejected") break;
    await new Promise((resolve) => setTimeout(resolve, pause));
    failure = await send();
  }
  if (failure) console.error(`No salió el código de confirmación: ${failure}`);
  return failure;
}
