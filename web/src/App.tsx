import { useCallback, useEffect, useState } from 'react';
import { NO_MILESTONE_KEY, type AppState, type Question, type Strategy } from '../../shared/types.ts';
import { AnswerPopup, type Ask } from './AnswerPopup.tsx';
import { describeSelection, type Subject } from './describeSelection.ts';
import { DetailsPanel } from './DetailsPanel.tsx';
import { GraphView } from './GraphView.tsx';
import { Header, type Theme, type View } from './Header.tsx';
import { LanesScreen } from './LanesScreen.tsx';
import { litTasks } from './map/lit.ts';
import { LeftOutLine } from './Milestones.tsx';
import { Notices } from './Notices.tsx';
import type { Selection } from './props.ts';
import { SelectedBar, SelectedBox } from './SelectedBox.tsx';
import { SideMenu, type Tab } from './SideMenu.tsx';
import { Toasts } from './Toasts.tsx';
import { useAnswers, type Answers } from './useAnswers.ts';
import { useAppState } from './useAppState.ts';
import { useHiddenThreads } from './useHiddenThreads.ts';
import { useLeftOut } from './useLeftOut.ts';
import { useSwipe } from './useSwipe.ts';

const THEME_KEY = 'status-graph-theme';

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    document.documentElement.className = theme;
    const color = theme === 'dark' ? '#171c23' : '#ffffff';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')];
}

function strategySelection(state: AppState, strategy: Strategy): Selection | null {
  const numbers = state.picks[strategy].map((pick) => pick.number);
  if (strategy === 'parallel' && numbers.length > 1) return { kind: 'tasks', numbers };
  return numbers[0] === undefined ? null : { kind: 'task', number: numbers[0] };
}

/** An answer that is waiting or sent must not be asked for again. */
function openQuestion(subject: Subject, answers: Answers): Question | null {
  const busy = answers.list.some((answer) => answer.request.questionId === subject.question?.id && answer.stage !== 'failed');
  return busy ? null : subject.question;
}

/** What a tap on this should pop up, if anything. */
function askAbout(subject: Subject, selection: Selection, answers: Answers): Ask | null {
  const question = openQuestion(subject, answers);
  if (question) return { kind: 'question', question };
  const onThread = selection.kind === 'task' || selection.kind === 'row';
  const waitsForYou = !subject.question && subject.thread?.state === 'needs-you';
  return onThread && waitsForYou && subject.thread ? { kind: 'thread', thread: subject.thread } : null;
}

function goToLoginPage(): void {
  window.location.assign('/login');
}

