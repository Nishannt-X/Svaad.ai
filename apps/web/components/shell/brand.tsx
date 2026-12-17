import Link from "next/link";
import Image from "next/image";

export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <Image src="/brand-mark.png" width={48} height={36} className={className} alt="" />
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
