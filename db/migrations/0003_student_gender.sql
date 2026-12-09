ALTER TABLE students ADD COLUMN gender TEXT NOT NULL DEFAULT 'unspecified'
  CHECK (gender IN ('unspecified', 'male', 'female'));
