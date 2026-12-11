import { resolveTracesCardWrite } from "@t3tools/shared/extensions/forkExtensions";

export const tracesCardWriteEnabled = () => resolveTracesCardWrite(process.env);
