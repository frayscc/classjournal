CREATE TABLE event_workflow (
  eventId TEXT PRIMARY KEY NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  dueDate TEXT,
  deletedAt INTEGER
);
CREATE INDEX event_workflow_trash ON event_workflow(deletedAt) WHERE deletedAt IS NOT NULL;
CREATE INDEX event_workflow_due ON event_workflow(dueDate) WHERE dueDate IS NOT NULL;
CREATE TRIGGER trash_event_version_insert AFTER INSERT ON event_workflow
WHEN NEW.deletedAt IS NOT NULL
BEGIN
  UPDATE events SET updatedAt=max(updatedAt+1,NEW.deletedAt) WHERE id=NEW.eventId;
END;
CREATE TRIGGER trash_event_version_update AFTER UPDATE OF deletedAt ON event_workflow
WHEN NEW.deletedAt IS NOT OLD.deletedAt
BEGIN
  UPDATE events SET updatedAt=max(updatedAt+1,unixepoch()*1000) WHERE id=NEW.eventId;
END;
