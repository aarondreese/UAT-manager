-- Per-install settings, such as the client's name.
CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
