import { useState, type ClipboardEvent } from 'react';
import { api } from '../api';
import { ErrorMessage, formValues } from '../components';
import { useResource } from '../hooks';
import { statusLabels } from './Runs';

interface Entity {
  type: string;
  reference: string;
  state: string;
}

interface Attempt {
  id: number;
  number: number;
  setupConfirmed: boolean;
  outcome: string | null;
  notes: string;
  entities: Entity[];
  revision: number;
  voidReason: string | null;
  updatedBy: string | null;
  screenshots: { id: number; filename: string }[];
}

interface RunTest {
  id: number;
  identifier: string;
  title: string;
  setupCriteria: string;
  instructions: string;
  passCriteria: string;
  failCriteria: string;
  attempts: Attempt[];
}

interface RunPlanData {
  runId: number;
  runName: string;
  name: string;
  description: string;
  suitePath: string;
  status: keyof typeof statusLabels;
  abandonReason: string | null;
  closedBy: string | null;
  tests: RunTest[];
}

type Change = (change: () => Promise<unknown>) => Promise<boolean>;

const outcomes: Record<string, string> = {
  passed: 'Passed',
  passed_with_observations: 'Passed with observations',
  failed: 'Failed',
  blocked: 'Blocked',
};

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });

function Screenshots({ attempt }: { attempt: Attempt }) {
  return (
    <div className="shots">
      {attempt.screenshots.map((s) => (
        <figure key={s.id}>
          <a href={`/api/screenshots/${s.id}`} target="_blank" rel="noreferrer">
            <img src={`/api/screenshots/${s.id}`} alt={s.filename} />
          </a>
        </figure>
      ))}
    </div>
  );
}

