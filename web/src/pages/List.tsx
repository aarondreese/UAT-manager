import { api } from '../api';
import { ErrorMessage, formValues } from '../components';
import { useResource } from '../hooks';

interface Named {
  id: number;
  name: string;
  description: string;
}

export function List({ section, title, canEdit }: { section: string; title: string; canEdit: boolean }) {
  const { data, error, run } = useResource<Named[]>(`/${section}`);
  return (
    <>
      <h1>{title}</h1>
      <ErrorMessage text={error} />
      <ul className="items">
        {data?.map((item) => (
          <li key={item.id}>
            <a href={`#/${section}/${item.id}`}>{item.name}</a>
            <span className="muted">{item.description}</span>
          </li>
        ))}
      </ul>
      {data?.length === 0 && <p className="muted">Nothing here yet.</p>}
      {canEdit && (
        <form
          className="row"
          onSubmit={async (e) => {
            const form = e.currentTarget;
            const values = formValues(e);
            if (await run(() => api(`/${section}`, 'POST', values))) form.reset();
          }}
        >
          <input name="name" aria-label="Name" placeholder="Name" required maxLength={200} />
          <button type="submit">Create</button>
        </form>
      )}
    </>
  );
}
