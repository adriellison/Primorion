/** The Christmas theme: snow behind the cards, lights in the menu and snowmen on the first page. Nothing here is information. */
import { useEffect, useRef, type CSSProperties } from "react";

/** `much`, `pace` and `colour` come only from a theme made by a person, for what moves in the air. */
export type Drawn = Readonly<{ still: boolean; much?: 1 | 2 | 3; pace?: 1 | 2 | 3; colour?: string }>;
type Paint<T> = (pen: CanvasRenderingContext2D, item: T, passed: number, width: number, height: number, colours: readonly string[]) => void;
/** What moves in the air of every theme: behind the cards, so that nothing to read has something over it. It stops while nobody is looking. `room` is the space of each item. */
export function Air<T>({ still, much = 2, pace = 2, className, room, make, paint }: Drawn & Readonly<{ className: string; room: number; make: (width: number, height: number) => T; paint: Paint<T> }>) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, pen = canvas.getContext("2d")!, scale = Math.min(devicePixelRatio || 1, 1.5);
    let width = 0, height = 0, frame = 0, last = 0, items: T[] = [];
    const size = () => { const box = canvas.getBoundingClientRect(); width = box.width; height = box.height; canvas.width = width * scale; canvas.height = height * scale; pen.scale(scale, scale); items = Array.from({ length: Math.min([0, 60, 90, 160][much]!, Math.max(8, Math.round(width * height / room * [0, .5, 1, 1.9][much]!))) }, () => make(width, height)); draw(0); };
    const draw = (passed: number) => {
      const style = getComputedStyle(canvas), colours = [style.color, style.getPropertyValue("--paper-1"), style.getPropertyValue("--paper-2")];
      pen.clearRect(0, 0, width, height);
      for (const item of items) paint(pen, item, passed, width, height, colours);
    };
    const step = (now: number) => { frame = requestAnimationFrame(step); if (now - last < 32) return; draw(Math.min(.1, (now - last) / 1000) * [0, .5, 1, 1.8][pace]!); last = now; };
    const play = () => { cancelAnimationFrame(frame); if (!still && !document.hidden) { last = performance.now(); frame = requestAnimationFrame(step); } };
    const watch = new ResizeObserver(size); watch.observe(canvas); play();
    document.addEventListener("visibilitychange", play);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); document.removeEventListener("visibilitychange", play); };
  }, [still, much, pace]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
/** Few flakes and slow. */
export const Snow = (p: Drawn) => <Air {...p} className="snow" room={15_000}
  make={(width, height) => ({ x: Math.random() * width, y: Math.random() * height, r: 1 + Math.random() * 2.4, v: 14 + Math.random() * 26, sway: 6 + Math.random() * 14, turn: Math.random() * 6.3 })}
  paint={(pen, f, passed, width, height, [colour]) => {
    f.y += f.v * passed; f.turn += passed * .8;
    if (f.y > height + 5) { f.y = -5; f.x = Math.random() * width; }
    pen.fillStyle = colour!; pen.globalAlpha = .35 + f.r / 6; pen.beginPath(); pen.arc(f.x + Math.sin(f.turn) * f.sway, f.y, f.r, 0, 6.3); pen.fill();
  }} />;
const BULBS = [[14, 9], [45, 15], [76, 17], [107, 15], [138, 9], [169, 15], [200, 17]] as const;
export const calm = (still: boolean) => still ? { "data-piece-still": "" } : {};
export const Lights = ({ still }: Drawn) => <svg className="lights" {...calm(still)} viewBox="0 0 214 30" aria-hidden="true"><path d="M0 4 Q14 9 28 11 T76 14 T138 6 T200 14 L214 11" />{BULBS.map(([x, y], i) => <g key={x} className={`bulb b${i % 4}`} style={{ "--at": `${i * -.34}s` } as CSSProperties}><circle className="glow" cx={x} cy={y + 5} r="9" /><path d={`M${x - 2} ${y - 3}h4v4h-4z`} /><ellipse cx={x} cy={y + 5} rx="3.6" ry="5" /></g>)}</svg>;
export const Hat = () => <svg className="santa-hat" viewBox="0 0 40 30" aria-hidden="true"><path fill="#c62f35" d="M6 22C8 9 17 3 25 4c7 1 11 7 11 13-3-4-6-5-9-4 2 3 3 6 3 9z" /><rect x="3" y="20" width="29" height="7" rx="3.500" fill="#fff" stroke="#cdd9e8" /><circle cx="36" cy="18" r="4" fill="#fff" stroke="#cdd9e8" /></svg>;

