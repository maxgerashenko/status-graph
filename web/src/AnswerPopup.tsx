import type { Question, Thread } from '../../shared/types.ts';
import { answerTarget } from './useAnswers.ts';
import { safeUrl } from './format.ts';
import { Icon, PATHS } from './icons.tsx';

/** A question the server can answer, or a thread's own question that only the thread can take. */
export type Ask = { kind: 'question'; question: Question } | { kind: 'thread'; thread: Thread };

interface AnswerPopupProps {
  ask: Ask;
  onChoose: (question: Question, optionLabel: string) => void;
  onClose: () => void;
}

/** "Not yet" on a merge question means: send nothing. */
export function isLater(question: Question, label: string): boolean {
  return question.kind === 'merge' && label.toLowerCase() === 'not yet';
}

export function AnswerOptions({ question, onChoose }: { question: Question; onChoose: (label: string) => void }) {
  const options = [...question.options].sort((a, b) => Number(b.recommended) - Number(a.recommended));
  return (
    <>
      {options.map((option) => (
        <button key={option.label} className={`option ${option.recommended ? 'recommended' : ''}`} onClick={() => onChoose(option.label)}>
          <span>{option.label}</span>
          {option.recommended && <span className="mark">Recommended</span>}
        </button>
      ))}
    </>
  );
}

export function AnswerPopup({ ask, onChoose, onClose }: AnswerPopupProps) {
  const title = ask.kind === 'question' ? ask.question.question : ask.thread.lastText ?? 'This thread asks you something.';
  const from = ask.kind === 'question' ? `From ${answerTarget(ask.question)}` : `From thread ${ask.thread.title}`;
  const otherUrl = safeUrl(ask.kind === 'question' ? ask.question.url : ask.thread.url);
  return (
    <div className="popup-layer">
      <button className="shade" aria-label="Close" onClick={onClose} />
      <div className="popup" role="dialog" aria-label={title}>
        <div className="row">
          <span className="from clip">{from}</span>
          <button className="popup-close" aria-label="Close" onClick={onClose}><Icon path={PATHS.close} size={18} /></button>
        </div>
        <div className="question">{title}</div>
        {ask.kind === 'question' && (
          <>
            <AnswerOptions question={ask.question} onChoose={(label) => (isLater(ask.question, label) ? onClose() : onChoose(ask.question, label))} />
            <div className="small">One tap sends your answer. You have 5 seconds to undo.</div>
            {otherUrl && <a className="other" href={otherUrl} target="_blank" rel="noreferrer">Write another answer on GitHub</a>}
          </>
        )}
        {ask.kind === 'thread' && (
          <>
            <div className="small">This can only be answered in the thread.</div>
            {otherUrl && <a className="button solid" href={otherUrl} target="_blank" rel="noreferrer">Open thread</a>}
          </>
        )}
      </div>
    </div>
  );
}
