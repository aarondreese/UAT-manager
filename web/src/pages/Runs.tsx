import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorMessage, formValues } from '../components';
import { useResource } from '../hooks';

interface RunSummary {
  id: number;
  name: string;
  createdAt: string;
  plans: number;
  closed: number;
}

interface Person {
  id: number;
  displayName: string;
}

interface RunPlanSummary {
  id: number;
  name: string;
  suitePath: string;
  status: 'open' | 'signed_off' | 'abandoned';
  abandonReason: string | null;
  tests: number;
  done: number;
  testers: Person[];
}

export const statusLabels = { open: 'Open', signed_off: 'Signed off', abandoned: 'Abandoned' } as const;

export function Runs() {
  const { data, error, run } = useResource<RunSummary[]>('/runs');
  const [programmes, setProgrammes] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => {
    api<{ id: number; name: string }[]>('/programmes').then(setProgrammes).catch(() => setProgrammes([]));
  }, []);

  return (
    <>
      <h1>Test runs</h1>
      <ErrorMessage text={error} />
      <ul className="items">
        {data?.map((item) => (
          <li key={item.id}>
            <a href={`#/runs/${item.id}`}>{item.name}</a>
            <span className="muted">
              {new Date(item.createdAt).toLocaleDateString()}, {item.closed} of {item.plans} plans closed
            </span>
          </li>
        ))}
      </ul>
      {data?.length === 0 && <p className="muted">No runs yet.</p>}
      <h2>Start a run</h2>
      <p className="muted">A run uses the latest published version of each suite in the programme.</p>
      <form
        className="row"
        onSubmit={async (e) => {
          const form = e.currentTarget;
          const values = formValues(e);
          const body = { name: values.name, programmeId: Number(values.programmeId) };
          if (await run(() => api('/runs', 'POST', body))) form.reset();
        }}
      >
        <select name="programmeId" aria-label="Programme" required>
          <option value="">Programme…</option>
          {programmes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input name="name" aria-label="Run name" placeholder="Run name" required maxLength={200} />
        <button type="submit">Start run</button>
      </form>
    </>
  );
}

export function Run({ id }: { id: number }) {
  const { data, error, run } = useResource<{ name: string; plans: RunPlanSummary[] }>(`/runs/${id}`);
  const [people, setPeople] = useState<Person[]>([]);

  useEffect(() => {
    api<Person[]>('/testers').then(setPeople).catch(() => setPeople([]));
  }, []);

  if (!data) return <ErrorMessage text={error} />;
  const open = data.plans.filter((p) => p.status === 'open').length;

  const toggle = (plan: RunPlanSummary, userId: number, assigned: boolean) => {
    const userIds = plan.testers.map((t) => t.id).filter((t) => t !== userId);
    if (assigned) userIds.push(userId);
    run(() => api(`/run-plans/${plan.id}/testers`, 'PUT', { userIds }));
  };

  return (
    <>
      <p className="muted">Test run</p>
      <h1>{data.name}</h1>
      <p>{open ? `${open} of ${data.plans.length} plans still open.` : 'All plans are closed. Ready for triage.'}</p>
      <ErrorMessage text={error} />
      {data.plans.map((plan) => (
        <div key={plan.id} className="card">
          <div className="muted">{plan.suitePath}</div>
          <div className="row">
            <a href={`#/run-plans/${plan.id}`}>{plan.name}</a>
            <span className={`tag ${plan.status}`}>{statusLabels[plan.status]}</span>
            <span className="muted">
              {plan.done} of {plan.tests} tests recorded
            </span>
          </div>
          {plan.abandonReason && <p className="prose">{plan.abandonReason}</p>}
          <details>
            <summary>Testers: {plan.testers.map((t) => t.displayName).join(', ') || 'nobody assigned'}</summary>
            {people.map((person) => (
              <label key={person.id} className="check">
                <input
                  type="checkbox"
                  checked={plan.testers.some((t) => t.id === person.id)}
                  onChange={(e) => toggle(plan, person.id, e.target.checked)}
                />
                {person.displayName}
              </label>
            ))}
          </details>
        </div>
      ))}
      <button
        type="button"
        className="danger"
        onClick={() =>
          confirm(`Delete “${data.name}”?`) && run(() => api(`/runs/${id}`, 'DELETE').then(() => (location.hash = '#/runs')))
        }
      >
        Delete run
      </button>
    </>
  );
}
