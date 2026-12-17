-- More pictures and videos for a simulation, and the ones that explain each task.
ALTER TABLE `WorkSimulation` ADD COLUMN `media` JSON NOT NULL;
ALTER TABLE `WorkSimulationTask` ADD COLUMN `media` JSON NOT NULL;

-- Existing rows start with none.
UPDATE `WorkSimulation` SET `media` = JSON_ARRAY();
UPDATE `WorkSimulationTask` SET `media` = JSON_ARRAY();
