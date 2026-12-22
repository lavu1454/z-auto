import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '../api';

export function AuthorizedLogoPreview({
  assetId,
  alt,
  className,
  fallback,
}: {
  assetId: string | null | undefined;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!assetId) {
      setUrl(null);
      setError(null);
      return;
    }
    let active = true;
    let objectUrl: string | null = null;
    setError(null);
    api
      .fetchBrandingAssetBlob(assetId)
      .then(({ blob }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (!active) return;
        setUrl(null);
        setError(err instanceof Error ? err.message : 'Logo unavailable');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);

  if (!assetId) return <>{fallback ?? null}</>;
  if (error) {
    if (fallback) return <>{fallback}</>;
    return (
      <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>Logo unavailable</span>
      </div>
    );
  }
  if (!url) {
    return <div className="w-8 h-8 bg-slate-100 rounded border border-slate-200 animate-pulse shrink-0" />;
  }
  return <img src={url} alt={alt} className={className ?? 'h-10 w-auto max-w-[140px] object-contain'} />;
}
