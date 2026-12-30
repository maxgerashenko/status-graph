import { useEffect, useState } from 'react';
import type { AppState, Question, TaskDetails, Thread } from '../../shared/types.ts';
import { AnswerOptions, isLater } from './AnswerPopup.tsx';
import { fetchDetails, LoginNeeded, postThreadLink } from './api.ts';
import { findTask, type Subject } from './describeSelection.ts';
import { age, safeUrl, shortDate } from './format.ts';
import { Icon, PATHS } from './icons.tsx';
import type { Selection } from './props.ts';

interface DetailsProps {
  open: boolean;
  state: AppState;
  subject: Subject;
  /** False while an answer to its question is already on the way. */
  canAnswer: boolean;
  onClose: () => void;
  onHide: () => void;
  onChoose: (question: Question, optionLabel: string) => void;
  onSelect: (selection: Selection) => void;
  onLinked: () => void;
  onLoginNeeded: () => void;
}

type Loaded = { number: number; details: TaskDetails } | { number: number; failed: true } | null;

function LatestUpdates({ state, number, onLoginNeeded }: { state: AppState; number: number; onLoginNeeded: () => void }) {
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);
  const projectId = state.project.id;
  useEffect(() => {
    let wanted = true;
    fetchDetails(projectId, number).then(
      (details) => { if (wanted) setLoaded({ number, details: { number, updates: details.updates ?? [] } }); },
      (error: unknown) => {
        if (error instanceof LoginNeeded) onLoginNeeded();
        else if (wanted) setLoaded({ number, failed: true });
      },
    );
    return () => { wanted = false; };
  }, [projectId, number, state.checkedAt, attempt, onLoginNeeded]);

  const current = loaded?.number === number ? loaded : null;
  return (
    <section>
      <h3>Latest updates</h3>
      {!current && <div className="small">Loading…</div>}
      {current && 'failed' in current && (
        <div className="small">Could not load the updates. <button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button></div>
      )}
      {current && 'details' in current && (current.details.updates.length === 0
        ? <div className="small">No updates yet.</div>
        : current.details.updates.map((update, index) => (
          <div key={index} className="update">
            <span className="update-from">{update.from}</span>
            <span className="update-when">{Date.now() - Date.parse(update.at) < 86_400_000 ? age(update.at) : shortDate(update.at)}</span>
            <span className="update-text">{update.text}</span>
          </div>
        )))}
    </section>
  );
}

/** A thread that states no issue can be put under a main issue by hand. */
function ThreadLink({ state, thread, onLinked, onLoginNeeded }: { state: AppState; thread: Thread; onLinked: () => void; onLoginNeeded: () => void }) {
  const [problem, setProblem] = useState('');
  const mains = state.mainThreads.filter((main) => main.issueNumber !== null);
  const current = mains.find((main) => main.rows.some((row) => row.threadId === thread.id))?.issueNumber ?? null;
  const link = async (value: string) => {
    try {
      const result = await postThreadLink(thread.id, value ? Number(value) : null);
      setProblem(result.ok ? '' : result.problem);
      if (result.ok) onLinked();
    } catch (error) {
      if (error instanceof LoginNeeded) onLoginNeeded();
      else setProblem('Your Mac did not answer.');
    }
  };
  return (
    <section>
      <h3>Belongs to</h3>
      <select aria-label="Main task of this thread" value={current ?? ''} onChange={(event) => void link(event.target.value)}>
        <option value="">No main task</option>
        {mains.map((main) => <option key={main.id} value={main.issueNumber ?? ''}>#{main.issueNumber} {main.title}</option>)}
      </select>
      {problem && <div className="small">{problem}</div>}
    </section>
  );
}

function TaskButtons({ state, numbers, onSelect }: { state: AppState; numbers: number[]; onSelect: (selection: Selection) => void }) {
  return (
    <>
      {numbers.map((number) => (
        <button key={number} className="task-line" onClick={() => onSelect({ kind: 'task', number })}>
          <b>#{number}</b><span className="clip">{(findTask(state, number) ?? state.filter.leftOut.find((task) => task.number === number))?.title}</span>
        </button>
      ))}
    </>
  );
}

export function DetailsPanel(props: DetailsProps) {
  const { state, subject, onSelect } = props;
  const { task, thread, question } = subject;
  const threadUrl = safeUrl(thread?.url);
  const done = task?.steps.filter((step) => step.done).length ?? 0;
  return (
    <section aria-label="Details" aria-hidden={!props.open} className={`details ${props.open ? 'open' : ''}`}>
      {props.open && (
        <>
          <div className="details-head">
            <div className="grow">
              <h2>{subject.title}</h2>
              <div className="why">{subject.why}</div>
            </div>
            <button className="icon-button close" aria-label="Close details" onClick={props.onClose}><Icon path={PATHS.close} /></button>
          </div>
          <div className="details-body">
            <section>
              <h3>What to do next</h3>
              <div className="next">{subject.next}</div>
              {question && props.canAnswer && (
                <div className="details-options">
                  <AnswerOptions question={question} onChoose={(label) => (isLater(question, label) ? props.onClose() : props.onChoose(question, label))} />
                </div>
              )}
              {task && <TaskButtons state={state} numbers={task.blockedBy} onSelect={onSelect} />}
            </section>
            {thread && thread.issueNumbers.length === 0 && <ThreadLink state={state} thread={thread} onLinked={props.onLinked} onLoginNeeded={props.onLoginNeeded} />}
            {task && <LatestUpdates state={state} number={task.number} onLoginNeeded={props.onLoginNeeded} />}
            {task && task.steps.length > 0 && (
              <section>
                <h3 className="row"><span>Steps in the issue</span><span>{done} of {task.steps.length} done</span></h3>
                {task.steps.map((step, index) => (
                  <div key={index} className={`step ${step.done ? 'done' : ''}`}><span className="box" /><span>{step.text}</span></div>
                ))}
              </section>
            )}
            {task && task.blocks.length > 0 && (
              <section><h3>Then these can go on</h3><TaskButtons state={state} numbers={task.blocks} onSelect={onSelect} /></section>
            )}
          </div>
          {(thread || subject.link) && (
            <div className="details-foot actions">
              {threadUrl && <a className="button solid" href={threadUrl} target="_blank" rel="noreferrer">Open thread</a>}
              {subject.link && <a className="button outline" href={subject.link.url} target="_blank" rel="noreferrer">{subject.link.label}</a>}
              {thread && <button className="button" onClick={props.onHide}>Hide thread</button>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
