import { resolveCaptains, resolveForkExtensions } from "@t3tools/shared/extensions/forkExtensions";

export const forkExtensions = () => resolveForkExtensions(process.env);
export const captainsEnabled = (platform: NodeJS.Platform) =>
  resolveCaptains(process.env) && (platform === "win32" || platform === "linux");
