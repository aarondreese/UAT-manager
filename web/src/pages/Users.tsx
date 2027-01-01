import { api, type User } from '../api';
import { ErrorMessage, formValues } from '../components';
import { useResource } from '../hooks';

export function Users({ me }: { me: User }) {
  const { data, error, run } = useResource<User[]>('/users');
  return (
    <>
      <h1>Users</h1>
      <ErrorMessage text={error} />
      <ul className="items">
        {data?.map((user) => (
          <li key={user.id}>
            <strong>{user.displayName}</strong>
            <span className="muted">{user.username}</span>
            <span className="row end">
              <button
                type="button"
                disabled={user.id === me.id}
                onClick={() => run(() => api(`/users/${user.id}`, 'PATCH', { active: !user.active }))}
              >
                {user.active ? 'Disable' : 'Enable'}
              </button>
            </span>
          </li>
        ))}
      </ul>
      <h2>Add a user</h2>
      <form
        className="card"
        onSubmit={async (e) => {
          const form = e.currentTarget;
          const values = formValues(e);
          if (await run(() => api('/users', 'POST', values))) form.reset();
        }}
      >
        <label>
          Name
          <input name="displayName" required maxLength={200} />
        </label>
        <label>
          User name
          <input name="username" required pattern="\S+" maxLength={100} autoComplete="off" />
        </label>
        <label>
          Password (at least 10 characters)
          <input name="password" type="password" required minLength={10} autoComplete="new-password" />
        </label>
        <button type="submit">Add user</button>
      </form>
    </>
  );
}
