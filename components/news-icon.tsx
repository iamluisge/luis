import { lookOf, seenColor, type NewsLook } from "@/lib/news-looks";

/** El símbolo de un tipo de aviso, en blanco sobre su color. */
export default function NewsIcon({ kind, seen = false, look = lookOf(kind ?? "") }: { kind?: string; seen?: boolean; look?: NewsLook }) {
  return (
    <i className="news-icon" style={{ background: seen ? seenColor : look.color }} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={look.icon} /></svg>
    </i>
  );
}
