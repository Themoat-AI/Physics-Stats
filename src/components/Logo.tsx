export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <rect width="64" height="64" rx="14" fill="#141820" stroke="#252b37" />
      <path d="M14 50 Q30 6 50 18" fill="none" stroke="#4ea1ff" strokeWidth="4" strokeLinecap="round" strokeDasharray="1 7" />
      <circle cx="14" cy="50" r="4" fill="#7dff7a" />
      <circle cx="50" cy="18" r="6" fill="#ff4d6d" />
    </svg>
  );
}
