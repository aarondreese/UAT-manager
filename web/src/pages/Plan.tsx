import { api } from '../api';
import { Details, ErrorMessage, formValues, MoveButtons } from '../components';
import { useResource } from '../hooks';

interface Test {
  id: number;
  identifier: string;
  title: string;
  setupCriteria: string;
  instructions: string;
  passCriteria: string;
  failCriteria: string;
}

interface PlanData {
  name: string;
  description: string;
  tests: Test[];
}

const fields = [
  ['setupCriteria', 'Set-up criteria'],
  ['instructions', 'Instructions'],
  ['passCriteria', 'What counts as a pass'],
  ['failCriteria', 'What causes a failure'],
] as const;

function TestFields({ test }: { test?: Test }) {
  return (
    <>
      <label>
        Identifier
        <input name="identifier" defaultValue={test?.identifier} placeholder="Leave blank to number it" maxLength={50} />
      </label>
      <label>
        Title
        <input name="title" defaultValue={test?.title} required maxLength={200} />
      </label>
      {fields.map(([key, label]) => (
        <label key={key}>
          {label}
          <textarea name={key} defaultValue={test?.[key]} />
        </label>
      ))}
    </>
  );
}

export function Plan({ id, canEdit }: { id: number; canEdit: boolean }) {
  const { data, error, run } = useResource<PlanData>(`/plans/${id}`);
  if (!data) return <ErrorMessage text={error} />;
  const ids = data.tests.map((t) => t.id);

  return (
    <>
      <p className="muted">Test plan</p>
      <Details
        name={data.name}
        description={data.description}
        canEdit={canEdit}
        onSave={(values) => run(() => api(`/plans/${id}`, 'PATCH', values))}
        onDelete={() => run(() => api(`/plans/${id}`, 'DELETE').then(() => (location.hash = '#/plans')))}
      />
      <ErrorMessage text={error} />
      <h2>Tests</h2>
      {data.tests.map((test, index) => (
        <details key={test.id} className="card">
          <summary>
            <strong>{test.identifier}</strong> {test.title}
          </summary>
          {canEdit ? (
            <form
              onSubmit={(e) => {
                const values = formValues(e);
                run(() => api(`/tests/${test.id}`, 'PUT', values));
              }}
            >
              <TestFields test={test} />
              <div className="row">
                <button type="submit">Save test</button>
                <MoveButtons ids={ids} index={index} onMove={(next) => run(() => api(`/plans/${id}/order`, 'PUT', { ids: next }))} />
                <button
                  type="button"
                  className="danger"
                  onClick={() => confirm(`Delete ${test.identifier}?`) && run(() => api(`/tests/${test.id}`, 'DELETE'))}
                >
                  Delete
                </button>
              </div>
            </form>
          ) : (
            fields.map(([key, label]) => (
              <div key={key}>
                <h3>{label}</h3>
                <p className="prose">{test[key] || '—'}</p>
              </div>
            ))
          )}
        </details>
      ))}
      {canEdit && (
        <details className="card">
          <summary>Add a test</summary>
          <form
            onSubmit={async (e) => {
              const form = e.currentTarget;
              const values = formValues(e);
              if (await run(() => api(`/plans/${id}/tests`, 'POST', values))) form.reset();
            }}
          >
            <TestFields />
            <button type="submit">Add test</button>
          </form>
        </details>
      )}
    </>
  );
}
