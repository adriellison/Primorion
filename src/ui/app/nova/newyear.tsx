/** The New Year theme: sparks that rise, golden lights and soft fireworks over a small town. Nothing here is information. */
import type { CSSProperties } from "react";
import { Air, calm, type Drawn } from "./season.tsx";

type Spark = { x: number; y: number; r: number; v: number; sway: number; turn: number; paper: boolean; colour: number };
/** Few and slow, behind the cards. One in four is a piece of paper, the others are points of light. */
export const Sparks = ({ still }: Drawn) => <Air<Spark> still={still} className="snow sparks" room={19_000}
  make={(width, height) => ({ x: Math.random() * width, y: Math.random() * height, r: 1 + Math.random() * 1.9, v: 10 + Math.random() * 20, sway: 5 + Math.random() * 12, turn: Math.random() * 6.3, paper: Math.random() < .25, colour: Math.floor(Math.random() * 3) })}
  paint={(pen, s, passed, width, height, colours) => {
    s.y -= s.v * passed; s.turn += passed * .7;
    if (s.y < -6) { s.y = height + 6; s.x = Math.random() * width; }
    pen.fillStyle = colours[s.paper ? s.colour : 0] || "#c9992e"; pen.globalAlpha = s.paper ? .6 : .4 + s.r / 7;
    const x = s.x + Math.sin(s.turn) * s.sway;
    pen.beginPath();
    if (s.paper) { pen.save(); pen.translate(x, s.y); pen.rotate(s.turn); pen.scale(1, .35 + Math.abs(Math.cos(s.turn * 1.4)) * .65); pen.rect(-2.6, -1.7, 5.2, 3.4); pen.restore(); } else pen.arc(x, s.y, s.r, 0, 6.3);
    pen.fill();
  }} />;

const starPath = (cx: number, cy: number, r: number, inner = .46) => `M${Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5 - Math.PI / 2, d = i % 2 ? r * inner : r; return `${(cx + Math.cos(a) * d).toFixed(1)} ${(cy + Math.sin(a) * d).toFixed(1)}`; }).join("L")}z`;
const at = (seconds: number, more: Record<string, string | number> = {}) => ({ "--at": `${seconds}s`, ...more }) as CSSProperties;
const POINTS = [[14, 9], [45, 15], [76, 17], [107, 15], [138, 9], [169, 15], [200, 17]] as const;
export const GoldLights = ({ still }: Drawn) => <svg className="lights gold" {...calm(still)} viewBox="0 0 214 30" aria-hidden="true"><path d="M0 4 Q14 9 28 11 T76 14 T138 6 T200 14 L214 11" />{POINTS.map(([x, y], i) => <g key={x} className="point" style={at(i * -.55)}><circle className="glow" cx={x} cy={y + 5} r="9" />{i % 2 ? <circle className="light" cx={x} cy={y + 4} r="3.300" /> : <path className="light" d={starPath(x, y + 5, 6)} />}</g>)}</svg>;
export const PartyHat = () => <svg className="party-hat" viewBox="0 0 34 38" aria-hidden="true"><path fill="#33478f" d="M17 6l12 27q-12 5-24 0z" /><path fill="#f0c24f" d="M13.200 14.600l8.900 3 2 4.400-13-4.400zM8.600 25l17.600 5 1.700 3.500-1 .400L7 28.500z" /><circle cx="17" cy="6" r="4.200" fill="#f0c24f" stroke="#c9992e" strokeWidth=".8" /></svg>;

