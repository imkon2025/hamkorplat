import { useState } from 'react';

interface HamkorLogoProps {
  /**
   * 'auto' switches between the blue logo in light mode and the white logo in dark mode.
   * 'blue' forces the royal-blue transparent logo (for light surfaces).
   * 'white' forces the crisp white transparent logo (for dark or royal-blue surfaces).
   */
  variant?: 'auto' | 'blue' | 'white';
  className?: string;
  alt?: string;
}

const LOGO_BLUE_SRC = '/assets/aistudio/IMG_9907_6c48576e.PNG';
const LOGO_WHITE_SRC = '/assets/aistudio/IMG_9908_e8a447d5.PNG';

function CroppedLogoLayer({
  src,
  alt,
  className,
  onError,
}: {
  src: string;
  alt: string;
  className: string;
  onError: () => void;
}) {
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={onError}
      draggable={false}
      className={`absolute top-0 left-0 w-[125.8%] h-auto max-w-none select-none pointer-events-none -translate-x-[10.9375%] -translate-y-[37.6953%] ${className}`}
    />
  );
}

export function HamkorLogo({
  variant = 'auto',
  className = 'h-9',
  alt = 'HAMKOR',
}: HamkorLogoProps) {
  const [imgError, setImgError] = useState(false);

  if (imgError) {
    return (
      <span
        className={`inline-flex items-center font-bold tracking-tight select-none ${
          variant === 'white'
            ? 'text-white'
            : 'text-[#0943FF] dark:text-white'
        } ${className}`}
      >
        HAMKOR
      </span>
    );
  }

  return (
    <span
      className={`relative inline-block overflow-hidden aspect-[814/284] shrink-0 align-middle ${className}`}
      role="img"
      aria-label={alt}
    >
      {variant === 'blue' && (
        <CroppedLogoLayer
          src={LOGO_BLUE_SRC}
          alt={alt}
          className="block"
          onError={() => setImgError(true)}
        />
      )}
      {variant === 'white' && (
        <CroppedLogoLayer
          src={LOGO_WHITE_SRC}
          alt={alt}
          className="block"
          onError={() => setImgError(true)}
        />
      )}
      {variant === 'auto' && (
        <>
          <CroppedLogoLayer
            src={LOGO_BLUE_SRC}
            alt={alt}
            className="block dark:hidden"
            onError={() => setImgError(true)}
          />
          <CroppedLogoLayer
            src={LOGO_WHITE_SRC}
            alt=""
            className="hidden dark:block"
            onError={() => setImgError(true)}
          />
        </>
      )}
    </span>
  );
}

export function HamkorEmblem({
  className = 'w-12 h-12 rounded-xl',
  alt = 'HAMKOR',
}: {
  className?: string;
  alt?: string;
}) {
  const [imgError, setImgError] = useState(false);

  if (imgError) {
    return (
      <div
        className={`bg-[#0132AB] text-white flex items-center justify-center font-bold ${className}`}
      >
        H
      </div>
    );
  }

  return (
    <img
      src="/assets/aistudio/IMG_0182_d15bc0d1.PNG"
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={`object-cover shrink-0 select-none ${className}`}
    />
  );
}
