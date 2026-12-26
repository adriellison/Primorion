/** Whether the screen moves. It does, unless the person chose otherwise in Aparência: many computers have the animations of Windows off only to be faster. */
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
export const windowsStill = () => reduced.matches;
export const isStill = (choice: string | undefined) => choice === "off" || (choice === "system" && reduced.matches);
export function keepStill(choice: string | undefined): () => void {
  const apply = () => { document.documentElement.toggleAttribute("data-still", isStill(choice)); };
  apply(); reduced.addEventListener("change", apply);
  return () => reduced.removeEventListener("change", apply);
}
