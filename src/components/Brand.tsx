export default function Brand({ sub }: { sub?: string }) {
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden
        className="relative grid h-10 w-10 place-items-center rounded-xl bg-foreground text-white"
      >
        <span className="text-xl font-extrabold leading-none" style={{ fontFamily: "var(--font-sans)" }}>L</span>
        <span className="absolute -end-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-accent" />
      </span>
      <span className="leading-tight">
        <span className="block text-lg font-extrabold tracking-tight">Laced</span>
        {sub && <span className="block text-xs text-muted">{sub}</span>}
      </span>
    </div>
  );
}
