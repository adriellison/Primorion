import { useState } from "react";
import { COMING, PLACES, SEASONS, noticeOf, seasonOf, showOf, type Season, type Show } from "../../../catalog/seasons.ts";
import { api, type State } from "../api.ts";
import { Badge, Fold, useApp } from "../ui.tsx";
import { LOOKS, type Slot } from "./looks.tsx";
import { isStill, windowsStill } from "./still.ts";

export const seasonNow = (state: State | null): Season | null => state && state.settings.season !== "off" ? seasonOf(new Date(state.now)) : null;
/** What the theme of now puts in a place, ready to draw: null when there is nothing. */
export function dressed(state: State | null) {
  const season = seasonNow(state);
  return (slot: Slot) => { if (!season) return null; const [piece, Draw] = LOOKS[season.id]![slot], show = showOf(state!.settings, season.id, piece); return show === "off" ? null : { Draw, still: show === "still" }; };
}
/** The notice of the theme of now, in the corner. Decided once, when the program opens, so turning the themes off does not bring it at once. */
export function SeasonNotice() {
  const { state, act, busy, go } = useApp();
  const [notice, setNotice] = useState(() => {
    try {
      const n = noticeOf(state.settings, new Date(state.now), localStorage.getItem("harness-epoca") ?? "");
      if (!n || sessionStorage.getItem("harness-epoca") === n.key) return null;
      localStorage.setItem("harness-epoca", n.key); sessionStorage.setItem("harness-epoca", n.key);
      return n;
    } catch { return null; }
  });
  if (!notice) return null;
  const { season, off } = notice, Guest = LOOKS[season.id]!.guest, close = () => setNotice(null);
  return <div className="season-pop" role="status"><Guest /><div><b>{off ? `Você ainda não viu o tema de ${season.name}` : `O tema de ${season.name} chegou`}</b>
    <p>{off ? `Ele veste o Primorion por cima do seu tema, só até ${season.until}. Os temas de época estão desligados, mas você ainda pode ativar.` : `Ele fica por cima do seu tema até ${season.until}. Depois, tudo volta como estava.`}</p>
    <div className="row">{off ? <button className="primary" disabled={busy} onClick={() => void act(() => api("settings", { season: "on" }), `Tema de ${season.name} ativado.`).then(ok => { if (ok) close(); })}>Ativar</button> : <button className="secondary" onClick={() => { close(); go("configuracoes/aparencia"); }}>Ajustar</button>}<button className="ghost" onClick={close}>{off ? "Agora não" : "Entendi"}</button></div></div></div>;
}
const SAID: Readonly<Record<Show, string>> = { on: "Animado", still: "Parado", off: "Escondido" };
/** Temas: whether the Primorion dresses for the time of the year. */
export function SeasonSettings() {
  const { state, act, busy, go } = useApp(), on = state.settings.season !== "off", now = seasonOf(new Date(state.now));
  return <Fold id="conf-epoca" title="Tema de época" note="Em algumas datas, o Primorion se veste para a ocasião, no claro e no escuro.">
    <ul className="plain switches"><li><div className="grow"><b>Usar os temas de época</b><small>{now ? `Agora é o de ${now.name}, ${now.when}.` : "Agora não há nenhum."}</small></div><label className="switch"><input type="checkbox" aria-label="Tema de época" checked={on} disabled={busy} onChange={e => { const season = e.target.checked ? "on" : "off"; void act(() => api("settings", { season }), season === "on" ? "Temas de época ligados." : "Temas de época desligados."); }} />{on ? "Ligado" : "Desligado"}</label></li></ul>
    <p className="muted">Próximos: {COMING.join(", ")}.</p>{on && <button className="secondary fit" onClick={() => go("configuracoes/animacoes")}>Escolher o que aparece e o que se mexe</button>}</Fold>;
}
/** Animações: the motion of the whole program, and then each piece of each theme. */
export function MotionSettings() {
  const { state, act, busy } = useApp(), { settings } = state, now = seasonNow(state), all = settings.motion ?? "on", stopped = isStill(settings.motion);
  const save = (body: object, done?: string) => void act(() => api("settings", body), done);
  return <><Fold id="conf-movimento" title="Movimento na tela" note="Vale para o programa inteiro: telas, menus, carregamentos e enfeites.">
      <div className="places pace" role="radiogroup" aria-label="Movimento na tela">{([["on", "Ligado", "Tudo se mexe."], ["system", "Igual ao do Windows", windowsStill() ? "Neste computador, elas estão desligadas." : "Neste computador, elas estão ligadas."], ["off", "Desligado", "Nada se mexe."]] as const).map(([value, name, about]) => <label key={value} className={all === value ? "on" : ""}><input type="radio" name="movimento" checked={all === value} disabled={busy} onChange={() => save({ motion: value }, "Escolha salva.")} /><span><b>{name}</b><small>{about}</small></span></label>)}</div></Fold>
    <Fold id="conf-pecas" title="Partículas e enfeites dos temas" note="Cada componente pode ficar animado, parado ou escondido.">
      {settings.season === "off" ? <p className="muted">Os temas de época estão desligados em Temas.</p> : <>{stopped && <p className="notice info">O movimento está desligado acima, então o que está “Animado” aparece parado.</p>}
        {SEASONS.map(season => <details key={season.id} className="pieces" open={season === now}><summary><b>{season.name}</b> <small>{season.when}</small>{season === now && <Badge tone="ok">Agora</Badge>}</summary>
          <div className="row pieces-all"><small>Tudo de uma vez:</small><button className="link" disabled={busy} onClick={() => save({ piece: { theme: season.id, id: "", show: "on" } })}>Animar</button><button className="link" disabled={busy} onClick={() => save({ piece: { theme: season.id, id: "", show: "still" } })}>Deixar parado</button></div>
          <ul>{season.pieces.map(p => { const show = showOf(settings, season.id, p.id); return <li key={p.id}><div className="grow"><small className="place">{PLACES[p.place]}</small><b>{p.name}</b><small>{p.about}</small></div>
            <span className="seg" role="group" aria-label={`${p.name}: como aparece`}>{(p.moves ? ["on", "still", "off"] as const : ["on", "off"] as const).map(v => <button key={v} type="button" aria-pressed={show === v || (!p.moves && v === "on" && show === "still")} disabled={busy} onClick={() => save({ piece: { theme: season.id, id: p.id, show: v } })}>{!p.moves && v === "on" ? "Visível" : SAID[v]}</button>)}</span></li>; })}</ul></details>)}</>}</Fold></>;
}