/** Eyes blink around their own middle, which is not at the same height in all of them. */
const Face = ({ y, far = 7, ink = "#26313f", cheeks = "#f08c5a" }: { y: number; far?: number; ink?: string; cheeks?: string }) => <><g className="eyes" fill={ink} style={{ transformOrigin: `60px ${y}px` }}><circle cx={60 - far} cy={y} r="2.300" /><circle cx={60 + far} cy={y} r="2.300" /></g><path d={`M54 ${y + 7}q6 6 12 0`} fill="none" stroke={ink} strokeWidth="1.800" strokeLinecap="round" /><g fill={cheeks} opacity=".5"><circle cx={60 - far - 5} cy={y + 6} r="2.600" /><circle cx={60 + far + 5} cy={y + 6} r="2.600" /></g></>;
const Limb = ({ d, className, style }: { d: string; className?: string; style?: CSSProperties }) => <path className={`limb ${className ?? ""}`} d={d} style={style} />;
/** Four of them, each with its way of moving: a star with a sparkler, the clock of midnight, a rocket that hops and a balloon. */
export const Friend = ({ kind }: { kind: "estrela" | "relogio" | "foguete" | "balao" }) => <svg className={`friend ${kind}`} viewBox="0 0 120 136" width="120" height="136">
  <ellipse cx="60" cy="132" rx="26" ry="3.500" className="shade" />
  {kind === "estrela" ? <g className="sways"><Limb d="M52 100l-4 29h-6M68 100l4 29h6" /><Limb d="M36 74q-14 6-16 18" />
      <g className="waves"><Limb d="M82 72q12-6 15-17" /><path d="M97 57l5-24" stroke="#9aa3b8" strokeWidth="2" strokeLinecap="round" /><g className="sparkler" stroke="#f0b429" strokeWidth="1.800" strokeLinecap="round"><path d="M103 30v-11M103 30l9-7M103 30l11 2M103 30l-10-6M103 30l-10 4M103 30l7 8" /></g><circle cx="103" cy="30" r="3" fill="#ffe9a8" /></g>
      <path d={starPath(60, 72, 42, .56)} fill="#f6c744" stroke="#f6c744" strokeWidth="9" strokeLinejoin="round" /><path d={starPath(60, 72, 42, .56)} fill="#fbd768" stroke="#fbd768" strokeWidth="3" strokeLinejoin="round" /><Face y={68} />
      <g transform="translate(43 -1) scale(1)"><path fill="#33478f" d="M17 4l11 25q-11 5-22 0z" /><path fill="#fff" d="M13 13l8 3 2 4-12-4zM9 23l16 4 2 3-19-5z" opacity=".9" /><circle cx="17" cy="4" r="4" fill="#e66a5c" /></g></g>
    : kind === "relogio" ? <g className="dances"><Limb d="M50 104l-6 25h-6M70 104l6 25h6" /><Limb d="M30 72q-10 2-14-10" /><Limb className="waves" style={{ transformOrigin: "90px 72px" }} d="M90 72q10-2 14-16" />
      <circle cx="60" cy="72" r="37" fill="#33478f" /><circle cx="60" cy="72" r="30" fill="#fffaf0" />{Array.from({ length: 12 }, (_, i) => <circle key={i} cx={(60 + Math.sin(i * Math.PI / 6) * 25.500).toFixed(1)} cy={(72 - Math.cos(i * Math.PI / 6) * 25.500).toFixed(1)} r={i % 3 ? 1 : 1.900} fill="#c9992e" />)}
      <Face y={74} /><path d="M60 64V54" stroke="#33478f" strokeWidth="3" strokeLinecap="round" /><path className="minute" d="M60 64V49" stroke="#e66a5c" strokeWidth="1.800" strokeLinecap="round" /><circle cx="60" cy="64" r="2.200" fill="#33478f" />
      <path fill="#c9992e" d="M40 40l-9-9a10 10 0 0114-1zM80 40l9-9a10 10 0 00-14-1zM56 28h8v8h-8z" /></g>
    : kind === "foguete" ? <g className="hops"><g transform="translate(10.800 21) scale(.82)"><path className="flame" d="M52 112q8 24 16 0z" fill="#f6b73c" /><path d="M40 84l-13 24 15-4zM80 84l13 24-15-4z" fill="#e66a5c" /><path d="M60 14q24 24 22 62l-6 32H44l-6-32q-2-38 22-62z" fill="#f2f4fb" stroke="#c3cbe0" strokeWidth="1.500" /><path d="M60 14q13 13 18.500 30h-37Q47 27 60 14z" fill="#33478f" /><path d="M41 92h38l-3 16H44z" fill="#f0c24f" /><Face y={62} /><path d={starPath(60, 83, 6)} fill="#e66a5c" /></g></g>
    : <g className="floats"><path d="M60 92q-6 12 0 20t0 18" fill="none" stroke="#9aa3b8" strokeWidth="1.600" /><path d="M60 12c24 0 35 18 35 36 0 22-19 40-35 40S25 70 25 48c0-18 11-36 35-36z" fill="#e66a5c" /><path d="M54 95l6-8 6 8z" fill="#c9503f" /><path d="M39 34q4-10 13-13" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".55" /><Face y={48} cheeks="#fff" /></g>}
</svg>;
export const Party = ({ still }: Drawn) => <div className="snowmen party" aria-hidden="true" {...calm(still)}><svg className="ground" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><Friend kind="estrela" /><Friend kind="foguete" /><Friend kind="balao" /><Friend kind="relogio" /></div>;

