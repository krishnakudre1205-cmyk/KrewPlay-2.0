import React from 'react';

interface AvatarProps {
  name: string;
  avatar?: {
    emoji: string;
    gradient: string;
  };
  size?: 'sm' | 'md' | 'lg';
  isHost?: boolean;
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  avatar,
  size = 'md',
  isHost = false,
  className = '',
}) => {
  const sizeClasses = {
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-base',
    lg: 'w-14 h-14 text-2xl',
  };

  const gradient = avatar?.gradient || 'from-indigo-600 to-violet-600';
  const emoji = avatar?.emoji || name.charAt(0).toUpperCase();

  return (
    <div className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      <div
        className={`${sizeClasses[size]} rounded-full bg-gradient-to-tr ${gradient} flex items-center justify-center font-bold text-white shadow-md border border-white/20 select-none`}
      >
        <span>{emoji}</span>
      </div>
      {isHost && (
        <span
          className="absolute -top-1 -right-1 bg-amber-500 text-black font-extrabold text-[10px] px-1 py-0.5 rounded-full border border-black shadow"
          title="Room Host"
        >
          👑
        </span>
      )}
    </div>
  );
};
