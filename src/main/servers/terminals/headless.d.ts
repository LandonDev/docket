/** The package's `module` names a file it does not ship, so a bundler (the service is one file) cannot find it by name. */
declare module '@xterm/headless/lib-headless/xterm-headless.mjs' {
  export * from '@xterm/headless'
}
