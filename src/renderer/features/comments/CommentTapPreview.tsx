import { useTranslation } from 'react-i18next';
import { HoverCardShell } from '../../components/ui/HoverCard';
import { extractTextFromCommentBody } from '../../domain/comment';
import { useDataStore } from '../../store/data-store';

export interface CommentTapAnchor {
  ids: readonly string[];
  anchor: HTMLElement;
}

export function CommentTapPreview({ selection, onLocate, onDismiss }: {
  selection: CommentTapAnchor;
  onLocate: (id: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const comments = useDataStore((state) => state.comments).filter((comment) => selection.ids.includes(comment.id));
  if (!comments.length) return null;
  const locate = t('reviewPanel.jumpToText');
  return (
    <HoverCardShell
      anchor={selection.anchor}
      placement="bottom-start"
      className="comment-tap-preview"
      label={t('reviewPanel.comment')}
      maxHeight={360}
      onDismiss={onDismiss}
      actions={[{
        key: 'locate',
        actions: comments.map((comment, index) => ({
          key: comment.id,
          label: comments.length === 1 ? locate : `${index + 1}. ${locate}`,
          icon: { brush: 'arrow-back' },
          onSelect: () => onLocate(comment.id),
        })),
      }]}
    >
      {comments.map((comment, index) => (
        <div className="hover-card__quote" key={comment.id}>
          {comments.length > 1 && `${index + 1}. `}
          {extractTextFromCommentBody(comment.bodyJson) || t('commentRail.card.emptyComment')}
        </div>
      ))}
    </HoverCardShell>
  );
}
