// Live region for save results and status (DESIGN_SPEC §5: aria-live only for
// save results/status). The region stays mounted so screen readers announce
// each new message; it is empty when there is nothing to say.

export type StatusTone = 'success' | 'info' | 'warning';

interface StatusBannerProps { message: string | null; tone?: StatusTone }

export function StatusBanner({ message, tone = 'success' }: StatusBannerProps) {
  return (
    <div role="status" className="status-region">
      {message === null ? null : <p className={`banner banner-${tone}`}>{message}</p>}
    </div>
  );
}
