-- Roles are not wanted yet: every signed-in user can do everything.
ALTER TABLE users DROP COLUMN role;
