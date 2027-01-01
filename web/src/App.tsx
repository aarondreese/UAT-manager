import { useCallback, useEffect, useState } from 'react';
import { api, type User } from './api';
import { ErrorMessage } from './components';
import { Container } from './pages/Container';
import { List } from './pages/List';
import { Plan } from './pages/Plan';
import { SignIn } from './pages/SignIn';
import { Users } from './pages/Users';

const sections = { programmes: 'Programmes', suites: 'Test suites', plans: 'Test plans' } as const;
type Section = keyof typeof sections;

function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const [, page = 'programmes', id] = hash.split('/');
  return { page, id: id ? Number(id) : undefined };
}

export function App() {
  const [session, setSession] = useState<{ user: User | null; needsSetup: boolean }>();
  const [error, setError] = useState('');
  const { page, id } = useRoute();

  const refresh = useCallback(() => {
    api<{ user: User | null; needsSetup: boolean }>('/session')
      .then(setSession)
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('signed-out', refresh);
    return () => window.removeEventListener('signed-out', refresh);
  }, [refresh]);

  if (!session) return <ErrorMessage text={error} />;
  const { user } = session;
  if (!user) return <SignIn setup={session.needsSetup} onDone={refresh} />;

  const canEdit = user.role !== 'tester';
  const section: Section = page in sections ? (page as Section) : 'programmes';
  const key = `${section}/${id ?? ''}`;

  let content;
  if (page === 'users' && user.role === 'admin') content = <Users me={user} />;
  else if (!id) content = <List key={key} section={section} title={sections[section]} canEdit={canEdit} />;
  else if (section === 'plans') content = <Plan key={key} id={id} canEdit={canEdit} />;
  else content = <Container key={key} kind={section} id={id} canEdit={canEdit} />;

  return (
    <>
      <header>
        <strong>UAT Manager</strong>
        <nav>
          {Object.entries(sections).map(([path, label]) => (
            <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined}>
              {label}
            </a>
          ))}
          {user.role === 'admin' && <a href="#/users">Users</a>}
        </nav>
        <span className="muted">{user.displayName}</span>
        <button type="button" onClick={() => api('/logout', 'POST').then(refresh).catch((e: Error) => setError(e.message))}>
          Sign out
        </button>
      </header>
      <main>
        <ErrorMessage text={error} />
        {content}
      </main>
    </>
  );
}
