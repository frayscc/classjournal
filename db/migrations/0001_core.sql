CREATE TABLE user (
  id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0, image TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE session (
  id TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ip_address TEXT, user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, passkey_at INTEGER
);
CREATE INDEX session_user ON session(user_id);
CREATE TABLE account (
  id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL, provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, access_token TEXT, refresh_token TEXT, id_token TEXT,
  access_token_expires_at INTEGER, refresh_token_expires_at INTEGER, scope TEXT, password TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(provider_id, account_id)
);
CREATE INDEX account_user ON account(user_id);
CREATE TABLE verification (
  id TEXT PRIMARY KEY NOT NULL, identifier TEXT NOT NULL, value TEXT NOT NULL, expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX verification_identifier ON verification(identifier);
CREATE TABLE passkey (
  id TEXT PRIMARY KEY NOT NULL, name TEXT, public_key TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE, counter INTEGER NOT NULL, device_type TEXT NOT NULL, backed_up INTEGER NOT NULL,
  transports TEXT, created_at INTEGER, aaguid TEXT
);
CREATE INDEX passkey_user ON passkey(user_id);
CREATE TABLE invitations (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT, code_hash TEXT,
  role TEXT NOT NULL CHECK(role IN ('admin','teacher')), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  revoked_at INTEGER, used_at INTEGER, bootstrap INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES user(id) ON DELETE SET NULL, recovery_user TEXT REFERENCES user(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_bootstrap ON invitations(bootstrap) WHERE bootstrap = 1;
CREATE TABLE platform_users (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('admin','teacher')),
  status TEXT NOT NULL CHECK(status IN ('pending','active','disabled')),
  invitation_id TEXT UNIQUE REFERENCES invitations(id)
);
CREATE TABLE enrollment_attempts (
  hash TEXT PRIMARY KEY, invitation_id TEXT NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, email TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, bucket INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY, actor_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  action TEXT NOT NULL, target_id TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX audit_created ON audit_logs(created_at DESC);
CREATE TABLE user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'system' CHECK(theme IN ('system','light','dark'))
);
CREATE TRIGGER preserve_last_passkey BEFORE DELETE ON passkey
WHEN EXISTS (SELECT 1 FROM platform_users WHERE user_id=OLD.user_id AND status='active')
  AND (SELECT COUNT(*) FROM passkey WHERE user_id=OLD.user_id)<=1
BEGIN
  SELECT RAISE(ABORT, 'LAST_PASSKEY');
END;
CREATE TRIGGER activate_with_passkey BEFORE INSERT ON passkey
WHEN EXISTS (SELECT 1 FROM platform_users WHERE user_id=NEW.user_id AND status='pending')
BEGIN
  UPDATE invitations SET used_at=unixepoch()*1000 WHERE id=(SELECT invitation_id FROM platform_users WHERE user_id=NEW.user_id)
    AND revoked_at IS NULL AND used_at IS NULL AND expires_at > unixepoch()*1000;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'INVITE_UNAVAILABLE') END;
  UPDATE platform_users SET status='active' WHERE user_id=NEW.user_id;
END;
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  retentionDays INTEGER NOT NULL DEFAULT 0 CHECK(retentionDays>=0), createdAt INTEGER NOT NULL
);
CREATE TABLE workspace_members (
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','editor','viewer')), PRIMARY KEY(workspaceId,userId)
);
CREATE INDEX workspace_by_user ON workspace_members(userId,workspaceId);
CREATE TABLE classes (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, year TEXT NOT NULL, grade TEXT NOT NULL, color TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'book', archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  UNIQUE(workspaceId,id), UNIQUE(workspaceId,year,grade,name)
);
CREATE TABLE class_members (
  workspaceId TEXT NOT NULL, classId TEXT NOT NULL, userId TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('editor','viewer')), PRIMARY KEY(classId,userId),
  FOREIGN KEY(workspaceId,classId) REFERENCES classes(workspaceId,id) ON DELETE CASCADE,
  FOREIGN KEY(workspaceId,userId) REFERENCES workspace_members(workspaceId,userId) ON DELETE CASCADE
);
CREATE INDEX class_by_user ON class_members(workspaceId,userId,classId);
CREATE TABLE students (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, pinyin TEXT NOT NULL, initials TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  UNIQUE(workspaceId,id)
);
CREATE TABLE class_enrollments (
  workspaceId TEXT NOT NULL, classId TEXT NOT NULL, studentId TEXT NOT NULL, number TEXT NOT NULL,
  groupName TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK(state IN ('active','incoming','transferred','graduated','archived')),
  PRIMARY KEY(classId,studentId), UNIQUE(classId,number), UNIQUE(workspaceId,classId,studentId),
  FOREIGN KEY(workspaceId,classId) REFERENCES classes(workspaceId,id) ON DELETE CASCADE,
  FOREIGN KEY(workspaceId,studentId) REFERENCES students(workspaceId,id) ON DELETE CASCADE
);
CREATE INDEX enrollment_history ON class_enrollments(workspaceId,studentId,classId);
CREATE TABLE tag_groups (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, UNIQUE(workspaceId,id), UNIQUE(workspaceId,name)
);
CREATE TABLE tags (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT NOT NULL, groupId TEXT, position INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0, praise INTEGER NOT NULL DEFAULT 0,
  UNIQUE(workspaceId,id), UNIQUE(workspaceId,name),
  FOREIGN KEY(workspaceId,groupId) REFERENCES tag_groups(workspaceId,id)
);
CREATE TABLE events (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL, classId TEXT NOT NULL,
  date TEXT NOT NULL, time TEXT, period TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'none' CHECK(status IN ('none','todo','doing','done')),
  createdBy TEXT REFERENCES user(id) ON DELETE SET NULL, createdAt INTEGER NOT NULL,
  updatedBy TEXT REFERENCES user(id) ON DELETE SET NULL, updatedAt INTEGER NOT NULL,
  UNIQUE(workspaceId,id), UNIQUE(workspaceId,classId,id),
  FOREIGN KEY(workspaceId,classId) REFERENCES classes(workspaceId,id) ON DELETE CASCADE
);
CREATE INDEX event_timeline ON events(workspaceId,classId,date DESC,time DESC,id DESC);
CREATE INDEX event_status ON events(workspaceId,classId,status,date DESC);
CREATE INDEX event_retention ON events(workspaceId,date);
CREATE TABLE event_students (
  workspaceId TEXT NOT NULL, classId TEXT NOT NULL, eventId TEXT NOT NULL, studentId TEXT NOT NULL,
  PRIMARY KEY(eventId,studentId),
  FOREIGN KEY(workspaceId,classId,eventId) REFERENCES events(workspaceId,classId,id) ON DELETE CASCADE,
  FOREIGN KEY(workspaceId,classId,studentId) REFERENCES class_enrollments(workspaceId,classId,studentId) ON DELETE CASCADE
);
CREATE INDEX events_by_student ON event_students(workspaceId,studentId,eventId);
CREATE TABLE event_tags (
  workspaceId TEXT NOT NULL, eventId TEXT NOT NULL, tagId TEXT NOT NULL, PRIMARY KEY(eventId,tagId),
  FOREIGN KEY(workspaceId,eventId) REFERENCES events(workspaceId,id) ON DELETE CASCADE,
  FOREIGN KEY(workspaceId,tagId) REFERENCES tags(workspaceId,id) ON DELETE CASCADE
);
CREATE INDEX events_by_tag ON event_tags(workspaceId,tagId,eventId);
CREATE TABLE event_followups (
  id TEXT PRIMARY KEY, workspaceId TEXT NOT NULL, eventId TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('none','todo','doing','done')),
  occurredAt INTEGER NOT NULL, createdBy TEXT REFERENCES user(id) ON DELETE SET NULL,
  FOREIGN KEY(workspaceId,eventId) REFERENCES events(workspaceId,id) ON DELETE CASCADE
);
CREATE INDEX event_followup_order ON event_followups(eventId,occurredAt,id);
CREATE TABLE recovery_grants (
  credentialId TEXT PRIMARY KEY, invitationId TEXT NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);
CREATE TRIGGER consume_recovery BEFORE INSERT ON passkey
WHEN EXISTS (SELECT 1 FROM recovery_grants WHERE credentialId=NEW.credential_id AND userId=NEW.user_id)
BEGIN
  UPDATE invitations SET used_at=unixepoch()*1000
    WHERE id=(SELECT invitationId FROM recovery_grants WHERE credentialId=NEW.credential_id)
    AND revoked_at IS NULL AND used_at IS NULL AND expires_at > unixepoch()*1000;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'INVITE_UNAVAILABLE') END;
  DELETE FROM session WHERE user_id=NEW.user_id;
  DELETE FROM recovery_grants WHERE credentialId=NEW.credential_id;
END;
