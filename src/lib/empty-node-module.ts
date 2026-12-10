// Browser stand-in for Node built-ins referenced by Node-only code paths (see next.config.ts).
export function createRequire(): never {
  throw new Error("Node built-in modules are not available in the browser.");
}
const emptyModule = {};
export default emptyModule;
