import { useId, type SVGProps } from "react";

export function BookIcon(props: SVGProps<SVGSVGElement>) {
  const id = useId();
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <mask id={id} maskUnits="userSpaceOnUse" style={{ maskType: "alpha" }}>
        <image href="/art/book-mark.png" x="-3" y="-3" width="30" height="30" preserveAspectRatio="xMidYMid meet" />
      </mask>
      <rect width="24" height="24" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}
