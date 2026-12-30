import type { Subject } from './describeSelection.ts';
import { safeUrl } from './format.ts';

interface SelectedProps {
  subject: Subject;
  canAnswer: boolean;
  onAnswer: () => void;
  onDetails: () => void;
  onHide: () => void;
}

function Actions({ subject, canAnswer, onAnswer, onHide }: SelectedProps) {
  const threadUrl = safeUrl(subject.thread?.url);
  return (
    <div className="actions">
      {canAnswer && <button className="answer-button" onClick={onAnswer}>Answer</button>}
      {threadUrl && <a className="button solid" href={threadUrl} target="_blank" rel="noreferrer">{canAnswer ? 'Thread' : 'Open thread'}</a>}
      {subject.link && (
        <a className="button outline" href={subject.link.url} target="_blank" rel="noreferrer">{canAnswer ? 'Issue' : subject.link.label}</a>
      )}
      {subject.thread && <button className="button" onClick={onHide}>Hide thread</button>}
    </div>
  );
}

/** The chosen thing, at the bottom of the side menu. */
export function SelectedBox(props: SelectedProps) {
  const { subject } = props;
  return (
    <div className="selected">
      <div className="selected-head"><span>SELECTED</span><button className="text-button" onClick={props.onDetails}>Details</button></div>
      <div className="name">{subject.title}</div>
      <div className="why">{subject.why}</div>
      {subject.progress && (
        <div className="progress"><span className="bar"><span style={{ width: `${subject.progress.percent}%` }} /></span><span>{subject.progress.text}</span></div>
      )}
      {subject.note.text && <div className={`note ${subject.note.tone}`}>{subject.note.text}</div>}
      <Actions {...props} />
    </div>
  );
}

/** The same, along the bottom when the side menu is hidden. */
export function SelectedBar(props: SelectedProps) {
  const { subject } = props;
  return (
    <div className="selected-bar">
      <div className="grow">
        <span className="name clip">{subject.title}</span>
        <span className="small clip">{subject.why} <b className={`note ${subject.note.tone}`}>{subject.note.text}</b></span>
      </div>
      <button className="text-button" onClick={props.onDetails}>Details</button>
      <Actions {...props} />
    </div>
  );
}
