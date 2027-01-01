import { useState } from 'react';
import { api } from '../api';
import { ErrorMessage, formValues } from '../components';

export function SignIn({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [error, setError] = useState('');
  return (
    <main className="narrow">
      <h1>UAT Manager</h1>
      <p>{setup ? 'Create the first administrator account.' : 'Sign in to continue.'}</p>
      <ErrorMessage text={error} />
      <form
        className="card"
        onSubmit={(e) => {
          const values = formValues(e);
          setError('');
          api(setup ? '/setup' : '/login', 'POST', values)
            .then(onDone)
            .catch((err: Error) => setError(err.message));
        }}
      >
        {setup && (
          <label>
            Your name
            <input name="displayName" required maxLength={200} />
          </label>
        )}
        <label>
          User name
          <input name="username" required pattern="\S+" autoComplete="username" />
        </label>
        <label>
          {setup ? 'Password (at least 10 characters)' : 'Password'}
          <input
            name="password"
            type="password"
            required
            minLength={setup ? 10 : undefined}
            autoComplete={setup ? 'new-password' : 'current-password'}
          />
        </label>
        <button type="submit">{setup ? 'Create account' : 'Sign in'}</button>
      </form>
    </main>
  );
}
