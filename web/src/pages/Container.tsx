import { useEffect, useState } from 'react';
import { api } from '../api';
import { AddPicker, Details, ErrorMessage, formValues, MoveButtons } from '../components';
import { useResource } from '../hooks';

interface Item {
  id: number;
  type: 'plan' | 'suite';
  refId: number;
  name: string;
}

interface Version {
  version: number;
  note: string;
  publishedAt: string;
  publishedBy: string | null;
}

interface ContainerData {
  name: string;
  description: string;
  items: Item[];
  versions?: Version[];
}

type Option = { id: number; name: string };

interface Snapshot {
  name: string;
  items: ({ suite: Snapshot } | { plan: { name: string; tests: { identifier: string; title: string }[] } })[];
}

function SnapshotTree({ suite }: { suite: Snapshot }) {
  return (
    <ul>
      {suite.items.map((item, i) =>
        'suite' in item ? (
          <li key={i}>
            Suite: {item.suite.name}
            <SnapshotTree suite={item.suite} />
          </li>
        ) : (
          <li key={i}>
            Plan: {item.plan.name}
            <ul>
              {item.plan.tests.map((t) => (
                <li key={t.identifier}>
                  {t.identifier} {t.title}
                </li>
              ))}
            </ul>
          </li>
        ),
      )}
    </ul>
  );
}

function VersionRow({ suiteId, version }: { suiteId: number; version: Version }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  return (
    <details
      className="card"
      onToggle={(e) => {
        if (!e.currentTarget.open || snapshot) return;
        api<{ snapshot: Snapshot }>(`/suites/${suiteId}/versions/${version.version}`)
          .then((v) => setSnapshot(v.snapshot))
          .catch((err: Error) => setError(err.message));
      }}
    >
      <summary>
        <strong>Version {version.version}</strong> {version.note}{' '}
        <span className="muted">
          {new Date(version.publishedAt).toLocaleString()} {version.publishedBy}
        </span>
      </summary>
      <ErrorMessage text={error} />
      {snapshot && <SnapshotTree suite={snapshot} />}
    </details>
  );
}

/** A suite holds plans and suites. A programme holds suites. */
export function Container({ kind, id, canEdit }: { kind: 'suites' | 'programmes'; id: number; canEdit: boolean }) {
  const { data, error, run } = useResource<ContainerData>(`/${kind}/${id}`);
  const [suites, setSuites] = useState<Option[]>([]);
  const [plans, setPlans] = useState<Option[]>([]);
  const isSuite = kind === 'suites';
  const itemPath = isSuite ? '/suite-items' : '/programme-items';

  useEffect(() => {
    api<Option[]>('/suites').then(setSuites).catch(() => setSuites([]));
    if (isSuite) api<Option[]>('/plans').then(setPlans).catch(() => setPlans([]));
  }, [isSuite]);

  if (!data) return <ErrorMessage text={error} />;
  const ids = data.items.map((i) => i.id);
  const unused = (options: Option[], type: Item['type']) =>
    options.filter((o) => !data.items.some((i) => i.type === type && i.refId === o.id) && !(type === 'suite' && isSuite && o.id === id));
  const add = (type: Item['type'], refId: number) =>
    run(() => api(`/${kind}/${id}/items`, 'POST', isSuite ? { type, refId } : { refId }));

  return (
    <>
      <p className="muted">{isSuite ? 'Test suite' : 'Test programme'}</p>
      <Details
        name={data.name}
        description={data.description}
        canEdit={canEdit}
        onSave={(values) => run(() => api(`/${kind}/${id}`, 'PATCH', values))}
        onDelete={() => run(() => api(`/${kind}/${id}`, 'DELETE').then(() => (location.hash = `#/${kind}`)))}
      />
      <ErrorMessage text={error} />
      <h2>Contents</h2>
      <ul className="items">
        {data.items.map((item, index) => (
          <li key={item.id}>
            <span className="tag">{item.type}</span>
            <a href={`#/${item.type}s/${item.refId}`}>{item.name}</a>
            {canEdit && (
              <span className="row end">
                <MoveButtons ids={ids} index={index} onMove={(next) => run(() => api(`/${kind}/${id}/order`, 'PUT', { ids: next }))} />
                <button type="button" onClick={() => run(() => api(`${itemPath}/${item.id}`, 'DELETE'))}>
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {data.items.length === 0 && <p className="muted">Nothing added yet.</p>}
      {canEdit && (
        <>
          {isSuite && <AddPicker label="Add a test plan" options={unused(plans, 'plan')} onAdd={(ref) => add('plan', ref)} />}
          <AddPicker label="Add a suite" options={unused(suites, 'suite')} onAdd={(ref) => add('suite', ref)} />
        </>
      )}
      {data.versions && (
        <>
          <h2>Published versions</h2>
          {canEdit && (
            <form
              className="row"
              onSubmit={async (e) => {
                const form = e.currentTarget;
                const values = formValues(e);
                if (await run(() => api(`/suites/${id}/versions`, 'POST', values))) form.reset();
              }}
            >
              <input name="note" aria-label="What changed" placeholder="What changed" />
              <button type="submit">Publish new version</button>
            </form>
          )}
          {data.versions.map((v) => (
            <VersionRow key={v.version} suiteId={id} version={v} />
          ))}
        </>
      )}
    </>
  );
}
