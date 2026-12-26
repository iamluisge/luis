/** Zafacón para quitar un artículo de una lista. */
export default function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button className="remove-button" type="button" aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
    </button>
  );
}
