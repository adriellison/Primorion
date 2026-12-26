// What to show comes in the address: #escuro+barra&desligando=step, or #claro&erro=reason. Always written as text.
document.getElementById("cena").innerHTML = window.epocas?.cenas ?? "";
const show = () => {
  const [look, said = ""] = location.hash.slice(1).split("&");
  const [theme, ...more] = look.split("+"), bar = more.includes("barra") ? "barra" : "";
  document.getElementById("janela").hidden = bar !== "barra";
  const [what, text = ""] = said.split("=");
  const stuck = what === "naoatualizou", failed = what === "erro" || stuck, updating = what === "atualizando", ending = what === "desligando";
  // The scene of each moment: auto, on, still or off. The dates come from src/catalog/seasons.ts, and each season has its own pair of choices, in the same order.
  const day = new Date(), at = (day.getMonth() + 1) * 100 + day.getDate(), of = (window.epocas?.datas ?? []).findIndex(([, a, b]) => a <= b ? at >= a && at <= b : at >= a || at <= b);
  const [opens = "on", ends = "on"] = of < 0 ? ["off", "off"] : (more.find(m => m.startsWith("cena-")) ?? "").split("-").slice(1 + of * 2, 3 + of * 2);
  document.getElementById("cena").dataset.epoca = of < 0 ? "" : window.epocas.datas[of][0];
  document.getElementById("cena").dataset.enfeite = failed ? "off" : ending ? ends : opens;
  const move = more.find(m => m.startsWith("mover-"))?.slice(6) ?? "on";
  document.documentElement.dataset.mover = move === "still" || (move === "auto" && matchMedia("(prefers-reduced-motion: reduce)").matches) ? "still" : "on";
  document.documentElement.dataset.theme = theme;
  document.body.className = ending ? "desligando" : "";
  document.getElementById("titulo").textContent = stuck ? "A atualização não terminou" : failed ? "Não consegui abrir o Primorion" : updating ? "Atualizando o Primorion…" : ending ? "Desligando o Primorion…" : "Abrindo o Primorion…";
  document.getElementById("texto").textContent = updating ? "Seus projetos e configurações continuam. Falta pouco." : decodeURIComponent(text);
  document.getElementById("barra").hidden = failed;
  document.getElementById("barra").classList.toggle("medida", updating);
  document.getElementById("tentar").hidden = !failed;
  document.getElementById("tentar").textContent = stuck ? "Abrir o Primorion" : "Tentar de novo";
  document.getElementById("acoes").hidden = !failed && !ending;
};
// Called by the program with how much of the new version is already in place.
window.andamento = done => { document.getElementById("barra").style.setProperty("--feito", `${Math.max(0, Math.min(100, done))}%`); };
// The bar of the window: the program catches these addresses, and nothing is requested.
const ask = what => window.open(`http://acao.harness/${what}`);
document.getElementById("janela").addEventListener("mousedown", e => { if (e.button === 0 && !e.target.closest("button")) { e.preventDefault(); ask(e.detail === 2 ? "maximizar" : "arrastar"); } });
for (const id of ["minimizar", "esconder"]) document.getElementById(id).addEventListener("click", () => ask(id));
addEventListener("hashchange", show);
show();
