import React from 'react';

interface HooraLogoProps {
  variant?: 'mark' | 'horizontal';
  size?: 'sm' | 'md';
  className?: string;
}

export const HooraLogo: React.FC<HooraLogoProps> = ({
  variant = 'mark',
  size = 'md',
  className,
}) => {
  if (variant === 'horizontal') {
    const imgHeightClass = size === 'sm' ? 'h-4' : 'h-6';
    const dividerHeightClass = size === 'sm' ? 'h-4' : 'h-5';
    const labelTextClass = size === 'sm' ? 'text-[13px]' : 'text-[15px]';

    return (
      <div
        className={`inline-flex items-center gap-2 select-none shrink-0 ${className || ''}`}
        aria-label="Hoora DA Team"
      >
        <span className="inline-flex items-center shrink-0 dark:bg-white dark:px-1.5 dark:py-0.5 dark:rounded">
          <img
            src="/assets/aistudio/full-hoora-logo_fb6c64a0.webp"
            alt="Hoora"
            className={`${imgHeightClass} w-auto object-contain block`}
          />
        </span>
        <span
          aria-hidden="true"
          className={`w-px ${dividerHeightClass} bg-slate-300 dark:bg-slate-600 shrink-0`}
        />
        <span
          className={`font-display ${labelTextClass} font-semibold tracking-tight text-[#1E4F91] dark:text-blue-400 whitespace-nowrap leading-none`}
        >
          DA Team
        </span>
      </div>
    );
  }

  return (
    <svg
      viewBox="0 0 40 40"
      className={className || 'w-8 h-8 shrink-0'}
      role="img"
      aria-label="Hoora Technologies"
    >
      <circle cx="20" cy="20" r="20" fill="#FACC15" />
      <g transform="skewX(-12) translate(4.2, 0)">
        <path
          d="M12.5 11.5h4.4v6.7h5.8v-6.7h4.4v17h-4.4v-6.7h-5.8v6.7h-4.4v-17Z"
          fill="#0F172A"
        />
      </g>
    </svg>
  );
};
