import '../../../styles/loading-status.css';
import { BrushIcon } from './BrushIcon';

/** A local waiting state. Its owner decides when data or a view is ready.
 * The brush turns independently of the label. Short waits need no visible
 * indicator. */
export function LoadingStatus({ label }: { label: string }) {
  return (
    <div className="loading-status" role="status" aria-live="polite">
      <span className="loading-status__spinner" aria-hidden="true">
        <BrushIcon name="loader" size={20} className="loading-status__brush" />
      </span>
      <span className="loading-status__label">{label}</span>
    </div>
  );
}
