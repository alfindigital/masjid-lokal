export type StatusTone = 'success' | 'info' | 'warning' | 'danger';

interface StatusBannerProps {
  message: string | null;
  tone?: StatusTone;
}

export function StatusBanner({ message, tone = 'success' }: StatusBannerProps) {
  return (
    <div role="status" className="status-region">
      {message === null ? null : <p className={`banner banner-${tone}`}>{message}</p>}
    </div>
  );
}
