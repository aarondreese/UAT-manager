CREATE TABLE runs (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  programme_id integer REFERENCES programmes ON DELETE SET NULL,
  name text NOT NULL,
  created_by integer REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Plans and tests are copied into the run, so later template edits do not change it.
CREATE TABLE run_plans (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id integer NOT NULL REFERENCES runs ON DELETE CASCADE,
  position integer NOT NULL,
  -- Where the plan sits: suite names for people, and an "0/2/" style key for the containing suite.
  suite_path text NOT NULL,
  suite_key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'signed_off', 'abandoned')),
  closed_by integer REFERENCES users ON DELETE SET NULL,
  closed_at timestamptz,
  abandon_reason text
);
CREATE INDEX run_plans_run_idx ON run_plans (run_id, position);

CREATE TABLE run_plan_testers (
  run_plan_id integer NOT NULL REFERENCES run_plans ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (run_plan_id, user_id)
);

CREATE TABLE run_tests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_plan_id integer NOT NULL REFERENCES run_plans ON DELETE CASCADE,
  position integer NOT NULL,
  identifier text NOT NULL,
  title text NOT NULL,
  setup_criteria text NOT NULL,
  instructions text NOT NULL,
  pass_criteria text NOT NULL,
  fail_criteria text NOT NULL
);
CREATE INDEX run_tests_plan_idx ON run_tests (run_plan_id, position);

-- A reset voids the current attempt and starts another. Nothing is overwritten.
CREATE TABLE attempts (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_test_id integer NOT NULL REFERENCES run_tests ON DELETE CASCADE,
  number integer NOT NULL,
  setup_confirmed boolean NOT NULL DEFAULT false,
  outcome text CHECK (outcome IN ('passed', 'passed_with_observations', 'failed', 'blocked')),
  notes text NOT NULL DEFAULT '',
  entities jsonb NOT NULL DEFAULT '[]',
  revision integer NOT NULL DEFAULT 0,
  void_reason text,
  updated_by integer REFERENCES users ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_test_id, number)
);

CREATE TABLE screenshots (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id integer NOT NULL REFERENCES attempts ON DELETE CASCADE,
  filename text NOT NULL,
  mime_type text NOT NULL,
  data bytea NOT NULL,
  uploaded_by integer REFERENCES users ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX screenshots_attempt_idx ON screenshots (attempt_id);
