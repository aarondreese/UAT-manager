import { useState, type FormEvent } from 'react';

export function ErrorMessage({ text }: { text: string }) {
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;
}

export const formValues = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

/** Name and description editor at the top of a detail page. */
export function Details(props: {
  name: string;
  description: string;
  canEdit: boolean;
  onSave: (values: Record<string, string>) => void;
  onDelete: () => void;
}) {
  if (!props.canEdit) {
    return (
      <>
        <h1>{props.name}</h1>
        <p className="prose">{props.description}</p>
      </>
    );
  }
  return (
    <form className="card" onSubmit={(e) => props.onSave(formValues(e))}>
      <label>
        Name
        <input name="name" defaultValue={props.name} required maxLength={200} />
      </label>
      <label>
        Description
        <textarea name="description" defaultValue={props.description} />
      </label>
      <div className="row">
        <button type="submit">Save</button>
        <button type="button" className="danger" onClick={() => confirm(`Delete “${props.name}”?`) && props.onDelete()}>
          Delete
        </button>
      </div>
    </form>
  );
}

export function MoveButtons({ ids, index, onMove }: { ids: number[]; index: number; onMove: (ids: number[]) => void }) {
  const move = (to: number) => {
    const next = [...ids];
    [next[index], next[to]] = [next[to], next[index]];
    onMove(next);
  };
  return (
    <>
      <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(index - 1)}>
        ↑
      </button>
      <button type="button" aria-label="Move down" disabled={index === ids.length - 1} onClick={() => move(index + 1)}>
        ↓
      </button>
    </>
  );
}

export function AddPicker(props: { label: string; options: { id: number; name: string }[]; onAdd: (id: number) => void }) {
  const [value, setValue] = useState('');
  return (
    <div className="row">
      <select aria-label={props.label} value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">{props.label}…</option>
        {props.options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!value}
        onClick={() => {
          props.onAdd(Number(value));
          setValue('');
        }}
      >
        Add
      </button>
    </div>
  );
}
