CREATE TABLE bases (
  name text PRIMARY KEY
);

INSERT INTO bases (name)
VALUES ('Rio Verde'), ('Ribas do Rio Pardo')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  login text NOT NULL UNIQUE,
  cpf text UNIQUE,
  email text UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('ADMIN', 'MOTORISTA')),
  active boolean NOT NULL DEFAULT true,
  base text NOT NULL REFERENCES bases(name),
  default_plate text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE trucks (
  plate text PRIMARY KEY,
  model text NOT NULL,
  year integer NOT NULL CHECK (year BETWEEN 1990 AND 2100),
  base text NOT NULL REFERENCES bases(name),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD CONSTRAINT users_default_plate_fk
  FOREIGN KEY (default_plate) REFERENCES trucks(plate) ON DELETE SET NULL;

CREATE TABLE silos (
  id uuid PRIMARY KEY,
  base text NOT NULL UNIQUE REFERENCES bases(name),
  name text NOT NULL,
  capacity numeric(12, 2) NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  volume numeric(12, 2) NOT NULL DEFAULT 0 CHECK (volume >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (capacity = 0 OR volume <= capacity)
);

INSERT INTO silos (id, base, name)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'Rio Verde', 'Silo Rio Verde'),
  ('00000000-0000-4000-8000-000000000002', 'Ribas do Rio Pardo', 'Silo Ribas do Rio Pardo');

CREATE TABLE sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE invoices (
  id uuid PRIMARY KEY,
  number text NOT NULL,
  issue_date date NOT NULL,
  base text NOT NULL REFERENCES bases(name),
  product text NOT NULL,
  weight numeric(12, 2) NOT NULL CHECK (weight > 0),
  truck_plate text NOT NULL REFERENCES trucks(plate),
  driver_id uuid NOT NULL REFERENCES users(id),
  observations text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'IN_TRANSIT'
    CHECK (status IN ('IN_TRANSIT', 'UNLOADED', 'CANCELLED')),
  created_by uuid NOT NULL REFERENCES users(id),
  unloaded_at timestamptz,
  confirmed_by uuid REFERENCES users(id),
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (number, base)
);

CREATE INDEX invoices_driver_date_idx ON invoices (driver_id, issue_date DESC);
CREATE INDEX invoices_base_date_idx ON invoices (base, issue_date DESC);

CREATE TABLE maintenance_records (
  id uuid PRIMARY KEY,
  truck_plate text NOT NULL REFERENCES trucks(plate),
  driver_id uuid NOT NULL REFERENCES users(id),
  service_date date NOT NULL,
  odometer integer NOT NULL CHECK (odometer >= 0),
  base text NOT NULL REFERENCES bases(name),
  service_type text NOT NULL,
  items text[] NOT NULL,
  status text NOT NULL CHECK (status IN (
    'Concluída',
    'Em andamento',
    'Atenção / manutenção pendente'
  )),
  observations text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX maintenance_driver_date_idx
  ON maintenance_records (driver_id, service_date DESC);

CREATE TABLE silo_movements (
  id uuid PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  base text NOT NULL REFERENCES bases(name),
  type text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  invoice_number text,
  truck_plate text REFERENCES trucks(plate) ON DELETE SET NULL,
  delta numeric(12, 2) NOT NULL,
  before_volume numeric(12, 2) NOT NULL,
  after_volume numeric(12, 2) NOT NULL,
  observations text NOT NULL DEFAULT ''
);

CREATE INDEX silo_movements_base_date_idx
  ON silo_movements (base, occurred_at DESC);
