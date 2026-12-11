import { resolveForkExtensions } from "@t3tools/shared/extensions/forkExtensions";

export const forkExtensions = () => resolveForkExtensions(process.env);
