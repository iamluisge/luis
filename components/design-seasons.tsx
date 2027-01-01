import { seasons, type Season } from "@/lib/seasons";

export type DesignSeason = { kind: "design" | "color"; value: string; season: Season | null };
type Option = { color: string; design: string; season?: Season | null };

/** Los diseños del producto con su temporada; si no viene por diseño, sus colores. Con uno solo no hay qué separar. */
export function designSeasons(variants: Option[]): DesignSeason[] {
  const kind = variants.some((variant) => variant.design) ? "design" : "color";
  const found = new Map<string, Season | null>();
  for (const variant of variants) if (variant[kind]) found.set(variant[kind], found.get(variant[kind]) ?? variant.season ?? null);
  return found.size > 1 ? [...found].map(([value, season]) => ({ kind, value, season })) : [];
}

/** Para un producto de todo el año que tiene algunos diseños de Navidad, San Valentín… */
export default function DesignSeasons({ value, photos = {}, hidden = [], onChange }: { value: DesignSeason[]; /** La foto de cada diseño. */ photos?: Record<string, string | undefined>; hidden?: Season[]; onChange: (next: DesignSeason[]) => void }) {
  if (value.length === 0) return null;
  const count = value.filter((item) => item.season).length;
  const name = value[0].kind === "design" ? "diseños" : "colores";
  return (
    <details className="design-seasons" open={count > 0 || undefined}>
      <summary>¿Tiene {name} de temporada?<span>{count === 0 ? "Ninguno" : `${count} de ${value.length}`}</span></summary>
      <p>Ponle temporada solo a los que la tienen. Al apagarla, se quitan esos de la web y el producto sigue saliendo con los demás.</p>
      <ul>
        {value.map((item) => (
          <li key={item.value} className={item.season ? "is-on" : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {photos[item.value] && <img src={photos[item.value]} alt="" />}
            <div><strong>{item.value}</strong>{item.season && hidden.includes(item.season) && <small>Temporada apagada: no sale en la web</small>}</div>
            <select aria-label={`Temporada de ${item.value}`} value={item.season ?? ""} onChange={(event) => onChange(value.map((other) => other === item ? { ...item, season: (event.target.value || null) as Season | null } : other))}>
              <option value="">Todo el año</option>
              {seasons.map((season) => <option key={season.value} value={season.value}>{season.name}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </details>
  );
}
