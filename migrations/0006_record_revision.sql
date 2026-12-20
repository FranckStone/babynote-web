-- 所有写入（含回收站及 SQLite 导入）在同一事务中自动更新版本。
CREATE TABLE record_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL
);
INSERT INTO record_revision VALUES (1, 1);

CREATE TRIGGER revision_feeding_insert AFTER INSERT ON feeding_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_feeding_update AFTER UPDATE ON feeding_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_feeding_delete AFTER DELETE ON feeding_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_weight_insert AFTER INSERT ON weight_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_weight_update AFTER UPDATE ON weight_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_weight_delete AFTER DELETE ON weight_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_medication_insert AFTER INSERT ON medication_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_medication_update AFTER UPDATE ON medication_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_medication_delete AFTER DELETE ON medication_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_checkup_insert AFTER INSERT ON checkup_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_checkup_update AFTER UPDATE ON checkup_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_checkup_delete AFTER DELETE ON checkup_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_fetal_movement_insert AFTER INSERT ON fetal_movement_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_fetal_movement_update AFTER UPDATE ON fetal_movement_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_fetal_movement_delete AFTER DELETE ON fetal_movement_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_blood_glucose_insert AFTER INSERT ON blood_glucose_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_blood_glucose_update AFTER UPDATE ON blood_glucose_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_blood_glucose_delete AFTER DELETE ON blood_glucose_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_excretion_insert AFTER INSERT ON excretion_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_excretion_update AFTER UPDATE ON excretion_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;

CREATE TRIGGER revision_excretion_delete AFTER DELETE ON excretion_records
BEGIN
  UPDATE record_revision SET version = version + 1 WHERE id = 1;
END;
