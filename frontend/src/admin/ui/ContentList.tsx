import { useId, type ReactNode } from 'react';
import { adminLoadErrorMessage } from '../loadError';
import LoadStatus from './LoadStatus';
import StatusMessage from './StatusMessage';
import { BTN_PRIMARY, H2, PANEL } from './styles';

interface ContentListProps {
  title: string;
  addLabel: string;
  onAdd: () => void;
  /** O estado de quem lê e muda a lista (`useContentEditor`). */
  editor: {
    state: { status: 'loading' | 'ready' } | { status: 'error'; error: unknown };
    success: string | null;
    pageError: string | null;
    retry: () => void;
  };
  errorTitle: string;
  children: ReactNode;
}

/** O painel de uma lista do site: o título, o botão de adicionar, os avisos, o carregamento e a lista. */
export default function ContentList({ title, addLabel, onAdd, editor, errorTitle, children }: ContentListProps) {
  const heading = useId();
  const { state, success, pageError, retry } = editor;

  return (
    <div className="adm">
      <section aria-labelledby={heading} className={PANEL}>
        <div className="adm-cfp-head">
          <h2 id={heading} className={H2}>
            {title}
          </h2>
          {state.status === 'ready' && (
            <button type="button" className={BTN_PRIMARY} onClick={onAdd}>
              {addLabel}
            </button>
          )}
        </div>

        <div className="contents">
          <StatusMessage kind="success" message={success} />
          <StatusMessage kind="error" message={pageError} />
        </div>

        {state.status === 'loading' && <LoadStatus state="loading" />}
        {state.status === 'error' && (
          <LoadStatus state="error" title={errorTitle} message={adminLoadErrorMessage(state.error)} onRetry={retry} />
        )}

        {children}
      </section>
    </div>
  );
}
