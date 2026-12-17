import Link from "next/link";

/** A katori whose steam is a voice: the Svaad mark. */
export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <path d="M6 21h28c0 7.7-6.3 13-14 13S6 28.7 6 21z" fill="#a83a22" />
      <path d="M6 21h28" stroke="#24261f" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M14 16c-2-2.5 2-4.5 0-7M20 16c-2-2.5 2-4.5 0-7M26 16c-2-2.5 2-4.5 0-7"
        stroke="#2c4632"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="Svaad.ai home">
      <BrandMark />
      <span>
        Svaad<i>.ai</i>
      </span>
    </Link>
  );
}
