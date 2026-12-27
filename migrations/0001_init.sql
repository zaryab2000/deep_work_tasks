-- One row per task, project, section and so on. f holds the fields, t the time each field was last edited.
CREATE TABLE records (
  c TEXT NOT NULL,
  id TEXT NOT NULL,
  f TEXT NOT NULL,
  t TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (c, id)
);
CREATE INDEX records_seq ON records (seq);

-- version guards against two writers at once; server_id tells a device it is talking to a new database.
CREATE TABLE meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  writer TEXT NOT NULL,
  server_id TEXT NOT NULL
);
INSERT INTO meta (id, version, writer, server_id) VALUES (1, 0, '', lower(hex(randomblob(12))));

CREATE TABLE login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX login_attempts_ip ON login_attempts (ip, at);
