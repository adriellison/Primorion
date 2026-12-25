// What to show comes in the address: #escuro&desligando=step, or #claro&erro=reason. Always written as text.
const show = () => {
  const [theme, said = ""] = location.hash.slice(1).split("&");
  const [what, text = ""] = said.split("=");
  const stuck = what === "naoatualizou", failed = what === "erro" || stuck, updating = what === "atualizando", ending = what === "desligando";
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
addEventListener("hashchange", show);
show();
