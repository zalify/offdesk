declare module "*.css";

declare module "*?raw" {
  const source: string;
  export default source;
}

/** Vite's `import.meta.glob`, eager form only (lib/mcpMarketplace.ts bundles the catalog's icons). */
interface ImportMeta {
  glob<T>(
    pattern: string,
    options: { eager: true; query?: string; import?: string },
  ): Record<string, T>;
}
