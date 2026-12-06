import React, { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

interface CampaignThumbnailProps {
  src?: string | null;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', { box: string; icon: string }> = {
  sm: { box: 'h-10 w-10 rounded-lg', icon: 'h-4 w-4' },
  md: { box: 'h-12 w-12 rounded-xl', icon: 'h-5 w-5' },
  lg: { box: 'h-14 w-14 rounded-xl', icon: 'h-6 w-6' },
};

export const CampaignThumbnail: React.FC<CampaignThumbnailProps> = ({
  src,
  alt,
  size = 'sm',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const cleanSrc = typeof src === 'string' && /^https:\/\//i.test(src.trim()) ? src.trim() : '';
  const dims = SIZE_CLASSES[size];

  if (cleanSrc && !failed) {
    return (
      <div
        className={`${dims.box} shrink-0 overflow-hidden border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800 ${className}`}
      >
        <img
          src={cleanSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${dims.box} shrink-0 flex items-center justify-center border border-slate-200 dark:border-slate-700/80 bg-slate-100 dark:bg-slate-800/90 text-slate-400 dark:text-slate-500 ${className}`}
    >
      <ImageIcon className={dims.icon} />
    </div>
  );
};
