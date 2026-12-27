const star = "M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9Z";
const Row = () => <>{[0, 1, 2, 3, 4].map((place) => <svg key={place} viewBox="0 0 24 24" aria-hidden="true"><path d={star} /></svg>)}</>;

/** Estrellas para mirar. "label": lo que oye quien usa lector de pantalla. */
export function Stars({ value, label }: { value: number; label: string }) {
  return <span className="stars" role="img" aria-label={label}><Row /><span className="stars-filled" style={{ width: `${value / 5 * 100}%` }}><Row /></span></span>;
}

/** Estrellas para tocar, de 1 a 5. */
export function StarPicker({ value, onChange, name, labels }: { value: number; onChange: (value: number) => void; name: string; labels: string[] }) {
  return (
    <div className="star-picker">
      {labels.map((label, index) => (
        <label key={label} className={index < value ? "is-on" : undefined} title={label}>
          <input type="radio" name={name} aria-label={label} checked={value === index + 1} onChange={() => onChange(index + 1)} />
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={star} /></svg>
        </label>
      ))}
      <span aria-hidden="true">{labels[value - 1] ?? ""}</span>
    </div>
  );
}
