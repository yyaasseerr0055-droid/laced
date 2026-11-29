export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="16" fill="#0f1115" />
      <path d="M32 14 47 22.5v17L32 48 17 39.5v-17z" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinejoin="round" />
      <path d="M17 22.5 32 31l15-8.5M32 31v17" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinejoin="round" />
      <circle cx="47" cy="17" r="5.5" fill="#2457ff" stroke="#0f1115" strokeWidth="2.5" />
    </svg>
  );
}

export default function Brand({ sub, light }: { sub?: string; light?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <BrandMark />
      <span className="leading-tight">
        <span className={`block text-[1.05rem] font-bold tracking-tight ${light ? "text-white" : ""}`}>Delivery OS</span>
        {sub && <span className={`block text-xs ${light ? "text-white/60" : "text-muted"}`}>{sub}</span>}
      </span>
    </div>
  );
}
