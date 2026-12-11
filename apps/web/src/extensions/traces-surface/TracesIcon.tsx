import type { SVGProps } from "react";

export function TracesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <circle cx="5" cy="12" r="2" />
      <path d="M7 12h3a3 3 0 0 0 3-3V8a3 3 0 0 1 3-3h1" />
      <path d="M10 12a3 3 0 0 1 3 3v1a3 3 0 0 0 3 3h1" />
      <circle cx="19" cy="5" r="2" />
      <circle cx="19" cy="19" r="2" />
    </svg>
  );
}
