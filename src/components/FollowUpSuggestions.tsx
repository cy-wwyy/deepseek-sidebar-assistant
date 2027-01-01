import { MAX_FOLLOW_UP_QUESTIONS } from '../core/suggestions';
import { useSidebarStore } from '../ui/store';
import { IconSparkle } from './icons';

const EMPTY_FOLLOW_UPS: string[] = [];

/** 输入框上方的推荐追问：模型回复后展示，点击立即发送。 */
export function FollowUpSuggestions() {
  const followUps = useSidebarStore((state) => state.followUps);
  const enabled = useSidebarStore(
    (state) => state.settings?.followUpSuggestions !== false
  );
  const streaming = useSidebarStore((state) => state.streaming);
  const sendFollowUp = useSidebarStore((state) => state.sendFollowUp);
  const items = followUps.length > 0 ? followUps : EMPTY_FOLLOW_UPS;
  if (!enabled || items.length === 0) return null;
  return (
    <div className="ds-follow-ups" aria-label="推荐追问">
      {items.slice(0, MAX_FOLLOW_UP_QUESTIONS).map((question, index) => (
        <button
          key={`${index}-${question}`}
          type="button"
          className="ds-follow-up"
          title={question}
          disabled={streaming}
          onClick={() => void sendFollowUp(question)}
        >
          <span className="ds-follow-up-mark" aria-hidden="true">
            <IconSparkle size={12} />
          </span>
          <span className="ds-follow-up-text">{question}</span>
        </button>
      ))}
    </div>
  );
}
