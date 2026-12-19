import React from 'react';

interface BrandLogoProps {
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'h-7 w-7' }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="92 92 840 840"
    className={className}
    aria-hidden="true"
  >
    <rect x="96" y="96" width="832" height="832" rx="190" fill="#0F172A" />
    <rect
      x="102"
      y="102"
      width="820"
      height="820"
      rx="184"
      fill="none"
      stroke="#334155"
      strokeOpacity="0.45"
      strokeWidth="6"
    />
    <path
      d="M 282 176 L 652 176 L 788 312 L 788 802 Q 788 848 742 848 L 282 848 Q 236 848 236 802 L 236 222 Q 236 176 282 176 Z"
      fill="#F8FAFC"
    />
    <path
      d="M 652 176 L 788 312 L 670 312 Q 652 312 652 294 Z"
      fill="#4F46E5"
    />
    <g transform="translate(306, 326) scale(1.10)">
      <path
        fillRule="evenodd"
        fill="#0F172A"
        d="M 0 0 L 96 0 L 154 54 L 154 106 L 96 160 L 0 160 Z M 38 36 L 38 124 L 84 124 L 116 94 L 116 66 L 84 36 Z"
      />
      <path
        fill="#4F46E5"
        d="M 180 0 L 222 0 L 278 82 L 334 0 L 376 0 L 376 160 L 336 160 L 336 62 L 278 144 L 220 62 L 220 160 L 180 160 Z"
      />
      <path fill="#6366F1" d="M 180 0 L 222 0 L 278 82 L 254 110 L 180 0 Z" />
    </g>
    <rect x="306" y="544" width="248" height="16" rx="8" fill="#CBD5E1" />
    <rect x="306" y="578" width="168" height="16" rx="8" fill="#E2E8F0" />
    <rect x="196" y="644" width="632" height="128" rx="28" fill="#4F46E5" />
    <g transform="translate(402,672) scale(1.15)" fill="#FFFFFF">
      <path
        fillRule="evenodd"
        d="M 0 0 L 34 0 C 48 0 54 8 54 21 C 54 34 48 42 34 42 L 15 42 L 15 64 L 0 64 Z M 15 12 L 15 30 L 31 30 C 37 30 40 27 40 21 C 40 15 37 12 31 12 Z"
      />
      <path
        fillRule="evenodd"
        d="M 70 0 L 100 0 C 119 0 130 12 130 32 C 130 52 119 64 100 64 L 70 64 Z M 85 13 L 85 51 L 99 51 C 110 51 115 44 115 32 C 115 20 110 13 99 13 Z"
      />
      <path d="M 146 0 L 192 0 L 192 13 L 161 13 L 161 26 L 187 26 L 187 38 L 161 38 L 161 64 L 146 64 Z" />
    </g>
  </svg>
);
