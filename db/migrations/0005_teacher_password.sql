DROP TRIGGER preserve_last_passkey;
CREATE TRIGGER preserve_last_passkey BEFORE DELETE ON passkey
WHEN EXISTS (
  SELECT 1 FROM platform_users p WHERE p.user_id=OLD.user_id AND p.status='active'
  AND (p.role='admin' OR NOT EXISTS (
    SELECT 1 FROM account a JOIN user u ON u.id=a.user_id
    WHERE a.user_id=OLD.user_id AND a.provider_id='credential' AND a.password IS NOT NULL AND u.email_verified=1
  ))
) AND (SELECT COUNT(*) FROM passkey WHERE user_id=OLD.user_id)<=1
BEGIN
  SELECT RAISE(ABORT, 'LAST_PASSKEY');
END;
