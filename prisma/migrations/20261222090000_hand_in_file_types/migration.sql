-- Which kinds of file each task's hand-in accepts.
ALTER TABLE `WorkSimulationTask` ADD COLUMN `fileTypes` JSON NOT NULL;
UPDATE `WorkSimulationTask` SET `fileTypes` = JSON_ARRAY();
