CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE IF NOT EXISTS users(
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN('patient','nurse','admin')),
  gender TEXT, locality TEXT, skills TEXT[] NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS visits(
  id SERIAL PRIMARY KEY, patient_id INT NOT NULL REFERENCES users, nurse_id INT NOT NULL REFERENCES users,
  service TEXT NOT NULL, locality TEXT NOT NULL, starts_at TIMESTAMPTZ NOT NULL, ends_at TIMESTAMPTZ NOT NULL,
  eta_min INT NOT NULL, status TEXT NOT NULL DEFAULT 'ASSIGNED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), arrived_at TIMESTAMPTZ,
  -- the database itself refuses two overlapping visits for one nurse
  EXCLUDE USING gist (nurse_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status <> 'CANCELLED'));
ALTER TABLE visits ADD COLUMN IF NOT EXISTS female_only BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS rating INT CHECK (rating BETWEEN 1 AND 5);
ALTER TABLE visits ADD COLUMN IF NOT EXISTS rating_comment TEXT;
