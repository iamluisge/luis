/** Winky de cuerpo entero. Callada parpadea y mueve el rabo; hablando mueve la boca, las patas, el rabo y la mirada. */
export default function WinkyFigure({ talking, className }: { talking: boolean; className?: string }) {
  return <i className={`winky-figure${talking ? " is-talking" : ""}${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
