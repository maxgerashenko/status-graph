import { useState } from 'react';
import type { AppState } from '../../shared/types.ts';
import { age, ago } from './format.ts';
import { Icon, PATHS } from './icons.tsx';

export type View = 'graph' | 'lanes';
export type Theme = 'dark' | 'light';

interface HeaderProps {
  state: AppState | null;
  sideOpen: boolean;
  view: View;
  theme: Theme;
  checking: boolean;
  onToggleSide: () => void;
  onProject: (id: string) => void;
  onView: (view: View) => void;
  onUpdate: () => void;
  onTheme: () => void;
}

function ProjectMenu({ state, onProject }: { state: AppState | null; onProject: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="project-menu">
      <button className="project-button" aria-haspopup="true" aria-expanded={open} disabled={!state} onClick={() => setOpen(!open)}>
        <span>{state?.project.name ?? 'Project'}</span>
        <Icon path={PATHS.down} size={16} />
      </button>
      {open && state && (
        <div className="menu">
          {state.projects.map((project) => (
            <button key={project.id} className={project.id === state.project.id ? 'current' : ''}
              onClick={() => { setOpen(false); onProject(project.id); }}>{project.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Header(props: HeaderProps) {
  const checkedAt = props.state?.checkedAt ?? null;
  const checked = checkedAt ? age(checkedAt) : '';
  const checkedLong = props.checking ? 'Checking' : checkedAt ? `Checked ${ago(checkedAt)}` : 'Not checked yet';
  const themeLabel = props.theme === 'dark' ? 'Light mode' : 'Dark mode';
  const sideLabel = props.sideOpen ? 'Hide side menu' : 'Show side menu';
  return (
    <header className="header">
      <button className="icon-button" aria-label={sideLabel} title={sideLabel} aria-expanded={props.sideOpen} onClick={props.onToggleSide}>
        <Icon path={PATHS.side} size={24} />
      </button>
      <ProjectMenu state={props.state} onProject={props.onProject} />
      <div className="switch views" role="group" aria-label="View">
        {(['graph', 'lanes'] as const).map((view) => (
          <button key={view} aria-pressed={props.view === view} onClick={() => props.onView(view)}>
            <span>{view === 'graph' ? 'Graph' : 'Lanes'}</span>
          </button>
        ))}
      </div>
      <button className="update-button" aria-label={`Update. ${checkedLong}`} title={`Update. ${checkedLong}`} disabled={props.checking} onClick={props.onUpdate}>
        <Icon path={PATHS.update} className={props.checking ? 'spin' : undefined} />
        {!props.checking && checked}
      </button>
      <button className="icon-button bordered" aria-label={themeLabel} title={themeLabel} onClick={props.onTheme}>
        <Icon path={props.theme === 'dark' ? PATHS.sun : PATHS.moon} />
      </button>
    </header>
  );
}
