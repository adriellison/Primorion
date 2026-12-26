import { Settings } from "../operations.tsx";
import { Sections, useApp } from "../ui.tsx";
import { Icon, type IconName } from "./icons.tsx";

type Page = Readonly<{ key: string; label: string; sections: readonly string[]; icon?: IconName; /** Opens under the page while one of them is shown. The first is the page itself. */ parts?: readonly Page[] }>;
const LOOK: readonly Page[] = [{ key: "aparencia", label: "Temas", sections: ["conf-aparencia", "conf-cores", "conf-epoca"] }, { key: "animacoes", label: "Animações", sections: ["conf-movimento", "conf-pecas"] }];
const PAGES: readonly Page[] = [
  { key: "geral", icon: "gear", label: "Geral", sections: ["conf-programa", "conf-execucoes"] }, { key: "aparencia", icon: "pen", label: "Aparência", sections: [], parts: LOOK }, { key: "ias", icon: "spark", label: "IAs", sections: ["conf-ias"] },
  { key: "backup", icon: "data", label: "Backup", sections: ["conf-backup"] }, { key: "atualizacao", icon: "download", label: "Atualização", sections: ["conf-atualizacao"] },
];
export function SettingsPage({ id }: { id: string | undefined }) {
  const { go } = useApp();
  const page = PAGES.flatMap(p => p.parts ?? [p]).find(p => p.key === id) ?? PAGES[0]!, inside = (p: Page) => !!p.parts?.includes(page);
  const link = (p: Page, now: boolean) => <a key={p.label} href={`#/configuracoes/${p.key}`} aria-current={now ? "page" : undefined} {...(p.parts ? { "aria-expanded": inside(p) } : {})}>{p.icon && <Icon name={p.icon} />}{p.label}{p.parts && <Icon name={inside(p) ? "down" : "right"} />}</a>;
  return <><header className="page-head"><h1>Configurações</h1></header><div className="settings">
    <nav aria-label="Configurações">{PAGES.map(p => p.parts ? <div key={p.key} className="with-parts">{link(p, false)}{inside(p) && <div className="sub">{p.parts.map(part => link(part, part === page))}</div>}</div> : link(p, p === page))}<button onClick={() => go("diagnostico")}><Icon name="tools" />Diagnóstico<Icon name="leave" /></button></nav>
    <div className="stack" key={page.key}><Sections.Provider value={page.sections}><Settings /></Sections.Provider></div></div></>;
}
