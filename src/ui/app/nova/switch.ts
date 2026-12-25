/** Which interface this browser opens. The new one is the default; the old one stays for a while, one click away. */
const KEY = "harness-interface";
export const isNew = () => { try { return localStorage.getItem(KEY) !== "atual"; } catch { return true; } };
export const switchTo = (on: boolean) => { try { localStorage.setItem(KEY, on ? "nova" : "atual"); } catch { return; } location.hash = "#/"; location.reload(); };