/** Opens slowly and fades: never a flash. Each scene has at most three, one after the other. */
const Firework = ({ x, y, size, start, tone }: { x: number; y: number; size: number; start: number; tone: number }) => <g transform={`translate(${x} ${y}) scale(${size})`}><g className={`firework f${tone}`} style={at(start)}>{Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6, far = i % 2 ? 15 : 21; return <g key={i}><path d={`M${(Math.cos(a) * far * .42).toFixed(1)} ${(Math.sin(a) * far * .42).toFixed(1)}L${(Math.cos(a) * far * .84).toFixed(1)} ${(Math.sin(a) * far * .84).toFixed(1)}`} /><circle cx={(Math.cos(a) * far).toFixed(1)} cy={(Math.sin(a) * far).toFixed(1)} r="1.300" /></g>; })}</g></g>;
const HOUSES = [[28, 84, 20, 30], [50, 66, 17, 48], [69, 78, 23, 36], [94, 58, 16, 56], [112, 74, 22, 40], [136, 64, 18, 50], [156, 86, 24, 28]] as const;
/** A small town by the water, without a sky, so that it is part of the menu. It only appears where there is room. */
export const Town = ({ still }: Drawn) => <div className="side-scene" aria-hidden="true" {...calm(still)}><svg viewBox="0 0 212 150" preserveAspectRatio="xMidYMax meet">
  <Firework x={52} y={30} size={1.05} start={0} tone={0} /><Firework x={156} y={34} size={1.15} start={-2.6} tone={1} /><Firework x={104} y={22} size={.85} start={-5.2} tone={2} />
  <g className="town">{HOUSES.map(([x, y, w, h], i) => <g key={x}><path className={`house h${i % 3}`} d={i % 3 === 1 ? `M${x} ${y + 5}l${w / 2}-9 ${w / 2} 9v${h - 5}h-${w}z` : `M${x} ${y}h${w}v${h}h-${w}z`} />{Array.from({ length: Math.floor((h - 12) / 9) * 2 }, (_, n) => <rect key={n} className={`pane ${(n + i) % 3 ? "" : "dim"}`} style={at((n * 1.3 + i) * -1)} x={x + w * (n % 2 ? .58 : .2)} y={y + 9 + Math.floor(n / 2) * 9} width={w * .22} height="4.500" rx=".6" />)}</g>)}</g>
  <path className="shore" d="M4 118Q18 108 58 110T132 109T200 111Q214 116 208 126T150 141T56 141T4 118z" /><path className="wave-line" d="M34 129q8-4 16 0t16 0M120 133q8-4 16 0t16 0" />
  <g transform="translate(76 78) scale(.48)"><Friend kind="estrela" /></g><g transform="translate(4 74) scale(.46)"><Friend kind="balao" /></g><g transform="translate(152 80) scale(.46)"><Friend kind="relogio" /></g></svg></div>;
/** Around the symbol while the Primorion opens or shuts down. Plain text in the end, like the one of Natal. */
export const NewYearScene = () => <div className="enfeite ano-novo" aria-hidden="true"><svg className="fio" viewBox="0 0 1200 60" preserveAspectRatio="xMidYMin slice"><path d="M-10 6Q140 50 300 22T600 24T900 22T1210 8" />{Array.from({ length: 23 }, (_, i) => { const x = 20 + i * 52.5, y = [18, 27, 32, 33, 30, 25, 23, 21, 21, 22, 24, 24, 25, 26, 26, 25, 24, 23, 24, 27, 27, 23, 15][i]!; return <g key={i} className="luz" style={at(i * -.43, { "--n": i })}><circle className="brilho" cx={x} cy={y + 6} r="12" />{i % 2 ? <circle className="ponto" cx={x} cy={y + 5} r="4.500" /> : <path className="ponto" d={starPath(x, y + 6, 8)} />}</g>; })}</svg>
  <svg className="fogos" viewBox="0 0 1200 500" preserveAspectRatio="xMidYMid slice"><Firework x={250} y={190} size={4} start={0} tone={0} /><Firework x={950} y={180} size={4.4} start={-2.6} tone={1} /><Firework x={620} y={95} size={2.6} start={-5.2} tone={2} /></svg>
  <div className="faiscas">{Array.from({ length: 26 }, (_, i) => <i key={i} className={i % 4 ? "" : "papel"} style={at(-(i * 1.7) % 11, { "--x": `${(i * 37 + 11) % 100}%`, "--rest": `${(i * 61 + 7) % 92}vh`, "--s": `${3 + (i % 3) * 1.2}px`, "--for": `${11 + (i % 5) * 1.6}s` })} />)}</div>
  <svg className="chao" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><div className="turma"><Friend kind="estrela" /><Friend kind="foguete" /><Friend kind="relogio" /></div></div>;
