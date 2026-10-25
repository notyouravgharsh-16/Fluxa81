export function RootBackground() {
  return (
    <div aria-hidden="true" className="fixed inset-0 -z-10 overflow-hidden bg-black pointer-events-none select-none">
      <div className="absolute -left-40 -top-40 size-[20rem] md:size-[34rem] rounded-full bg-accent-cyan/15 md:bg-accent-cyan/20 blur-[80px] md:blur-[140px] transform-gpu will-change-transform" />
      <div className="absolute -bottom-48 -right-40 size-[22rem] md:size-[38rem] rounded-full bg-accent-magenta/15 md:bg-accent-magenta/20 blur-[90px] md:blur-[150px] transform-gpu will-change-transform" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(255,255,255,.06),transparent_40%)]" />
    </div>
  );
}
