import React, { useEffect, useMemo, useState } from 'react';

const PAGE_AVATAR_GRADIENTS = [
  'from-blue-600 to-indigo-600',
  'from-emerald-500 to-teal-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-pink-600',
  'from-violet-600 to-purple-600',
  'from-cyan-500 to-sky-600',
  'from-fuchsia-500 to-rose-600',
  'from-lime-600 to-emerald-600',
  'from-indigo-500 to-blue-700',
  'from-orange-500 to-red-600',
];

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function getPageInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s._\-|]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  const clean = name.replace(/[^a-zA-Z0-9]/g, '');
  return (clean.slice(0, 2) || name.slice(0, 2) || 'FB').toUpperCase();
}

interface PageAvatarProps {
  pageName: string;
  metaPageId?: string;
  imageUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
};

export const PageAvatar: React.FC<PageAvatarProps> = ({
  pageName,
  metaPageId,
  imageUrl,
  size = 'sm',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [imageUrl]);

  const gradientCls = useMemo(() => {
    const seed = metaPageId && metaPageId !== 'unassigned' ? metaPageId : pageName || 'page';
    return PAGE_AVATAR_GRADIENTS[hashSeed(seed) % PAGE_AVATAR_GRADIENTS.length];
  }, [metaPageId, pageName]);

  const initials = useMemo(() => getPageInitials(pageName || 'FB'), [pageName]);
  const sizeCls = SIZE_CLASSES[size];

  if (imageUrl && !imgError) {
    return (
      <img
        src={imageUrl}
        alt={pageName}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${sizeCls} rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={pageName}
      className={`flex ${sizeCls} items-center justify-center rounded-full bg-gradient-to-br ${gradientCls} font-bold text-white shadow-xs shrink-0 select-none ${className}`}
    >
      {initials}
    </div>
  );
};
