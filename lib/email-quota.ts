import type { SupabaseClient } from "@supabase/supabase-js";
import { quotaStart } from "@/lib/news-looks";
import { tellOwner } from "@/lib/owner-notice";

/** Plan gratis de Resend. El día y el mes se cuentan en hora UTC: el día empieza a las 8 de la noche de aquí. */
const limits = { day: { all: 100, near: 80 }, month: { all: 3000, near: 2400 } };
const upgrade = "Para subir de plan: https://resend.com/settings/billing";

/** Qué avisar según lo que Resend dice que va gastado. En los planes pagados no viene el gasto del día, y no hay límite que avisar. */
export function quotaNotices(headers: Headers, exceeded: string | null, now = new Date()) {
  const used = (name: string) => Number(headers.get(name) ?? 0);
  const today = now.toISOString().slice(0, 10);
  const notices: { key: string; body: string }[] = [];
  if (headers.get("x-resend-daily-quota") === null && !exceeded) return notices;
  const daily = used("x-resend-daily-quota");
  if (exceeded === "daily_quota_exceeded" || daily >= limits.day.all) {
    notices.push({ key: `dia-${today}-lleno`, body: `Se acabaron los ${limits.day.all} correos de hoy. Los clientes no recibirán más correos hasta las 8 de la noche. ${upgrade}` });
  } else if (daily >= limits.day.near) {
    notices.push({ key: `dia-${today}-cerca`, body: `Solo quedan ${limits.day.all - daily} correos de los ${limits.day.all} de hoy. La cuenta vuelve a cero a las 8 de la noche. ${upgrade}` });
  }
  const monthly = used("x-resend-monthly-quota");
  const month = today.slice(0, 7);
  if (exceeded === "monthly_quota_exceeded" || monthly >= limits.month.all) {
    notices.push({ key: `mes-${month}-lleno`, body: `Se acabaron los 3,000 correos de este mes. Los clientes no recibirán más correos hasta que subas de plan o empiece el próximo mes. ${upgrade}` });
  } else if (monthly >= limits.month.near) {
    notices.push({ key: `mes-${month}-cerca`, body: `Solo quedan ${(limits.month.all - monthly).toLocaleString("en-US")} correos de los 3,000 de este mes. ${upgrade}` });
  }
  return notices;
}

/** Avisa al dueño si hace falta. Nunca detiene el correo que se estaba enviando. */
export async function watchQuota(client: SupabaseClient, headers: Headers, exceeded: string | null) {
  try {
    for (const { key, body } of quotaNotices(headers, exceeded)) await tellOwner(client, key, quotaStart + body);
  } catch (cause) {
    console.error("No se pudo avisar del límite de correos.", cause);
  }
}
