"use client";

import AppError from "@/components/app-error";

export default function GlobalError({ error }: { error: Error }) {
  return <html lang="es" translate="no"><body style={{ margin: 0 }}><AppError error={error} /></body></html>;
}
