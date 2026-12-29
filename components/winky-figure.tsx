import WinkyFilm from "@/components/winky-film";

/** Winky de cuerpo entero. Callada mueve el rabo con la lengua afuera; hablando mueve la boca al ritmo de su voz. "quiet": aquí nunca habla. */
export default function WinkyFigure({ talking, quiet, className }: { talking: boolean; quiet?: boolean; className?: string }) {
  return <i className={`winky-figure${talking ? " is-talking" : ""}${className ? ` ${className}` : ""}`} aria-hidden="true"><WinkyFilm play="reposo" speak={quiet ? undefined : "habla"} talking={talking} /></i>;
}
