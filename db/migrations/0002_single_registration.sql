DROP TRIGGER activate_with_passkey;
CREATE TABLE enrollment_grants (
  credentialId TEXT PRIMARY KEY, invitationId TEXT NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);
CREATE TRIGGER activate_with_passkey BEFORE INSERT ON passkey
WHEN EXISTS (SELECT 1 FROM enrollment_grants WHERE credentialId=NEW.credential_id)
  OR EXISTS (SELECT 1 FROM platform_users WHERE user_id=NEW.user_id AND status='pending')
BEGIN
  UPDATE invitations SET used_at=unixepoch()*1000
    WHERE id=(SELECT g.invitationId FROM enrollment_grants g JOIN platform_users p ON p.user_id=g.userId AND p.invitation_id=g.invitationId
      WHERE g.credentialId=NEW.credential_id AND g.userId=NEW.user_id AND p.status='pending')
    AND revoked_at IS NULL AND used_at IS NULL AND expires_at > unixepoch()*1000;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'INVITE_UNAVAILABLE') END;
  UPDATE platform_users SET status='active' WHERE user_id=NEW.user_id;
  DELETE FROM enrollment_grants WHERE credentialId=NEW.credential_id;
END;
