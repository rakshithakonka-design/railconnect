import { useEffect, useState } from 'react';
import { TrainFront } from 'lucide-react';

export default function ResilientImage({ src, alt, className = '', fallbackTitle = 'RailConnect' }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-blue-950 to-slate-800 text-slate-200 p-6 ${className}`}
        role="img"
        aria-label={alt}
      >
        <TrainFront className="w-10 h-10 text-teal-400 mb-3" />
        <span className="text-sm font-medium text-slate-300 text-center">{fallbackTitle}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
