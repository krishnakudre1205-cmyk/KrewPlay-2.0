import React from 'react';

export const Footer: React.FC = () => {
  return (
    <footer className="border-t border-slate-900 bg-slate-950/80 py-8 px-4 text-center text-xs text-slate-500 select-none">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <span className="font-bold text-slate-300">KrewPlay 2.0</span>
          <span>— Synchronized Cinema & True Adaptive Bitrate</span>
        </div>
        <div>
          <span>₹0 Infrastructure & Scalable Streaming Architecture</span>
        </div>
      </div>
    </footer>
  );
};
