import { register } from "node:module";

console.info("[optimizer] worker bootstrap execArgv=", process.execArgv);
console.info("[optimizer] worker bootstrap NODE_OPTIONS=", process.env.NODE_OPTIONS ?? "");

register("tsx/esm", import.meta.url, { data: {} });
await import("./OptimizationWorkerThread.ts");
