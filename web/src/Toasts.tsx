import type { Answers, OutgoingAnswer } from './useAnswers.ts';
import { Icon, PATHS } from './icons.tsx';

function message({ stage, target, request, problem }: OutgoingAnswer): string {
  const answer = `${target}: ${request.optionLabel}`;
  if (stage === 'waiting') return `Sending in 5 seconds to ${answer}`;
  if (stage === 'sending') return `Sending to ${answer}`;
  if (stage === 'sent') return `Sent to ${answer}`;
  return `Not sent. ${problem} (${answer})`;
}

export function Toasts({ answers }: { answers: Answers }) {
  return (
    <div className="toasts">
      {answers.list.map((answer) => {
        const id = answer.request.questionId;
        return (
          <div key={id} className={`toast ${answer.stage}`} role="status">
            <span>{message(answer)}</span>
            {answer.stage === 'waiting' && <button onClick={() => answers.dismiss(id)}>Undo</button>}
            {answer.stage === 'sent' && <button onClick={() => answers.dismiss(id)}>OK</button>}
            {answer.stage === 'failed' && (
              <>
                <button onClick={() => answers.retry(id)}>Try again</button>
                <button aria-label="Dismiss" onClick={() => answers.dismiss(id)}><Icon path={PATHS.close} size={16} /></button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
