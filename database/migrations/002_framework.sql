CREATE TABLE users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username text NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'author', 'tester')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_key ON users (lower(username));

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE test_plans (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE test_identifier_seq;

CREATE TABLE tests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id integer NOT NULL REFERENCES test_plans ON DELETE CASCADE,
  identifier text NOT NULL UNIQUE,
  title text NOT NULL,
  setup_criteria text NOT NULL DEFAULT '',
  instructions text NOT NULL DEFAULT '',
  pass_criteria text NOT NULL DEFAULT '',
  fail_criteria text NOT NULL DEFAULT '',
  position integer NOT NULL
);
CREATE INDEX tests_plan_idx ON tests (plan_id, position);

CREATE TABLE suites (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A suite holds plans and other suites. Both can be reused in many suites.
CREATE TABLE suite_items (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  suite_id integer NOT NULL REFERENCES suites ON DELETE CASCADE,
  child_suite_id integer REFERENCES suites ON DELETE RESTRICT,
  plan_id integer REFERENCES test_plans ON DELETE RESTRICT,
  position integer NOT NULL,
  CHECK (num_nonnulls(child_suite_id, plan_id) = 1),
  UNIQUE (suite_id, child_suite_id),
  UNIQUE (suite_id, plan_id)
);

-- A published, unchanging copy of a suite and everything inside it.
CREATE TABLE suite_versions (
  suite_id integer NOT NULL REFERENCES suites ON DELETE CASCADE,
  version integer NOT NULL,
  note text NOT NULL DEFAULT '',
  snapshot jsonb NOT NULL,
  published_by integer REFERENCES users ON DELETE SET NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (suite_id, version)
);

CREATE TABLE programmes (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE programme_suites (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  programme_id integer NOT NULL REFERENCES programmes ON DELETE CASCADE,
  suite_id integer NOT NULL REFERENCES suites ON DELETE RESTRICT,
  position integer NOT NULL,
  UNIQUE (programme_id, suite_id)
);