export function App({ openLogin = goToLoginPage }: { openLogin?: () => void }) {
  const [loggedOut, setLoggedOut] = useState(false);
  const onLoginNeeded = useCallback(() => {
    setLoggedOut(true);
    openLogin();
  }, [openLogin]);
  const { leftOutQuery, leftOutOf, setLeftOut } = useLeftOut();
  const { hiddenQuery, hide, showAllHidden } = useHiddenThreads();
  const { state, unreachable, updating, reload, update, chooseProject } = useAppState(onLoginNeeded, leftOutQuery, hiddenQuery);
  const answers = useAnswers(useCallback(() => void reload(), [reload]), onLoginNeeded);
  const [theme, flipTheme] = useTheme();
  const [view, setView] = useState<View>('graph');
  const [sideOpen, setSideOpen] = useState(true);
  const [tab, setTab] = useState<Tab>('tasks');
  const [strategy, setStrategy] = useState<Strategy>('impact');
  /** null until the person chooses; the first pick of the strategy stands in. */
  const [chosen, setChosen] = useState<Selection | null>(null);
  const [tapped, setTapped] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const swipe = useSwipe((leftwards) => { setDetailsOpen(leftwards); setAsk(null); });

  if (loggedOut) {
    return <div className="full-page"><p>Enter your passcode again.</p><a className="button solid" href="/login">Log in</a></div>;
  }

  const leftOut = state ? leftOutOf(state.project.id) : [];
  const changeLeftOut = (next: string[]) => { if (state) setLeftOut(state.project.id, next); };
  // What was chosen may have been left out since; then the strategy's pick stands in.
  const selection = !state ? null
    : chosen && describeSelection(state, chosen).title !== 'Nothing chosen' ? chosen : strategySelection(state, strategy);
  const subject = state ? describeSelection(state, selection) : null;
  const askable = subject ? openQuestion(subject, answers) : null;

  const show = (next: Selection | null) => {
    setChosen(next);
    setTapped(null);
    setAsk(null);
  };
  const select = (next: Selection) => {
    if (!state) return;
    const key = JSON.stringify(next);
    if (next.kind === 'resource') setTab('shared');
    setChosen(next);
    setTapped(key);
    if (key === tapped && !detailsOpen) {
      setDetailsOpen(true);
      setAsk(null);
      return;
    }
    setAsk(detailsOpen ? null : askAbout(describeSelection(state, next), next, answers));
  };
  const chooseStrategy = (next: Strategy) => {
    setStrategy(next);
    if (state) show(strategySelection(state, next));
  };
  /** A tap in the details may name an issue that is left out: its milestone is included again. */
  const selectFromDetails = (next: Selection) => {
    const hidden = next.kind === 'task' ? state?.filter.leftOut.find((task) => task.number === next.number) : undefined;
    if (!hidden) return select(next);
    changeLeftOut(leftOut.filter((title) => title !== (hidden.milestone ?? NO_MILESTONE_KEY)));
    show(next);
  };
  const changeProject = (id: string) => {
    show(null);
    setDetailsOpen(false);
    chooseProject(id);
  };
  const choose = (question: Question, optionLabel: string) => {
    if (!state) return;
    answers.choose(state.project.id, question, optionLabel);
    setAsk(null);
  };

  const hideThread = () => {
    if (!subject?.thread) return;
    hide(subject.thread);
    setDetailsOpen(false);
    show(null);
  };

  const selected = subject && {
    onHide: hideThread,
    subject,
    canAnswer: askable !== null,
    onAnswer: () => { if (askable) setAsk({ kind: 'question', question: askable }); },
    onDetails: () => { setDetailsOpen(true); setAsk(null); },
  };

  return (
    <div className={`page ${theme}`} data-testid="page" {...swipe}>
      <Header state={state} sideOpen={sideOpen} view={view} theme={theme} checking={updating || (state?.checking ?? false)}
        onToggleSide={() => setSideOpen(!sideOpen)} onProject={changeProject} onView={setView} onUpdate={() => void update()} onTheme={flipTheme} />
      {state && <Notices state={state} unreachable={unreachable} />}
      {!state || !selected ? (
        <div className="full-page">
          {unreachable
            ? <><p>Your Mac does not answer. Is it awake and on the same network?</p><button className="button solid" onClick={() => void reload()}>Try again</button></>
            : <p>Loading…</p>}
        </div>
      ) : (
        <div className="columns">
          {sideOpen && (
            <aside className="side">
              <SideMenu state={state} tab={tab} strategy={strategy} selection={selection} onTab={setTab} onStrategy={chooseStrategy} onSelect={select}
                leftOut={leftOut} onLeftOut={changeLeftOut} />
              <SelectedBox {...selected} />
            </aside>
          )}
          <main>
            <LeftOutLine state={state} leftOut={leftOut} onShowAll={() => changeLeftOut([])}
              onOpen={() => { setTab('milestones'); setSideOpen(true); }} />
            <div className="main-view">
              {view === 'graph'
                ? <GraphView state={state} selection={selection} lit={litTasks(state, selection)} onSelect={select} onShowHidden={showAllHidden} />
                : <LanesScreen state={state} onSelect={select} />}
            </div>
            {!sideOpen && <SelectedBar {...selected} />}
          </main>
        </div>
      )}
      {ask && !detailsOpen && <AnswerPopup ask={ask} onChoose={choose} onClose={() => setAsk(null)} />}
      {state && subject && (
        <DetailsPanel open={detailsOpen} state={state} subject={subject} canAnswer={askable !== null} onClose={() => setDetailsOpen(false)} onHide={hideThread}
          onChoose={choose} onSelect={selectFromDetails} onLinked={() => void reload()} onLoginNeeded={onLoginNeeded} />
      )}
      <Toasts answers={answers} />
    </div>
  );
}