const Body = ({ size = 1 }: { size?: number }) => <g transform={`translate(${60 - 60 * size} ${130 - 130 * size}) scale(${size})`}><circle className="ball" cx="60" cy="104" r="29" /><circle className="ball" cx="60" cy="68" r="21" /></g>;
const Face = ({ smile = true }: { smile?: boolean }) => <><g className="eyes" fill="#26313f"><circle cx="54" cy="36" r="2" /><circle cx="66" cy="36" r="2" /></g><path fill="#ec8a2f" d="M59 40l13 3-13 3z" />{smile && <path d="M53 47q7 5 13 1" fill="none" stroke="#26313f" strokeWidth="1.600" strokeLinecap="round" />}</>;
const Buttons = ({ color }: { color: string }) => <g fill={color}><circle cx="60" cy="64" r="2.200" /><circle cx="60" cy="73" r="2.200" /><circle cx="60" cy="97" r="2.200" /></g>;
const Arm = ({ className, d }: { className: string; d: string }) => <path className={className} d={d} fill="none" stroke="#7b5b43" strokeWidth="2.600" strokeLinecap="round" />;
/** Four of them, each with its clothes and its way of moving. */
export const Man = ({ kind }: { kind: "cartola" | "abafador" | "gorro" | "verao" }) => <svg className={`snowman ${kind}`} viewBox="0 0 120 136" width="120" height="136">
  <ellipse cx="60" cy="132" rx="34" ry="3.500" className="shade" />
  {kind === "cartola" ? <g className="sways"><Arm className="arm waves" d="M79 62l20-17m-6 5l1-9m5 4l8 1" /><Arm className="arm" d="M41 64l-20 10m5-2l-6-5" /><Body /><Buttons color="#26313f" /><g className="head"><circle className="ball" cx="60" cy="39" r="16" /><Face /><path fill="#273244" d="M40 24h40v4H40zM47 5h26v19H47z" /><path fill="#c62f35" d="M47 18h26v6H47z" /></g><path fill="#c62f35" d="M45 51q15 9 30 0v7q-15 8-30 0zM68 56l9 3-2 19-9-2z" /></g>
    : kind === "abafador" ? <g className="dances"><Arm className="arm" d="M80 66l19 6m-5-1l5-6" /><Arm className="arm waves-left" d="M41 64l-20-14m6 4l-8 1m9 0l0-9" /><Body /><Buttons color="#2f7d55" /><g className="head"><circle className="ball" cx="60" cy="39" r="16" /><Face /><path d="M43 36a17 17 0 0134 0" fill="none" stroke="#2f7d55" strokeWidth="3" /><rect x="39" y="32" width="7" height="13" rx="3.500" fill="#e9b949" /><rect x="74" y="32" width="7" height="13" rx="3.500" fill="#e9b949" /></g><path fill="#2f7d55" d="M45 51q15 9 30 0v7q-15 8-30 0zM46 56l9 2-3 17-9-2z" /></g>
    : kind === "gorro" ? <g className="hops"><Arm className="arm" d="M78 70l15-9m-3 2l4 4" /><Arm className="arm" d="M42 70l-15-9m3 2l-4 4" /><g transform="translate(10.800 23.400) scale(.82)"><Body /><Buttons color="#3b6fe8" /><g className="head"><circle className="ball" cx="60" cy="39" r="16" /><Face /><path fill="#3b6fe8" d="M43 31a17 17 0 0134 0z" /><path fill="#dbe6fb" stroke="#b8c9e6" d="M41 28h38v6H41z" /><circle cx="60" cy="11" r="5" fill="#dbe6fb" stroke="#b8c9e6" /></g></g></g>
    : <g className="chills"><Arm className="arm" d="M80 64l18 6" /><g className="sips"><path fill="#6b8f3c" d="M92 62h16l-2 12a6 6 0 01-12 0z" /><path d="M101 63l5-13" stroke="#c62f35" strokeWidth="2" /></g><Arm className="arm" d="M41 66l-17 8" /><Body /><path fill="#ef8e4b" d="M41 92q19 9 38 0l3 14q-22 10-44 0z" /><g fill="#ffe08a"><circle cx="50" cy="102" r="2.500" /><circle cx="61" cy="104" r="2.500" /><circle cx="71" cy="101" r="2.500" /></g><g className="head"><circle className="ball" cx="60" cy="39" r="16" /><Face /><path fill="#1f2937" d="M46 32h12v4a5 5 0 01-11 0zM62 32h12l-1 4a5 5 0 01-11 0zM57 32h6v2h-6z" /><path fill="#e2bd72" d="M36 27q24-8 48 0-24 6-48 0zM48 24q2-13 12-13t12 13z" /><path fill="#c62f35" d="M48 21h24v3H48z" /></g></g>}
</svg>;
/** The ground of the first page, behind what is written. */
export const Snowmen = ({ still }: Drawn) => <div className="snowmen" aria-hidden="true" {...calm(still)}><svg className="ground" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><Man kind="cartola" /><Man kind="gorro" /><Man kind="verao" /><Man kind="abafador" /></div>;

