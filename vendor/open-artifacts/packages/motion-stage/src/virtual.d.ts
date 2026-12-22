/** The stage runtime's script text, from the `motionStageRuntime()` Vite plugin. */
declare module 'virtual:motion-stage-runtime' {
  const runtime: string;
  export default runtime;
}

/** The standalone player's script text (it mounts the runtime the page keeps), from the `motionStageRuntime()` Vite plugin. */
declare module 'virtual:motion-stage-player' {
  const player: string;
  export default player;
}

/** The player for animation files as script text, from the `motionStageRuntime()` Vite plugin: import it lazily. */
declare module 'virtual:motion-stage-anim' {
  const player: string;
  export default player;
}

/** The motifs (`kit.motifs`) as script text, from the `motionStageRuntime()` Vite plugin: import it lazily. */
declare module 'virtual:motion-stage-motifs' {
  const motifs: string;
  export default motifs;
}
