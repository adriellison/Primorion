import { Settings } from "../operations.tsx";
import { Sections, useApp } from "../ui.tsx";
import { Icon, type IconName } from "./icons.tsx";

const PAGES: readonly (readonly [string, IconName, string, readonly string[]])[] = [
  ["geral", "gear", "Geral", ["conf-programa", "conf-execucoes"]], ["aparencia", "pen", "Aparência", ["conf-aparencia", "conf-interface"]], ["ias", "spark", "IAs", ["conf-ias"]],
  ["backup", "data", "Backup", ["conf-backup"]], ["atualizacao", "download", "Atualização", ["conf-atualizacao"]],
];
export function SettingsPage({ id }: { id: string | undefined }) {
  const { go } = useApp();
  const page = PAGES.find(p => p[0] === id) ?? PAGES[0]!;
  return <><header className="page-head"><h1>Configurações</h1></header><div className="settings">
    <nav aria-label="Configurações">{PAGES.map(([key, icon, label]) => <a key={key} href={`#/configuracoes/${key}`} aria-current={page[0] === key ? "page" : undefined}><Icon name={icon} />{label}</a>)}<button onClick={() => go("diagnostico")}><Icon name="tools" />Diagnóstico<Icon name="leave" /></button></nav>
    <div className="stack"><Sections.Provider value={page[3]}><Settings /></Sections.Provider></div></div></>;
}