function AttemptForm({ attempt, run }: { attempt: Attempt; run: Change }) {
  const [entities, setEntities] = useState<Entity[]>(attempt.entities);

  const edit = (index: number, key: keyof Entity, value: string) =>
    setEntities(entities.map((e, i) => (i === index ? { ...e, [key]: value } : e)));

  const upload = (files: File[]) =>
    run(async () => {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) throw new Error('Images must be 5 MB or smaller');
        await api(`/attempts/${attempt.id}/screenshots`, 'POST', {
          filename: file.name.slice(-200),
          data: await toBase64(file),
        });
      }
    });

  const paste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files];
    if (!files.length) return;
    event.preventDefault();
    upload(files);
  };

  return (
    <form
      onPaste={paste}
      onSubmit={(e) => {
        const values = formValues(e);
        run(() =>
          api(`/attempts/${attempt.id}`, 'PUT', {
            revision: attempt.revision,
            setupConfirmed: values.setupConfirmed === 'on',
            outcome: values.outcome || null,
            notes: values.notes,
            entities: entities.filter((x) => x.type || x.reference || x.state),
          }),
        );
      }}
    >
      <label className="check">
        <input type="checkbox" name="setupConfirmed" defaultChecked={attempt.setupConfirmed} />
        The set-up is in place
      </label>
      <h3>Entities used</h3>
      {entities.map((entity, index) => (
        <div className="row" key={index}>
          {(['type', 'reference', 'state'] as const).map((key) => (
            <input
              key={key}
              aria-label={`Entity ${index + 1} ${key}`}
              placeholder={{ type: 'Type, e.g. Customer', reference: 'Which one', state: 'State at test time' }[key]}
              value={entity[key]}
              maxLength={500}
              onChange={(e) => edit(index, key, e.target.value)}
            />
          ))}
          <button type="button" aria-label="Remove entity" onClick={() => setEntities(entities.filter((_, i) => i !== index))}>
            ×
          </button>
        </div>
      ))}
      <button type="button" onClick={() => setEntities([...entities, { type: '', reference: '', state: '' }])}>
        Add entity
      </button>
      <label>
        Notes and observations
        <textarea name="notes" defaultValue={attempt.notes} maxLength={20000} />
      </label>
      <label>
        Outcome
        <select name="outcome" defaultValue={attempt.outcome ?? ''}>
          <option value="">Not recorded</option>
          {Object.entries(outcomes).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Screenshots (choose files, or paste while typing here)
        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          onChange={(e) => {
            upload([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </label>
      <Screenshots attempt={attempt} />
      {attempt.screenshots.map((s) => (
        <div className="row" key={s.id}>
          <span className="muted">{s.filename}</span>
          <button
            type="button"
            onClick={() => confirm(`Remove ${s.filename}?`) && run(() => api(`/screenshots/${s.id}`, 'DELETE'))}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="row">
        <button type="submit">Save result</button>
        <button
          type="button"
          onClick={() => {
            const reason = prompt('Why does this test need resetting? This attempt is kept.');
            if (reason?.trim()) run(() => api(`/attempts/${attempt.id}/reset`, 'POST', { reason }));
          }}
        >
          Reset and try again
        </button>
      </div>
    </form>
  );
}

function AttemptSummary({ attempt }: { attempt: Attempt }) {
  return (
    <>
      <p>
        <strong>{attempt.outcome ? outcomes[attempt.outcome] : 'No outcome'}</strong>
        {attempt.updatedBy && <span className="muted"> {attempt.updatedBy}</span>}
      </p>
      {attempt.entities.map((e, i) => (
        <div key={i}>
          {e.type}: {e.reference} <span className="muted">{e.state}</span>
        </div>
      ))}
      <p className="prose">{attempt.notes}</p>
      <Screenshots attempt={attempt} />
    </>
  );
}

const criteria = [
  ['setupCriteria', 'Set-up criteria'],
  ['instructions', 'Instructions'],
  ['passCriteria', 'What counts as a pass'],
  ['failCriteria', 'What causes a failure'],
] as const;

export function RunPlan({ id }: { id: number }) {
  const { data, error, run } = useResource<RunPlanData>(`/run-plans/${id}`);
  if (!data) return <ErrorMessage text={error} />;
  const open = data.status === 'open';

  return (
    <>
      <p className="muted">
        <a href={`#/runs/${data.runId}`}>{data.runName}</a> / {data.suitePath}
      </p>
      <h1>
        {data.name} <span className={`tag ${data.status}`}>{statusLabels[data.status]}</span>
      </h1>
      <p className="prose">{data.description}</p>
      {!open && (
        <p>
          {statusLabels[data.status]} by {data.closedBy}. {data.abandonReason}
        </p>
      )}
      {data.tests.map((test) => {
        const [current, ...earlier] = test.attempts;
        return (
          <details key={test.id} className="card">
            <summary>
              <strong>{test.identifier}</strong> {test.title}{' '}
              <span className="tag">{current.outcome ? outcomes[current.outcome] : 'To do'}</span>
              {earlier.length > 0 && <span className="muted"> attempt {current.number}</span>}
            </summary>
            {criteria.map(([key, label]) => (
              <div key={key}>
                <h3>{label}</h3>
                <p className="prose">{test[key] || '—'}</p>
              </div>
            ))}
            <ErrorMessage text={error} />
            {open ? (
              <AttemptForm key={`${current.id}-${current.revision}`} attempt={current} run={run} />
            ) : (
              <AttemptSummary attempt={current} />
            )}
            {earlier.map((attempt) => (
              <details key={attempt.id} className="card">
                <summary>
                  Attempt {attempt.number}, reset: {attempt.voidReason}
                </summary>
                <AttemptSummary attempt={attempt} />
              </details>
            ))}
          </details>
        );
      })}
      <ErrorMessage text={error} />
      {open ? (
        <>
          <button type="button" onClick={() => confirm('Sign off this plan?') && run(() => api(`/run-plans/${id}/sign-off`, 'POST', {}))}>
            Sign off plan
          </button>
          <details className="card">
            <summary className="danger">Abandon with fatal error</summary>
            <form
              onSubmit={(e) => {
                const values = formValues(e);
                if (confirm('Abandon the selected work?')) run(() => api(`/run-plans/${id}/abandon`, 'POST', values));
              }}
            >
              <label>
                What went wrong
                <textarea name="reason" required maxLength={2000} />
              </label>
              <label>
                Abandon
                <select name="scope">
                  <option value="plan">This plan only</option>
                  <option value="suite">Every open plan in this suite</option>
                  <option value="run">Every open plan in the run</option>
                </select>
              </label>
              <button type="submit">Abandon</button>
            </form>
          </details>
        </>
      ) : (
        <button type="button" onClick={() => run(() => api(`/run-plans/${id}/reopen`, 'POST', {}))}>
          Reopen plan
        </button>
      )}
    </>
  );
}
