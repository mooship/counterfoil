/*
 * Read by both the command and the Vite plugin, so that they cannot write different output.
 */
// biome-ignore lint/style/noDefaultExport: the compiler reads the default export.
export default {
  // The browser's own language, if there is a message file for it.
  strategy: ['preferredLanguage', 'baseLocale'],
  emitTsDeclarations: true,
  // `pnpm check` compiles while other checks read the output, so nothing is removed first.
  cleanOutdir: false,
  emitReadme: false,
  emitPrettierIgnore: false,
  isServer: 'false',
  isDevelopment: 'false',
};