const Pine = ({ x, y, size, lit }: { x: number; y: number; size: number; lit?: boolean }) => <g transform={`translate(${x} ${y}) scale(${size})`}><path className="trunk" d="M-3 0h6v8h-6z" /><path className="pine" d="M0-52l13 20h-7l12 17h-8l12 15h-44l12-15h-8l12-17h-7z" /><path className="on-pine" d="M0-52l7 11q-7 4-14 0zM-9-22q9 6 18 0l3 5q-12 7-24 0z" />{lit && <><path fill="#ffd45e" d="M0-61l2.300 5 5.400.500-4 3.700 1.200 5.300L0-49.300l-4.900 2.800 1.200-5.300-4-3.700 5.400-.500z" />{[[-5, -34], [6, -29], [-8, -14], [3, -16], [10, -6], [-13, -4], [-1, -5]].map(([cx, cy], i) => <g key={i} className={`bulb b${i % 4}`} style={{ "--at": `${i * -.4}s` } as CSSProperties}><ellipse cx={cx} cy={cy} rx="1.900" ry="1.900" /></g>)}</>}</g>;
/** A small landscape in the free space of the menu, without a frame or a sky, so that it is part of it. It only appears where there is room. */
export const SideScene = ({ still }: Drawn) => <div className="side-scene" aria-hidden="true" {...calm(still)}><svg viewBox="0 0 212 150" preserveAspectRatio="xMidYMax meet">
  <Pine x={22} y={104} size={.6} /><Pine x={196} y={102} size={.62} /><Pine x={176} y={98} size={.42} />
  <g className="smoke">{[0, 1, 2].map(i => <circle key={i} cx="146" cy="54" r="4" style={{ "--at": `${i * -1.3}s` } as CSSProperties} />)}</g>
  <path className="wall" d="M118 76h42v28h-42z" /><path className="chimney" d="M142 56h8v14h-8z" /><path className="roof" d="M112 78l27-20 27 20-3 4-24-17-24 17z" /><path fill="#6b4630" d="M134 87h9v17h-9z" /><g className="window"><path d="M122 85h8v8h-8zM148 85h8v8h-8z" /></g>
  <path className="near" d="M4 118Q18 100 58 102T132 100T200 106Q214 112 208 126T150 142T56 142T4 118z" /><Pine x={88} y={118} size={.92} lit />
  <g transform="translate(14 66) scale(.54)"><Man kind="abafador" /></g><g transform="translate(138 70) scale(.52)"><Man kind="cartola" /></g>
  <g className="fall">{Array.from({ length: 12 }, (_, i) => <circle key={i} cx={14 + (i * 47) % 190} cy="0" className="flake" r={1 + (i % 3) * .4} style={{ "--at": `${i * -.62}s`, "--for": `${6 + (i % 4)}s`, "--rest": `${4 + (i * 29) % 62}px` } as CSSProperties} />)}</g></svg></div>;
/** Around the symbol while the Primorion opens or shuts down. The build turns it into plain text: those pages have no React. */
export const Scene = () => <div className="enfeite natal" aria-hidden="true"><svg className="fio" viewBox="0 0 1200 60" preserveAspectRatio="xMidYMin slice"><path d="M-10 6Q140 50 300 22T600 24T900 22T1210 8" />{Array.from({ length: 23 }, (_, i) => { const x = 20 + i * 52.5, y = [18, 27, 32, 33, 30, 25, 23, 21, 21, 22, 24, 24, 25, 26, 26, 25, 24, 23, 24, 27, 27, 23, 15][i]!; return <g key={i} className={`luz l${i % 4}`} style={{ "--at": `${i * -.21}s`, "--n": i } as CSSProperties}><circle className="brilho" cx={x} cy={y + 7} r="12" /><path d={`M${x - 2.500} ${y - 4}h5v5h-5z`} /><ellipse cx={x} cy={y + 7} rx="4.500" ry="6.500" /></g>; })}</svg>
  <div className="flocos">{Array.from({ length: 34 }, (_, i) => <i key={i} style={{ "--x": `${(i * 37 + 11) % 100}%`, "--rest": `${(i * 61 + 7) % 92}vh`, "--s": `${3 + (i % 4) * 1.4}px`, "--at": `${-(i * 1.7) % 11}s`, "--for": `${8 + (i % 5) * 1.5}s` } as CSSProperties} />)}</div>
  <svg className="chao" viewBox="0 0 1200 60" preserveAspectRatio="none"><path d="M0 26Q160 4 330 22T660 18T960 24T1200 12V60H0z" /></svg><div className="turma"><Man kind="cartola" /><Man kind="gorro" /><Man kind="abafador" /></div></div>;
